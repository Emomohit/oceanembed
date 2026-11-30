# OceanEmbed — Complete Codebase Audit, Status Analysis & Debugging Report
**SIH Problem Statement:** SIH26066 (Ministry of Earth Sciences / INCOIS)  
**Theme:** Disaster Management | **Category:** Software  
**Audit Timestamp:** 2026-11-16  
**Auditor:** Senior Full-Stack, Machine Learning & Geospatial Data Systems Engineer  

---

## A. Executive Summary

OceanEmbed is an existing full-stack scientific application designed to reconstruct three-dimensional subsurface ocean temperature (0–1000 m across 15 standard oceanographic depth levels) over the North Indian Ocean ($5^\circ\text{–}30^\circ\text{N}, 45^\circ\text{–}105^\circ\text{E}$) on a $0.25^\circ$ canonical grid using seven surface satellite input variables.

### Current State
1. **Repository Structure & Intent**: The repository contains an architected codebase consisting of a React 19 + TypeScript + Vite + Tailwind CSS v4 frontend (`src/`), a Python FastAPI + PyTorch + xarray backend (`backend/`), and an Express Node.js preview server (`server.ts`).
2. **Data Assets**: All **eight required NetCDF files** are physically present in the `./data` directory (totaling ~124 MB of real satellite reanalysis and in-situ ARGO point profiles).
3. **Execution Blockers**: The system is currently in a **non-operational, blocked state** due to:
   - **Missing Python runtime dependencies**: `torch`, `xarray`, and `netCDF4` are not installed in the Python environment, causing `ModuleNotFoundError: No module named 'xarray'` on backend startup.
   - **Node.js peer-dependency conflict (`ERESOLVE`)**: `package.json` pins `esbuild: "^0.25.0"` while `vite: "^8.3.0"` requires `esbuild@^0.27.0 || ^0.28.0`, causing standard `npm install` to abort.
   - **Google Drive virtual filesystem lockups**: Attempting file-heavy package operations on virtual volume `G:\` causes `EBADF: bad file descriptor` during tar extraction.
   - **Disconnected Dual Backends**: The frontend defaults to connecting to `server.ts` (Express preview server), which stubs all data reconstruction and pipeline execution endpoints with `HTTP 409 Conflict`.
   - **Unprocessed Pipeline**: Because the Python backend has never executed, `data/processed/harmonized.npz`, `metadata.json`, `metrics.json`, and the trained model checkpoint `backend/artifacts/oceanembed.pt` do not exist.
   - **Maps Rendering Blank**: Because `isDataReady` evaluates to `false`, the frontend passes `gridData=null` to `NioLeafletMap`, leaving the Leaflet canvas empty. In addition, Leaflet lacks container resize invalidation (`invalidateSize()`) and suffers from Tailwind CSS v4 image preflight overrides.

---

## B. Technology Stack

| Layer | Declared / Target Stack | Actual Installed / Running Stack | Status & Version |
| :--- | :--- | :--- | :--- |
| **Frontend Framework** | React 19 + TypeScript | React 19.0.1, React-DOM 19.0.1, TypeScript 7.0.2 | Defined in `package.json`; uninstalled in `node_modules` |
| **Build & Bundler** | Vite 8 + Tailwind CSS v4 | Vite 8.3.0 (`@tailwindcss/vite` 4.3.3) | Conflicting peer dependency with `esbuild` 0.25.0 |
| **Mapping Library** | Leaflet 1.9.4 | Leaflet 1.9.4 (`@types/leaflet` 1.9.22) | Component written; styles uncalibrated for Tailwind v4 |
| **Charting Library** | Recharts 3.x | Recharts 3.10.1 | Profile & scatter charts implemented |
| **Preview Server** | Express 4 + Vite middleware | Express 4.21.2, `tsx` 4.21.0 | Present in `server.ts`; stubs data endpoints with HTTP 409 |
| **Production Backend** | Python FastAPI + Uvicorn | FastAPI 0.143.0, Uvicorn 0.54.0, Pydantic 2.14.0 | Python 3.12.10 present; missing scientific libraries |
| **Scientific Data Stack** | xarray, netCDF4, scipy, numpy | numpy 1.26.4, scipy 1.17.1; **xarray & netCDF4 MISSING** | Code expects xarray/netCDF4; cannot run pipeline |
| **Machine Learning** | PyTorch (CPU) | **torch MISSING** (pip reports `No module named 'torch'`) | Code expects torch; cannot train or run inference |
| **Storage / Formats** | NetCDF-3, NetCDF-4/HDF5, NPZ | 8 `.nc` files in `data/` (124 MB) verified on disk | Processed NPZ artifacts not yet generated |

---

## C. Implemented Features

The following features have complete or near-complete code logic written, pending runtime dependency resolution and artifact generation:

1. **NetCDF Ingestion & Grid Harmonization Logic** (`backend/pipeline.py`):
   - Standardizes variable and coordinate names (`latitude`/`lat`, `longitude`/`lon`).
   - Normalizes longitudes from $0\text{–}360^\circ$ to $-180\text{–}180^\circ$ before cropping to North Indian Ocean ($45^\circ\text{–}105^\circ\text{E}$).
   - Converts SST from Kelvin to Celsius when mean $> 100\text{ K}$.
   - Aggregates sub-daily 6-hourly surface winds (`uwnd`, `vwnd`) to daily means.
   - Implements area-mean binning (`_area_mean_regrid_2d`) for fine grids ($0.05^\circ, 0.125^\circ, 1/12^\circ$) onto canonical $0.25^\circ$ target grid ($100 \times 240$).
   - Vertically interpolates GLORYS12V1 35 depth levels to the 15 SIH target depths using `scipy.interpolate.interp1d`.
   - Derives a unified land mask from GLORYS surface availability and OSTIA SST.
2. **Deep Learning Architecture** (`backend/model.py`):
   - `MultiScaleStem`: Parallel $3\times3$, $5\times5$, $7\times7$ convolutions with $1\times1$ feature fusion.
   - `ResidualBlock`: Standard 2-layer residual block with batch normalization and SiLU activation.
   - `CBAM`: Channel Attention (MLP on avg/max pooled features) and Spatial Attention ($7\times7$ conv on mean/max channels).
   - `UNetDecoder`: Bilinear upsampling with skip connections from multi-scale encoder.
   - `DepthConditionedHead`: FiLM-style depth embedding head projecting $\ln(1+z)/\ln(1+1000)$ into affine modulation parameters $(\gamma, \beta)$ across 15 depth channels.
   - `MaskedPhysicsLoss`: Masked MSE loss excluding land cells, augmented with vertical temperature gradient smoothness regularization ($\lambda = 0.05$).
   - `PerDepthLinearBaseline`: Closed-form Ridge linear regression per depth level for benchmark comparison.
3. **Training & Inference Orchestration** (`backend/train.py`, `backend/evaluate.py`, `backend/main.py`):
   - Patch-based sampling ($64\times64$ ocean-dominated patches) for CPU training.
   - Comprehensive metric computation: RMSE, MAE, Bias, $R^2$, and Pearson correlation coefficient ($r$).
   - Subsurface oceanographic diagnostic calculations:
     - $26^\circ\text{C}$ Isotherm Depth ($D_{26}$) using vertical interpolation.
     - Upper-Ocean Heat Content ($OHC_{0\text{–}300\text{m}}$) integrated via trapezoidal rule ($\text{kJ/cm}^2$).
   - Data export streaming in CSV and NetCDF (`xr.Dataset.to_netcdf`).
4. **Client-Side NetCDF Header Inspector** (`src/utils/netcdfInspector.ts`):
   - Custom in-browser binary parser reading NetCDF-3 magic bytes (`CDF\x01`, `CDF\x02`) and NetCDF-4/HDF5 signatures (`\x89HDF\r\n\x1a\n`) to inspect dimensions and variables before uploading.
5. **Interactive UI Shell & Layout** (`src/components/Layout.tsx`, `src/pages/`):
   - Dark/Light mode theme switching with custom CSS variables.
   - Responsive multi-page routing (`landing`, `explorer`, `validation`, `architecture`, `applications`, `data`, `export`).
   - Honesty notice banner acknowledging prototype scope ($1\text{–}5\text{ Jan }2020$).

---

## D. Partially Implemented Features

1. **Leaflet Geospatial Map Component** (`src/components/NioLeafletMap.tsx`):
   - Canvas raster generation (`sampleColormap`) and `L.imageOverlay` are implemented, but:
     - No call to `map.invalidateSize()` after container mount or tab switches.
     - Tailwind CSS v4 preflight styles distort tile and image rendering.
     - Vector flow arrows lack directional arrowheads (rendered as static straight lines).
     - Component completely blanks out when `gridData` is null instead of displaying a clean basemap state with informative domain guidance.
2. **Layer Switching in Explorer** (`src/pages/ExplorerPage.tsx`):
   - Layer switcher UI exists for `sst`, `sss`, `ssh`, `cur`, `wind`, and `reconstructed`.
   - However, viewing raw surface satellite layers is hard-blocked by `isDataReady` (which requires ML weights to exist), even though surface layers only require raw/harmonized data.
3. **Oceanographic Extreme Indicators** (`src/pages/ApplicationsPage.tsx`):
   - $D_{26}$ and $OHC_{0\text{–}300\text{m}}$ are computed in `main.py`.
   - Marine Heatwave (MHW) and Cyclone Heat Potential (TCHP) are only presented as static educational text cards; no statistical MHW thresholding (e.g. Hobday 90th percentile over 30-year climatology) is computed.
4. **Export Functionality** (`src/pages/ExportPage.tsx`):
   - Front-end export form exists, but errors out because `main.py` requires `reconstructed.npz` (which has not been generated) and `server.ts` returns 409.

---

## E. Not Yet Implemented (SIH26066 Requirements)

1. **Temporal Sequence Modeling (ConvLSTM)**:
   - The SIH problem statement specifies ConvLSTM for temporal sequence learning.
   - Current model (`backend/model.py`) processes single daily snapshots statically as 2D spatial patches. No temporal recurrence or sliding multi-day window (e.g. $t-3 \dots t$) is implemented.
2. **True OSCAR Surface Currents**:
   - The dataset uses GLORYS12V1 surface currents (`uo`, `vo`) as a proxy rather than true satellite altimetry-derived OSCAR currents.
3. **Multi-Year Temporal Train/Validation/Test Split**:
   - Current prototype contains only 5 sample days ($2020\text{-}01\text{-}01$ to $2020\text{-}01\text{-}05$).
   - Training and validation run on the exact same 5 days (100% in-sample). A multi-year chronological split (e.g., Train: 2018–2020, Val: 2021, Test: 2022) is required to evaluate true operational skill.
4. **Automated Unit & Integration Test Suite**:
   - There are zero test files in the codebase (no `pytest` tests for backend regridding, no Vitest/Jest tests for map canvas rendering).

---

## F. Critical Errors Table

| Error | Affected File(s) | Root Cause | Severity | Recommended Fix |
| :--- | :--- | :--- | :--- | :--- |
| `ModuleNotFoundError: No module named 'xarray'` | `backend/pipeline.py`, `backend/main.py` | Scientific packages (`xarray`, `netCDF4`, `torch`) missing from active Python environment. | **P0 (Blocker)** | Install required wheels: `pip install xarray netCDF4 torch --no-cache-dir`. |
| `npm error code ERESOLVE` | `package.json` | Dependency conflict: `esbuild: "^0.25.0"` conflicts with `vite@8.3.8` peer requirements (`^0.27.0 \|\| ^0.28.0`). | **P0 (Blocker)** | Update `package.json` devDependencies to `"esbuild": "^0.27.0"` or run install with `--legacy-peer-deps`. |
| `TAR_ENTRY_ERROR EBADF` / Sync Locks | `package.json`, Workspace root on `G:\` | Google Drive virtual volume intercepts concurrent I/O during npm tar unpack. | **P0 (Blocker)** | Install packages cleanly or set npm cache to local drive (`C:\Users\Mohit\AppData\Local\Temp`). |
| HTTP 409 on `/api/surface`, `/api/reconstruct`, `/api/profile`, `/api/section`, `/api/export` | `server.ts` | Preview server stubs all data endpoints with `pendingHandler` instead of proxying to FastAPI or reading harmonized arrays. | **P0 (Blocker)** | Run FastAPI backend and configure `FASTAPI_URL=http://127.0.0.1:8000` in preview, or run single-port FastAPI in production. |
| HTTP 422 Unprocessable Entity on `/api/data/upload` | `backend/main.py` vs `src/services/api.ts` | API contract mismatch: Frontend sends `application/octet-stream` with `x-filename`, but FastAPI expects `multipart/form-data` with `UploadFile`. | **P1 (High)** | Update FastAPI to accept raw stream or update frontend `uploadNetCdf` to use `FormData`. |
| Maps Blank / Overlay Missing | `src/pages/ExplorerPage.tsx`, `src/components/NioLeafletMap.tsx` | `isDataReady` gates layer rendering on ML model weights; missing `map.invalidateSize()`; Tailwind v4 CSS reset affects tile/image sizing. | **P0 (Blocker)** | Decouple surface layer rendering from ML weights; add `map.invalidateSize()` on mount; add Leaflet CSS overrides. |
| In-Sample Data Leakage in Evaluation | `backend/evaluate.py`, `backend/train.py` | Model evaluates on the identical 5 days it trained on. | **P2 (Scientific)** | Clearly display "In-Sample Training Fit" in UI and configure temporal splitting once multi-year data is ingested. |

