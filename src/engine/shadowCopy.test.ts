import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShadowCopy } from './shadowCopy';

function setup(opts: { busy?: () => boolean } = {}) {
  let n = 0;
  const take = vi.fn(() => ++n);
  const shadow = new ShadowCopy(take, opts.busy ?? (() => false), 1000);
  return { shadow, take };
}

describe('the CPU copy of the painting', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('given nothing has changed, then no copy is taken and none exists', () => {
    const { shadow, take } = setup();
    vi.advanceTimersByTime(10_000);
    expect(take).not.toHaveBeenCalled();
    expect(shadow.value).toBeNull();
    expect(shadow.stale).toBe(false);
  });

  it('given a change, when it goes quiet for the idle time, then one copy is taken and it is current', () => {
    const { shadow, take } = setup();
    shadow.markChanged();
    expect(shadow.stale).toBe(true);
    vi.advanceTimersByTime(999);
    expect(take).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(take).toHaveBeenCalledTimes(1);
    expect(shadow.value).toBe(1);
    expect(shadow.stale).toBe(false);
  });

  it('given changes keep arriving, then the copy waits until they stop', () => {
    const { shadow, take } = setup();
    for (let i = 0; i < 10; i++) { shadow.markChanged(); vi.advanceTimersByTime(500); }
    expect(take).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(take).toHaveBeenCalledTimes(1);
  });

  it('given the painting is busy when the timer fires, then the copy is put off until it is not', () => {
    let busy = true;
    const { shadow, take } = setup({ busy: () => busy });
    shadow.markChanged();
    vi.advanceTimersByTime(3500);
    expect(take).not.toHaveBeenCalled();
    busy = false;
    vi.advanceTimersByTime(1000);
    expect(take).toHaveBeenCalledTimes(1);
    expect(shadow.stale).toBe(false);
  });

  it('given a flush (the page is being hidden), then the copy is taken at once even if busy', () => {
    const { shadow, take } = setup({ busy: () => true });
    shadow.markChanged();
    shadow.flush();
    expect(take).toHaveBeenCalledTimes(1);
    expect(shadow.stale).toBe(false);
    shadow.flush();
    expect(take, 'nothing changed since').toHaveBeenCalledTimes(1);
  });

  it('given the readback fails, then the earlier copy is kept and is marked stale', () => {
    let fail = false;
    const shadow = new ShadowCopy(() => { if (fail) throw new Error('no readback'); return 'old'; }, () => false, 1000);
    shadow.markChanged();
    vi.advanceTimersByTime(1000);
    expect(shadow.value).toBe('old');
    fail = true;
    shadow.markChanged();
    vi.advanceTimersByTime(1000);
    expect(shadow.value).toBe('old');
    expect(shadow.stale).toBe(true);
  });

  it('given a copy is adopted, then it is current, no refresh is pending, and a pause stops a pending one', () => {
    const { shadow, take } = setup();
    shadow.markChanged();
    shadow.adopt(42);
    expect(shadow.value).toBe(42);
    expect(shadow.stale).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(take).not.toHaveBeenCalled();
    shadow.markChanged();
    shadow.pause();
    vi.advanceTimersByTime(5000);
    expect(take).not.toHaveBeenCalled();
    expect(shadow.stale, 'still marked changed, so a copy that is old is known to be old').toBe(true);
  });

  it('given a reset, then the copy and the pending refresh are gone', () => {
    const { shadow, take } = setup();
    shadow.markChanged();
    shadow.reset();
    vi.advanceTimersByTime(5000);
    expect(take).not.toHaveBeenCalled();
    expect(shadow.value).toBeNull();
    expect(shadow.stale).toBe(false);
  });
});
