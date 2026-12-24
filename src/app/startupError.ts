import { GraphicsError, type GraphicsFailure } from '../engine/errors';

export interface StartupMessage {
  /** One line saying what failed. */
  message: string;
  /** What the person can try. */
  hint: string;
  /** Technical text for a bug report; empty when there is nothing to add. */
  detail: string;
}

const KNOWN: Record<Exclude<GraphicsFailure, 'other'>, { message: string; hint: string }> = {
  'no-webgl2': {
    message: 'This browser does not support WebGL2.',
    hint: 'Painting needs WebGL2. Try a current Chrome, Edge, Firefox or Safari, and check that hardware acceleration is switched on.',
  },
  'context-unavailable': {
    message: 'The browser would not give the app a graphics context.',
    hint: 'WebGL2 is there but could not start. Hardware acceleration may be off, the GPU may be blocked, or too many tabs may be using it. Close other tabs and reload.',
  },
  'context-lost': {
    message: 'The graphics context was lost while the app was starting.',
    hint: 'The GPU may have been reset. Reload the page; if it keeps happening, restart the browser or update the graphics driver.',
  },
  'no-float-targets': {
    message: 'This GPU cannot draw into floating-point textures, which the paint simulation needs.',
    hint: 'Try another browser or device, or update the graphics driver.',
  },
  'out-of-memory': {
    message: 'The GPU ran out of memory while the app was starting.',
    hint: 'Close other tabs and apps that use the GPU and reload. If you chose a large sheet size earlier, it may be too big for this device.',
  },
  'shader': {
    message: 'A graphics shader failed to compile on this GPU.',
    hint: 'This is most likely a bug in the app or the graphics driver. Please report it and include the technical details below.',
  },
};

/** What to show when creating the engine threw `e`. */
export function describeStartupError(e: unknown, env: { userAgent: string } = { userAgent: navigator.userAgent }): StartupMessage {
  if (e instanceof GraphicsError && e.kind !== 'other') {
    const known = KNOWN[e.kind];
    const lines = [`${e.name}: ${e.kind}`, e.message];
    if (e.detail) lines.push(e.detail);
    lines.push(env.userAgent);
    return { ...known, detail: lines.join('\n') };
  }
  const text = e instanceof Error ? e.message : String(e);
  const stack = e instanceof Error && e.stack ? e.stack : text;
  return {
    message: `The app could not start: ${text}`,
    hint: 'Reload the page. If it keeps happening, please report it and include the technical details below.',
    detail: [stack, env.userAgent].join('\n'),
  };
}