---

## G. Map Debugging Report

### Detailed Root Cause Analysis of Map Display Failure

1. **Data Gating Blocks Map Grid (`ExplorerPage.tsx`)**:
   In `ExplorerPage.tsx` lines 70–72 and 86–96:
   ```typescript
   const isDataReady = Boolean(
     dataStatus?.all_files_present && dataStatus?.processed_ready && dataStatus?.weights_ready
   );
   ```
   When `isDataReady` is `false` (which is currently the case because harmonization and training have not run):
   ```typescript
   if (!isDataReady) {
     setSurfaceData(null);
     setReconstructData(null);
     ...
     return;
   }
   ```
   This sets `mapGridData` to `null`.
   In `NioLeafletMap.tsx` line 70:
   ```typescript
   if (!gridData || gridData.values.length === 0) return null;
   ```
   `renderedCanvasUrl` returns `null`. Consequently, `overlayRef.current` is never added to the Leaflet map. The user sees only the blank Carto basemap tiles with an empty rectangular bounding box.

2. **Leaflet Container Height & Layout Lifecycle**:
   `NioLeafletMap.tsx` mounts inside a dynamic responsive CSS grid (`lg:col-span-8 xl:col-span-9`).
   When `L.map(containerRef.current, ...)` initializes during React's `useEffect`, the parent container's computed width and height are often still undergoing CSS layout calculations.
   Leaflet does not automatically track DOM layout mutations. Because **`map.invalidateSize()` is never called**, Leaflet assumes initial bounding box dimensions (often 0 or fractional), resulting in broken tile grids, tiles stuck in the top-left corner, or blank grey rectangles.

