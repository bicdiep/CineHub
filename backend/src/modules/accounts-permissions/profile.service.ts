import bcrypt from 'bcrypt';
import type { Pool, PoolClient } from 'pg';
import { AccountsError } from './accounts.types.js';
import type { AuthContext, SessionRevocationHook } from './accounts.types.js';
import { avatarMimeType, detectAvatarKind, isUserId, newAvatarVersion } from './avatar.image.js';
import { PgProfileRepository } from './profile.repository.js';
import {
  adminProfileInput,
  changePasswordInput,
  customerProfileInput,
  distributorProfileInput,
} from './profile.types.js';
import type { ProfileView } from './profile.types.js';

/**
 * UC03 Manage Profile for the three roles. Every method takes the verified `AuthContext`: the user
 * id and the role come from the session, never from the request.
 *
 * A Distributor whose approval is PENDING_APPROVAL or REJECTED may still edit the profile: the
 * approval status restricts the Distributor Portal (UC11-UC14), not this use case, so nothing here
 * looks at `distributorStatus`.
 */
export class ProfileService {
  constructor(
    private readonly pool: Pool,
    private readonly revocation: SessionRevocationHook,
    private readonly bcryptCost: number,
    private readonly repo = new PgProfileRepository(),
  ) {}

  // ------------------------------------------------------------------ view (main flow)

  async getProfile(auth: AuthContext): Promise<ProfileView> {
    const row = await this.repo.findProfile(this.pool, auth.userId);
    // The session is valid but the user row is gone: treat it as an ended session.
    if (!row) throw new AccountsError(401, 'SESSION_INVALID');
    const customer = row.role === 'CUSTOMER';
    const [preferredGenreIds, genreOptions] = customer
      ? await Promise.all([
          this.repo.listPreferredGenreIds(this.pool, auth.userId),
          this.repo.listGenres(this.pool),
        ])
      : [[], []];
    return {
      id: row.id,
      role: row.role,
      email: row.email,
      fullName: row.full_name,
      phone: row.phone,
      avatarVersion: row.avatar_version,
      createdAt: row.created_at.toISOString(),
      distributor:
        row.role === 'DISTRIBUTOR' && row.approval_status
          ? {
              companyName: row.company_name ?? '',
              representativeName: row.representative_name ?? '',
              taxCode: row.tax_code ?? '',
              approvalStatus: row.approval_status,
              rejectionReason: row.approval_status === 'REJECTED' ? row.rejection_reason : null,
            }
          : null,
      preferredGenreIds,
      genreOptions,
    };
  }

  // ------------------------------------------------------------------ edit (main flow)

  /** All changes of one request commit together or not at all. Returns the refreshed profile. */
  async updateProfile(auth: AuthContext, input: unknown): Promise<ProfileView> {
    // Parsed before any transaction is opened; the schema depends on the role of the session.
    switch (auth.role) {
      case 'CUSTOMER': {
        const req = customerProfileInput.parse(input);
        await this.inTransaction(async (tx) => {
          await this.repo.updateUser(tx, auth.userId, req);
          if (!req.preferredGenreIds) return;
          const wanted = [...new Set(req.preferredGenreIds)];
          const stored = await this.repo.replacePreferredGenres(tx, auth.userId, wanted);
          // An unknown genre id aborts the whole save, so a half-applied profile never exists.
          if (stored !== wanted.length) throw new AccountsError(400, 'INVALID_GENRE');
        });
        break;
      }
      case 'DISTRIBUTOR': {
        const req = distributorProfileInput.parse(input);
        await this.inTransaction(async (tx) => {
          await this.repo.updateUser(tx, auth.userId, req);
          await this.repo.updateDistributorProfile(tx, auth.userId, req);
        });
        break;
      }
      case 'ADMIN': {
        const req = adminProfileInput.parse(input);
        await this.inTransaction((tx) => this.repo.updateUser(tx, auth.userId, req));
        break;
      }
    }
    return this.getProfile(auth);
  }

  // ------------------------------------------------------------------ avatar

  /** Validates the bytes, then stores them in the user's row; replacing an avatar overwrites it. */
  async setAvatar(auth: AuthContext, body: unknown): Promise<{ avatarVersion: string }> {
    if (!Buffer.isBuffer(body)) throw new AccountsError(415, 'UNSUPPORTED_MEDIA_TYPE');
    if (body.length === 0) throw new AccountsError(400, 'INVALID_IMAGE');
    const kind = detectAvatarKind(body);
    if (!kind) throw new AccountsError(400, 'INVALID_IMAGE');

    const version = newAvatarVersion();
    const stored = await this.repo.setAvatar(this.pool, auth.userId, {
      data: body,
      mimeType: avatarMimeType(kind),
      version,
    });
    if (!stored) throw new AccountsError(401, 'SESSION_INVALID');
    return { avatarVersion: version };
  }

  async removeAvatar(auth: AuthContext): Promise<void> {
    await this.repo.clearAvatar(this.pool, auth.userId);
  }

  /**
   * Avatars are public profile pictures: any user (or visitor) can read the avatar of any user id.
   * Returns null for a malformed id and for a user without an avatar.
   */
  async readAvatar(
    userId: string,
  ): Promise<{ data: Buffer; mimeType: string; version: string } | null> {
    if (!isUserId(userId)) return null;
    return (await this.repo.findAvatar(this.pool, userId)) ?? null;
  }

  // ------------------------------------------------------------------ change password

  /**
   * Changing the password signs the account out everywhere else: every other live session is
   * revoked (releasing its seat holds first, exactly like logout) and the current one stays valid.
   * It all happens in one transaction, so a failing hook leaves the old password in place.
   */
  async changePassword(auth: AuthContext, input: unknown): Promise<void> {
    const req = changePasswordInput.parse(input);
    const currentHash = await this.repo.findPasswordHash(this.pool, auth.userId);
    if (!currentHash) throw new AccountsError(401, 'SESSION_INVALID');
    if (!(await bcrypt.compare(req.currentPassword, currentHash)))
      throw new AccountsError(400, 'CURRENT_PASSWORD_INCORRECT');
    if (await bcrypt.compare(req.newPassword, currentHash))
      throw new AccountsError(400, 'PASSWORD_UNCHANGED');

    const newHash = await bcrypt.hash(req.newPassword, this.bcryptCost);
    await this.inTransaction(async (tx) => {
      await tx.query("SET LOCAL lock_timeout='3s'");
      await this.repo.updatePasswordHash(tx, auth.userId, newHash);
      const others = await this.repo.lockOtherActiveSessions(tx, auth.userId, auth.jti);
      for (const jti of others) await this.revocation.releaseHoldsOfSession(jti, tx);
      await this.repo.revokeSessions(tx, others);
    });
  }

  private async inTransaction(work: (tx: PoolClient) => Promise<void>): Promise<void> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      await work(tx);
      await tx.query('COMMIT');
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  }
}
