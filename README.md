# OceanEmbed — Subsurface Ocean Temperature Reconstruction (SIH26066)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Emomohit/oceanembed)

**Prototype Notice:** *Prototype on sample data: 1-5 Jan 2020. Metrics demonstrate the pipeline, not operational skill.*

OceanEmbed is a full-stack scientific prototype built for **Smart India Hackathon 2026 (PS SIH26066, MoES / INCOIS)**. It reconstructs 3D subsurface ocean temperature across **15 target depth levels** (`0, 5, 10, 20, 30, 50, 75, 100, 125, 150, 200, 300, 500, 700, 1000 m`) on a **0.25° grid** (`100 × 240`) over the **North Indian Ocean (`5–30°N, 45–105°E`)** using only surface satellite inputs (`SST`, `SSS`, `SLA`, surface currents `uo/vo`, and winds `uwnd/vwnd`).

---

## Architecture Overview

- **Backend (`backend/`)**: Python FastAPI + `xarray` + `netCDF4` + `scipy` + PyTorch (CPU).
  - `MultiScaleStem` (`3×3`, `5×5`, `7×7` parallel convolutions) → `ResidualBlock`s → `CBAM` (Channel + Spatial Attention satellite embedding) → `UNetDecoder` with skip connections → `DepthConditionedHead` (FiLM modulation across the 15 normalized depth levels).
  - Loss: Masked MSE (ignoring land pixels derived from GLORYS NaNs) + vertical temperature gradient smoothness penalty.
  - Baseline: Closed-form per-depth Ridge Linear Regression (`PerDepthLinearBaseline`) for honest benchmarking.
- **Frontend (`src/`)**: React + TypeScript + Vite + Tailwind CSS v4 + Leaflet + Recharts.
- **Preview Server (`server.ts`)**: Express + Vite middleware serving the UI and `/api/*` status/upload/inspection endpoints in Node/Vite preview environments (or proxying to `FASTAPI_URL` when Python FastAPI is running).

---

## Expected NetCDF Files in `/data`

Place the following 8 NetCDF files inside `/data` (or `./data`, configurable via `OCEANEMBED_DATA_DIR`):

1. `SST_202001.nc` — `analysed_sst` (0.05°, auto-converts Kelvin to °C if mean > 100)
2. `SSS_202001.nc` — `sos` (0.125°, depth=1 squeezed)
3. `SSH_202001.nc` — `sla`, `adt` (0.25° canonical target grid)
4. `Surface_Currents_202001.nc` — `uo`, `vo` (1/12°, depth=1 squeezed; *note: sourced from GLORYS12V1, not true OSCAR*)
5. `Surface_Winds_202001.nc` — `uwnd`, `vwnd` (6-hourly global, 0–360° lon wrapped/cropped to NIO, averaged to daily)
6. `GLORYS_Target_202001.nc` — `thetao` (1/12°, 35 depths interpolated to 15 target depths and regridded to 0.25°)
7. `INCOIS_ARGO_202001.nc` — `TEMP` (`ZAX`, 1° monthly 15 Jan 2020; coarse sanity check only)
8. `ARGO_Profiles_20200101.nc` — `time, latitude, longitude, PRES, TEMP` (**validation only**, never used in training)

---

## Running Locally or on Replit

### 1. Full-Stack Python + React (Production / Replit)

```bash
# Install Python dependencies (CPU PyTorch + NetCDF stack)
pip install -r requirements.txt

# Build frontend bundle
npm install
npm run build

# Run harmonization, training, and evaluation explicitly (optional — also runs on FastAPI startup if /data is populated)
python3 -m backend.pipeline
python3 -m backend.train
python3 -m backend.evaluate

# Start single-port server (FastAPI serves API + built React dist on port 3000)
bash start.sh
```

### 2. Frontend + Node Preview Mode (Vite + Express)

```bash
npm install
npm run dev
```

To connect the Node/Vite preview server to a running Python FastAPI instance on port 8000:

```bash
uvicorn backend.main:app --host 127.0.0.1 --port 8000 &
FASTAPI_URL=http://127.0.0.1:8000 npm run dev
```

---

## Plugging in Multi-Year Data to Retrain

1. **Update `backend/config.py`**:
   - Expand `SAMPLE_DATES` (or derive the date range dynamically from `SSH_*.nc` time coordinates) to cover your full multi-year date span.
   - Update filenames in `DATASET_SPECS` if using yearly/multi-year NetCDF archives (or concatenate multi-file globs with `xr.open_mfdataset`).
   - Optionally split `dates` chronologically (e.g., 2018–2021 train, 2022 validation, 2023 test) so `metrics.json` switches `"in_sample": false` on held-out temporal splits.
2. **Re-run Harmonization & Training**:
   - Clear `/data/processed/harmonized.npz` and `backend/artifacts/oceanembed.pt`.
   - Increase `TRAIN_CONFIG["epochs"]` (e.g. `50–100`) and `patches_per_epoch` in `backend/config.py`.
   - Run:
     ```bash
     python3 -c "from backend.pipeline import run_harmonization; run_harmonization()"
     python3 -m backend.train
     python3 -m backend.evaluate
     ```
3. **Verify**: Inspect `/data/processed/metrics.json` and open the **Validation** tab to review updated out-of-sample RMSE, MAE, Bias, $R^2$, and ARGO profile matchups.
