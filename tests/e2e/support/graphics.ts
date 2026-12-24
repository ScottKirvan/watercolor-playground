import { createServer, type ViteDevServer } from 'vite';
import { expect, type Page } from '@playwright/test';

/** The shared config's --use-gl=swiftshader gives a dead WebGL context on some machines, so specs that need a live one bring these. */
export const LIVE_GL_FLAGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

/** The dev build exposes the engine and the store as window.engine / window.app; private fields are reached at run time only to measure. */
export type Win = { engine: any; app: any; __gpu: { used: number; budget: number } };

export async function startDevServer(port: number): Promise<ViteDevServer> {
  const server = await createServer({ server: { port, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
  return server;
}

/** Opens the app and confirms the GL context is live, so a pass cannot come from a dead one. */
export async function open(page: Page, port: number) {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => 'engine' in window);
  expect(await page.evaluate(() => (window as unknown as Win).engine.gl.isContextLost()), 'a live GL context').toBe(false);
}

export async function paint(page: Page, y = 300) {
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 300 + i * 30, box.y + y + Math.sin(i) * 20);
  await page.mouse.up();
}

export async function settle(page: Page) {
  await page.locator('button[title^="Dry and fix"]').click();
  await page.waitForFunction(() => {
    const e = (window as unknown as Win).engine;
    return e.active === null && e.fixTimer <= 0 && !e.raf;
  }, null, { timeout: 30_000 });
}

export const picture = (page: Page) => page.evaluate(() => (window as unknown as Win).engine.canvas.toDataURL());
export const docSize = (page: Page) => page.evaluate(() => (window as unknown as Win).engine.docSize as [number, number]);

/**
 * Makes texture allocations fail like a GPU out of memory once `window.__gpu.used` texels would pass
 * `window.__gpu.budget` (no budget by default). Install it with page.addInitScript before the page loads.
 */
export function installGpuBudget() {
  const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const w = window as unknown as Win;
  w.__gpu = { used: 0, budget: Infinity };
  const sizes = new Map<unknown, number>();
  const real = { bind: proto.bindTexture, storage: proto.texStorage2D, del: proto.deleteTexture, err: proto.getError };
  let bound: unknown = null;
  let pending = 0;
  proto.bindTexture = function (this: WebGL2RenderingContext, target: unknown, tex: unknown) {
    bound = tex;
    return real.bind.call(this, target, tex);
  };
  proto.texStorage2D = function (this: WebGL2RenderingContext, ...a: unknown[]) {
    const texels = (a[3] as number) * (a[4] as number);
    if (w.__gpu.used + texels > w.__gpu.budget) { pending = 0x505; return undefined; }
    w.__gpu.used += texels;
    sizes.set(bound, texels);
    return real.storage.apply(this, a);
  };
  proto.deleteTexture = function (this: WebGL2RenderingContext, tex: unknown) {
    w.__gpu.used -= sizes.get(tex) ?? 0;
    sizes.delete(tex);
    return real.del.call(this, tex);
  };
  proto.getError = function (this: WebGL2RenderingContext) {
    if (pending) { const e = pending; pending = 0; return e; }
    return real.err.call(this);
  };
}
