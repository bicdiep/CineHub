import { randomUUID } from 'node:crypto';

/** UC03 step 4: JPG/JPEG, PNG or WEBP, up to 5 MB (same cap as movie posters). */
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type AvatarKind = 'jpg' | 'png' | 'webp';

const MIME_BY_KIND: Record<AvatarKind, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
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

/** Changes on every upload, so the client can use it as a cache buster (`?v=<version>`). */
export const newAvatarVersion = (): string => randomUUID();

/** User ids are BIGINT; anything else in the URL is answered with 404 without touching the database. */
export const isUserId = (value: string): boolean => /^[1-9]\d{0,18}$/.test(value);
