import type { View } from '../types.ts';
import { Icon } from './Icon.tsx';

interface Props {
  view: View;
  onViewChange: (view: View) => void;
  search: string;
  onSearchChange: (text: string) => void;
  /** False when the engine or the connection is down (the red banner says since when). */
  live: boolean;
}

const TABS: { id: View; label: string; ready: boolean }[] = [
  { id: 'overview', label: 'Overview', ready: true },
  { id: 'incidents', label: 'Incidents', ready: true },
  { id: 'scenarios', label: 'Scenarios', ready: true }, // task 7
  { id: 'evaluation', label: 'Evaluation', ready: true }, // task 10
];

export function TopNav({ view, onViewChange, search, onSearchChange, live }: Props) {
  return (
    <header className="top-nav">
      <div className="brand">
        <PillarsMark />
        <span className="brand__name">4 Pillars</span>
        <span className="brand__divider" />
        <img className="brand__telstra" src="/brand/telstra-logo.png" alt="Telstra" />
        <span className="brand__event">IoT Fest 2026</span>
      </div>

      <nav className="tabs" aria-label="Main">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`tab${tab.id === view ? ' tab--active' : ''}`}
            disabled={!tab.ready}
            title={tab.ready ? undefined : 'Coming soon'}
            onClick={() => tab.ready && onViewChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <label className="search">
        <Icon name="search" />
        <input
          type="search"
          placeholder="Search suburb, incident or meter"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </label>

      {/* What the data is, honestly: live from the engine, or not. No fake bell or user. */}
      <span className={`live-status${live ? '' : ' live-status--down'}`} role="status">
        <span className="live-status__dot" aria-hidden="true" />
        {live ? 'Live' : 'Not live'}
      </span>
    </header>
  );
}

/** Four pillars: the four causes the engine tells apart. */
function PillarsMark() {
  return (
    <svg className="brand__mark" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
      <rect x="2" y="4" width="3.5" height="16" />
      <rect x="7.5" y="4" width="3.5" height="16" />
      <rect x="13" y="4" width="3.5" height="16" />
      <rect x="18.5" y="4" width="3.5" height="16" />
      <rect x="1" y="2" width="22" height="1.6" />
      <rect x="1" y="20.4" width="22" height="1.6" />
    </svg>
  );
}
