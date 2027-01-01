import './landscape.js';
import { articleUrl, fieldGuide, find, loadIndex } from './guide.js';
import * as vault from './vault.js';
import { Draft } from './draft.js';
import { attachmentCaret, createEditor } from './editor.js';
import { clipboardPhotos, mediaType, pastedPhotos, previewFile, renderLinks } from './previews.js';

const index = loadIndex();
const $ = (id) => document.getElementById(id);
const query = $('query');
const editor = createEditor($('writing'));
const fields = [$('title'), $('date')];
let files = [];
let pickerPosition;
const pendingFiles = new Map();
const fileViews = new Map();
let session = null;
let draft,
  busy = false,
  generation = 0;
let lastActivity = 0,
  lastTouch = 0;

function node(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function results([heading, matches]) {
  $('heading').textContent = heading;
  $('matches').replaceChildren();
  for (const [topic, title, body, id] of matches) {
    const article = document.createElement('article');
    article.append(node('small', topic));
    if (id) {
      // No external URL in the DOM for speculative navigation or preview fetches.
      const button = node('button', title);
      button.className = 'article-link';
      button.title = 'Open on Wikipedia in a new tab';
      button.onclick = () => window.open(articleUrl(id), '_blank', 'noopener,noreferrer');
      const heading = document.createElement('h3');
      heading.append(button);
      article.append(heading);
    } else {
      article.append(node('h3', title), node('p', body));
    }
    $('matches').append(article);
  }
  $('public').classList.add('open');
  $('results').hidden = false;
  window.scrollTo(0, 0);
}

function home() {
  vault.resetSearch();
  $('public').classList.remove('open');
  $('results').hidden = true;
  $('matches').replaceChildren();
  $('notice').textContent = query.value = '';
  window.scrollTo(0, 0);
}

$('home').onclick = $('clear').onclick = () => {
  if (!busy) home();
  query.focus();
};
$('guide').onclick = () => {
  if (!busy) {
    home();
    results(fieldGuide);
  }
};
$('about').onclick = () => $('details').showModal();
$('dismiss').onclick = () => $('details').close();

const logins = $('logins');
const ipFilter = $('login-ip');
const loginList = $('login-list');

let loginRequest = 0;
let cursors = [null];
let nextCursor = null;

async function loadLogins() {
  const request = ++loginRequest;
  const ip = ipFilter.value;
  loginList.replaceChildren();
  $('login-page').textContent = 'Loading…';
  $('retry-logins').hidden = true;
  $('newer-logins').disabled = $('older-logins').disabled = ipFilter.disabled = true;
  try {
    const { rows, addresses, next } = await vault.logins(session, cursors.at(-1), ip);
    if (request !== loginRequest) return;
    if (addresses) {
      const total = addresses.reduce((sum, [, count]) => sum + count, 0);
      ipFilter.replaceChildren(new Option(`All IP addresses (${total})`, ''));
      for (const [address, count] of addresses)
        ipFilter.add(new Option(`${address} (${count})`, address));
      ipFilter.value = ip;
    }
    for (const login of rows) {
      const row = document.createElement('tr');
      const address = node('td', login.ip);
      if (login.current) address.append(node('small', 'This session'));
      row.append(
        address,
        node('td', new Date(login.signed_in_at * 1000).toLocaleString()),
        node('td', login.time_zone ?? 'Unknown'),
      );
      loginList.append(row);
    }
    nextCursor = next;
    $('login-page').textContent = rows.length ? 'Page ' + cursors.length : 'No sign-ins';
    $('older-logins').disabled = !next;
  } catch {
    if (request !== loginRequest) return;
    $('login-page').textContent = 'Could not load sign-ins.';
    $('retry-logins').hidden = false;
  } finally {
    if (request === loginRequest) {
      $('newer-logins').disabled = cursors.length === 1;
      ipFilter.disabled = !ipFilter.options.length;
    }
  }
}

function journalView(historyOpen) {
  loginRequest++;
  cursors = [null];
  nextCursor = null;
  ipFilter.replaceChildren();
  loginList.replaceChildren();
  $('login-page').textContent = '';
  $('journal-heading').textContent = historyOpen ? 'Sign-ins' : 'My journal';
  $('notebook').hidden = $('show-logins').hidden = historyOpen;
  logins.hidden = $('back-journal').hidden = !historyOpen;
  if (historyOpen) {
    clearPreviews();
    loadLogins();
  } else if (session) {
    editor.resize();
    renderFiles();
    updateLinks();
  }
}

function navigateJournal() {
  if (!session) return;
  const historyOpen = location.hash === '#sign-ins' && history.state?.signIns;
  journalView(Boolean(historyOpen));
  $(historyOpen ? 'back-journal' : 'show-logins').focus();
  window.scrollTo(0, 0);
}

$('show-logins').onclick = () => {
  history.pushState({ signIns: true }, '', '#sign-ins');
  navigateJournal();
};
$('back-journal').onclick = () => history.back();
window.addEventListener('popstate', navigateJournal);
$('older-logins').onclick = () => {
  cursors.push(nextCursor);
  loadLogins();
};
$('newer-logins').onclick = () => {
  cursors.pop();
  loadLogins();
};
ipFilter.onchange = () => {
  cursors = [null];
  loadLogins();
};
$('retry-logins').onclick = loadLogins;

for (const button of $('suggestions').children) {
  button.onclick = () => {
    if (busy) return;
    query.value = button.textContent.trim();
    $('search').requestSubmit();
  };
}

$('search').onsubmit = async (event) => {
  event.preventDefault();
  if (busy || !query.value) return;
  busy = true;
  const attempt = generation;
  const term = query.value;
  const pending = vault.search(term);
  query.value = $('notice').textContent = '';
  query.focus();
  $('search').setAttribute('aria-busy', 'true');
  try {
    const unlocked = await pending;
    if (generation !== attempt) {
      if (unlocked) vault.closeSession(unlocked);
      return;
    }
    if (!unlocked) {
      const catalog = await index;
      if (generation === attempt) results(find(term, catalog));
      return;
    }
    session = unlocked;
    lastActivity = lastTouch = Date.now();
    home();
    $('details').close();
    $('public').hidden = true;
    $('journal').hidden = false;
    edit(session.entries[0]);
  } catch (error) {
    if (generation !== attempt) return;
    const catalog = await index;
    if (generation !== attempt) return;
    results(find(term, catalog));
    $('notice').textContent =
      error instanceof TypeError ? 'Search interrupted. Check your connection.' : error.message;
  } finally {
    busy = false;
    $('search').removeAttribute('aria-busy');
  }
};

function today() {
  const d = new Date();
  return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function renderList() {
  const filter = $('filter').value.toLowerCase();
  const list = $('entries');
  list.replaceChildren();
  for (const entry of session.entries) {
    const names = (entry.files ?? []).map((file) => file.name);
    if (
      ![entry.title, entry.body, entry.date, ...names].some((s) => s.toLowerCase().includes(filter))
    )
      continue;
    const button = document.createElement('button');
    button.append(
      node('small', entry.date),
      node('strong', entry.title || entry.body.trim().slice(0, 60) || names[0]),
    );
    button.classList.toggle('active', draft.id === entry.id);
    button.onclick = () => {
      if (canLeave()) edit(entry);
    };
    list.append(button);
  }
  if (!list.childElementCount)
    list.append(node('p', filter ? 'No matching entries' : 'Your first entry starts here.'));
}

function fileSize(size) {
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KiB';
  return (size / 1024 / 1024).toFixed(1) + ' MiB';
}

async function downloadFile(file, button) {
  const active = session;
  const selection = files;
  button.disabled = true;
  $('file-status').textContent = 'Decrypting…';
  try {
    const blob = await vault.download(active, draft.id, file);
    if (session !== active || files !== selection || !button.isConnected) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = file.name.replace(/[\\/\u0000-\u001f]/g, '_');
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    $('file-status').textContent = 'Downloaded copies are not encrypted by Willow.';
  } catch (error) {
    if (session === active && files === selection) $('file-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

let movingPhoto;
function cancelMove() {
  if (!movingPhoto) return;
  movingPhoto.button.setAttribute('aria-pressed', 'false');
  movingPhoto = null;
  $('move-hint').hidden = true;
  $('writing').classList.remove('moving');
}

function moveButton(name, place) {
  const button = node('button', 'Move');
  button.setAttribute('aria-label', 'Move ' + name);
  button.setAttribute('aria-pressed', 'false');
  button.onclick = () => {
    if ($('attach').disabled) return;
    const selected = movingPhoto?.button === button;
    cancelMove();
    if (selected) return;
    movingPhoto = { button, place };
    button.setAttribute('aria-pressed', 'true');
    $('move-hint').hidden = false;
    $('writing').classList.add('moving');
  };
  return button;
}

function placePhoto(event) {
  if (!movingPhoto || !event.target.matches('textarea') || $('attach').disabled) return;
  if (event.type === 'keydown' && (event.key !== 'Enter' || event.isComposing)) return;
  event.preventDefault();
  const { place } = movingPhoto;
  cancelMove();
  if (place(editor.selection(event.target))) {
    updateLinks();
    changed();
  }
}
$('writing').addEventListener('click', placePhoto);
$('writing').addEventListener('keydown', placePhoto);
$('cancel-move').onclick = cancelMove;

function clearPreviews() {
  cancelMove();
  pickerPosition = null;
  for (const view of fileViews.values()) view.controller.abort();
  fileViews.clear();
  for (const photo of $('writing').querySelectorAll('figure')) photo.replaceChildren();
  $('files').replaceChildren();
  $('links').replaceChildren();
}

function renderFiles() {
  $('file-status').textContent = '';
  const { max_files, max_upload } = session.config;
  $('limits').textContent = max_files + ' per entry · ' + max_upload / 1048576 + ' MiB per save';
  const inline = new Map(
    [...$('writing').querySelectorAll('figure')].map((photo) => [photo.dataset.photo, photo]),
  );
  for (const file of files) {
    if (fileViews.has(file.id)) continue;
    let photo = inline.get(file.id);
    const item = photo ?? document.createElement('li');
    const label = node('div', file.name);
    const controller = new AbortController();
    previewFile(
      item,
      file,
      () => pendingFiles.get(file.id) ?? vault.download(session, draft.id, file, controller.signal),
      controller.signal,
    );
    const download = node('button', 'Download');
    download.setAttribute('aria-label', 'Download ' + file.name);
    download.onclick = () => downloadFile(file, download);
    download.hidden = pendingFiles.has(file.id);
    const size = node('small', fileSize(file.size));
    if (photo) label.title = file.name;
    else label.append(size);
    if (download.hidden) size.append(' · Pending save');
    item.append(label);
    if (mediaType(file.name, file.type)?.startsWith('image/')) {
      item.append(
        moveButton(file.name, (position) => {
          if (photo) return editor.move(photo, position);
          // Bring older attachments into the text with their existing preview.
          [photo] = editor.insert(attachmentCaret(position), [file.id]);
          size.remove();
          label.title = file.name;
          photo.append(...item.childNodes);
          item.remove();
          return true;
        }),
      );
    }
    item.append(download);
    // When an upload completes, leave the preview, viewer and caret in place.
    fileViews.set(file.id, {
      controller,
      saved() {
        size.textContent = fileSize(file.size);
        download.hidden = false;
      },
    });
    const remove = node('button', 'Remove');
    remove.setAttribute('aria-label', 'Remove ' + file.name);
    remove.onclick = () => {
      if ($('attach').disabled) return;
      files = files.filter((f) => f.id !== file.id);
      pendingFiles.delete(file.id);
      controller.abort();
      fileViews.delete(file.id);
      if (photo) {
        editor.remove(photo);
        updateLinks();
      } else item.remove();
      $('file-status').textContent = '';
      changed();
    };
    item.append(remove);
    if (!photo) $('files').append(item);
  }
}

function selectFiles(selected, position) {
  if (!session || $('attach').disabled || !selected.length) return;
  const { max_files, max_upload } = session.config;
  const total = [...pendingFiles.values(), ...selected].reduce((n, f) => n + f.size, 0);
  if (files.length + selected.length > max_files || total > max_upload) {
    $('file-status').textContent = 'Selection exceeds the limit. Choose fewer or smaller files.';
    return;
  }
  const photoIds = [];
  for (const file of selected) {
    const id = crypto.randomUUID().replaceAll('-', '');
    const type = mediaType(file.name, file.type);
    if (type?.startsWith('image/')) photoIds.push(id);
    files.push({ id, name: file.name, size: file.size, type });
    pendingFiles.set(id, file);
  }
  if (position && photoIds.length) {
    editor.insert(position, photoIds);
    updateLinks();
  }
  changed();
  renderFiles();
}

$('attach').onclick = () => {
  pickerPosition = attachmentCaret(editor.selection());
  $('picker').click();
};
$('picker').oncancel = () => {
  pickerPosition = null;
};
$('picker').onchange = (event) => {
  const selected = [...event.target.files];
  event.target.value = '';
  const position = pickerPosition;
  pickerPosition = null;
  if (position) selectFiles(selected, position);
};
$('page').addEventListener('paste', (event) => {
  if (!session || $('notebook').hidden || $('attach').disabled) return;
  const photos = pastedPhotos(event.clipboardData);
  if (!photos.length) return;
  event.preventDefault();
  selectFiles(photos, editor.selection());
});

const pastePhoto = $('paste-photo');
pastePhoto.hidden = !navigator.clipboard?.read;
pastePhoto.onclick = async () => {
  const target = draft;
  if (!target || $('attach').disabled) return;
  const position = editor.selection();
  const original = position.field.value;
  pastePhoto.disabled = true;
  try {
    const photos = await clipboardPhotos(await navigator.clipboard.read());
    if (draft !== target || $('notebook').hidden) return;
    if (photos.length) {
      const unchanged = position.field.isConnected && position.field.value === original;
      selectFiles(photos, unchanged ? position : editor.selection());
    } else $('file-status').textContent = 'Copy a photo first, then try again.';
  } catch {
    if (draft === target)
      $('file-status').textContent = 'Could not read the clipboard. Paste into the note or attach a file.';
  } finally {
    pastePhoto.disabled = false;
  }
};

for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (type === 'drop' && $('page').contains(event.target))
      selectFiles([...event.dataTransfer.files]);
  });
}

const textSize = $('text-size');
function applyTextSize() {
  $('page').style.setProperty('--text-size', Number(textSize.value) / 16 + 'rem');
  editor.resize();
}
try {
  const saved = localStorage.getItem('textSize');
  if ([...textSize.options].some((option) => option.value === saved)) textSize.value = saved;
} catch {
  // Storage can be blocked. The selector still works for this page.
}
applyTextSize();
textSize.onchange = () => {
  applyTextSize();
  try {
    localStorage.setItem('textSize', textSize.value);
  } catch {
    // Keep the chosen size even when it cannot be remembered.
  }
};

function edit(entry) {
  clearPreviews();
  draft?.close();
  draft = new Draft(entry, () => persist('autosave'));
  pendingFiles.clear();
  files = [...(entry?.files ?? [])];
  editor.load(entry);
  renderFiles();
  $('title').value = entry?.title ?? '';
  updateLinks();
  $('date').value = entry?.date ?? today();
  $('status').textContent = entry ? 'Saved' : 'New entry';
  $('remove').hidden = !entry;
  renderList();
}

function canLeave() {
  return !draft.saving && (!draft.dirty || confirm('Discard unsaved changes?'));
}
function savingState(value, automatic = false) {
  if (value && !automatic) cancelMove();
  $('attach').disabled = value && !automatic;
  [...fields, ...editor.fields()].forEach((el) => (el.readOnly = value && !automatic));
  $('save').disabled = $('remove').disabled = $('new').disabled = value;
}
async function persist(action) {
  if (!session || draft.saving) return;
  const automatic = action === 'autosave';
  const active = session;
  let entry;
  if (action === 'delete') {
    if (!draft.id || !confirm('Delete this entry permanently?')) return;
  } else {
    if (!$('date').validity.valid) {
      if (!automatic) $('date').reportValidity();
      return;
    }
    entry = {
      date: $('date').value,
      title: $('title').value.trim(),
      ...editor.snapshot(),
      files: [...files],
    };
    if (!entry.title && !entry.body.trim() && !files.length) {
      if (!automatic) $('status').textContent = 'Add a title, text or a file first.';
      return;
    }
  }
  const uploads = new Map(pendingFiles);
  savingState(true, automatic);
  $('status').textContent = 'Saving…';
  try {
    await draft.persist(active, entry, uploads);
    if (session !== active) return;
    if (!automatic) $('filter').value = '';
    if (action === 'delete') {
      edit(active.entries[0]);
      $('status').textContent = 'Entry deleted';
      return;
    }
    for (const id of uploads.keys()) {
      pendingFiles.delete(id);
      fileViews.get(id)?.saved();
    }
    if (!automatic) $('title').value = entry.title;
    $('remove').hidden = false;
    renderList();
    $('status').textContent = draft.dirty ? 'Unsaved changes' : automatic ? 'Autosaved' : 'Saved';
  } catch (error) {
    if (session === active)
      $('status').textContent =
        error instanceof TypeError
          ? 'Save unconfirmed. Check your connection and retry.'
          : error.message;
  } finally {
    if (session === active) savingState(false);
  }
}

function lock() {
  generation++;
  if (location.hash === '#sign-ins') history.replaceState(null, '', location.pathname);
  if (session) vault.closeSession(session);
  draft?.close();
  session = draft = null;
  journalView(false);
  pendingFiles.clear();
  files = [];
  $('picker').value = $('file-status').textContent = '';
  clearPreviews();
  editor.load();
  savingState(false);
  fields.forEach((el) => (el.value = ''));
  $('filter').value = $('status').textContent = '';
  $('entries').replaceChildren();
  $('warning').hidden = true;
  $('journal').hidden = true;
  $('public').hidden = false;
  home();
}

$('exit').onclick = () => {
  if (canLeave()) lock();
};
$('filter').oninput = renderList;
$('new').onclick = () => {
  if (!canLeave()) return;
  edit();
  $('title').focus();
};
$('save').onclick = () => persist('save');
$('remove').onclick = () => persist('delete');
function changed() {
  cancelMove();
  draft.changed();
  $('status').textContent = 'Unsaved changes';
}
fields.forEach((el) => (el.oninput = changed));
function updateLinks() {
  renderLinks($('links'), editor.fields().map((field) => field.value).join('\n'));
}
$('writing').addEventListener('input', () => {
  changed();
  updateLinks();
});
window.addEventListener('keydown', (e) => {
  if (!session) return;
  if (!logins.hidden) {
    if (e.key === 'Escape') history.back();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    persist('save');
  }
  if (e.key === 'Escape' && movingPhoto) cancelMove();
  else if (e.key === 'Escape' && canLeave()) lock();
});
window.addEventListener('beforeunload', (e) => {
  if (draft?.dirty || draft?.saving) {
    e.preventDefault();
    e.returnValue = true;
  }
});
window.addEventListener('pagehide', lock);

function checkExpiry() {
  if (!session) return;
  const deadline = Math.min(
    lastActivity + session.config.idle * 1000,
    session.started + session.config.lifetime * 1000,
  );
  const remaining = deadline - Date.now();
  if (remaining <= 0) return lock();
  $('warning').hidden = remaining > 60_000;
  if (!$('warning').hidden) {
    $('warning').textContent =
      'Locking in ' + Math.ceil(remaining / 1000) + 's. Save any unsaved changes.';
  }
}
document.addEventListener('visibilitychange', checkExpiry);
setInterval(checkExpiry, 1000);
for (const type of ['keydown', 'pointerdown', 'input', 'wheel']) {
  window.addEventListener(
    type,
    async () => {
      checkExpiry();
      if (!session) return;
      lastActivity = Date.now();
      if (lastActivity - lastTouch < 30_000) return;
      lastTouch = lastActivity;
      const active = session;
      try {
        const response = await vault.touch(active);
        if (active === session && response.status === 401) {
          if (!draft.dirty) lock();
          else $('status').textContent = 'Session ended. Copy your edits before locking.';
        }
      } catch {
        if (active === session) $('status').textContent = 'Offline. Save when you reconnect.';
      }
    },
    { passive: true, capture: true },
  );
}
