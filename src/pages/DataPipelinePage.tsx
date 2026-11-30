import React, { useRef, useState } from 'react';
import { CheckCircle2, FileSearch, Play, RefreshCw, Upload, AlertTriangle } from 'lucide-react';
import { api } from '../services/api';
import type { DataStatusResponse } from '../types/ocean';
import { formatBytes } from '../utils/colormaps';
import { inspectNetCdfFile, type NetCdfInspectionResult } from '../utils/netcdfInspector';

interface DataPipelinePageProps {
  dataStatus: DataStatusResponse | null;
  onRefreshStatus: () => Promise<void>;
}

export const DataPipelinePage: React.FC<DataPipelinePageProps> = ({
  dataStatus,
  onRefreshStatus,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [inspections, setInspections] = useState<NetCdfInspectionResult[]>([]);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [runningPipeline, setRunningPipeline] = useState(false);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFeedback(null);
    const files = Array.from(fileList);

    const parsed: NetCdfInspectionResult[] = [];
    for (const file of files) {
      const info = await inspectNetCdfFile(file);
      parsed.push(info);
    }
    setInspections(parsed);

    // Upload matching NetCDF files to backend /data directory
    const expectedNames = new Set(dataStatus?.files.map((f) => f.filename) ?? []);
    let uploadedCount = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const info = parsed[i];
      if (!info.validSignature) {
        setFeedback({
          kind: 'err',
          text: `${file.name}: ${info.notes}`,
        });
        continue;
      }
      if (expectedNames.size > 0 && !expectedNames.has(file.name)) {
        setFeedback({
          kind: 'err',
          text: `${file.name} inspected locally, but filename does not match one of the 8 expected dataset names.`,
        });
        continue;
      }

      setUploadingName(file.name);
      const res = await api.uploadNetCdf(file);
      if (res.ok) {
        uploadedCount += 1;
      } else {
        setFeedback({ kind: 'err', text: `${file.name}: ${res.error}` });
      }
    }

    setUploadingName(null);
    if (uploadedCount > 0) {
      setFeedback({
        kind: 'ok',
        text: `Ingested ${uploadedCount} NetCDF file${uploadedCount > 1 ? 's' : ''} into ${dataStatus?.data_dir || '/data'}.`,
      });
      await onRefreshStatus();
    }
  };

  const handleRunPipeline = async () => {
    setRunningPipeline(true);
    setFeedback(null);
    const res = await api.runPipeline();
    setRunningPipeline(false);
    if (res.ok) {
      setFeedback({
        kind: 'ok',
        text: 'Harmonization, PyTorch CPU training, and evaluation completed successfully.',
      });
      await onRefreshStatus();
    } else {
      setFeedback({ kind: 'err', text: res.error });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
            Data & Pipeline Ingestion
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Inspect NetCDF dataset availability in{' '}
            <code className="font-mono">{dataStatus?.data_dir || '/data'}</code>, validate local
            NetCDF headers, and upload datasets for harmonization.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRefreshStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1622] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh Status</span>
          </button>

          <button
            type="button"
            disabled={!dataStatus?.all_files_present || runningPipeline}
            onClick={handleRunPipeline}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-500 dark:text-slate-950 dark:hover:bg-teal-400 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{runningPipeline ? 'Running Pipeline...' : 'Run Harmonize + Train'}</span>
          </button>
        </div>
      </div>

      {/* Honest Data Provenance Note */}
      <div className="p-4 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 flex items-start gap-3">
        <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs text-amber-950 dark:text-amber-200 space-y-1 leading-relaxed">
          <div className="font-semibold">Dataset Provenance & Scope Disclosure</div>
          <p>
            This prototype covers only <strong>5 days (2020-01-01 to 2020-01-05)</strong>. Metrics
            reflect in-sample reconstruction over this sample window rather than multi-year
            operational generalization. Additionally,{' '}
            <code className="font-mono">Surface_Currents_202001.nc</code> (<code className="font-mono">uo, vo</code>)
            is sourced from <strong>GLORYS12V1</strong> reanalysis surface currents, not true{' '}
            <strong>OSCAR</strong> satellite-derived currents.{' '}
            <code className="font-mono">ARGO_Profiles_20200101.nc</code> is strictly held out for
            validation and never used in training.
          </p>
        </div>
      </div>

      {/* NetCDF Upload & Binary Header Inspector */}
      <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              NetCDF Binary Inspector & Uploader
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select one or more <code className="font-mono">.nc</code> files to verify NetCDF-3 /
              HDF5 signatures and dimensions in-browser and upload them to{' '}
              <code className="font-mono">{dataStatus?.data_dir || '/data'}</code>.
            </p>
          </div>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".nc,.nc4,.cdf"
              multiple
              onChange={(e) => handleFilesSelected(e.target.files)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{uploadingName ? `Uploading ${uploadingName}...` : 'Select .nc Files'}</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-md border text-xs ${
              feedback.kind === 'ok'
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                : 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {inspections.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <FileSearch className="w-3.5 h-3.5" />
              <span>CLIENT-SIDE NETCDF HEADER INSPECTION ({inspections.length} FILE(S))</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {inspections.map((item) => (
                <div
                  key={item.filename}
                  className="p-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                      {item.filename}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatBytes(item.sizeBytes)} · {item.format}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">{item.notes}</p>
                  {item.dimensions.length > 0 && (
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Dims: {item.dimensions.map((d) => `${d.name}(${d.size})`).join(', ')}
                    </div>
                  )}
                  {item.variables.length > 0 && (
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Vars: {item.variables.map((v) => `${v.name}[${v.dimensions.join(',')}]`).join(' · ')}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Dataset Registry Table */}
      <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Dataset Registry & Harmonization Mapping (8 Required Files)
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {dataStatus?.present_count ?? 0} / {dataStatus?.required_count ?? 8} files present
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 font-mono text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-3">File / Variable</th>
                <th className="py-2.5 px-3">Product</th>
                <th className="py-2.5 px-3">Native Res</th>
                <th className="py-2.5 px-3">Harmonized Res</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 pl-3 text-right">Status in /data</th>
              </tr>
            </thead>
            <tbody>
              {(dataStatus?.files ?? []).map((f) => (
                <tr
                  key={f.key}
                  className="border-b border-slate-100 dark:border-slate-800/70 last:border-b-0 align-top"
                >
                  <td className="py-3 pr-3">
                    <div className="font-mono font-semibold text-slate-900 dark:text-white">
                      {f.filename}
                    </div>
                    <div className="font-mono text-[11px] text-teal-700 dark:text-teal-400 mt-0.5">
                      {f.variables.join(', ')} ({f.units})
                    </div>
                  </td>
                  <td className="py-3 px-3 text-slate-700 dark:text-slate-300">
                    <div>{f.product}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {f.notes}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {f.native_res}
                  </td>
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {f.harmonized_res}
                  </td>
                  <td className="py-3 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {f.role}
                  </td>
                  <td className="py-3 pl-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {f.present ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Present ({formatBytes(f.size_bytes)})</span>
                      </span>
                    ) : (
                      <span className="text-amber-700 dark:text-amber-400 font-medium">
                        ▲ Pending Ingestion
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
