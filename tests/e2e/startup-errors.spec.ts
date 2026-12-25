import { createServer, type ViteDevServer } from 'vite';
import { expect, test, type Page } from '@playwright/test';

// The shared config's --use-gl=swiftshader gives a dead WebGL context on some machines, so this spec brings its own flags.
test.use({ launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } });

const PORT = 4293;
let server: ViteDevServer;

test.beforeAll(async () => {
  server = await createServer({ server: { port: PORT, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
});

test.afterAll(async () => { await server.close(); });

async function startWith(page: Page, breakIt: () => void) {
  await page.addInitScript(breakIt);
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.locator('.error').waitFor();
  return (await page.locator('.error').innerText()).toLowerCase();
}

const GENERIC = 'a browser with webgl2 is required';

const noContext = () => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
    return type === 'webgl2' ? null : (real as (...a: unknown[]) => unknown).call(this, type, ...rest);
  } as typeof real;
};

test.describe('the startup error screen', () => {
  test('given a healthy GPU, then the app starts and no error screen is shown', async ({ page }) => {
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => 'engine' in window);
    expect(await page.evaluate(() => (window as unknown as { engine: { gl: WebGL2RenderingContext } }).engine.gl.isContextLost()), 'a live GL context').toBe(false);
    await expect(page.locator('.error')).toHaveCount(0);
  });

  test('given WebGL2 does not exist, then it says so', async ({ page }) => {
    const text = await startWith(page, () => {
      delete (window as unknown as Record<string, unknown>).WebGL2RenderingContext;
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        return type === 'webgl2' ? null : (real as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof real;
    });
    expect(text).toContain('does not support webgl2');
  });

  test('given the browser refuses to create a context, then it says the context was blocked, not that WebGL2 is missing', async ({ page }) => {
    const text = await startWith(page, noContext);
    expect(text).toContain('would not give the app a graphics context');
    expect(text).not.toContain(GENERIC);
  });

  test('given the context is already lost at startup, then it says the context was lost', async ({ page }) => {
    const text = await startWith(page, () => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        const ctx = (real as (...a: unknown[]) => unknown).call(this, type, ...rest) as WebGL2RenderingContext | null;
        if (type === 'webgl2') ctx?.getExtension('WEBGL_lose_context')?.loseContext();
        return ctx;
      } as typeof real;
    });
    expect(text).toContain('context was lost');
    expect(text).not.toContain(GENERIC);
  });

  test('given the GPU cannot render to float textures, then it says so', async ({ page }) => {
    const text = await startWith(page, () => {
      const proto = WebGL2RenderingContext.prototype as unknown as { getExtension(n: string): unknown };
      const real = proto.getExtension;
      proto.getExtension = function (this: WebGL2RenderingContext, n: string) {
        return n === 'EXT_color_buffer_float' || n === 'EXT_color_buffer_half_float' ? null : real.call(this, n);
      };
    });
    expect(text).toContain('floating-point textures');
    expect(text).not.toContain(GENERIC);
  });

  test('given a texture allocation runs out of memory, then it says the GPU ran out of memory', async ({ page }) => {
    const text = await startWith(page, () => {
      const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
      let pending = 0;
      const realStorage = proto.texStorage2D, realError = proto.getError;
      proto.texStorage2D = function (this: WebGL2RenderingContext, ...a: unknown[]) {
        if ((a[3] as number) > 500) { pending = 0x505; return undefined; }
        return realStorage.apply(this, a);
      };
      proto.getError = function (this: WebGL2RenderingContext) {
        if (pending) { const e = pending; pending = 0; return e; }
        return realError.call(this);
      };
    });
    expect(text).toContain('ran out of memory');
    expect(text).not.toContain(GENERIC);
  });

  test('given a shader fails to compile, then the screen says so in a few lines, keeps the log for a bug report and does not dump the source', async ({ page }) => {
    const log = 'ERROR: 0:7: fake_driver_complaint undeclared identifier';
    await page.addInitScript(() => {
      const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
      const real = proto.getShaderParameter;
      proto.getShaderParameter = function (this: WebGL2RenderingContext, s: unknown, p: unknown) {
        return p === this.COMPILE_STATUS ? false : real.call(this, s, p);
      };
      proto.getShaderInfoLog = () => 'ERROR: 0:7: fake_driver_complaint undeclared identifier';
    });
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.locator('.error').waitFor();
    const text = (await page.locator('.error').innerText()).toLowerCase();
    expect(text).toContain('shader');
    expect(text).not.toContain(GENERIC);
    expect(text.split('\n').length, 'a short screen, not the shader source').toBeLessThan(25);
    expect(text).not.toContain('precision highp float');

    await page.locator('.error summary').click();
    expect(await page.locator('.error pre').innerText()).toContain(log);
  });

  test('given some other failure, then it shows that failure rather than blaming WebGL2', async ({ page }) => {
    const text = await startWith(page, () => {
      const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
      proto.createVertexArray = () => { throw new Error('vertex arrays exploded'); };
    });
    expect(text).toContain('vertex arrays exploded');
    expect(text).not.toContain(GENERIC);
  });
});
