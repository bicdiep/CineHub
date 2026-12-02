import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** UC11 Special Requirement: JPG or PNG only, up to 5 MB. */
export const POSTER_MAX_BYTES = 5 * 1024 * 1024;
export const POSTER_MIME_TYPES = ['image/jpeg', 'image/png'] as const;
export const POSTER_URL_PREFIX = '/api/v1/posters/';

export type PosterKind = 'jpg' | 'png';

const MIME_BY_KIND: Record<PosterKind, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
};

// <distributorId>-<uuid>.<ext>: the only shape this module writes or reads.
const STORED_POSTER_NAME =
  /^([1-9]\d{0,18})-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$/;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

const startsWith = (buffer: Buffer, signature: number[]) =>
  buffer.length >= signature.length && signature.every((byte, i) => buffer[i] === byte);

/**
 * Identifies JPG/PNG from magic bytes rather than trusting client-supplied headers or extensions.
 */
export function detectPosterKind(buffer: Buffer): PosterKind | null {
  if (startsWith(buffer, PNG_SIGNATURE)) return 'png';
  if (startsWith(buffer, JPEG_SIGNATURE)) return 'jpg';
  return null;
}

export function extractStoredPosterName(posterUrl: string | null | undefined): string | null {
  if (!posterUrl || !posterUrl.startsWith(POSTER_URL_PREFIX)) return null;
  const fileName = posterUrl.slice(POSTER_URL_PREFIX.length);
  return STORED_POSTER_NAME.test(fileName) ? fileName : null;
}

export function isPosterOwnedByDistributor(
  posterUrl: string | null | undefined,
  distributorId: string,
): boolean {
  const fileName = extractStoredPosterName(posterUrl);
  if (!fileName) return false;
  const match = STORED_POSTER_NAME.exec(fileName);
  return match !== null && match[1] === distributorId;
}

/** Posters are stored on the CineHub server; `movies.poster_path` keeps `/api/v1/posters/<name>`. */
export class PosterStorage {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = path.resolve(dir);
  }

  /** Atomic write via temp file + rename so readers never observe partial files. */
  async save(
    distributorId: string,
    buffer: Buffer,
    kind: PosterKind,
  ): Promise<{ fileName: string; posterUrl: string }> {
    const fileName = `${distributorId}-${randomUUID()}.${kind}`;
    await mkdir(this.dir, { recursive: true });
    const temporary = path.join(this.dir, `.${fileName}.tmp`);
    try {
      await writeFile(temporary, buffer, { flag: 'wx' });
      await rename(temporary, path.join(this.dir, fileName));
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
    return { fileName, posterUrl: `${POSTER_URL_PREFIX}${fileName}` };
  }

  async exists(posterUrl: string): Promise<boolean> {
    const fileName = extractStoredPosterName(posterUrl);
    if (!fileName) return false;
    try {
      await access(path.join(this.dir, fileName));
      return true;
    } catch {
      return false;
    }
  }

  async read(fileName: string): Promise<{ data: Buffer; mimeType: string } | null> {
    const match = STORED_POSTER_NAME.exec(fileName);
    if (!match) return null;
    try {
      const data = await readFile(path.join(this.dir, fileName));
      return { data, mimeType: MIME_BY_KIND[match[2] as PosterKind] };
    } catch {
      return null;
    }
  }

  /** Best-effort removal when a draft/rejected movie replaces its poster. */
  async removeByUrl(posterUrl: string | null | undefined): Promise<void> {
    const fileName = extractStoredPosterName(posterUrl);
    if (!fileName) return;
    await unlink(path.join(this.dir, fileName)).catch(() => undefined);
  }
}
