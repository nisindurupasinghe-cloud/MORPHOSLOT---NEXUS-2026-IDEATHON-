"""Stage 5 verification tests: FastAPI REST API endpoints and session overrides."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_and_cached_benchmark_endpoints() -> None:
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    body = r_health.json()
    assert body["status"] == "ok"
    assert body["benchmark_cached"] is True

    r_bench = client.get("/api/benchmark")
    assert r_bench.status_code == 200
    bench = r_bench.json()
    assert bench["paired_benchmark"]["metadata"]["n_seeds"] == 30
    assert len(bench["stress_suite"]["scenarios"]) == 3
    assert bench["milp_verification"]["milp_status"] == "Optimal"


def test_simulate_live_and_supervisor_overrides() -> None:
    r_sim = client.post(
        "/api/simulate-live",
        json={
            "seed": 42,
            "num_skus": 600,
            "num_nights": 12,
            "seasonal_flip_night": 6,
            "target_night": 10,
            "orders_per_night": 120,
            "missing_id_rate": 0.05,
            "move_budget": 15,
            "blocked_aisles": [10],
        },
    )
    assert r_sim.status_code == 200
    data = r_sim.json()
    assert data["kpis_after"]["zone_violations"] == 0
    assert data["kpis_after"]["flow_conservation_error"] < 1e-9
    assert len(data["graph_nodes"]) == 301
    assert len(data["moves"]) > 0
    assert data["moves"][0]["sku_weight_kg"] is not None
    assert data["moves"][0]["to_max_weight_kg"] is not None

    first_seq = data["moves"][0]["move_seq"]
    orig_moves_used = data["kpis_after"]["moves_used"]
    r_ovr = client.post(
        "/api/apply-overrides",
        json={"session_id": data["session_id"], "rejected_move_seqs": [first_seq]},
    )
    assert r_ovr.status_code == 200
    ovr = r_ovr.json()
    assert ovr["moves"][0]["approved"] is False
    assert ovr["kpis_after"]["zone_violations"] == 0
    assert "distance_reduction_vs_coi_pct" in ovr["kpis_after"]
    assert ovr["kpis_after"]["budget_compliance"] is True

    # Re-approving all moves restores approved=True and original moves_used
    r_reapprove = client.post(
        "/api/apply-overrides",
        json={"session_id": data["session_id"], "rejected_move_seqs": []},
    )
    assert r_reapprove.status_code == 200
    reapp = r_reapprove.json()
    assert reapp["moves"][0]["approved"] is True
    assert reapp["kpis_after"]["moves_used"] == orig_moves_used


def test_sample_csv_download_and_multipart_upload() -> None:
    sku_csv = client.get("/api/sample-csv/sku_master?seed=5&num_skus=400").text
    slot_csv = client.get("/api/sample-csv/slot_master?seed=5&num_skus=400").text
    order_csv = client.get("/api/sample-csv/order_lines?seed=5&num_skus=400").text

    r_up = client.post(
        "/api/upload-csv",
        files={
            "sku_master": ("sku_master.csv", sku_csv.encode("utf-8"), "text/csv"),
            "slot_master": ("slot_master.csv", slot_csv.encode("utf-8"), "text/csv"),
            "order_lines": ("order_lines.csv", order_csv.encode("utf-8"), "text/csv"),
        },
        data={
            "target_night": "10",
            "move_budget": "15",
            "move_cadence": "weekly",
            "promo_family_multipliers": '{"F06": 2.0}',
        },
    )
    assert r_up.status_code == 200
    up = r_up.json()
    assert up["data_source"] == "USER_UPLOADED_CSV"
    assert up["ingestion_summary"]["quarantined_rows"] > 0
    assert up["kpis_after"]["zone_violations"] == 0
    assert up["kpis_after"]["move_cadence"] == "weekly"


def test_live_milp_verify_endpoint() -> None:
    r_milp = client.post(
        "/api/verify-milp",
        json={"seed": 42, "num_skus": 400, "sub_sku_count": 24, "sub_budget_m": 6},
    )
    assert r_milp.status_code == 200
    m = r_milp.json()
    assert m["milp_status"] == "Optimal"
    assert m["constraints_verified"] is True


def test_spa_root_serves_frontend_bundle() -> None:
    r_root = client.get("/")
    assert r_root.status_code == 200
    assert "MORPHOSLOT" in r_root.text


def test_simulate_timeline_and_sshape_race_endpoint() -> None:
    r_tl = client.post(
        "/api/simulate-timeline",
        json={
            "seed": 42,
            "num_skus": 600,
            "num_nights": 10,
            "seasonal_flip_night": 5,
            "orders_per_night": 80,
            "missing_id_rate": 0.03,
            "move_budget": 15,
            "blocked_aisles": [10],
        },
    )
    assert r_tl.status_code == 200
    body = r_tl.json()
    assert body["data_source"] == "SYNTHETIC_CALIBRATED_GENERATOR"
    assert body["metadata"]["picker_speed_mps"] == 1.2
    assert len(body["frames"]) == 10
    assert len(body["layout"]["bay_node_ids"]) == 240
    assert len(body["layout"]["nodes"]) == 301
    for fr in body["frames"]:
        assert fr["metrics"]["zone_violations"] == 0
        assert fr["metrics"]["flow_conservation_error"] < 1e-9
        assert len(fr["bay_costs"]) == 240
        assert len(fr["bay_level_hot"]) == 240

    assert len(body["sample_orders"]) > 0
    order0 = body["sample_orders"][0]
    for route_key in ("static_route", "morphoslot_route"):
        rt = order0[route_key]
        assert rt["distance_m"] > 0
        assert len(rt["waypoints"]) >= 4
        # Every waypoint segment must be strictly orthogonal
        wps = rt["waypoints"]
        for i in range(1, len(wps)):
            dx = abs(wps[i][0] - wps[i - 1][0])
            dy = abs(wps[i][1] - wps[i - 1][1])
            assert dx < 1e-4 or dy < 1e-4
        assert len(rt["stops"]) == order0["sku_count"]


