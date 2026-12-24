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
});
