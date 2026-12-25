// One protected connection per browser profile. The caller supplies a dedicated
// device key only after unlock. Never persist the key or an access token here.
const slot = 'hair-stills:renewal:v1';
const bytes = value => new TextEncoder().encode(value);

export function protectedSlot(win, client, journalId, accountId, key) {
  if (!win.navigator.locks?.request || typeof journalId !== 'string' || !journalId || typeof accountId !== 'string' || !accountId ||
      key?.algorithm?.name !== 'AES-GCM' || key.algorithm.length !== 256 || key.extractable !== false ||
      !key.usages.includes('encrypt') || !key.usages.includes('decrypt')) throw Error();
  const additionalData = bytes(JSON.stringify([slot, win.location.origin, client, journalId, accountId]));
  const params = iv => ({ name: 'AES-GCM', iv, additionalData });
  const storage = win.localStorage;
  const read = () => storage.getItem(slot);
  let snapshot = read();
  return {
    current: () => snapshot !== null && read() === snapshot,
    // A rotating grant must be exchanged and replaced before another tab
    // can spend it. Forget uses only the short storage lock below.
    serialize(exchange) {
      return win.navigator.locks.request(slot + ':exchange', exchange);
    },
    async load(latest = false) {
      if (latest) snapshot = read();
      if (!snapshot || snapshot.length > 16000) throw Error();
      const data = Uint8Array.from(atob(snapshot), c => c.charCodeAt(0));
      const plain = await crypto.subtle.decrypt(params(data.slice(0, 12)), key, data.slice(12));
      return JSON.parse(new TextDecoder().decode(plain));
    },
    async save(value, active, first = false) {
      // Queue before encryption so a later forget wins even on the first save.
      await win.navigator.locks.request(slot, async () => {
        if (!active() || (first && snapshot !== null) || snapshot !== read()) throw Error();
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const encrypted = await crypto.subtle.encrypt(params(iv), key, bytes(JSON.stringify(value)));
        const next = btoa(String.fromCharCode(...iv, ...new Uint8Array(encrypted)));
        if (!active() || snapshot !== read()) throw Error();
        storage.setItem(slot, next);
        snapshot = next;
      });
    },
    async invalidate() {
      await win.navigator.locks.request(slot, () => {
        if (snapshot === read()) storage.removeItem(slot);
      });
    },
  };
}

export function forgetSaved(win) {
  return win.navigator.locks.request(slot, () => win.localStorage.removeItem(slot));
}
