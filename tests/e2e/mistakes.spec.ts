// A finger that presses twice, or the wrong thing: what comes to that place after the first press is not hit by the
// second, and what was taken away can be had back.

import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, person, urlFor } from './people.ts';
import { burstsWav, openScore, openTool } from './sim.ts';

test.afterEach(closeAll);

test('two are at the door, and “Let in” is pressed twice: only the first one is in', async ({ browser }) => {
  // (four people on one computer: a busy one needs time)
  test.setTimeout(180_000);
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  for (const name of ['Mia', 'Max']) {
    const p = await person(browser, name, 'student', await codeOf(a));
    await enter(p);
    await expect(a.getByTestId('knock').filter({ hasText: name })).toBeVisible({ timeout: 20_000 });
  }
  await a.getByTestId('knock').first().getByRole('button', { name: 'Let in' }).dblclick();
  await connected(a, 2);
  await a.waitForTimeout(1000);
  await expect(a.getByTestId('knock')).toHaveCount(1);
  // and the ✕ beside it: a message still offers to open
  await a.getByTestId('knock').getByRole('button', { name: 'Leave them outside' }).click();
  await a.locator('.toast', { hasText: 'stays outside' }).getByRole('button', { name: 'Let in' }).click();
  await connected(a, 3);
});

test('a button that opens a window, pressed twice: the window stays', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  await a.getByTestId('btn-settings').dblclick();
  await a.waitForTimeout(300);
  await expect(a.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  // (a press beside it closes it)
  await a.mouse.click(5, 300);
  await expect(a.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
});

test('“Save the score” pressed twice before leaving: the file is there', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  await a.getByTestId('btn-music').click();
  await a.getByTestId('chip-score').click();
  const chooser = a.waitForEvent('filechooser');
  await a.getByTestId('score-open').click();
  const buffer = readFileSync(new URL('./files/scanned-score.pdf', import.meta.url));
  await (await chooser).setFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer });
  await expect(a.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  const page = (await a.getByTestId('score-ink').boundingBox())!;
  await a.getByTestId('ink-pen').click();
  await a.mouse.move(page.x + 100, page.y + 100);
  await a.mouse.down();
  await a.mouse.move(page.x + 220, page.y + 150, { steps: 8 });
  await a.mouse.up();
  await a.getByTestId('btn-leave').click();
  await a.waitForTimeout(600);
  const file = a.waitForEvent('download', { timeout: 15_000 });
  await a.getByTestId('leave-save-score').dblclick();
  expect((await file).suggestedFilename()).toMatch(/\.pdf$/);
});

type Tools = {
  sonora: {
    metronome: { start(): void; stop(): void; shared: { value: { running: boolean; bpm: number } } };
    backing: { shared: { value: { playing: boolean } } };
  };
};
/** the middle of it */
async function middle(button: Locator): Promise<[number, number]> {
  const b = (await button.boundingBox())!;
  return [b.x + b.width / 2, b.y + b.height / 2];
}

test('the metronome is stopped by the other one while a finger is on its way to its buttons: the track does not start', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(b, 1);
  await openTool(b, 'track');
  await b
    .getByTestId('backing-track')
    .locator('input[type=file]')
    .setInputFiles({ name: 'Etude.wav', mimeType: 'audio/wav', buffer: burstsWav(30) });
  await expect(b.getByTestId('track-play')).toBeVisible();
  const metronome = (what: 'start' | 'stop') =>
    a.evaluate((what) => (window as unknown as Tools).sonora.metronome[what](), what);
  const now = () =>
    b.evaluate(() => {
      const { metronome, backing } = (window as unknown as Tools).sonora;
      return { bpm: metronome.shared.value.bpm, track: backing.shared.value.playing };
    });
  const quiet = { bpm: (await now()).bpm, track: false };
  const panel = b.getByTestId('metro-play');
  for (const [width, height] of [
    [390, 844],
    [820, 1180],
  ]) {
    await b.setViewportSize({ width, height });
    await metronome('start');
    await expect(panel).toBeVisible();
    await b.waitForTimeout(700);
    const slower = await middle(b.locator('.metro').getByRole('button', { name: 'Slower' }));
    await metronome('stop');
    await panel.waitFor({ state: 'detached' });
    await b.mouse.click(...slower);
    await b.waitForTimeout(700);
    expect(await now(), `${width} × ${height}, it was stopped`).toEqual(quiet);
    // and the other way round: its panel comes, over the track's buttons
    const play = await middle(b.getByTestId('track-play'));
    await metronome('start');
    await panel.waitFor();
    await b.mouse.click(...play);
    await b.waitForTimeout(700);
    expect(await now(), `${width} × ${height}, it was started`).toEqual(quiet);
    // (a moment later one sees what is there, and it works)
    await b.locator('.metro').getByRole('button', { name: 'Faster' }).click();
    await expect.poll(async () => (await now()).bpm).toBe(++quiet.bpm);
    await metronome('stop');
    await expect(panel).toHaveCount(0);
    await b.waitForTimeout(700);
  }
});

