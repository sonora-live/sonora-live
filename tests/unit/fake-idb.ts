// The browser's database, as much of it as the app uses: stores of values by key, in transactions that end later, or
// are aborted (a full disk aborts one, and says it in no other way).

export interface FakeDb {
  /** what is stored: database/store → key → value */
  stores: Map<string, Map<string, unknown>>;
  /** the disk is full (a function: looked at when something is written); the browser refuses it altogether */
  full: boolean | (() => boolean);
  refused: boolean;
  /** a private window of Safari before 18.4: no files */
  noFiles?: boolean;
  /** the browser closes every connection (`told`: the page hears of it) */
  close(told: boolean): void;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function fakeIndexedDb(): FakeDb {
  const g = globalThis as any;
  const open = new Set<{ closed: boolean; onclose?: () => void }>();
  const fake: FakeDb = {
    stores: new Map(),
    full: false,
    refused: false,
    close(told) {
      for (const db of open) {
        db.closed = true;
        if (told) db.onclose?.();
      }
      open.clear();
    },
  };
  g.IDBKeyRange = { bound: (a: string, b: string) => ({ a, b }) };
  const inside = (r: any, k: string) => (typeof r === 'string' ? k === r : !r || (k >= r.a && k <= r.b));
  const known = new Set<string>();

  const transaction = (db: string, names: string | string[], mode: string) => {
    const t: any = { error: null };
    const acts: (() => void)[] = [];
    queueMicrotask(() => {
      const full = typeof fake.full === 'function' ? fake.full() : fake.full;
      if (full && mode === 'readwrite') {
        t.error = new Error('QuotaExceededError');
        return t.onabort?.();
      }
      for (const a of acts) a();
      t.oncomplete?.();
    });
    t.abort = () => (acts.length = 0);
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
        put: (v: any, k?: string) => {
          if (fake.noFiles && v instanceof Blob)
            throw new DOMException('BlobURLs are not yet supported.', 'DataCloneError');
          return act(() => m.set(k ?? v.id, v instanceof Blob ? v : structuredClone(v)));
        },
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
      const connection = {
        closed: false,
        createObjectStore: (n: string) => fake.stores.set(`${db}/${n}`, new Map()),
        transaction(names: string | string[], mode: string) {
          if (connection.closed) throw new DOMException('the connection is closed', 'InvalidStateError');
          return transaction(db, names, mode);
        },
      };
      open.add(connection);
      const r: any = { result: connection };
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
