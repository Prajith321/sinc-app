/**
 * Splits large values across several keys of a small key-value store.
 * Dependency-free so it can be unit tested with plain Node.
 */
export interface KeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export interface AuthStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

// SecureStore keys may only contain alphanumerics, ".", "-" and "_".
export const safeKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, '_');

/**
 * A value lives in one of two slots, and one small entry says which slot and how many parts ("3" or "3b").
 * A new value goes into the free slot and that entry is changed last, in a single write. So if the phone
 * closes the app halfway, the old value is still there: a member never loses their login that way.
 */
export function createChunkedStorage(store: KeyValueStore, chunkSize = 1800): AuthStorage {
  type Slot = '' | 'b';
  const pointerKey = (key: string) => `${safeKey(key)}.chunks`;
  const chunkKey = (key: string, slot: Slot, i: number) => `${safeKey(key)}.${slot}${i}`;

  async function readPointer(key: string): Promise<{ slot: Slot; count: number } | null> {
    const match = /^(\d+)(b?)$/.exec((await store.getItemAsync(pointerKey(key))) ?? '');
    return match ? { count: Number(match[1]), slot: match[2] as Slot } : null;
  }

  /** Parts are written first to last and deleted last to first, so what an interruption leaves has no gaps. */
  async function clearSlot(key: string, slot: Slot, atLeast = 0): Promise<void> {
    let count = atLeast;
    while ((await store.getItemAsync(chunkKey(key, slot, count))) !== null) count++;
    while (count > 0) await store.deleteItemAsync(chunkKey(key, slot, --count));
  }

  async function removeAll(key: string): Promise<void> {
    const pointer = await readPointer(key);
    await store.deleteItemAsync(pointerKey(key));
    for (const slot of ['', 'b'] as const) await clearSlot(key, slot, pointer?.slot === slot ? pointer.count : 0);
  }

  // One at a time, so a read never meets a half-finished save.
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = last.then(run, run);
    last = result;
    return result;
  }

  return {
    getItem: (key) =>
      inTurn(async () => {
        const pointer = await readPointer(key);
        if (!pointer) return null;
        const parts = await Promise.all(Array.from({ length: pointer.count }, (_, i) => store.getItemAsync(chunkKey(key, pointer.slot, i))));
        if (parts.some((p) => p == null)) {
          // Damaged: treat as signed out rather than crash.
          await removeAll(key);
          return null;
        }
        return parts.join('');
      }),
    setItem: (key, value) =>
      inTurn(async () => {
        const old = (await readPointer(key))?.slot ?? 'b';
        const free: Slot = old === 'b' ? '' : 'b';
        await clearSlot(key, free);
        let count = 0;
        do {
          await store.setItemAsync(chunkKey(key, free, count), value.slice(count * chunkSize, (count + 1) * chunkSize));
          count++;
        } while (count * chunkSize < value.length);
        await store.setItemAsync(pointerKey(key), `${count}${free}`);
        await clearSlot(key, old);
      }),
    removeItem: (key) => inTurn(() => removeAll(key)),
  };
}
