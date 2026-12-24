// Minimal WebGL2 plumbing: full-screen-triangle programs and (multi-)render targets.

import { GraphicsError } from './errors';
import { f16ToF32, f32ToF16 } from './half';

export const QUAD_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

export interface Program {
  bind(): void;
  /** Uniform locations by name (missing/optimised-out uniforms are null). */
  u: Record<string, WebGLUniformLocation | null>;
}

export interface Rect { x0: number; y0: number; x1: number; y1: number }

export interface Format { internal: number; format: number; type: number }

/** A framebuffer with one or more colour attachments of identical size. */
export interface Target {
  w: number;
  h: number;
  fbo: WebGLFramebuffer;
  tex: WebGLTexture[];
  /** Single-attachment framebuffers per texture, used as blit sources/destinations. */
  views: WebGLFramebuffer[];
}

export interface DoubleTarget {
  w: number;
  h: number;
  readonly read: Target;
  readonly write: Target;
  swap(): void;
}

export class GL {
  readonly gl: WebGL2RenderingContext;
  private vs: WebGLShader;
  private resources = new Map<Target, () => void>();

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.vs = this.compile(gl.VERTEX_SHADER, QUAD_VS);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  private compile(type: number, src: string): WebGLShader {
    const { gl } = this;
    const s = gl.createShader(type);
    if (!s) throw this.failure('A shader could not be created.');
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      if (gl.isContextLost()) throw this.failure('A shader could not be compiled.');
      const stage = type === gl.VERTEX_SHADER ? 'vertex' : 'fragment';
      throw new GraphicsError('shader', `A ${stage} shader failed to compile.`, gl.getShaderInfoLog(s) ?? '', src);
    }
    return s;
  }

  /** The error for a call that failed: a lost context or an out-of-memory error says so, anything else is `otherwise`. */
  private failure(otherwise: string): GraphicsError {
    const { gl } = this;
    if (gl.isContextLost()) return new GraphicsError('context-lost', 'The graphics context was lost.');
    const err = gl.getError();
    if (err === gl.OUT_OF_MEMORY) return new GraphicsError('out-of-memory', 'The GPU ran out of memory.');
    return new GraphicsError('other', err === gl.NO_ERROR ? otherwise : `${otherwise} (GPU error 0x${err.toString(16)})`);
  }

  /** Throws if the GPU reported an error (out of memory, a lost context) since the last check, and clears it. */
  check() {
    const { gl } = this;
    if (gl.isContextLost()) throw new GraphicsError('context-lost', 'The graphics context was lost.');
    const err = gl.getError();
    if (err === gl.NO_ERROR) return;
    while (gl.getError() !== gl.NO_ERROR) { /* drain */ }
    throw err === gl.OUT_OF_MEMORY
      ? new GraphicsError('out-of-memory', 'The GPU ran out of memory.')
      : new GraphicsError('other', `The GPU reported an error (0x${err.toString(16)}).`);
  }

  /**
   * Run `build`, which creates targets. If it throws, or the GPU reports an error such as running out
   * of memory (which WebGL does not throw for), every target it made is freed and the error is thrown,
   * so a failed build leaves nothing behind and the caller can keep what it had.
   */
  guard<T>(build: () => T): T {
    const { gl } = this;
    const before = new Set(this.resources.keys());
    while (gl.getError() !== gl.NO_ERROR) { /* drain stale errors so only this build's are seen */ }
    try {
      const made = build();
      this.check();
      return made;
    } catch (e) {
      for (const t of [...this.resources.keys()]) if (!before.has(t)) this.disposeTarget(t);
      throw e;
    }
  }

  program(fs: string): Program {
    const { gl } = this;
    const p = gl.createProgram()!;
    gl.attachShader(p, this.vs);
    gl.attachShader(p, this.compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      if (gl.isContextLost()) throw this.failure('A shader program could not be linked.');
      throw new GraphicsError('shader', 'A shader program failed to link.', gl.getProgramInfoLog(p) ?? '', fs);
    }
    const u: Record<string, WebGLUniformLocation | null> = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i)!;
      u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
    }
    return { u, bind: () => gl.useProgram(p) };
  }

  target(w: number, h: number, formats: Format[], filter: number): Target {
    const { gl } = this;
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const tex: WebGLTexture[] = [];
    const views: WebGLFramebuffer[] = [];
    formats.forEach((f, i) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(gl.TEXTURE_2D, 1, f.internal, w, h);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
      tex.push(t);
    });
    gl.drawBuffers(formats.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fbo);
      tex.forEach(t => gl.deleteTexture(t));
      throw this.failure(`framebuffer incomplete: 0x${status.toString(16)}`);
    }
    for (const t of tex) {
      const v = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, v);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      views.push(v);
    }
    const target = { w, h, fbo, tex, views };
    this.clearTarget(target);
    this.resources.set(target, () => {
      gl.deleteFramebuffer(fbo);
      views.forEach(v => gl.deleteFramebuffer(v));
      tex.forEach(t => gl.deleteTexture(t));
    });
    return target;
  }

  double(w: number, h: number, formats: Format[], filter: number): DoubleTarget {
    let a = this.target(w, h, formats, filter);
    let b = this.target(w, h, formats, filter);
    return {
      w, h,
      get read() { return a; },
      get write() { return b; },
      swap() { const t = a; a = b; b = t; },
    };
  }

  clearTarget(t: Target, rect?: Rect) {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    if (rect) this.scissor(rect);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.SCISSOR_TEST);
  }

  scissor(r: Rect) {
    const { gl } = this;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(r.x0, r.y0, Math.max(0, r.x1 - r.x0), Math.max(0, r.y1 - r.y0));
  }

  /** Draw the full-screen triangle into `target` (or the canvas), optionally scissored. */
  draw(target: Target | null, rect?: Rect | null, canvasSize?: [number, number]) {
    const { gl } = this;
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvasSize![0], canvasSize![1]);
    }
    if (rect) this.scissor(rect);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (rect) gl.disable(gl.SCISSOR_TEST);
  }

  /** Upload a CPU image as a texture. The caller owns it (it is not freed by disposeTargets). */
  texture(w: number, h: number, f: Format, data: ArrayBufferView | null, filter: number): WebGLTexture {
    const { gl } = this;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, w, h, 0, f.format, f.type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  bindTex(unit: number, tex: WebGLTexture): number {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    return unit;
  }

  /** Copy a rectangle between single-texture framebuffers (same format). */
  blit(src: WebGLFramebuffer, sx: number, sy: number, dst: WebGLFramebuffer, dx: number, dy: number, w: number, h: number) {
    const { gl } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
    gl.blitFramebuffer(sx, sy, sx + w, sy + h, dx, dy, dx + w, dy + h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }


  /**
   * Read a single-attachment float framebuffer (a `Target.views[i]`) as half floats:
   * `channels` (1 or 4) per texel, rows bottom-up (row 0 is y = 0), within `rect`
   * (default: all of it). Reads HALF_FLOAT directly when the driver allows, else
   * FLOAT in bands converted on the CPU.
   */
  readHalf(fb: WebGLFramebuffer, w: number, h: number, channels: 1 | 4, rect?: Rect): Uint16Array {
    const { gl } = this;
    const x0 = rect?.x0 ?? 0, y0 = rect?.y0 ?? 0, rw = (rect?.x1 ?? w) - x0, rh = (rect?.y1 ?? h) - y0;
    const out = new Uint16Array(Math.max(0, rw * rh * channels));
    if (rw <= 0 || rh <= 0) return out;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    // RGBA / FLOAT is always allowed for a float colour buffer; RGBA / HALF_FLOAT only when the driver says so
    const type = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE) as number;
    const format = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT) as number;
    const direct = format === gl.RGBA && type === gl.HALF_FLOAT;
    gl.getError();   // clear anything stale so a failed read below is caught
    const rows = Math.max(1, Math.floor((4 * 1024 * 1024) / (rw * 4)));   // ~16 MiB of float32 per band
    const band32 = direct ? null : new Float32Array(rw * rows * 4);
    const band16 = direct && channels === 1 ? new Uint16Array(rw * rows * 4) : null;
    for (let y = 0; y < rh; y += rows) {
      const n = Math.min(rows, rh - y);
      if (direct && channels === 4) {
        gl.readPixels(x0, y0 + y, rw, n, gl.RGBA, gl.HALF_FLOAT, out.subarray(y * rw * 4, (y + n) * rw * 4));
        continue;
      }
      let src: Uint16Array;
      if (direct) {
        gl.readPixels(x0, y0 + y, rw, n, gl.RGBA, gl.HALF_FLOAT, band16!);
        src = band16!;
      } else {
        gl.readPixels(x0, y0 + y, rw, n, gl.RGBA, gl.FLOAT, band32!);
        if (channels === 4) { f32ToF16(band32!, out.subarray(y * rw * 4), n * rw * 4); continue; }
        src = new Uint16Array(n * rw * 4);
        f32ToF16(band32!, src, n * rw * 4);
      }
      const base = y * rw;
      for (let i = 0, m = n * rw; i < m; i++) out[base + i] = src[i * 4];
    }
    const err = gl.getError();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (err) throw new Error('This GPU cannot read its paint layers back.');
    return out;
  }

  /**
   * Upload half floats into a texStorage2D texture at (x, y); `format` is RGBA or RED to match it.
   * A 32-bit texture (`float32`) takes them widened to floats, a band of rows at a time.
   */
  uploadHalf(tex: WebGLTexture, x: number, y: number, w: number, h: number, format: number, data: Uint16Array, float32 = false) {
    const { gl } = this;
    if (w <= 0 || h <= 0) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (!float32) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, format, gl.HALF_FLOAT, data);
      return;
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    const channels = format === gl.RGBA ? 4 : 1;
    const rows = Math.max(1, Math.floor((4 * 1024 * 1024) / (w * channels)));
    const band = new Float32Array(w * rows * channels);
    for (let r = 0; r < h; r += rows) {
      const n = Math.min(rows, h - r);
      f16ToF32(data.subarray(r * w * channels, (r + n) * w * channels), band, n * w * channels);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y + r, w, n, format, gl.FLOAT, band.subarray(0, n * w * channels));
    }
  }

  /** Free one target now (a scratch target that should not live until disposeTargets). */
  disposeTarget(t: Target) {
    this.resources.get(t)?.();
    this.resources.delete(t);
  }

  /** Free every target created so far (used on document re-creation). */
  disposeTargets() {
    this.resources.forEach(f => f());
    this.resources.clear();
  }
}
