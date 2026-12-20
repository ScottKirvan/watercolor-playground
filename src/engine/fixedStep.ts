/**
 * The simulation passes carry per-step constants (bleed, wet spread, pressure warm start) tuned
 * at 60 steps a second. Running them on a fixed step makes a painting dry the same on any
 * display, and on a 120 Hz screen it halves the work.
 */
export const SIM_STEP = 1 / 60;
/** Past this many steps in one frame the device is too slow to keep up: the sim slows down instead of spiralling. */
export const MAX_STEPS_PER_FRAME = 2;
// a frame 5% short of a step still counts as one, so vsync jitter at 60 Hz cannot skip or double a step
const TOLERANCE = 0.1;

export interface StepPlan { steps: number; acc: number }

/**
 * `acc` is the time (s) not yet simulated, `elapsed` the time since the last frame. Returns how
 * many fixed steps to run now and the time carried over; a backlog beyond the cap is dropped.
 */
export function planSteps(acc: number, elapsed: number): StepPlan {
  const total = acc + elapsed;
  const due = Math.floor(total / SIM_STEP + TOLERANCE);
  const steps = Math.min(due, MAX_STEPS_PER_FRAME);
  return { steps, acc: total - due * SIM_STEP };
}
