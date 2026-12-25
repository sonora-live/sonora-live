// Files between the browsers (src/app/files.ts): what a person sees of them must be true. Whole or said to be
// incomplete, on both sides, whatever happens to the connection or to the file meanwhile.

import { describe, expect, it, vi } from 'vitest';
import { FileReceiver, FileSender, safeMime, shortName, type FileHead, type FileLink } from '../../src/app/files.ts';

/** A data channel: what is sent stays in its buffer until `drain`. */
class Channel extends EventTarget {
  readyState: RTCDataChannelState = 'open';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 64 * 1024;
  /** keep what is sent in the buffer (a slow network) */
  slow = false;
  onsend: (d: ArrayBuffer | string) => void = () => {};
  /** the other side says how much has come */
  ongot: (id: string, bytes: number) => void = () => {};
  send(d: string | Uint8Array<ArrayBuffer>): void {
    if (this.readyState !== 'open') throw new DOMException('closed', 'InvalidStateError');
    if (this.slow) this.bufferedAmount += d.length;
    this.onsend(typeof d === 'string' ? d : d.slice().buffer);
  }
  open(): void {
    this.readyState = 'open';
    this.dispatchEvent(new Event('open'));
  }
  drain(): void {
    this.bufferedAmount = 0;
    this.dispatchEvent(new Event('bufferedamountlow'));
  }
}

/** A channel to the other side of the world, 400 ms there and back. A browser begins slowly on it: what may be on its way
 * at once grows by half each time that it is confirmed, and the rest waits in the browser. */
class FarChannel extends Channel {
  private waits: { d: ArrayBuffer | string; n: number }[] = [];
  private flies = 0;
  private may = 12 * 1024;
  send(d: string | Uint8Array<ArrayBuffer>): void {
    this.waits.push({ d: typeof d === 'string' ? d : d.slice().buffer, n: d.length });
    this.bufferedAmount += d.length;
    setTimeout(() => this.go(), 0);
  }
  private go(): void {
    while (this.waits.length && this.flies < this.may) {
      const { d, n } = this.waits.shift()!;
      this.flies += n;
      const before = this.bufferedAmount;
      this.bufferedAmount -= n;
      const low = this.bufferedAmountLowThreshold;
      if (before > low && this.bufferedAmount <= low) this.dispatchEvent(new Event('bufferedamountlow'));
      setTimeout(() => this.onsend(d), 200);
      setTimeout(() => {
        this.flies -= n;
        if (this.waits.length) this.may += n / 2;
        this.go();
      }, 400);
    }
  }
}

const link = (ch: Channel, id = 'leo', tells = true): FileLink => ({
  id,
  tells,
  file: ch as unknown as RTCDataChannel,
  pc: { sctp: { maxMessageSize: 262144 } },
});
const head = (size: number, t: FileHead['t'] = 'file', id = 'f1'): FileHead => ({
  t,
  id,
  name: 'etude.pdf',
  size,
  mime: 'application/pdf',
});
const MB = 1024 * 1024;
const bytes = (n: number) => new Uint8Array(n).map((_, i) => (i * 31) & 255);

/** A receiver on the other end of `ch`, with what it tells the app. */
function other(ch: Channel, max = { file: 50 * MB, track: 100 * MB, score: 60 * MB }) {
  const told: string[] = [];
  let blob: Blob | null | undefined;
  const r = new FileReceiver(max, {
    got: (_, id, bytes) => ch.ongot(id, bytes),
    start: (_, h) => told.push(`start ${h.id}`),
    progress: () => told.push('progress'),
    end: (_, h, b) => {
      told.push(`end ${h.id} ${b ? 'whole' : 'incomplete'}`);
      blob = b;
    },
  });
  ch.onsend = (d) => r.data('clara', d);
  return { r, told, blob: () => blob };
}
const sent = (links: FileLink[], h: FileHead, b: Blob, s = new FileSender()) => {
  const progress = vi.fn();
  let cancel = () => {};
  for (const l of links) (l.file as unknown as Channel).ongot = (id, n) => s.got(l.file, id, n);
  const arrived = new Promise<number>((r) => (cancel = s.send(links, h, b, progress, r)));
  return { arrived, progress, cancel };
};

