/**
 * Cadence mark: three bars on a 16px grid, rising in even steps.
 * The same geometry is the favicon, the app lockup and the portal header.
 * currentColor keeps it legible on the light app chrome and the dark portal header.
 */

export const CADENCE_MARK_RECTS = [
  { x: 1, y: 9, width: 3.25, height: 6 },
  { x: 6.375, y: 5, width: 3.25, height: 10 },
  { x: 11.75, y: 1, width: 3.25, height: 14 },
] as const;

export function cadenceMarkSvg(options?: { className?: string; size?: number }): string {
  const className = options?.className ?? 'brand-mark';
  const size = options?.size ?? 22;
  const bars = CADENCE_MARK_RECTS.map((r) => `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="0.7"/>`).join('');
  return `<svg class="${className}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="${size}" height="${size}" fill="currentColor" aria-hidden="true" focusable="false">${bars}</svg>`;
}
