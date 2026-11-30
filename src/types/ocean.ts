export type PageId =
  | 'landing'
  | 'explorer'
  | 'validation'
  | 'architecture'
  | 'applications'
  | 'data'
  | 'export';

export type ColormapName = 'turbo' | 'RdYlBu_r';

export type ExplorerVariable = 'reconstructed' | 'sst' | 'sss' | 'ssh' | 'cur' | 'wind';

export interface HealthResponse {
  status: string;
  mode: 'ready' | 'pending_ingestion';
  backend: string;
  data_dir: string;
  data_files_present: number;
  data_files_required: number;
  model_trained: boolean;
  metrics_available: boolean;
}

export interface DatasetFileStatus {
  key: string;
  filename: string;
  variables: string[];
  product: string;
  native_res: string;
  harmonized_res: string;
  units: string;
  role: string;
  notes: string;
  present: boolean;
  size_bytes: number;
  modified_at: string | null;
}

export interface DataStatusResponse {
  data_dir: string;
  processed_dir: string;
  present_count: number;
  required_count: number;
  all_files_present: boolean;
  processed_ready: boolean;
  weights_ready: boolean;
  metrics_ready: boolean;
  files: DatasetFileStatus[];
}

export interface DatesResponse {
  dates: string[];
  depths_m: number[];
  bounds: {
    lat_min: number;
    lat_max: number;
    lon_min: number;
    lon_max: number;
    resolution_deg: number;
    n_lat: number;
    n_lon: number;
  };
  data_ready: boolean;
}

export interface GridFieldPayload {
  date: string;
  units: string;
  lat: number[];
  lon: number[];
  min: number;
  max: number;
  values: (number | null)[][];
}

export interface SurfaceResponse extends GridFieldPayload {
  variable: 'sst' | 'sss' | 'ssh' | 'cur' | 'wind';
  u?: (number | null)[][];
  v?: (number | null)[][];
}

export interface ReconstructResponse extends GridFieldPayload {
  depth_m: number;
  d26_m: (number | null)[][];
  ohc_kj_cm2: (number | null)[][];
}

export interface ArgoProfile {
  id: string;
  date: string;
  lat: number;
  lon: number;
  region: string;
  n_obs: number;
  max_pres_dbar: number;
  depths_m: number[];
  temp_c: (number | null)[];
}

export interface ProfileResponse {
  date: string;
  requested_lat: number;
  requested_lon: number;
  grid_lat: number;
  grid_lon: number;
  is_ocean: boolean;
  depths_m: number[];
  reconstructed_c: (number | null)[];
  glorys_c: (number | null)[];
  argo: ArgoProfile | null;
}

export interface SectionResponse {
  date: string;
  axis: 'lat' | 'lon';
  fixed_coord: number;
  coords: number[];
  depths_m: number[];
  values: (number | null)[][];
}

export interface RegressionStats {
  n: number;
  rmse: number | null;
  mae: number | null;
  bias: number | null;
  r2: number | null;
  corr: number | null;
}

export interface MetricsResponse {
  data_period: string;
  n_days: number;
  n_samples: number;
  in_sample: boolean;
  argo_used_in_training: boolean;
  evaluated_at: string;
  overall: {
    model: RegressionStats;
    baseline: RegressionStats;
  };
  regions: {
    'Arabian Sea': { model: RegressionStats; baseline: RegressionStats };
    'Bay of Bengal': { model: RegressionStats; baseline: RegressionStats };
  };
  per_depth: Array<{
    depth_m: number;
    model: RegressionStats;
    baseline: RegressionStats;
  }>;
  argo: {
    overall: RegressionStats;
    baseline: RegressionStats;
    n_profiles: number;
    per_depth: Array<{ depth_m: number } & RegressionStats>;
    matchups: Array<{
      id: string;
      date: string;
      lat: number;
      lon: number;
      region: string;
      rmse: number | null;
      bias: number | null;
      n_depths: number;
    }>;
  };
  scatter_sample: Array<{
    depth_m: number;
    glorys: number;
    predicted: number;
  }>;
}

export interface ModelInfoResponse {
  name: string;
  architecture: string;
  baseline: string;
  input_channels: string[];
  target_depths_m: number[];
  grid_shape: [number, number];
  weights_loaded: boolean;
  trained_at: string | null;
  n_parameters: number | null;
  training_config: Record<string, number>;
  history: Array<{ epoch: number; loss: number }>;
}

export interface PendingStatePayload {
  status: 'pending_ingestion' | 'pending_pipeline' | 'pending_python_backend';
  message: string;
  missing_files?: string[];
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; pending: PendingStatePayload | null; error: string };
