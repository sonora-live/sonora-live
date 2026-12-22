// Something loaded the first time it is needed, and once: a library, a database. A failure (the network was away for
// a moment) is not kept: the next need tries again.

export function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let got: Promise<T> | null = null;
  return () => {
    if (!got) {
      const p = load();
      got = p;
      p.catch(() => {
        if (got === p) got = null;
      });
    }
    return got;
  };
}
