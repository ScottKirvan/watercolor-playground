// How the simulation stores its state: 16-bit half floats (the default) or 32-bit floats.

import type { Format } from './gl';

export type Precision = 'half' | 'float32';

const GL = {
  RGBA: 0x1908, RED: 0x1903, RG: 0x8227, FLOAT: 0x1406, HALF_FLOAT: 0x140b,
  RGBA16F: 0x881a, R16F: 0x822d, RG16F: 0x822f, RGBA32F: 0x8814, R32F: 0x822e, RG32F: 0x8230,
} as const;

export interface StorageFormats { rgba: Format; r: Format; rg: Format }

const STORAGE: Record<Precision, StorageFormats> = {
  half: {
    rgba: { internal: GL.RGBA16F, format: GL.RGBA, type: GL.HALF_FLOAT },
    r: { internal: GL.R16F, format: GL.RED, type: GL.HALF_FLOAT },
    rg: { internal: GL.RG16F, format: GL.RG, type: GL.HALF_FLOAT },
  },
  float32: {
    rgba: { internal: GL.RGBA32F, format: GL.RGBA, type: GL.FLOAT },
    r: { internal: GL.R32F, format: GL.RED, type: GL.FLOAT },
    rg: { internal: GL.RG32F, format: GL.RG, type: GL.FLOAT },
  },
};

export const storageFormats = (p: Precision): StorageFormats => STORAGE[p];

/** Bytes per texel of one channel: what a half float costs and what a float costs. */
const BYTES: Record<Precision, number> = { half: 2, float32: 4 };

const TILE = 128;
const SIM_BASE = 256;

/**
 * GPU memory the simulation state and its undo atlases take for a `w`×`h` sheet,
 * mirroring Engine.allocateTargets / allocateHistory (channels per texel, summed).
 */
export function storageBytes(w: number, h: number, p: Precision): number {
  const b = BYTES[p];
  const ar = w / h;
  const sim = ar > 1 ? { w: Math.round(SIM_BASE * ar), h: SIM_BASE } : { w: SIM_BASE, h: Math.round(SIM_BASE / ar) };
  const simChannels = 2 * 2 + 2 * 1 + 1 + 1;   // velocity (RG, double), pressure (R, double), divergence, curl
  const docChannels = 2 * 2 * 4 + 2 * 4 + 2 * 1;   // ink (2 RGBA, double), fixed (2 RGBA), wet (R, double)
  const tiles = Math.ceil(w / TILE) * Math.ceil(h / TILE);
  const poolTexels = (documents: number) => Math.ceil(tiles * documents) * TILE * TILE;
  const historyChannels = poolTexels(2) * (4 + 4 + 1) + poolTexels(1) * (4 + 4);
  return b * (sim.w * sim.h * simChannels + w * h * docChannels + historyChannels);
}

/** Extra memory the 32-bit mode needs over half floats, in bytes. */
export const extraBytes = (w: number, h: number) => storageBytes(w, h, 'float32') - storageBytes(w, h, 'half');

export type Support = { ok: true } | { ok: false; reason: string };

const PROBE_VALUE = 1 / 3;

/**
 * Find out whether this GPU really stores, renders to and filters 32-bit floats: the
 * extensions, then a small render target of each format cleared to a value only 32 bits
 * can hold and read back. Leaves the GL bindings it touched unbound.
 */
export function probeFloat32(gl: WebGL2RenderingContext): Support {
  if (gl.isContextLost()) return { ok: false, reason: 'The graphics context was lost.' };
  if (!gl.getExtension('EXT_color_buffer_float'))
    return { ok: false, reason: 'This GPU cannot draw into 32-bit floating-point textures.' };
  if (!gl.getExtension('OES_texture_float_linear'))
    return { ok: false, reason: 'This GPU cannot smooth 32-bit floating-point textures, which the paint needs.' };
  while (gl.getError() !== gl.NO_ERROR) { /* drain stale errors so the probe's own are seen */ }
  const f = STORAGE.float32;
  const fbo = gl.createFramebuffer()!;
  let reason: string | null = null;
  for (const fmt of [f.rgba, f.rg, f.r]) {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, fmt.internal, 4, 4);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
      gl.clearColor(PROBE_VALUE, PROBE_VALUE, PROBE_VALUE, PROBE_VALUE);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const px = new Float32Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px);
      if (gl.getError() !== gl.NO_ERROR) reason = 'This GPU failed a 32-bit test allocation.';
      else if (px[0] !== Math.fround(PROBE_VALUE)) reason = 'This GPU stores 32-bit textures at lower precision.';
    } else reason = '32-bit paint layers cannot be drawn into on this GPU.';
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.deleteTexture(tex);
    if (reason) break;
  }
  gl.deleteFramebuffer(fbo);
  return reason ? { ok: false, reason } : { ok: true };
}
