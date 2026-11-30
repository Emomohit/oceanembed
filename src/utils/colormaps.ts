import type { ColormapName } from '../types/ocean';

type RGB = [number, number, number];

// Calibrated 9-stop Turbo colormap approximation
const TURBO_STOPS: RGB[] = [
  [48, 18, 59],
  [65, 69, 171],
  [45, 134, 232],
  [27, 196, 179],
  [109, 230, 102],
  [208, 226, 56],
  [251, 166, 40],
  [231, 79, 27],
  [122, 4, 3],
];

// Calibrated 9-stop RdYlBu_r (cool blue -> neutral cream -> warm red)
const RDYLBU_R_STOPS: RGB[] = [
  [49, 54, 149],
  [69, 117, 180],
  [116, 173, 209],
  [171, 217, 233],
  [255, 255, 191],
  [254, 224, 144],
  [253, 174, 97],
  [244, 109, 67],
  [165, 0, 38],
];

export function sampleColormap(name: ColormapName, tRaw: number): RGB {
  const stops = name === 'turbo' ? TURBO_STOPS : RDYLBU_R_STOPS;
  const t = Math.max(0, Math.min(1, tRaw));
  const scaled = t * (stops.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const c0 = stops[idx];
  const c1 = stops[Math.min(stops.length - 1, idx + 1)];
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * frac),
    Math.round(c0[1] + (c1[1] - c0[1]) * frac),
    Math.round(c0[2] + (c1[2] - c0[2]) * frac),
  ];
}

export function colormapCssGradient(name: ColormapName): string {
  const stops = name === 'turbo' ? TURBO_STOPS : RDYLBU_R_STOPS;
  const cssStops = stops.map((c, idx) => {
    const pct = Math.round((idx / (stops.length - 1)) * 100);
    return `rgb(${c[0]}, ${c[1]}, ${c[2]}) ${pct}%`;
  });
  return `linear-gradient(to right, ${cssStops.join(', ')})`;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatLat(lat: number): string {
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
}

export function formatLon(lon: number): string {
  return `${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
}

export function snapToQuarterDegree(val: number, min: number, max: number): number {
  const clamped = Math.max(min, Math.min(max - 0.125, val));
  const idx = Math.round((clamped - (min + 0.125)) / 0.25);
  return Number((min + 0.125 + Math.max(0, idx) * 0.25).toFixed(3));
}