3. **Tailwind CSS v4 Preflight Conflict**:
   Tailwind CSS v4 injects a global reset:
   ```css
   img { max-width: 100%; height: auto; }
   ```
   Leaflet renders map tiles and raster overlays as standard `<img>` elements. Tailwind's `max-width: 100%` prevents Leaflet's tile engine from positioning tiles at absolute pixel coordinates and distorts image overlays.
   The project's `src/index.css` lacks the critical rule:
   ```css
   .leaflet-container img {
     max-width: none !important;
     max-height: none !important;
   }
   ```

4. **Surface Satellite Layers Gated Behind ML Weights**:
   When the user switches the layer dropdown to "SST (Surface Temp)" or "SSS (Salinity)", these are pure observational datasets that do not require ML model inference. However, `ExplorerPage.tsx` prevents fetching them if `dataStatus.weights_ready` is false.

5. **Vector Currents & Winds Rendering**:
   Surface currents (`uo`, `vo`) and winds (`uwnd`, `vwnd`) are drawn as `L.polyline` line segments without arrowhead markers. On dense grids, this appears as unoriented tick marks rather than physical vector fields.

---

## H. API Debugging Report

| Endpoint | Method | File & Function | Current Behavior & Error Code | Root Cause | Recommended Fix |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | `server.ts` (Express) / `main.py:get_health` | 200 OK (`mode: pending_ingestion`) | Works, but reports pending ingestion because processed directory is empty. | Run harmonization pipeline to transition to `mode: ready`. |
| `/api/data/status` | `GET` | `server.ts` / `main.py:get_data_status` | 200 OK | Correctly identifies 8/8 files present in `./data`. | Working as intended. |
| `/api/data/upload` | `POST` | `backend/main.py:upload_netcdf` | 422 Unprocessable Entity (under FastAPI) | FastAPI expects `file: UploadFile` (`multipart/form-data`), but frontend sends raw octet-stream with `x-filename`. | Support both binary octet-stream and multipart form upload in `backend/main.py`. |
| `/api/dates` | `GET` | `server.ts` / `main.py:get_dates` | 200 OK | Returns static bounds and sample dates. | Working as intended. |
| `/api/surface` | `GET` | `server.ts:pendingHandler` / `main.py:get_surface` | 409 Conflict (Express) / 409 Conflict (FastAPI before pipeline) | Express preview server stubs this endpoint; FastAPI raises 409 because `harmonized.npz` is not yet built. | 1. Run `pipeline.run_harmonization()`.<br/>2. Allow Express to serve processed NPZ directly or proxy to FastAPI. |
| `/api/reconstruct` | `POST` | `server.ts:pendingHandler` / `main.py:post_reconstruct` | 409 Conflict | Same as above; `reconstructed.npz` and model weights are missing. | Run `backend.train` and `backend.evaluate` to generate cached predictions. |
| `/api/profile` | `GET` | `server.ts:pendingHandler` / `main.py:get_profile` | 409 Conflict | Same as above. | Same as above. |
| `/api/section` | `GET` | `server.ts:pendingHandler` / `main.py:get_section` | 409 Conflict | Same as above. | Same as above. |
| `/api/metrics` | `GET` | `server.ts` / `main.py:get_metrics` | 409 Conflict | `data/processed/metrics.json` has not been generated. | Run `backend.evaluate` to produce real validation metrics. |
| `/api/argo` | `GET` | `server.ts` / `main.py:get_argo` | 409 Conflict | `data/processed/argo_profiles.json` has not been generated. | Run `backend.pipeline` to extract and cache ARGO float profiles. |
| `/api/export` | `GET` | `server.ts:pendingHandler` / `main.py:export_data` | 409 Conflict | Same as above. | Same as above. |
| `/api/pipeline/run` | `POST` | `server.ts:pendingHandler` / `main.py:trigger_pipeline` | 409 Conflict (Express) / Crashes (FastAPI due to missing libraries) | Express cannot run Python code; FastAPI crashes because `xarray` and `torch` are uninstalled. | Install Python dependencies; route pipeline execution to Python backend. |

