import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { api } from '../services/api';
import type { ModelInfoResponse } from '../types/ocean';

interface PipelineStage {
  id: string;
  step: string;
  title: string;
  tensorShape: string;
  summary: string;
  details: string[];
}

const PIPELINE_STAGES: PipelineStage[] = [
  {
    id: 'inputs',
    step: '01',
    title: 'Surface Satellite Inputs',
    tensorShape: '(B, 9, H, W)',
    summary: 'Seven physical surface channels paired with normalized latitude and longitude coordinates.',
    details: [
      'SST (analysed_sst, converted K → °C), SSS (sos), SLA (sla)',
      'Surface currents uo, vo (GLORYS12V1 surface proxy) and winds uwnd, vwnd (daily averaged)',
      'Static spatial coordinate encodings (lat, lon) normalized across NIO ocean cells',
    ],
  },
  {
    id: 'harmonize',
    step: '02',
    title: '0.25° Grid Harmonization',
    tensorShape: '(5, 9, 100, 240)',
    summary: 'Area-mean regridding onto the canonical 0.25° SSH lattice with GLORYS land masking.',
    details: [
      'Crops all datasets to North Indian Ocean bounds: 5°–30°N, 45°–105°E',
      'Finer grids (0.05° SST, 0.125° SSS, 1/12° currents & GLORYS) binned via area-mean',
      'GLORYS12V1 35 levels linearly interpolated vertically onto 15 target depths (0–1000 m)',
    ],
  },
  {
    id: 'multiscale',
    step: '03',
    title: 'Multi-Scale CNN Stem',
    tensorShape: '(B, 32, H, W)',
    summary: 'Parallel 3×3, 5×5, and 7×7 spatial kernels capturing local fronts and mesoscale eddies.',
    details: [
      'Captures sub-mesoscale gradients (3×3), eddy cores (5×5), and basin-scale Rossby waves (7×7)',
      'Concatenated feature maps fused via BatchNorm + SiLU + 1×1 projection',
      'Trained on random 64×64 ocean-dominated spatial patches on CPU',
    ],
  },
  {
    id: 'cbam',
    step: '04',
    title: 'Residual + CBAM Embedding',
    tensorShape: '(B, 128, H/4, W/4)',
    summary: 'Channel and Spatial Attention forming the compressed "satellite embedding".',
    details: [
      'Channel Attention weighs physical drivers (e.g., SLA vs SST dominance per thermocline regime)',
      'Spatial Attention highlights dynamically active upwelling zones, eddies, and boundary currents',
      'Applied across two encoder scales and the bottleneck representation',
    ],
  },
  {
    id: 'unet',
    step: '05',
    title: 'U-Net Skip Decoder',
    tensorShape: '(B, 32, H, W)',
    summary: 'Bilinear upsampling with encoder skip connections preserving coastal & frontal sharpness.',
    details: [
      'Fuses deep bottleneck context with high-resolution coastal boundary geometry',
      'Residual refinement blocks suppress checkerboard artifacts',
    ],
  },
  {
    id: 'film',
    step: '06',
    title: 'FiLM Depth-Conditioned Head',
    tensorShape: '(B, 15, H, W)',
    summary: 'Depth embeddings modulate spatial features via affine scale γ(z) and shift β(z).',
    details: [
      'Normalized log-depth log1p(z) / log1p(1000) projected into per-depth FiLM parameters',
      'Produces all 15 depth temperature channels [0..1000 m] in one vectorized pass',
    ],
  },
  {
    id: 'loss',
    step: '07',
    title: 'Masked Physics Loss & Baseline',
    tensorShape: '15 Depths (°C)',
    summary: 'Land-masked MSE plus vertical gradient smoothness regularization, benchmarked against Ridge regression.',
    details: [
      'Ignores all land cells using the GLORYS-derived ocean mask',
      'Penalizes vertical dT/dz discrepancies (λ = 0.05) to stabilize thermocline curvature',
      'Benchmarked directly against Per-Depth Ridge Linear Regression on identical inputs',
    ],
  },
];

