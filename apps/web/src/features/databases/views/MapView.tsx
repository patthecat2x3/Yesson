import 'maplibre-gl/dist/maplibre-gl.css';
import * as maplibregl from 'maplibre-gl';
import { Select, Switch, Tooltip } from '@yesson/ui';
import { Compass, Layers, MapPin, Plus, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type ClientCollection,
  type ClientCollectionView,
  DEFAULT_MAP_VIEW_SETTINGS,
  type EvaluatedRow,
  type MapViewSettings,
} from '../types';
import { useI18n } from '../../../lib/i18n/I18nProvider';
import type { Translate } from '../../../lib/i18n/types';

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

function parsePlacePin(
  er: EvaluatedRow,
  placePropId: string | null,
  t: Translate,
): PlottedPin | null {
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
    title: er.row.title || t('common.untitled'),
    icon: er.row.icon,
    placeName:
      typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim()
        : `${lat.toFixed(3)}, ${lng.toFixed(3)}`,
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
      id:
        group.length === 1
          ? `pin-${group[0]!.rowId}`
          : `cluster-${group.map((g) => g.rowId).join('_')}`,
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
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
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
      const pin = parsePlacePin(er, activePlaceProp.id, t);
      if (pin) out.push(pin);
    }
    return out;
  }, [activePlaceProp, rows, t]);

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
        locale: {
          'AttributionControl.ToggleAttribution': tRef.current('databases.toggleAttribution'),
          'Map.Title': tRef.current('databases.map'),
        },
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

  const pinsSignature = useMemo(
    () =>
      pins
        .map((p) => `${p.rowId}:${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`)
        .sort()
        .join('|'),
    [pins],
  );

  // Sync clustered markers onto MapLibre GL map (NEVER calls fitBounds on zoom change!)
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
          'flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold shadow-md hover:scale-110 transition cursor-pointer';
        el.style.backgroundColor = 'var(--yesson-accent-bg)';
        el.style.color = 'var(--yesson-accent-fg)';
        el.style.borderColor = 'var(--yesson-bg)';
        el.textContent = String(cluster.pins.length);
        el.title = t('databases.countLocationsClickToZoomIn', { count: cluster.pins.length });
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
          'flex items-center gap-1 rounded-full border-2 px-2 py-0.5 text-[11px] font-medium shadow-md hover:scale-105 transition cursor-pointer';
        el.style.backgroundColor = 'var(--yesson-danger)';
        el.style.color = 'var(--yesson-bg)';
        el.style.borderColor = 'var(--yesson-bg)';
        el.textContent = cfg.showLabels ? `📍 ${pin.title}` : '📍';
        el.title = `${pin.title} (${pin.placeName})`;
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          setSelectedPin(pin);
          map.easeTo({ center: [pin.longitude, pin.latitude], duration: 250 });
        });
      }

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat([cluster.longitude, cluster.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [cfg.showLabels, clusters, webglFallback, t]);

  const fitAllPins = () => {
    const map = mapRef.current;
    if (!map || webglFallback) return;
    if (pins.length === 1) {
      map.jumpTo({ center: [pins[0]!.longitude, pins[0]!.latitude], zoom: 5 });
      setZoom(5);
    } else if (pins.length > 1) {
      const bounds = new maplibregl.LngLatBounds();
      for (const p of pins) {
        bounds.extend([p.longitude, p.latitude]);
      }
      map.fitBounds(bounds, { padding: 48, maxZoom: 10, duration: 0 });
    }
  };

  // Auto-fit bounds ONLY when the set of plotted pins actually changes (fixes zoom snap-back bug!)
  useEffect(() => {
    if (!pinsSignature) return;
    fitAllPins();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinsSignature, webglFallback]);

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
        <MapPin className="h-8 w-8" style={{ color: 'var(--yesson-danger)' }} />
        <div className="text-sm font-semibold">{t('databases.noPlacePropertyYet')}</div>
        <p className="max-w-sm text-xs" style={{ color: 'var(--yesson-text-muted)' }}>
          {t('databases.addAPlacePropertyWithCoordinates')}
        </p>
        <button
          type="button"
          data-testid="map-add-place-prop-btn"
          onClick={onAddPlaceProperty}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium hover:brightness-95 cursor-pointer"
          style={{
            backgroundColor: 'var(--yesson-accent-bg)',
            color: 'var(--yesson-accent-fg)',
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('databases.addPlaceProperty')}</span>
        </button>
      </div>
    );
  }

  return (
    <div data-testid="db-map-view" className="flex flex-col gap-3 p-4">
      {/* Map Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1.5">
            <span style={{ color: 'var(--yesson-text-muted)' }}>{t('databases.location2')}</span>
            <Select
              data-testid="map-place-property-select"
              ariaLabel={t('databases.locationProperty')}
              value={activePlaceProp.id}
              onValueChange={(val) => updateMap({ placePropertyId: val })}
              options={placeProperties.map((p) => ({ value: p.id, label: p.name }))}
              className="h-7"
            />
          </div>
          <label
            className="inline-flex items-center gap-1.5"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Switch
              data-testid="map-cluster-toggle"
              ariaLabel={t('databases.clusterMarkers')}
              checked={cfg.clusterMarkers}
              onCheckedChange={(checked) => updateMap({ clusterMarkers: checked })}
            />
            <Layers className="h-3.5 w-3.5" />
            <span>{t('databases.cluster')}</span>
          </label>
          <label
            className="inline-flex items-center gap-1.5"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            <Switch
              ariaLabel={t('databases.pinLabels')}
              checked={cfg.showLabels}
              onCheckedChange={(checked) => updateMap({ showLabels: checked })}
            />
            <span>{t('databases.labels')}</span>
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            data-testid="map-pin-count"
            className="text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            {t('databases.countPlottedCount2Rows', { count: pins.length, count2: rows.length })}
          </span>
          <span
            data-testid="map-zoom-level"
            className="text-[11px] font-mono"
            style={{ color: 'var(--yesson-text-muted)' }}
          >
            z{zoom}
          </span>
          <Tooltip content={t('databases.fitAllPins')} side="top">
            <button
              type="button"
              data-testid="map-fit-bounds-btn"
              onClick={fitAllPins}
              aria-label={t('databases.fitAllPins')}
              className="rounded-[5px] border p-1 yesson-hover cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <Compass className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
          <Tooltip content={t('graph.zoomIn')} side="top">
            <button
              type="button"
              data-testid="map-zoom-in"
              onClick={handleZoomIn}
              aria-label={t('graph.zoomIn')}
              className="rounded-[5px] border p-1 yesson-hover cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
          <Tooltip content={t('graph.zoomOut')} side="top">
            <button
              type="button"
              data-testid="map-zoom-out"
              onClick={handleZoomOut}
              aria-label={t('graph.zoomOut')}
              className="rounded-[5px] border p-1 yesson-hover cursor-pointer"
              style={{ borderColor: 'var(--yesson-border)' }}
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Map Viewport */}
      <div
        className="relative h-[400px] w-full overflow-hidden rounded-xl border"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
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
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      backgroundColor: 'var(--yesson-accent-bg)',
                      color: 'var(--yesson-accent-fg)',
                      borderColor: 'var(--yesson-bg)',
                    }}
                    onClick={() => setZoom((z) => Math.min(14, z + 3))}
                    className="absolute -translate-x-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold shadow-md hover:scale-110"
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
                  style={{
                    left: `${leftPct}%`,
                    top: `${topPct}%`,
                    backgroundColor: 'var(--yesson-danger)',
                    color: 'var(--yesson-bg)',
                    borderColor: 'var(--yesson-bg)',
                  }}
                  onClick={() => {
                    setSelectedPin(pin);
                  }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 rounded-full border-2 px-2 py-0.5 text-[11px] font-medium shadow-md hover:scale-105"
                >
                  <span>📍</span>
                  {cfg.showLabels && <span>{pin.title}</span>}
                </button>
              );
            })}
            <div
              className="absolute bottom-2 right-2 rounded px-2 py-0.5 text-[10px]"
              style={{
                backgroundColor: 'var(--yesson-bg-elevated)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              © OpenStreetMap · MapLibre GL
            </div>
          </div>
        )}

        {/* Selected Pin Preview Card (decoupled from immediate Side Peek + close ×) */}
        {selectedPin && (
          <div
            data-testid="map-pin-preview"
            className="absolute bottom-3 left-3 z-20 flex items-center gap-3 rounded-[10px] border px-3 py-2 text-xs backdrop-blur"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg-elevated)',
              color: 'var(--yesson-text)',
              boxShadow: 'var(--yesson-shadow-popover)',
            }}
          >
            <MapPin className="h-4 w-4 shrink-0" style={{ color: 'var(--yesson-danger)' }} />
            <div>
              <div className="font-semibold">
                {selectedPin.icon && <span className="mr-1">{selectedPin.icon}</span>}
                {selectedPin.title}
              </div>
              <div className="text-[11px]" style={{ color: 'var(--yesson-text-muted)' }}>
                {selectedPin.placeName} ({selectedPin.latitude.toFixed(3)},{' '}
                {selectedPin.longitude.toFixed(3)})
              </div>
            </div>
            <button
              type="button"
              data-testid="map-pin-preview-open"
              onClick={() => onOpenRow(selectedPin.rowId)}
              className="rounded-[6px] px-2.5 py-1 text-[11px] font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--yesson-accent-bg)',
                color: 'var(--yesson-accent-fg)',
              }}
            >
              {t('inbox.openPage')}
            </button>
            <button
              type="button"
              data-testid="map-pin-preview-close"
              aria-label={t('databases.closePinPreview')}
              onClick={() => setSelectedPin(null)}
              className="rounded p-1 yesson-hover cursor-pointer"
              style={{ color: 'var(--yesson-text-muted)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
