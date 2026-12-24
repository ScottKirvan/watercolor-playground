import { test, expect, type Page } from '@playwright/test';
import type { ViteDevServer } from 'vite';
import { LIVE_GL_FLAGS, open as openApp, paint, picture, settle, startDevServer, type Win } from './support/graphics';

test.use({ launchOptions: { args: LIVE_GL_FLAGS } });

const PORT = 4295;
let server: ViteDevServer;

test.beforeAll(async () => { server = await startDevServer(PORT); });
test.afterAll(async () => { await server.close(); });

const open = async (page: Page) => {
  await openApp(page, PORT);
  await page.evaluate(() => {
    const w = window as unknown as Win & { __prevented: boolean[]; __lose: { loseContext(): void; restoreContext(): void } };
    w.__prevented = [];
    w.__lose = w.engine.gl.getExtension('WEBGL_lose_context');   // a lost context hands out no extensions
    w.engine.canvas.addEventListener('webglcontextlost', (e: Event) => w.__prevented.push(e.defaultPrevented));
  });
};

const contextLost = (page: Page) => page.evaluate(() => (window as unknown as Win).engine.gl.isContextLost() as boolean);
const loseContext = (page: Page) => page.evaluate(() => (window as unknown as { __lose: { loseContext(): void } }).__lose.loseContext());
const restoreContext = (page: Page) => page.evaluate(() => (window as unknown as { __lose: { restoreContext(): void } }).__lose.restoreContext());
const canUndo = (page: Page) => page.evaluate(() => (window as unknown as Win).engine.canUndo as boolean);
const idle = (page: Page) => page.waitForFunction(() => !(window as unknown as Win).engine.raf);
const dialog = (page: Page) => page.getByRole('alertdialog');

/** Waits for the CPU copy of the painting to be current (an engine without one never reports it stale). */
const backedUp = (page: Page) => page.waitForFunction(() => (window as unknown as Win).engine.backedUp !== false, null, { timeout: 30_000 });

test.describe('a lost graphics context', () => {
  test.setTimeout(3 * 60_000);

  test('given the context is lost, then the user is told, the default is prevented, and when it returns the painting is back', async ({ page }) => {
    await open(page);
    await paint(page);
    await settle(page);
    await backedUp(page);
    await idle(page);
    const before = await picture(page);

    await loseContext(page);
    expect(await contextLost(page)).toBe(true);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText(/graphics/i);
    expect(await page.evaluate(() => (window as unknown as { __prevented: boolean[] }).__prevented), 'preventDefault was called so the context can come back').toEqual([true]);

    await restoreContext(page);
    await expect(dialog(page)).toBeHidden();
    expect(await contextLost(page)).toBe(false);
    await expect(page.locator('.toast')).toContainText(/recovered/i);
    await idle(page);
    expect(await picture(page), 'the same pixels as before the loss').toBe(before);
    expect(await canUndo(page), 'undo history is gone').toBe(false);

    await paint(page, 420);
    await settle(page);
    expect(await picture(page), 'the engine paints again').not.toBe(before);
    expect(await canUndo(page)).toBe(true);
  });

  test('given strokes were made after the last copy, when the context is lost, then the painting comes back as of the copy and the user is told the last changes may be missing', async ({ page }) => {
    await open(page);
    await paint(page);
    await settle(page);
    await backedUp(page);
    await idle(page);
    const withFirst = await picture(page);
    await paint(page, 420);

    await loseContext(page);
    await expect(dialog(page)).toBeVisible();
    await restoreContext(page);
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('.toast')).toContainText(/last changes/i);
    await idle(page);
    expect(await picture(page), 'the first stroke only').toBe(withFirst);
  });

  test('given nothing was ever copied, when the context is lost, then the user is told the painting could not be recovered and the app works again', async ({ page }) => {
    await open(page);
    const blank = await picture(page);
    await paint(page);
    await loseContext(page);
    await expect(dialog(page)).toBeVisible();
    await restoreContext(page);

    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText(/could not be recovered/i);
    await dialog(page).getByRole('button', { name: 'OK' }).click();
    await expect(dialog(page)).toBeHidden();
    await idle(page);
    expect(await picture(page), 'a blank sheet').toBe(blank);

    await paint(page);
    await settle(page);
    expect(await picture(page), 'and it paints').not.toBe(blank);
  });

  test('given a blank sheet, when the context is lost and returns, then nothing was lost and the app works', async ({ page }) => {
    await open(page);
    await loseContext(page);
    await expect(dialog(page)).toBeVisible();
    await restoreContext(page);
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('.toast')).not.toContainText(/could not be recovered/i);
    const blank = await picture(page);
    await paint(page);
    await settle(page);
    expect(await picture(page)).not.toBe(blank);
  });

  test('given the context does not come back, then the dialog stays, offers to save what is left, and the saved project holds the painting', async ({ page }) => {
    await open(page);
    await paint(page);
    await settle(page);
    await backedUp(page);

    await loseContext(page);
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('button', { name: 'Reload' })).toBeVisible();
    const download = page.waitForEvent('download');
    await dialog(page).getByRole('button', { name: 'Save what is left' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.wcp$/);
    const path = await file.path();
    const { statSync } = await import('node:fs');
    expect(statSync(path!).size, 'a project with paint in it, not an empty sheet').toBeGreaterThan(5000);
    await expect(dialog(page), 'still waiting for the context').toBeVisible();
  });

  test('given the context is lost, then painting is ignored until it returns', async ({ page }) => {
    await open(page);
    await loseContext(page);
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('d');
    const stroked = await page.evaluate(() => (window as unknown as Win).engine.canUndo as boolean);
    expect(stroked).toBe(false);
    const threw = await page.evaluate(() => {
      const { engine } = window as unknown as Win;
      try { engine.undo(); engine.redo(); engine.fix(); return null; } catch (e) { return String(e); }
    });
    expect(threw).toBeNull();
  });

  test('reports what the copy costs on a default sheet', async ({ page }) => {
    await open(page);
    await paint(page);
    await paint(page, 420);
    await settle(page);
    const cost = await page.evaluate(() => {
      const { engine } = window as unknown as Win;
      const t0 = performance.now();
      const s = engine.snapshot();
      const ms = performance.now() - t0;
      const bytes = Object.values(s.whole.layers as Record<string, Uint16Array>).reduce((n, a) => n + a.byteLength, 0);
      return { ms: Math.round(ms), mb: Math.round(bytes / 1048576), sheet: engine.docSize };
    });
    console.log('CPU copy of the painting:', JSON.stringify(cost));
    expect(cost.mb).toBeGreaterThan(0);
  });
});
