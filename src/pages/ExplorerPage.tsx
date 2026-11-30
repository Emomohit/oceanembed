import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, Camera } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { NioLeafletMap, type MapMarker } from '../components/NioLeafletMap';
import { PendingIngestionNotice } from '../components/PendingIngestionNotice';
import { api } from '../services/api';
import type {
  ArgoProfile,
  ColormapName,
  DataStatusResponse,
  ExplorerVariable,
  PageId,
  ProfileResponse,
  ReconstructResponse,
  SectionResponse,
  SurfaceResponse,
} from '../types/ocean';
import { formatLat, formatLon, sampleColormap } from '../utils/colormaps';

interface ExplorerPageProps {
  isDark: boolean;
  dataStatus: DataStatusResponse | null;
  onNavigate: (page: PageId) => void;
}

const SAMPLE_DATES = ['2020-01-01', '2020-01-02', '2020-01-03', '2020-01-04', '2020-01-05'];
const TARGET_DEPTHS = [0, 5, 10, 20, 30, 50, 75, 100, 125, 150, 200, 300, 500, 700, 1000];

const LAYER_OPTIONS: Array<{ id: ExplorerVariable; label: string; units: string }> = [
  { id: 'reconstructed', label: 'Reconstructed Temp', units: '°C' },
  { id: 'sst', label: 'SST (Surface Temp)', units: '°C' },
  { id: 'sss', label: 'SSS (Salinity)', units: 'PSU' },
  { id: 'ssh', label: 'SLA (Sea Level Anom.)', units: 'm' },
  { id: 'cur', label: 'Surface Currents U/V', units: 'm/s' },
  { id: 'wind', label: 'Surface Winds U/V', units: 'm/s' },
];

