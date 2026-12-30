import test from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { resetSearch, search } from '../web/vault.js';

test('only an unlocked journal reports a time zone, and a failed report does not block access', async (t) => {
  t.after(resetSearch);
  const salt = Buffer.alloc(16);
  const prefix = createHash('sha256').update('forest').digest();
  const key = pbkdf2Sync('meadow', Buffer.concat([salt, prefix]), 1, 32, 'sha256');
  const iv = Buffer.alloc(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('willow:1:0'));
  const sealed = Buffer.concat([iv, cipher.update('[]'), cipher.final(), cipher.getAuthTag()]);
  const requests = [];
  let snapshot = null;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push([url, options.headers]);
    if (url === '/config') return Response.json({ salt: salt.toString('base64'), rounds: 1 });
    if (url === '/search') return Response.json(snapshot);
    throw new Error('offline');
  });
  assert.equal(await search('forest'), null);
  assert.deepEqual(requests.map(([url]) => url), ['/config', '/search']);
  snapshot = { token: 'session', revision: 0, sealed: sealed.toString('base64') };
  const session = await search('meadow');
  assert.deepEqual(session.entries, []);
  assert.deepEqual(requests.pop(), ['/session', {
    Authorization: 'Bearer session',
    'X-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone,
  }]);
  assert.ok(requests.every(([, headers]) => !headers?.['X-Time-Zone']));
});
