import { expect, test, type Browser, type Page } from '@playwright/test';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// the shared config's --use-gl=swiftshader gives a dead WebGL context on some machines; painting below needs a live one
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

type Win = { toasts: string[]; launch?: (p: unknown) => Promise<void> };
type Project = { name: string; path: string; bytes: string };

async function saveProject(browser: Browser): Promise<Project> {
  const saver = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await saver.goto('./');
  await expect(saver.locator('canvas').first()).toBeVisible();
  const [download] = await Promise.all([saver.waitForEvent('download'), saver.keyboard.press('Control+s')]);
  const name = download.suggestedFilename();
  const data = await readFile(await download.path());
  const path = join(await mkdtemp(join(tmpdir(), 'open-')), name);
  await writeFile(path, data);
  return { name, path, bytes: data.toString('base64') };
}

async function start(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as Win).toasts = [];
    Object.defineProperty(window, 'launchQueue', {
      configurable: true,
      value: { setConsumer(fn: (p: unknown) => Promise<void>) { (window as unknown as Win).launch = fn; } },
    });
    addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => { const text = document.querySelector('.toast')?.textContent; if (text) (window as unknown as Win).toasts.push(text); })
        .observe(document.querySelector('.toast')!, { childList: true, characterData: true, subtree: true });
    });
  });
  await page.goto('./');
  await expect(page.locator('canvas').first()).toBeVisible();
  await page.waitForFunction(() => 'launch' in window);
  const live = await page.evaluate(() => !(document.querySelector('canvas') as HTMLCanvasElement).getContext('webgl2')!.isContextLost());
  expect(live, 'a live GL context').toBe(true);
}

const toasts = (page: Page) => page.evaluate(() => (window as unknown as Win).toasts);
const undo = (page: Page) => page.getByRole('button', { name: /^undo/i });
const prompt = (page: Page) => page.getByRole('dialog', { name: 'Open project' });

async function paintAStroke(page: Page) {
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 12 });
  await page.mouse.up();
  await expect(undo(page)).toBeEnabled();
}

async function paintAnotherStroke(page: Page) {
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.7);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7, { steps: 12 });
  await page.mouse.up();
}

const routes: Record<string, (page: Page, project: Project) => Promise<void>> = {
  'the Open button': async (page, project) => {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('input[accept=".wcp"]').setInputFiles(project.path);
  },
  'a dropped file': async (page, project) => {
    const cdp = await page.context().newCDPSession(page);
    const data = { items: [], files: [project.path], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: 200, y: 200, data });
  },
  'a launched file': async (page, project) => {
    await page.evaluate(async ([name, bytes]) => {
      const file = new File([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], name);
      await (window as unknown as Win).launch!({ files: [{ getFile: async () => file }] });
    }, [project.name, project.bytes]);
  },
};

for (const [route, open] of Object.entries(routes)) {
  test.describe(`opening a project through ${route}`, () => {
    test('given a painting with unsaved work, when a project is opened, then it asks first and Cancel leaves the painting as it was', async ({ page, browser }) => {
      const project = await saveProject(browser);
      await start(page);
      await paintAStroke(page);

      await open(page, project);

      await expect(prompt(page)).toBeVisible();
      await expect(prompt(page)).toContainText('replaces your current painting');
      await page.waitForTimeout(1500);
      expect(await toasts(page)).not.toContain(`Opened ${project.name}`);
      await prompt(page).getByRole('button', { name: 'Cancel' }).click();
      await expect(prompt(page)).toBeHidden();
      await page.waitForTimeout(1500);
      expect(await toasts(page)).not.toContain(`Opened ${project.name}`);
      await expect(undo(page)).toBeEnabled();
    });

    test('given the question, when the user opens without saving, then the project replaces the painting and nothing downloads', async ({ page, browser }) => {
      const project = await saveProject(browser);
      await start(page);
      await paintAStroke(page);
      let downloaded = false;
      page.on('download', () => { downloaded = true; });

      await open(page, project);
      await prompt(page).getByRole('button', { name: 'Open without saving' }).click();

      await expect.poll(() => toasts(page)).toContain(`Opened ${project.name}`);
      await expect(prompt(page)).toBeHidden();
      await expect(undo(page)).toBeDisabled();
      expect(downloaded).toBe(false);
    });

    test('given the question, when the user saves first, then the painting downloads and the project opens', async ({ page, browser }) => {
      const project = await saveProject(browser);
      await start(page);
      await paintAStroke(page);

      await open(page, project);
      const [download] = await Promise.all([page.waitForEvent('download'), prompt(page).getByRole('button', { name: 'Save, then open' }).click()]);

      expect(download.suggestedFilename()).toMatch(/\.wcp$/);
      await expect.poll(() => toasts(page)).toContain(`Opened ${project.name}`);
      await expect(undo(page)).toBeDisabled();
    });

    test('given a painting that was just saved, when a project is opened, then it opens with no question', async ({ page, browser }) => {
      const project = await saveProject(browser);
      await start(page);
      await paintAStroke(page);
      await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
      await expect.poll(async () => (await toasts(page)).some(t => t.startsWith('Saved project'))).toBe(true);

      await open(page, project);

      await expect.poll(() => toasts(page)).toContain(`Opened ${project.name}`);
      await expect(prompt(page)).toBeHidden();
    });

    test('given a painting saved and then painted on, when a project is opened, then it asks first', async ({ page, browser }) => {
      const project = await saveProject(browser);
      await start(page);
      await paintAStroke(page);
      await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
      await paintAnotherStroke(page);

      await open(page, project);

      await expect(prompt(page)).toBeVisible();
      await page.waitForTimeout(1000);
      expect(await toasts(page)).not.toContain(`Opened ${project.name}`);
    });

    test('given a blank sheet, when a project is opened, then it opens with no question', async ({ page, browser }) => {
      const project = await saveProject(browser);
      await start(page);

      await open(page, project);

      await expect.poll(() => toasts(page)).toContain(`Opened ${project.name}`);
      await expect(prompt(page)).toBeHidden();
    });
  });
}
