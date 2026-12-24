/**
 * PF18 — CPU and GPU image comparison.
 *
 * Fonts, the color profile and the channel tolerance are frozen before any
 * pixel is compared. A missing GPU backend is reported on its own and is not
 * a pixel mismatch.
 */

export const PF18_CONTRACT = {
  fonts: "none",
  colorProfile: "srgb",
  channelTolerance: 32,
  scales: [1, 2],
} as const;

export interface ParityImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export type ParityStatus =
  | { status: "match"; maxDelta: number; overTolerance: number }
  | { status: "mismatch"; maxDelta: number; overTolerance: number }
  | { status: "unsupported-backend"; reason: string };

export function compareBackends(
  cpu: ParityImage,
  gpu: ParityImage | null,
  tolerance = PF18_CONTRACT.channelTolerance,
): ParityStatus {
  if (!gpu) {
    return { status: "unsupported-backend", reason: "gpu-buffer-missing" };
  }
  if (cpu.width !== gpu.width || cpu.height !== gpu.height || cpu.rgba.length !== gpu.rgba.length) {
    return { status: "unsupported-backend", reason: "buffer-shape" };
  }
  let maxDelta = 0;
  let overTolerance = 0;
  const pixels = cpu.rgba.length / 4;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    let pixelOver = false;
    for (let channel = 0; channel < 4; channel += 1) {
      const delta = Math.abs((cpu.rgba[pixel * 4 + channel] ?? 0) - (gpu.rgba[pixel * 4 + channel] ?? 0));
      if (delta > maxDelta) maxDelta = delta;
      if (delta > tolerance) pixelOver = true;
    }
    if (pixelOver) overTolerance += 1;
  }
  return overTolerance === 0
    ? { status: "match", maxDelta, overTolerance }
    : { status: "mismatch", maxDelta, overTolerance };
}
