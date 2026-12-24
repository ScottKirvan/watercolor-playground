import { describe, expect, it } from 'vitest';
import { GraphicsError, type GraphicsFailure } from '../engine/errors';
import { describeStartupError } from './startupError';

const env = { userAgent: 'TestBrowser/1.0' };

describe('the startup error message', () => {
  it.each<[GraphicsFailure, RegExp]>([
    ['no-webgl2', /does not support WebGL2/],
    ['context-unavailable', /would not give the app a graphics context/],
    ['context-lost', /context was lost/],
    ['no-float-targets', /floating-point textures/],
    ['out-of-memory', /ran out of memory/],
    ['shader', /shader/],
  ])('given a %s failure, then the message names that cause', (kind, expected) => {
    const m = describeStartupError(new GraphicsError(kind, 'x'), env);
    expect(m.message).toMatch(expected);
  });

  it.each<GraphicsFailure>(['context-unavailable', 'context-lost', 'no-float-targets', 'out-of-memory', 'shader'])(
    'given a %s failure, then it does not say that a browser with WebGL2 is required', kind => {
      const m = describeStartupError(new GraphicsError(kind, 'x'), env);
      expect(`${m.message} ${m.hint}`).not.toMatch(/browser with WebGL2 is required/i);
    });

  it('given a shader failure, then the log goes in the details and the source stays out of them', () => {
    const source = '#version 300 es\nvoid main(){}';
    const e = new GraphicsError('shader', 'A fragment shader failed to compile.', 'ERROR: 0:3: boom', source);
    const m = describeStartupError(e, env);
    expect(m.detail).toContain('ERROR: 0:3: boom');
    expect(m.detail).toContain('fragment shader');
    expect(m.detail).toContain('TestBrowser/1.0');
    expect(m.detail).not.toContain('#version');
    expect(m.message.split('\n')).toHaveLength(1);
  });

  it('given a plain Error, then its own message is shown and the stack is kept for the details', () => {
    const e = new Error('vertex arrays exploded');
    const m = describeStartupError(e, env);
    expect(m.message).toContain('vertex arrays exploded');
    expect(m.detail).toContain('vertex arrays exploded');
  });

  it('given something that is not an Error, then it is still described', () => {
    expect(describeStartupError('nope', env).message).toContain('nope');
  });
});
