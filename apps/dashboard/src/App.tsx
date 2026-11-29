/**
 * The top of the app. It holds the state every screen shares:
 *   - which screen is showing (Overview, Incidents, Scenarios or Evaluation)
 *   - which incident is selected
 *   - what is typed in the search box
 *   - which incidents the operator has already acted on
 * and passes it down to the screens as props.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { TopNav } from './components/TopNav.tsx';
import { ConceptPage } from './concept/ConceptPage.tsx';
import { StoryPage } from './concept/StoryPage.tsx';
import { OVERRIDE, recordAction, type Saved, UNDO, wasActedOn } from './data/actions.ts';
import { useDashboardData } from './data/source.ts';
import { EvaluationPage } from './pages/EvaluationPage.tsx';
import { IncidentPage } from './pages/IncidentPage.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { ScenariosPage } from './pages/ScenariosPage.tsx';
import type { Action, Incident, View } from './types.ts';
import { ACTION_TEXT } from './utils/causes.ts';

function warnIfNotSaved(result: Saved) {
  if (result === 'key-needed') {
    toast.warning('Shown here only, not saved', {
      description: 'Enter the demo key on the Scenarios page to record actions.',
    });
  } else if (result === 'failed') {
    toast.warning('Shown here only, not saved', {
      description: 'The server could not be reached. Try again in a moment.',
    });
  }
}

const PARAMS = new URLSearchParams(window.location.search);
const CONCEPT = PARAMS.has('concept');
const STORY = PARAMS.has('story');

export default function App() {
  // Mock data by default; the live backend when built with VITE_DATA_SOURCE=api.
  const data = useDashboardData();
  const [view, setView] = useState<View>('overview');
  const [chosenId, setSelectedId] = useState<string | undefined>(undefined);
  // Until the operator picks one, the newest incident is selected (also when new ones arrive).
  const selectedId = chosenId ?? data.incidents[0]?.incidentId;
  const [search, setSearch] = useState('');
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const [overrides, setOverrides] = useState<Record<string, Action>>({});
  const now = useClock(30_000);

  // A toast when an incident closes, so it doesn't just disappear from the map. The first list
  // we get is history, not news, so it only primes the set.
  const seenClosed = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(data.closed.map((c) => c.incidentId));
    if (seenClosed.current) {
      for (const c of data.closed) {
        if (!seenClosed.current.has(c.incidentId)) {
          toast(`${c.incidentId} closed · ${c.suburb}`, {
            description: c.closeReason ?? undefined,
          });
        }
      }
    }
    if (data.ready) seenClosed.current = ids;
  }, [data.closed, data.ready]);

  const listed = useMemo(
    () => data.incidents.filter((incident) => matchesSearch(incident, search)),
    [data.incidents, search],
  );
  const selected = data.incidents.find((i) => i.incidentId === selectedId);

  // After a refresh, ask ingest which open incidents the operator already acted on.
  const checked = useRef(new Set<string>());
  useEffect(() => {
    for (const { incidentId } of data.incidents) {
      if (checked.current.has(incidentId)) continue;
      checked.current.add(incidentId);
      wasActedOn(incidentId).then(({ done, override }) => {
        if (done) setDoneIds((ids) => (ids.includes(incidentId) ? ids : [...ids, incidentId]));
        if (override && override in ACTION_TEXT) {
          setOverrides((o) => ({ ...o, [incidentId]: override as Action }));
        }
      });
    }
  }, [data.incidents]);

  const isDone = (id: string) => doneIds.includes(id);
  // What the done button says: the engine's action, or the one the operator chose instead.
  const doneText = (incident: Incident) => {
    const chosen = overrides[incident.incidentId];
    return chosen
      ? `Overridden: ${ACTION_TEXT[chosen].done.toLowerCase()}`
      : ACTION_TEXT[incident.action].done;
  };
  const undo = (id: string) => {
    setDoneIds((ids) => ids.filter((x) => x !== id));
    setOverrides(({ [id]: _gone, ...rest }) => rest);
    recordAction(id, UNDO).then(warnIfNotSaved);
  };
  // The operator disagrees with the engine and does something else. Recorded like any action.
  const override = (id: string, action: Action) => {
    setDoneIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    setOverrides((o) => ({ ...o, [id]: action }));
    const incident = data.incidents.find((i) => i.incidentId === id);
    toast(`Overridden: ${ACTION_TEXT[action].done.toLowerCase()}`, {
      description: incident ? `${incident.incidentId} · ${incident.suburb}` : id,
      action: { label: 'Undo', onClick: () => undo(id) },
    });
    recordAction(id, OVERRIDE, action).then(warnIfNotSaved);
  };
  const act = (id: string) => {
    setDoneIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    // Sonner handles stacking, hover-to-expand and timing, which hand-built toasts get wrong.
    const incident = data.incidents.find((i) => i.incidentId === id);
    if (incident) {
      toast(ACTION_TEXT[incident.action].done, {
        description: `${incident.incidentId} · ${incident.suburb}`,
        action: { label: 'Undo', onClick: () => undo(id) },
      });
      recordAction(id, incident.action).then(warnIfNotSaved);
    }
  };
  const goTo = (nextView: View, id?: string) => {
    if (id) setSelectedId(id);
    setView(nextView);
  };

  // Story screen (?story): one incident told in the four pillars, for judges and the video.
  if (STORY) {
    return (
      <>
        <Toaster position="bottom-right" toastOptions={{ className: 'toast' }} />
        <StoryPage
          meters={data.meters}
          incidents={data.incidents}
          closed={data.closed}
          live={data.ready && !data.error}
          isDone={isDone}
          doneText={doneText}
          onAct={act}
        />
      </>
    );
  }
  // Design concept (?concept): same data and actions, high-performance HMI look.
  if (CONCEPT) {
    return (
      <>
        <Toaster position="bottom-right" toastOptions={{ className: 'toast' }} />
        <ConceptPage
          meters={data.meters}
          incidents={data.incidents}
          closed={data.closed}
          now={now}
          live={data.ready && !data.error}
          isDone={isDone}
          doneText={doneText}
          onAct={act}
        />
      </>
    );
  }

  return (
    <div className="app">
      <TopNav
        view={view}
        onViewChange={setView}
        live={data.ready && !data.error}
        search={search}
        onSearchChange={(text) => {
          setSearch(text);
          if (text && view === 'overview') setView('incidents'); // show results in the queue
        }}
      />
      {data.error && (
        <p className="live-error" role="alert">
          {data.error}
        </p>
      )}
      <Toaster position="bottom-right" toastOptions={{ className: 'toast' }} />
      {view === 'evaluation' ? (
        <EvaluationPage />
      ) : view === 'scenarios' ? (
        <ScenariosPage incidents={data.incidents} onOpenIncident={(id) => goTo('incidents', id)} />
      ) : view === 'overview' ? (
        <OverviewPage
          meters={data.meters}
          incidents={data.incidents}
          closed={data.closed}
          listed={listed}
          selected={selected}
          now={now}
          isDone={isDone}
          doneText={doneText}
          onSelect={setSelectedId}
          onAct={act}
          onOpenDetails={(id) => goTo('incidents', id)}
          onViewAll={() => goTo('incidents')}
        />
      ) : (
        <IncidentPage
          meters={data.meters}
          incidents={listed}
          closed={data.closed}
          selected={selected}
          now={now}
          isDone={isDone}
          doneText={doneText}
          onSelect={setSelectedId}
          onAct={act}
          onOverride={override}
          onShowOnMap={(id) => goTo('overview', id)}
        />
      )}
    </div>
  );
}

function matchesSearch(incident: Incident, text: string): boolean {
  const q = text.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    incident.incidentId,
    incident.suburb,
    incident.postcode,
    ...incident.transformerIds,
    ...incident.meterIds,
  ];
  return haystack.some((value) => value.toLowerCase().includes(q));
}

/** Gives the current time and refreshes it every few seconds, so "3 min ago" stays right. */
function useClock(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer); // stop the timer if the component goes away
  }, [everyMs]);
  return now;
}
