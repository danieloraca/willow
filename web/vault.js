// Wire format v1. See src/store.rs for terminal provisioning.
const utf8 = new TextEncoder();
const decode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const encode = (bytes) => btoa(String.fromCharCode(...bytes));
const headers = (token) => ({ Authorization: 'Bearer ' + token });
const aad = (revision) => utf8.encode('willow:1:' + revision);
const request = (url, options = {}) =>
  fetch(url, {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
    ...options,
  });

let previous, expires, previousUntil;
export function resetSearch() {
  clearTimeout(expires);
  previous = null;
}

export async function search(term) {
  const input = utf8.encode(term);
  if (!crypto.subtle || input.length > 1024) {
    resetSearch();
    throw new Error('Search unavailable. Check the connection or try a shorter phrase.');
  }
  const prefix =
    previous && Date.now() < previousUntil ? previous : crypto.getRandomValues(new Uint8Array(32));
  resetSearch();
  previous = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  previousUntil = Date.now() + 60_000;
  expires = setTimeout(resetSearch, 60_000);

  const config = await (await request('/config')).json();
  const salt = new Uint8Array([...decode(config.salt), ...prefix]);
  const base = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits']);
  input.fill(0);
  const material = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: config.rounds, hash: 'SHA-256' },
      base,
      512,
    ),
  );
  const key = await crypto.subtle.importKey('raw', material.subarray(0, 32), 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
  const proof = encode(material.subarray(32));
  material.fill(0);
  const started = Date.now();
  const reply = await request('/search', { method: 'POST', headers: headers(proof) });
  if (reply.status === 429) throw new Error('Too many searches. Try again in a minute.');
  if (!reply.ok) throw new Error('Could not complete search. Please try again.');
  const snapshot = await reply.json();
  if (!snapshot) return null;
  resetSearch();
  const { revision, token, sealed } = snapshot;
  try {
    const bytes = decode(sealed);
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes.subarray(0, 12),
        additionalData: aad(revision),
      },
      key,
      bytes.subarray(12),
    );
    const entries = JSON.parse(new TextDecoder().decode(plain));
    if (!Array.isArray(entries)) throw new Error();
    // A public search must never send a time zone. A missing hint mustn't block an unlock.
    reportTimeZone(token).catch(() => {});
    return { key, token, revision, entries, config, started };
  } catch {
    closeSession({ token });
    throw new Error('Could not verify saved data. No changes made. Check your backup.');
  }
}

async function reportTimeZone(token) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone) {
    await request('/session', {
      method: 'POST',
      headers: { ...headers(token), 'X-Time-Zone': zone },
    });
  }
}

export async function logins(session, before, ip) {
  const url = before ? '/session?before=' + before : '/session';
  const auth = headers(session.token);
  if (ip) auth['X-Login-IP'] = ip;
  const response = await request(url, { headers: auth });
  if (!response.ok) throw new Error('Sign-in history unavailable.');
  return response.json();
}

function fileParams(entryId, id, iv) {
  return {
    name: 'AES-GCM',
    iv,
    additionalData: utf8.encode('willow:file:1:' + entryId + ':' + id),
  };
}

export async function download(session, entryId, file, signal) {
  const timeout = AbortSignal.timeout(120_000);
  const response = await request('/files/' + encodeURIComponent(file.id), {
    headers: headers(session.token),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error('Download unavailable. Check your connection and session.');
  const sealed = new Uint8Array(await response.arrayBuffer());
  try {
    if (sealed.length !== file.size + 28) throw new Error();
    const data = await crypto.subtle.decrypt(
      fileParams(entryId, file.id, sealed.subarray(0, 12)),
      session.key,
      sealed.subarray(12),
    );
    return new Blob([data], { type: 'application/octet-stream' });
  } catch {
    throw new Error('File verification failed. Nothing downloaded.');
  }
}

async function addFiles(form, session, entries, pending) {
  const previous = new Set(session.entries.flatMap((e) => (e.files ?? []).map((f) => f.id)));
  let total = 0;
  for (const entry of entries) {
    for (const file of entry.files ?? []) {
      if (previous.delete(file.id)) continue;
      const source = pending.get(file.id);
      if (!source || source.size !== file.size) throw new Error('Select the file again.');
      total += source.size;
      if (total > session.config.max_upload) throw new Error('Too many bytes for one save.');
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = await crypto.subtle.encrypt(
        fileParams(entry.id, file.id, iv),
        session.key,
        await source.arrayBuffer(),
      );
      form.append('add:' + file.id, new Blob([iv, sealed]), 'blob');
    }
  }
  for (const id of previous) form.append('remove:' + id, '');
}

export async function save(session, entries, pending = new Map()) {
  const { revision, token, key, config } = session;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = utf8.encode(JSON.stringify(entries));
  if (data.length + 28 > config.max_bytes)
    throw new Error('Notebook is full. Changes are unsaved.');
  const encrypted = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: aad(revision + 1),
    },
    key,
    data,
  );
  const form = new FormData();
  form.append('notebook', new Blob([iv, encrypted]), 'blob');
  await addFiles(form, session, entries, pending);
  const response = await request('/data', {
    method: 'PUT',
    headers: { ...headers(token), 'X-Revision': String(revision) },
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (response.status === 409)
    throw new Error('Another save changed this journal. Copy your edits, then lock and reopen.');
  if (response.status === 401)
    throw new Error('Session ended. Copy your edits, then lock and reopen.');
  if (response.status === 413) throw new Error('Upload too large. Remove a file and try again.');
  if (!response.ok) throw new Error('Save failed. Please try again.');
  session.entries = entries;
  session.revision++;
}

export async function touch(session) {
  return request('/session', { method: 'POST', headers: headers(session.token) });
}

export function closeSession(session) {
  request('/session', { method: 'DELETE', headers: headers(session.token), keepalive: true }).catch(
    () => {},
  );
}