test('someone knocks while a finger is on its way to the score’s tools: it reaches them, and nobody is let in', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await a.setViewportSize({ width: 1180, height: 820 });
  await a.getByTestId('btn-chat').click();
  await expect(a.getByTestId('chat')).toHaveCount(0);
  // (the bar moved: Music is where the mouse is now. See `enter` in people.ts)
  await a.keyboard.press('Shift');
  await openScore(a);
  const larger = await middle(a.getByRole('button', { name: 'Zoom in' }));
  const page = a.locator('.score-page-box');
  const before = (await page.boundingBox())!.width;
  const c = await person(browser, 'Mia', 'student', await codeOf(a));
  await enter(c);
  await a.getByTestId('knock').waitFor({ timeout: 20_000 });
  await a.mouse.click(...larger);
  await expect.poll(async () => (await page.boundingBox())!.width).toBeGreaterThan(before + 20);
  await a.waitForTimeout(500);
  // (it is where that tool was, or this test says nothing)
  const there = ([x, y]: number[]) => document.elementFromPoint(x, y)?.closest('button')?.textContent;
  expect(await a.evaluate(there, larger)).toBe('Let in');
  // (seen by now, it lets them in)
  await a.getByTestId('knock').getByRole('button', { name: 'Let in' }).click();
  await connected(a, 2);
});

/** two taps at once with a finger, where that button is now */
async function tapTwice(p: Page, button: Locator, gap = 200): Promise<void> {
  const b = (await button.boundingBox())!;
  for (let i = 0; i < 2; i++) {
    await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await p.waitForTimeout(gap);
  }
}

test('a child taps everything twice: what the first tap brings to that place is not chosen by the second', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const child = async (width: number, height: number) => {
    const ctx = await browser.newContext({
      permissions: media(),
      viewport: { width, height },
      hasTouch: true,
      isMobile: true,
    });
    const p = await ctx.newPage();
    await p.goto(urlFor('student', await codeOf(a)));
    await enter(p);
    await connected(p, 1);
    // (nothing said over the buttons any more)
    await expect(p.locator('.toast')).toHaveCount(0, { timeout: 20_000 });
    return p;
  };
  type V = {
    sonora: {
      listening: { value: string };
      media: { facing: { value: string } };
      metronome: { shared: { value: { sub: number } } };
    };
  };
  // a phone: the menu for the sound opens with "Headphones" under the finger, and the teacher would hear their own echo
  const phone = await child(390, 844);
  await phone.getByTestId('btn-more').tap();
  const before = await phone.evaluate(() => (window as unknown as V).sonora.listening.value);
  expect(before).toBe('speakers');
  await tapTwice(phone, phone.getByRole('button', { name: 'Sound: speakers' }));
  await expect(phone.getByTestId('sound-menu')).toBeVisible();
  expect(await phone.evaluate(() => (window as unknown as V).sonora.listening.value)).toBe('speakers');
  // (after a moment it is a choice)
  await phone.waitForTimeout(500);
  await phone.getByTestId('sound-menu').getByRole('menuitemradio', { name: 'Headphones' }).tap();
  await expect.poll(() => phone.evaluate(() => (window as unknown as V).sonora.listening.value)).toBe('headphones');
  await phone.close();
  // a tablet: one's own picture slides to where the piano's ✕ was, with "Switch camera" on it
  const tablet = await child(1180, 820);
  await tablet.getByTestId('btn-music').tap();
  await tablet.getByTestId('chip-keys').tap();
  await expect(tablet.locator('.keyboard')).toBeVisible();
  const facing = () => tablet.evaluate(() => (window as unknown as V).sonora.media.facing.value);
  const front = await facing();
  await tapTwice(tablet, tablet.getByRole('button', { name: 'Hide keyboard' }));
  await expect(tablet.locator('.keyboard')).toHaveCount(0);
  await tablet.waitForTimeout(500);
  expect(await facing()).toBe(front);
  // and the metronome’s tab opens with the eighths under it
  await tapTwice(tablet, tablet.getByTestId('chip-metronome'));
  await expect(tablet.getByTestId('metronome')).toBeVisible();
  await tablet.waitForTimeout(500);
  expect(await a.evaluate(() => (window as unknown as V).sonora.metronome.shared.value.sub)).toBe(1);
  // on the same button every tap counts
  const bpm = () =>
    tablet.evaluate(
      () =>
        (window as unknown as V & { sonora: { metronome: { shared: { value: { bpm: number } } } } }).sonora.metronome
          .shared.value.bpm,
    );
  const was = await bpm();
  await tapTwice(tablet, tablet.getByRole('button', { name: 'Faster' }), 120);
  await expect.poll(bpm).toBe(was + 2);
});

