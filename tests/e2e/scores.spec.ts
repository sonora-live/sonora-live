// Scores as people have them: scans in the formats of the scanning programs, a browser that is some years old, and the
// internet gone at the wrong moment. A page that cannot be shown says so; it is never just white.

import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, person, Q } from './people.ts';

test.afterEach(closeAll);

// three pages, each a scan of the same staves: CCITT (fax, as IMSLP asks for), JBIG2, JPEG 2000
const scans = readFileSync(new URL('files/scanned-score.pdf', import.meta.url));

async function alone(browser: Browser, prepare: (ctx: BrowserContext) => Promise<unknown> = async () => {}) {
  // (what the service worker fetches passes by Playwright's routes)
  const ctx = await browser.newContext({ permissions: media(), serviceWorkers: 'block' });
  await prepare(ctx);
  const page = await ctx.newPage();
  await page.goto(`/${Q}`);
  await enter(page);
  return page;
}

async function open(p: Page): Promise<void> {
  // (the strip stays as it was left, also for the next lesson)
  if (!(await p.getByTestId('score-open').isVisible())) {
    await p.getByTestId('btn-music').click();
    await p.getByTestId('chip-score').click();
  }
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Scan.pdf', mimeType: 'application/pdf', buffer: scans });
  await expect(p.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
}

/** The file itself (in development, a module of the same name says where it is). */
const file = (name: RegExp) => (url: URL) => name.test(url.pathname) && !/[?&](url|import)\b/.test(url.search);

/** How much of the page shown is ink, in percent. */
const dark = (p: Page) =>
  p.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('.score-page-box canvas')!;
    if (!c.width || !c.height) return 0;
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 160) n++;
    return (400 * n) / data.length;
  });

async function everyPageHasNotes(p: Page): Promise<void> {
  for (const page of [1, 2, 3]) {
    await expect(p.getByTestId('score-page')).toHaveText(`${page} of 3`);
    await expect.poll(() => dark(p), { message: `page ${page}`, timeout: 15_000 }).toBeGreaterThan(1);
    // (nor the negative of one)
    expect(await dark(p), `page ${page}`).toBeLessThan(20);
    if (page < 3) await p.getByRole('button', { name: 'Next page' }).click();
  }
}

test('a scanned score shows its notes, whatever the scanner made of it', async ({ browser }) => {
  const p = await alone(browser);
  await open(p);
  await everyPageHasNotes(p);
});

/** Something run first, on the page and in pdf.js's worker (there it is one file in development, and part of the whole in
 * the build). */
async function before(ctx: BrowserContext, onPage: string, inWorker = onPage): Promise<void> {
  await ctx.addInitScript(onPage);
  await ctx.route(file(/pdf-older[^/]*\.ts$|pdf-worker-[^/]*\.js$/), async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: inWorker + (await response.text()) });
  });
}

test('a page a notation program saved without its paper: its notes can be read in the recording too', async ({
  browser,
}) => {
  const p = await alone(browser);
  const page = await p.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [300, 420];
    c.getContext('2d')!.fillRect(20, 100, 260, 4);
    return c.toDataURL('image/png').split(',')[1];
  });
  const picture = { name: 'Lied-1.png', mimeType: 'image/png', buffer: Buffer.from(page, 'base64') };
  await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-score').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  await (await chooser).setFiles(picture);
  await expect(p.getByTestId('score-page')).toHaveText('1 of 1');
  // (the recording lays the page on its own dark ground)
  const corner = () =>
    p
      .locator('.score-canvas')
      .first()
      .evaluate((c) => {
        const { data } = (c as HTMLCanvasElement).getContext('2d')!.getImageData(3, 3, 1, 1);
        return [...data];
      });
  await expect.poll(corner).toEqual([255, 255, 255, 255]);
});

test('in a browser some years old too, as on an iPad that stays on the system it came with', async ({ browser }) => {
  const older = `for (const [o, k] of [[Promise, 'try'], [Promise, 'withResolvers'], [Map.prototype, 'getOrInsertComputed'],
    [Map.prototype, 'getOrInsert'], [WeakMap.prototype, 'getOrInsertComputed'], [Uint8Array, 'fromBase64'],
    [Uint8Array.prototype, 'toHex'], [Math, 'sumPrecise'], [URL, 'parse'], [Set.prototype, 'union'],
    [ArrayBuffer.prototype, 'transfer'], [ArrayBuffer.prototype, 'transferToFixedLength'], [AbortSignal, 'any'],
    [Response.prototype, 'bytes'], [Blob.prototype, 'bytes'], [self, 'Iterator']]) delete o[k];\n`;
  const p = await alone(browser, (ctx) => before(ctx, older));
  await open(p);
  await everyPageHasNotes(p);
});

