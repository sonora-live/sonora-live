// Something loaded the first time it is needed, and once: a library, a database. A failure (the network was away for
// a moment) is not kept: the next need tries again. Nor is what `gone` was called for: it does not work any more.

export function lazy<T>(load: (gone: () => void) => Promise<T>): () => Promise<T> {
  let got: Promise<T> | null = null;
  return () => {
    if (!got) {
      const gone = () => {
        if (got === p) got = null;
      };
      const p = load(gone);
      got = p;
      p.catch(gone);
    }
    return got;
  };
}
