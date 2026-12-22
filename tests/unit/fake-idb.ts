// The browser's database, as much of it as the app uses: stores of values by key, in transactions that end later, or
// are aborted (a full disk aborts one, and says it in no other way).

export interface FakeDb {
  /** what is stored: database/store → key → value */
  stores: Map<string, Map<string, unknown>>;
  /** the disk is full; the browser refuses it altogether */
  full: boolean;
  refused: boolean;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function fakeIndexedDb(): FakeDb {
  const g = globalThis as any;
  const fake: FakeDb = { stores: new Map(), full: false, refused: false };
  g.IDBKeyRange = { bound: (a: string, b: string) => ({ a, b }) };
  const inside = (r: any, k: string) => (typeof r === 'string' ? k === r : !r || (k >= r.a && k <= r.b));
  const known = new Set<string>();

  const transaction = (db: string, names: string | string[], mode: string) => {
    const t: any = { error: null };
    const acts: (() => void)[] = [];
    queueMicrotask(() => {
      if (fake.full && mode === 'readwrite') {
        t.error = new Error('QuotaExceededError');
        return t.onabort?.();
      }
      for (const a of acts) a();
      t.oncomplete?.();
    });
    t.objectStore = (name: string) => {
      if (![names].flat().includes(name)) throw new Error('NotFoundError');
      const m = fake.stores.get(`${db}/${name}`)!;
      const act = (f: () => unknown) => {
        const req: any = {};
        acts.push(() => (req.result = f()));
        return req;
      };
      const all = (r: any, n = Infinity) =>
        [...m]
          .filter(([k]) => inside(r, k))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .slice(0, n);
      return {
        // (a copy, as the real one makes; a Blob is not copied here)
        put: (v: any, k?: string) => act(() => m.set(k ?? v.id, v instanceof Blob ? v : structuredClone(v))),
        get: (k: string) => act(() => m.get(k)),
        getAll: (r?: any, n?: number) => act(() => all(r, n).map(([, v]) => v)),
        getAllKeys: () => act(() => all(null).map(([k]) => k)),
        delete: (r: any) => act(() => all(r).forEach(([k]) => m.delete(k))),
        clear: () => act(() => m.clear()),
      };
    };
    return t;
  };

  g.indexedDB = {
    open(db: string) {
      const r: any = {
        result: {
          createObjectStore: (n: string) => fake.stores.set(`${db}/${n}`, new Map()),
          transaction: (names: string | string[], mode: string) => transaction(db, names, mode),
        },
      };
      queueMicrotask(() => {
        if (fake.refused) {
          r.error = new Error('UnknownError');
          return r.onerror?.();
        }
        if (!known.has(db)) r.onupgradeneeded?.();
        known.add(db);
        r.onsuccess?.();
      });
      return r;
    },
  };
  return fake;
}
