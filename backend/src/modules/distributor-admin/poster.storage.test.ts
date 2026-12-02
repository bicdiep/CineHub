import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import {
  JPEG_BYTES,
  PNG_BYTES,
  WEBP_BYTES,
} from '../accounts-permissions/test-fixtures/image-bytes.js';
import {
  detectPosterKind,
  extractStoredPosterName,
  isPosterOwnedByDistributor,
  PosterStorage,
} from './poster.storage.js';

describe('Poster storage (UC11)', () => {
  let dir: string;
  let storage: PosterStorage;

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cinehub-posters-'));
    storage = new PosterStorage(dir);
  });

  after(() => rm(dir, { recursive: true, force: true }));

  test('detects only JPG and PNG by magic bytes (rejects WEBP, SVG, GIF, empty)', () => {
    assert.equal(detectPosterKind(PNG_BYTES), 'png');
    assert.equal(detectPosterKind(JPEG_BYTES), 'jpg');
    assert.equal(detectPosterKind(WEBP_BYTES), null);
    assert.equal(detectPosterKind(Buffer.from('GIF89a....')), null);
    assert.equal(detectPosterKind(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
    assert.equal(detectPosterKind(Buffer.alloc(0)), null);
  });

  test('saves, verifies ownership, reads back and removes poster safely', async () => {
    const saved = await storage.save('77', PNG_BYTES, 'png');
    assert.match(saved.fileName, /^77-[0-9a-f-]{36}\.png$/);
    assert.equal(saved.posterUrl, `/api/v1/posters/${saved.fileName}`);
    assert.equal(isPosterOwnedByDistributor(saved.posterUrl, '77'), true);
    assert.equal(isPosterOwnedByDistributor(saved.posterUrl, '88'), false);
    assert.equal(await storage.exists(saved.posterUrl), true);

    const read = await storage.read(saved.fileName);
    assert.equal(read?.mimeType, 'image/png');
    assert.deepEqual(read?.data, PNG_BYTES);

    await storage.removeByUrl(saved.posterUrl);
    assert.equal(await storage.exists(saved.posterUrl), false);
    assert.equal(await storage.read(saved.fileName), null);
  });

  test('rejects path traversal and non-matching poster names', async () => {
    assert.equal(extractStoredPosterName('/api/v1/posters/../../etc/passwd'), null);
    assert.equal(extractStoredPosterName('https://evil.example/poster.png'), null);
    assert.equal(await storage.read('../77-00000000-0000-0000-0000-000000000000.png'), null);
  });
});