test('on every iPad: a browser that cannot run the decoders gets them in another form, or the page says that it is not shown', async ({
  browser,
}) => {
  let gone = true;
  const p = await alone(browser, async (ctx) => {
    await before(
      ctx,
      'WebAssembly.validate = () => false;\n',
      "WebAssembly.instantiate = async () => { throw new WebAssembly.CompileError('unknown instruction'); };\n",
    );
    await ctx.route(file(/_nowasm_fallback\.js$/), (route) => (gone ? route.abort() : route.continue()));
  });
  await open(p);
  await expect(p.getByText('This page could not be shown.')).toBeVisible({ timeout: 15_000 });
  gone = false;
  await p.getByTestId('score-redraw').click();
  await expect(p.getByText('This page could not be shown.')).toHaveCount(0);
  await everyPageHasNotes(p);
});

/** How much is on the page, on the ink over it, and on both as a recording shows them (pixels that are not white, nor
 * see-through). */
const onThem = (p: Page) =>
  p.evaluate(() => {
    const { recorder } = (window as unknown as { sonora: { recorder: { extraPicture(): HTMLCanvasElement } } }).sonora;
    const [page, ink] = document.querySelectorAll<HTMLCanvasElement>('.score-page-box canvas');
    return [page, ink, recorder.extraPicture()].map((c) => {
      if (!c?.width) return 0;
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      let n = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] && data[i + 1] < 160) n++;
      return n;
    });
  });

test('the graphics start again (their driver, a laptop that woke up): the page is not empty, nor is the writing gone', async ({
  browser,
}) => {
  const p = await alone(browser);
  await open(p);
  await expect.poll(async () => (await onThem(p))[0], { timeout: 15_000 }).toBeGreaterThan(1000);
  await p.getByTestId('ink-pen').click();
  const box = (await p.getByTestId('score-ink').boundingBox())!;
  await p.mouse.move(box.x + 60, box.y + 60);
  await p.mouse.down();
  await p.mouse.move(box.x + 200, box.y + 90, { steps: 8 });
  await p.mouse.up();
  await expect.poll(async () => (await onThem(p))[1]).toBeGreaterThan(50);
  const was = await onThem(p);
  // (Safari says nothing: seen when one is back on the page)
  for (const told of [true, false]) {
    await p.evaluate((told) => {
      for (const c of document.querySelectorAll<HTMLCanvasElement>('.score-page-box canvas')) {
        c.getContext('2d')!.reset();
        if (told) c.dispatchEvent(new Event('contextrestored'));
      }
      if (!told) document.dispatchEvent(new Event('visibilitychange'));
    }, told);
    await expect.poll(() => onThem(p), { message: told ? 'told' : 'not told', timeout: 10_000 }).toEqual(was);
  }
});

