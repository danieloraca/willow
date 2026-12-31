const types = new Map(
  Object.entries({
    avif: 'image/avif',
    bmp: 'image/bmp',
    gif: 'image/gif',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    heic: 'image/heic',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    ogv: 'video/ogg',
  }),
);
const allowed = new Set(types.values());

export function mediaType(name, type) {
  // Older entries have only a filename. Never give a decrypted blob an active document type.
  if (allowed.has(type)) return type;
  return types.get(/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase());
}

export function linksIn(text, limit = Infinity) {
  const urls = new Map();
  for (const [match] of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi)) {
    if (match.length > 8192) continue;
    let raw = match.replace(/[.,;:!?\]}]+$/, '');
    // Keep balanced parentheses in e.g. Wikipedia titles.
    const opens = raw.split('(').length;
    const excess = raw.split(')').length - opens;
    if (excess > 0) raw = raw.replace(/\)+$/, (end) => end.slice(excess));
    let url;
    try {
      url = new URL(/^www\./i.test(raw) ? 'https://' + raw : raw);
    } catch {
      continue; // The address may still be mid-edit.
    }
    if (url.username || url.password) continue;
    urls.set(url.href, url);
    if (urls.size === limit) break;
  }
  return [...urls.values()];
}

export function previewFor(url) {
  if (url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^(www|m)\./, '');
  const [, path, id] = url.pathname.split('/');
  let video;
  if (host === 'youtu.be') video = path;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (path === 'watch') video = url.searchParams.get('v');
    if (['shorts', 'embed', 'live'].includes(path)) video = id;
  }
  if (video && /^[\w-]{11}$/.test(video))
    return { player: true, src: 'https://www.youtube-nocookie.com/embed/' + video };
  if (host === 'vimeo.com' && /^\d+$/.test(path))
    return { player: true, src: 'https://player.vimeo.com/video/' + path };
  return { type: mediaType(url.pathname), src: url.href };
}

// Include offscreen attachments without fetching them until they are selected.
const lazyPhotos = new WeakMap();

function viewerButton(label, text, action) {
  const button = document.createElement('button');
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.onclick = action;
  return button;
}

export function photoGesture(dx, dy) {
  if (Math.hypot(dx, dy) < 10) return 'tap';
  if (Math.abs(dx) < 40 || Math.abs(dx) < 1.5 * Math.abs(dy)) return 'ignore';
  return dx < 0 ? 'next' : 'previous';
}

function enableSwipes(stage, navigate, close) {
  let start;
  stage.onpointerdown = (event) => {
    start = null;
    if (!event.isPrimary || event.button !== 0) return;
    stage.setPointerCapture(event.pointerId);
    start = event;
  };
  stage.onpointercancel = () => (start = null);
  stage.onpointerup = (event) => {
    if (start?.pointerId !== event.pointerId) return;
    const gesture = photoGesture(event.clientX - start.clientX, event.clientY - start.clientY);
    start = null;
    if (gesture === 'tap') close();
    if (gesture === 'next') navigate(1);
    if (gesture === 'previous') navigate(-1);
  };
}

