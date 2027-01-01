// Offsets use the same UTF-16 units as textarea selections. Equal offsets keep
// adjacent photos in paste order. Older entries have only a plain body.
export function splitBody({ body = '', inlinePhotos = [], files = [] } = {}) {
  const available = new Set(files.map((file) => file.id));
  const parts = [];
  let start = 0;
  for (const { id, offset } of inlinePhotos) {
    if (
      !Number.isInteger(offset) ||
      offset < start ||
      offset > body.length ||
      !available.delete(id)
    )
      continue;
    parts.push({ text: body.slice(start, offset), photo: id });
    start = offset;
  }
  parts.push({ text: body.slice(start) });
  return parts;
}

export function joinBody(parts) {
  let body = '';
  const inlinePhotos = [];
  for (const { text, photo } of parts) {
    body += text;
    if (photo) inlinePhotos.push({ id: photo, offset: body.length });
  }
  return inlinePhotos.length ? { body, inlinePhotos } : { body };
}

// Attaching a file inserts at the active end of a selection without deleting text.
export function attachmentCaret({ field, start, end }) {
  const offset = field.selectionDirection === 'backward' ? start : end;
  return { field, start: offset, end: offset };
}

// Removing the photo joins its two text fields. Translate a destination in
// the second field into the corresponding caret in the joined text.
export function moveDestination(photo, selection) {
  let { field, start } = attachmentCaret(selection);
  const before = photo.previousElementSibling;
  if (field === photo.nextElementSibling) {
    start += before.value.length;
    field = before;
  }
  if (field === before && start === before.value.length) return null;
  return { field, start, end: start };
}

// Keep the browser's plain-text editing, selection and paste behavior on
// either side of each photo. No HTML or temporary blob URLs enter the journal.
export function createEditor(container) {
  const first = container.firstElementChild;
  const placeholder = first.placeholder;
  const fields = () => [...container.querySelectorAll('textarea')];
  const autoSize = CSS.supports('field-sizing', 'content');
  let lastField;
  container.addEventListener('focusin', (event) => {
    if (event.target.matches('textarea')) lastField = event.target;
  });
  container.addEventListener('keydown', (event) => {
    const field = event.target;
    if (
      !field.matches('textarea') ||
      field.selectionStart !== field.selectionEnd ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing
    )
      return;
    const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    let next;
    if (back && field.selectionStart === 0)
      next = field.previousElementSibling?.previousElementSibling;
    if (forward && field.selectionEnd === field.value.length)
      next = field.nextElementSibling?.nextElementSibling;
    if (!next) return;
    event.preventDefault();
    next.focus();
    const offset = back ? next.value.length : 0;
    next.setSelectionRange(offset, offset);
  });

  function resize() {
    if (autoSize) return;
    for (const field of fields()) {
      field.style.height = '';
      if (container.childElementCount > 1) field.style.height = field.scrollHeight + 'px';
    }
  }
  if (!autoSize) {
    container.addEventListener('input', resize);
    window.addEventListener('resize', resize);
  }

  function refresh() {
    first.placeholder = container.childElementCount === 1 ? placeholder : '';
    fields().forEach((field, i) => {
      field.rows = 1;
      if (i) field.setAttribute('aria-label', 'Entry text after photo ' + i);
    });
    resize();
  }

  function newPhoto(id) {
    const photo = document.createElement('figure');
    photo.dataset.photo = id;
    return photo;
  }

  function appendPhoto(field, photo) {
    const next = first.cloneNode();
    next.removeAttribute('id');
    next.placeholder = '';
    next.value = '';
    field.after(photo, next);
    return next;
  }

  function load(entry) {
    lastField = null;
    container.replaceChildren(first);
    let field = first;
    for (const { text, photo } of splitBody(entry)) {
      field.value = text;
      if (photo) field = appendPhoto(field, newPhoto(photo));
    }
    refresh();
  }

  function selection(field = lastField) {
    if (field) return { field, start: field.selectionStart, end: field.selectionEnd };
    field = container.lastElementChild;
    return { field, start: field.value.length, end: field.value.length };
  }

  function place({ field, start, end }, photos) {
    const tail = field.value.slice(end);
    field.value = field.value.slice(0, start);
    for (const photo of photos) field = appendPhoto(field, photo);
    field.value = tail;
    refresh();
    field.focus({ preventScroll: true });
    field.setSelectionRange(0, 0);
    field.scrollIntoView({ block: 'nearest' });
  }

  function insert(position, ids) {
    const photos = ids.map(newPhoto);
    place(position, photos);
    return photos;
  }

  function detach(photo) {
    const before = photo.previousElementSibling;
    const after = photo.nextElementSibling;
    const caret = before.value.length;
    before.value += after.value;
    after.remove();
    photo.remove();
    return { before, caret };
  }

  function move(photo, position) {
    const destination = moveDestination(photo, position);
    if (!destination) return false;
    detach(photo);
    place(destination, [photo]);
    return true;
  }

  function remove(photo) {
    const { before, caret } = detach(photo);
    refresh();
    before.focus({ preventScroll: true });
    before.setSelectionRange(caret, caret);
  }

  function snapshot() {
    return joinBody(
      fields().map((field) => ({
        text: field.value,
        photo: field.nextElementSibling?.dataset.photo,
      })),
    );
  }

  return { load, snapshot, selection, insert, move, remove, fields, resize };
}