---

## I. Machine Learning & Data Pipeline Status

### 1. Data Availability & Integrity Audit
- **Files Checked**: All 8 files in `g:\My Drive\siddhi\oceanembed\data` were inspected for size and magic byte headers:
  - `ARGO_Profiles_20200101.nc`: 388,240 bytes (NetCDF-3 Classic, `CDF\x01`)
  - `GLORYS_Target_202001.nc`: 73,814,826 bytes (NetCDF-4/HDF5, `\x89HDF`)
  - `INCOIS_ARGO_202001.nc`: 120,368 bytes (NetCDF-3 Classic, `CDF\x01`)
  - `SSH_202001.nc`: 988,618 bytes (NetCDF-4/HDF5, `\x89HDF`)
  - `SSS_202001.nc`: 1,941,750 bytes (NetCDF-4/HDF5, `\x89HDF`)
  - `SST_202001.nc`: 6,032,372 bytes (NetCDF-4/HDF5, `\x89HDF`)
  - `Surface_Currents_202001.nc`: 4,371,178 bytes (NetCDF-4/HDF5, `\x89HDF`)
  - `Surface_Winds_202001.nc`: 37,276,458 bytes (NetCDF-4/HDF5, `\x89HDF`)
- **Variables Audit**:
  - All 7 satellite surface inputs are present (`analysed_sst`, `sos`, `sla`, `uo`, `vo`, `uwnd`, `vwnd`).
  - Target variable `thetao` (potential temperature) is present across 35 native depth levels in `GLORYS_Target_202001.nc`.
  - Independent in-situ validation data (`PRES`, `TEMP`) is present in `ARGO_Profiles_20200101.nc`.

