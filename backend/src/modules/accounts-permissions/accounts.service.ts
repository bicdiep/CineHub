import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import type { Pool } from 'pg';
import { PgAccountsRepository } from './accounts.repository.js';
import {
  AccountsError,
  databaseId,
  loginInput,
  registerCustomerInput,
  registerDistributorInput,
  rejectionReasonFor,
} from './accounts.types.js';
import type {
  AccountsConfig,
  AuthContext,
  DistributorApprovalStatus,
  LoginResult,
  PublicUser,
  SessionRevocationHook,
  UserRole,
} from './accounts.types.js';

const UNIQUE_VIOLATION = '23505';
// Constraint names from db/migrations/001_extensions_accounts.sql.
const EMAIL_UNIQUE = 'ux_users_email';
const TAX_CODE_UNIQUE = 'distributor_profiles_tax_code_key';

export class AccountsService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly pool: Pool,
    private readonly config: AccountsConfig,
    private readonly revocation: SessionRevocationHook,
    private readonly repo = new PgAccountsRepository(),
  ) {
    if (config.jwtSecret.length < 32 || config.csrfSecret.length < 32)
      throw new RangeError('JWT and CSRF secrets must be at least 32 characters');
    if (!Number.isInteger(config.sessionTtlSeconds) || config.sessionTtlSeconds < 1)
      throw new RangeError('Invalid session TTL');
  }

  // ---------------------------------------------------------------- registration (F1.1, F1.2)

  /** The role is fixed by the entry point; it is never read from the request. */
  async registerCustomer(input: unknown): Promise<PublicUser> {
    const req = registerCustomerInput.parse(input);
    const hash = await bcrypt.hash(req.password, this.config.bcryptCost);
    try {
      return this.publicUser(
        await this.repo.insertUser(this.pool, req.email, req.fullName, hash, 'CUSTOMER', req.phone),
      );
    } catch (error) {
      throw this.mapUnique(error);
    }
  }

  /** User and profile are one atomic unit; the profile starts PENDING_APPROVAL until an Admin approves. */
  async registerDistributor(
    input: unknown,
  ): Promise<{ user: PublicUser; distributorStatus: DistributorApprovalStatus }> {
    const req = registerDistributorInput.parse(input);
    const hash = await bcrypt.hash(req.password, this.config.bcryptCost);
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      const user = await this.repo.insertUser(
        tx,
        req.email,
        req.fullName,
        hash,
        'DISTRIBUTOR',
        req.phone,
      );
      await this.repo.insertDistributorProfile(tx, user.id, {
        companyName: req.companyName,
        representativeName: req.representativeName,
        taxCode: req.taxCode,
      });
      await tx.query('COMMIT');
      return { user: this.publicUser(user), distributorStatus: 'PENDING_APPROVAL' };
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      throw this.mapUnique(error);
    } finally {
      tx.release();
    }
  }

  // ---------------------------------------------------------------- login / logout (F1.3)

  async login(input: unknown): Promise<LoginResult> {
    const req = loginInput.parse(input);
    const found = await this.repo.findCredentialsByEmail(this.pool, req.email);
    // Always run one bcrypt comparison so unknown e-mails and wrong passwords cost the same.
    const matches = await bcrypt.compare(
      req.password,
      found?.password_hash ?? (await this.dummy()),
    );
    if (!found || !matches) throw new AccountsError(401, 'INVALID_CREDENTIALS');
    if (found.status !== 'ACTIVE') throw new AccountsError(403, 'ACCOUNT_NOT_ACTIVE');

    const jti = randomUUID();
    const rememberMe = req.rememberMe === true;
    const ttlSeconds = rememberMe
      ? (this.config.rememberMeTtlSeconds ?? 30 * 24 * 3600)
      : this.config.sessionTtlSeconds;
    const { expiresAt } = await this.repo.createSession(
      this.pool,
      jti,
      found.id,
      ttlSeconds,
      rememberMe,
    );
    await this.repo.touchLastLogin(this.pool, found.id);
    // JWT `exp` is the session row's deadline, so token and database expire together (F1.5).
    const token = jwt.sign({ exp: Math.floor(expiresAt.getTime() / 1000) }, this.config.jwtSecret, {
      algorithm: 'HS256',
      issuer: this.config.jwtIssuer,
      audience: this.config.jwtAudience,
      subject: found.id,
      jwtid: jti,
    });
    return {
      token,
      expiresAt,
      csrfToken: this.csrfTokenFor(jti),
      user: this.publicUser(found),
      distributorStatus: found.role === 'DISTRIBUTOR' ? found.distributor_status : null,
      distributorRejectionReason:
        found.role === 'DISTRIBUTOR'
          ? rejectionReasonFor(found.distributor_status, found.distributor_rejection_reason)
          : null,
    };
  }

  /**
   * Lock session -> release seat holds -> revoke -> commit, all on one client. If the hook
   * fails everything rolls back and the session stays valid (the caller can retry).
   */
  async logout(jti: string): Promise<void> {
    const tx = await this.pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query("SET LOCAL lock_timeout='3s'");
      if (await this.repo.lockSession(tx, jti)) {
        await this.revocation.releaseHoldsOfSession(jti, tx);
        await this.repo.revokeSession(tx, jti);
      }
      await tx.query('COMMIT');
    } catch (error) {
      await tx.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      tx.release();
    }
  }

  // ---------------------------------------------------------------- per-request checks (F1.5)

  /** Token problems -> 401. Database failures are NOT swallowed: they surface as 500. */
  async authenticate(token: string): Promise<AuthContext> {
    let claims: jwt.JwtPayload;
    try {
      const decoded = jwt.verify(token, this.config.jwtSecret, {
        algorithms: ['HS256'],
        issuer: this.config.jwtIssuer,
        audience: this.config.jwtAudience,
      });
      if (typeof decoded === 'string') throw new Error('unexpected payload');
      claims = decoded;
    } catch {
      throw new AccountsError(401, 'SESSION_INVALID');
    }
    const { jti, sub } = claims;
    if (typeof jti !== 'string' || !databaseId.safeParse(sub).success)
      throw new AccountsError(401, 'SESSION_INVALID');

    const session = await this.repo.findActiveSession(this.pool, jti);
    if (!session || session.user_id !== sub || session.status !== 'ACTIVE')
      throw new AccountsError(401, 'SESSION_INVALID');
    return {
      userId: session.user_id,
      jti: session.jti,
      role: session.role,
      distributorStatus: session.distributor_status,
      distributorRejectionReason: rejectionReasonFor(
        session.distributor_status,
        session.distributor_rejection_reason,
      ),
    };
  }

  /** Derived from the session, so no extra column is needed and it dies with the session. */
  csrfTokenFor(jti: string): string {
    return createHmac('sha256', this.config.csrfSecret).update(jti).digest('hex');
  }

  isValidCsrf(jti: string, presented: unknown): boolean {
    if (typeof presented !== 'string') return false;
    const a = Buffer.from(this.csrfTokenFor(jti));
    const b = Buffer.from(presented);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  // ---------------------------------------------------------------- helpers

  private dummy(): Promise<string> {
    this.dummyHash ??= bcrypt.hash(randomUUID(), this.config.bcryptCost);
    return this.dummyHash;
  }

  private publicUser(row: { id: string; email: string; role: UserRole }): PublicUser {
    return { id: row.id, email: row.email, role: row.role };
  }

  private mapUnique(error: unknown): unknown {
    const { code, constraint } = error as { code?: string; constraint?: string };
    if (code !== UNIQUE_VIOLATION) return error;
    if (constraint === EMAIL_UNIQUE) return new AccountsError(409, 'EMAIL_ALREADY_REGISTERED');
    if (constraint === TAX_CODE_UNIQUE)
      return new AccountsError(409, 'TAX_CODE_ALREADY_REGISTERED');
    return error;
  }
}
