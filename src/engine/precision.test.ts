import { describe, expect, it } from 'vitest';
import { precisionNotice } from '../app/precisionNotice';
import { GL } from './gl';
import { extraBytes, probeFloat32, storageBytes, storageFormats } from './precision';

interface FakeOptions {
  extensions?: string[];
  complete?: boolean;
  readBack?: (v: number) => number;
  error?: number;
  lost?: boolean;
}

function fakeGl(o: FakeOptions = {}) {
  const extensions = new Set(o.extensions ?? ['EXT_color_buffer_float', 'OES_texture_float_linear']);
  let clear = 0;
  let pending = o.error ?? 0;
  const gl = {
    NO_ERROR: 0, FRAMEBUFFER: 1, TEXTURE_2D: 2, COLOR_ATTACHMENT0: 3, FRAMEBUFFER_COMPLETE: 4, COLOR_BUFFER_BIT: 5,
    LINEAR: 6, TEXTURE_MIN_FILTER: 7, TEXTURE_MAG_FILTER: 8, RGBA: 9, FLOAT: 10,
    isContextLost: () => o.lost ?? false,
    getExtension: (n: string) => (extensions.has(n) ? {} : null),
    getError: () => { const e = pending; pending = 0; return e; },
    createFramebuffer: () => ({}), createTexture: () => ({}),
    deleteFramebuffer: () => {}, deleteTexture: () => {}, bindFramebuffer: () => {}, bindTexture: () => {},
    texStorage2D: () => {}, texParameteri: () => {}, framebufferTexture2D: () => {},
    checkFramebufferStatus: () => (o.complete === false ? 99 : 4),
    clearColor: (v: number) => { clear = v; },
    clear: () => {},
    readPixels: (_x: number, _y: number, _w: number, _h: number, _f: number, _t: number, out: Float32Array) => {
      out[0] = (o.readBack ?? Math.fround)(clear);
    },
  };
  return gl as unknown as WebGL2RenderingContext;
}

describe('storage formats', () => {
  it('given half precision, then every layer is a 16-bit float texture', () => {
    const f = storageFormats('half');
    expect([f.rgba.internal, f.r.internal, f.rg.internal]).toEqual([0x881a, 0x822d, 0x822f]);
    expect([f.rgba.type, f.r.type, f.rg.type]).toEqual([0x140b, 0x140b, 0x140b]);
  });

  it('given 32-bit precision, then every layer is a 32-bit float texture', () => {
    const f = storageFormats('float32');
    expect([f.rgba.internal, f.r.internal, f.rg.internal]).toEqual([0x8814, 0x822e, 0x8230]);
    expect([f.rgba.type, f.r.type, f.rg.type]).toEqual([0x1406, 0x1406, 0x1406]);
  });
});

describe('memory estimate', () => {
  it('given any sheet, then 32-bit storage takes exactly twice the memory of half floats', () => {
    for (const [w, h] of [[256, 256], [1920, 1080], [2400, 1600]]) {
      expect(storageBytes(w, h, 'float32')).toBe(2 * storageBytes(w, h, 'half'));
      expect(extraBytes(w, h)).toBe(storageBytes(w, h, 'half'));
    }
  });

  it('given the Large sheet, then the extra memory is a few hundred megabytes', () => {
    const mb = extraBytes(2400, 1600) / (1024 * 1024);
    expect(mb).toBeGreaterThan(300);
    expect(mb).toBeLessThan(500);
  });
});

describe('probing 32-bit support', () => {
  it('given a GPU that does everything, then it is supported', () => {
    expect(probeFloat32(fakeGl())).toEqual({ ok: true });
  });

  it('given no float render targets, then it is unsupported and says why', () => {
    const r = probeFloat32(fakeGl({ extensions: ['OES_texture_float_linear'] }));
    expect(r.ok).toBe(false);
  });

  it('given no linear filtering of 32-bit floats, then it is unsupported and says why', () => {
    const r = probeFloat32(fakeGl({ extensions: ['EXT_color_buffer_float'] }));
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('smooth') });
  });

  it('given an incomplete framebuffer, then it is unsupported', () => {
    expect(probeFloat32(fakeGl({ complete: false })).ok).toBe(false);
  });

  it('given a GPU error during the test allocation, then it is unsupported', () => {
    const gl = fakeGl();
    let calls = 0;
    (gl as unknown as { getError(): number }).getError = () => (++calls === 1 ? 0 : 0x505);
    expect(probeFloat32(gl).ok).toBe(false);
  });

  it('given a GPU that rounds 32-bit storage to half floats, then it is unsupported', () => {
    const half = (v: number) => Math.round(v * 1024) / 1024;
    expect(probeFloat32(fakeGl({ readBack: half })).ok).toBe(false);
  });

  it('given a lost context, then it is unsupported', () => {
    expect(probeFloat32(fakeGl({ lost: true })).ok).toBe(false);
  });
});

describe('uploading half floats into a 32-bit texture', () => {
  it('given half-float data, then the texture receives the same values as floats, row band by row band', () => {
    const calls: { y: number; rows: number; data: Float32Array; type: number }[] = [];
    const gl = {
      TEXTURE0: 0, TEXTURE_2D: 1, UNPACK_FLIP_Y_WEBGL: 2, UNPACK_ALIGNMENT: 3, RGBA: 4, FLOAT: 5, HALF_FLOAT: 6,
      activeTexture: () => {}, bindTexture: () => {}, pixelStorei: () => {},
      texSubImage2D: (_t: number, _l: number, _x: number, y: number, _w: number, h: number, _f: number, type: number, d: Float32Array) =>
        calls.push({ y, rows: h, data: d.slice(), type }),
    } as unknown as WebGL2RenderingContext;
    const g = Object.create(GL.prototype) as GL;
    (g as unknown as { gl: WebGL2RenderingContext }).gl = gl;
    const halves = new Uint16Array([0x3c00, 0x4000, 0x3555, 0x0000]);   // 1, 2, ~1/3, 0
    g.uploadHalf({} as WebGLTexture, 0, 0, 1, 1, gl.RGBA, halves, true);
    expect(calls).toHaveLength(1);
    expect(calls[0].type).toBe(gl.FLOAT);
    expect(Array.from(calls[0].data)).toEqual([1, 2, 0.333251953125, 0]);
  });
});

describe('the confirmation text', () => {
  it('given switching on, then it says experimental, undo lost, memory and purpose', () => {
    const n = precisionNotice('float32', 2400, 1600);
    const text = n.lines.join(' ');
    expect(text).toMatch(/experimental/i);
    expect(text).toMatch(/undo history will be lost/i);
    expect(text).toMatch(/twice as much/);
    expect(text).toMatch(/\d+ MB more for this 2400 × 1600 sheet/);
    expect(text).toMatch(/losing colour|blocky/);
  });

  it('given switching off, then it says undo is lost and memory is freed', () => {
    const text = precisionNotice('half', 2400, 1600).lines.join(' ');
    expect(text).toMatch(/undo history will be lost/i);
    expect(text).toMatch(/frees roughly \d+ MB/);
  });
});