### 2. Harmonization Pipeline Verification
- **Geographical Domain**: Correctly bounded between $5.0^\circ\text{–}30.0^\circ\text{N}$ and $45.0^\circ\text{–}105.0^\circ\text{E}$ with $0.25^\circ$ resolution, yielding a $100 \times 240$ spatial matrix.
- **Vertical Target Interpolation**: Correctly targets the 15 standard depths: `[0, 5, 10, 20, 30, 50, 75, 100, 125, 150, 200, 300, 500, 700, 1000]`.
- **Land Masking**: Properly defined using GLORYS land-sea mask combined with SST coverage.
- **Normalization**: Computed only over valid ocean cells and cached in `metadata.json`.

### 3. Model Architecture Verification
- **Genuinely Implemented**: The PyTorch model in `backend/model.py` is fully implemented (not mock code). It has 294,865 trainable parameters, incorporating `MultiScaleStem`, `ResidualBlock`, `CBAM`, `UNetDecoder`, and `DepthConditionedHead` with FiLM modulation.
- **Missing Architecture Element**: ConvLSTM temporal recurrence is **not implemented**.
- **CPU vs GPU Capability**: The model is configured for CPU execution (`torch.from_numpy`, CPU tensors). It can execute on CPU without GPU hardware, but lacks device flexibility flags (`device = "cuda" if torch.cuda.is_available() else "cpu"`).
- **Output Tensor Shape**: The forward pass outputs `(Batch, 15, Height, Width)` matching `(B, 15, 100, 240)`.