test('the pen and the eraser stop with the button, also when its release was never heard of (a menu took it)', async ({
  browser,
}) => {
  const p = await alone(browser);
  await open(p);
  const strokes = () =>
    p.evaluate(() =>
      (window as unknown as { sonora: { score: { ink: { value: object[] } } } }).sonora.score.ink.value.map((x) =>
        JSON.stringify(x),
      ),
    );
  const page = p.getByTestId('score-ink');
  const box = (await page.boundingBox())!;
  // (while `gone`: the button is up, and nobody was told)
  await page.evaluate((el) =>
    window.addEventListener(
      'pointermove',
      (e) => {
        if (!e.isTrusted || !(window as unknown as { gone?: boolean }).gone) return;
        e.stopImmediatePropagation();
        const { clientX, clientY, pointerId, pointerType } = e;
        const at = { clientX, clientY, pointerId, pointerType, bubbles: true, button: -1, buttons: 0 };
        el.dispatchEvent(new PointerEvent('pointermove', at));
      },
      { capture: true },
    ),
  );
  const hand = (gone: boolean) => p.evaluate((gone) => void Object.assign(window, { gone }), gone);
  await p.getByTestId('ink-pen').click();
  for (const y of [60, 90, 120]) {
    await p.mouse.move(box.x + 60, box.y + y);
    await p.mouse.down();
    await p.mouse.move(box.x + 160, box.y + y, { steps: 8 });
    await p.mouse.up();
  }
  await expect.poll(async () => (await strokes()).length).toBe(3);
  // drawn, and the button let go in the menu: the mouse goes on over the page
  await p.mouse.move(box.x + 60, box.y + 150);
  await p.mouse.down();
  await p.mouse.move(box.x + 100, box.y + 150, { steps: 4 });
  await hand(true);
  await p.mouse.move(box.x + 300, box.y + 200, { steps: 20 });
  await expect.poll(async () => (await strokes()).length).toBe(4);
  const was = await strokes();
  await p.mouse.move(box.x + 60, box.y + 240, { steps: 20 });
  expect(await strokes()).toEqual(was);
  await p.mouse.up();
  await hand(false);
  // wiping one of them, the same
  await p.getByTestId('ink-eraser').click();
  await p.mouse.move(box.x + 110, box.y + 40);
  await p.mouse.down();
  await p.mouse.move(box.x + 110, box.y + 75, { steps: 4 });
  await hand(true);
  await p.mouse.move(box.x + 110, box.y + 200, { steps: 20 });
  await p.mouse.up();
  await expect.poll(async () => (await strokes()).length).toBe(3);
});

test('the internet is gone when a scan is opened: the page says so, and is there at the next try', async ({
  browser,
}) => {
  let gone = true;
  const p = await alone(browser, (ctx) =>
    ctx.route(file(/jbig2[^/]*\.wasm$/), (route) => (gone ? route.abort() : route.continue())),
  );
  await open(p);
  await expect(p.getByText('This page could not be shown.')).toBeVisible({ timeout: 15_000 });
  gone = false;
  await p.getByTestId('score-redraw').click();
  await expect(p.getByText('This page could not be shown.')).toHaveCount(0);
  await everyPageHasNotes(p);
});

