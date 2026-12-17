import { expect, test, type Browser, type Page } from '@playwright/test';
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

async function dropFiles(page: Page, ...paths: string[]) {
  const cdp = await page.context().newCDPSession(page);
  const at = { x: 200, y: 200 };
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await cdp.send('Input.dispatchDragEvent', { type, ...at, data });
  }
}

// a refusal that applied the file after its toast would pass an instant check; opening a project takes a moment, so wait past the toast's life
const settle = (page: Page) => page.waitForTimeout(1500);

async function saveProject(browser: Browser) {
  const saver = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await saver.goto('./');
  await expect(saver.locator('canvas').first()).toBeVisible();
  const [download] = await Promise.all([saver.waitForEvent('download'), saver.keyboard.press('Control+s')]);
  const name = download.suggestedFilename();
  const path = join(await mkdtemp(join(tmpdir(), 'drop-')), name);
  await writeFile(path, await readFile(await download.path()));
  return { name, path };
}

async function writeText(name: string) {
  const path = join(await mkdtemp(join(tmpdir(), 'drop-')), name);
  await writeFile(path, 'not a picture');
  return path;
}

async function paintAStroke(page: Page) {
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: /^undo/i })).toBeEnabled();
}

test('given an unsupported file, when it is dropped on the page, then the drop is prevented and a toast says it is not supported', async ({ page }) => {
  const dir = await mkdtemp(join(tmpdir(), 'drop-'));
  const path = join(dir, 'notes.txt');
  await writeFile(path, 'not a picture');
  await startRecording(page);
  await page.goto('./');
  await expect(page.locator('canvas').first()).toBeVisible();
  const url = page.url();

  await dropFiles(page, path);

  await expect.poll(async () => (await probeOf(page)).drops).toEqual([true]);
  await expect.poll(async () => (await probeOf(page)).toasts).toContain('That file type is not supported');
  expect(page.url()).toBe(url);
});

test('given a project file, when it is dropped on the page, then the drop is prevented and the project opens', async ({ page, browser }) => {
  const { name, path } = await saveProject(browser);
  await startRecording(page);
  await page.goto('./');
  await expect(page.locator('canvas').first()).toBeVisible();

  await dropFiles(page, path);

  await expect.poll(async () => (await probeOf(page)).drops).toEqual([true]);
  await expect.poll(async () => (await probeOf(page)).toasts).toContain(`Opened ${name}`);
});

test('given two files and the first is a project, when they are dropped on the page, then the drop is prevented, nothing opens and the painting is untouched', async ({ page, browser }) => {
  const { name, path } = await saveProject(browser);
  const notes = await writeText('notes.txt');
  await startRecording(page);
  await page.goto('./');
  await expect(page.locator('canvas').first()).toBeVisible();
  await paintAStroke(page);
  const url = page.url();

  await dropFiles(page, path, notes);

  await expect.poll(async () => (await probeOf(page)).drops).toEqual([true]);
  await expect.poll(async () => (await probeOf(page)).toasts).toContain('Drop one file at a time');
  await settle(page);
  expect((await probeOf(page)).toasts).not.toContain(`Opened ${name}`);
  expect(page.url()).toBe(url);
  await expect(page.getByRole('button', { name: /^undo/i })).toBeEnabled();
});

test('given two unsupported files, when they are dropped on the page, then the drop is prevented and a toast asks for one file at a time', async ({ page }) => {
  const first = await writeText('one.txt');
  const second = await writeText('two.txt');
  await startRecording(page);
  await page.goto('./');
  await expect(page.locator('canvas').first()).toBeVisible();

  await dropFiles(page, first, second);

  await expect.poll(async () => (await probeOf(page)).drops).toEqual([true]);
  await expect.poll(async () => (await probeOf(page)).toasts).toContain('Drop one file at a time');
  await settle(page);
  expect((await probeOf(page)).toasts).not.toContain('That file type is not supported');
});
