import { createServer, type ViteDevServer } from 'vite';
import { expect, test, type Page } from '@playwright/test';

// The shared config's --use-gl=swiftshader gives a dead WebGL context on some machines, so this spec brings its own flags.
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

const PORT = 4292;
let server: ViteDevServer;

test.beforeAll(async () => {
  server = await createServer({ server: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
});

test.afterAll(async () => { await server.close(); });

// the dev build exposes the engine as window.engine; its private fields are reached at run time only to measure
type Win = { engine: any; app: any };

async function open(page: Page) {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => 'engine' in window);
  expect(await page.evaluate(() => (window as unknown as Win).engine.gl.isContextLost()), 'a live GL context').toBe(false);
}

async function paint(page: Page, y = 300) {
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.move(box.x + 300, box.y + y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 300 + i * 30, box.y + y + Math.sin(i) * 20);
  await page.mouse.up();
}

async function settle(page: Page) {
  await page.locator('button[title^="Dry and fix"]').click();
  await page.waitForFunction(() => {
    const e = (window as unknown as Win).engine;
    return e.active === null && e.fixTimer <= 0 && !e.raf;
  }, null, { timeout: 30_000 });
}

const picture = (page: Page) => page.evaluate(() => (window as unknown as Win).engine.canvas.toDataURL());
const precision = (page: Page) => page.evaluate(() => (window as unknown as Win).engine.precision as string);
const undoEnabled = (page: Page) => page.locator('button[title^="Undo ("]').isEnabled();

async function openSwitch(page: Page, to: 'On' | 'Off') {
  const seg = page.locator('.seg[aria-label="High precision"]');
  if (!(await seg.isVisible())) await page.locator('button[title="Brush & water settings"]').click();
  await seg.getByRole('radio', { name: to }).click();
}

async function withoutLinearFloat(page: Page) {
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype as any;
    const real = proto.getExtension;
    proto.getExtension = function (this: WebGL2RenderingContext, name: string) {
      return name === 'OES_texture_float_linear' ? null : real.call(this, name);
    };
  });
}

const dialog = (page: Page) => page.locator('.modal-backdrop:not([hidden]) [role="dialog"][aria-modal="true"]');

