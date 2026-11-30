import type {
  ApiResult,
  ArgoProfile,
  DataStatusResponse,
  DatesResponse,
  HealthResponse,
  MetricsResponse,
  ModelInfoResponse,
  PendingStatePayload,
  ProfileResponse,
  ReconstructResponse,
  SectionResponse,
  SurfaceResponse,
} from '../types/ocean';

const API_BASE = ((import.meta as { env?: Record<string, string> }).env?.VITE_API_BASE || '').replace(
  /\/+$/,
  ''
);

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    const res = await fetch(apiUrl(url), init);
    const body = await res.json().catch(() => null);
    if (res.ok) {
      return { ok: true, data: body as T };
    }
    const detail = body?.detail ?? body;
    if (res.status === 409 && detail && typeof detail === 'object' && 'status' in detail) {
      return {
        ok: false,
        pending: detail as PendingStatePayload,
        error: String(detail.message || 'Pending NetCDF ingestion'),
      };
    }
    return {
      ok: false,
      pending: null,
      error: String(detail?.message || detail || `HTTP ${res.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      pending: null,
      error: err instanceof Error ? err.message : 'Network request failed',
    };
  }
}

export const api = {
  getHealth: () => requestJson<HealthResponse>('/api/health'),
  getDataStatus: () => requestJson<DataStatusResponse>('/api/data/status'),
  getDates: () => requestJson<DatesResponse>('/api/dates'),
  getModelInfo: () => requestJson<ModelInfoResponse>('/api/model/info'),
  getMetrics: () => requestJson<MetricsResponse>('/api/metrics'),
  getArgo: (date?: string) =>
    requestJson<{ date: string | null; count: number; profiles: ArgoProfile[] }>(
      date ? `/api/argo?date=${encodeURIComponent(date)}` : '/api/argo'
    ),
  getSurface: (date: string, variable: 'sst' | 'sss' | 'ssh' | 'cur' | 'wind') =>
    requestJson<SurfaceResponse>(
      `/api/surface?date=${encodeURIComponent(date)}&variable=${encodeURIComponent(variable)}`
    ),
  reconstruct: (date: string, depth?: number) =>
    requestJson<ReconstructResponse>('/api/reconstruct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, depth }),
    }),
  getProfile: (lat: number, lon: number, date: string) =>
    requestJson<ProfileResponse>(
      `/api/profile?lat=${lat}&lon=${lon}&date=${encodeURIComponent(date)}`
    ),
  getSection: (date: string, params: { lat?: number; lon?: number }) => {
    const axisParam = params.lat !== undefined ? `lat=${params.lat}` : `lon=${params.lon}`;
    return requestJson<SectionResponse>(
      `/api/section?date=${encodeURIComponent(date)}&${axisParam}`
    );
  },
  runPipeline: () => requestJson<Record<string, unknown>>('/api/pipeline/run', { method: 'POST' }),
  getExportUrl: (date: string, format: 'nc' | 'csv', depth?: number) => {
    const params = new URLSearchParams({ date, format });
    if (depth !== undefined) params.set('depth', String(depth));
    return apiUrl(`/api/export?${params.toString()}`);
  },
  downloadExport: async (
    date: string,
    format: 'nc' | 'csv',
    depth?: number
  ): Promise<ApiResult<Blob>> => {
    const params = new URLSearchParams({ date, format });
    if (depth !== undefined) params.set('depth', String(depth));
    try {
      const res = await fetch(apiUrl(`/api/export?${params.toString()}`));
      if (res.ok) {
        return { ok: true, data: await res.blob() };
      }
      const body = await res.json().catch(() => null);
      const detail = body?.detail ?? body;
      if (res.status === 409 && detail && typeof detail === 'object' && 'status' in detail) {
        return {
          ok: false,
          pending: detail as PendingStatePayload,
          error: String(detail.message || 'Pending NetCDF ingestion'),
        };
      }
      return {
        ok: false,
        pending: null,
        error: String(detail?.message || detail || `HTTP ${res.status}`),
      };
    } catch (err) {
      return {
        ok: false,
        pending: null,
        error: err instanceof Error ? err.message : 'Export request failed',
      };
    }
  },
  uploadNetCdf: async (file: File) => {
    const buffer = await file.arrayBuffer();
    return requestJson<{
      uploaded: string;
      size_bytes: number;
      format: string;
      status: DataStatusResponse;
    }>('/api/data/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-filename': file.name,
      },
      body: buffer,
    });
  },
};
