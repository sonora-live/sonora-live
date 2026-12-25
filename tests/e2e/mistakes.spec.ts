// A finger that presses twice, or the wrong thing: what comes to that place after the first press is not hit by the
// second, and what was taken away can be had back.

import { expect, test } from '@playwright/test';
import { closeAll } from './media.ts';
import { codeOf, connected, enter, person } from './people.ts';

test.afterEach(closeAll);

test('two are at the door, and “Let in” is pressed twice: only the first one is in', async ({ browser }) => {
  test.setTimeout(90_000);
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
