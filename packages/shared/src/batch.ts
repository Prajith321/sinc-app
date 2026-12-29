const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Turns "load these ids" into a loader for one id: every id asked for within a moment is read in one request.
 * An id that is not a UUID finds nothing; the database would refuse the whole batch because of it.
 * `accepts` replaces that check for keys that are not ids.
 * For rows that each load their own record, such as the posts shared in a conversation.
 */
export function batchLoader<T>(load: (ids: string[]) => Promise<Map<string, T>>, { waitMs = 10, accepts = (id: string) => UUID.test(id) } = {}): (id: string) => Promise<T | null> {
  let batch: { ids: Set<string>; result: Promise<Map<string, T>> } | null = null;
  return async (id) => {
    if (!accepts(id)) return null;
    if (!batch) {
      const ids = new Set<string>();
      const result = new Promise<void>((resolve) => setTimeout(resolve, waitMs)).then(() => {
        batch = null;
        return load([...ids]);
      });
      batch = { ids, result };
    }
    batch.ids.add(id);
    return (await batch.result).get(id) ?? null;
  };
}
