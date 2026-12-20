import { createServer, type ViteDevServer } from 'vite';
import { expect, test } from '@playwright/test';

// The shared config's --use-gl=swiftshader gives a dead WebGL context on some machines, so this spec brings its own flags.
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

const PORT = 4291;
const DRY_SECONDS = 8;
const FRAME_RATES = [30, 60, 120];

interface Measure { mass: number; detail: number; painted: number; nonFinite: number }

let server: ViteDevServer;

test.beforeAll(async () => {
  server = await createServer({ server: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
});

test.afterAll(async () => { await server.close(); });

async function dryAt(page: import('@playwright/test').Page, fps: number): Promise<{ start: Measure; end: Measure }> {
  await page.addInitScript(() => {
    let now = 1000, next = 1;
    const queue = new Map<number, FrameRequestCallback>();
    performance.now = () => now;
    window.requestAnimationFrame = cb => { queue.set(next, cb); return next++; };
    window.cancelAnimationFrame = id => { queue.delete(id); };
    (window as unknown as { __clock: unknown }).__clock = {
      advance(ms: number) {
        now += ms;
        const due = [...queue.entries()];
        queue.clear();
        for (const [, cb] of due) cb(now);
      },
    };
  });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${PORT}/tests/e2e/fixtures/frame-rate.html`);
  await page.waitForFunction(() => '__sim' in window);
  expect(await page.evaluate(() => (window as any).__sim.lost())).toBe(false);
  await page.evaluate(() => (window as any).__sim.paint());
  const start: Measure = await page.evaluate(() => (window as any).__sim.measure());
  await page.evaluate(([s, f]) => (window as any).__sim.dry(s, f), [DRY_SECONDS, fps]);
  const end: Measure = await page.evaluate(() => (window as any).__sim.measure());
  expect(errors).toEqual([]);
  return { start, end };
}

test.describe('the same painting dries the same at any frame rate', () => {
  test.setTimeout(10 * 60_000);

  test('detail and pigment after drying agree across 30, 60 and 120 fps', async ({ browser }) => {
    const results: Record<number, { start: Measure; end: Measure }> = {};
    for (const fps of FRAME_RATES) {
      const context = await browser.newContext({ viewport: { width: 800, height: 600 }, serviceWorkers: 'block' });
      results[fps] = await dryAt(await context.newPage(), fps);
      await context.close();
    }
    console.log(JSON.stringify(results));
    for (const fps of FRAME_RATES) {
      expect(results[fps].start.painted).toBeGreaterThan(1000);
      expect(results[fps].end.nonFinite).toBe(0);
    }
    const detail = FRAME_RATES.map(f => results[f].end.detail);
    const mass = FRAME_RATES.map(f => results[f].end.mass);
    const spread = (v: number[]) => (Math.max(...v) - Math.min(...v)) / Math.abs(v[1]);
    expect(spread(detail), `detail at ${FRAME_RATES.join('/')} fps: ${detail}`).toBeLessThan(0.03);
    expect(spread(mass), `mass at ${FRAME_RATES.join('/')} fps: ${mass}`).toBeLessThan(0.03);
  });
});
