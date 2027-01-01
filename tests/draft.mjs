import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Draft } from '../web/draft.js';

async function journal(t, respond = () => new Response(null, { status: 204 })) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(globalThis, 'fetch', respond);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  return { key, entries: [], revision: 0, token: 'test', config: { max_bytes: 8192 } };
}

const note = { date: '2027-01-01', title: '', body: 'First line', files: [] };

test('continued typing saves periodically to one entry, with no writes while idle', async (t) => {
  const session = await journal(t);
  let text = note.body;
  let pending;
  const draft = new Draft(undefined, () => {
    pending = draft.persist(session, { ...note, body: text });
  });
  draft.changed();
  t.mock.timers.tick(4000);
  assert.equal(pending, undefined);
  draft.changed();
  t.mock.timers.tick(1000);
  assert.ok(draft.saving);
  text += '\nTyped while saving';
  draft.changed();
  t.mock.timers.tick(10000);
  await pending;
  assert.equal(session.revision, 1);
  assert.equal(session.entries[0].body, note.body);
  assert.equal(draft.dirty, true);
  const id = draft.id;
  assert.ok(id);
  assert.equal(session.entries[0].id, id);

  t.mock.timers.tick(5000);
  await pending;
  assert.equal(session.revision, 2);
  assert.equal(draft.dirty, false);
  assert.deepEqual(session.entries, [{ ...note, body: text, id }]);
  t.mock.timers.tick(30000);
  assert.equal(draft.saving, false);
  assert.equal(session.revision, 2);
});

test('closing during a save prevents later edits from scheduling a stale write', async (t) => {
  const session = await journal(t);
  const draft = new Draft(undefined, () => assert.fail('closed draft attempted to save'));
  draft.changed();
  const pending = draft.persist(session, note);
  draft.changed();
  draft.close();
  await pending;
  t.mock.timers.tick(10000);
  assert.equal(session.revision, 1);
});

test('manual save, closing and deletion cancel scheduled writes', async (t) => {
  const session = await journal(t);
  const unexpected = () => assert.fail('unexpected autosave');
  const draft = new Draft(undefined, unexpected);
  draft.changed();
  await draft.persist(session, note);
  t.mock.timers.tick(5000);
  draft.changed();
  draft.close();
  t.mock.timers.tick(5000);
  const reopened = new Draft(session.entries[0], unexpected);
  reopened.changed();
  await reopened.persist(session, undefined);
  t.mock.timers.tick(5000);
  assert.deepEqual(session.entries, []);
});

test('reopening an entry autosaves edits under its original ID only after a change', async (t) => {
  const session = await journal(t);
  const original = { ...note, id: 'original' };
  const other = { ...note, id: 'other', date: '2026-12-30' };
  session.entries = [original, other];
  const edited = { ...note, title: 'Updated', body: 'Second line' };
  let pending;
  const draft = new Draft(original, () => {
    pending = draft.persist(session, edited);
  });
  t.mock.timers.tick(10000);
  assert.equal(pending, undefined);
  draft.changed();
  t.mock.timers.tick(5000);
  await pending;
  assert.equal(session.revision, 1);
  assert.equal(draft.dirty, false);
  assert.deepEqual(session.entries, [{ ...edited, id: original.id }, other]);
});

test('a conflict keeps the draft unsaved and does not loop or advance the revision', async (t) => {
  const session = await journal(t, () => new Response(null, { status: 409 }));
  let pending;
  const draft = new Draft(undefined, () => {
    pending = draft.persist(session, note);
  });
  draft.changed();
  t.mock.timers.tick(5000);
  await assert.rejects(pending, /Another save/);
  t.mock.timers.tick(10000);
  assert.equal(draft.saving, false);
  assert.equal(draft.dirty, true);
  assert.equal(draft.id, undefined);
  assert.equal(session.revision, 0);
  assert.deepEqual(session.entries, []);
});
