// What pdf.js takes for granted and a browser that is some years old has not got (Safari before 18, as on every iPad
// that stays on the system it came with; Chrome before 132). Its "legacy" build brings along most of what is newer than
// that, but not these. Loaded before pdf.js, on the page and in its worker.

const add = (to: object, name: string, value: unknown) => {
  if (!(name in to)) Object.defineProperty(to, name, { value, configurable: true, writable: true });
};

add(Promise, 'withResolvers', function <T>(this: PromiseConstructor) {
  let resolve!: (v: T | PromiseLike<T>) => void;
  let reject!: (e?: unknown) => void;
  const promise = new this<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
});

// (the original empties the buffer it is called on; nobody looks at it again)
add(ArrayBuffer.prototype, 'transferToFixedLength', function (this: ArrayBuffer, length = this.byteLength) {
  const out = new Uint8Array(length);
  out.set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
  return out.buffer;
});

for (const from of [Response.prototype, Blob.prototype])
  add(from, 'bytes', async function (this: Blob | Response) {
    return new Uint8Array(await this.arrayBuffer());
  });

export {};
