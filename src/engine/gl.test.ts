import { describe, expect, it } from 'vitest';
import { GraphicsError } from './errors';
import { GL } from './gl';
import { fakeGl } from './testing/fakeGl';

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
    const f = fakeGl();
    const g = new GL(f.gl);
    const before = f.live();
    f.state.incomplete = true;
    f.state.error = 0x505;
    expect(() => g.target(8, 8, [format], 0)).toThrowError(expect.objectContaining({ kind: 'out-of-memory' }));
    expect(f.live()).toBe(before);
  });

  it('given a target whose framebuffer is incomplete for no known reason, then it is reported as such', () => {
    const f = fakeGl();
    const g = new GL(f.gl);
    f.state.incomplete = true;
    expect(() => g.target(8, 8, [format], 0)).toThrowError(/framebuffer incomplete/);
  });
});

describe('GL.guard', () => {
  it('given every target is built, then they are all kept', () => {
    const f = fakeGl();
    const g = new GL(f.gl);
    const before = f.live();
    const made = g.guard(() => [g.target(8, 8, [format], 0), g.target(8, 8, [format], 0)]);
    expect(made).toHaveLength(2);
    expect(f.live()).toBeGreaterThan(before);
  });

  it('given a later target fails, then the earlier ones it built are freed and the earlier ones from before are not', () => {
    const f = fakeGl();
    const g = new GL(f.gl);
    g.target(8, 8, [format], 0);
    const before = f.live();
    expect(() => g.guard(() => {
      g.target(8, 8, [format], 0);
      f.state.incomplete = true;
      g.target(8, 8, [format], 0);
    })).toThrow();
    expect(f.live()).toBe(before);
  });

  it('given the GPU reports out of memory without anything throwing, then the targets built are freed and the error says so', () => {
    const f = fakeGl();
    const g = new GL(f.gl);
    const before = f.live();
    expect(() => g.guard(() => {
      g.target(8, 8, [format], 0);
      f.state.error = 0x505;
    })).toThrowError(expect.objectContaining({ kind: 'out-of-memory' }));
    expect(f.live()).toBe(before);
  });

  it('given the context is lost during the build, then the error says so and the targets are freed', () => {
    const f = fakeGl();
    const g = new GL(f.gl);
    const before = f.live();
    expect(() => g.guard(() => {
      g.target(8, 8, [format], 0);
      f.state.lost = true;
    })).toThrowError(expect.objectContaining({ kind: 'context-lost' }));
    expect(f.live()).toBe(before);
  });
});
