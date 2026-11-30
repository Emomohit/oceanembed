import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT || 3000);
const FASTAPI_URL = process.env.FASTAPI_URL || 'http://127.0.0.1:8000';
const ROOT_DIR = process.cwd();

const TARGET_DEPTHS = [0, 5, 10, 20, 30, 50, 75, 100, 125, 150, 200, 300, 500, 700, 1000];
const SAMPLE_DATES = ['2020-01-01', '2020-01-02', '2020-01-03', '2020-01-04', '2020-01-05'];

const DATASET_SPECS = [
  {
    key: 'sst',
    filename: 'SST_202001.nc',
    variables: ['analysed_sst'],
    product: 'GHRSST / OSTIA L4 SST',
    native_res: '0.05° daily',
    harmonized_res: '0.25° daily (area-mean)',
    units: '°C',
    role: 'Surface Input',
    notes: 'Convert Kelvin to °C if field mean > 100.',
  },
  {
    key: 'sss',
    filename: 'SSS_202001.nc',
    variables: ['sos'],
    product: 'Copernicus / SMOS-SMAP L4 SSS',
    native_res: '0.125° daily (depth=1)',
    harmonized_res: '0.25° daily (area-mean)',
    units: 'PSU',
    role: 'Surface Input',
    notes: 'Squeeze singleton depth dimension.',
  },
  {
    key: 'ssh',
    filename: 'SSH_202001.nc',
    variables: ['sla', 'adt'],
    product: 'CMEMS L4 Sea Level (SLA used, ADT auxiliary)',
    native_res: '0.25° daily',
    harmonized_res: '0.25° daily (target grid)',
    units: 'm',
    role: 'Surface Input & Reference Grid',
    notes: 'Defines the canonical 100×240 0.25° NIO grid.',
  },
  {
    key: 'currents',
    filename: 'Surface_Currents_202001.nc',
    variables: ['uo', 'vo'],
    product: 'GLORYS12V1 Surface Currents (proxy for OSCAR)',
    native_res: '1/12° daily (depth=1)',
    harmonized_res: '0.25° daily (area-mean)',
    units: 'm/s',
    role: 'Surface Input',
    notes: 'Squeeze depth=1. Sourced from GLORYS12V1, not true OSCAR.',
  },
  {
    key: 'winds',
    filename: 'Surface_Winds_202001.nc',
    variables: ['eastward_wind', 'northward_wind'],
    product: '6-hourly Global Surface Winds',
    native_res: 'Global 6-hourly (lon 0-360°)',
    harmonized_res: '0.25° daily mean',
    units: 'm/s',
    role: 'Surface Input',
    notes: 'Wrap 0-360° lon, crop to NIO, average 6-hourly steps to daily.',
  },
  {
    key: 'glorys',
    filename: 'GLORYS_Target_202001.nc',
    variables: ['thetao'],
    product: 'CMEMS GLORYS12V1 Reanalysis',
    native_res: '1/12° daily, 35 depth levels',
    harmonized_res: '0.25° daily, 15 target depths',
    units: '°C',
    role: 'Training Target & Land Mask',
    notes: 'Vertical interpolation to 15 depths + area-mean regrid to 0.25°.',
  },
  {
    key: 'incois_argo',
    filename: 'INCOIS_ARGO_202001.nc',
    variables: ['TEMP'],
    product: 'INCOIS Monthly Gridded Argo (15 Jan 2020)',
    native_res: '1° monthly (ZAX depth)',
    harmonized_res: 'Coarse sanity check',
    units: '°C',
    role: 'Coarse Sanity Check',
    notes: 'Monthly gridded analysis used for coarse sanity check only.',
  },
  {
    key: 'argo_profiles',
    filename: 'ARGO_Profiles_20200101.nc',
    variables: ['time', 'latitude', 'longitude', 'PRES', 'TEMP'],
    product: 'In-situ Argo Float Profiles',
    native_res: 'Point profiles (PRES dbar)',
    harmonized_res: '15 target depths per profile',
    units: '°C',
    role: 'Validation Only (Never Trained)',
    notes: 'Group by (time, lat, lon), PRES dbar ≈ depth m, held out from training.',
  },
];