test.describe('the high precision setting', () => {
  test.setTimeout(3 * 60_000);

  test('given a fresh start, then it is off and the simulation is stored as half floats', async ({ page }) => {
    await open(page);
    expect(await precision(page)).toBe('half');
    await page.locator('button[title="Brush & water settings"]').click();
    await expect(page.locator('[aria-label="High precision"] [aria-checked="true"]')).toHaveText('Off');
    await expect(dialog(page)).toBeHidden();
  });

  test('given the switch is turned on, then a dialog explains it and Cancel changes nothing', async ({ page }) => {
    await open(page);
    expect((await page.evaluate(() => (window as unknown as Win).engine.float32Storage)).ok, 'this GPU can do 32-bit').toBe(true);
    await paint(page);
    await settle(page);
    const before = await picture(page);
    expect(await undoEnabled(page)).toBe(true);

    await openSwitch(page, 'On');
    await expect(dialog(page)).toBeVisible();
    const text = (await dialog(page).textContent())!;
    expect(text).toMatch(/experimental/i);
    expect(text).toMatch(/undo history will be lost/i);
    expect(text).toMatch(/\d+ MB more/);
    expect(await precision(page), 'nothing changes before Accept').toBe('half');

    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(await precision(page)).toBe('half');
    await expect(page.locator('[aria-label="High precision"] [aria-checked="true"]')).toHaveText('Off');
    expect(await undoEnabled(page), 'undo history kept').toBe(true);
    expect(await picture(page)).toBe(before);
    expect(await page.evaluate(() => localStorage.getItem('watercolor.highPrecision'))).toBeNull();
  });

  test('given Accept, then the painting is kept, undo is cleared, 32-bit values are really stored and it survives a reload', async ({ page }) => {
    await open(page);
    await paint(page);
    await settle(page);
    const before = await picture(page);
    const painted = await page.evaluate(() => {
      const s = (window as unknown as Win).engine.snapshot();
      return Array.from(s.whole.layers.inkA as Uint16Array).filter(v => v !== 0).length;
    });
    expect(painted, 'paint actually appears').toBeGreaterThan(1000);

    await openSwitch(page, 'On');
    await dialog(page).getByRole('button', { name: 'Accept' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator('[aria-label="High precision"] [aria-checked="true"]')).toHaveText('On');
    expect(await precision(page)).toBe('float32');
    expect(await undoEnabled(page), 'undo history cleared').toBe(false);
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    expect(await picture(page), 'same pixels on the canvas').toBe(before);

    const stored = await page.evaluate(() => {
      const { engine } = window as unknown as Win;
      const { gl } = engine;
      gl.bindFramebuffer(gl.FRAMEBUFFER, engine.ink.read.views[0]);
      gl.clearColor(1 / 3, 1 / 3, 1 / 3, 1 / 3);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const px = new Float32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { value: px[0], internal: engine.storage };
    });
    console.log('32-bit readback of 1/3:', stored.value, 'float32 is', Math.fround(1 / 3), 'half would be 0.333251953125');
    expect(stored.value).toBe(Math.fround(1 / 3));
    expect(stored.value).not.toBe(0.333251953125);

    expect(await page.evaluate(() => localStorage.getItem('watercolor.highPrecision'))).toBe('{"on":true}');
    await page.reload();
    await page.waitForFunction(() => 'engine' in window);
    expect(await precision(page), 'applied at start').toBe('float32');
    await page.locator('button[title="Brush & water settings"]').click();
    await expect(page.locator('[aria-label="High precision"] [aria-checked="true"]')).toHaveText('On');
  });

  test('given 32-bit mode, then strokes paint, dry and undo, and switching off keeps the painting', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('watercolor.highPrecision', '{"on":true}'));
    await open(page);
    expect(await precision(page)).toBe('float32');
    const blank = await picture(page);
    await paint(page);
    expect(await undoEnabled(page), 'new strokes are undoable').toBe(true);
    await settle(page);
    const painted = await picture(page);
    expect(painted).not.toBe(blank);

    await page.locator('button[title^="Undo ("]').click();
    await page.locator('button[title^="Undo ("]').click();
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    expect(await picture(page), 'undo restores the blank sheet').toBe(blank);
    await page.locator('button[title^="Redo ("]').click();
    await page.locator('button[title^="Redo ("]').click();
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    expect(await picture(page), 'redo brings the stroke back').toBe(painted);

    await openSwitch(page, 'Off');
    await expect(dialog(page)).toContainText(/undo history will be lost/i);
    await dialog(page).getByRole('button', { name: 'Accept' }).click();
    await expect(dialog(page)).toBeHidden();
    expect(await precision(page)).toBe('half');
    expect(await undoEnabled(page)).toBe(false);
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    const drift = await page.evaluate(async (before) => {
      const { engine } = window as unknown as Win;
      const load = (src: string) => new Promise<ImageData>(res => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = img.width; c.height = img.height;
          const x = c.getContext('2d')!;
          x.drawImage(img, 0, 0);
          res(x.getImageData(0, 0, c.width, c.height));
        };
        img.src = src;
      });
      const a = await load(before), b = await load(engine.canvas.toDataURL());
      let max = 0;
      for (let i = 0; i < a.data.length; i++) max = Math.max(max, Math.abs(a.data[i] - b.data[i]));
      return max;
    }, painted);
    console.log('largest per-channel difference (of 255) after 32-bit -> half:', drift);
    expect(drift, 'the painting is kept going back, to within half-float rounding').toBeLessThanOrEqual(3);
    expect(await page.evaluate(() => localStorage.getItem('watercolor.highPrecision'))).toBe('{"on":false}');
  });

  test('given either direction, then every layer is kept exactly and a project from one mode loads in the other', async ({ page }) => {
    await open(page);
    await paint(page);
    await paint(page, 420);
    await settle(page);
    const result = await page.evaluate(async () => {
      const { engine } = window as unknown as Win;
      const same = (a: Record<string, Uint16Array>, b: Record<string, Uint16Array>) =>
        Object.keys(a).every(k => a[k].length === b[k].length && a[k].every((v, i) => v === b[k][i]));
      const half = engine.snapshot();
      const up = engine.setPrecision('float32');
      const wide = engine.snapshot();
      const png32 = new Uint8Array(await (await engine.exportImage({ format: 'png', background: 'paper' })).arrayBuffer());
      const down = engine.setPrecision('half');
      const narrow = engine.snapshot();
      const png16 = new Uint8Array(await (await engine.exportImage({ format: 'png', background: 'paper' })).arrayBuffer());
      engine.setPrecision('float32');
      engine.restore(half);
      const loadedWide = engine.snapshot();
      const mode = engine.precision;
      engine.setPrecision('half');
      engine.restore(wide);
      const loadedNarrow = engine.snapshot();
      return {
        up, down, mode,
        upExact: same(half.whole.layers, wide.whole.layers),
        downExact: same(half.whole.layers, narrow.whole.layers),
        loadedWide: same(half.whole.layers, loadedWide.whole.layers),
        loadedNarrow: same(half.whole.layers, loadedNarrow.whole.layers),
        exportsEqual: png32.length === png16.length && png32.every((v, i) => v === png16[i]),
        exportBytes: png32.length,
      };
    });
    console.log(JSON.stringify(result));
    expect(result.up).toEqual({ ok: true });
    expect(result.down).toEqual({ ok: true });
    expect(result.mode).toBe('float32');
    expect(result.upExact, 'half -> 32-bit').toBe(true);
    expect(result.downExact, '32-bit -> half').toBe(true);
    expect(result.loadedWide, 'project saved in half, loaded in 32-bit').toBe(true);
    expect(result.loadedNarrow, 'project saved in 32-bit, loaded in half').toBe(true);
    expect(result.exportBytes).toBeGreaterThan(1000);
    expect(result.exportsEqual, 'exported image identical in both modes').toBe(true);
  });

  test('given the GPU refuses part way, then the half-float painting is intact and the user is told', async ({ page }) => {
    await open(page);
    await paint(page);
    await settle(page);
    const before = await picture(page);
    await page.evaluate(() => {
      const { engine } = window as unknown as Win;
      const real = engine.allocateHistory.bind(engine);
      engine.allocateHistory = () => { if (engine.storage === 'float32') throw new Error('The GPU ran out of memory.'); real(); };
    });
    await openSwitch(page, 'On');
    await dialog(page).getByRole('button', { name: 'Accept' }).click();
    await expect(page.locator('.toast')).toContainText('Your painting is unchanged');
    expect(await precision(page)).toBe('half');
    await expect(page.locator('[aria-label="High precision"] [aria-checked="true"]')).toHaveText('Off');
    await page.waitForFunction(() => !(window as unknown as Win).engine.raf);
    expect(await picture(page), 'painting intact').toBe(before);
    expect(await page.evaluate(() => localStorage.getItem('watercolor.highPrecision'))).toBeNull();
  });

  test('given a GPU that cannot do 32-bit, then the switch is disabled with the reason', async ({ page }) => {
    await withoutLinearFloat(page);
    await open(page);
    await page.locator('button[title="Brush & water settings"]').click();
    await expect(page.locator('.seg[aria-label="High precision"]').getByRole('radio', { name: 'On' })).toBeDisabled();
    await expect(page.locator('.settings .note')).toContainText('cannot smooth 32-bit');
  });

  test('given a saved On the GPU cannot honour, then the app starts in half floats and the switch shows Off', async ({ page }) => {
    await withoutLinearFloat(page);
    await page.addInitScript(() => localStorage.setItem('watercolor.highPrecision', '{"on":true}'));
    await open(page);
    expect(await precision(page)).toBe('half');
    await page.locator('button[title="Brush & water settings"]').click();
    await expect(page.locator('[aria-label="High precision"] [aria-checked="true"]')).toHaveText('Off');
    expect(await page.evaluate(() => localStorage.getItem('watercolor.highPrecision'))).toBe('{"on":false}');
  });
});
