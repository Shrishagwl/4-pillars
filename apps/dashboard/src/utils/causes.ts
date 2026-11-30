/**
 * Labels, colours and shapes for each cause and action, kept in one place so the map, the
 * cards and the lists always match. The colours are from the Okabe-Ito palette, which stays
 * distinguishable for colour-blind viewers, and every cause also has its own shape so colour is
 * never the only cue.
 */
import type { Action, Cause, Incident } from '../types.ts';

export const CAUSES: Cause[] = ['POWER', 'NETWORK', 'METER_FAULT', 'TAMPER'];

export type CauseShape = 'triangle' | 'circle' | 'square' | 'diamond';

interface CauseStyle {
  label: string; // "Power outage"
  short: string; // "Power", used next to the probability bars
  color: string; // strong colour: map dots, bars
  tint: string; // light background for pills
  shape: CauseShape; // drawn next to the label everywhere, so colour isn't the only cue
}

export const CAUSE_STYLE: Record<Cause, CauseStyle> = {
  POWER: {
    label: 'Power outage',
    short: 'Power',
    color: '#d55e00',
    tint: '#fbe3d3',
    shape: 'triangle',
  },
  NETWORK: {
    label: 'Network outage',
    short: 'Network',
    color: '#0072b2',
    tint: '#d6eaf5',
    shape: 'circle',
  },
  METER_FAULT: {
    label: 'Meter fault',
    short: 'Meter fault',
    color: '#009e73',
    tint: '#d4efe6',
    shape: 'square',
  },
  TAMPER: { label: 'Tamper', short: 'Tamper', color: '#b8458f', tint: '#f4dfeb', shape: 'diamond' },
};

/** Grey for meters that are reporting normally. */
export const ONLINE_COLOR = '#a0a0a0';

/**
 * Cause colours for the 4 Pillars dashboard: Earth 80 for power and Sky 60 for the network, from
 * the Telstra Foundation palette. The palette has no green or magenta, so meter fault and tamper
 * keep their own colours (the user's choice).
 */
export const TELSTRA_CAUSE_COLOR: Record<Cause, string> = {
  POWER: '#f44e1a',
  NETWORK: '#0d54ff',
  METER_FAULT: CAUSE_STYLE.METER_FAULT.color,
  TAMPER: CAUSE_STYLE.TAMPER.color,
};

/** Meters reporting normally on the 4 Pillars maps: Sky 80, drawn faintly. */
export const TELSTRA_NORMAL_COLOR = '#1a2e61';

/** Shown instead of the cause when the engine wants a person to decide. */
export const REVIEW_STYLE = { label: 'Needs review', color: '#da1e28', tint: '#fbe0e1' };

interface ActionText {
  button: string; // text on the main button
  done: string; // text once the click is saved: a recorded decision, not proof a crew went out
}

export const ACTION_TEXT: Record<Action, ActionText> = {
  DISPATCH_POWER_CREW: { button: 'Dispatch power crew', done: 'Power crew request recorded' },
  WAIT_FOR_NETWORK: { button: 'Hold crews', done: 'Hold on crews recorded' },
  DISPATCH_METER_TECH: { button: 'Send meter technician', done: 'Technician request recorded' },
  INVESTIGATE_TAMPER: { button: 'Investigate tamper', done: 'Tamper check recorded' },
  MANUAL_REVIEW: { button: 'Review manually', done: 'Review recorded' },
  HOLD_AND_RECHECK: { button: 'Send now', done: 'Technician request recorded' },
};

/** One sentence for the "Recommended action" card. */
export function actionSentence(incident: Incident): string {
  const transformers = incident.transformerIds.join(', ');
  switch (incident.action) {
    case 'DISPATCH_POWER_CREW':
      return `Dispatch a power crew to transformer ${transformers}`;
    case 'WAIT_FOR_NETWORK':
      return incident.cause === 'NETWORK'
        ? `Hold crews: Telstra network outage in ${incident.suburb}`
        : 'Wait and watch: not worth a visit yet, it may come back by itself';
    case 'DISPATCH_METER_TECH':
      return `Send a technician to meter ${incident.meterIds[0]}`;
    case 'INVESTIGATE_TAMPER':
      return `Investigate possible tampering at meter ${incident.meterIds[0]}`;
    case 'MANUAL_REVIEW':
      return 'Check this one by hand before sending anyone';
    case 'HOLD_AND_RECHECK':
      return `Waiting a few minutes on meter ${incident.meterIds[0]}: it may come back by itself`;
  }
}

/** How long the engine holds a lone meter before sending someone (engine HOLD_S, 15 min). */
export const HOLD_MS = 15 * 60_000;

/** When a held incident gets re-checked: 15 minutes after its first meter went quiet. */
export function recheckAt(incident: Incident): Date {
  return new Date(new Date(incident.openedAt).getTime() + HOLD_MS);
}

export function needsReview(incident: Incident): boolean {
  return incident.action === 'MANUAL_REVIEW';
}

/** Turns engine words like DISPATCH_POWER_CREW into "dispatch power crew" for display. */
export function humanise(text: string): string {
  return text.replace(/\b[A-Z]+(?:_[A-Z]+)+\b|\b(POWER|NETWORK|TAMPER)\b/g, (word) =>
    word.toLowerCase().replaceAll('_', ' '),
  );
}
