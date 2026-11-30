/**
 * The map of meters and incidents (task 5).
 *
 * Leaflet does the map. react-leaflet lets us describe the map with JSX like any other
 * component. `preferCanvas` draws the dots on one canvas instead of 2,000 separate SVG
 * elements, which is what keeps it smooth.
 */
import L from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  ScaleControl,
  TileLayer,
  useMap,
} from 'react-leaflet';
import { MAP_BOUNDS } from '../data/mockData.ts';
import type { Incident, Meter } from '../types.ts';
import { CAUSE_STYLE, ONLINE_COLOR } from '../utils/causes.ts';
import { causeMarkSvg } from './CauseMark.tsx';

interface Props {
  meters: Meter[];
  incidents: Incident[];
  selectedId?: string;
  onSelect?: (incidentId: string) => void;
  /** When set, the map zooms to this one incident and cannot be dragged (the mini map). */
  focusId?: string;
  /** Colour for an incident's area and meters; by default its cause's colour. */
  colorOf?: (incident: Incident) => string;
  /** Text on an incident's label; by default "Suburb · meters". */
  labelOf?: (incident: Incident) => string;
  /** Draw meters that are reporting normally very faintly, so the incidents carry the map. */
  quietMeters?: boolean;
  /** Show a metric scale bar. */
  scale?: boolean;
  /** Frame the incidents rather than the whole meter area (falls back to the area when there are none). */
  fitIncidents?: boolean;
  /** Colour of meters reporting normally; grey by default. */
  normalColor?: string;
}

interface Cluster {
  incident: Incident;
  center: [number, number];
  radiusM: number;
}

// OpenStreetMap's own tiles: free with attribution, no key. (CARTO's basemaps now stamp "API KEY
// REQUIRED" over every tile without a key.) app.css greys them out so the meters stand out.
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function MeterMap(props: Props) {
  const { meters, incidents, selectedId, onSelect, focusId, colorOf, labelOf } = props;
  const paint = colorOf ?? ((i: Incident) => CAUSE_STYLE[i.cause].color);
  // useMemo means "only redo this work when meters or incidents change", not on every render.
  const { incidentOf, clusters } = useMemo(
    () => buildClusters(meters, incidents),
    [meters, incidents],
  );

  const focus = clusters.find((c) => c.incident.incidentId === focusId);
  const meterArea = useMemo(() => boundsOfMeters(meters), [meters]);
  const incidentArea = useMemo(
    () => (props.fitIncidents ? boundsOfClusters(clusters) : null),
    [props.fitIncidents, clusters],
  );
  const area = incidentArea ?? meterArea;
  const bounds = focus ? boundsAround(focus) : (area ?? MAP_BOUNDS);
  const fit = props.fitIncidents ? INCIDENT_FIT : AREA_FIT;
  // Re-frame when the set of incidents changes, not when a circle grows by a few metres.
  const refitKey = incidentArea
    ? clusters
        .map((c) => c.incident.incidentId)
        .sort()
        .join(',')
    : undefined;
  const isMini = focus !== undefined;

  return (
    <MapContainer
      className="meter-map"
      bounds={bounds}
      boundsOptions={isMini ? { padding: [24, 24] } : fit}
      preferCanvas
      zoomSnap={0.25}
      zoomControl={!isMini}
      dragging={!isMini}
      scrollWheelZoom={false}
      doubleClickZoom={!isMini}
      touchZoom={!isMini}
      keyboard={!isMini}
    >
      <TileLayer url={TILES} attribution={ATTRIBUTION} />
      {!isMini && <WheelZoomAfterClick />}
      {!isMini && area && <FitToArea area={area} fit={fit} refitKey={refitKey} />}
      {props.scale && <ScaleControl position="bottomright" imperial={false} />}

      {/* Incident areas first, so the meter dots are drawn on top of them. */}
      {clusters.map(({ incident, center, radiusM }) => {
        const color = paint(incident);
        const selected = incident.incidentId === selectedId;
        return (
          <Circle
            key={incident.incidentId}
            center={center}
            radius={radiusM}
            pathOptions={{
              color,
              weight: selected ? 3 : 1.5,
              opacity: selected ? 1 : 0.7,
              fillColor: color,
              fillOpacity: selected ? 0.18 : 0.1,
              dashArray: incident.cause === 'NETWORK' ? '6 6' : undefined,
            }}
            eventHandlers={{ click: () => onSelect?.(incident.incidentId) }}
          />
        );
      })}

      {meters.map((meter) => {
        const incident = incidentOf.get(meter.meterId);
        return (
          <CircleMarker
            key={meter.meterId}
            center={[meter.lat, meter.lon]}
            radius={incident ? 3 : props.quietMeters ? 1.5 : 2}
            interactive={false}
            pathOptions={{
              stroke: false,
              fillColor: incident ? paint(incident) : (props.normalColor ?? ONLINE_COLOR),
              fillOpacity: incident ? 0.95 : props.quietMeters ? 0.18 : 0.55,
            }}
          />
        );
      })}

      {/* The white label above each incident, e.g. "Coburg · 113". Hidden on the mini map. */}
      {!isMini &&
        clusters.map((cluster) => (
          <Marker
            key={`label-${cluster.incident.incidentId}`}
            position={labelPosition(cluster)}
            icon={labelIcon(
              cluster.incident,
              cluster.incident.incidentId === selectedId,
              labelOf?.(cluster.incident),
              colorOf?.(cluster.incident), // the shape takes the circle's colour when one is set
            )}
            eventHandlers={{ click: () => onSelect?.(cluster.incident.incidentId) }}
          />
        ))}
    </MapContainer>
  );
}