function enlarge(button) {
  const slots = [...button.closest('#page').querySelectorAll('.preview')].filter(
    (slot) => lazyPhotos.has(slot) || slot.querySelector('.enlarge'),
  );
  let index = slots.indexOf(button.parentElement);
  const viewer = document.createElement('dialog');
  viewer.className = 'photo-viewer';
  viewer.setAttribute('aria-label', 'Photo viewer');
  const stage = document.createElement('section');
  stage.className = 'photo-stage';
  const close = () => viewer.close();
  const previous = viewerButton('Previous photo', '‹', () => navigate(-1));
  const next = viewerButton('Next photo', '›', () => navigate(1));
  const position = document.createElement('output');
  position.setAttribute('aria-live', 'polite');
  viewer.append(stage, viewerButton('Close photo', '×', close));
  if (slots.length > 1) viewer.append(previous, next, position);

  let restore,
    request = 0;
  async function show() {
    const current = ++request;
    restore?.();
    restore = null;
    const slot = slots[index];
    previous.setAttribute('aria-disabled', String(index === 0));
    next.setAttribute('aria-disabled', String(index === slots.length - 1));
    position.textContent = index + 1 + ' / ' + slots.length;
    stage.textContent = 'Loading photo…';
    await lazyPhotos.get(slot)?.();
    if (!viewer.open || current !== request) return;
    const thumbnail = slot.querySelector('.enlarge');
    const photo = thumbnail?.querySelector('img');
    if (!photo) {
      stage.textContent = 'Photo unavailable.';
      return;
    }

    // Reuse the image without another request or a jump in the entry behind it.
    thumbnail.style.height = thumbnail.getBoundingClientRect().height + 'px';
    stage.replaceChildren(photo);
    restore = () => {
      thumbnail.append(photo);
      thumbnail.style.height = '';
    };
  }

  function navigate(step) {
    if (!slots[index + step]) return;
    index += step;
    show();
  }

  enableSwipes(stage, navigate, close);
  viewer.onkeydown = (event) => {
    // Let the native dialog handle Escape before the journal's lock shortcut.
    if (event.key === 'Escape') event.stopPropagation();
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      navigate(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  viewer.onclose = () => {
    restore?.();
    viewer.remove();
  };
  button.after(viewer);
  viewer.showModal();
  show();
}

function media(type, label, src) {
  const image = type.startsWith('image/');
  const el = document.createElement(image ? 'img' : 'video');
  let preview = el;
  if (image) {
    el.alt = label;
    preview = document.createElement('button');
    preview.className = 'enlarge';
    preview.setAttribute('aria-label', 'Enlarge ' + label);
    preview.setAttribute('aria-haspopup', 'dialog');
    el.draggable = false;
    preview.onclick = () => enlarge(preview);
    preview.append(el);
  } else {
    el.controls = true;
    el.playsInline = true;
    el.preload = 'metadata';
    el.setAttribute('aria-label', label);
  }
  el.onerror = () => {
    const message = document.createElement('small');
    message.textContent = 'Preview unavailable.';
    preview.replaceWith(message);
  };
  el.src = src;
  return preview;
}

export function previewFile(item, file, load, signal) {
  const type = mediaType(file.name, file.type);
  if (!type) return;
  const slot = document.createElement('section');
  slot.className = 'preview';
  slot.textContent = 'Loading preview…';
  item.prepend(slot);

  async function display() {
    observer.disconnect();
    try {
      const blob = await load();
      if (signal.aborted) return;
      const src = URL.createObjectURL(blob.slice(0, blob.size, type));
      signal.addEventListener('abort', () => URL.revokeObjectURL(src), { once: true });
      const preview = media(type, file.name, src);
      const photo = preview.querySelector('img');
      if (photo) await photo.decode();
      if (!signal.aborted) slot.replaceChildren(preview);
    } catch {
      slot.textContent = 'Preview unavailable.';
    } finally {
      lazyPhotos.delete(slot);
    }
  }

  // Scrolling and gallery navigation share the same download and decryption.
  let loading;
  const start = () => (loading ??= display());
  if (type.startsWith('image/')) lazyPhotos.set(slot, start);
  const observer = new IntersectionObserver(
    (entries) => {
      if (!signal.aborted && entries.some((entry) => entry.isIntersecting)) start();
    },
    { rootMargin: '200px' },
  );
  observer.observe(slot);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
}

function externalPreview(url, preview) {
  if (preview.type) return media(preview.type, url.hostname, preview.src);
  const frame = document.createElement('iframe');
  frame.title = 'Preview of ' + url.hostname;
  frame.sandbox = preview.player ? 'allow-scripts allow-same-origin' : 'allow-scripts';
  if (preview.player) {
    frame.className = 'player';
    frame.allowFullscreen = true;
    // Video providers use the embedding origin to identify their player client.
    frame.referrerPolicy = 'origin';
  } else {
    frame.referrerPolicy = 'no-referrer';
  }
  frame.src = preview.src;
  return frame;
}

function linkCard(url) {
  const card = document.createElement('li');
  const open = document.createElement('button');
  open.className = 'open-link';
  open.textContent = url.host + ' ↗';
  const path = document.createElement('small');
  path.textContent = url.href;
  open.append(path);
  open.title = 'Open in a new tab';
  open.onclick = () => window.open(url.href, '_blank', 'noopener,noreferrer');
  card.append(open);

  const preview = previewFor(url);
  if (!preview || url.origin === location.origin) return card;
  const toggle = document.createElement('button');
  const slot = document.createElement('div');
  slot.className = 'preview';
  slot.hidden = true;
  toggle.textContent = 'Show here';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.onclick = () => {
    slot.hidden = !slot.hidden;
    toggle.setAttribute('aria-expanded', String(!slot.hidden));
    toggle.textContent = slot.hidden ? 'Show here' : 'Hide';
    slot.replaceChildren();
    if (!slot.hidden) slot.append(externalPreview(url, preview));
  };
  card.append(toggle, slot);
  return card;
}

export function renderLinks(list, text, limit = 30) {
  // Keep an open player running while the rest of the entry is edited.
  const urls = linksIn(text, limit + 1);
  for (const [index, url] of urls.slice(0, limit).entries()) {
    if (list.children[index]?.dataset.url === url.href) continue;
    const card = linkCard(url);
    card.dataset.url = url.href;
    if (list.children[index]) list.children[index].replaceWith(card);
    else list.append(card);
  }
  while (list.children.length > Math.min(limit, urls.length)) list.lastChild.remove();
  if (urls.length > limit) {
    const item = document.createElement('li');
    const more = document.createElement('button');
    more.textContent = 'Show more links';
    more.onclick = () => renderLinks(list, text, limit + 30);
    item.append(more);
    list.append(item);
  }
}
