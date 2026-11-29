/**
 * Draws every evaluation chart as a standalone SVG, for scripts/export-charts.mjs.
 * The app never imports this file; only the export script does.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { holdoutFor } from '../data/evalResults.ts';
import { BarChart } from './BarChart.tsx';
import { ablationChart, accuracyChart, calibrationChart, costChart } from './evaluationCharts.ts';
import { ReliabilityChart } from './ReliabilityChart.tsx';

const svg = (markup: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n${markup.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')}\n`;

/** The charts for the video and write-up: held-out layout 42, all fault types together. */
export function renderAll(): { file: string; svg: string }[] {
  const rows = holdoutFor('42', 'all');
  return [
    {
      file: 'accuracy',
      svg: svg(renderToStaticMarkup(<BarChart {...accuracyChart(rows, '42', 'All faults')} />)),
    },
    {
      file: 'cost-per-run',
      svg: svg(renderToStaticMarkup(<BarChart {...costChart(rows, '42', 'All faults')} />)),
    },
    {
      file: 'calibration',
      svg: svg(renderToStaticMarkup(<ReliabilityChart {...calibrationChart()} />)),
    },
    {
      file: 'ablations',
      svg: svg(renderToStaticMarkup(<BarChart {...ablationChart()} />)),
    },
  ];
}
