import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linksIn, mediaType, photoGesture, previewFor } from '../web/previews.js';

test('horizontal swipes navigate photos, taps dismiss, and other drags do neither', () => {
  assert.equal(photoGesture(-100, 20), 'next');
  assert.equal(photoGesture(60, -15), 'previous');
  assert.equal(photoGesture(0, 0), 'tap');
  assert.equal(photoGesture(-4, 6), 'tap');
  assert.equal(photoGesture(35, 0), 'ignore');
  assert.equal(photoGesture(15, -120), 'ignore');
  assert.equal(photoGesture(-80, 72), 'ignore');
});

test('recognizes older attachments and only assigns passive media types', () => {
  assert.equal(mediaType('walk.MOV'), 'video/quicktime');
  assert.equal(mediaType('photo.JPEG', 'application/octet-stream'), 'image/jpeg');
  assert.equal(mediaType('no extension', 'video/mp4'), 'video/mp4');
  assert.equal(mediaType('photo.png', 'text/html'), 'image/png');
  assert.equal(mediaType('image.svg', 'image/svg+xml'), undefined);
  assert.equal(mediaType('notes.pdf', 'application/pdf'), undefined);
  assert.equal(mediaType('photo.png.html'), undefined);
});

test('links in prose preserve paths and query strings and skip duplicates and credentials', () => {
  const urls = linksIn(`See (https://example.org/Tree_(plant)), or www.example.net.
  https://example.org/Tree_(plant) and [photo](https://example.org/a.png?size=1&b=2#here).
  javascript:alert(1) data:text/html,hello file:///test https://user:password@example.org`);
  assert.deepEqual(
    urls.map((url) => url.href),
    [
      'https://example.org/Tree_(plant)',
      'https://www.example.net/',
      'https://example.org/a.png?size=1&b=2#here',
    ],
  );
  assert.equal(previewFor(urls[2]).type, 'image/png');
});

test('external players use fixed hosts and validated video IDs', () => {
  for (const address of [
    'https://www.youtube.com/watch?v=abcdefgh123&list=456',
    'https://youtu.be/abcdefgh123?si=tracking',
    'https://m.youtube.com/shorts/abcdefgh123',
  ]) {
    assert.deepEqual(previewFor(new URL(address)), {
      player: true,
      src: 'https://www.youtube-nocookie.com/embed/abcdefgh123',
    });
  }
  assert.equal(
    previewFor(new URL('https://vimeo.com/1234')).src,
    'https://player.vimeo.com/video/1234',
  );
  for (const address of [
    'https://youtube.com.example.org/watch?v=abcdefgh123',
    'https://youtu.be/invalid',
  ]) {
    assert.equal(previewFor(new URL(address)).player, undefined);
  }
});

test('HTTPS media and web pages can display inline, HTTP links only open separately', () => {
  const clip = 'https://example.org/movie.mp4?token=123';
  assert.deepEqual(previewFor(new URL(clip)), { type: 'video/mp4', src: clip });
  assert.equal(previewFor(new URL('https://example.org/document')).type, undefined);
  assert.equal(previewFor(new URL('http://example.org/a.png')), null);
});

test('partial and invalid addresses do not interrupt editing or consume the link limit', () => {
  const text = 'https:// https://[ https://one.org https://one.org/ www.two.org https://three.org';
  assert.deepEqual(
    linksIn(text, 2).map((url) => url.host),
    ['one.org', 'www.two.org'],
  );
  assert.equal(linksIn(text).length, 3);
});