export const ExplorerPage: React.FC<ExplorerPageProps> = ({ isDark, dataStatus, onNavigate }) => {
  const [dateIdx, setDateIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [layer, setLayer] = useState<ExplorerVariable>('reconstructed');
  const [depthIdx, setDepthIdx] = useState(5); // default 50 m
  const [colormap, setColormap] = useState<ColormapName>('turbo');
  const [selectedPoint, setSelectedPoint] = useState<{ lat: number; lon: number }>({
    lat: 15.125,
    lon: 68.125,
  });
  const [sectionAxis, setSectionAxis] = useState<'lat' | 'lon'>('lat');

  const [surfaceData, setSurfaceData] = useState<SurfaceResponse | null>(null);
  const [reconstructData, setReconstructData] = useState<ReconstructResponse | null>(null);
  const [profileData, setProfileData] = useState<ProfileResponse | null>(null);
  const [sectionData, setSectionData] = useState<SectionResponse | null>(null);
  const [argoList, setArgoList] = useState<ArgoProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);

  const exportPngRef = useRef<(() => void) | null>(null);
  const activeDate = SAMPLE_DATES[dateIdx];
  const activeDepth = TARGET_DEPTHS[depthIdx];
  const isHarmonizedReady = Boolean(dataStatus?.processed_ready);
  const isReconstructReady = Boolean(isHarmonizedReady && dataStatus?.weights_ready);

  // Play over dates timer
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setDateIdx((prev) => (prev + 1) % SAMPLE_DATES.length);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

  // Fetch map layer when ready
  useEffect(() => {
    let cancelled = false;
    if (!isHarmonizedReady) {
      setSurfaceData(null);
      setReconstructData(null);
      setProfileData(null);
      setSectionData(null);
      setArgoList([]);
      setPendingMessage(
        'Awaiting real NetCDF ingestion into /data and harmonization before rendering satellite layers or temperature fields.'
      );
      return;
    }

    const load = async () => {
      setLoading(true);
      setPendingMessage(null);
      if (layer === 'reconstructed') {
        if (!isReconstructReady) {
          setReconstructData(null);
          setPendingMessage(
            'OceanEmbed model weights not yet generated. Ingest data and train model to unlock reconstructed 3D temperatures. You can inspect real surface satellite layers (SST, SSS, SLA, Currents, Winds) above.'
          );
        } else {
          const res = await api.reconstruct(activeDate, activeDepth);
          if (!cancelled) {
            if (res.ok) setReconstructData(res.data);
            else setPendingMessage(res.error);
          }
        }
      } else {
        const res = await api.getSurface(activeDate, layer);
        if (!cancelled) {
          if (res.ok) setSurfaceData(res.data);
          else setPendingMessage(res.error);
        }
      }

      const argoRes = await api.getArgo(activeDate);
      if (!cancelled && argoRes.ok) {
        setArgoList(argoRes.data.profiles);
      }
      if (!cancelled) setLoading(false);
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [activeDate, activeDepth, layer, isHarmonizedReady, isReconstructReady]);

  // Fetch point profile & cross-section when point/date changes and model is ready
  useEffect(() => {
    if (!isReconstructReady) {
      setProfileData(null);
      setSectionData(null);
      return;
    }
    let cancelled = false;

    const loadPointData = async () => {
      const [profRes, secRes] = await Promise.all([
        api.getProfile(selectedPoint.lat, selectedPoint.lon, activeDate),
        api.getSection(
          activeDate,
          sectionAxis === 'lat' ? { lat: selectedPoint.lat } : { lon: selectedPoint.lon }
        ),
      ]);
      if (!cancelled) {
        if (profRes.ok) setProfileData(profRes.data);
        if (secRes.ok) setSectionData(secRes.data);
      }
    };

    loadPointData();
    return () => {
      cancelled = true;
    };
  }, [activeDate, selectedPoint, sectionAxis, isReconstructReady]);

  const mapGridData = useMemo(() => {
    if (layer === 'reconstructed' && reconstructData) {
      return {
        lat: reconstructData.lat,
        lon: reconstructData.lon,
        values: reconstructData.values,
        min: reconstructData.min,
        max: reconstructData.max,
        units: reconstructData.units,
        label: `Reconstructed Temperature @ ${reconstructData.depth_m} m`,
      };
    }
    if (layer !== 'reconstructed' && surfaceData) {
      const info = LAYER_OPTIONS.find((o) => o.id === layer);
      return {
        lat: surfaceData.lat,
        lon: surfaceData.lon,
        values: surfaceData.values,
        min: surfaceData.min,
        max: surfaceData.max,
        units: surfaceData.units,
        label: info?.label ?? layer.toUpperCase(),
        u: surfaceData.u,
        v: surfaceData.v,
      };
    }
    return null;
  }, [layer, reconstructData, surfaceData]);

  const argoMarkers: MapMarker[] = useMemo(
    () =>
      argoList.map((a) => ({
        id: a.id,
        lat: a.lat,
        lon: a.lon,
        label: `ARGO ${a.id}`,
        sublabel: `${a.date} · ${a.n_obs} obs`,
      })),
    [argoList]
  );

  const profileChartData = useMemo(() => {
    if (!profileData) return [];
    return profileData.depths_m.map((depth_m, i) => ({
      depth_m,
      reconstructed: profileData.reconstructed_c[i],
      glorys: profileData.glorys_c[i],
      argo: profileData.argo ? profileData.argo.temp_c[i] : null,
    }));
  }, [profileData]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            Subsurface Temperature Explorer
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Inspect surface satellite inputs, reconstructed 15-level ocean temperature, vertical
            profiles, and zonal/meridional cross-sections across 5°–30°N, 45°–105°E.
          </p>
        </div>
        {mapGridData && (
          <button
            type="button"
            onClick={() => exportPngRef.current?.()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1622] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer self-start"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Save Map PNG</span>
          </button>
        )}
      </div>

      {/* Asymmetric Split Console */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Parameter Column */}
        <aside className="lg:col-span-4 xl:col-span-3 space-y-5 p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622]">
          {/* Date Picker + Play */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Sample Date
              </label>
              <button
                type="button"
                onClick={() => setIsPlaying((p) => !p)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {SAMPLE_DATES.map((d, idx) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setDateIdx(idx);
                  }}
                  className={`py-1.5 px-1 rounded text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${dateIdx === idx
                      ? 'bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950 font-semibold'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                >
                  {d.slice(5)}
                </button>
              ))}
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              Active: {activeDate}
            </div>
          </div>

          {/* Input Layer Switcher */}
          <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Layer Variable
            </div>
            <div className="space-y-1">
              {LAYER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLayer(opt.id)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${layer === opt.id
                      ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-800 dark:text-teal-300 border border-teal-300 dark:border-teal-700'
                      : 'text-slate-700 dark:text-slate-300 border border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60'
                    }`}
                >
                  <span>{opt.label}</span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {opt.units}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* 15-Step Depth Slider */}
          <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <label
                htmlFor="depth-slider"
                className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400"
              >
                Depth Level ({depthIdx + 1}/15)
              </label>
              <span className="text-sm font-mono font-semibold tabular-nums text-teal-700 dark:text-teal-400">
                {activeDepth} m
              </span>
            </div>
            <input
              id="depth-slider"
              type="range"
              min={0}
              max={TARGET_DEPTHS.length - 1}
              step={1}
              value={depthIdx}
              disabled={layer !== 'reconstructed'}
              onChange={(e) => setDepthIdx(Number(e.target.value))}
              className="w-full accent-teal-700 dark:accent-teal-400 cursor-pointer disabled:opacity-40"
            />
            <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>0 m</span>
              <span>100 m</span>
              <span>300 m</span>
              <span>1000 m</span>
            </div>
            {layer !== 'reconstructed' && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Depth slider applies to Reconstructed Temperature. Surface satellite layers show 0 m.
              </p>
            )}
          </div>

          {/* Colormap Toggle */}
          <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Colormap
            </div>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-md bg-slate-100 dark:bg-slate-800">
              {(['turbo', 'RdYlBu_r'] as ColormapName[]).map((cm) => (
                <button
                  key={cm}
                  type="button"
                  onClick={() => setColormap(cm)}
                  className={`py-1.5 text-xs font-mono rounded transition-colors cursor-pointer ${colormap === cm
                      ? 'bg-white dark:bg-[#0D1622] text-slate-900 dark:text-white shadow-xs font-semibold'
                      : 'text-slate-600 dark:text-slate-400'
                    }`}
                >
                  {cm}
                </button>
              ))}
            </div>
          </div>

          {/* Selected Grid Probe */}
          <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Selected Grid Cell
            </div>
            <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
              {formatLat(selectedPoint.lat)} · {formatLon(selectedPoint.lon)}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              Basin: {selectedPoint.lon < 77 ? 'Arabian Sea' : 'Bay of Bengal'}
            </div>
          </div>
        </aside>

        {/* Main Viewport Stage */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-6">
          {pendingMessage && (
            <PendingIngestionNotice
              title="Surface & Subsurface Fields Awaiting NetCDF Ingestion"
              description={pendingMessage}
              dataStatus={dataStatus}
              onGoToData={onNavigate}
              compact
            />
          )}

          <div className="relative">
            {loading && (
              <div className="absolute inset-0 z-[500] bg-white/60 dark:bg-[#070D14]/60 flex items-center justify-center rounded-lg">
                <div className="px-4 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1622] text-xs font-mono">
                  Loading gridded slice...
                </div>
              </div>
            )}
            <NioLeafletMap
              isDark={isDark}
              selectedLat={selectedPoint.lat}
              selectedLon={selectedPoint.lon}
              onSelectPoint={(lat, lon) => setSelectedPoint({ lat, lon })}
              colormap={colormap}
              gridData={mapGridData}
              markers={argoMarkers}
              heightClass="h-[460px] sm:h-[500px] lg:h-[530px]"
              onExportPngRef={exportPngRef}
              isLoading={loading}
              emptyMessage={
                layer === 'reconstructed' && !isReconstructReady
                  ? 'Model weights pending. Select a surface layer (SST, SSS, SLA, Currents, Winds) to view satellite observations.'
                  : 'Select a layer to display raster field.'
              }
            />
          </div>

          {/* Bottom Chart Pair: Vertical Profile + Cross-Section Transect */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Vertical Profile */}
            <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Vertical Temperature Profile
                  </h2>
                  <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {formatLat(selectedPoint.lat)}, {formatLon(selectedPoint.lon)} · {activeDate}
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  0–1000 m (°C)
                </span>
              </div>

              {profileChartData.length > 0 ? (
                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={profileChartData}
                      layout="vertical"
                      margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#1e293b' : '#e2e8f0'} />
                      <XAxis
                        type="number"
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 11 }}
                        unit="°C"
                      />
                      <YAxis
                        type="number"
                        dataKey="depth_m"
                        reversed
                        domain={[0, 1000]}
                        ticks={[0, 100, 200, 300, 500, 700, 1000]}
                        tick={{ fontSize: 11 }}
                        unit="m"
                      />
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Line
                        type="monotone"
                        dataKey="reconstructed"
                        name="OceanEmbed (°C)"
                        stroke="#06b6d4"
                        strokeWidth={2}
                        dot={{ r: 2.5 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="glorys"
                        name="GLORYS12V1 (°C)"
                        stroke="#f59e0b"
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="argo"
                        name="ARGO In-Situ (°C)"
                        stroke="#10b981"
                        strokeWidth={0}
                        dot={{ r: 4 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-[260px] rounded border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center p-6 text-center">
                  <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Vertical Profile Awaiting Ingestion
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                    Reconstructed, GLORYS12V1, and matched ARGO temperatures across the 15 target
                    depths (0–1000 m) will plot here once NetCDF files are ingested.
                  </div>
                </div>
              )}
            </div>

            {/* Cross-Section Transect */}
            <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                    Subsurface Cross-Section
                  </h2>
                  <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {sectionAxis === 'lat'
                      ? `Zonal slice @ ${formatLat(selectedPoint.lat)}`
                      : `Meridional slice @ ${formatLon(selectedPoint.lon)}`}
                  </p>
                </div>

                <div className="flex items-center gap-1 p-0.5 rounded bg-slate-100 dark:bg-slate-800 text-xs">
                  <button
                    type="button"
                    onClick={() => setSectionAxis('lat')}
                    className={`px-2.5 py-1 rounded cursor-pointer ${sectionAxis === 'lat'
                        ? 'bg-white dark:bg-[#0D1622] font-semibold text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                      }`}
                  >
                    Fixed Lat
                  </button>
                  <button
                    type="button"
                    onClick={() => setSectionAxis('lon')}
                    className={`px-2.5 py-1 rounded cursor-pointer ${sectionAxis === 'lon'
                        ? 'bg-white dark:bg-[#0D1622] font-semibold text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400'
                      }`}
                  >
                    Fixed Lon
                  </button>
                </div>
              </div>

              {sectionData ? (
                <SectionHeatmapCanvas section={sectionData} colormap={colormap} />
              ) : (
                <div className="h-[260px] rounded border border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center p-6 text-center">
                  <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    Depth × Coordinate Heatmap Awaiting Ingestion
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
                    15-level temperature transect along{' '}
                    {sectionAxis === 'lat' ? formatLat(selectedPoint.lat) : formatLon(selectedPoint.lon)}{' '}
                    will render here once reconstruction arrays are generated.
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const SectionHeatmapCanvas: React.FC<{
  section: SectionResponse;
  colormap: ColormapName;
}> = ({ section, colormap }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rows = section.depths_m.length;
    const cols = section.coords.length;
    canvas.width = cols;
    canvas.height = rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const flat = section.values.flat().filter((v): v is number => v !== null && Number.isFinite(v));
    const minV = flat.length ? Math.min(...flat) : 4;
    const maxV = flat.length ? Math.max(...flat) : 30;
    const range = Math.max(1e-6, maxV - minV);

    const img = ctx.createImageData(cols, rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const val = section.values[r]?.[c];
        const pix = (r * cols + c) * 4;
        if (val === null || val === undefined || !Number.isFinite(val)) {
          img.data[pix] = 30;
          img.data[pix + 1] = 41;
          img.data[pix + 2] = 59;
          img.data[pix + 3] = 255;
        } else {
          const [R, G, B] = sampleColormap(colormap, (val - minV) / range);
          img.data[pix] = R;
          img.data[pix + 1] = G;
          img.data[pix + 2] = B;
          img.data[pix + 3] = 255;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [section, colormap]);

  return (
    <div className="space-y-2">
      <canvas
        ref={canvasRef}
        className="w-full h-[230px] rounded border border-slate-200 dark:border-slate-800"
        style={{ imageRendering: 'pixelated' }}
      />
      <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
        <span>
          {section.coords[0]}°{section.axis === 'lon' ? 'E' : 'N'}
        </span>
        <span>Depths: 0 m (top) → 1000 m (bottom)</span>
        <span>
          {section.coords[section.coords.length - 1]}°{section.axis === 'lon' ? 'E' : 'N'}
        </span>
      </div>
    </div>
  );
};
