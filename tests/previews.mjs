import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  enablePhotoGestures,
  linksIn,
  mediaType,
  photoGesture,
  previewFor,
} from '../web/previews.js';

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

// A 400px square viewport with a letterboxed landscape photo.
function photoViewer() {
  const actions = [];
  const photo = { naturalWidth: 800, naturalHeight: 400, style: {} };
  const stage = {
    firstElementChild: photo,
    clientWidth: 400,
    clientHeight: 400,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
    classList: { toggle() {} },
    setPointerCapture() {},
    addEventListener(type, handler) {
      this[type] = handler;
    },
  };
  const zoom = { setAttribute() {} };
  const reset = enablePhotoGestures(
    stage,
    zoom,
    (step) => actions.push(step),
    () => actions.push('close'),
  );
  function pointer(type, pointerId, clientX, clientY = 200) {
    stage['onpointer' + type]({
      type: 'pointer' + type,
      pointerId,
      clientX,
      clientY,
      button: 0,
      isPrimary: pointerId === 1,
    });
  }
  return { actions, pointer, zoom, reset, style: photo.style, stage };
}

test('pinching holds the off-centre focal point, pans with the remaining finger and never swipes', () => {
  const { pointer, actions, style } = photoViewer();
  pointer('down', 1, 200);
  pointer('down', 2, 300);
  pointer('move', 1, 150);
  pointer('move', 2, 350);
  assert.equal(style.transform, 'translate(-50px, 0px) scale(2)');
  pointer('up', 2, 350);
  pointer('move', 1, 50, 250);
  pointer('up', 1, 50, 250);
  assert.equal(style.transform, 'translate(-150px, 0px) scale(2)');
  assert.deepEqual(actions, []);

  pointer('down', 1, 50);
  pointer('down', 2, 350);
  pointer('move', 1, 175);
  pointer('move', 2, 225);
  pointer('up', 1, 175);
  pointer('up', 2, 225);
  assert.equal(style.transform, '');
  assert.deepEqual(actions, []);
  pointer('down', 1, 200);
  pointer('up', 1, 100);
  assert.deepEqual(actions, [1]);
});

test('zoom and pan are bounded, and cancelling or changing photos clears active gestures', () => {
  const { pointer, actions, style, reset } = photoViewer();
  pointer('down', 1, 195);
  pointer('down', 2, 205);
  pointer('move', 1, 50);
  pointer('move', 2, 350);
  pointer('cancel', 2, 350);
  pointer('move', 1, 1200, -500);
  pointer('up', 1, 1200, -500);
  assert.equal(style.transform, 'translate(800px, -300px) scale(5)');
  pointer('down', 1, 300);
  pointer('move', 1, 100);
  reset();
  pointer('up', 1, 100);
  assert.equal(style.transform, '');
  assert.deepEqual(actions, []);
});

test('dragging a zoomed image pans it, then a tap fits it before a second tap closes', () => {
  const { pointer, actions, style, zoom } = photoViewer();
  zoom.onclick();
  pointer('down', 1, 300);
  pointer('move', 1, 10);
  pointer('up', 1, 10);
  assert.equal(style.transform, 'translate(-200px, 0px) scale(2)');
  pointer('down', 1, 150);
  pointer('up', 1, 150);
  assert.equal(style.transform, '');
  assert.deepEqual(actions, []);
  pointer('down', 1, 150);
  pointer('up', 1, 150);
  assert.deepEqual(actions, ['close']);
});

test('trackpad pinch zooms around the pointer and leaves ordinary scrolling alone', () => {
  const { stage, style } = photoViewer();
  let prevented = 0;
  const wheel = {
    clientX: 250,
    clientY: 200,
    deltaY: -100 * Math.LN2,
    preventDefault: () => prevented++,
  };
  stage.wheel(wheel);
  assert.equal(prevented, 0);
  stage.wheel({ ...wheel, ctrlKey: true });
  assert.equal(style.transform, 'translate(-50px, 0px) scale(2)');
  stage.wheel({ ...wheel, ctrlKey: true, deltaY: -wheel.deltaY });
  assert.equal(style.transform, '');
  assert.equal(prevented, 2);
});
