import { describe, expect, it } from 'vitest';
import type { RecoveryOutcome } from '../engine/Engine';
import { recoveryNotice } from './recoveryNotice';

describe('what the person is told when the graphics come back', () => {
  it('given the painting was recovered from a current copy, then a toast says so and the dialog goes away', () => {
    const r = recoveryNotice('recovered', true);
    expect(r.notice.kind).toBe('ok');
    expect(r.toast).toMatch(/recovered/);
    expect(r.toast).toMatch(/undo history was cleared/);
    expect(r.unsaved).toBe(true);
  });

  it('given the painting was recovered from an older copy, then the toast says the last changes may be missing', () => {
    const r = recoveryNotice('recovered-older', true);
    expect(r.notice.kind).toBe('ok');
    expect(r.toast).toMatch(/last changes may be missing/);
    expect(r.unsaved).toBe(true);
  });

  it('given the painting is gone, then a dialog that needs an answer says so, with no toast to miss', () => {
    const r = recoveryNotice('blank', false);
    expect(r.notice).toEqual({ kind: 'unrecovered' });
    expect(r.toast).toBeNull();
  });

  it('given there was nothing to lose, then it only says the graphics are back', () => {
    const r = recoveryNotice('fresh', false);
    expect(r.notice.kind).toBe('ok');
    expect(r.toast).toBe('Graphics restored.');
    expect(r.unsaved).toBe(false);
  });

  it.each([true, false])('given the graphics could not be rebuilt (a copy to save: %s), then the dialog stays and offers what is possible', canSave => {
    expect(recoveryNotice('failed', canSave).notice).toEqual({ kind: 'failed', canSave });
  });

  it.each<RecoveryOutcome>(['recovered', 'recovered-older', 'blank', 'fresh', 'failed'])('given %s, then it never claims a recovery it did not make', outcome => {
    const r = recoveryNotice(outcome, false);
    const says = /recovered/.test(r.toast ?? '');
    expect(says).toBe(outcome === 'recovered' || outcome === 'recovered-older');
  });
});
