/** Why the graphics could not be set up or used, so the app can tell the user the real cause. */
export type GraphicsFailure =
  | 'no-webgl2'
  | 'context-unavailable'
  | 'context-lost'
  | 'no-float-targets'
  | 'out-of-memory'
  | 'shader'
  | 'other';

export class GraphicsError extends Error {
  /**
   * `detail` is technical text for a bug report (a shader's info log); `source` is bulky text
   * (the shader's code) meant for the console, never for the page.
   */
  constructor(readonly kind: GraphicsFailure, message: string, readonly detail?: string, readonly source?: string) {
    super(message);
    this.name = 'GraphicsError';
  }
}