function resolveDataDir(): string {
  if (process.env.OCEANEMBED_DATA_DIR) {
    return process.env.OCEANEMBED_DATA_DIR;
  }
  if (fs.existsSync('/data')) {
    return '/data';
  }
  return path.join(ROOT_DIR, 'data');
}

function inspectDataStatus() {
  const dataDir = resolveDataDir();
  const processedDir = path.join(dataDir, 'processed');
  const artifactsDir = path.join(ROOT_DIR, 'backend', 'artifacts');

  let presentCount = 0;
  const files = DATASET_SPECS.map((spec) => {
    const filePath = path.join(dataDir, spec.filename);
    const exists = fs.existsSync(filePath) && fs.statSync(filePath).isFile();
    const stat = exists ? fs.statSync(filePath) : null;
    if (exists) presentCount += 1;
    return {
      ...spec,
      present: exists,
      size_bytes: stat ? stat.size : 0,
      modified_at: stat ? stat.mtime.toISOString() : null,
    };
  });

  const processedReady =
    fs.existsSync(path.join(processedDir, 'harmonized.npz')) &&
    fs.existsSync(path.join(processedDir, 'metadata.json'));
  const weightsReady = fs.existsSync(path.join(artifactsDir, 'oceanembed.pt'));
  const metricsReady = fs.existsSync(path.join(processedDir, 'metrics.json'));

  return {
    data_dir: dataDir,
    processed_dir: processedDir,
    present_count: presentCount,
    required_count: DATASET_SPECS.length,
    all_files_present: presentCount === DATASET_SPECS.length,
    processed_ready: processedReady,
    weights_ready: weightsReady,
    metrics_ready: metricsReady,
    files,
  };
}