test('twelve pupils, a score each, week after week: the first one’s of last week is opened again', async ({
  browser,
}) => {
  const p = await alone(browser);
  await p.evaluate(async (pdf) => {
    const db = await new Promise<IDBDatabase>((ok, no) => {
      const ask = indexedDB.open('sonora-library', 1);
      ask.onupgradeneeded = () => {
        ask.result.createObjectStore('items', { keyPath: 'id' });
        ask.result.createObjectStore('blobs');
      };
      ask.onsuccess = () => ok(ask.result);
      ask.onerror = () => no(ask.error);
    });
    const change = db.transaction(['items', 'blobs'], 'readwrite');
    const blob = new Blob([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], { type: 'application/pdf' });
    for (let i = 1; i <= 12; i++) {
      const used = Date.now() - 7 * 86_400_000 + i * 3_600_000;
      const id = `score-${i}`;
      // (two of them photographed with the same phone)
      const name = i > 2 ? `Pupil ${i}.pdf` : 'image.pdf';
      const item = { id, kind: 'score', name, size: blob.size, mime: blob.type, added: used, used };
      change.objectStore('items').put(item);
      change.objectStore('blobs').put(blob, id);
    }
    await new Promise((ok) => (change.oncomplete = ok));
    db.close();
  }, scans.toString('base64'));
  await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-score').click();
  const chips = p.getByTestId('recent-score').locator('.recent-chip');
  await expect(chips).toHaveCount(6);
  await p.getByTestId('recent-score').getByRole('button', { name: 'Show all 12' }).click();
  await expect(chips).toHaveCount(12);
  // (the same name twice: with its day)
  await expect(chips.last()).toHaveText(/^image\d+ \w+$|^image\w+ \d+$/);
  await chips.last().click();
  await expect(p.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
});

test('a method book: straight to page 45, for both, and the arrow keys turn on from there', async ({ browser }) => {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  for (let i = 0; i < 60; i++) doc.addPage([595, 842]).drawText(`Page ${i + 1}`, { x: 50, y: 700 });
  const buffer = Buffer.from(await doc.save());
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await a.getByTestId('btn-music').click();
  await a.getByTestId('chip-score').click();
  const chooser = a.waitForEvent('filechooser');
  await a.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Method.pdf', mimeType: 'application/pdf', buffer });
  await expect(b.getByTestId('score-page')).toHaveText('1 of 60', { timeout: 20_000 });
  const list = a.getByLabel('Go to page');
  // (what is pressed is the number)
  const [number, over] = await Promise.all([a.getByTestId('score-page').boundingBox(), list.boundingBox()]);
  expect(over!.width).toBeGreaterThanOrEqual(number!.width);
  expect(over!.height).toBeGreaterThanOrEqual(28);
  await list.focus();
  await list.selectOption('45');
  for (const p of [a, b]) await expect(p.getByTestId('score-page')).toHaveText('45 of 60');
  await a.keyboard.press('ArrowRight');
  for (const p of [a, b]) await expect(p.getByTestId('score-page')).toHaveText('46 of 60');
  // (and the list says where one is)
  await expect(b.getByLabel('Go to page')).toHaveValue('45');
});

test('the teacher looks at another tab while the pages are turned: they are drawn, for the recording', async ({
  browser,
}) => {
  const p = await alone(browser);
  await open(p);
  await expect.poll(() => dark(p), { timeout: 15_000 }).toBeGreaterThan(1);
  /** the next page; the one before is painted over (they look the same) */
  const turn = (hide: boolean) =>
    p.evaluate((hides) => {
      const c = document.querySelector<HTMLCanvasElement>('.score-page-box canvas')!;
      const g = c.getContext('2d')!;
      g.fillStyle = 'white';
      g.fillRect(0, 0, c.width, c.height);
      (window as unknown as { sonora: { score: { turn(by: number): void } } }).sonora.score.turn(1);
      if (!hides) return;
      // (a tab in the background: no frames of the screen from now on)
      window.requestAnimationFrame = () => 0;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hide);
  for (const [page, hide] of [
    [2, true],
    [3, false],
  ] as const) {
    await turn(hide);
    await expect.poll(() => dark(p), { message: `page ${page}`, timeout: 15_000 }).toBeGreaterThan(1);
  }
});

test('a file that is no score is opened during a recording: nothing of it is recorded, no empty page', async ({
  browser,
}) => {
  const p = await alone(browser);
  const recorded = () =>
    p.evaluate(() => {
      const { recorder } = (window as unknown as { sonora: { recorder: { extraPicture(): HTMLCanvasElement | null } } })
        .sonora;
      const c = recorder.extraPicture();
      return c && c.width / c.height;
    });
  await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-score').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  await (
    await chooser
  ).setFiles({ name: 'Broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 no') });
  await expect(p.locator('.score-wait')).toBeVisible();
  for (let i = 0; i < 8; i++) {
    expect(await recorded()).toBeNull();
    await p.waitForTimeout(150);
  }
  // (a real one is there with its page)
  await p.getByTestId('score-close').click();
  const again = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  await (await again).setFiles({ name: 'Scan.pdf', mimeType: 'application/pdf', buffer: scans });
  await expect.poll(recorded, { timeout: 20_000 }).toBeGreaterThan(0.5);
  expect(await recorded()).toBeLessThan(1);
});

test('alone at the end, with writing on the score: leaving asks first, and offers to save it', async ({ browser }) => {
  const p = await alone(browser);
  await open(p);
  await p.getByTestId('ink-pen').click();
  const box = (await p.getByTestId('score-ink').boundingBox())!;
  await p.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(box.x + box.width * (0.2 + 0.03 * i), box.y + box.height * 0.5);
  await p.mouse.up();
  await p.getByTestId('btn-leave').click();
  await expect(p.getByTestId('room')).toBeVisible();
  const download = p.waitForEvent('download');
  await p.getByTestId('leave-save-score').click();
  expect((await download).suggestedFilename()).toBe('Scan (annotated).pdf');
  await expect(p.getByTestId('leave-save-score')).toHaveCount(0);
  await p.getByTestId('confirm-leave').click();
  await expect(p.getByRole('heading', { name: 'You left the lesson' })).toBeVisible();
  // left while a thick score is still being saved: the page says so, and asks before it is closed
  const saving = (is: boolean) =>
    p.evaluate((is) => {
      const { score } = (window as unknown as { sonora: { score: { saving: { value: boolean } } } }).sonora;
      score.saving.value = is;
      const closing = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(closing);
      return closing.defaultPrevented;
    }, is);
  expect(await saving(true)).toBe(true);
  await expect(p.getByRole('status').filter({ hasText: 'Saving…' })).toBeVisible();
  expect(await saving(false)).toBe(false);
  await expect(p.getByText('Saving…')).toHaveCount(0);
  // the next lesson, with a score of its own: the finger that scrolls it does not draw on it
  await p.getByRole('button', { name: /^Rejoin/ }).click();
  await enter(p);
  await open(p);
  await expect(p.getByTestId('ink-pen')).toHaveAttribute('aria-pressed', 'false');
});

