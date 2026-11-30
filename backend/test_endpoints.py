"""Comprehensive endpoint verification test suite for OceanEmbed FastAPI."""

import sys
from fastapi.testclient import TestClient

from backend.main import app

client = TestClient(app)


def test_all():
    print("=== OCEANEMBED API ENDPOINT TEST SUITE ===")
    results = {}

    # 1. /api/health
    resp = client.get("/api/health")
    assert resp.status_code == 200, f"Health failed: {resp.text}"
    data = resp.json()
    assert data["status"] == "ok"
    assert data["mode"] == "ready"
    assert data["model_trained"] is True
    print("[PASS] GET /api/health (200 OK, mode: ready, model_trained: True)")
    results["health"] = resp.status_code

    # 2. /api/data/status
    resp = client.get("/api/data/status")
    assert resp.status_code == 200, f"Data status failed: {resp.text}"
    data = resp.json()
    assert data["all_files_present"] is True
    assert data["processed_ready"] is True
    assert data["weights_ready"] is True
    assert data["present_count"] == 8
    print(f"[PASS] GET /api/data/status (200 OK, files: {data['present_count']}/8, processed: True)")
    results["data_status"] = resp.status_code

    # 3. /api/dates
    resp = client.get("/api/dates")
    assert resp.status_code == 200, f"Dates failed: {resp.text}"
    data = resp.json()
    assert len(data["dates"]) == 5
    assert len(data["depths_m"]) == 15
    assert data["processed_ready"] is True
    assert data["weights_ready"] is True
    print(f"[PASS] GET /api/dates (200 OK, dates: {data['dates']}, depths: {len(data['depths_m'])})")
    results["dates"] = resp.status_code

    # 4. /api/model/info
    resp = client.get("/api/model/info")
    assert resp.status_code == 200, f"Model info failed: {resp.text}"
    data = resp.json()
    assert data["weights_loaded"] is True
    assert data["n_parameters"] == 737617
    print(f"[PASS] GET /api/model/info (200 OK, name: {data['name']}, params: {data['n_parameters']:,})")
    results["model_info"] = resp.status_code

    # 5. /api/metrics
    resp = client.get("/api/metrics")
    assert resp.status_code == 200, f"Metrics failed: {resp.text}"
    data = resp.json()
    assert "overall" in data
    assert "model" in data["overall"]
    oe_rmse = data["overall"]["model"]["rmse"]
    oe_r2 = data["overall"]["model"]["r2"]
    print(f"[PASS] GET /api/metrics (200 OK, OceanEmbedNet RMSE: {oe_rmse:.4f} °C, R²: {oe_r2:.4f})")
    results["metrics"] = resp.status_code

    # 6. /api/argo
    resp = client.get("/api/argo?date=2020-01-01")
    assert resp.status_code == 200, f"Argo failed: {resp.text}"
    data = resp.json()
    assert data["count"] > 0
    print(f"[PASS] GET /api/argo (200 OK, count: {data['count']} profiles on 2020-01-01)")
    results["argo"] = resp.status_code

    # 7. /api/surface (SST)
    resp = client.get("/api/surface?date=2020-01-01&variable=sst")
    assert resp.status_code == 200, f"Surface SST failed: {resp.text}"
    data = resp.json()
    assert data["units"] == "°C"
    assert len(data["values"]) == 100
    assert len(data["values"][0]) == 240
    print(f"[PASS] GET /api/surface?variable=sst (200 OK, range: {data['min']} to {data['max']} °C)")
    results["surface_sst"] = resp.status_code

    # 8. /api/surface (Currents)
    resp = client.get("/api/surface?date=2020-01-01&variable=cur")
    assert resp.status_code == 200, f"Surface Currents failed: {resp.text}"
    data = resp.json()
    assert data["units"] == "m/s"
    assert "u" in data and "v" in data
    print(f"[PASS] GET /api/surface?variable=cur (200 OK, max speed: {data['max']} m/s)")
    results["surface_cur"] = resp.status_code

    # 9. /api/reconstruct
    resp = client.post("/api/reconstruct", json={"date": "2020-01-01", "depth": 50})
    assert resp.status_code == 200, f"Reconstruct failed: {resp.text}"
    data = resp.json()
    assert data["depth_m"] == 50
    assert "d26_m" in data and "ohc_kj_cm2" in data
    print(f"[PASS] POST /api/reconstruct (200 OK, depth: 50m, range: {data['min']} to {data['max']} °C)")
    results["reconstruct"] = resp.status_code

    # 10. /api/profile
    resp = client.get("/api/profile?lat=15.125&lon=68.125&date=2020-01-01")
    assert resp.status_code == 200, f"Profile failed: {resp.text}"
    data = resp.json()
    assert data["is_ocean"] is True
    assert len(data["reconstructed_c"]) == 15
    print(f"[PASS] GET /api/profile (200 OK, ocean cell 15.125N, 68.125E, surface: {data['reconstructed_c'][0]} °C)")
    results["profile"] = resp.status_code

    # 11. /api/section
    resp = client.get("/api/section?date=2020-01-01&lat=15.125")
    assert resp.status_code == 200, f"Section failed: {resp.text}"
    data = resp.json()
    assert data["axis"] == "lon"
    assert len(data["values"]) == 15
    print(f"[PASS] GET /api/section (200 OK, 15 depths x {len(data['coords'])} longitudes)")
    results["section"] = resp.status_code

    # 12. /api/export
    resp = client.get("/api/export?date=2020-01-01&format=csv&depth=50")
    assert resp.status_code == 200, f"Export CSV failed: {resp.text}"
    assert "text/csv" in resp.headers["content-type"]
    lines = resp.text.splitlines()
    assert len(lines) > 1000
    print(f"[PASS] GET /api/export (200 OK, CSV rows: {len(lines):,})")
    results["export"] = resp.status_code

    # 13. /api/data/upload (Octet-stream contract fix)
    from backend.config import DATA_DIR
    real_sst_path = DATA_DIR / "SST_202001.nc"
    real_bytes = real_sst_path.read_bytes()
    resp = client.post(
        "/api/data/upload",
        content=real_bytes,
        headers={"Content-Type": "application/octet-stream", "x-filename": "SST_202001.nc"},
    )
    assert resp.status_code == 200, f"Upload contract failed: {resp.text}"
    data = resp.json()
    assert data["uploaded"] == "SST_202001.nc"
    assert data["size_bytes"] == len(real_bytes)
    print(f"[PASS] POST /api/data/upload (200 OK, raw binary + x-filename contract verified, {len(real_bytes):,} bytes)")
    results["upload"] = resp.status_code

    # 14. Negative tests
    resp_404 = client.get("/api/surface?date=1999-01-01&variable=sst")
    assert resp_404.status_code == 404
    print("[PASS] Negative test 404 for invalid date")

    resp_400 = client.post("/api/reconstruct", json={"date": "2020-01-01", "depth": 9999})
    assert resp_400.status_code == 400
    print("[PASS] Negative test 400 for invalid depth level")

    print("\nALL 14 API TEST CASES PASSED CLEANLY!")
    return results


if __name__ == "__main__":
    test_all()
