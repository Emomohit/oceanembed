import React from 'react';
import { Database, Upload } from 'lucide-react';
import type { DataStatusResponse, PageId } from '../types/ocean';

interface PendingIngestionNoticeProps {
  title: string;
  description: string;
  dataStatus: DataStatusResponse | null;
  onGoToData: (page: PageId) => void;
  compact?: boolean;
}

export const PendingIngestionNotice: React.FC<PendingIngestionNoticeProps> = ({
  title,
  description,
  dataStatus,
  onGoToData,
  compact = false,
}) => {
  const missingFiles = dataStatus?.files.filter((f) => !f.present).map((f) => f.filename) ?? [];
  const presentCount = dataStatus?.present_count ?? 0;
  const requiredCount = dataStatus?.required_count ?? 8;

  return (
    <div
      className={`rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] ${
        compact ? 'p-4' : 'p-6'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-mono text-amber-700 dark:text-amber-400">
            <Database className="w-4 h-4 shrink-0" />
            <span>
              ▲ PENDING NETCDF INGESTION · {presentCount}/{requiredCount} FILES PRESENT IN{' '}
              {dataStatus?.data_dir || '/data'}
            </span>
          </div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            {title}
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{description}</p>
          {!compact && missingFiles.length > 0 && (
            <div className="pt-2">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Awaiting files:
              </div>
              <div className="text-xs font-mono text-slate-700 dark:text-slate-300 leading-relaxed">
                {missingFiles.join(' · ')}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onGoToData('data')}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Inspect / Upload NetCDF</span>
        </button>
      </div>
    </div>
  );
};
