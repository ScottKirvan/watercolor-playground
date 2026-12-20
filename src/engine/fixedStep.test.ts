import { describe, expect, it } from 'vitest';
import { MAX_STEPS_PER_FRAME, planSteps, SIM_STEP } from './fixedStep';

function run(fps: number, seconds: number, jitter = 0) {
  let acc = 0, steps = 0;
  const frames = Math.round(seconds * fps);
  for (let i = 0; i < frames; i++) {
    const p = planSteps(acc, 1 / fps + (i % 2 ? jitter : -jitter));
    acc = p.acc; steps += p.steps;
  }
  return steps;
}

describe('planSteps', () => {
  it('runs one step per frame at 60 fps, even with vsync jitter', () => {
    expect(run(60, 10)).toBe(600);
    expect(run(60, 10, 0.0007)).toBe(600);
  });

  it('runs the same number of steps per second at 30, 60, 120 and 144 fps', () => {
    for (const fps of [30, 60, 120, 144]) expect(Math.abs(run(fps, 10) - 600)).toBeLessThanOrEqual(1);
  });

  it('skips frames at 120 fps rather than stepping every frame', () => {
    const first = planSteps(0, 1 / 120);
    expect(first.steps).toBe(0);
    expect(planSteps(first.acc, 1 / 120).steps).toBe(1);
  });

  it('caps the steps in one frame and drops the backlog of a slow device', () => {
    const p = planSteps(0, 1);
    expect(p.steps).toBe(MAX_STEPS_PER_FRAME);
    expect(p.acc).toBeLessThan(SIM_STEP);
  });

  it('keeps the fraction of a step it did not run', () => {
    const p = planSteps(0, SIM_STEP * 1.5);
    expect(p.steps).toBe(1);
    expect(p.acc).toBeCloseTo(SIM_STEP * 0.5);
  });

  it('never lets the carried time grow without bound', () => {
    let acc = 0;
    for (let i = 0; i < 1000; i++) acc = planSteps(acc, 0.05).acc;
    expect(Math.abs(acc)).toBeLessThan(SIM_STEP);
  });
});
