import type { Incident } from '../types.ts';
import { humanise } from '../utils/causes.ts';
import { splitEvidence } from '../utils/format.ts';

/**
 * Which Telstra signal said what, right on the verdict card. The engine's evidence lines start
 * with the clue's name ("Reason codes: ...", "Outage API: ..."), so we pick out the three that
 * come from Telstra's APIs and tag each with the API it came from.
 */
export const FROM_TELSTRA: Record<string, string> = {
  'Reason codes': 'Loss of Connectivity',
  'Outage API': 'Network Availability',
  'Location Verification': 'Location Verification',
};

export function TelstraSignals({ incident }: { incident: Incident }) {
  const lines = incident.evidence.map(splitEvidence).filter(({ label }) => label in FROM_TELSTRA);
  if (lines.length === 0) return null;

  return (
    <section className="signals" aria-label="Telstra signals behind this verdict">
      <h3 className="eyebrow eyebrow--caps">Telstra signals</h3>
      <ul>
        {lines.map(({ label, detail }) => (
          <li key={label} className="signals__item">
            <span className="signals__api">{FROM_TELSTRA[label]}</span>
            <span className="signals__detail">{humanise(detail)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
