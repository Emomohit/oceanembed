import React, { useState } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';
import type { DataStatusResponse, PageId } from '../types/ocean';

interface LayoutProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  dataStatus: DataStatusResponse | null;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: PageId; label: string }> = [
  { id: 'explorer', label: 'Explorer' },
  { id: 'validation', label: 'Validation' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'applications', label: 'Applications' },
  { id: 'data', label: 'Data & Pipeline' },
];

export const Layout: React.FC<LayoutProps> = ({
  activePage,
  onNavigate,
  isDark,
  onToggleTheme,
  dataStatus,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const presentCount = dataStatus?.present_count ?? 0;
  const requiredCount = dataStatus?.required_count ?? 8;
  const isReady = Boolean(dataStatus?.processed_ready && dataStatus?.weights_ready);

  const handleNav = (page: PageId) => {
    onNavigate(page);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-[#070D14] dark:text-slate-100 transition-colors duration-200">
      {/* Persistent Honesty Banner */}
      <div
        role="note"
        className="w-full bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800/70 px-4 py-1.5 text-center text-xs font-medium text-amber-900 dark:text-amber-200"
      >
        Prototype on sample data: 1-5 Jan 2020. Metrics demonstrate the pipeline, not operational skill.
      </div>

      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B1420]/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => handleNav('landing')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 hover:text-teal-700 dark:hover:text-teal-400 transition-colors cursor-pointer"
          >
            OceanEmbed
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            {NAV_ITEMS.map((item) => {
              const active = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-teal-700 dark:border-teal-400 text-slate-950 dark:text-white'
                      : 'border-transparent hover:text-slate-950 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action + mobile menu trigger */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => handleNav('export')}
              className={`hidden md:inline-flex items-center px-4 py-2 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activePage === 'export'
                  ? 'bg-teal-800 text-white dark:bg-teal-500 dark:text-slate-950'
                  : 'bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400'
              }`}
            >
              Export Data
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile navigation drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1420] px-4 py-3 flex flex-col gap-2">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`text-left px-3 py-2 rounded-md text-sm font-medium ${
                  activePage === item.id
                    ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                    : 'text-slate-700 dark:text-slate-300'
                }`}
              >
                {item.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => handleNav('export')}
              className="mt-1 px-3 py-2 rounded-md text-sm font-semibold bg-teal-700 text-white dark:bg-teal-500 dark:text-slate-950 text-left"
            >
              Export Data
            </button>
          </div>
        )}
      </header>

      {/* Secondary Workspace Context & Theme Strip */}
      <div className="border-b border-slate-200 dark:border-slate-800/80 bg-slate-100/70 dark:bg-[#0B1420]/60">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600 dark:text-slate-300">
            <span className="font-mono tabular-nums">
              {isReady ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  ● Pipeline Ready (
                  {presentCount === requiredCount
                    ? `${presentCount}/${requiredCount} NetCDF`
                    : 'Precomputed Artifacts'}
                  )
                </span>
              ) : (
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  ▲ Pending NetCDF Ingestion ({presentCount}/{requiredCount} files in /data)
                </span>
              )}
            </span>
            <span aria-hidden="true" className="text-slate-400">
              ·
            </span>
            <span className="font-mono tabular-nums">
              Domain: 5°–30°N, 45°–105°E (0.25° · 100×240 · 15 depths)
            </span>
            <span aria-hidden="true" className="text-slate-400 hidden sm:inline">
              ·
            </span>
            <span className="hidden sm:inline text-slate-500 dark:text-slate-400">
              SIH26066 · MoES / INCOIS
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{isDark ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6">
        {children}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1420] py-4 px-4 sm:px-6">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div>
            OceanEmbed Prototype · Smart India Hackathon 2026 (PS SIH26066, MoES/INCOIS)
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => handleNav('data')}
              className="hover:text-slate-900 dark:hover:text-slate-200 underline underline-offset-2 cursor-pointer"
            >
              Dataset Provenance
            </button>
            <button
              type="button"
              onClick={() => handleNav('architecture')}
              className="hover:text-slate-900 dark:hover:text-slate-200 underline underline-offset-2 cursor-pointer"
            >
              Model Spec
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