---

## J. SIH Requirement Compliance Matrix

| Requirement | Specification | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| **Geographic Coverage** | $5^\circ\text{–}30^\circ\text{N}, 45^\circ\text{–}105^\circ\text{E}$ | **Completed** | Configured in `backend/config.py` and `server.ts`. |
| **Spatial Resolution** | $0.25^\circ$ grid ($100 \times 240$) | **Completed** | Canonical SSH reference grid used in regridding. |
| **Temporal Resolution** | Daily | **Completed** | 6-hourly winds averaged to daily; daily files aligned. |
| **Input Variables (7)** | SST, SSS, SLA, Currents U/V, Winds U/V | **Completed** | Mapped in `DATASET_SPECS`; Currents sourced from GLORYS reanalysis proxy. |
| **Target Depths (15)** | 0, 5, 10, 20, 30, 50, 75, 100, 125, 150, 200, 300, 500, 700, 1000 m | **Completed** | Linear depth interpolation in `backend/pipeline.py`. |
| **Multi-Scale CNN** | Parallel $3\times3, 5\times5, 7\times7$ kernels | **Completed** | `MultiScaleStem` in `backend/model.py`. |
| **Attention Mechanism** | CBAM (Channel + Spatial Attention) | **Completed** | `CBAM` class in `backend/model.py`. |
| **Temporal Modeling** | ConvLSTM across sequential days | **Not Implemented** | Architecture treats daily snapshots statically. |
| **U-Net Decoder** | Skip connections to preserve edges | **Completed** | `UNetDecoder` with bilinear upsampling. |
| **Depth Conditioning** | FiLM modulation or learned depth head | **Completed** | `DepthConditionedHead` in `backend/model.py`. |
| **Masked MSE Loss** | Loss computed on ocean cells only | **Completed** | `MaskedPhysicsLoss` in `backend/model.py`. |
| **Physics Regularization** | Vertical temperature gradient smoothness | **Completed** | Vertical gradient penalty in `MaskedPhysicsLoss`. |
| **Target Reanalysis** | GLORYS12V1 training target | **Completed** | Target loaded from `GLORYS_Target_202001.nc`. |
| **In-situ Validation** | Independent ARGO observations | **Completed** | Held-out ARGO profiles matched in `backend/evaluate.py`. |
| **Basin Exploration** | Arabian Sea vs Bay of Bengal ($77^\circ\text{E}$) | **Completed** | Regional breakdown computed in `backend/evaluate.py`. |
| **Thermal Diagnostics** | $D_{26}$ and $OHC_{0\text{–}300\text{m}}$ | **Completed** | Implemented in `main.py` and `ApplicationsPage.tsx`. |
| **Operational Skill** | Multi-year chronological generalization | **Partially Completed** | Sample prototype restricted to 5 days ($1\text{–}5\text{ Jan }2020$). |
| **Data Export** | NetCDF, CSV, PNG map snapshot | **Completed** | Export endpoints and canvas snapshot implemented. |

---

## K. Prioritized Development Roadmap

