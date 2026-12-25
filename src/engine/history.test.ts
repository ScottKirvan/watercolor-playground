import { describe, expect, it } from 'vitest';
import { GL } from './gl';
import { History } from './history';
import { fakeGl } from './testing/fakeGl';

const format = { internal: 1, format: 2, type: 3 };
const groups = [{ formats: [format], documents: 2 }];

function setup() {
  const f = fakeGl();
  const g = new GL(f.gl);
  const h = new History(g, 256, 256, groups);
  h.begin({ kind: 'stroke', label: 'first' }, {});
  h.begin({ kind: 'stroke', label: 'second' }, {});
  return { f, h };
}

describe('History when the GPU refuses a new sheet size', () => {
  it('given resize fails, then the steps and the pools are exactly as they were', () => {
    const { f, h } = setup();
    const live = f.live();
    f.state.incomplete = true;
    expect(() => h.resize(512, 512)).toThrow();
    f.state.incomplete = false;
    expect(h.entries().list.map(s => s.label)).toEqual(['first', 'second']);
    expect(f.live(), 'nothing leaked and the old pools were not freed').toBe(live);
    h.begin({ kind: 'stroke', label: 'third' }, {});
    expect(h.entries().list).toHaveLength(3);
  });

  it('given a boundary step cannot be allocated, then no boundary is recorded and the earlier steps stay', () => {
    const { f, h } = setup();
    f.state.incomplete = true;
    expect(() => h.beginBoundary({ kind: 'resize', label: 'Resize' }, {}, 512, 512)).toThrow();
    f.state.incomplete = false;
    expect(h.entries().list.map(s => s.label)).toEqual(['first', 'second']);
    expect(h.canUndo).toBe(true);
  });

  it('given resize succeeds, then the old pools are freed and the boundary replaces the earlier steps', () => {
    const { f, h } = setup();
    const live = f.live();
    h.beginBoundary({ kind: 'resize', label: 'Resize' }, {}, 512, 512);
    expect(h.entries().list.map(s => s.label)).toEqual(['Resize']);
    expect(f.deleted(), 'the old pools are freed').toBeGreaterThan(0);
    expect(f.live(), 'and replaced, not added to').toBe(live);
  });
});
