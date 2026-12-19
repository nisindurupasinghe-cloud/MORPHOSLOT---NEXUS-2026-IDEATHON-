"""Stage 6 verification tests: Bounded Operator-Edge AI, Statistical Surge Detection,
and Deterministic Quarantine Cross-Reference Assist (zero LLM on inventory IDs).
"""

from __future__ import annotations

from fastapi.testclient import TestClient

import app.ai_assist as ai_assist
from app.main import app

client = TestClient(app)


def _clear_gemini_env(monkeypatch) -> None:
    for var in ("GEMINI_API_KEY", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEYS"):
        monkeypatch.delenv(var, raising=False)
    ai_assist.reset_key_cooldowns()


def test_health_exposes_ai_copilot_fields() -> None:
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "ai_copilot_configured" in body
    assert isinstance(body["ai_copilot_configured"], bool)
    assert "ai_copilot_key_count" in body
    assert isinstance(body["ai_copilot_key_count"], int)
    assert "ai_model_default" in body
    assert body["benchmark_cached"] is True


def test_family_catalog_covers_f01_to_f25() -> None:
    r = client.get("/api/ai/family-catalog")
    assert r.status_code == 200
    fams = r.json()["families"]
    assert len(fams) == 25
    assert "F01" in fams and "F25" in fams
    assert fams["F01"]["zone"] == "CHILLED"
    assert fams["F21"]["zone"] == "AMBIENT_BULK"


def test_offline_parse_command_avurudu_dairy_example(monkeypatch) -> None:
    _clear_gemini_env(monkeypatch)
    r = client.post(
        "/api/ai/parse-command",
        json={
            "command": "Avurudu dairy rush +50%, Aisle 10 forklift down, cap at 15 moves",
            "current_params": {
                "move_budget": 25,
                "move_cadence": "daily",
                "demand_multiplier": 1.0,
                "missing_id_rate": 0.03,
                "blocked_aisles": [],
                "promo_family_multipliers": {},
            },
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["engine"] == "offline_fallback"
    assert body["fallback_reason"] is not None
    assert body["proposed_params"]["move_budget"] == 15
    assert body["proposed_params"]["blocked_aisles"] == [10]
    assert body["proposed_params"]["promo_family_multipliers"] == {"F01": 1.5}
    assert len(body["changes"]) == 3


def test_offline_parse_command_edge_cases_and_clamping(monkeypatch) -> None:
    _clear_gemini_env(monkeypatch)

    # Reopen aisle, weekly cadence, clear promos
    r1 = client.post(
        "/api/ai/parse-command",
        json={
            "command": "Reopen aisle 10, clear promos, switch to weekly cadence",
            "current_params": {
                "move_budget": 15,
                "move_cadence": "daily",
                "blocked_aisles": [10],
                "promo_family_multipliers": {"F01": 1.5},
            },
        },
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["engine"] == "offline_fallback"
    assert b1["proposed_params"]["blocked_aisles"] == []
    assert b1["proposed_params"]["promo_family_multipliers"] == {}
    assert b1["proposed_params"]["move_cadence"] == "weekly"

    # Short-staffed, explicit F06 2x, 15% bad barcodes
    r2 = client.post(
        "/api/ai/parse-command",
        json={
            "command": "Short-staffed tonight, F06 2x promo, 15% bad barcodes",
            "current_params": {
                "move_budget": 25,
                "missing_id_rate": 0.03,
                "promo_family_multipliers": {},
            },
        },
    )
    assert r2.status_code == 200
    b2 = r2.json()
    assert b2["proposed_params"]["move_budget"] == 12
    assert b2["proposed_params"]["promo_family_multipliers"] == {"F06": 2.0}
    assert abs(b2["proposed_params"]["missing_id_rate"] - 0.15) < 1e-6

    # Clamping out-of-range values
    r3 = client.post(
        "/api/ai/parse-command",
        json={
            "command": "cap at 999 moves, global surge +500%",
            "current_params": {"move_budget": 25, "demand_multiplier": 1.0},
        },
    )
    assert r3.status_code == 200
    b3 = r3.json()
    assert b3["proposed_params"]["move_budget"] == 60
    assert b3["proposed_params"]["demand_multiplier"] == 2.5
    assert len(b3["warnings"]) >= 1


def test_simulated_gemini_timeout_gracefully_falls_back(monkeypatch) -> None:
    def _fake_timeout(*_args, **_kwargs):
        return None, None, "TimeoutError: Gemini exceeded 5.0s timeout"

    monkeypatch.setattr(ai_assist, "_call_gemini_structured", _fake_timeout)
    r = client.post(
        "/api/ai/parse-command",
        json={
            "command": "block aisle 6, cap at 18 moves",
            "current_params": {"move_budget": 25, "blocked_aisles": []},
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["engine"] == "offline_fallback"
    assert "TimeoutError" in (body["fallback_reason"] or "")
    assert body["proposed_params"]["blocked_aisles"] == [6]
    assert body["proposed_params"]["move_budget"] == 18


def test_shift_brief_surge_alerts_and_deterministic_quarantine(monkeypatch) -> None:
    _clear_gemini_env(monkeypatch)

    sim_payload = {
        "seed": 42,
        "num_skus": 600,
        "num_nights": 12,
        "seasonal_flip_night": 6,
        "target_night": 10,
        "orders_per_night": 120,
        "missing_id_rate": 0.05,
        "move_budget": 15,
        "blocked_aisles": [10],
    }
    r_sim = client.post("/api/simulate-live", json=sim_payload)
    assert r_sim.status_code == 200
    sim = r_sim.json()
    sid = sim["session_id"]
    orig_quarantined = sim["ingestion_summary"]["quarantined_rows"]
    assert orig_quarantined > 0

    # 1. Grounded shift brief (offline fallback)
    r_brief = client.post("/api/ai/shift-brief", json={"session_id": sid})
    assert r_brief.status_code == 200
    brief = r_brief.json()
    assert brief["engine"] == "offline_fallback"
    assert len(brief["bullets"]) == 3
    assert f"{sim['kpis_after']['mean_pick_distance_m']:.1f}" in brief["headline"]
    assert "A10" in brief["watchout"]

    # 2. Deterministic statistical surge alerts (zero LLM)
    r_surge = client.get(f"/api/ai/surge-alerts/{sid}")
    assert r_surge.status_code == 200
    surge = r_surge.json()
    assert surge["method"] == "rolling_zscore_ewma_deterministic"
    assert surge["llm_used"] is False
    assert len(surge["alerts"]) > 0
    for al in surge["alerts"]:
        assert al["z_score"] >= 1.2
        assert 1.2 <= al["suggested_beta"] <= 2.5

    # 3. Deterministic quarantine cross-reference (zero LLM)
    r_tri = client.post(
        "/api/ai/quarantine-triage",
        json={"session_id": sid, "max_rows": 50},
    )
    assert r_tri.status_code == 200
    tri = r_tri.json()
    assert tri["llm_used"] is False
    assert tri["total_quarantined"] == orig_quarantined
    assert tri["exact_match_count"] == orig_quarantined
    assert tri["manual_audit_count"] == 0

    # 4. Opt-in apply exact matches -> reduces quarantine to 0 with 0 violations
    r_app = client.post(
        "/api/ai/apply-quarantine-resolutions",
        json={"session_id": sid, "approve_all_exact": True},
    )
    assert r_app.status_code == 200
    repaired = r_app.json()
    assert repaired["resolved_quarantine_rows"] == orig_quarantined
    assert repaired["ingestion_summary"]["quarantined_rows"] == 0
    assert repaired["kpis_after"]["zone_violations"] == 0

    # 5. Fresh simulation with same seed remains untouched (no cache mutation)
    r_fresh = client.post("/api/simulate-live", json=sim_payload)
    assert r_fresh.status_code == 200
    assert r_fresh.json()["ingestion_summary"]["quarantined_rows"] == orig_quarantined


def test_multi_key_pool_and_quota_failover(monkeypatch) -> None:
    _clear_gemini_env(monkeypatch)
    monkeypatch.setenv("GEMINI_API_KEY", "fake-key-1")
    monkeypatch.setenv("GEMINI_API_KEY_2", "fake-key-2")
    monkeypatch.setenv("GEMINI_API_KEY_3", "fake-key-3")

    assert ai_assist.get_gemini_key_count() == 3
    h = client.get("/api/health").json()
    assert h["ai_copilot_configured"] is True
    assert h["ai_copilot_key_count"] == 3

    calls: list[str] = []

    class _FakeResp:
        def __init__(self, parsed):
            self.parsed = parsed
            self.text = parsed.model_dump_json()

    class _FakeModels:
        def __init__(self, api_key: str):
            self._api_key = api_key

        def generate_content(self, model, contents, config):
            calls.append(self._api_key)
            if self._api_key == "fake-key-1":
                raise RuntimeError("429 RESOURCE_EXHAUSTED for key fake-key-1")
            return _FakeResp(
                ai_assist.CopilotParamPatch(
                    move_budget=14,
                    blocked_aisles=[10],
                    reasoning="Failover key #2 succeeded.",
                )
            )

    class _FakeClient:
        def __init__(self, api_key: str, http_options=None):
            self.models = _FakeModels(api_key)

    import google.genai as genai_mod

    monkeypatch.setattr(genai_mod, "Client", _FakeClient)

    r1 = client.post(
        "/api/ai/parse-command",
        json={
            "command": "block aisle 10, cap at 14 moves",
            "current_params": {"move_budget": 25, "blocked_aisles": []},
        },
    )
    assert r1.status_code == 200
    b1 = r1.json()
    assert b1["engine"] == "gemini_api"
    assert b1["proposed_params"]["move_budget"] == 14
    assert b1["proposed_params"]["blocked_aisles"] == [10]
    assert calls == ["fake-key-1", "fake-key-2"]
    assert "fake-key-1" not in r1.text
    assert "fake-key-2" not in r1.text

    # Second call should skip cooled-down fake-key-1 and go straight to fake-key-2
    calls.clear()
    r2 = client.post(
        "/api/ai/parse-command",
        json={
            "command": "block aisle 10, cap at 14 moves",
            "current_params": {"move_budget": 25, "blocked_aisles": []},
        },
    )
    assert r2.status_code == 200
    assert r2.json()["engine"] == "gemini_api"
    assert calls == ["fake-key-2"]

