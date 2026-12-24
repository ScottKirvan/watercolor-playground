import { test, expect, type Page } from '@playwright/test';
import type { ViteDevServer } from 'vite';
import { docSize, installGpuBudget, LIVE_GL_FLAGS, open as openApp, paint, picture, settle, startDevServer, type Win } from './support/graphics';

test.use({ launchOptions: { args: LIVE_GL_FLAGS } });

const PORT = 4294;
let server: ViteDevServer;

test.beforeAll(async () => { server = await startDevServer(PORT); });
test.afterAll(async () => { await server.close(); });

const open = async (page: Page) => {
  await page.addInitScript(installGpuBudget);
  await openApp(page, PORT);
};

/**
 * From now on a new allocation fails unless it fits in what is in use now plus room for the paper's scratch
 * targets: old and new sheets side by side never fit, a new sheet of the same size fits once the old is freed.
 */
const fillMemory = (page: Page) => page.evaluate(() => {
  const { __gpu, engine } = window as unknown as Win;
  __gpu.budget = __gpu.used + 3 * engine.dw * engine.dh;
});
const freeMemory = (page: Page) => page.evaluate(() => { (window as unknown as Win).__gpu.budget = Infinity; });
const canUndo = (page: Page) => page.evaluate(() => (window as unknown as Win).engine.canUndo as boolean);

async function paintedSheet(page: Page) {
  await open(page);
  await paint(page);
  await settle(page);
  return { before: await picture(page), size: await docSize(page) };
}

test.describe('a failed GPU allocation', () => {
  test.setTimeout(3 * 60_000);

  test('given a resize the GPU cannot hold, then the sheet, the painting and undo are untouched and the user is told', async ({ page }) => {
    const { before, size } = await paintedSheet(page);
    expect(await canUndo(page)).toBe(true);
    await fillMemory(page);

    const threw = await page.evaluate(([w, h]) => {
      try { (window as unknown as Win).app.setPaperSize({ preset: 'custom', w: w + 300, h: h + 300 }); return null; } catch (e) { return String(e); }
    }, size);
    expect(threw, 'the failure is reported to the user, not thrown at the page').toBeNull();

    await expect(page.locator('.toast')).toContainText(/ran out of memory/i);
    await expect(page.locator('.toast')).toContainText(/unchanged/i);
    expect(await docSize(page), 'same sheet size').toEqual(size);
    expect(await page.evaluate(() => (window as unknown as Win).app.docSize.value)).toEqual(size);
    expect(await picture(page), 'same pixels').toBe(before);
    expect(await canUndo(page), 'undo history kept').toBe(true);

    await paint(page, 420);
    await settle(page);
    expect(await picture(page), 'the engine still paints').not.toBe(before);
    await page.locator('button[title^="Undo ("]').click();
    await page.locator('button[title^="Undo ("]').click();
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    expect(await picture(page), 'and undo still works').toBe(before);

    await freeMemory(page);
    await page.evaluate(([w, h]) => (window as unknown as Win).app.setPaperSize({ preset: 'custom', w: w + 300, h: h + 300 }), size);
    expect(await docSize(page), 'a later resize that fits succeeds').not.toEqual(size);
  });

  test('given a snapshot of another size the GPU cannot hold, then opening it fails and the current painting is kept', async ({ page }) => {
    const { before, size } = await paintedSheet(page);
    await fillMemory(page);

    const result = await page.evaluate(([w, h]) => {
      const { engine } = window as unknown as Win;
      const s = engine.snapshot();
      s.whole = { w: w + 300, h: h + 300, rect: null, layers: { inkA: new Uint16Array(0), inkB: new Uint16Array(0), fixedA: new Uint16Array(0), fixedB: new Uint16Array(0), wet: new Uint16Array(0) } };
      try { engine.restore(s); return null; } catch (e) { return (e as Error).message; }
    }, size);
    expect(result, 'it reports why').toMatch(/ran out of memory/i);

    expect(await docSize(page)).toEqual(size);
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    expect(await picture(page), 'same pixels').toBe(before);
    await freeMemory(page);
    await paint(page, 420);
    await settle(page);
    expect(await picture(page), 'the engine still paints').not.toBe(before);
  });

  test('given a snapshot of the same size that fits once the old sheet is freed, then it is still opened', async ({ page }) => {
    const { before } = await paintedSheet(page);
    await fillMemory(page);
    const ok = await page.evaluate(() => {
      const { engine } = window as unknown as Win;
      try { engine.restore(engine.snapshot()); return true; } catch { return false; }
    });
    expect(ok).toBe(true);
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    expect(await picture(page)).toBe(before);
  });

  test('given a project that cannot be allocated, then the open fails with a message and the painting stays', async ({ page }) => {
    const { before, size } = await paintedSheet(page);
    await fillMemory(page);
    await page.evaluate(([w, h]) => {
      const { app } = window as unknown as Win;
      const data = {
        header: { doc: { w: w + 300, h: h + 300, sizePreset: 'custom' }, paint: { rect: null, wetAgo: Infinity, wetPeak: 0, active: null, painted: null }, paper: { id: 'cold-press', seed: 0.5, origin: [0, 0], scale: 1, strength: 1 }, reference: null, tool: { params: {}, hex: '#2338a8', brushId: 'x' }, brushes: [] },
        layers: { inkA: new Uint16Array(0), inkB: new Uint16Array(0), fixedA: new Uint16Array(0), fixedB: new Uint16Array(0), wet: new Uint16Array(0) },
        reference: null,
      };
      (window as unknown as { __open: Promise<unknown> }).__open = app.openProject(data).then(() => 'opened', (e: Error) => e.message);
    }, size);
    expect(await page.evaluate(() => (window as unknown as { __open: Promise<string> }).__open)).toMatch(/ran out of memory/i);
    expect(await docSize(page)).toEqual(size);
    expect(await picture(page)).toBe(before);
  });
});