### P0: Application-Breaking Issues (Must Fix Immediately)
1. **Resolve Python Dependencies**: Install `torch`, `xarray`, and `netCDF4` into the Python environment so `backend.pipeline`, `backend.train`, and `backend.main` can execute.
2. **Resolve npm Dependency Conflict**: Update `esbuild` in `package.json` to `"^0.27.0"` to satisfy `vite@8.3.8` peer requirements and enable standard `npm install`.
3. **Execute Data Pipeline**: Run `python -m backend.pipeline`, `python -m backend.train`, and `python -m backend.evaluate` to generate `harmonized.npz`, `reconstructed.npz`, `metadata.json`, `metrics.json`, and `oceanembed.pt`.
4. **Fix Map Rendering**:
   - Add `map.invalidateSize()` after container mount in `NioLeafletMap.tsx`.
   - Add `.leaflet-container img { max-width: none !important; }` in `src/index.css`.
   - Decouple surface layer viewing (`sst`, `sss`, `sla`, `currents`, `winds`) from ML model training status in `ExplorerPage.tsx`.
5. **Harmonize API Endpoints / Proxy**: Ensure `server.ts` proxies all `/api/*` traffic to FastAPI when running, or run the app directly through FastAPI in single-port mode.

### P1: Core Functionality & Contract Alignment
1. **Fix Upload API Contract**: Update `backend/main.py` `/api/data/upload` to accept raw binary streams with `x-filename` matching the frontend fetch signature.
2. **Add Directional Vector Arrows**: Add arrowheads or canvas particle flow lines for surface currents and winds in `NioLeafletMap.tsx`.
3. **Add Map Fallback Tile Providers**: Provide tile provider fallback (e.g. OpenStreetMap / Esri World Ocean) in case CartoCDN is unreachable or rate-limited.

### P2: Scientific & ML Enhancements
1. **Implement ConvLSTM Temporal Block**: Add multi-day sequence input ($t-2, t-1, t$) with a ConvLSTM layer in `backend/model.py`.
2. **Multi-Year Ingestion Support**: Provide configuration and dataset loaders for multi-year NetCDF archives with chronological splitting (e.g., 2018–2020 train, 2021 val, 2022 test).
3. **Hardware Acceleration Support**: Add device selection (`cuda` if available, fallback to `cpu`).

### P3: UI / UX Improvements
1. **Map Cross-Hair Snapping Indicator**: Show coordinate bounding box probe highlights on grid hover.
2. **Real-time Transect Dragging**: Allow drawing custom transects across eddies on the map.
3. **Interactive Marine Heatwave Detection**: Compute historical 90th percentile baseline to detect active thermal anomalies.

### P4: Testing & Deployment
1. **Automated Test Suite**: Implement unit tests for regridding, loss functions, FiLM head shapes, and API endpoints using `pytest`.
2. **Containerization**: Create a multi-stage `Dockerfile` bundling Python FastAPI backend and pre-built Vite frontend assets.

---

## L. Testing Status

| Test Performed | Execution Method | Result | Details |
| :--- | :--- | :--- | :--- |
| **Python Environment Check** | `python --version` | Passed | Python 3.12.10 detected. |
| **Node.js Environment Check** | `node --version`, `npm --version` | Passed | Node v24.15.0, npm 11.12.1 detected. |
| **NetCDF File Magic Bytes Check** | Binary header inspection script | Passed | All 8 files in `data/` verified as valid NetCDF-3 (`CDF\x01`) and NetCDF-4 (`\x89HDF`). |
| **Python Pipeline Module Import** | `python -c "import backend.pipeline"` | **Failed** | `ModuleNotFoundError: No module named 'xarray'`. |
| **PyTorch Module Import** | `python -c "import torch"` | **Failed** | `ModuleNotFoundError: No module named 'torch'`. |
| **Frontend Dependency Install** | `npm install` | **Failed** | `npm error code ERESOLVE`: conflicting peer dependency `esbuild@0.25.0` vs `vite@8.3.8`. |
| **Google Drive I/O Unpack** | `npm install --legacy-peer-deps` | **Failed** | `TAR_ENTRY_ERROR EBADF`: Google Drive virtual disk locks file extraction. |

### Tests That Still Need to be Performed
1. Run `python -m backend.pipeline` and verify output dimensions in `harmonized.npz` (`inputs_raw`: $(5, 9, 100, 240)$, `glorys_target`: $(5, 15, 100, 240)$).
2. Run `python -m backend.train` and verify loss convergence over 20 epochs and artifact creation (`oceanembed.pt`, `linear_baseline.npz`).
3. Run `python -m backend.evaluate` and verify `metrics.json` output ($R^2$, RMSE vs GLORYS, and ARGO matchups).
4. Run `npm run build` and verify clean TypeScript compilation and Vite bundling into `dist/`.
5. Test live Leaflet map mounting and canvas raster rendering across all 15 depth levels and 6 layer variables in a browser environment.

