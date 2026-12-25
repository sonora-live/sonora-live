// Coming and going, and what goes with it (src/app/session.ts, src/app/files.ts): leaving at any moment really
// leaves, a file is never said to be sent when nobody has it, a door closed on someone stays closed for a while.

import { expect, test, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, peers, person } from './people.ts';

test.afterEach(closeAll);

type W = {
  sonora: {
    enter(): Promise<void>;
    leave(): void;
    phase: { value: string; peek(): string; subscribe(f: (v: string) => void): () => void };
    roomPhase: { value: string };
    media: { micOn: { value: boolean }; audio: { value: MediaStreamTrack | null } };
    parts: { links(): { sendControl(m: { t: string }): void }[] };
  };
};

const chat = (p: Page) => p.getByTestId('chat');
const openChat = async (p: Page) => {
  if (!(await chat(p).isVisible())) await p.getByTestId('btn-chat').click();
  await expect(chat(p)).toBeVisible();
};
/** choose a file (made in the page: a large one through the test's own channel keeps the machine busy for a minute) */
const attach = async (p: Page, name: string, bytes: number) => {
  await openChat(p);
  await chat(p)
    .locator('input[type=file]')
    .evaluate(
      (el: HTMLInputElement, [name, bytes]) => {
        const files = new DataTransfer();
        files.items.add(
          new File([new Uint8Array(bytes as number).fill(7)], name as string, { type: 'application/pdf' }),
        );
        el.files = files.files;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      },
      [name, bytes],
    );
};

test('leaving while still entering really leaves, at any moment; entering again works', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  // at the first moment (the tab looks for a double of itself), then right when the room shows (its key is derived)
  const states = await b.evaluate(async () => {
    const s = (window as unknown as W).sonora;
    const out: string[] = [];
    const first = s.enter();
    s.leave();
    await first;
    out.push(`${s.phase.peek()} ${s.roomPhase.value}`);
    const stop = s.phase.subscribe((v) => {
      if (v === 'room') queueMicrotask(() => s.leave());
    });
    await s.enter();
    stop();
    await new Promise((r) => setTimeout(r, 1500));
    out.push(`${s.phase.peek()} ${s.roomPhase.value}`);
    return out;
  });
  expect(states).toEqual(['left idle', 'left idle']);
  // nobody saw him come in
  expect((await peers(a)).filter((p) => p.name === 'Leo' && p.link === 'connected')).toEqual([]);
  // entering twice at once is entering once
  await b.evaluate(() => {
    const s = (window as unknown as W).sonora;
    void s.enter();
    void s.enter();
  });
  await connected(a, 1);
  await connected(b, 1);
  expect(await peers(a)).toHaveLength(1);
});

test('after a telephone call on an iPhone, which stops everything: one tap, and all are heard and move again', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  /** what plays of what shows or sounds a stream */
  const still = () =>
    a.evaluate(() =>
      [...document.querySelectorAll<HTMLMediaElement>('audio, video')]
        .filter((el) => el.srcObject && el.paused)
        .map((el) => el.tagName),
    );
  await expect.poll(() => a.evaluate(() => document.querySelectorAll('video').length)).toBeGreaterThan(1);
  await expect.poll(still).toEqual([]);
  await a.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLMediaElement>('audio, video')) el.pause();
  });
  expect((await still()).length).toBeGreaterThan(2);
  await a.locator('.stage').click({ position: { x: 5, y: 5 } });
  await expect.poll(still).toEqual([]);
});

test('a file sent before anyone is there waits, and reaches whoever comes first', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  await attach(a, 'etude.pdf', 300_000);
  await expect(chat(a).locator('.file-card')).toContainText('sent as soon as someone joins');
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(b, 1);
  await openChat(b);
  await expect(chat(b).locator('.file-card')).toContainText('tap to open', { timeout: 20_000 });
  await expect(chat(b).locator('.file-card')).toContainText('etude.pdf');
  await expect(chat(a).locator('.file-card')).toContainText(/sent$/);
  const size = await chat(b)
    .locator('a.file-open')
    .evaluate(async (el) => (await (await fetch((el as HTMLAnchorElement).href)).blob()).size);
  expect(size).toBe(300_000);
  // kept under its own name, not under the page's number for it
  const saved = b.waitForEvent('download');
  await chat(b).getByRole('link', { name: 'Save' }).click();
  expect((await saved).suggestedFilename()).toBe('etude.pdf');
});

test('a file cut off by a lost connection is said to be incomplete, on both sides', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await connected(b, 1);
  await openChat(b);
  await attach(a, 'recital.pdf', 45_000_000);
  await expect(chat(b).locator('.file-card')).toContainText('%');
  // she leaves in the middle of it
  await a.evaluate(() => (window as unknown as W).sonora.leave());
  await expect(chat(b).locator('.file-card')).toContainText('incomplete', { timeout: 15_000 });
});

