import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import {
  createFileStore,
  isStorageTimeout,
  LocalFileStore,
  SupabaseFileStore,
  type FileStore,
} from './file-store.js';

/** Minimal stand-in for the Supabase Storage REST API (only the calls the store makes). */
function fakeSupabase() {
  const objects = new Map<string, { data: Buffer; type: string }>();
  const seen: { method: string; url: string; auth?: string; apikey?: string }[] = [];
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    seen.push({
      method: req.method!,
      url: req.url!,
      auth: req.headers.authorization,
      apikey: req.headers.apikey as string,
    });
    if (req.headers.authorization !== 'Bearer service-key') return void res.writeHead(401).end();
    const match = /^\/storage\/v1\/object\/([^/]+)(?:\/(.+))?$/.exec(req.url!);
    if (!match) return void res.writeHead(404).end();
    const [, bucket, name] = match;
    const key = `${bucket}/${decodeURIComponent(name ?? '')}`;
    if (req.method === 'POST') {
      if (objects.has(key)) return void res.writeHead(400).end('{"error":"Duplicate"}');
      objects.set(key, { data: body, type: req.headers['content-type']! });
      return void res.writeHead(200).end('{}');
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const object = objects.get(key);
      if (!object) return void res.writeHead(400).end('{"error":"not_found"}');
      res.writeHead(200, { 'content-type': object.type, 'content-length': object.data.length });
      return void res.end(req.method === 'GET' ? object.data : undefined);
    }
    if (req.method === 'DELETE') {
      for (const prefix of JSON.parse(body.toString()).prefixes as string[])
        objects.delete(`${bucket}/${prefix}`);
      return void res.writeHead(200).end('[]');
    }
    res.writeHead(405).end();
  });
  return { server, objects, seen };
}

describe('Supabase Storage file store', () => {
  const fake = fakeSupabase();
  let store: SupabaseFileStore;

  before(async () => {
    await new Promise<void>((resolve) => fake.server.listen(0, '127.0.0.1', resolve));
    const { port } = fake.server.address() as AddressInfo;
    store = new SupabaseFileStore({
      url: `http://127.0.0.1:${port}/`,
      serviceKey: 'service-key',
      bucket: 'avatars',
    });
  });
  after(() => new Promise<void>((resolve) => fake.server.close(() => resolve())));

  test('uploads, reads back, checks and deletes an object in its bucket', async () => {
    const data = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    await store.put('7-abc.png', data, 'image/png');
    assert.equal(fake.objects.get('avatars/7-abc.png')?.type, 'image/png');
    assert.deepEqual(await store.get('7-abc.png'), data);
    assert.equal(await store.exists('7-abc.png'), true);

    await store.remove('7-abc.png');
    assert.equal(fake.objects.has('avatars/7-abc.png'), false);
    assert.equal(await store.get('7-abc.png'), null);
    assert.equal(await store.exists('7-abc.png'), false);
  });

  test('sends the service key and never overwrites an existing object', async () => {
    await store.put('8-x.jpg', Buffer.from('a'), 'image/jpeg');
    await assert.rejects(store.put('8-x.jpg', Buffer.from('b'), 'image/jpeg'), /400/);
    assert.deepEqual(await store.get('8-x.jpg'), Buffer.from('a'));
    assert.ok(
      fake.seen.every((r) => r.auth === 'Bearer service-key' && r.apikey === 'service-key'),
    );
  });

  test('checks existence with HEAD, without downloading the file', async () => {
    await store.put('9-h.png', Buffer.from('png'), 'image/png');
    const before = fake.seen.length;
    assert.equal(await store.exists('9-h.png'), true);
    assert.equal(await store.exists('9-missing.png'), false);
    assert.deepEqual(
      fake.seen.slice(before).map((r) => r.method),
      ['HEAD', 'HEAD'],
    );
  });

  test('a removal that fails does not throw', async () => {
    const broken = new SupabaseFileStore({
      url: 'http://127.0.0.1:1',
      serviceKey: 'k',
      bucket: 'b',
      timeoutMs: 500,
    });
    await broken.remove('1-x.png');
  });
});

describe('Supabase Storage upload time limit (B002)', () => {
  /** Answers every upload after `delayMs`. */
  async function slowSupabase(delayMs: number) {
    const server = createServer((req, res) => {
      req.resume();
      req.on('end', () => setTimeout(() => res.writeHead(200).end('{}'), delayMs));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${port}`,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  test('a stuck upload fails with a timeout error, not a hang', async () => {
    const slow = await slowSupabase(1_000);
    const store = new SupabaseFileStore({
      url: slow.url,
      serviceKey: 'k',
      bucket: 'b',
      timeoutMs: 100,
    });
    await assert.rejects(store.put('1-a.png', Buffer.from('x'), 'image/png'), (error: unknown) =>
      isStorageTimeout(error),
    );
    await slow.close();
  });

  test('a bigger file gets more time than the base limit', async () => {
    const slow = await slowSupabase(400);
    const store = new SupabaseFileStore({
      url: slow.url,
      serviceKey: 'k',
      bucket: 'b',
      timeoutMs: 100,
    });
    // 1 byte: base limit only (100 ms) -> too slow. 3 MiB: 100 ms + 3 x UPLOAD_MS_PER_MIB -> fine.
    await assert.rejects(store.put('2-a.png', Buffer.alloc(1), 'image/png'));
    await store.put('3-a.png', Buffer.alloc(3 * 1024 * 1024), 'image/png');
    await slow.close();
  });
});

describe('createFileStore', () => {
  let dir: string;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cinehub-store-'));
  });
  after(() => rm(dir, { recursive: true, force: true }));

  test('uses Supabase only when both the URL and the key are set', () => {
    const local = { bucket: 'b', localDir: dir };
    assert.ok(createFileStore(local) instanceof LocalFileStore);
    assert.ok(
      createFileStore({ ...local, supabaseUrl: 'https://x.supabase.co' }) instanceof LocalFileStore,
    );
    assert.ok(
      createFileStore({
        ...local,
        supabaseUrl: 'https://x.supabase.co',
        supabaseServiceKey: 'k',
      }) instanceof SupabaseFileStore,
    );
  });

  test('the local store round-trips a file and refuses to overwrite it', async () => {
    const store: FileStore = new LocalFileStore(dir);
    await store.put('1-a.png', Buffer.from('x'), 'image/png');
    assert.deepEqual(await store.get('1-a.png'), Buffer.from('x'));
    await assert.rejects(store.put('1-a.png', Buffer.from('y'), 'image/png'));
    await store.remove('1-a.png');
    assert.equal(await store.exists('1-a.png'), false);
  });
});