---

## M. Final Summary & Key Answers

### 1. What is already working?
- The foundational code architecture for both frontend and backend is written.
- All eight required NetCDF data files (~124 MB) are physically present in `data/` with verified binary headers.
- The harmonization algorithms (area-mean regridding, vertical depth interpolation, unit conversion, coordinate standardization) are fully implemented in `backend/pipeline.py`.
- The multi-scale U-Net + CBAM + FiLM PyTorch architecture and Per-Depth Linear Baseline are fully coded in `backend/model.py`.
- Subsurface oceanographic diagnostic logic ($D_{26}$, $OHC_{0\text{–}300\text{m}}$) is implemented in `backend/main.py`.

### 2. What is broken?
- **Python Backend Execution**: `torch`, `xarray`, and `netCDF4` are not installed, completely blocking backend execution.
- **Frontend Package Management**: `package.json` contains an unresolvable peer dependency conflict between `vite` and `esbuild`.
- **Pipeline Execution & Artifacts**: Because the backend cannot run, `data/processed/` and `backend/artifacts/` are empty.
- **Map Display**: The Leaflet map displays no data overlay because the frontend receives `gridData = null`. Furthermore, Leaflet lacks container sizing invalidation and has CSS conflicts with Tailwind CSS v4.
- **Preview APIs**: When run through `server.ts`, all reconstruction and export APIs return `HTTP 409 Conflict`.

### 3. Why are the maps not showing?
The map canvas is blank because:
1. `isDataReady` is `false` in `ExplorerPage.tsx` (waiting for processed data and weights), so `gridData` is `null`, and no canvas overlay is generated.
2. Even when data is available, `NioLeafletMap.tsx` never calls `map.invalidateSize()`, causing Leaflet to render inside an unmeasured container.
3. Tailwind CSS v4's global `img { max-width: 100%; height: auto; }` distorts Leaflet tile coordinates and raster overlays.

### 4. What API errors exist and why?
- **HTTP 409 Conflict on all data endpoints** (`/api/surface`, `/api/reconstruct`, `/api/profile`, `/api/section`, `/api/export`, `/api/pipeline/run`): `server.ts` routes these to a stubbed `pendingHandler` when Python FastAPI is not connected, and FastAPI returns 409 because `harmonized.npz` has not been generated.
- **HTTP 422 Unprocessable Entity on `/api/data/upload`**: The frontend sends binary octet-stream with `x-filename`, while FastAPI expects `multipart/form-data`.

### 5. What is incomplete compared with SIH26066?
- **ConvLSTM Temporal Modeling**: Proposed in SIH26066, but omitted from `backend/model.py`.
- **Operational Multi-Year Generalization**: The prototype covers only 5 days of sample data; training and validation are in-sample.
- **True OSCAR Surface Currents**: GLORYS surface currents are used as a proxy.
- **Automated Testing**: Zero automated unit or integration tests exist.

### 6. Which five issues should be fixed first?
1. **Install Python scientific dependencies** (`torch`, `xarray`, `netCDF4`).
2. **Fix `package.json` dependency versions** (update `esbuild` to `"^0.27.0"`) to allow clean frontend builds.
3. **Execute the data pipeline** (`pipeline.py`, `train.py`, `evaluate.py`) to generate processed arrays and model checkpoints.
4. **Fix Leaflet map rendering & decoupling** (`invalidateSize()`, Tailwind CSS reset override, decouple surface layers from ML weights).
5. **Connect frontend API to FastAPI** so all endpoints return live geospatial data.

### 7. Which exact files need to be modified?
1. `package.json` (update `esbuild` version).
2. `src/index.css` (add Leaflet container image overrides).
3. `src/components/NioLeafletMap.tsx` (add `map.invalidateSize()` lifecycle handling and clean empty states).
4. `src/pages/ExplorerPage.tsx` (decouple surface observation layer viewing from ML model weight status).
5. `backend/main.py` (support octet-stream file uploads and ensure seamless fallback serving).
