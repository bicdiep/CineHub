import { randomUUID } from 'node:crypto';
import { isStorageTimeout, LocalFileStore } from '../../storage/file-store.js';
import type { FileStore } from '../../storage/file-store.js';
import { AccountsError } from './accounts.types.js';

/** UC03 step 4: JPG/JPEG, PNG or WEBP, under 5 MB (a file of exactly 5 MB is refused). */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type AvatarKind = 'jpg' | 'png' | 'webp';

const MIME_BY_KIND: Record<AvatarKind, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
// <userId>-<uuid>.<ext>: the only shape this module ever writes, and the only one it will read.
const STORED_NAME =
  /^[1-9]\d{0,18}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
const RIFF = [0x52, 0x49, 0x46, 0x46]; // "RIFF" at 0, "WEBP" at 8
const WEBP = [0x57, 0x45, 0x42, 0x50];

const startsWith = (buffer: Buffer, signature: number[]) =>
  buffer.length >= signature.length && signature.every((byte, i) => buffer[i] === byte);

/**
 * Identifies the image from its first bytes. The Content-Type header is client-controlled and is
 * never trusted on its own.
 */
export function detectAvatarKind(buffer: Buffer): AvatarKind | null {
  if (startsWith(buffer, PNG_SIGNATURE)) return 'png';
  if (startsWith(buffer, JPEG_SIGNATURE)) return 'jpg';
  if (startsWith(buffer, RIFF) && startsWith(buffer.subarray(8), WEBP)) return 'webp';
  return null;
}

export const avatarMimeType = (kind: AvatarKind): string => MIME_BY_KIND[kind];

/** The `<uuid>` part of a stored file name: changes on every upload, so it works as a cache buster. */
export function avatarVersion(storedName: string | null): string | null {
  if (!storedName || !STORED_NAME.test(storedName)) return null;
  return storedName.slice(storedName.indexOf('-') + 1, storedName.lastIndexOf('.'));
}

/**
 * Avatars live in one file store (a local folder, or a Supabase Storage bucket); the database keeps
 * only the file name.
 */
export class AvatarStorage {
  private readonly store: FileStore;

  /** A string is a local folder. */
  constructor(store: FileStore | string) {
    this.store = typeof store === 'string' ? new LocalFileStore(store) : store;
  }

  async save(userId: string, buffer: Buffer, kind: AvatarKind): Promise<string> {
    const name = `${userId}-${randomUUID()}.${kind}`;
    try {
      await this.store.put(name, buffer, MIME_BY_KIND[kind]);
    } catch (error) {
      // B002: a slow or unreachable file store is not an "internal error" for the user: say so.
      console.error('Avatar upload to the file store failed', error);
      throw isStorageTimeout(error)
        ? new AccountsError(504, 'AVATAR_STORAGE_TIMEOUT')
        : new AccountsError(502, 'AVATAR_STORAGE_UNAVAILABLE');
    }
    return name;
  }

  /** Best effort: a leftover file is harmless, a failed profile request because of it is not. */
  async remove(storedName: string | null): Promise<void> {
    if (!storedName || !STORED_NAME.test(storedName)) return;
    await this.store.remove(storedName).catch(() => undefined);
  }

  async read(storedName: string): Promise<{ data: Buffer; mimeType: string } | null> {
    const match = STORED_NAME.exec(storedName);
    if (!match) return null;
    const data = await this.store.get(storedName).catch(() => null);
    return data ? { data, mimeType: MIME_BY_KIND[match[1] as AvatarKind] } : null;
  }
}
