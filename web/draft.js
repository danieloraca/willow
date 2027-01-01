import { save } from './vault.js';

// A new entry stays in autosave mode until the writer leaves it.
export class Draft {
  #autosave;
  #timer;
  #version = 0;
  dirty = false;
  saving = false;

  constructor(entry, autosave) {
    this.id = entry?.id;
    if (!entry) this.#autosave = autosave;
  }

  changed() {
    this.dirty = true;
    this.#version++;
    this.#schedule();
  }

  #schedule() {
    if (!this.#autosave || this.saving || this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#autosave();
    }, 5000);
  }

  close() {
    clearTimeout(this.#timer);
    this.#autosave = null;
  }

  async persist(session, entry, pendingFiles) {
    clearTimeout(this.#timer);
    this.#timer = null;
    const version = this.#version;
    const entries = session.entries.filter((e) => e.id !== this.id);
    const id = entry ? this.id ?? crypto.randomUUID() : undefined;
    if (entry) {
      entries.unshift({ ...entry, id });
      entries.sort((a, b) => b.date.localeCompare(a.date));
    }
    this.saving = true;
    try {
      await save(session, entries, pendingFiles);
      this.id = id;
      this.dirty = this.#version !== version;
    } finally {
      this.saving = false;
      if (this.#version !== version) this.#schedule();
    }
  }
}
