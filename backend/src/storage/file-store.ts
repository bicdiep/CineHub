import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Where uploaded files (avatars, posters) are kept. Callers validate the file name before it gets
 * here, so a store never sees a path that could leave its folder or bucket.
 */
export interface FileStore {
  /** Fails if the name is already taken: every upload gets a new random name. */
  put(name: string, data: Buffer, mimeType: string): Promise<void>;
  /** null when there is no such file. */
  get(name: string): Promise<Buffer | null>;
  exists(name: string): Promise<boolean>;
  /** Best effort: a leftover file is harmless, a failed request because of it is not. */
  remove(name: string): Promise<void>;
}

/** Files in one folder of the machine that runs the API (tests and local development). */
export class LocalFileStore implements FileStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = path.resolve(dir);
  }

  /** Writes to a temporary name and renames, so a reader never sees a half-written file. */
  async put(name: string, data: Buffer): Promise<void> {
    if (await this.exists(name)) throw new Error(`File already exists: ${name}`);
    await mkdir(this.dir, { recursive: true });
    const temporary = path.join(this.dir, `.${name}.tmp`);
    try {
      await writeFile(temporary, data, { flag: 'wx' });
      await rename(temporary, path.join(this.dir, name));
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  async get(name: string): Promise<Buffer | null> {
    return readFile(path.join(this.dir, name)).catch(() => null);
  }

  async exists(name: string): Promise<boolean> {
    return (await this.get(name)) !== null;
  }

  async remove(name: string): Promise<void> {
    await unlink(path.join(this.dir, name)).catch(() => undefined);
  }
}

/** Extra time granted per MiB of an upload, on top of `timeoutMs` (bug B002). */
export const UPLOAD_MS_PER_MIB = 6_000;

/** True when a store call failed because its time limit ran out (not because of the response). */
export const isStorageTimeout = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

export interface SupabaseStorageConfig {
  /** Project URL, e.g. https://<project-ref>.supabase.co */
  url: string;
  /** service_role key: server-side only, never sent to the browser. */
  serviceKey: string;
  bucket: string;
  timeoutMs?: number;
}

/**
 * A bucket of Supabase Storage, through its REST API. Every machine that runs the API with the same
 * project sees the same files, so a poster uploaded on one machine can be reviewed on another.
 */
export class SupabaseFileStore implements FileStore {
  private readonly base: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;

  constructor(private readonly config: SupabaseStorageConfig) {
    this.base = `${config.url.replace(/\/+$/, '')}/storage/v1/object`;
    this.headers = { authorization: `Bearer ${config.serviceKey}`, apikey: config.serviceKey };
    this.timeoutMs = config.timeoutMs ?? 15_000;
  }

  private objectUrl(name: string): string {
    return `${this.base}/${encodeURIComponent(this.config.bucket)}/${encodeURIComponent(name)}`;
  }

  private request(url: string, init: RequestInit, timeoutMs = this.timeoutMs): Promise<Response> {
    return fetch(url, {
      ...init,
      headers: { ...this.headers, ...(init.headers as Record<string, string>) },
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async put(name: string, data: Buffer, mimeType: string): Promise<void> {
    // A fixed limit made a 4.9 MB avatar fail with a 500 while a small one passed (B002): the limit
    // grows with the size of the file, so only a truly stuck upload runs out of time.
    const uploadTimeoutMs =
      this.timeoutMs + Math.round((data.length / (1024 * 1024)) * UPLOAD_MS_PER_MIB);
    const response = await this.request(
      this.objectUrl(name),
      {
        method: 'POST',
        headers: { 'content-type': mimeType, 'x-upsert': 'false', 'cache-control': '3600' },
        body: new Uint8Array(data),
      },
      uploadTimeoutMs,
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(
        `Supabase Storage upload failed (${response.status}): ${detail.slice(0, 200)}`,
      );
    }
  }

  async get(name: string): Promise<Buffer | null> {
    const response = await this.request(this.objectUrl(name), { method: 'GET' });
    // Supabase answers a missing object with 400 or 404, depending on the version.
    if (response.status === 400 || response.status === 404) return null;
    if (!response.ok) throw new Error(`Supabase Storage download failed (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }

  /** HEAD only: the file itself is not downloaded. */
  async exists(name: string): Promise<boolean> {
    const response = await this.request(this.objectUrl(name), { method: 'HEAD' });
    if (response.status === 400 || response.status === 404) return false;
    if (!response.ok) throw new Error(`Supabase Storage check failed (${response.status})`);
    return true;
  }

  async remove(name: string): Promise<void> {
    await this.request(`${this.base}/${encodeURIComponent(this.config.bucket)}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prefixes: [name] }),
    }).catch(() => undefined);
  }
}

/** Supabase Storage when the project URL and service key are set, otherwise a local folder. */
export function createFileStore(options: {
  supabaseUrl?: string;
  supabaseServiceKey?: string;
  bucket: string;
  localDir: string;
}): FileStore {
  if (options.supabaseUrl && options.supabaseServiceKey)
    return new SupabaseFileStore({
      url: options.supabaseUrl,
      serviceKey: options.supabaseServiceKey,
      bucket: options.bucket,
    });
  return new LocalFileStore(options.localDir);
}
