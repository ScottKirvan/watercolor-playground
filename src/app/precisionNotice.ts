import { extraBytes, type Precision } from '../engine/precision';

export interface PrecisionNotice { title: string; lines: string[] }

export const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** What the user is told before the storage precision is switched to `to` on a `w`×`h` sheet. */
export function precisionNotice(to: Precision, w: number, h: number): PrecisionNotice {
  const mb = megabytes(extraBytes(w, h));
  if (to === 'float32') {
    return {
      title: 'Switch on high precision?',
      lines: [
        'This is an experimental feature. It stores the paint as 32-bit numbers instead of 16-bit ones, which may fix paint losing colour or showing blocky edges on some devices.',
        'Your undo history will be lost when it is switched. The painting stays as it is.',
        `It uses about twice as much graphics memory: roughly ${mb} MB more for this ${w} × ${h} sheet. If the device cannot manage that, nothing changes and you are told.`,
      ],
    };
  }
  return {
    title: 'Switch off high precision?',
    lines: [
      'The paint goes back to standard 16-bit storage.',
      'Your undo history will be lost when it is switched. The painting stays as it is.',
      `It frees roughly ${mb} MB of graphics memory for this ${w} × ${h} sheet.`,
    ],
  };
}
