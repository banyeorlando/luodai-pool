function read(storage, key) {
  try { return storage().getItem(key); } catch { return null; }
}

function write(storage, key, value) {
  try {
    storage().setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function createRackStorage(key, device, tab) {
  let observed = read(device, key);
  return {
    load(restore) {
      observed = read(device, key);
      return restore(read(tab, key)) ?? restore(observed);
    },
    save(value, claim = false) {
      const tabSaved = write(tab, key, value);
      // Navigation and a finishing animation preserve their own tab without stealing another tab's save.
      if (!claim && read(device, key) !== observed) return tabSaved;
      if (!write(device, key, value)) return tabSaved;
      observed = value;
      return true;
    },
  };
}