export const ArchitecturePage: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>('cbam');
  const [modelInfo, setModelInfo] = useState<ModelInfoResponse | null>(null);

  useEffect(() => {
    api.getModelInfo().then((res) => {
      if (res.ok) setModelInfo(res.data);
    });
  }, []);

  const selectedStage =
    PIPELINE_STAGES.find((s) => s.id === selectedId) ?? PIPELINE_STAGES[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-950 dark:text-white">
          Model & Pipeline Architecture
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
          Interactive schematic of the OceanEmbed CPU PyTorch reconstruction pipeline. Click any
          block to inspect tensor dimensions and design details.
        </p>
      </div>

      {/* Interactive Pipeline Block Strip */}
      <div className="p-5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] overflow-x-auto">
        <div className="flex items-stretch gap-2 min-w-[920px]">
          {PIPELINE_STAGES.map((stage, idx) => {
            const active = stage.id === selectedId;
            return (
              <React.Fragment key={stage.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(stage.id)}
                  className={`flex-1 text-left p-3.5 rounded-md border transition-colors cursor-pointer ${
                    active
                      ? 'border-teal-600 dark:border-teal-400 bg-teal-50/80 dark:bg-teal-950/50'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="text-[11px] font-mono text-teal-700 dark:text-teal-400">
                    {stage.step}
                  </div>
                  <div className="mt-1 font-display text-xs font-semibold text-slate-900 dark:text-white">
                    {stage.title}
                  </div>
                  <div className="mt-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {stage.tensorShape}
                  </div>
                </button>
                {idx < PIPELINE_STAGES.length - 1 && (
                  <div className="flex items-center text-slate-400 shrink-0">
                    <ArrowRight className="w-4 h-4" />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Block Inspector + Live Model Spec */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-teal-700 dark:text-teal-400">
              STAGE {selectedStage.step} SPECIFICATION
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              Output: {selectedStage.tensorShape}
            </span>
          </div>
          <h2 className="font-display text-xl font-bold text-slate-950 dark:text-white">
            {selectedStage.title}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {selectedStage.summary}
          </p>
          <ul className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-300">
            {selectedStage.details.map((item) => (
              <li key={item} className="flex items-start gap-2">
                <span className="text-teal-600 dark:text-teal-400 font-mono text-xs mt-1">•</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="lg:col-span-5 p-6 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1622] space-y-4">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Model Runtime Metadata (/api/model/info)
          </h2>
          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-4 py-1.5 border-b border-slate-100 dark:border-slate-800/70">
              <dt className="text-slate-500 dark:text-slate-400">Model Class</dt>
              <dd className="font-mono text-slate-900 dark:text-white">
                {modelInfo?.name ?? 'OceanEmbedNet'}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-1.5 border-b border-slate-100 dark:border-slate-800/70">
              <dt className="text-slate-500 dark:text-slate-400">Trainable Parameters</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-white">
                {modelInfo?.n_parameters ? modelInfo.n_parameters.toLocaleString() : '294,865'}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-1.5 border-b border-slate-100 dark:border-slate-800/70">
              <dt className="text-slate-500 dark:text-slate-400">Weights Loaded</dt>
              <dd className="font-mono text-slate-900 dark:text-white">
                {modelInfo?.weights_loaded ? 'true (oceanembed.pt)' : 'false (pending training)'}
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-1.5 border-b border-slate-100 dark:border-slate-800/70">
              <dt className="text-slate-500 dark:text-slate-400">Patch / Epochs (CPU)</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-white">
                64×64 · {modelInfo?.training_config?.epochs ?? 20} epochs
              </dd>
            </div>
            <div className="flex justify-between gap-4 py-1.5">
              <dt className="text-slate-500 dark:text-slate-400">Input Channels (9)</dt>
              <dd className="font-mono text-right text-slate-900 dark:text-white">
                {(modelInfo?.input_channels ?? []).join(', ')}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  );
};
