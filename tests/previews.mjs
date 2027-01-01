import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clipboardPhotos,
  enablePhotoGestures,
  linksIn,
  mediaType,
  pastedPhotos,
  photoGesture,
  previewFor,
} from '../web/previews.js';

test('paste takes each copied photo once and leaves ordinary text and links alone', () => {
  const photo = new File(['sample'], 'pond.jpg', { type: 'image/jpeg' });
  const other = new File(['sample'], 'reeds.HEIC');
  const text = { kind: 'string', type: 'text/plain' };
  const item = { kind: 'file', getAsFile: () => photo };
  const files = [photo, new File(['sample'], 'notes.pdf'), other];
  assert.deepEqual(pastedPhotos({ files, items: [text, item] }), [photo, other]);
  assert.deepEqual(pastedPhotos({ files: [], items: [text, item] }), [photo]);
  assert.deepEqual(pastedPhotos({ items: [text, { kind: 'string', type: 'text/html' }] }), []);
  assert.deepEqual(pastedPhotos(null), []);
});

test('the clipboard button reads only one supported image per item and names unnamed blobs', async () => {
  const read = [];
  const getType = async (type) => {
    read.push(type);
    return new Blob(['photo bytes'], { type });
  };
  const photos = await clipboardPhotos([
    { types: ['text/html', 'image/png', 'image/webp'], getType },
    { types: ['text/plain', 'image/svg+xml', 'video/mp4'], getType },
    { types: ['image/jpeg'], getType },
  ]);
  assert.deepEqual(read, ['image/png', 'image/jpeg']);
  assert.deepEqual(photos.map((p) => p.name), ['Pasted photo.png', 'Pasted photo.jpg']);
  assert.equal(await photos[0].text(), 'photo bytes');
  assert.equal(photos[0].type, 'image/png');
});

test('horizontal swipes navigate, downward swipes dismiss and ambiguous drags are ignored', () => {
  assert.equal(photoGesture(-100, 20), 'next');
  assert.equal(photoGesture(60, -15), 'previous');
  assert.equal(photoGesture(0, 60), 'close');
  assert.equal(photoGesture(-30, 100), 'close');
  assert.equal(photoGesture(0, 50), 'ignore');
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
      pointerType: 'touch',
      clientX,
      clientY,
      button: 0,
      isPrimary: pointerId === 1,
    });
  }
  function tap(x) {
    pointer('down', 1, x);
    pointer('up', 1, x);
  }
  return { actions, pointer, tap, zoom, reset, style: photo.style, stage };
}

test('swiping down closes only a fitted photo and only on release', () => {
  const { pointer, zoom, actions } = photoViewer();
  zoom.onclick();
  pointer('down', 1, 200, 100);
  pointer('move', 1, 210, 250);
  pointer('up', 1, 210, 250);
  assert.deepEqual(actions, []);

  zoom.onclick();
  pointer('down', 1, 200, 100);
  pointer('cancel', 1, 210, 250);
  pointer('down', 1, 200, 100);
  pointer('move', 1, 210, 250);
  assert.deepEqual(actions, []);
  pointer('up', 1, 210, 250);
  assert.deepEqual(actions, ['close']);
});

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

test('dragging pans a zoomed image and separate single taps fit then close it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { pointer, tap, actions, style, zoom } = photoViewer();
  zoom.onclick();
  pointer('down', 1, 300);
  pointer('move', 1, 10);
  pointer('up', 1, 10);
  assert.equal(style.transform, 'translate(-200px, 0px) scale(2)');
  tap(150);
  t.mock.timers.tick(350);
  assert.equal(style.transform, '');
  assert.deepEqual(actions, []);
  tap(150);
  t.mock.timers.tick(350);
  assert.deepEqual(actions, ['close']);
});

test('double taps zoom around the tapped point and back to fit without closing', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { tap, actions, style } = photoViewer();
  tap(254);
  t.mock.timers.tick(180);
  tap(250);
  t.mock.timers.tick(500);
  assert.equal(style.transform, 'translate(-50px, 0px) scale(2)');
  tap(100);
  t.mock.timers.tick(90);
  tap(100);
  t.mock.timers.tick(500);
  assert.equal(style.transform, '');
  assert.deepEqual(actions, []);
});

test('distant taps do not zoom and changing photos cancels pending taps', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { tap, reset, actions, style } = photoViewer();
  tap(120);
  tap(280);
  assert.equal(style.transform, undefined);
  reset();
  t.mock.timers.tick(500);
  assert.deepEqual(actions, []);
});

test('swiping, pinching and zoom controls cancel a pending single tap', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { tap, pointer, zoom, style, actions } = photoViewer();
  tap(210);
  pointer('down', 1, 210);
  t.mock.timers.tick(400);
  pointer('up', 1, 90);
  assert.deepEqual(actions, [1]);
  tap(150);
  pointer('down', 1, 150);
  pointer('down', 2, 250);
  pointer('move', 2, 350);
  pointer('up', 2, 350);
  pointer('up', 1, 150);
  t.mock.timers.tick(500);
  assert.equal(style.transform, 'translate(50px, 0px) scale(2)');
  zoom.onclick();
  tap(200);
  zoom.onclick();
  t.mock.timers.tick(500);
  assert.equal(style.transform, 'translate(0px, 0px) scale(2)');
  assert.deepEqual(actions, [1]);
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
