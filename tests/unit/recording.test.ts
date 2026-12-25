import { afterEach, describe, expect, it, vi } from 'vitest';
import { Compositor, INITIAL, layout, type CompSource } from '../../src/media/compositor.ts';
import { lessonOf, newLessonId } from '../../src/media/recstore.ts';
import { extensionOf, fileName } from '../../src/app/recorder.ts';

const inside = (r: { x: number; y: number; w: number; h: number }, w: number, h: number) =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= w + 0.01 && r.y + r.h <= h + 0.01 && r.w > 0 && r.h > 0;
const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const LAPTOP = 16 / 9;
const PHONE = 9 / 16;
const PAGE = 1 / Math.SQRT2;

describe('recording layout', () => {
  it('everyone is seen whole, without overlap, from one to nine people with laptops and phones', () => {
    for (let n = 1; n <= 9; n++)
      for (const kinds of [[LAPTOP], [PHONE], [LAPTOP, PHONE], [PHONE, 4 / 3, LAPTOP]])
        for (const main of [-1, 0, n - 1]) {
          const shapes = Array.from({ length: n }, (_, i) => (i === main ? PAGE : kinds[i % kinds.length]));
          const rects = layout(shapes, main, 1280, 720);
          expect(rects).toHaveLength(n);
          rects.forEach((r, i) => {
            expect(inside(r, 1280, 720)).toBe(true);
            expect(r.w / r.h).toBeCloseTo(shapes[i], 5);
          });
          for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(overlap(rects[i], rects[j])).toBe(false);
        }
  });

  it('two people beside each other, and as large as they go: two laptops, two phones, one of each', () => {
    for (const [shapes, high] of [
      [[LAPTOP, LAPTOP], 353],
      [[PHONE, PHONE], 704],
      [[PHONE, LAPTOP], 537],
    ] as const) {
      const [a, b] = layout([...shapes], -1, 1280, 720);
      expect(a.x + a.w).toBeLessThan(b.x);
      for (const r of [a, b]) expect(Math.abs(r.h - high)).toBeLessThan(2);
    }
  });

  it('a shared screen large, the cameras in a column beside it', () => {
    const rects = layout([LAPTOP, LAPTOP, PHONE, LAPTOP], 1, 1920, 1080);
    expect(rects[1].w).toBeGreaterThan(1300);
    for (const i of [0, 2, 3]) expect(rects[i].x).toBeGreaterThan(rects[1].x + rects[1].w);
  });

  it('a score as high as the frame, and its people as large as it leaves room for', () => {
    const [student, page, teacher] = layout([PHONE, PAGE, LAPTOP], 1, 1280, 720);
    expect(page.h).toBeCloseTo(704, 0);
    expect(teacher.w).toBeGreaterThan(500);
    expect(student.h).toBeGreaterThan(300);
  });

  it('two phones held upright beside a score: next to each other, not two stamps one above the other', () => {
    const [page, a, b] = layout([PAGE, PHONE, PHONE], 0, 1280, 720);
    expect(page.h).toBeCloseTo(704, 0);
    for (const r of [a, b]) expect(r.h).toBeGreaterThan(600);
  });

  it('beside a score, the student’s two cameras are as large as one’s own', () => {
    const [, hands, face, me] = layout([PAGE, LAPTOP, LAPTOP, LAPTOP], 0, 1280, 720);
    for (const r of [hands, face]) expect(r.w).toBeCloseTo(me.w, 0);
    expect(me.w).toBeGreaterThan(390);
  });

  it('whoever has the camera off takes no room from the one who plays', () => {
    const [phone] = layout([PHONE, INITIAL], -1, 1280, 720);
    expect(phone.h).toBeCloseTo(704, 0);
    const [laptop, initial] = layout([LAPTOP, INITIAL], -1, 1280, 720);
    expect(laptop.w).toBeGreaterThan(780);
    expect(initial.w).toBeLessThan(laptop.w);
  });

  it('a short last row is centred', () => {
    const last = layout([LAPTOP, LAPTOP, LAPTOP], -1, 1280, 720)[2];
    expect(Math.abs(last.x + last.w / 2 - 640)).toBeLessThan(1);
    expect(last.y).toBeGreaterThan(300);
  });
});

