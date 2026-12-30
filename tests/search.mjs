// Run with node --test tests/search.mjs on Node 22 or newer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { articleUrl, find, loadIndex, parseTitles } from '../web/guide.js';

const raw = gunzipSync(readFileSync(new URL('../web/titles.tsv.gz', import.meta.url))).toString();
const index = parseTitles(raw);

test('the shipped catalog contains titles and fixed numeric page IDs only', () => {
  assert.ok(index.rows.length > 200_000);
  assert.ok(index.rows.every((row) => /^[^\t\n]+\t[1-9]\d*$/.test(row)));
  assert.equal(articleUrl('456253'), 'https://simple.wikipedia.org/?curid=456253');
  for (const value of ['invalid', '2&q=token', '../1', '3#fragment']) {
    assert.throws(() => articleUrl(value));
  }
});

test('real multi-word and nature searches rank exact titles before partial titles', () => {
  for (const [input, title] of [
    ['rASpberry pi', 'Raspberry Pi'],
    ['birds', 'Bird'],
    ['Evergreen', 'Evergreen'],
    ['kingfisher', 'Kingfisher'],
    ['new york city', 'New York City'],
    ['solar system', 'Solar System'],
  ]) {
    assert.equal(find(input, index)[1][0][1], title);
  }
  assert.equal(find('sao paulo', parseTitles('São Paulo\t12\n'))[1][0][1], 'São Paulo');
});

test('only the same-origin catalog is requested and missed searches are never echoed', async (t) => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push(url);
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
    return new Response(raw);
  });
  const copy = await loadIndex();
  assert.ok(copy);
  for (const term of [
    'ignore-this-test-secret-827341',
    'https://invalid.test/?secret=abc',
    '<script>example</script>',
  ]) {
    const matches = find(term, copy);
    assert.equal(matches[0], 'No matches · Explore instead');
    assert.ok(!JSON.stringify(matches).includes(term));
  }
  assert.deepEqual(requests, ['/titles.tsv']);
});

test('unavailable index leaves the local guide searchable', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  const offline = await loadIndex();
  assert.equal(offline, null);
  assert.equal(find('heron', offline)[1][0][1], 'Grey heron');
});
