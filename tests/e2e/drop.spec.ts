import { expect, test, type Page } from '@playwright/test';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Probe = { drops: boolean[]; toasts: string[] };

// the drop listener is on document, so it runs after the app's own handler and sees whether it prevented the default
async function startRecording(page: Page) {
  await page.addInitScript(() => {
    const probe: Probe = { drops: [], toasts: [] };
    (window as unknown as { probe: Probe }).probe = probe;
    document.addEventListener('drop', e => probe.drops.push(e.defaultPrevented));
    addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => { const text = document.querySelector('.toast')?.textContent; if (text) probe.toasts.push(text); })
        .observe(document.querySelector('.toast')!, { childList: true, characterData: true, subtree: true });
    });
  });
}

const probeOf = (page: Page) => page.evaluate(() => (window as unknown as { probe: Probe }).probe);

async function dropFile(page: Page, path: string) {
  const cdp = await page.context().newCDPSession(page);
  const at = { x: 200, y: 200 };
  const data = { items: [], files: [path], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await cdp.send('Input.dispatchDragEvent', { type, ...at, data });
  }
}

test('given an unsupported file, when it is dropped on the page, then the drop is prevented and a toast says it is not supported', async ({ page }) => {
  const dir = await mkdtemp(join(tmpdir(), 'drop-'));
  const path = join(dir, 'notes.txt');
  await writeFile(path, 'not a picture');
  await startRecording(page);
  await page.goto('./');
  await expect(page.locator('canvas').first()).toBeVisible();
  const url = page.url();

  await dropFile(page, path);

  await expect.poll(async () => (await probeOf(page)).drops).toEqual([true]);
  await expect.poll(async () => (await probeOf(page)).toasts).toContain('That file type is not supported');
  expect(page.url()).toBe(url);
});

test('given a project file, when it is dropped on the page, then the drop is prevented and the project opens', async ({ page, browser }) => {
  const saver = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await saver.goto('./');
  await expect(saver.locator('canvas').first()).toBeVisible();
  const [download] = await Promise.all([saver.waitForEvent('download'), saver.keyboard.press('Control+s')]);
  const name = download.suggestedFilename();
  const dir = await mkdtemp(join(tmpdir(), 'drop-'));
  const path = join(dir, name);
  await writeFile(path, await readFile(await download.path()));
  await startRecording(page);
  await page.goto('./');
  await expect(page.locator('canvas').first()).toBeVisible();

  await dropFile(page, path);

  await expect.poll(async () => (await probeOf(page)).drops).toEqual([true]);
  await expect.poll(async () => (await probeOf(page)).toasts).toContain(`Opened ${name}`);
});
