import { WatercolorEngine } from '../../../src/engine/Engine';
import { fromHalf } from '../../../src/engine/half';
import { pigmentFromHex } from '../../../src/engine/spectral';

interface Clock { advance(ms: number): void }

const SHEET: [number, number] = [640, 400];
const PAINT_FPS = 60;

const engine = new WatercolorEngine(document.getElementById('c') as HTMLCanvasElement, null, {}, SHEET);
engine.paperTexture = 0;

// the page clock is virtual (tests/e2e/frame-rate.spec.ts installs it), so a run is exact however slow software GL is
const clock = (window as unknown as { __clock: Clock }).__clock;

function frames(seconds: number, fps: number) {
  const n = Math.round(seconds * fps);
  for (let i = 0; i < n; i++) clock.advance(1000 / fps);
}

function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }

function zigzag(x0: number, x1: number, y0: number, y1: number, rows: number, perRow: number) {
  const pts: [number, number][] = [];
  for (let r = 0; r <= rows; r++) {
    const y = lerp(y0, y1, r / rows);
    for (let k = 0; k <= perRow; k++) {
      const u = r % 2 ? 1 - k / perRow : k / perRow;
      pts.push([lerp(x0, x1, u), y + 0.012 * Math.sin(k * 1.7 + r * 2.3)]);
    }
  }
  return pts;
}

function stroke(hex: string, pts: [number, number][]) {
  engine.setPigment(pigmentFromHex(hex));
  engine.scriptBegin('brush', pts[0][0], pts[0][1], 0.7, 'Stroke');
  frames(1 / PAINT_FPS, PAINT_FPS);
  for (const [x, y] of pts.slice(1)) {
    engine.scriptMove(x, y, 0.7, performance.now());
    frames(1 / PAINT_FPS, PAINT_FPS);
  }
  engine.scriptEnd();
  frames(1 / PAINT_FPS, PAINT_FPS);
}

function measure() {
  const w = engine.snapshot().whole;
  const r = w.rect;
  if (!r) return { mass: 0, detail: 0, painted: 0, nonFinite: 0 };
  const rw = r.x1 - r.x0, rh = r.y1 - r.y0;
  const field = new Float64Array(rw * rh);
  let mass = 0, nonFinite = 0;
  for (const layer of [w.layers.inkA, w.layers.inkB]) {
    for (let i = 0; i < rw * rh; i++) {
      for (let c = 0; c < 4; c++) {
        const v = fromHalf(layer[i * 4 + c]);
        if (Number.isFinite(v)) { mass += v; field[i] += v; } else nonFinite++;
      }
    }
  }
  let sum = 0, painted = 0, count = 0;
  for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
    const i = y * rw + x;
    if (Math.abs(field[i]) < 1e-3) continue;
    sum += Math.abs(field[i + 1] - field[i - 1]) + Math.abs(field[i + rw] - field[i - rw]);
    painted += Math.abs(field[i]);
    count++;
  }
  return { mass, detail: count ? sum / painted : 0, painted: count, nonFinite };
}

(window as unknown as { __sim: unknown }).__sim = {
  lost: () => (document.getElementById('c') as HTMLCanvasElement).getContext('webgl2')!.isContextLost(),
  paint() {
    stroke('#2338a8', zigzag(0.2, 0.6, 0.25, 0.75, 6, 12));
    stroke('#8a1f9e', zigzag(0.4, 0.8, 0.2, 0.8, 6, 12));
  },
  dry(seconds: number, fps: number) { frames(seconds, fps); },
  measure,
};
