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

function photoFile(blob) {
  const type = mediaType(blob.name, blob.type);
  if (!type?.startsWith('image/')) return null;
  if (blob.name) return blob;
  const extension = [...types].find(([, mime]) => mime === type)[0];
  return new File([blob], 'Pasted photo.' + extension, { type });
}

// Paste events can expose the same files through both lists.
export function pastedPhotos(data) {
  if (!data) return [];
  const files = data.files?.length
    ? [...data.files]
    : Array.from(data.items ?? [], (item) => item.kind === 'file' && item.getAsFile());
  return files.filter(Boolean).map(photoFile).filter(Boolean);
}

export async function clipboardPhotos(items) {
  const photos = [];
  for (const item of items) {
    // One copied photo may have several representations. Never read HTML or URLs.
    const type = item.types.find((mime) => mime.startsWith('image/') && allowed.has(mime));
    if (type) photos.push(photoFile(await item.getType(type)));
  }
  return photos.filter(Boolean);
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
  if (dy >= 60 && dy >= 1.5 * Math.abs(dx)) return 'close';
  if (Math.abs(dx) < 40 || Math.abs(dx) < 1.5 * Math.abs(dy)) return 'ignore';
  return dx < 0 ? 'next' : 'previous';
}

export function enablePhotoGestures(stage, zoom, navigate, close) {
  const pointers = new Map();
  let view = { scale: 1, x: 0, y: 0 };
  let origin, single, pendingTap;

  function cancelTap() {
    if (!pendingTap) return;
    clearTimeout(pendingTap.timer);
    pendingTap = null;
  }

  function apply(scale, x, y) {
    const photo = stage.firstElementChild;
    if (!photo?.naturalWidth) return;
    const { clientWidth: width, clientHeight: height } = stage;
    // object-fit: contain leaves empty space on one axis. Only pan the actual photo.
    const fit = Math.min(width / photo.naturalWidth, height / photo.naturalHeight);
    const limit = (offset, size, viewport) => {
      const edge = Math.max(0, (size * fit * scale - viewport) / 2);
      return Math.max(-edge, Math.min(edge, offset));
    };
    x = limit(x, photo.naturalWidth, width);
    y = limit(y, photo.naturalHeight, height);
    const zoomed = scale > 1;
    if (zoomed !== view.scale > 1) {
      stage.classList.toggle('zoomed', zoomed);
      zoom.textContent = zoomed ? '−' : '+';
      zoom.setAttribute('aria-label', zoomed ? 'Fit photo' : 'Zoom in');
    }
    view = { scale, x, y };
    photo.style.transform = zoomed ? `translate(${x}px, ${y}px) scale(${scale})` : '';
  }

  function point(event) {
    const rect = stage.getBoundingClientRect();
    return {
      x: event.clientX - rect.left - rect.width / 2,
      y: event.clientY - rect.top - rect.height / 2,
    };
  }

  function focus() {
    const [a, b] = pointers.values();
    if (!b) return a;
    return {
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    };
  }

  // Keep the point beneath the fingers fixed as their midpoint and distance change.
  function transform(initial, from, to, factor) {
    const scale = Math.min(5, Math.max(1, initial.scale * factor));
    const ratio = scale / initial.scale;
    apply(scale, to.x - (from.x - initial.x) * ratio, to.y - (from.y - initial.y) * ratio);
  }

  function toggleZoom(anchor) {
    cancelTap();
    if (view.scale > 1) apply(1, 0, 0);
    else transform(view, anchor, anchor, 2);
  }

  stage.onpointerdown = (event) => {
    if (event.button !== 0) return;
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, point(event));
    single = pointers.size === 1 && event.isPrimary;
    const start = focus();
    const doubleTap =
      single &&
      pendingTap &&
      pendingTap.type === event.pointerType &&
      Math.hypot(start.x - pendingTap.x, start.y - pendingTap.y) <= 32;
    cancelTap();
    origin = { view, focus: start, doubleTap };
  };
  stage.onpointermove = (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, point(event));
    const current = focus();
    if (pointers.size === 2) {
      transform(origin.view, origin.focus, current, current.distance / origin.focus.distance);
    } else if (pointers.size === 1 && origin.view.scale > 1) {
      transform(origin.view, origin.focus, current, 1);
    }
  };
  stage.onpointerup = stage.onpointercancel = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size) {
      // Continue panning from the remaining finger. A pinch never becomes a tap or swipe.
      origin = { view, focus: focus() };
      return;
    }
    if (!single || event.type === 'pointercancel') return;
    const end = point(event);
    const gesture = photoGesture(end.x - origin.focus.x, end.y - origin.focus.y);
    if (gesture === 'tap') {
      if (!stage.firstElementChild) return close();
      if (origin.doubleTap) return toggleZoom(end);
      // Wait for a second tap before fitting the photo or closing the viewer.
      const timer = setTimeout(() => {
        pendingTap = null;
        if (view.scale > 1) apply(1, 0, 0);
        else close();
      }, 300);
      pendingTap = { ...end, type: event.pointerType, timer };
      return;
    }
    if (view.scale > 1) return;
    if (gesture === 'close') return close();
    if (gesture === 'next') navigate(1);
    if (gesture === 'previous') navigate(-1);
  };

  // Trackpad pinch gestures arrive as Ctrl+wheel in browsers such as Chrome.
  stage.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      cancelTap();
      const anchor = point(event);
      transform(view, anchor, anchor, Math.exp(-event.deltaY / 100));
    },
    { passive: false },
  );
  zoom.onclick = () => toggleZoom({ x: 0, y: 0 });
  return () => {
    cancelTap();
    pointers.clear();
    apply(1, 0, 0);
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
  const zoom = viewerButton('Zoom in', '+');
  zoom.className = 'photo-zoom';
  const previous = viewerButton('Previous photo', '‹', () => navigate(-1));
  const next = viewerButton('Next photo', '›', () => navigate(1));
  previous.className = 'photo-previous';
  next.className = 'photo-next';
  const position = document.createElement('output');
  position.setAttribute('aria-live', 'polite');
  viewer.append(stage, viewerButton('Close photo', '×', close), zoom);
  const resetZoom = enablePhotoGestures(stage, zoom, navigate, close);
  if (slots.length > 1) viewer.append(previous, next, position);

  let restore,
    request = 0;
  async function show() {
    const current = ++request;
    restore?.();
    zoom.hidden = true;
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
    zoom.hidden = false;
    restore = () => {
      resetZoom();
      thumbnail.append(photo);
      thumbnail.style.height = '';
    };
  }

  function navigate(step) {
    if (!slots[index + step]) return;
    index += step;
    show();
  }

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