describe('the recorded picture', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** One frame after the other: where each picture is, and what is written. */
  function film() {
    let tiles: string[] = [];
    let words: string[] = [];
    let sources: CompSource[] = [];
    let tick = () => {};
    const g = new Proxy({} as Record<string, unknown>, {
      get: (o, k) =>
        k === 'roundRect'
          ? (x: number, y: number, w: number, h: number) =>
              void (h > 60 && tiles.push([x, y, w, h].map(Math.round).join(' ')))
          : k === 'fillText'
            ? (text: string) => void words.push(text)
            : k === 'measureText'
              ? (text: string) => ({ width: text.length * 8 })
              : (o[k as string] ?? (() => {})),
      set: (o, k, v) => ((o[k as string] = v), true),
    });
    class Video {
      readyState = 4;
      constructor(
        public videoWidth: number,
        public videoHeight: number,
      ) {
        if (!videoWidth) this.readyState = 0;
      }
    }
    const track = { stop() {}, requestFrame() {} };
    vi.stubGlobal('HTMLVideoElement', Video);
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => g, captureStream: () => ({ getVideoTracks: () => [track] }) }),
    });
    vi.stubGlobal('MediaStream', class {});
    vi.stubGlobal(
      'Worker',
      class {
        onmessage = () => {};
        constructor() {
          tick = () => this.onmessage();
        }
        postMessage() {}
      },
    );
    const comp = new Compositor(1280, 720, 30, () => sources);
    comp.start();
    return (...now: CompSource[]) => {
      [sources, tiles, words] = [now, [], []];
      tick();
      return { tiles, words };
    };
  }
  const video = (w: number, h: number) =>
    new (HTMLVideoElement as unknown as new (w: number, h: number) => HTMLVideoElement)(w, h);

  it('one switches to another camera: nobody else jumps while it starts; with it off, they get the room', () => {
    const frame = film();
    const leo = { el: video(720, 1280), of: 'leo', label: 'Leo' };
    const before = frame(leo, { el: video(640, 480), of: 'me', label: 'Clara' }).tiles;
    expect(before).toHaveLength(2);
    expect(frame(leo, { el: video(0, 0), of: 'me', label: 'Clara' }).tiles).toEqual(before);
    expect(frame(leo, { el: video(640, 480), of: 'me', label: 'Clara' }).tiles).toEqual(before);
    expect(frame(leo, { el: null, of: 'me', label: 'Clara' }).tiles).not.toEqual(before);
  });

  it('a name that begins with an emoji has it as its initial, whole', () => {
    const frame = film();
    expect(frame({ el: null, of: 'a', label: '🎹 Anna' }).words[0]).toBe('🎹');
  });
});

describe('recording files', () => {
  it('a lesson is not taken for one person’s voice, whatever its random letters are', () => {
    for (const letters of ['v783', 'v1', 'abcd']) {
      vi.spyOn(Math, 'random').mockReturnValue(parseInt(letters, 36) / 36 ** letters.length);
      const id = newLessonId(Date.now());
      expect(id).toContain(letters);
      expect([lessonOf(id), lessonOf(`${id}-v2`)]).toEqual([id, id]);
    }
    vi.restoreAllMocks();
  });

  it('are named by date, and by person for a voice', () => {
    const started = new Date(2026, 10, 13, 18, 5).getTime();
    expect(fileName({ id: 'a', started, mime: 'video/mp4;codecs=avc1', kind: 'lesson', done: true })).toBe(
      'Lesson 2026-11-13 18.05.mp4',
    );
    expect(
      fileName({ id: 'b', started, mime: 'audio/webm;codecs=opus', kind: 'voice', name: 'Clara/Leo', done: true }),
    ).toBe('Lesson 2026-11-13 18.05 - ClaraLeo.webm');
    // someone who came later: where their sound starts in the lesson
    expect(
      fileName({ id: 'c', started, mime: 'audio/mp4', kind: 'voice', name: 'Leo', done: true, offsetMs: 3750_400 }),
    ).toBe('Lesson 2026-11-13 18.05 - Leo (from 62m30.40s).m4a');
    // (to the hundredth, to lay it at its place in an editor: whole seconds were up to half a second wrong, and what
    // began less than two seconds later did not say so)
    const leo = { id: 'c', started, mime: 'audio/mp4', kind: 'voice', name: 'Leo', done: true } as const;
    expect(fileName({ ...leo, offsetMs: 7198 })).toContain('Leo (from 0m07.20s)');
    expect(fileName({ ...leo, offsetMs: 1500 })).toContain('Leo (from 0m01.50s)');
    expect(fileName({ ...leo, offsetMs: 59_999 })).toContain('Leo (from 1m00.00s)');
    expect(fileName({ ...leo, offsetMs: 12 })).toContain('Leo.m4a');
    expect(extensionOf('audio/mp4')).toBe('m4a');
    expect(extensionOf('video/webm;codecs=vp9,opus')).toBe('webm');
  });
});
