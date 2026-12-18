import 'maplibre-gl/dist/maplibre-gl.css';
import * as maplibregl from 'maplibre-gl';
import { Layers, MapPin, Plus, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type ClientCollection,
  type ClientCollectionView,
  DEFAULT_MAP_VIEW_SETTINGS,
  type EvaluatedRow,
  type MapViewSettings,
} from '../types';

export interface MapViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  onAddPlaceProperty: () => void;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onOpenRow: (rowId: string) => void;
}

interface PlottedPin {
  rowId: string;
  title: string;
  icon: string | null;
  placeName: string;
  address: string | null;
  latitude: number;
  longitude: number;
}

interface MapCluster {
  id: string;
  latitude: number;
  longitude: number;
  pins: PlottedPin[];
}

function parsePlacePin(er: EvaluatedRow, placePropId: string | null): PlottedPin | null {
  if (!placePropId) return null;
  const raw = er.row.properties[placePropId];
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as {
    name?: unknown;
    address?: unknown;
    latitude?: unknown;
    longitude?: unknown;
  };
  const lat = typeof obj.latitude === 'number' ? obj.latitude : Number(obj.latitude);
  const lng = typeof obj.longitude === 'number' ? obj.longitude : Number(obj.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return {
    rowId: er.row.id,
    title: er.row.title || 'Untitled',
    icon: er.row.icon,
    placeName: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `${lat.toFixed(3)}, ${lng.toFixed(3)}`,
    address: typeof obj.address === 'string' && obj.address.trim() ? obj.address.trim() : null,
    latitude: lat,
    longitude: lng,
  };
}

function clusterPins(pins: readonly PlottedPin[], zoom: number, enabled: boolean): MapCluster[] {
  if (!enabled || pins.length <= 1 || zoom >= 12) {
    return pins.map((p) => ({
      id: `pin-${p.rowId}`,
      latitude: p.latitude,
      longitude: p.longitude,
      pins: [p],
    }));
  }

  // Degree threshold shrinks exponentially as zoom increases
  const thresholdDeg = 18 / Math.pow(2, Math.max(0, zoom - 1));
  const visited = new Set<number>();
  const clusters: MapCluster[] = [];

  for (let i = 0; i < pins.length; i++) {
    if (visited.has(i)) continue;
    visited.add(i);
    const seed = pins[i]!;
    const group: PlottedPin[] = [seed];
    for (let j = i + 1; j < pins.length; j++) {
      if (visited.has(j)) continue;
      const other = pins[j]!;
      const dist = Math.hypot(seed.latitude - other.latitude, seed.longitude - other.longitude);
      if (dist <= thresholdDeg) {
        visited.add(j);
        group.push(other);
      }
    }
    const avgLat = group.reduce((s, p) => s + p.latitude, 0) / group.length;
    const avgLng = group.reduce((s, p) => s + p.longitude, 0) / group.length;
    clusters.push({
      id: group.length === 1 ? `pin-${group[0]!.rowId}` : `cluster-${group.map((g) => g.rowId).join('_')}`,
      latitude: avgLat,
      longitude: avgLng,
      pins: group,
    });
  }
  return clusters;
}

const OSM_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [
    {
      id: 'osm-tiles',
      type: 'raster',
      source: 'osm',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

export function MapView({
  collection,
  view,
  rows,
  onAddPlaceProperty,
  onUpdateView,
  onOpenRow,
}: MapViewProps) {
  const cfg: MapViewSettings = {
    ...DEFAULT_MAP_VIEW_SETTINGS,
    ...(view.settings.map ?? {}),
  };

  const placeProperties = useMemo(
    () => collection.properties.filter((p) => p.type === 'place'),
    [collection.properties],
  );

  const activePlaceProp =
    placeProperties.find((p) => p.id === cfg.placePropertyId) ?? placeProperties[0] ?? null;

  const pins = useMemo(() => {
    if (!activePlaceProp) return [];
    const out: PlottedPin[] = [];
    for (const er of rows) {
      const pin = parsePlacePin(er, activePlaceProp.id);
      if (pin) out.push(pin);
    }
    return out;
  }, [activePlaceProp, rows]);

  const [zoom, setZoom] = useState(2);
  const [selectedPin, setSelectedPin] = useState<PlottedPin | null>(null);
  const [webglFallback, setWebglFallback] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);

  const clusters = useMemo(
    () => clusterPins(pins, zoom, cfg.clusterMarkers),
    [cfg.clusterMarkers, pins, zoom],
  );

  const updateMap = (patch: Partial<MapViewSettings>) => {
    onUpdateView((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        map: {
          ...DEFAULT_MAP_VIEW_SETTINGS,
          ...(prev.settings.map ?? {}),
          ...patch,
        },
      },
    }));
  };

  // Initialize MapLibre GL map (gracefully falls back if WebGL is unavailable in headless env)
  useEffect(() => {
    if (!mapContainerRef.current || !activePlaceProp || webglFallback) return;
    let map: maplibregl.Map | null = null;
    try {
      const firstPin = pins[0];
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: OSM_RASTER_STYLE,
        center: firstPin ? [firstPin.longitude, firstPin.latitude] : [0, 20],
        zoom: 2,
      });
      map.on('zoomend', () => {
        if (map) setZoom(Math.round(map.getZoom()));
      });
      map.on('error', () => {
        // Keep map interactive even if offline tile requests fail
      });
      mapRef.current = map;
    } catch {
      setWebglFallback(true);
    }
    return () => {
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      map?.remove();
      mapRef.current = null;
    };
    // Only re-initialize map when activePlaceProp changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlaceProp?.id, webglFallback]);

  // Sync clustered markers onto MapLibre GL map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || webglFallback) return;

    for (const m of markersRef.current) m.remove();
    markersRef.current = [];

    for (const cluster of clusters) {
      const el = document.createElement('button');
      el.type = 'button';
      if (cluster.pins.length > 1) {
        el.setAttribute('data-testid', `map-cluster-${cluster.pins.length}`);
        el.className =
          'flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-blue-600 text-xs font-bold text-white shadow-md hover:scale-110 transition cursor-pointer';
        el.textContent = String(cluster.pins.length);
        el.title = `${cluster.pins.length} locations — click to zoom in`;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const nextZoom = Math.min(14, Math.round(map.getZoom()) + 3);
          map.flyTo({ center: [cluster.longitude, cluster.latitude], zoom: nextZoom });
          setZoom(nextZoom);
        });
      } else {
        const pin = cluster.pins[0]!;
        el.setAttribute('data-testid', `map-marker-${pin.rowId}`);
        el.className =
          'flex items-center gap-1 rounded-full border-2 border-white bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white shadow-md hover:scale-105 transition cursor-pointer';
        el.textContent = cfg.showLabels ? `📍 ${pin.title}` : '📍';
        el.title = `${pin.title} (${pin.placeName})`;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          setSelectedPin(pin);
          onOpenRow(pin.rowId);
        });
      }

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([cluster.longitude, cluster.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }

    // Auto-center the viewport on plotted pins so markers are always visible inside the map frame
    if (pins.length === 1) {
      map.jumpTo({ center: [pins[0]!.longitude, pins[0]!.latitude], zoom: Math.max(zoom, 4) });
    } else if (pins.length > 1) {
      const bounds = new maplibregl.LngLatBounds();
      for (const p of pins) {
        bounds.extend([p.longitude, p.latitude]);
      }
      map.fitBounds(bounds, { padding: 48, maxZoom: 10, duration: 0 });
    }
  }, [cfg.showLabels, clusters, onOpenRow, pins, webglFallback, zoom]);

  const handleZoomIn = () => {
    const next = Math.min(16, zoom + 2);
    setZoom(next);
    mapRef.current?.zoomTo(next);
  };

  const handleZoomOut = () => {
    const next = Math.max(1, zoom - 2);
    setZoom(next);
    mapRef.current?.zoomTo(next);
  };

  if (!activePlaceProp) {
    return (
      <div
        data-testid="db-map-view"
        className="flex flex-col items-center justify-center gap-3 p-10 text-center"
      >
        <MapPin className="h-8 w-8 text-rose-500" />
        <div className="text-sm font-semibold">No Place property yet</div>
        <p className="max-w-sm text-xs text-neutral-500">
          Add a Place property with coordinates to plot your database rows on an OpenStreetMap /
          MapLibre GL map.
        </p>
        <button
          type="button"
          data-testid="map-add-place-prop-btn"
          onClick={onAddPlaceProperty}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Place property</span>
        </button>
      </div>
    );
  }

  return (
    <div data-testid="db-map-view" className="flex flex-col gap-3 p-4">
      {/* Map Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5">
            <span className="text-neutral-500">Location property:</span>
            <select
              data-testid="map-place-property-select"
              value={activePlaceProp.id}
              onChange={(e) => updateMap({ placePropertyId: e.target.value })}
              className="rounded border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-950"
            >
              {placeProperties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
            <input
              type="checkbox"
              data-testid="map-cluster-toggle"
              checked={cfg.clusterMarkers}
              onChange={(e) => updateMap({ clusterMarkers: e.target.checked })}
            />
            <Layers className="h-3.5 w-3.5" />
            <span>Cluster markers</span>
          </label>
          <label className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={cfg.showLabels}
              onChange={(e) => updateMap({ showLabels: e.target.checked })}
            />
            <span>Pin labels</span>
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <span data-testid="map-pin-count" className="text-[11px] text-neutral-500">
            {pins.length} plotted / {rows.length} rows
          </span>
          <button
            type="button"
            data-testid="map-zoom-in"
            onClick={handleZoomIn}
            title="Zoom in"
            className="rounded border border-neutral-200 p-1 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            data-testid="map-zoom-out"
            onClick={handleZoomOut}
            title="Zoom out"
            className="rounded border border-neutral-200 p-1 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Map Viewport */}
      <div className="relative h-[400px] w-full overflow-hidden rounded-xl border border-neutral-200 bg-sky-50 dark:border-neutral-800 dark:bg-slate-900">
        {!webglFallback ? (
          <div ref={mapContainerRef} data-testid="maplibre-canvas" className="h-full w-full" />
        ) : (
          <div
            data-testid="map-fallback-canvas"
            className="relative h-full w-full bg-[radial-gradient(#94a3b8_1px,transparent_1px)] [background-size:24px_24px]"
          >
            {clusters.map((cluster) => {
              const leftPct = Math.min(94, Math.max(6, ((cluster.longitude + 180) / 360) * 100));
              const topPct = Math.min(92, Math.max(8, ((90 - cluster.latitude) / 180) * 100));
              if (cluster.pins.length > 1) {
                return (
                  <button
                    key={cluster.id}
                    type="button"
                    data-testid={`map-cluster-${cluster.pins.length}`}
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                    onClick={() => setZoom((z) => Math.min(14, z + 3))}
                    className="absolute -translate-x-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-blue-600 text-xs font-bold text-white shadow-md hover:scale-110"
                  >
                    {cluster.pins.length}
                  </button>
                );
              }
              const pin = cluster.pins[0]!;
              return (
                <button
                  key={cluster.id}
                  type="button"
                  data-testid={`map-marker-${pin.rowId}`}
                  style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                  onClick={() => {
                    setSelectedPin(pin);
                    onOpenRow(pin.rowId);
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 rounded-full border-2 border-white bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white shadow-md hover:scale-105"
                >
                  <span>📍</span>
                  {cfg.showLabels && <span>{pin.title}</span>}
                </button>
              );
            })}
            <div className="absolute bottom-2 right-2 rounded bg-white/85 px-2 py-0.5 text-[10px] text-neutral-500 dark:bg-neutral-900/85">
              © OpenStreetMap · MapLibre GL
            </div>
          </div>
        )}

        {/* Selected Pin Preview Banner */}
        {selectedPin && (
          <div
            data-testid="map-pin-preview"
            className="absolute bottom-3 left-3 z-20 flex items-center gap-3 rounded-lg border border-neutral-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur dark:border-neutral-700 dark:bg-neutral-900/95"
          >
            <MapPin className="h-4 w-4 shrink-0 text-rose-500" />
            <div>
              <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                {selectedPin.title}
              </div>
              <div className="text-[11px] text-neutral-500">
                {selectedPin.placeName} ({selectedPin.latitude.toFixed(3)}, {selectedPin.longitude.toFixed(3)})
              </div>
            </div>
            <button
              type="button"
              data-testid="map-preview-open-peek"
              onClick={() => onOpenRow(selectedPin.rowId)}
              className="rounded bg-blue-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-700"
            >
              Open peek
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
