import React, { useState } from 'react';
import { ArrowRight, Compass, Database, Layers } from 'lucide-react';
import type { DataStatusResponse, PageId } from '../types/ocean';
import heroImg from '../assets/images/oceanembed_hero_section_1794671549793.jpg';

interface LandingPageProps {
  onNavigate: (page: PageId) => void;
  dataStatus: DataStatusResponse | null;
}

const HERO_IMAGE_SRC = heroImg;

export const LandingPage: React.FC<LandingPageProps> = ({ onNavigate, dataStatus }) => {
  const [imgError, setImgError] = useState(false);

  const presentCount = dataStatus?.present_count ?? 0;
  const requiredCount = dataStatus?.required_count ?? 8;
  const isReady = Boolean(dataStatus?.processed_ready && dataStatus?.weights_ready);

  return (
    <div className="space-y-10">
      {/* Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-between space-y-6 py-2">
          <div className="space-y-4">
            <div className="text-xs font-mono tracking-wide text-teal-700 dark:text-teal-400">
              PS SIH26066 · MoES / INCOIS · North Indian Ocean
            </div>
            <h1
              className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-950 dark:text-white leading-[1.1]"
              style={{ textWrap: 'balance' }}
            >
              See beneath the surface.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              OceanEmbed reconstructs three-dimensional subsurface ocean temperature across 15 depth
              levels (0 to 1000 m) on a 0.25° North Indian Ocean grid (5°–30°N, 45°–105°E) using
              only satellite surface observations.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('explorer')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-sm font-semibold bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400 transition-colors cursor-pointer"
            >
              <span>Open Explorer</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('data')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-sm font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1622] text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Database className="w-4 h-4" />
              <span>Inspect & Upload NetCDF</span>
            </button>
          </div>
        </div>

        {/* Hero Visual Panel */}
        <div className="lg:col-span-6 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] flex flex-col">
          {!imgError ? (
            <img
              src={HERO_IMAGE_SRC}
              alt="North Indian Ocean satellite-to-abyssal thermal cross section from 0 m to 1000 m depth"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-full h-full min-h-[260px] max-h-[380px] object-cover"
            />
          ) : (
            <div className="w-full h-full min-h-[280px] flex flex-col items-center justify-center p-8 bg-gradient-to-b from-teal-950 to-slate-950 text-slate-200">
              <Compass className="w-10 h-10 text-teal-400 mb-3" />
              <div className="font-display text-sm font-semibold">
                North Indian Ocean 0–1000 m Thermal Column
              </div>
              <div className="text-xs font-mono text-slate-400 mt-1">
                5°–30°N · 45°–105°E · 0.25° Resolution
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Full-width 4-column specification strip directly below hero */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622]">
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">GRID GEOMETRY</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-950 dark:text-white">
            100 × 240
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            0.25° resolution · 5°–30°N, 45°–105°E
          </div>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622]">
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">TARGET DEPTHS</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-950 dark:text-white">
            15 levels
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            0 m to 1000 m vertical column
          </div>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622]">
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">SAMPLE WINDOW</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-950 dark:text-white">
            5 days
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            2020-01-01 to 2020-01-05
          </div>
        </div>

        <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622]">
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
            INGESTION STATUS
          </div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-slate-950 dark:text-white">
            {presentCount === 0 && isReady ? 'Ready' : `${presentCount} / ${requiredCount}`}
          </div>
          <div className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            {isReady ? 'Harmonized & weights loaded' : 'Pending NetCDF files in /data'}
          </div>
        </div>
      </section>

      {/* Three Scientific Pillars */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-2">
          <div className="flex items-center gap-2 text-xs font-mono text-teal-700 dark:text-teal-400">
            <Layers className="w-4 h-4" />
            <span>01. Satellite Surface Inputs</span>
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Multi-sensor harmonization
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Surface temperature (SST), salinity (SSS), sea level anomaly (SLA), currents (u/v),
            and winds (u/v) are area-mean regridded onto the canonical 0.25° SSH grid with a shared
            GLORYS land mask.
          </p>
        </div>

        <div className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-2">
          <div className="flex items-center gap-2 text-xs font-mono text-teal-700 dark:text-teal-400">
            <Compass className="w-4 h-4" />
            <span>02. CBAM + FiLM Architecture</span>
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Depth-aware spatial embedding
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Parallel 3×3, 5×5, and 7×7 convolutions feed residual CBAM attention blocks and a U-Net
            decoder conditioned via FiLM depth embeddings to infer all 15 depth levels simultaneously.
          </p>
        </div>

        <div className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-2">
          <div className="flex items-center gap-2 text-xs font-mono text-teal-700 dark:text-teal-400">
            <Database className="w-4 h-4" />
            <span>03. Independent Argo Check</span>
          </div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Strict held-out validation
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            In-situ Argo profiles are never used during training. Metrics are computed strictly from
            evaluated GLORYS and Argo matchups and compared against a per-depth linear baseline.
          </p>
        </div>
      </section>
    </div>
  );
};
