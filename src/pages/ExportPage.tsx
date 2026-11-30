import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { PendingIngestionNotice } from '../components/PendingIngestionNotice';
import { api } from '../services/api';
import type { DataStatusResponse, PageId } from '../types/ocean';

interface ExportPageProps {
  dataStatus: DataStatusResponse | null;
  onNavigate: (page: PageId) => void;
}

const SAMPLE_DATES = ['2020-01-01', '2020-01-02', '2020-01-03', '2020-01-04', '2020-01-05'];
const TARGET_DEPTHS = [0, 5, 10, 20, 30, 50, 75, 100, 125, 150, 200, 300, 500, 700, 1000];

export const ExportPage: React.FC<ExportPageProps> = ({ dataStatus, onNavigate }) => {
  const [date, setDate] = useState(SAMPLE_DATES[0]);
  const [depth, setDepth] = useState<string>('all');
  const [format, setFormat] = useState<'nc' | 'csv'>('nc');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isDataReady = Boolean(dataStatus?.processed_ready && dataStatus?.weights_ready);

  const exportUrl = api.getExportUrl(
    date,
    format,
    depth === 'all' ? undefined : Number(depth)
  );

  const handleDownload = async () => {
    setErrorMsg(null);
    const res = await fetch(exportUrl);
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setErrorMsg(
        body?.detail?.message ||
          body?.message ||
          'Export is unavailable until NetCDF ingestion and reconstruction complete.'
      );
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oceanembed_${date}${depth === 'all' ? '' : `_${depth}m`}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
          Export Reconstructed Fields
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
          Download gridded 0.25° subsurface temperature reconstructions in NetCDF (.nc) or tabular
          CSV (.csv) format, or capture map PNG snapshots directly inside Explorer.
        </p>
      </div>

      {!isDataReady && (
        <PendingIngestionNotice
          title="Exports Require Ingested NetCDF Data"
          description="OceanEmbed only exports real reconstructed grids computed from /data. Once the 8 NetCDF files are ingested and the model runs, NetCDF and CSV exports unlock automatically."
          dataStatus={dataStatus}
          onGoToData={onNavigate}
        />
      )}

      <div className="p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Date
            </label>
            <select
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full px-3 py-2 rounded-md text-xs font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {SAMPLE_DATES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Depth Level
            </label>
            <select
              value={depth}
              onChange={(e) => setDepth(e.target.value)}
              className="w-full px-3 py-2 rounded-md text-xs font-mono border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="all">All 15 depths (0–1000 m)</option>
              {TARGET_DEPTHS.map((d) => (
                <option key={d} value={String(d)}>
                  {d} m
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
              File Format
            </label>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-md bg-slate-100 dark:bg-slate-800">
              {(['nc', 'csv'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`py-1.5 text-xs font-mono rounded cursor-pointer ${
                    format === fmt
                      ? 'bg-white dark:bg-[#0D1622] font-semibold text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {fmt === 'nc' ? 'NetCDF (.nc)' : 'CSV (.csv)'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="p-3 rounded bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-600 dark:text-slate-300 break-all">
          GET {exportUrl}
        </div>

        {errorMsg && (
          <div className="p-3 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400 transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Download {format.toUpperCase()}</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('explorer')}
            className="px-4 py-2.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            Open Explorer for PNG Map Snapshot
          </button>
        </div>
      </div>
    </div>
  );
};
