import { describe, expect, it } from 'vitest';
import { UnsavedTracker } from './unsaved';

describe('UnsavedTracker', () => {
  it('given a blank sheet, when the empty history is reported, then nothing is unsaved', () => {
    const t = new UnsavedTracker();
    t.noteHistory(0, 0);
    expect(t.dirty).toBe(false);
  });

  it('given a step is recorded, then the painting is unsaved', () => {
    const t = new UnsavedTracker();
    t.noteHistory(1, 1);
    expect(t.dirty).toBe(true);
  });

  it('given a save, when nothing changes afterwards, then it stays saved even though undo is still possible', () => {
    const t = new UnsavedTracker();
    t.noteHistory(1, 1);
    t.markClean();
    expect(t.dirty).toBe(false);
  });

  it('given a save, when another step is recorded, then the painting is unsaved again', () => {
    const t = new UnsavedTracker();
    t.noteHistory(1, 1);
    t.markClean();
    t.noteHistory(2, 2);
    expect(t.dirty).toBe(true);
  });

  it('given a save, when the user undoes a step, then the painting counts as changed', () => {
    const t = new UnsavedTracker();
    t.noteHistory(1, 1);
    t.markClean();
    t.noteHistory(1, 0);
    expect(t.dirty).toBe(true);
  });

  it('given unsaved paint, when a precision switch empties the history, then it is still unsaved', () => {
    const t = new UnsavedTracker();
    t.noteHistory(1, 1);
    t.noteHistory(0, 0);
    expect(t.dirty).toBe(true);
  });

  it('given a painting restored after the graphics were lost, when it is marked changed, then it is unsaved even with an empty history', () => {
    const t = new UnsavedTracker();
    t.noteHistory(0, 0);
    t.markChanged();
    expect(t.dirty).toBe(true);
  });

  it('given a save, when a precision switch empties the history, then it is still saved', () => {
    const t = new UnsavedTracker();
    t.noteHistory(1, 1);
    t.markClean();
    t.noteHistory(0, 0);
    expect(t.dirty).toBe(false);
  });
});
