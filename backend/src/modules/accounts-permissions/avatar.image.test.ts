import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { avatarMimeType, detectAvatarKind, isUserId, newAvatarVersion } from './avatar.image.js';
import { JPEG_BYTES, PNG_BYTES, WEBP_BYTES } from './test-fixtures/image-bytes.js';

describe('Avatar image helpers (UC03)', () => {
  test('detects PNG, JPEG and WEBP by their first bytes, nothing else', () => {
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

  test('maps each kind to its MIME type', () => {
    assert.equal(avatarMimeType('png'), 'image/png');
    assert.equal(avatarMimeType('jpg'), 'image/jpeg');
    assert.equal(avatarMimeType('webp'), 'image/webp');
  });

  test('every upload gets a new version (a uuid)', () => {
    const a = newAvatarVersion();
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.notEqual(a, newAvatarVersion());
  });

  test('only a positive BIGINT-shaped string is a user id', () => {
    for (const ok of ['1', '42', '9223372036854775807']) assert.equal(isUserId(ok), true, ok);
    for (const bad of ['', '0', '-1', '01', '1a', '1.5', '../etc/passwd', '1'.repeat(20)])
      assert.equal(isUserId(bad), false, bad);
  });
});
