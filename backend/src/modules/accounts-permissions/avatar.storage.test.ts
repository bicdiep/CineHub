import assert from 'node:assert/strict';
import { access, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { AccountsError } from './accounts.types.js';
import { AvatarStorage, avatarVersion, detectAvatarKind } from './avatar.storage.js';
import type { FileStore } from '../../storage/file-store.js';
import { JPEG_BYTES, PNG_BYTES, WEBP_BYTES } from './test-fixtures/image-bytes.js';

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

describe('Avatar storage (UC03)', () => {
  let dir: string;
  let storage: AvatarStorage;

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cinehub-avatars-'));
    storage = new AvatarStorage(dir);
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('detects PNG and JPEG by their first bytes, nothing else', () => {
    assert.equal(detectAvatarKind(PNG_BYTES), 'png');
    assert.equal(detectAvatarKind(JPEG_BYTES), 'jpg');
    assert.equal(detectAvatarKind(WEBP_BYTES), 'webp');
    // RIFF container that is not WEBP (for example WAV or AVI) is refused.
    assert.equal(detectAvatarKind(Buffer.from('RIFF\x10\x00\x00\x00WAVEfmt ')), null);
    assert.equal(detectAvatarKind(Buffer.from('GIF89a....')), null);
    assert.equal(detectAvatarKind(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
    assert.equal(detectAvatarKind(Buffer.from('<?php echo 1;')), null);
    assert.equal(detectAvatarKind(Buffer.alloc(0)), null);
    assert.equal(detectAvatarKind(Buffer.from([0x89, 0x50])), null); // truncated signature
  });

  test('saves <userId>-<uuid>.<ext> and reads it back with its MIME type', async () => {
    const name = await storage.save('42', PNG_BYTES, 'png');
    assert.match(name, /^42-[0-9a-f-]{36}\.png$/);
    const read = await storage.read(name);
    assert.equal(read?.mimeType, 'image/png');
    assert.deepEqual(read?.data, PNG_BYTES);
    const jpg = await storage.save('42', JPEG_BYTES, 'jpg');
    assert.equal((await storage.read(jpg))?.mimeType, 'image/jpeg');
    const webp = await storage.save('42', WEBP_BYTES, 'webp');
    assert.equal((await storage.read(webp))?.mimeType, 'image/webp');
  });

  test('every upload gets a new name, and no temporary file is left behind', async () => {
    const a = await storage.save('7', PNG_BYTES, 'png');
    const b = await storage.save('7', PNG_BYTES, 'png');
    assert.notEqual(a, b);
    assert.notEqual(avatarVersion(a), avatarVersion(b));
    assert.equal(
      (await readdir(dir)).some((file) => file.endsWith('.tmp')),
      false,
    );
  });

  test('remove deletes the file and tolerates null or an already-missing file', async () => {
    const name = await storage.save('9', PNG_BYTES, 'png');
    await storage.remove(name);
    assert.equal(await exists(path.join(dir, name)), false);
    await storage.remove(name);
    await storage.remove(null);
  });

  test('refuses names that are not exactly what save() produces (no path traversal)', async () => {
    for (const bad of ['../etc/passwd', '..%2F..%2Fsecret.png', '42-x.png', '/abs/42.png', 'a.png'])
      assert.equal(await storage.read(bad), null, bad);
    await storage.remove('../outside.png'); // must not throw or touch anything outside dir
  });

  test('avatarVersion is the uuid part of the stored name, null for anything else', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    assert.equal(avatarVersion(`15-${uuid}.png`), uuid);
    assert.equal(avatarVersion(null), null);
    assert.equal(avatarVersion('garbage'), null);
  });
  // B002: the user must get a clear error (502/504), not a generic 500, when the file store fails.
  test('a file store that fails or times out gives AVATAR_STORAGE_* errors', async () => {
    const failing = (error: Error): FileStore => ({
      put: () => Promise.reject(error),
      get: () => Promise.resolve(null),
      exists: () => Promise.resolve(false),
      remove: () => Promise.resolve(),
    });
    const log = console.error;
    console.error = () => undefined;
    try {
      const timeout = new DOMException('The operation timed out.', 'TimeoutError');
      await assert.rejects(
        new AvatarStorage(failing(timeout as unknown as Error)).save('1', PNG_BYTES, 'png'),
        (e: unknown) =>
          e instanceof AccountsError && e.status === 504 && e.code === 'AVATAR_STORAGE_TIMEOUT',
      );
      await assert.rejects(
        new AvatarStorage(failing(new Error('boom'))).save('1', PNG_BYTES, 'png'),
        (e: unknown) =>
          e instanceof AccountsError && e.status === 502 && e.code === 'AVATAR_STORAGE_UNAVAILABLE',
      );
    } finally {
      console.error = log;
    }
  });
});
