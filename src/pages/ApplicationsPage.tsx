import React, { useEffect, useState } from 'react';
import { NioLeafletMap } from '../components/NioLeafletMap';
import { PendingIngestionNotice } from '../components/PendingIngestionNotice';
import { api } from '../services/api';
import type { ColormapName, DataStatusResponse, PageId, ReconstructResponse } from '../types/ocean';

interface ApplicationsPageProps {
  isDark: boolean;
  dataStatus: DataStatusResponse | null;
  onNavigate: (page: PageId) => void;
}

const SAMPLE_DATES = ['2020-01-01', '2020-01-02', '2020-01-03', '2020-01-04', '2020-01-05'];

function minMax2d(grid: (number | null)[][]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const row of grid) {
    for (const v of row) {
      if (v !== null && Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  return min === Infinity ? { min: 0, max: 1 } : { min, max };
}

export const ApplicationsPage: React.FC<ApplicationsPageProps> = ({
  isDark,
  dataStatus,
  onNavigate,
}) => {
  const [date, setDate] = useState(SAMPLE_DATES[0]);
  const [product, setProduct] = useState<'d26' | 'ohc'>('d26');
  const [colormap, setColormap] = useState<ColormapName>('turbo');
  const [selectedPoint, setSelectedPoint] = useState({ lat: 14.125, lon: 84.125 });
  const [recData, setRecData] = useState<ReconstructResponse | null>(null);

  const isDataReady = Boolean(dataStatus?.processed_ready && dataStatus?.weights_ready);

  useEffect(() => {
    if (!isDataReady) {
      setRecData(null);
      return;
    }
    let cancelled = false;
    api.reconstruct(date, 0).then((res) => {
      if (!cancelled && res.ok) setRecData(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [date, isDataReady]);

  const activeGrid = recData
    ? (() => {
        const values = product === 'd26' ? recData.d26_m : recData.ohc_kj_cm2;
        const { min, max } = minMax2d(values);
        return {
          lat: recData.lat,
          lon: recData.lon,
          values,
          min,
          max,
          units: product === 'd26' ? 'm' : 'kJ/cm²',
          label:
            product === 'd26'
              ? '26°C Isotherm Depth (D26)'
              : 'Upper-Ocean Heat Content (0–300 m)',
        };
      })()
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            Oceanographic Applications
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Derived thermal diagnostics computed directly from OceanEmbed's reconstructed 15-level
            temperature profiles.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="px-3 py-1.5 rounded-md text-xs font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1622]"
          >
            {SAMPLE_DATES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <div className="flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-xs">
            <button
              type="button"
              onClick={() => setProduct('d26')}
              className={`px-3 py-1.5 rounded cursor-pointer ${
                product === 'd26'
                  ? 'bg-white dark:bg-[#0D1622] font-semibold text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              26°C Isotherm Depth (D26)
            </button>
            <button
              type="button"
              onClick={() => setProduct('ohc')}
              className={`px-3 py-1.5 rounded cursor-pointer ${
                product === 'ohc'
                  ? 'bg-white dark:bg-[#0D1622] font-semibold text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Upper-Ocean Heat Content (0–300 m)
            </button>
          </div>

          <button
            type="button"
            onClick={() => setColormap((c) => (c === 'turbo' ? 'RdYlBu_r' : 'turbo'))}
            className="px-3 py-1.5 rounded-md text-xs font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1622] cursor-pointer"
          >
            {colormap}
          </button>
        </div>
      </div>

      {!isDataReady && (
        <PendingIngestionNotice
          title="Derived D26 & OHC Maps Awaiting Reconstruction"
          description="26°C Isotherm Depth and 0–300 m Upper-Ocean Heat Content are integrated directly from the 15-depth reconstructed profile. Ingest the NetCDF datasets to render these fields."
          dataStatus={dataStatus}
          onGoToData={onNavigate}
          compact
        />
      )}

      <NioLeafletMap
        isDark={isDark}
        selectedLat={selectedPoint.lat}
        selectedLon={selectedPoint.lon}
        onSelectPoint={(lat, lon) => setSelectedPoint({ lat, lon })}
        colormap={colormap}
        gridData={activeGrid}
        heightClass="h-[390px]"
      />

      {/* Explanatory Scientific Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-2">
          <div className="text-xs font-mono text-teal-700 dark:text-teal-400">
            01. THERMAL EXTREMES
          </div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Subsurface Marine Heatwaves
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Surface-only SST satellites often miss subsurface warm anomalies trapped below shallow
            freshwater barrier layers in the Bay of Bengal. Reconstructed 50–200 m profiles reveal
            vertical heat persistence relevant to coral and demersal ecosystems.
          </p>
        </div>

        <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-2">
          <div className="text-xs font-mono text-teal-700 dark:text-teal-400">
            02. CYCLONE ENERGETICS
          </div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Tropical Cyclone Heat Potential
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Integrating excess temperature above the 26°C isotherm from the surface to D26 (capped
            at 300 m) quantifies upper-ocean thermal energy available to sustain tropical cyclone
            rapid intensification before storm-induced vertical mixing cools the sea surface.
          </p>
        </div>

        <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-2">
          <div className="text-xs font-mono text-teal-700 dark:text-teal-400">
            03. LIVING MARINE RESOURCES
          </div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Pelagic Fisheries Habitat
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Thermocline depth (e.g., 20°C and 26°C isotherms) shapes vertical habitat compression
            for tuna and billfish across Arabian Sea upwelling zones and Bay of Bengal eddies,
            supporting Potential Fishing Zone advisories.
          </p>
        </div>
      </section>
    </div>
  );
};
