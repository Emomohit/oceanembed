import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { ColormapName } from '../types/ocean';
import {
  colormapCssGradient,
  formatLat,
  formatLon,
  sampleColormap,
  snapToQuarterDegree,
} from '../utils/colormaps';

export interface MapMarker {
  id: string;
  lat: number;
  lon: number;
  label: string;
  sublabel?: string;
}

interface NioLeafletMapProps {
  isDark: boolean;
  selectedLat: number;
  selectedLon: number;
  onSelectPoint?: (lat: number, lon: number) => void;
  colormap: ColormapName;
  gridData?: {
    lat: number[];
    lon: number[];
    values: (number | null)[][];
    min: number;
    max: number;
    units: string;
    label: string;
    u?: (number | null)[][];
    v?: (number | null)[][];
  } | null;
  markers?: MapMarker[];
  heightClass?: string;
  showColorbar?: boolean;
  onExportPngRef?: React.MutableRefObject<(() => void) | null>;
  isLoading?: boolean;
  emptyMessage?: string;
}

export const NioLeafletMap: React.FC<NioLeafletMapProps> = ({
  isDark,
  selectedLat,
  selectedLon,
  onSelectPoint,
  colormap,
  gridData = null,
  markers = [],
  heightClass = 'h-[460px] sm:h-[500px] lg:h-[530px]',
  showColorbar = true,
  onExportPngRef,
  isLoading = false,
  emptyMessage,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayRef = useRef<L.ImageOverlay | null>(null);
  const markerLayerRef = useRef<L.LayerGroup | null>(null);
  const selectedMarkerRef = useRef<L.CircleMarker | null>(null);
  const vectorLayerRef = useRef<L.LayerGroup | null>(null);

  const [hoverCoord, setHoverCoord] = useState<{ lat: number; lon: number; val: number | null } | null>(
    null
  );
  const [tilesLoading, setTilesLoading] = useState(false);
  const [tileError, setTileError] = useState(false);

  // Build offscreen data URL for gridded overlay + PNG snapshot export
  const renderedCanvasUrl = useMemo(() => {
    if (!gridData || gridData.values.length === 0) return null;
    const nLat = gridData.lat.length;
    const nLon = gridData.lon.length;
    const canvas = document.createElement('canvas');
    canvas.width = nLon;
    canvas.height = nLat;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const img = ctx.createImageData(nLon, nLat);
    const range = Math.max(1e-6, gridData.max - gridData.min);

    for (let i = 0; i < nLat; i++) {
      // Flip vertically so north (max lat) is row 0 in image coordinates
      const srcRow = nLat - 1 - i;
      const row = gridData.values[srcRow];
      for (let j = 0; j < nLon; j++) {
        const val = row?.[j];
        const pix = (i * nLon + j) * 4;
        if (val === null || val === undefined || !Number.isFinite(val)) {
          img.data[pix + 3] = 0;
        } else {
          const [r, g, b] = sampleColormap(colormap, (val - gridData.min) / range);
          img.data[pix] = r;
          img.data[pix + 1] = g;
          img.data[pix + 2] = b;
          img.data[pix + 3] = 215;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }, [gridData, colormap]);

  useEffect(() => {
    if (!onExportPngRef) return;
    onExportPngRef.current = () => {
      if (!renderedCanvasUrl) return;
      const a = document.createElement('a');
      a.href = renderedCanvasUrl;
      a.download = `oceanembed_map_${Date.now()}.png`;
      a.click();
    };
  }, [onExportPngRef, renderedCanvasUrl]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const nioBounds = L.latLngBounds([5.0, 45.0], [30.0, 105.0]);
    const map = L.map(containerRef.current, {
      center: [17.5, 75.0],
      zoom: 4,
      minZoom: 3,
      maxZoom: 12,
      maxBounds: L.latLngBounds([-5.0, 35.0], [38.0, 115.0]),
      zoomControl: true,
    });

    map.fitBounds(nioBounds, { padding: [8, 8] });

    // NIO 0.25-deg domain bounding box
    L.rectangle(nioBounds, {
      color: '#0e7490',
      weight: 1.5,
      dashArray: '5 4',
      fill: false,
      interactive: false,
    }).addTo(map);

    // Arabian Sea / Bay of Bengal 77E basin divider
    L.polyline(
      [
        [5.0, 77.0],
        [30.0, 77.0],
      ],
      {
        color: '#64748b',
        weight: 1,
        dashArray: '3 5',
        opacity: 0.7,
        interactive: false,
      }
    ).addTo(map);

    // Subtle basin reference labels
    L.marker([15.5, 63.0], {
      interactive: false,
      icon: L.divIcon({
        className: 'nio-basin-label',
        iconSize: [120, 24],
        iconAnchor: [60, 12],
        html: '<div style="font-family:IBM Plex Mono,monospace;font-size:11px;font-weight:700;letter-spacing:0.08em;color:#0e7490;text-shadow: 0 1px 2px rgba(255,255,255,0.9), 0 0 6px rgba(14,116,144,0.3);text-align:center;">ARABIAN SEA</div>',
      }),
    }).addTo(map);

    L.marker([15.5, 88.5], {
      interactive: false,
      icon: L.divIcon({
        className: 'nio-basin-label',
        iconSize: [120, 24],
        iconAnchor: [60, 12],
        html: '<div style="font-family:IBM Plex Mono,monospace;font-size:11px;font-weight:700;letter-spacing:0.08em;color:#0e7490;text-shadow: 0 1px 2px rgba(255,255,255,0.9), 0 0 6px rgba(14,116,144,0.3);text-align:center;">BAY OF BENGAL</div>',
      }),
    }).addTo(map);

    markerLayerRef.current = L.layerGroup().addTo(map);
    vectorLayerRef.current = L.layerGroup().addTo(map);

    selectedMarkerRef.current = L.circleMarker([selectedLat, selectedLon], {
      radius: 6,
      color: '#f59e0b',
      weight: 2,
      fillColor: '#ffffff',
      fillOpacity: 0.9,
    }).addTo(map);

    mapRef.current = map;

    // Invalidate size and fit bounds cleanly once container layout settles
    const fitNioBounds = () => {
      if (!mapRef.current) return;
      mapRef.current.invalidateSize();
      mapRef.current.fitBounds(nioBounds, { padding: [8, 8] });
    };

    fitNioBounds();
    const t1 = setTimeout(fitNioBounds, 120);
    const t2 = setTimeout(fitNioBounds, 350);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      resizeObserver = new ResizeObserver(() => {
        if (mapRef.current) {
          mapRef.current.invalidateSize();
        }
      });
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Wire click & mousemove handlers cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const handleClick = (e: L.LeafletMouseEvent) => {
      const snappedLat = snapToQuarterDegree(e.latlng.lat, 5.0, 30.0);
      const snappedLon = snapToQuarterDegree(e.latlng.lng, 45.0, 105.0);
      onSelectPoint?.(snappedLat, snappedLon);
    };

    const handleMove = (e: L.LeafletMouseEvent) => {
      const lat = e.latlng.lat;
      const lon = e.latlng.lng;
      if (lat < 5 || lat > 30 || lon < 45 || lon > 105) {
        setHoverCoord(null);
        return;
      }
      let val: number | null = null;
      if (gridData && gridData.lat.length > 0 && gridData.lon.length > 0) {
        const i = Math.min(
          gridData.lat.length - 1,
          Math.max(0, Math.round((lat - gridData.lat[0]) / 0.25))
        );
        const j = Math.min(
          gridData.lon.length - 1,
          Math.max(0, Math.round((lon - gridData.lon[0]) / 0.25))
        );
        const raw = gridData.values[i]?.[j];
        val = raw !== undefined && raw !== null ? raw : null;
      }
      setHoverCoord({ lat, lon, val });
    };

    map.on('click', handleClick);
    map.on('mousemove', handleMove);
    return () => {
      map.off('click', handleClick);
      map.off('mousemove', handleMove);
    };
  }, [onSelectPoint, gridData]);

  // Basemap tiles using reliable public OpenStreetMap standard tiles (no API key required)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const tileUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

    const tileLayer = L.tileLayer(tileUrl, {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
      subdomains: ['a', 'b', 'c'],
      maxZoom: 19,
    });

    tileLayer.on('loading', () => {
      setTilesLoading(true);
    });

    tileLayer.on('load', () => {
      setTilesLoading(false);
      setTileError(false);
    });

    tileLayer.on('tileerror', (err) => {
      console.warn('OpenStreetMap tile loading error:', err);
      setTileError(true);
      setTilesLoading(false);
    });

    tileLayer.addTo(map);
    tileLayerRef.current = tileLayer;

    return () => {
      if (tileLayerRef.current && map) {
        map.removeLayer(tileLayerRef.current);
        tileLayerRef.current = null;
      }
    };
  }, []);

  // Update selected crosshair marker
  useEffect(() => {
    if (selectedMarkerRef.current) {
      selectedMarkerRef.current.setLatLng([selectedLat, selectedLon]);
    }
  }, [selectedLat, selectedLon]);

  // Update gridded image overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (overlayRef.current) {
      map.removeLayer(overlayRef.current);
      overlayRef.current = null;
    }
    if (renderedCanvasUrl) {
      overlayRef.current = L.imageOverlay(
        renderedCanvasUrl,
        L.latLngBounds([5.0, 45.0], [30.0, 105.0]),
        { opacity: 0.85, interactive: false }
      ).addTo(map);
    }
  }, [renderedCanvasUrl]);

  // Update vector arrows (currents / winds)
  useEffect(() => {
    const group = vectorLayerRef.current;
    if (!group) return;
    group.clearLayers();
    if (!gridData?.u || !gridData?.v) return;

    const stride = 6; // every 1.5° for clean legibility
    for (let i = 0; i < gridData.lat.length; i += stride) {
      for (let j = 0; j < gridData.lon.length; j += stride) {
        const uVal = gridData.u[i]?.[j];
        const vVal = gridData.v[i]?.[j];
        if (uVal === null || vVal === null || uVal === undefined || vVal === undefined) continue;
        const speed = Math.hypot(uVal, vVal);
        if (speed < 1e-4) continue;
        const scale = Math.min(1.6, 0.7 / Math.max(0.1, gridData.max));
        const lat0 = gridData.lat[i];
        const lon0 = gridData.lon[j];
        const lat1 = lat0 + vVal * scale;
        const lon1 = lon0 + uVal * scale;
        L.polyline(
          [
            [lat0, lon0],
            [lat1, lon1],
          ],
          {
            color: isDark ? '#38bdf8' : '#0284c7',
            weight: 1.5,
            opacity: 0.85,
            interactive: false,
          }
        ).addTo(group);
        L.circleMarker([lat1, lon1], {
          radius: 1.5,
          color: isDark ? '#38bdf8' : '#0284c7',
          fillColor: isDark ? '#38bdf8' : '#0284c7',
          fillOpacity: 1,
          interactive: false,
        }).addTo(group);
      }
    }
  }, [gridData, isDark]);

  // Update ARGO markers
  useEffect(() => {
    const group = markerLayerRef.current;
    if (!group) return;
    group.clearLayers();
    for (const m of markers) {
      const marker = L.circleMarker([m.lat, m.lon], {
        radius: 4.5,
        color: '#0e7490',
        weight: 1.5,
        fillColor: '#22d3ee',
        fillOpacity: 0.85,
      });
      marker.bindTooltip(
        `<div style="font-family:IBM Plex Mono,monospace;font-size:11px;"><strong>${m.label}</strong>${m.sublabel ? `<br/>${m.sublabel}` : ''
        }</div>`,
        { direction: 'top' }
      );
      marker.on('click', () => {
        onSelectPoint?.(snapToQuarterDegree(m.lat, 5, 30), snapToQuarterDegree(m.lon, 45, 105));
      });
      marker.addTo(group);
    }
  }, [markers, onSelectPoint]);

  return (
    <div className="relative w-full rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#09131D]">
      <div ref={containerRef} className={`w-full ${heightClass} cursor-crosshair`} />

      {/* Loading state indicator */}
      {isLoading && (
        <div className="pointer-events-none absolute inset-0 z-[400] flex items-center justify-center bg-slate-900/20 backdrop-blur-[1px]">
          <div className="px-3 py-1.5 rounded-md border border-teal-500/30 bg-white/95 dark:bg-[#0B1420]/95 text-xs font-mono text-teal-800 dark:text-teal-300 shadow-md flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-teal-500 animate-ping" />
            Loading raster data...
          </div>
        </div>
      )}

      {/* Empty / placeholder state */}
      {!isLoading && !gridData && (
        <div className="pointer-events-none absolute inset-0 z-[300] flex items-center justify-center">
          <div className="px-3.5 py-2 rounded-md border border-slate-300 dark:border-slate-700 bg-white/90 dark:bg-[#0B1420]/90 text-xs text-slate-600 dark:text-slate-400 font-mono shadow-sm">
            {emptyMessage || 'Select a variable layer or date to view raster field'}
          </div>
        </div>
      )}

      {/* Basemap tile status indicator */}
      {tilesLoading && (
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-[#0B1420]/90 text-[10px] font-mono text-slate-500 dark:text-slate-400">
          Loading basemap tiles...
        </div>
      )}
      {tileError && (
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] px-2 py-1 rounded border border-amber-300 dark:border-amber-700 bg-amber-50/95 dark:bg-amber-950/95 text-[10px] font-mono text-amber-700 dark:text-amber-300">
          Basemap tiles delayed — raster data active
        </div>
      )}

      {/* Quick View Controls */}
      <div className="absolute top-2.5 left-12 z-[400] flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            if (mapRef.current) {
              const bounds = L.latLngBounds([5.0, 45.0], [30.0, 105.0]);
              mapRef.current.invalidateSize();
              mapRef.current.fitBounds(bounds, { padding: [8, 8] });
            }
          }}
          className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#0B1420]/95 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shadow-xs transition-colors flex items-center gap-1"
          title="Reset map view to North Indian Ocean (5°N–30°N, 45°E–105°E)"
        >
          <span>Reset NIO View</span>
        </button>
      </div>

      {/* Corner Coordinate HUD */}
      <div className="pointer-events-none absolute top-2.5 right-2.5 z-[400] px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-[#0B1420]/90 text-[11px] font-mono tabular-nums text-slate-800 dark:text-slate-200">
        {hoverCoord ? (
          <span>
            {formatLat(hoverCoord.lat)} · {formatLon(hoverCoord.lon)}
            {hoverCoord.val !== null && gridData
              ? ` · ${hoverCoord.val.toFixed(2)} ${gridData.units}`
              : ''}
          </span>
        ) : (
          <span>
            Selected: {formatLat(selectedLat)} · {formatLon(selectedLon)}
          </span>
        )}
      </div>

      {/* Calibrated Colorbar */}
      {showColorbar && (
        <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
            {gridData ? `${gridData.label} (${gridData.units})` : 'North Indian Ocean 0.25° Grid (Click map to probe cell)'}
          </div>
          <div className="flex items-center gap-2 min-w-[220px]">
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {gridData ? gridData.min.toFixed(2) : '—'}
            </span>
            <div
              className="h-2.5 flex-1 rounded-sm border border-slate-300 dark:border-slate-700"
              style={{ background: colormapCssGradient(colormap) }}
            />
            <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {gridData ? gridData.max.toFixed(2) : '—'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
