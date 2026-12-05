import type { Pool, PoolClient } from 'pg';
import type { DistributorApprovalStatus, UserRole } from './accounts.types.js';
import type { GenreOption } from './profile.types.js';

type Db = Pool | PoolClient;

export interface ProfileRow {
  id: string;
  role: UserRole;
  email: string;
  full_name: string;
  phone: string | null;
  avatar_version: string | null;
  created_at: Date;
  company_name: string | null;
  representative_name: string | null;
  tax_code: string | null;
  approval_status: DistributorApprovalStatus | null;
  rejection_reason: string | null;
}

/** SQL only: transaction ownership stays in ProfileService. Columns are always explicit. */
export class PgProfileRepository {
  async findProfile(db: Db, userId: string): Promise<ProfileRow | undefined> {
    return (
      await db.query<ProfileRow>(
        `SELECT u.id::text AS id,u.role,u.email,u.full_name,u.phone,u.avatar_version,u.created_at,
                dp.company_name,dp.representative_name,dp.tax_code,dp.approval_status,
                dp.rejection_reason
         FROM users u LEFT JOIN distributor_profiles dp ON dp.user_id=u.id
         WHERE u.id=$1`,
        [userId],
      )
    ).rows[0];
  }

  async listGenres(db: Db): Promise<GenreOption[]> {
    return (await db.query<GenreOption>('SELECT id::text AS id,name FROM genres ORDER BY name,id'))
      .rows;
  }

  async listPreferredGenreIds(db: Db, userId: string): Promise<string[]> {
    const { rows } = await db.query<{ genre_id: string }>(
      `SELECT ugp.genre_id::text AS genre_id
       FROM user_genre_preferences ugp JOIN genres g ON g.id=ugp.genre_id
       WHERE ugp.user_id=$1 ORDER BY g.name,g.id`,
      [userId],
    );
    return rows.map((row) => row.genre_id);
  }

  /** `undefined` leaves a column as it is (COALESCE), so a partial PATCH never blanks anything. */
  async updateUser(
    db: Db,
    userId: string,
    changes: { fullName?: string; phone?: string },
  ): Promise<void> {
    await db.query(
      `UPDATE users SET full_name=COALESCE($2,full_name),phone=COALESCE($3,phone),
                        updated_at=clock_timestamp()
       WHERE id=$1`,
      [userId, changes.fullName ?? null, changes.phone ?? null],
    );
  }

  async updateDistributorProfile(
    db: Db,
    userId: string,
    changes: { representativeName?: string },
  ): Promise<void> {
    await db.query(
      `UPDATE distributor_profiles
       SET representative_name=COALESCE($2,representative_name)
       WHERE user_id=$1`,
      [userId, changes.representativeName ?? null],
    );
  }

  /** Returns how many of the requested genres exist; the caller rolls back unless all of them do. */
  async replacePreferredGenres(db: Db, userId: string, genreIds: string[]): Promise<number> {
    await db.query('DELETE FROM user_genre_preferences WHERE user_id=$1', [userId]);
    if (genreIds.length === 0) return 0;
    const result = await db.query(
      `INSERT INTO user_genre_preferences(user_id,genre_id)
       SELECT $1::bigint,id FROM genres WHERE id=ANY($2::bigint[])`,
      [userId, genreIds],
    );
    return result.rowCount ?? 0;
  }

  /** The image bytes of any user (avatars are public); `undefined` when the user has none. */
  async findAvatar(
    db: Db,
    userId: string,
  ): Promise<{ data: Buffer; mimeType: string; version: string } | undefined> {
    const row = (
      await db.query<{ avatar_data: Buffer; avatar_mime: string; avatar_version: string }>(
        `SELECT avatar_data,avatar_mime,avatar_version
         FROM users WHERE id=$1 AND avatar_data IS NOT NULL`,
        [userId],
      )
    ).rows[0];
    return row && { data: row.avatar_data, mimeType: row.avatar_mime, version: row.avatar_version };
  }

  /** One UPDATE: bytes, type and version always change together. Returns false if the user is gone. */
  async setAvatar(
    db: Db,
    userId: string,
    avatar: { data: Buffer; mimeType: string; version: string },
  ): Promise<boolean> {
    const result = await db.query(
      `UPDATE users SET avatar_data=$2,avatar_mime=$3,avatar_version=$4,avatar_path=NULL,
                        updated_at=clock_timestamp()
       WHERE id=$1`,
      [userId, avatar.data, avatar.mimeType, avatar.version],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async clearAvatar(db: Db, userId: string): Promise<void> {
    await db.query(
      `UPDATE users SET avatar_data=NULL,avatar_mime=NULL,avatar_version=NULL,avatar_path=NULL,
                        updated_at=clock_timestamp()
       WHERE id=$1`,
      [userId],
    );
  }

  async findPasswordHash(db: Db, userId: string): Promise<string | undefined> {
    return (
      await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=$1', [
        userId,
      ])
    ).rows[0]?.password_hash;
  }

  async updatePasswordHash(db: Db, userId: string, passwordHash: string): Promise<void> {
    await db.query('UPDATE users SET password_hash=$2,updated_at=clock_timestamp() WHERE id=$1', [
      userId,
      passwordHash,
    ]);
  }

  /** Locks every other live session of the user, in a stable order, and returns their ids. */
  async lockOtherActiveSessions(
    tx: PoolClient,
    userId: string,
    keepJti: string,
  ): Promise<string[]> {
    const { rows } = await tx.query<{ jti: string }>(
      `SELECT jti FROM sessions
       WHERE user_id=$1 AND jti<>$2 AND revoked_at IS NULL AND expires_at>clock_timestamp()
       ORDER BY jti FOR UPDATE`,
      [userId, keepJti],
    );
    return rows.map((row) => row.jti);
  }

  async revokeSessions(tx: PoolClient, jtis: string[]): Promise<void> {
    if (jtis.length === 0) return;
    await tx.query(
      `UPDATE sessions SET revoked_at=clock_timestamp()
       WHERE jti=ANY($1::text[]) AND revoked_at IS NULL`,
      [jtis],
    );
  }
}
