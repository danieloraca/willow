// Exercise the browser encryption and file request format with an in-memory transport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { save, download } from '../web/vault.js';

test('file privacy, authentication, unchanged edits and deletion', async (t) => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const session = {
    key,
    revision: 0,
    entries: [],
    token: 'test',
    config: { max_bytes: 8192, max_upload: 2000 },
  };
  const source = new File(['secret attachment marker'], 'private filename.txt');
  const file = { name: source.name, size: source.size, id: '0123456789abcdef0123456789abcdef' };
  const entry = { id: 'test-entry', files: [file] };
  let update, bytes;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(options.headers.Authorization, 'Bearer test');
    if (path === '/data') {
      update = options.body;
      const wire = await new Response(update).text();
      assert.ok(!wire.includes(source.name));
      assert.ok(!wire.includes('secret attachment marker'));
      return new Response(null, { status: 204 });
    }
    assert.equal(path, '/files/' + file.id);
    return new Response(bytes);
  });
  await save(session, [entry], new Map([[file.id, source]]));
  bytes = new Uint8Array(await update.get('add:' + file.id).arrayBuffer());
  assert.equal(bytes.length, source.size + 28);
  assert.equal(await (await download(session, entry.id, file)).text(), await source.text());
  await assert.rejects(download(session, 'other-entry', file), /verification failed/);
  bytes[15] ^= 1;
  await assert.rejects(download(session, entry.id, file), /verification failed/);
  await save(session, [{ ...entry, title: 'updated' }]);
  assert.deepEqual([...update.keys()], ['notebook']);
  await save(session, []);
  assert.ok(update.has('remove:' + file.id));
});

test('failed file save keeps the existing revision and entry list', async (t) => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const session = {
    key,
    revision: 9,
    entries: [],
    token: 'test',
    config: { max_bytes: 8192, max_upload: 1000 },
  };
  const file = { id: 'abc', size: 3, name: 'abc.txt' };
  const entries = [{ id: 'entry', files: [file] }];
  await assert.rejects(save(session, entries), /Select the file again/);
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 409 }));
  await assert.rejects(
    save(session, entries, new Map([[file.id, new Blob(['abc'])]])),
    /Another save/,
  );
  assert.equal(session.revision, 9);
  assert.deepEqual(session.entries, []);
});