type Box = [[number, number], [number, number]];

// Whole area: room for a header chip. Incidents: room for the title chip and the key, and never
// past street level when there is only one small incident.
const AREA_FIT: L.FitBoundsOptions = { paddingTopLeft: [8, 64], paddingBottomRight: [8, 8] };
const INCIDENT_FIT: L.FitBoundsOptions = {
  paddingTopLeft: [8, 60],
  paddingBottomRight: [8, 16],
  maxZoom: 15,
};

/** The box around every incident circle, edge to edge, or null when there are none. */
function boundsOfClusters(clusters: Cluster[]): Box | null {
  if (clusters.length === 0) return null;
  let south = 90;
  let west = 180;
  let north = -90;
  let east = -180;
  for (const c of clusters) {
    const dLat = c.radiusM / M_PER_DEG_LAT;
    const dLon = c.radiusM / (M_PER_DEG_LAT * Math.cos((c.center[0] * Math.PI) / 180));
    const lo = [c.center[0] - dLat, c.center[1] - dLon];
    const hi = [c.center[0] + dLat, c.center[1] + dLon];
    south = Math.min(south, lo[0]);
    west = Math.min(west, lo[1]);
    north = Math.max(north, hi[0]);
    east = Math.max(east, hi[1]);
  }
  return [
    [south, west],
    [north, east],
  ];
}

/** The box around every meter with a location, or null before any have loaded. */
function boundsOfMeters(meters: Meter[]): Box | null {
  let south = 90;
  let west = 180;
  let north = -90;
  let east = -180;
  for (const m of meters) {
    if (m.lat == null || m.lon == null) continue;
    south = Math.min(south, m.lat);
    north = Math.max(north, m.lat);
    west = Math.min(west, m.lon);
    east = Math.max(east, m.lon);
  }
  return south > north
    ? null
    : [
        [south, west],
        [north, east],
      ];
}

/**
 * Frame the area the meters are in, so a new area (say Frankston) shows up without a code change.
 * Only when the area itself changes, not on every update, or it would undo the operator's zoom.
 */
function FitToArea({
  area,
  fit,
  refitKey,
}: {
  area: Box;
  fit: L.FitBoundsOptions;
  refitKey?: string;
}) {
  const map = useMap();
  const fitted = useRef('');
  useEffect(() => {
    const key =
      refitKey ??
      area
        .flat()
        .map((n) => n.toFixed(3))
        .join(',');
    if (key === fitted.current) return;
    fitted.current = key;
    map.fitBounds(area, { ...fit, animate: false });
  }, [map, area, fit, refitKey]);
  return null;
}

/**
 * Scrolling the page shouldn't zoom the map when the pointer passes over it. The wheel zooms
 * only after the map is clicked, and stops again when the pointer leaves.
 */
function WheelZoomAfterClick() {
  const map = useMap();
  useEffect(() => {
    const on = () => map.scrollWheelZoom.enable();
    const off = () => map.scrollWheelZoom.disable();
    map.on('click focus', on);
    map.on('mouseout blur', off);
    return () => {
      map.off('click focus', on);
      map.off('mouseout blur', off);
    };
  }, [map]);
  return null;
}

// ---------- Helpers (plain functions, no React) ----------

const M_PER_DEG_LAT = 111_320;

function buildClusters(meters: Meter[], incidents: Incident[]) {
  const byId = new Map(meters.map((m) => [m.meterId, m]));
  const incidentOf = new Map<string, Incident>();
  const clusters: Cluster[] = [];

  for (const incident of incidents) {
    const members = incident.meterIds.map((id) => byId.get(id)).filter((m) => m !== undefined);
    if (members.length === 0) continue;
    for (const m of members) incidentOf.set(m.meterId, incident);

    // Centre = the average position. Radius = big enough to hold 85% of the meters, so a few
    // stray meters far away don't blow the circle up to cover the whole map.
    const lat = members.reduce((sum, m) => sum + m.lat, 0) / members.length;
    const lon = members.reduce((sum, m) => sum + m.lon, 0) / members.length;
    const mPerDegLon = M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
    const distances = members
      .map((m) => Math.hypot((m.lat - lat) * M_PER_DEG_LAT, (m.lon - lon) * mPerDegLon))
      .sort((a, b) => a - b);
    const reach = distances[Math.floor((distances.length - 1) * 0.85)];
    clusters.push({ incident, center: [lat, lon], radiusM: Math.max(reach + 60, 120) });
  }
  return { incidentOf, clusters };
}

function labelPosition({ center, radiusM }: Cluster): [number, number] {
  return [center[0] + radiusM / M_PER_DEG_LAT, center[1]]; // top edge of the circle
}

function boundsAround({ center, radiusM }: Cluster): [[number, number], [number, number]] {
  const dLat = (radiusM * 1.4) / M_PER_DEG_LAT;
  const dLon = (radiusM * 1.4) / (M_PER_DEG_LAT * Math.cos((center[0] * Math.PI) / 180));
  return [
    [center[0] - dLat, center[1] - dLon],
    [center[0] + dLat, center[1] + dLon],
  ];
}

/** Leaflet markers take HTML strings, so we escape the text to be safe with live data. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function labelIcon(
  incident: Incident,
  selected: boolean,
  label?: string,
  color?: string,
): L.DivIcon {
  const text = escapeHtml(label ?? `${incident.suburb} · ${incident.meterCount}`);
  return L.divIcon({
    className: 'map-label-anchor',
    iconSize: [0, 0],
    html: `<span class="map-label${selected ? ' map-label--selected' : ''}">${causeMarkSvg(incident.cause, 10, color)}${text}</span>`,
  });
}
