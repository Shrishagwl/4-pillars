import type { Cause } from '../types.ts';
import { CAUSE_STYLE, type CauseShape } from '../utils/causes.ts';

/** SVG path for each cause's shape in a 10 x 10 box. Shared with the map labels. */
export const SHAPE_PATH: Record<CauseShape, string> = {
  triangle: 'M5 0.5 L9.6 9.2 L0.4 9.2 Z',
  circle: 'M5 0.5 A4.5 4.5 0 1 1 4.99 0.5 Z',
  square: 'M1 1 H9 V9 H1 Z',
  diamond: 'M5 0.2 L9.8 5 L5 9.8 L0.2 5 Z',
};

/** The cause's shape as an SVG string, for places that need HTML (Leaflet labels). */
export function causeMarkSvg(cause: Cause, size = 10, fill?: string): string {
  const { shape } = CAUSE_STYLE[cause];
  const color = fill ?? CAUSE_STYLE[cause].color;
  return `<svg width="${size}" height="${size}" viewBox="0 0 10 10" aria-hidden="true"><path d="${SHAPE_PATH[shape]}" fill="${color}"/></svg>`;
}

/** The small coloured shape next to a cause's name: triangle, circle, square or diamond. */
export function CauseMark({
  cause,
  color,
  size = 10,
}: {
  cause: Cause;
  color?: string;
  size?: number;
}) {
  const style = CAUSE_STYLE[cause];
  return (
    <svg className="cause-mark" width={size} height={size} viewBox="0 0 10 10" aria-hidden="true">
      <path d={SHAPE_PATH[style.shape]} fill={color ?? style.color} />
    </svg>
  );
}
