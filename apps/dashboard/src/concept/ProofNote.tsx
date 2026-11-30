/**
 * "How we know", next to the expected saving: the held-out evaluation in three numbers, with a
 * way into the full Evaluation page. The saving on screen is the engine's own estimate; this is
 * the measured result against the twin's answer key.
 */
import { holdoutFor, LAYOUTS } from '../data/evalResults.ts';
import { dollars, percent } from '../utils/format.ts';
import { Popover } from './Popover.tsx';

export function ProofNote({ onOpenEvaluation }: { onOpenEvaluation: () => void }) {
  const layout = LAYOUTS[0];
  const rows = holdoutFor(layout, 'all');
  const engine = rows.find((r) => r.system === 'engine-v3');
  const today = rows.find((r) => r.system === 'B0');
  if (!engine || !today) return null;

  return (
    <Popover label="How we know" buttonClass="cx-link cx-link--text" panelLabel="How we know">
      {(close) => (
        <>
          <h2 className="cx-pop__title">Tested on runs the engine never saw</h2>
          <table className="cx-proof">
            <thead>
              <tr>
                <th />
                <th className="cx-num">4 Pillars</th>
                <th className="cx-num">15-minute rule</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Right cause</th>
                <td className="cx-num">{percent(engine.accuracy.value)}</td>
                <td className="cx-num">{percent(today.accuracy.value)}</td>
              </tr>
              <tr>
                <th>Cost per run</th>
                <td className="cx-num">{dollars(engine.cost.value)}</td>
                <td className="cx-num">{dollars(today.cost.value)}</td>
              </tr>
              <tr>
                <th>Wasted visits per run</th>
                <td className="cx-num">{engine.wastedVisits.value.toFixed(2)}</td>
                <td className="cx-num">{today.wastedVisits.value.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>
          <p className="cx-pop__note">
            Meter layout {layout}, all fault types: 200 held-out runs per fault type, scored against
            the digital twin's answer key.
          </p>
          <button
            type="button"
            className="cx-link cx-link--text"
            onClick={() => {
              close();
              onOpenEvaluation();
            }}
          >
            See the full evaluation
          </button>
        </>
      )}
    </Popover>
  );
}
