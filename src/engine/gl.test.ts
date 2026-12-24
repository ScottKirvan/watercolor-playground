import { describe, expect, it } from 'vitest';
import { GraphicsError } from './errors';
import { GL } from './gl';

interface Fake { lost?: boolean; compiled?: boolean; log?: string; error?: number; incomplete?: boolean }

function fakeGl(o: Fake = {}) {
  let pending = o.error ?? 0;
  let deleted = 0;
  const gl = {
    NO_ERROR: 0, OUT_OF_MEMORY: 0x505, COMPILE_STATUS: 1, LINK_STATUS: 2, VERTEX_SHADER: 3, FRAGMENT_SHADER: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, FRAMEBUFFER: 8, FRAMEBUFFER_COMPLETE: 9, TEXTURE_2D: 10,
    COLOR_ATTACHMENT0: 11, CLAMP_TO_EDGE: 12, TEXTURE_MIN_FILTER: 13, TEXTURE_MAG_FILTER: 14, TEXTURE_WRAP_S: 15, TEXTURE_WRAP_T: 16,
    COLOR_BUFFER_BIT: 17, SCISSOR_TEST: 18,
    isContextLost: () => o.lost ?? false,
    getError: () => { const e = pending; pending = 0; return e; },
    createShader: () => ({}), shaderSource: () => {}, compileShader: () => {},
    getShaderParameter: () => o.compiled ?? true,
    getShaderInfoLog: () => o.log ?? '',
    createVertexArray: () => ({}), bindVertexArray: () => {}, createBuffer: () => ({}), bindBuffer: () => {},
    bufferData: () => {}, enableVertexAttribArray: () => {}, vertexAttribPointer: () => {},
    createFramebuffer: () => ({}), createTexture: () => ({}), bindFramebuffer: () => {}, bindTexture: () => {},
    texParameteri: () => {}, texStorage2D: () => {}, framebufferTexture2D: () => {}, drawBuffers: () => {},
    checkFramebufferStatus: () => (o.incomplete ? 0x8cd6 : 9),
    deleteFramebuffer: () => { deleted++; }, deleteTexture: () => { deleted++; },
    clearColor: () => {}, clear: () => {}, disable: () => {}, enable: () => {}, scissor: () => {},
  };
  return { gl: gl as unknown as WebGL2RenderingContext, deleted: () => deleted };
}

const format = { internal: 1, format: 2, type: 3 };

describe('GL error reporting', () => {
  it('given a shader that does not compile, then the error is a shader failure carrying the log and the source', () => {
    const { gl } = fakeGl({ compiled: false, log: 'ERROR: 0:1: bad' });
    let thrown: unknown;
    try { new GL(gl); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(GraphicsError);
    const e = thrown as GraphicsError;
    expect(e.kind).toBe('shader');
    expect(e.detail).toBe('ERROR: 0:1: bad');
    expect(e.source).toContain('#version 300 es');
    expect(e.message).not.toContain('#version');
  });

  it('given a shader that fails because the context is lost, then the error is a lost context, not a shader failure', () => {
    const { gl } = fakeGl({ compiled: false, lost: true });
    expect(() => new GL(gl)).toThrowError(expect.objectContaining({ kind: 'context-lost' }));
  });

  it('given a target whose framebuffer is incomplete after an out-of-memory error, then the error is out-of-memory and nothing leaks', () => {
    const f = fakeGl({ incomplete: true, error: 0x505 });
    const g = new GL(f.gl);
    expect(() => g.target(8, 8, [format], 0)).toThrowError(expect.objectContaining({ kind: 'out-of-memory' }));
    expect(f.deleted()).toBeGreaterThan(0);
  });

  it('given a target whose framebuffer is incomplete for no known reason, then it is reported as such', () => {
    const { gl } = fakeGl({ incomplete: true });
    const g = new GL(gl);
    expect(() => g.target(8, 8, [format], 0)).toThrowError(/framebuffer incomplete/);
  });
});
