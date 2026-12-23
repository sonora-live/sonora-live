import { describe, expect, it, vi } from 'vitest';
import { layout } from '../../src/media/compositor.ts';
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

  it('a short last row is centred', () => {
    const last = layout([LAPTOP, LAPTOP, LAPTOP], -1, 1280, 720)[2];
    expect(Math.abs(last.x + last.w / 2 - 640)).toBeLessThan(1);
    expect(last.y).toBeGreaterThan(300);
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
    ).toBe('Lesson 2026-11-13 18.05 - Leo (from 62.30).m4a');
    expect(extensionOf('audio/mp4')).toBe('m4a');
    expect(extensionOf('video/webm;codecs=vp9,opus')).toBe('webm');
  });
});
