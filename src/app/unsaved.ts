import { signal } from '@preact/signals';

/**
 * Whether the painting has changed since it was last saved or loaded. Fed by undo-history notifications, but
 * independent of the undo stack: an empty history never marks the painting changed (a blank sheet, an opened
 * project, a precision switch) and never clears the mark (so a precision switch cannot hide unsaved paint).
 * Undoing back to the saved state still counts as a change.
 */
export class UnsavedTracker {
  private readonly changed = signal(false);

  noteHistory(steps: number, applied: number) {
    if (steps > 0 || applied > 0) this.changed.value = true;
  }

  markChanged() { this.changed.value = true; }

  markClean() { this.changed.value = false; }

  get dirty() { return this.changed.peek(); }
}
