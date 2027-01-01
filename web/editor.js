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

  function appendPhoto(field, id) {
    const photo = document.createElement('figure');
    photo.dataset.photo = id;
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
      if (photo) field = appendPhoto(field, photo);
    }
    refresh();
  }

  function selection() {
    const field = lastField ?? container.lastElementChild;
    const start = lastField ? field.selectionStart : field.value.length;
    const end = lastField ? field.selectionEnd : start;
    return { field, start, end };
  }

  function insert({ field, start, end }, ids) {
    const tail = field.value.slice(end);
    field.value = field.value.slice(0, start);
    for (const id of ids) field = appendPhoto(field, id);
    field.value = tail;
    refresh();
    field.focus({ preventScroll: true });
    field.setSelectionRange(0, 0);
    field.scrollIntoView({ block: 'nearest' });
  }

  function remove(photo) {
    const before = photo.previousElementSibling;
    const after = photo.nextElementSibling;
    const caret = before.value.length;
    before.value += after.value;
    after.remove();
    photo.remove();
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

  return { load, snapshot, selection, insert, remove, fields, resize };
}
