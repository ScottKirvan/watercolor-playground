import type { RecoveryOutcome } from '../engine/Engine';

/** What the app shows when the graphics context is lost or comes back. */
export type GraphicsNotice =
  | { kind: 'ok' }
  | { kind: 'lost'; canSave: boolean }
  | { kind: 'unrecovered' }
  | { kind: 'failed'; canSave: boolean };

export interface Recovery {
  notice: GraphicsNotice;
  /** A short message shown for a few seconds, or null. */
  toast: string | null;
  /** Painting that is not in a file and has no undo history left to show it. */
  unsaved: boolean;
}

/** What the person is told once the context has come back (or could not be rebuilt). */
export function recoveryNotice(outcome: RecoveryOutcome, canSave: boolean): Recovery {
  switch (outcome) {
    case 'recovered':
      return { notice: { kind: 'ok' }, toast: 'Graphics restored. Your painting was recovered. The undo history was cleared.', unsaved: true };
    case 'recovered-older':
      return {
        notice: { kind: 'ok' },
        toast: 'Graphics restored. Your painting was recovered from a moment before the loss, so the last changes may be missing. The undo history was cleared.',
        unsaved: true,
      };
    case 'blank':
      return { notice: { kind: 'unrecovered' }, toast: null, unsaved: false };
    case 'fresh':
      return { notice: { kind: 'ok' }, toast: 'Graphics restored.', unsaved: false };
    case 'failed':
      return { notice: { kind: 'failed', canSave }, toast: null, unsaved: false };
  }
}
