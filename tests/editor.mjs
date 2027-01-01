import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachmentCaret, joinBody, moveDestination, splitBody } from '../web/editor.js';

const files = [{ id: 'first' }, { id: 'second' }, { id: 'attachment' }];

test('opening the picker captures the caret and preserves highlighted note text', () => {
  const field = { selectionDirection: 'forward' };
  const selection = { field, start: 2, end: 9 };
  const position = attachmentCaret(selection);
  field.selectionDirection = 'backward';
  assert.deepEqual(position, { field, start: 9, end: 9 });
  assert.deepEqual(attachmentCaret(selection), { field, start: 2, end: 2 });
  assert.deepEqual(attachmentCaret({ field, start: 5, end: 5 }), { field, start: 5, end: 5 });
});

test('moving a photo within the surrounding text preserves the selection and emoji offsets', () => {
  const before = { value: '🌿\n' };
  const after = { value: 'A pond', selectionDirection: 'forward' };
  const photo = { previousElementSibling: before, nextElementSibling: after };
  const selection = { field: after, start: 1, end: 4 };
  assert.deepEqual(moveDestination(photo, selection), { field: before, start: 7, end: 7 });
  after.selectionDirection = 'backward';
  assert.deepEqual(moveDestination(photo, selection), { field: before, start: 4, end: 4 });
  const earlier = { field: before, start: 2, end: 2 };
  assert.deepEqual(moveDestination(photo, earlier), earlier);
});

test('moving to either current edge is a no-op but moving past another photo works', () => {
  const before = { value: 'Start' };
  const after = { value: '' };
  const photo = { previousElementSibling: before, nextElementSibling: after };
  assert.equal(moveDestination(photo, { field: before, start: 5, end: 5 }), null);
  assert.equal(moveDestination(photo, { field: after, start: 0, end: 0 }), null);
  const gap = { field: { value: '' }, start: 0, end: 0 };
  assert.equal(moveDestination(photo, gap).field, gap.field);
});

test('older entries and ordinary attachments keep a single plain text body', () => {
  const body = 'A walk\n\n<img src="not a photo">\n';
  assert.deepEqual(splitBody(), [{ text: '' }]);
  assert.deepEqual(splitBody({ body, files }), [{ text: body }]);
  assert.deepEqual(joinBody(splitBody({ body, files })), { body });
});

test('inline photos follow edits before them, including newlines and emoji', () => {
  const parts = [
    { text: '🌿\n', photo: 'second' },
    { text: 'Pond', photo: 'first' },
    { text: '\nAfter' },
  ];
  const saved = joinBody(parts);
  assert.deepEqual(saved, {
    body: '🌿\nPond\nAfter',
    inlinePhotos: [
      { id: 'second', offset: 3 },
      { id: 'first', offset: 7 },
    ],
  });
  const reopened = splitBody({ ...saved, files });
  assert.deepEqual(reopened, parts);
  reopened[0].text += 'Spring ';
  const edited = joinBody(reopened);
  assert.equal(edited.inlinePhotos[1].offset, 14);
  assert.deepEqual(splitBody({ ...edited, files }), reopened);
  assert.equal(saved.inlinePhotos[1].offset, 7);
});

test('adjacent photos retain paste order, even in a photo-only note', () => {
  for (const body of ['', 'start', 'end']) {
    const parts = [
      { text: body === 'start' ? body : '', photo: 'second' },
      { text: '', photo: 'first' },
      { text: body === 'end' ? body : '' },
    ];
    assert.deepEqual(splitBody({ ...joinBody(parts), files }), parts);
  }
});

test('missing or repeated photos and invalid offsets cannot duplicate or truncate text', () => {
  const parts = splitBody({
    files,
    body: 'left right',
    inlinePhotos: [
      { id: 'removed', offset: 2 },
      { id: 'first', offset: 4 },
      { id: 'first', offset: 5 },
      { id: 'second', offset: 1 },
      { id: 'second', offset: 70 },
    ],
  });
  assert.deepEqual(parts, [{ text: 'left', photo: 'first' }, { text: ' right' }]);
  assert.deepEqual(splitBody({ ...joinBody(parts), files: [] }), [{ text: 'left right' }]);
});