describe('a file sent', () => {
  it('arrives byte for byte, with its type, and tells its progress once per percent', async () => {
    const ch = new Channel();
    const { told, blob } = other(ch);
    const data = bytes(3 * MB + 77);
    const { arrived, progress } = sent([link(ch)], head(data.length), new Blob([data]));
    expect(await arrived).toBe(1);
    expect(Buffer.from(await blob()!.arrayBuffer()).equals(data)).toBe(true);
    expect(blob()!.type).toBe('application/pdf');
    expect(progress.mock.calls.length).toBeLessThanOrEqual(99);
    expect(told.filter((x) => x === 'progress').length).toBeLessThanOrEqual(99);
  });

  it('an empty file arrives too', async () => {
    const ch = new Channel();
    const { told } = other(ch);
    expect(await sent([link(ch)], head(0), new Blob([])).arrived).toBe(1);
    expect(told).toEqual(['start f1', 'end f1 whole']);
  });

  it('waits for the channel to open: someone who just joined gets it (the control channel opens first)', async () => {
    const ch = new Channel();
    ch.readyState = 'connecting';
    const { told } = other(ch);
    const { arrived } = sent([link(ch)], head(10), new Blob([bytes(10)]));
    await Promise.resolve();
    expect(told).toEqual([]);
    ch.open();
    expect(await arrived).toBe(1);
    expect(told.at(-1)).toBe('end f1 whole');
  });

  it('a stalled person keeps nobody else waiting', async () => {
    const stuck = new Channel();
    stuck.slow = true;
    const fine = new Channel();
    const { blob } = other(fine);
    const b = new Blob([bytes(MB)]);
    sent([link(stuck, 'mia'), link(fine)], head(MB), b);
    await vi.waitFor(() => expect(blob()?.size).toBe(MB));
    expect(stuck.bufferedAmount).toBeLessThan(400 * 1024);
  });

  it('to two people, one of whom is gone before its end: it is known who has not got it', async () => {
    const [ada, leo] = [new Channel(), new Channel()];
    const { blob } = other(ada);
    leo.readyState = 'closed';
    const s = new FileSender();
    const toAda = link(ada, 'ada');
    ada.ongot = (id, n) => s.got(toAda.file, id, n);
    const got = new Promise<[number, number[]]>((r) =>
      s.send(
        [link(leo, 'leo'), toAda],
        head(9),
        new Blob([bytes(9)]),
        () => {},
        (...x) => r(x),
      ),
    );
    expect(await got).toEqual([1, [0]]);
    expect(blob()?.size).toBe(9);
  });

  it('two files to one person never mix: the second waits for the first', async () => {
    const ch = new Channel();
    const { told } = other(ch);
    const s = new FileSender();
    const one = sent([link(ch)], head(2 * MB, 'track', 'one'), new Blob([bytes(2 * MB)]), s);
    const two = sent([link(ch)], head(20, 'file', 'two'), new Blob([bytes(20)]), s);
    expect(await Promise.all([one.arrived, two.arrived])).toEqual([1, 1]);
    expect(told.filter((x) => x !== 'progress')).toEqual(['start one', 'end one whole', 'start two', 'end two whole']);
  });

  it('given up half way (another track was chosen): it stops, and the other side is told', async () => {
    const ch = new Channel();
    ch.slow = true;
    const { told } = other(ch);
    const s = new FileSender();
    const { arrived, cancel } = sent([link(ch)], head(5 * MB, 'track'), new Blob([bytes(5 * MB)]), s);
    await vi.waitFor(() => expect(ch.bufferedAmount).toBeGreaterThan(256 * 1024));
    cancel();
    ch.slow = false;
    ch.drain();
    expect(await arrived).toBe(0);
    expect(told.at(-1)).toBe('end f1 incomplete');
    // and what comes next is not held up
    expect(await sent([link(ch)], head(5, 'file', 'next'), new Blob([bytes(5)]), s).arrived).toBe(1);
  });

  it('a file that cannot be read any more is not said to be sent, and the other side is told', async () => {
    const ch = new Channel();
    const { told } = other(ch);
    const gone = {
      size: 100,
      slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotFoundError')) }),
    } as unknown as Blob;
    expect(await sent([link(ch)], head(100), gone).arrived).toBe(0);
    expect(told).toEqual(['start f1', 'end f1 incomplete']);
  });

  it('to someone on the other side of the world: a track is not slower because the browser begins slowly', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    try {
      const ch = new FarChannel();
      const { blob } = other(ch);
      const s = new FileSender();
      const { arrived } = sent([link(ch)], head(4 * MB, 'track'), new Blob([bytes(4 * MB)]), s);
      ch.ongot = (id, n) => setTimeout(() => s.got(ch as unknown as RTCDataChannel, id, n), 200);
      const from = performance.now();
      while (!blob() && performance.now() - from < 60_000) {
        await vi.advanceTimersByTimeAsync(20);
        // (the file is read outside of the pretended time)
        await new Promise((r) => setImmediate(r));
      }
      // (as fast as the browser can: 5 s)
      expect((performance.now() - from) / 1000).toBeLessThan(10);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await arrived).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('their connection breaks while its last piece is on its way: nobody says that it arrived', async () => {
    const ch = new Channel();
    const { told, r } = other(ch);
    // (all has left the browser; what they say to have is all but the end)
    const { arrived } = sent([link(ch)], head(9000), new Blob([bytes(9000)]));
    const get = ch.onsend;
    let come = 0;
    ch.onsend = (d) => {
      if (typeof d !== 'string') come += d.byteLength;
      if (come < 9000) get(d);
    };
    await vi.waitFor(() => expect(come).toBe(9000));
    ch.readyState = 'closed';
    ch.dispatchEvent(new Event('close'));
    r.gone('clara');
    expect(await arrived).toBe(0);
    expect(told.at(-1)).toBe('end f1 incomplete');
  });

  it('to a page of a day ago, which does not say what it has: it is sent when all of it has left', async () => {
    const ch = new Channel();
    const { told } = other(ch);
    const { arrived } = sent([link(ch, 'leo', false)], head(9000), new Blob([bytes(9000)]));
    ch.ongot = () => {};
    expect(await arrived).toBe(1);
    expect(told.at(-1)).toBe('end f1 whole');
  });

  it.each([3000, 300_000])(
    'their page is gone, which nobody knows yet (%i bytes): not said to be sent',
    async (size) => {
      vi.useFakeTimers();
      try {
        const ch = new Channel();
        let left = 0;
        ch.onsend = (d) => void (typeof d !== 'string' && (left += d.byteLength));
        const { arrived } = sent([link(ch)], head(size), new Blob([bytes(size)]));
        let had: number | undefined;
        void arrived.then((n) => (had = n));
        await vi.advanceTimersByTimeAsync(20_000);
        expect(had).toBeUndefined();
        // (nor is all of it given to the browser, to go at once if they are back)
        expect(left).toBeLessThanOrEqual(4096);
        ch.readyState = 'closed';
        await vi.advanceTimersByTimeAsync(1000);
        expect(had).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it('a link that closes (also by this side, without an event) ends it: not sent', async () => {
    const ch = new Channel();
    ch.slow = true;
    other(ch);
    const { arrived } = sent([link(ch)], head(5 * MB), new Blob([bytes(5 * MB)]));
    await vi.waitFor(() => expect(ch.bufferedAmount).toBeGreaterThan(256 * 1024));
    ch.readyState = 'closed';
    expect(await arrived).toBe(0);
  });
});

describe('a file received', () => {
  it('is incomplete when their link is lost, and when they start another before its end', () => {
    const ch = new Channel();
    const { r, told } = other(ch);
    r.data('clara', JSON.stringify(head(100)));
    r.gone('clara');
    r.data('clara', JSON.stringify(head(100, 'file', 'f2')));
    r.data('clara', JSON.stringify(head(3, 'score', 's1')));
    r.data('clara', new Uint8Array([1, 2, 3]).buffer);
    r.data('clara', JSON.stringify({ t: 'end', id: 's1' }));
    expect(told.filter((x) => x !== 'progress')).toEqual([
      'start f1',
      'end f1 incomplete',
      'start f2',
      'end f2 incomplete',
      'start s1',
      'end s1 whole',
    ]);
  });

  it('never keeps more than it said, nor more than the app allows', () => {
    const ch = new Channel();
    const { r, told, blob } = other(ch, { file: 1000, track: 1000, score: 1000 });
    r.data('clara', JSON.stringify(head(10)));
    for (let i = 0; i < 5; i++) r.data('clara', new ArrayBuffer(8));
    const { coming } = r as unknown as { coming: Map<string, { chunks: ArrayBuffer[] }> };
    expect(coming.get('clara')!.chunks.length).toBe(1);
    r.data('clara', JSON.stringify({ t: 'end', id: 'f1' }));
    expect(blob()).toBe(null);
    r.data('clara', JSON.stringify(head(1001, 'file', 'big')));
    r.data('clara', new ArrayBuffer(1001));
    expect(told.at(-1)).toBe('end big incomplete');
  });

  it('nonsense is ignored', () => {
    const { r, told } = other(new Channel());
    for (const x of ['', '{', 'null', '3', '{"t":"file"}', '{"t":"end","id":"x"}', '{"t":"other","id":"x"}'])
      r.data('clara', x);
    r.data('clara', new ArrayBuffer(3));
    expect(told).toEqual([]);
  });

  it('a long name keeps its ending, which says what opens it', () => {
    const music = `${'Waltz in A minor, B. 150, with fingering and notes for Emma, '.repeat(3)}op. posth.mscz`;
    const got = shortName(music);
    expect(got).toHaveLength(120);
    expect(got).toMatch(/^Waltz in A minor.*….mscz$/);
    // (again on the other side: as it is)
    expect(shortName(got)).toBe(got);
    expect(shortName('Etude.pdf')).toBe('Etude.pdf');
    // no ending; and an emoji where it is cut
    expect(shortName('x'.repeat(130))).toBe(`${'x'.repeat(119)}…`);
    expect(shortName(`${'x'.repeat(114)}🎹${'x'.repeat(30)}.pdf`)).toBe(`${'x'.repeat(114)}….pdf`);
    // what they said of it is not trusted
    const names: string[] = [];
    const to = new FileReceiver(
      { file: 1, track: 1, score: 1 },
      { got() {}, start: (_, h) => void names.push(h.name), progress() {}, end() {} },
    );
    to.data('a', JSON.stringify({ t: 'file', id: '1', name: music, size: 1, mime: '' }));
    expect(names).toEqual([got]);
  });

  it('opens only types that cannot run a script here', () => {
    expect(safeMime('image/PNG')).toBe('image/png');
    expect(safeMime('text/html')).toBe('application/octet-stream');
    expect(safeMime('image/svg+xml')).toBe('application/octet-stream');
  });
});