test('“New room” pressed instead of “Rejoin”: the way back to the teacher is on the screen', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const code = await codeOf(a);
  const b = await person(browser, 'Leo', 'student', code);
  await enter(b);
  await connected(a, 1);
  await b.getByTestId('btn-leave').click();
  await b.getByTestId('confirm-leave').click();
  await b.getByRole('button', { name: 'New room' }).click();
  expect(await codeOf(b)).not.toBe(code);
  await expect(b.getByTestId('other-room')).toBeVisible();
  // even once they wait in the wrong one
  await enter(b);
  await b.getByTestId('waiting').getByTestId('other-room').click();
  await enter(b);
  await connected(a, 1);
  expect(await codeOf(b)).toBe(code);
  await expect(b.getByTestId('other-room')).toHaveCount(0);
});

test('waiting alone: the wrong file is taken out again; what waits is not lost by leaving without a word', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const chat = a.locator('.chat-list');
  await a
    .locator('input[type=file][multiple]')
    .first()
    .setInputFiles([
      { name: 'private.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 one') },
      { name: 'etude.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 two') },
    ]);
  await expect(chat.locator('.file-card')).toHaveCount(2);
  await chat.locator('.file-card', { hasText: 'private.pdf' }).getByRole('button', { name: 'Do not send it' }).click();
  await expect(chat.locator('.file-card')).toHaveCount(1);
  await a.getByTestId('btn-leave').click();
  await expect(a.getByTestId('confirm-leave')).toContainText('What waits in the chat for whoever comes is not sent');
  await a.getByRole('button', { name: 'Stay' }).click();
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await expect(b.locator('.chat-list .file-card')).toHaveText(/etude\.pdf.*tap to open/);
  await expect(chat.getByRole('button', { name: 'Do not send it' })).toHaveCount(0);
});

test('the teacher writes what to practise and leaves first: Leave says that the chat goes with it, before it is gone', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await a.getByPlaceholder('Message').fill('For next week: bars 12 to 30');
  await a.keyboard.press('Enter');
  await expect(b.locator('.chat-list')).toContainText('bars 12 to 30');
  await a.getByTestId('btn-leave').click();
  await expect(a.getByTestId('confirm-leave')).not.toContainText('The chat and its files');
  await expect(a.getByTestId('confirm-leave')).not.toContainText('gone');
  // with the teacher still there, the words would come back with the student, but not the homework
  await a.getByRole('button', { name: 'Stay' }).click();
  await a
    .locator('.composer input[type=file]')
    .first()
    .setInputFiles({ name: 'etude.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await expect(b.locator('.chat-list .file-card')).toHaveText(/etude\.pdf.*tap to open/);
  await b.getByTestId('btn-leave').click();
  await expect(b.getByTestId('confirm-leave')).toContainText('The files in the chat are gone once you leave');
  await b.getByRole('button', { name: 'Stay' }).click();
  await a.getByTestId('btn-leave').click();
  await a.getByTestId('confirm-leave').click();
  await expect(b.getByTestId('waiting')).toBeVisible();
  await b.getByTestId('btn-leave').click();
  await expect(b.getByTestId('confirm-leave')).toContainText('The chat and its files are gone once you leave');
  await b.getByTestId('confirm-leave').click();
  await expect(b.getByTestId('room')).toHaveCount(0);
});

test('a scan this browser cannot show, and notes saved without their paper: the one is a file in the chat, the others can be read', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  const notes = await a.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [300, 420];
    c.getContext('2d')!.fillRect(20, 100, 260, 4);
    return c.toDataURL('image/png').split(',')[1];
  });
  await a
    .locator('input[type=file][multiple]')
    .first()
    .setInputFiles([
      { name: 'Scan.tif', mimeType: 'image/tiff', buffer: Buffer.from('II*\0 as a scanner writes it') },
      { name: 'Lied-1.png', mimeType: 'image/png', buffer: Buffer.from(notes, 'base64') },
    ]);
  for (const p of [a, b]) {
    await expect(p.locator('.chat-list .file-img')).toHaveAttribute('alt', 'Lied-1.png');
    await expect(p.locator('.chat-list .file-img')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(p.locator('.chat-list .file-card')).toContainText('Scan.tif');
  }
});