test('a score with writing on every page is saved: the lesson goes on meanwhile, and a second press does not save it twice', async ({
  browser,
}) => {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  for (let i = 0; i < 6; i++) doc.addPage([595, 842]).drawText(`Page ${i + 1}`, { x: 50, y: 700 });
  const buffer = Buffer.from(await doc.save());
  const p = await alone(browser);
  await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-score').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Suite.pdf', mimeType: 'application/pdf', buffer });
  await expect(p.getByTestId('score-page')).toHaveText('1 of 6');
  await p.evaluate(() => {
    type Ink = { value: object[] };
    const { score } = (window as unknown as { sonora: { score: { ink: Ink } } }).sonora;
    const pts: number[] = [];
    for (let i = 0; i <= 200; i++) pts.push(0.1 + (0.8 * i) / 200, 0.5 + 0.35 * Math.sin(i / 5));
    const stroke = { by: 'me', color: '#e5484d', pts };
    score.ink.value = [0, 1, 2, 3, 4, 5].flatMap((page) => [
      { ...stroke, id: `p${page}`, page, tool: 'pen', width: 0.003 },
      { ...stroke, id: `m${page}`, page, tool: 'marker', width: 0.02 },
    ]);
  });
  let downloads = 0;
  p.on('download', () => downloads++);
  const saved = p.waitForEvent('download');
  // (how long the metronome and the notes would have waited)
  const stood = p.evaluate(async () => {
    const button = document.querySelector<HTMLButtonElement>('[data-testid=score-save]')!;
    const { score } = (window as unknown as { sonora: { score: { saving: { value: boolean } } } }).sonora;
    button.click();
    button.click();
    let longest = 0;
    let last = performance.now();
    let grey = false;
    await new Promise<void>((done) => {
      const each = setInterval(() => {
        const now = performance.now();
        longest = Math.max(longest, now - last);
        last = now;
        grey ||= button.disabled;
        if (score.saving.value) return;
        clearInterval(each);
        done();
      }, 10);
    });
    return { longest, grey };
  });
  const out = readFileSync((await (await saved).path())!);
  const { longest, grey } = await stood;
  expect(grey).toBe(true);
  expect(longest).toBeLessThan(400);
  await p.waitForTimeout(1000);
  expect(downloads).toBe(1);
  // it is all there: opened here, the third page has the red line and the highlighter's pink
  await p.evaluate(
    (bytes) => {
      type S = { sonora: { score: { load(f: File): boolean } } };
      (window as unknown as S).sonora.score.load(new File([new Uint8Array(bytes)], 'Saved.pdf'));
    },
    [...out],
  );
  await expect(p.locator('.score')).toContainText('Saved.pdf');
  await expect(p.getByTestId('score-page')).toHaveText('1 of 6');
  await p.getByRole('button', { name: 'Next page' }).click();
  await p.getByRole('button', { name: 'Next page' }).click();
  await expect(p.getByTestId('score-page')).toHaveText('3 of 6');
  const colors = () =>
    p.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('.score-page-box canvas')!;
      if (!c.width) return { red: false, pink: false };
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
      const near = (i: number, [r, g, b]: number[]) =>
        Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 30;
      let [red, pink] = [0, 0];
      for (let i = 0; i < data.length; i += 4) {
        if (near(i, [229, 72, 77])) red++;
        // (a third of that colour on white)
        if (near(i, [247, 196, 198])) pink++;
      }
      return { red: red > 200, pink: pink > 2000 };
    });
  await expect.poll(colors, { timeout: 15_000 }).toEqual({ red: true, pink: true });
});
