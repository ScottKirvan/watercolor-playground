import { describe, expect, it } from 'vitest';
import * as shaders from './shaders';

const fragmentShaders = Object.entries(shaders).filter(([name, src]) => name.endsWith('FS') && typeof src === 'string') as [string, string][];

// A GLSL ES 3.00 fragment shader defaults to `mediump int` (as little as 16 bits) and `lowp sampler2D`.
// The paper hash needs 32-bit integers and ink values reach about 50, so every shader must raise both.
describe('fragment shader precision', () => {
  it('finds every fragment shader the engine builds', () => {
    expect(fragmentShaders.length).toBeGreaterThanOrEqual(20);
  });

  it.each(fragmentShaders)('%s declares highp int and highp sampler2D before any other code', (_name, src) => {
    const body = src.split('\n').filter((line) => !line.startsWith('#version') && !line.startsWith('precision')).join('\n');
    const firstUse = src.indexOf(body.trim().split('\n')[0]);
    for (const decl of ['precision highp int;', 'precision highp sampler2D;']) {
      const at = src.indexOf(decl);
      expect(at, decl).toBeGreaterThanOrEqual(0);
      expect(at, `${decl} must precede the first use`).toBeLessThan(firstUse);
    }
  });
});