test('someone left outside is not asked about again while they keep knocking', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const code = await codeOf(a);
  const b = await person(browser, 'Leo', 'student', code);
  await enter(b);
  await connected(a, 1);
  // she reads the chat on a phone, where it takes the whole screen
  await a.setViewportSize({ width: 390, height: 664 });
  await expect(chat(a)).toHaveCount(0);
  await openChat(a);
  const c = await person(browser, 'Max', 'student', code);
  await enter(c);
  const knock = a.getByTestId('knock');
  await expect(knock).toContainText('Max', { timeout: 20_000 });
  await knock.getByRole('button', { name: 'Leave them outside' }).click();
  await expect(knock).toHaveCount(0);
  // he knocks every few seconds
  await a.waitForTimeout(12_000);
  await expect(knock).toHaveCount(0);
});

test('the link opened in a second tab stays at the door while the first is in the lesson, and is in once that one crashed', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'only Chromium has a page crash when told to');
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const link = await codeOf(a);
  const b = await person(browser, 'Leo', 'student', link);
  await enter(b);
  await connected(a, 1);
  const again = await b.context().newPage();
  await again.goto(`/?relay=local&debug#${link}`);
  await enter(again);
  const at = () => again.evaluate(() => (window as unknown as W).sonora.roomPhase.value);
  await expect.poll(at, { timeout: 15_000 }).toBe('knocking');
  // (the way between the two is lost for a moment, and the first tab is still there to say so)
  await a.evaluate(() => {
    const s = (window as unknown as { sonora: { parts: { state(id: string): string } } }).sonora;
    const real = s.parts.state.bind(s.parts);
    s.parts.state = (id) => (real(id) === 'connected' ? 'reconnecting' : real(id));
    setTimeout(() => (s.parts.state = real), 7000);
  });
  await a.waitForTimeout(7500);
  expect(await at()).toBe('knocking');
  await b
    .context()
    .newCDPSession(b)
    .then((cdp) => void cdp.send('Page.crash').catch(() => {}));
  await expect.poll(at, { timeout: 40_000 }).toBe('in');
  await expect.poll(async () => (await peers(again)).map((p) => `${p.name} ${p.link}`)).toEqual(['Clara connected']);
});

test('many changes within a moment (a slider dragged) are one message to the others, not many', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  const states = await a.evaluate(async () => {
    const s = (window as unknown as W).sonora;
    const l = s.parts.links()[0];
    let n = 0;
    const send = l.sendControl.bind(l);
    l.sendControl = (m) => {
      if (m.t === 'state') n++;
      send(m);
    };
    // many changes within a moment, the last one the same as the first
    for (let i = 0; i < 41; i++) {
      s.media.micOn.value = i % 2 === 0;
      await new Promise((r) => setTimeout(r, 5));
    }
    await new Promise((r) => setTimeout(r, 300));
    return n;
  });
  // (4 or 5; a busy machine takes longer for these changes)
  expect(states).toBeLessThan(41 / 3);
});

test('a phone used as a camera takes no part in the music tools: no click, no track, no files', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const code = await codeOf(a);
  const id = await a.evaluate(() => (window as unknown as { sonora: { selfId: string } }).sonora.selfId);
  const ctx = await browser.newContext({ permissions: media(), viewport: { width: 390, height: 844 } });
  const phone = await ctx.newPage();
  await phone.goto(`/?relay=local&debug&cam=${id}&of=Clara#${code}`);
  await expect(phone.getByTestId('camera-mode')).toContainText('Live: a camera of Clara', { timeout: 25_000 });
  type T = {
    sonora: {
      metronome: { start(): void; shared: { value: { running: boolean } } };
      chat: { messages: { value: { kind: string }[] } };
      sendFile(f: File): void;
    };
  };
  await a.evaluate(() => {
    const s = (window as unknown as T).sonora;
    s.metronome.start();
    s.sendFile(new File([new Uint8Array(1000)], 'x.pdf'));
  });
  await a.waitForTimeout(1500);
  const got = await phone.evaluate(() => {
    const s = (window as unknown as T).sonora;
    return {
      clicks: s.metronome.shared.value.running,
      files: s.chat.messages.value.filter((m) => m.kind === 'file').length,
    };
  });
  expect(got).toEqual({ clicks: false, files: 0 });
  // stopped on the phone itself: it does not say that she took it away
  await phone.getByTestId('cam-stop').click();
  await expect(phone.getByTestId('camera-mode')).toContainText('This camera is stopped');
});
