import type { Pool, PoolClient } from 'pg';
import type { DistributorApprovalStatus, UserRole } from './accounts.types.js';

type Db = Pool | PoolClient;

export interface DistributorProfileInput {
  companyName: string;
  representativeName: string;
  taxCode: string;
}

export interface UserRow {
  id: string;
  email: string;
  role: UserRole;
  status: string;
}

export interface CredentialRow extends UserRow {
  password_hash: string;
  distributor_status: DistributorApprovalStatus | null;
  distributor_rejection_reason: string | null;
}

export interface ActiveSessionRow {
  jti: string;
  user_id: string;
  role: UserRole;
  status: string;
  distributor_status: DistributorApprovalStatus | null;
  distributor_rejection_reason: string | null;
}

/** SQL only: transaction ownership remains in AccountsService. Columns are always explicit. */
export class PgAccountsRepository {
  async insertUser(
    db: Db,
    email: string,
    fullName: string,
    passwordHash: string,
    role: UserRole,
    phone: string | null = null,
  ): Promise<UserRow> {
    return (
      await db.query<UserRow>(
        `INSERT INTO users(email,full_name,password_hash,role,status,phone)
         VALUES($1,$2,$3,$4,'ACTIVE',$5)
         RETURNING id::text AS id,email,role,status`,
        [email, fullName, passwordHash, role, phone],
      )
    ).rows[0];
  }

  async insertDistributorProfile(
    db: Db,
    userId: string,
    profile: DistributorProfileInput,
  ): Promise<void> {
    await db.query(
      `INSERT INTO distributor_profiles(user_id,company_name,representative_name,tax_code,approval_status)
       VALUES($1,$2,$3,$4,'PENDING_APPROVAL')`,
      [userId, profile.companyName, profile.representativeName, profile.taxCode],
    );
  }

  async touchLastLogin(db: Db, userId: string): Promise<void> {
    await db.query('UPDATE users SET last_login_at=clock_timestamp() WHERE id=$1', [userId]);
  }

  async findCredentialsByEmail(db: Db, email: string): Promise<CredentialRow | undefined> {
    return (
      await db.query<CredentialRow>(
        `SELECT u.id::text AS id,u.email,u.role,u.status,u.password_hash,
                dp.approval_status AS distributor_status,
                dp.rejection_reason AS distributor_rejection_reason
         FROM users u LEFT JOIN distributor_profiles dp ON dp.user_id=u.id
         WHERE lower(u.email)=$1`,
        [email],
      )
    ).rows[0];
  }

  /** The deadline is computed by the database clock, never by the application clock. */
  async createSession(
    db: Db,
    jti: string,
    userId: string,
    ttlSeconds: number,
    rememberMe = false,
  ): Promise<{ expiresAt: Date }> {
    const row = (
      await db.query<{ expires_at: Date }>(
        `INSERT INTO sessions(jti,user_id,expires_at,remember_me)
         VALUES($1,$2,date_trunc('milliseconds',clock_timestamp())+make_interval(secs=>$3),$4)
         RETURNING expires_at`,
        [jti, userId, ttlSeconds, rememberMe],
      )
    ).rows[0];
    return { expiresAt: row.expires_at };
  }

  /** Role and status are read from the database on every request, never from the token. */
  async findActiveSession(db: Db, jti: string): Promise<ActiveSessionRow | undefined> {
    return (
      await db.query<ActiveSessionRow>(
        `SELECT s.jti,s.user_id::text AS user_id,u.role,u.status,
                dp.approval_status AS distributor_status,
                dp.rejection_reason AS distributor_rejection_reason
         FROM sessions s JOIN users u ON u.id=s.user_id
         LEFT JOIN distributor_profiles dp ON dp.user_id=u.id
         WHERE s.jti=$1 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()`,
        [jti],
      )
    ).rows[0];
  }

  async lockSession(tx: PoolClient, jti: string): Promise<boolean> {
    const r = await tx.query('SELECT jti FROM sessions WHERE jti=$1 FOR UPDATE', [jti]);
    return (r.rowCount ?? 0) > 0;
  }

  async revokeSession(tx: PoolClient, jti: string): Promise<void> {
    await tx.query(
      'UPDATE sessions SET revoked_at=clock_timestamp() WHERE jti=$1 AND revoked_at IS NULL',
      [jti],
    );
  }

  async findDistributorApprovalStatus(
    db: Db,
    distributorId: string,
  ): Promise<DistributorApprovalStatus | undefined> {
    const row = (
      await db.query<{ approval_status: DistributorApprovalStatus }>(
        'SELECT approval_status FROM distributor_profiles WHERE user_id = $1',
        [distributorId],
      )
    ).rows[0];
    return row?.approval_status;
  }

  async updateDistributorApprovalStatus(
    tx: PoolClient,
    distributorId: string,
    status: Exclude<DistributorApprovalStatus, 'PENDING_APPROVAL'>,
    reviewerId: string,
    rejectionReason: string | null,
  ): Promise<{ reviewedAt: Date } | undefined> {
    const row = (
      await tx.query<{ reviewed_at: Date }>(
        `UPDATE distributor_profiles
         SET approval_status = $2,
             rejection_reason = $3,
             reviewed_by = $4,
             reviewed_at = clock_timestamp()
         WHERE user_id = $1 AND approval_status = 'PENDING_APPROVAL'
         RETURNING reviewed_at`,
        [distributorId, status, rejectionReason, reviewerId],
      )
    ).rows[0];
    return row ? { reviewedAt: row.reviewed_at } : undefined;
  }
}