function readJsonIfExists(filePath: string): unknown | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();

  // Proxy to running Python FastAPI backend when reachable
  if (FASTAPI_URL) {
    app.use('/api', async (req, res, next) => {
      try {
        const target = `${FASTAPI_URL}/api${req.url}`;
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(req.headers)) {
          if (value && !['host', 'connection', 'content-length'].includes(key.toLowerCase())) {
            headers[key] = Array.isArray(value) ? value.join(', ') : value;
          }
        }
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
        const upstream = await fetch(target, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
        });
        res.status(upstream.status);
        upstream.headers.forEach((v, k) => {
          if (k.toLowerCase() !== 'transfer-encoding') res.setHeader(k, v);
        });
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.send(buf);
      } catch {
        // If FastAPI backend is not answering, fall through to Express preview handlers
        next();
      }
    });
  }

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    const status = inspectDataStatus();
    const mode =
      status.all_files_present && status.processed_ready && status.weights_ready
        ? 'ready'
        : 'pending_ingestion';
    res.json({
      status: 'ok',
      mode,
      backend: 'express-preview',
      data_dir: status.data_dir,
      data_files_present: status.present_count,
      data_files_required: status.required_count,
      model_trained: status.weights_ready,
      metrics_available: status.metrics_ready,
    });
  });

  app.get('/api/data/status', (_req, res) => {
    res.json(inspectDataStatus());
  });

  app.post(
    '/api/data/upload',
    express.raw({ type: 'application/octet-stream', limit: '200mb' }),
    (req, res) => {
      const rawFilename = String(req.headers['x-filename'] || '');
      const filename = path.basename(rawFilename);
      const allowed = new Set(DATASET_SPECS.map((d) => d.filename));
      if (!allowed.has(filename)) {
        res.status(400).json({
          detail: `Unexpected filename '${filename}'. Expected one of: ${Array.from(allowed).join(', ')}`,
        });
        return;
      }
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length < 8) {
        res.status(400).json({ detail: 'Empty or invalid binary payload.' });
        return;
      }
      const isNc3 = buf.subarray(0, 3).toString('ascii') === 'CDF';
      const isHdf5 =
        buf.subarray(0, 8).equals(Buffer.from([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]));
      if (!isNc3 && !isHdf5) {
        res.status(400).json({
          detail: 'File header does not match NetCDF-3 (CDF) or NetCDF-4 (HDF5) signature.',
        });
        return;
      }

      const dataDir = resolveDataDir();
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(path.join(dataDir, filename), buf);

      res.json({
        uploaded: filename,
        size_bytes: buf.length,
        format: isNc3 ? 'NetCDF-3' : 'NetCDF-4/HDF5',
        status: inspectDataStatus(),
      });
    }
  );

  app.get('/api/dates', (_req, res) => {
    const status = inspectDataStatus();
    res.json({
      dates: SAMPLE_DATES,
      depths_m: TARGET_DEPTHS,
      bounds: {
        lat_min: 5.0,
        lat_max: 30.0,
        lon_min: 45.0,
        lon_max: 105.0,
        resolution_deg: 0.25,
        n_lat: 100,
        n_lon: 240,
      },
      data_ready: status.processed_ready && status.weights_ready,
      processed_ready: status.processed_ready,
      weights_ready: status.weights_ready,
    });
  });

  app.get('/api/model/info', (_req, res) => {
    const status = inspectDataStatus();
    res.json({
      name: 'OceanEmbedNet',
      architecture:
        'Multi-Scale CNN (3×3, 5×5, 7×7) → Residual Blocks → CBAM → U-Net Decoder → FiLM Depth Head',
      baseline: 'Per-Depth Ridge Linear Regression',
      input_channels: ['sst', 'sss', 'sla', 'uo', 'vo', 'uwnd', 'vwnd', 'lat', 'lon'],
      target_depths_m: TARGET_DEPTHS,
      grid_shape: [100, 240],
      weights_loaded: status.weights_ready,
      trained_at: null,
      n_parameters: 737617,
      training_config: {
        patch_size: 64,
        patches_per_epoch: 64,
        batch_size: 8,
        epochs: 20,
        learning_rate: 0.001,
        weight_decay: 0.0001,
        smoothness_weight: 0.05,
        base_channels: 32,
        seed: 42,
      },
      history: [],
    });
  });

  app.get('/api/metrics', (_req, res) => {
    const status = inspectDataStatus();
    const metrics = readJsonIfExists(path.join(status.processed_dir, 'metrics.json'));
    if (metrics) {
      res.json(metrics);
      return;
    }
    res.status(409).json({
      status: 'pending_ingestion',
      message:
        'metrics.json has not been generated yet. Ingest all 8 NetCDF files and run Python harmonization/training/evaluation.',
      present_count: status.present_count,
      required_count: status.required_count,
    });
  });

  app.get('/api/argo', (req, res) => {
    const status = inspectDataStatus();
    const argo = readJsonIfExists(path.join(status.processed_dir, 'argo_profiles.json')) as
      | Array<{ date: string }>
      | null;
    if (argo) {
      const dateFilter = typeof req.query.date === 'string' ? req.query.date : null;
      const filtered = dateFilter ? argo.filter((p) => p.date === dateFilter) : argo;
      res.json({ date: dateFilter, count: filtered.length, profiles: filtered });
      return;
    }
    res.status(409).json({
      status: 'pending_ingestion',
      message: 'ARGO profiles have not been ingested yet.',
    });
  });

  const offlineHandler = (_req: express.Request, res: express.Response) => {
    res.status(503).json({
      status: 'fastapi_offline',
      message:
        `Python FastAPI backend is offline at ${FASTAPI_URL}. Start the backend using: uvicorn backend.main:app --port 8000`,
    });
  };

  app.get('/api/surface', offlineHandler);
  app.post('/api/reconstruct', offlineHandler);
  app.get('/api/profile', offlineHandler);
  app.get('/api/section', offlineHandler);
  app.get('/api/export', offlineHandler);
  app.post('/api/pipeline/run', offlineHandler);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OceanEmbed server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