test('the wrong picture, which one’s own tablet has already: it can still be stopped', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const picture = await a.screenshot({ clip: { x: 0, y: 0, width: 40, height: 40 } });
  await a
    .locator('input[type=file][multiple]')
    .first()
    .setInputFiles({ name: 'private.png', mimeType: 'image/png', buffer: picture });
  const file = a.locator('.chat-list .file-card');
  await expect(file).toContainText('sent as soon as someone joins');
  // (as it is once it has arrived there)
  await a.evaluate(() => {
    const { chat } = (window as any).sonora;
    chat.updateFile(chat.messages.peek().find((m: any) => m.file).file.id, { state: 'done' });
  });
  await expect(file).toContainText('on your other device; whoever joins gets it too');
  await file.getByRole('button', { name: 'Do not send it' }).click();
  await expect(file).toHaveCount(0);
});

test('the wrong track removed: Undo is not in the way of loading the right one, and the keyboard is on it', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  await a.getByTestId('btn-music').click();
  await a.getByTestId('music').getByRole('button', { name: 'Track' }).click();
  const second = Buffer.alloc(44 + 16_000);
  second.write('RIFF', 0);
  second.writeUInt32LE(36 + 16_000, 4);
  second.write('WAVEfmt ', 8);
  second.writeUInt32LE(16, 16);
  for (const [at, x] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    second.writeUInt16LE(x, at);
  second.writeUInt32LE(8000, 24);
  second.writeUInt32LE(16_000, 28);
  second.write('data', 36);
  second.writeUInt32LE(16_000, 40);
  const player = a.getByTestId('backing-track');
  await player.locator('input[type=file]').setInputFiles({ name: 'wrong.wav', mimeType: 'audio/wav', buffer: second });
  await expect(player).toContainText('wrong.wav');
  // (as with a keyboard: from the button before it)
  await player.getByTestId('track-load').focus();
  await a.keyboard.press('Tab');
  await expect(player.getByRole('button', { name: 'Remove the track for everyone' })).toBeFocused();
  await a.keyboard.press('Enter');
  const removed = a.locator('.toast', { hasText: 'The track was removed' });
  const undo = removed.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeFocused();
  for (const [width, height] of [
    [1366, 768],
    [1024, 768],
    [740, 360],
    [568, 320],
    [390, 780],
  ]) {
    await a.setViewportSize({ width, height });
    await a.waitForTimeout(100);
    // (what a finger would press: not merely visible)
    await a.getByTestId('track-load').click({ trial: true, timeout: 2000 });
    await a.getByTestId('music').getByRole('button', { name: 'Metronome' }).click({ trial: true, timeout: 2000 });
    // (and its ✕ is as large as any)
    const cross = await removed.getByRole('button', { name: 'Dismiss' }).boundingBox();
    expect(Math.round(cross!.width)).toBe(28);
  }
  await a.keyboard.press('Enter');
  await expect(player).toContainText('wrong.wav');
});

test('the library emptied by mistake: one press brings it back', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  // (two scores of last week)
  await a.evaluate(
    () =>
      new Promise<void>((done) => {
        const r = indexedDB.open('sonora-library', 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('items', { keyPath: 'id' });
          r.result.createObjectStore('blobs');
        };
        r.onsuccess = () => {
          const t = r.result.transaction(['items', 'blobs'], 'readwrite');
          for (const n of ['Etude', 'Sonata']) {
            const b = new Blob([n], { type: 'application/pdf' });
            const it = { id: n, kind: 'score', name: `${n}.pdf`, size: b.size, mime: b.type, added: 1, used: 1 };
            t.objectStore('items').put(it);
            t.objectStore('blobs').put(b, n);
          }
          t.oncomplete = () => (r.result.close(), done());
        };
      }),
  );
  await enter(a);
  await a.getByTestId('btn-settings').click();
  await a.getByRole('tab', { name: 'General' }).click();
  const list = a.getByTestId('library-list').locator('li');
  await expect(list).toHaveCount(2);
  await a.getByRole('button', { name: 'Empty the library' }).click();
  await expect(list).toHaveCount(0);
  await a.locator('.toast', { hasText: 'The library was emptied' }).getByRole('button', { name: 'Undo' }).click();
  await expect(list).toHaveCount(2);
  await list.first().getByRole('button', { name: 'Delete' }).click();
  await expect(list).toHaveCount(1);
  await expect(a.locator('.toast', { hasText: 'was taken out of the library' })).toBeVisible();
  // with the keyboard: what was pressed goes with the last file, and Undo is what one is on
  await list.getByRole('button', { name: 'Delete' }).focus();
  await a.keyboard.press('Tab');
  await expect(a.getByRole('button', { name: 'Empty the library' })).toBeFocused();
  await a.keyboard.press('Enter');
  await expect(
    a.locator('.toast', { hasText: 'The library was emptied' }).getByRole('button', { name: 'Undo' }),
  ).toBeFocused();
  await a.keyboard.press('Enter');
  await expect(list).toHaveCount(1);
});
