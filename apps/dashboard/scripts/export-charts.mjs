// Saves the Evaluation tab's charts as SVG files in docs/submission/charts (task 10).
// Run from the repo root:  npm run export-charts -w @4p/dashboard
// It loads the same chart code the dashboard uses through Vite, so the files always match the tab.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const dashboard = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(dashboard, '..', '..', 'docs', 'submission', 'charts');

const vite = await createServer({
  root: dashboard,
  logLevel: 'error',
  server: { middlewareMode: true },
  appType: 'custom',
});
try {
  const { renderAll } = await vite.ssrLoadModule('/src/charts/exportAll.tsx');
  await mkdir(out, { recursive: true });
  for (const chart of renderAll()) {
    await writeFile(join(out, `${chart.file}.svg`), chart.svg);
    console.log(`saved docs/submission/charts/${chart.file}.svg`);
  }
} finally {
  await vite.close();
}
