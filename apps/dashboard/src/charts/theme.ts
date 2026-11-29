/**
 * Colours and type for the evaluation charts. The charts are plain SVG with these values written
 * straight onto each element (not CSS classes), so a downloaded SVG or PNG looks the same as the
 * chart on screen. The hex values match the Telstra tokens in index.css.
 */
export const CHART = {
  font: "'Inter Variable', Inter, 'Segoe UI', Arial, sans-serif",
  text: '#131a35', // --sky-100
  muted: '#505050', // --grey-80
  grid: '#e3e3e3', // --grey-20
  surface: '#ffffff',
  /** Engine v3, the result the page is about. */
  accent: '#0d54ff', // --sky-60
  /** Everything we compare it against. */
  other: '#828282', // --grey-60
  reference: '#505050',
};

/** Draws a horizontal bar that is square at the baseline and has a 4px rounded end. */
export function barPath(x: number, y: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height / 2);
  if (width <= 0) return '';
  return [
    `M${x},${y}`,
    `H${x + width - r}`,
    `A${r},${r} 0 0 1 ${x + width},${y + r}`,
    `V${y + height - r}`,
    `A${r},${r} 0 0 1 ${x + width - r},${y + height}`,
    `H${x}`,
    'Z',
  ].join(' ');
}

/** What a chart tells its card when the pointer or keyboard focus lands on a mark. */
export interface Tip {
  /** The first line is the value and is shown bold; the rest explain it. */
  lines: string[];
  /** The mark, so the tooltip can sit next to it. */
  anchor: Element;
}

export type TipHandler = (tip: Tip | null) => void;
