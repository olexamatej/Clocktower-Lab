import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from clocktower.api import create_app
from clocktower.archives import export_archive, import_archive
from clocktower.cli import load_pi_einfra
from clocktower.config import ModelConfig, demo_config
from clocktower.palermo import PalermoEngine
from clocktower.providers import HTTPProvider, ProviderError
from clocktower.runner import Runner
from clocktower.storage import Store, project_run


def palermo(n=5):
    config = demo_config(n)
    config.script = "mestecko_palermo"
    config.shuffle_roles = False
    config.conversations.rounds = 0
    return config


def test_private_investigation_simultaneous_ballot_and_town_win():
    engine = PalermoEngine(palermo())
    assert engine.advance().player == "p1"
    before = engine.visible_events()
    detective = engine.advance({"type": "attack", "target": "p5"})
    assert engine.visible_events() == before and detective.player == "p2"
    assert all(p["alive"] for p in engine.observation("p2")["players"])
    decision = engine.advance({"type": "investigate", "target": "p1"})
    assert not any(e["kind"] == "information" for e in engine.visible_events())
    assert any(
        e["kind"] == "information" and e["data"]["value"]["is_mafia"] for e in engine.visible_events("p2")
    )
    before = engine.visible_events()
    assert before[-2]["data"]["deaths"] == ["p5"]
    for i, target in enumerate(["p2", "p1", "p1", "p1"], 1):
        assert decision.player == f"p{i}" and decision.kind == "ballot"
        assert engine.visible_events() == before
        decision = engine.advance({"type": "vote", "target": target})
    assert engine.result["winner"] == "good"


def test_tie_then_mafia_parity():
    engine = PalermoEngine(palermo())
    engine.advance()
    engine.advance({"type": "attack", "target": "p2"})
    engine.advance({"type": "investigate", "target": "p1"})
    for target in ["p3", "p1", "p1", "p3"]:
        engine.advance({"type": "vote", "target": target})
    assert len(engine.living()) == 4 and engine.day == 2
    engine.advance({"type": "attack", "target": "p3"})
    for target in ["p4", "p5", "p4"]:
        engine.advance({"type": "vote", "target": target})
    assert engine.result["winner"] == "evil"


@pytest.mark.parametrize("count", [5, 8, 15])
async def test_palermo_archive(tmp_path, count):
    config = palermo(count)
    config.players[0].icon = "🦊"
    runner = Runner(config, Store(tmp_path))
    result = await runner.run()
    assert result["status"] == "completed"
    imported = import_archive(export_archive(result))
    assert project_run(imported, "public")["players"][0]["icon"] == "🦊"
    assert not any(e["kind"] == "action" for e in project_run(imported, "public")["events"])


async def test_step_gate(tmp_path):
    runner = Runner(palermo(), Store(tmp_path))
    runner.control("pause")
    task = asyncio.create_task(runner.run())
    await asyncio.sleep(0)
    assert runner.waiting and not runner.turns
    runner.control("step")
    with pytest.raises(ValueError):
        runner.control("step")
    async with asyncio.timeout(2):
        while not runner.turns or not runner.waiting:
            await asyncio.sleep(0)
    assert runner.turns == 1
    runner.control("stop")
    result = await asyncio.wait_for(task, 2)
    assert result["result"]["winner"] is None and result["turns"] == 1


def test_control_visibility(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        key = client.post("/api/runs?paused=true", json=palermo().model_dump()).json()["id"]
        url = "/api/runs/" + key
        for view in ["public", "p2"]:
            data = client.get(url, params={"view": view}).json()
            assert "turn" not in data and "usage" not in data
        assert client.get(url + "?view=omniscient").json()["turn"]["waiting"]
        assert client.post(url + "/resume", json={}).is_success


async def test_pi_credentials_and_thinking_limit(monkeypatch, tmp_path):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.delenv("E_INFRA_API_TOKEN", raising=False)
    path = tmp_path / ".pi/agent/models.json"
    path.parent.mkdir(parents=True)
    path.write_text(
        json.dumps(
            {"providers": {"einfra": {"apiKey": "test-token", "baseUrl": "https://llm.ai.e-infra.cz/v1"}}}
        )
    )
    monkeypatch.setenv("E_INFRA_API_TOKEN", "")
    load_pi_einfra()

    def handler(request):
        data = json.loads(request.content)
        assert request.headers["authorization"] == "Bearer test-token"
        assert data["max_tokens"] == 256 and data["thinking_token_budget"] == 100
        assert "test-token" not in request.content.decode()
        return httpx.Response(200, json={"choices": [{"message": {"content": "{}"}}]})

    model = ModelConfig(
        provider="einfra", model="kimi-k3", max_output_tokens=256, generation={"thinking_token_budget": 100}
    )
    await HTTPProvider(httpx.MockTransport(handler)).complete(model, "system", {})
    with pytest.raises(ProviderError):
        HTTPProvider().credentials(ModelConfig(provider="einfra", base_url="https://example.org"))
    for value in [-1, 256, 1.5]:
        with pytest.raises(ValueError):
            ModelConfig(provider="einfra", max_output_tokens=256, generation={"thinking_token_budget": value})


async def test_wall_clock_budget_includes_retries(tmp_path):
    class Slow:
        async def complete(self, *args):
            await asyncio.sleep(10)

    config = palermo()
    config.defaults.timeout_seconds = 1
    runner = Runner(config, Store(tmp_path), {"mock": Slow()})
    result = await asyncio.wait_for(runner.run(), 3)
    assert result["result"]["reason"] == "Decision timeout reached"
    assert result["result"]["winner"] is None
