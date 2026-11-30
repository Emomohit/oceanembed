"""Central configuration for OceanEmbed (SIH26066, MoES/INCOIS)."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent

# Prefer /data when mounted, fall back to ./data inside the project directory
_env_data_dir = os.environ.get("OCEANEMBED_DATA_DIR")
if _env_data_dir:
    DATA_DIR = Path(_env_data_dir)
elif Path("/data").exists():
    DATA_DIR = Path("/data")
else:
    DATA_DIR = BASE_DIR / "data"

PROCESSED_DIR = DATA_DIR / "processed"
ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"

# North Indian Ocean 0.25-degree grid specification
LAT_MIN = 5.0
LAT_MAX = 30.0
LON_MIN = 45.0
LON_MAX = 105.0
GRID_RES = 0.25
N_LAT = 100
N_LON = 240
ARABIAN_SEA_LON_SPLIT = 77.0  # lon < 77E -> Arabian Sea, lon >= 77E -> Bay of Bengal

# 15 target subsurface depth levels in meters
TARGET_DEPTHS = [0, 5, 10, 20, 30, 50, 75, 100, 125, 150, 200, 300, 500, 700, 1000]
N_DEPTHS = len(TARGET_DEPTHS)

# Sample prototype period (5 days)
SAMPLE_DATES = [
    "2020-01-01",
    "2020-01-02",
    "2020-01-03",
    "2020-01-04",
    "2020-01-05",
]

# Expected NetCDF filenames, variable mappings, and provenance metadata
DATASET_SPECS = {
    "sst": {
        "filename": "SST_202001.nc",
        "variables": ["analysed_sst"],
        "product": "GHRSST / OSTIA L4 SST",
        "native_res": "0.05° daily",
        "harmonized_res": "0.25° daily (area-mean)",
        "units": "°C",
        "role": "Surface Input",
        "notes": "Convert Kelvin to °C if field mean > 100.",
    },
    "sss": {
        "filename": "SSS_202001.nc",
        "variables": ["sos"],
        "product": "Copernicus / SMOS-SMAP L4 SSS",
        "native_res": "0.125° daily (depth=1)",
        "harmonized_res": "0.25° daily (area-mean)",
        "units": "PSU",
        "role": "Surface Input",
        "notes": "Squeeze singleton depth dimension.",
    },
    "ssh": {
        "filename": "SSH_202001.nc",
        "variables": ["sla", "adt"],
        "product": "CMEMS L4 Sea Level (SLA used, ADT auxiliary)",
        "native_res": "0.25° daily",
        "harmonized_res": "0.25° daily (target grid)",
        "units": "m",
        "role": "Surface Input & Reference Grid",
        "notes": "Defines the canonical 100x240 0.25° NIO grid.",
    },
    "currents": {
        "filename": "Surface_Currents_202001.nc",
        "variables": ["uo", "vo"],
        "product": "GLORYS12V1 Surface Currents (proxy for OSCAR)",
        "native_res": "1/12° daily (depth=1)",
        "harmonized_res": "0.25° daily (area-mean)",
        "units": "m/s",
        "role": "Surface Input",
        "notes": "Squeeze singleton depth dimension. Sourced from GLORYS12V1, not true OSCAR.",
    },
    "winds": {
        "filename": "Surface_Winds_202001.nc",
        "variables": ["eastward_wind", "northward_wind"],
        "product": "6-hourly Global Surface Winds",
        "native_res": "Global 6-hourly (lon 0-360°)",
        "harmonized_res": "0.25° daily mean",
        "units": "m/s",
        "role": "Surface Input",
        "notes": "Wrap 0-360° lon, crop to NIO, average 6-hourly steps to daily.",
    },
    "glorys": {
        "filename": "GLORYS_Target_202001.nc",
        "variables": ["thetao"],
        "product": "CMEMS GLORYS12V1 Reanalysis",
        "native_res": "1/12° daily, 35 depth levels",
        "harmonized_res": "0.25° daily, 15 target depths",
        "units": "°C",
        "role": "Training Target & Land Mask",
        "notes": "Vertical interpolation to 15 depths + area-mean regrid to 0.25°.",
    },
    "incois_argo": {
        "filename": "INCOIS_ARGO_202001.nc",
        "variables": ["TEMP"],
        "product": "INCOIS Monthly Gridded Argo (15 Jan 2020)",
        "native_res": "1° monthly (ZAX depth)",
        "harmonized_res": "Coarse sanity check",
        "units": "°C",
        "role": "Coarse Sanity Check",
        "notes": "Monthly gridded climatological/analysis sanity check only.",
    },
    "argo_profiles": {
        "filename": "ARGO_Profiles_20200101.nc",
        "variables": ["time", "latitude", "longitude", "PRES", "TEMP"],
        "product": "In-situ Argo Float Profiles",
        "native_res": "Point profiles (PRES dbar)",
        "harmonized_res": "15 target depths per profile",
        "units": "°C",
        "role": "Validation Only (Never Trained)",
        "notes": "Group by (time, lat, lon), PRES dbar ≈ depth m, held out from training.",
    },
}

# Input channel names fed into OceanEmbedNet (7 satellite/surface + 2 spatial coordinates)
INPUT_CHANNELS = ["sst", "sss", "sla", "uo", "vo", "uwnd", "vwnd", "lat", "lon"]

# CPU-light training configuration
TRAIN_CONFIG = {
    "patch_size": 64,
    "patches_per_epoch": 64,
    "batch_size": 8,
    "epochs": 20,
    "learning_rate": 1e-3,
    "weight_decay": 1e-4,
    "smoothness_weight": 0.05,
    "base_channels": 32,
    "seed": 42,
}
