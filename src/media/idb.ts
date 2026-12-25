// A database of this browser (IndexedDB), opened when it is first needed, and again when the browser has closed it:
// Safari does so when the process that keeps its storage ends (a page long in the background, little memory). Without
// that, nothing of it could be read or written until the page was loaded again.

import { lazy } from './lazy.ts';

type Ask = <T>(
  stores: string | string[],
  mode: IDBTransactionMode,
  f: (t: IDBTransaction) => IDBRequest<T> | void,
) => Promise<T>;

/** what a connection says that the browser has closed: before the request, and in the middle of it */
const CLOSED = ['InvalidStateError', 'UnknownError'];

/** `make`: its stores, the first time. */
export function database(name: string, make: (db: IDBDatabase) => void): Ask {
  let forget = () => {};
  const open = lazy(
    (gone) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name, 1);
        r.onupgradeneeded = () => make(r.result);
        r.onsuccess = () => {
          forget = gone;
          r.result.onclose = gone;
          resolve(r.result);
        };
        r.onerror = () => reject(r.error);
      }),
  );
  return async (stores, mode, f) => {
    for (let again = false; ; again = true) {
      const db = await open();
      const mine = forget;
      try {
        return await transact(db, stores, mode, f);
      } catch (e) {
        if (again || !CLOSED.includes((e as Error).name)) throw e;
        mine();
      }
    }
  };
}

function transact<T>(
  db: IDBDatabase,
  stores: string | string[],
  mode: IDBTransactionMode,
  f: (t: IDBTransaction) => IDBRequest<T> | void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let req: IDBRequest<T> | void;
    try {
      req = f(t);
    } catch (e) {
      // (what it had put there before that is not kept: a file's name without the file)
      reject(e as Error);
      return t.abort();
    }
    t.oncomplete = () => resolve(req ? req.result : (undefined as T));
    t.onerror = () => reject(t.error);
    // a full disk ends it here, and only here
    t.onabort = () => reject(t.error ?? new Error('storage refused'));
  });
}
