/**
 * A CPU-side copy of something that lives in GPU memory and is lost with the graphics context.
 * It is refreshed once the thing has stopped changing for `idleMs` (reading it back stalls the
 * GPU, so never while it is being painted on), and straight away when `flush` is called (the
 * page is being hidden, which is when mobile browsers reclaim a context).
 */
export class ShadowCopy<T> {
  private copy: T | null = null;
  private changed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private take: () => T, private busy: () => boolean, private idleMs: number) {}

  /** The latest copy, or null if none has been taken yet. */
  get value(): T | null { return this.copy; }

  /** Whether the thing has changed since `value` was taken. */
  get stale(): boolean { return this.changed; }

  /** Note a change; the copy is refreshed once changes stop. */
  markChanged() {
    this.changed = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), this.idleMs);
  }

  /** Take the copy now if the thing changed, even mid-change. A failed read leaves the old copy, stale. */
  flush() {
    clearTimeout(this.timer);
    this.capture();
  }

  /** Stop refreshing until `adopt` or `markChanged` (the graphics were lost; nothing can be read back). */
  pause() { clearTimeout(this.timer); }

  /** `value` is a copy of the thing exactly as it is now. */
  adopt(value: T) {
    clearTimeout(this.timer);
    this.copy = value;
    this.changed = false;
  }

  /** Forget the copy and any pending refresh (the thing it copied was replaced). */
  reset() {
    clearTimeout(this.timer);
    this.copy = null;
    this.changed = false;
  }

  dispose() { clearTimeout(this.timer); }

  private refresh() {
    if (!this.changed) return;
    if (this.busy()) { this.timer = setTimeout(() => this.refresh(), this.idleMs); return; }
    this.capture();
  }

  private capture() {
    if (!this.changed) return;
    try {
      this.copy = this.take();
      this.changed = false;
    } catch { /* the readback failed: keep the previous copy, stale */ }
  }
}
