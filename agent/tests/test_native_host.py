import io
import os
import sys
import threading
from pathlib import Path

import pytest

NATIVE_HOST_DIR = Path(__file__).resolve().parent.parent / "native_host"
sys.path.insert(0, str(NATIVE_HOST_DIR))

import host  # noqa: E402
from host import (  # noqa: E402
    compute_config_hash,
    ensure_agent,
    is_process_alive,
    is_worker_healthy,
    read_health_log,
    read_native_message,
    summarize_log_error,
    write_native_message,
)


def test_native_message_roundtrip() -> None:
    buf = io.BytesIO()
    payload = {"action": "ensure_agent", "agentName": "ducky"}
    write_native_message(payload, buf)
    buf.seek(0)
    assert read_native_message(buf) == payload


def test_config_hash_is_stable_and_detects_changes() -> None:
    h1 = compute_config_hash("wss://a.livekit.cloud", "key1", "sec1", "ducky")
    h2 = compute_config_hash(" wss://a.livekit.cloud ", "key1", "sec1", "ducky")
    h3 = compute_config_hash("wss://a.livekit.cloud", "key1", "sec2", "ducky")
    assert h1 == h2
    assert h1 != h3


def test_current_pid_is_alive_and_invalid_pid_is_false() -> None:
    assert is_process_alive(os.getpid())
    assert not is_process_alive(0)
    assert not is_process_alive(-1)


def test_reused_pid_is_not_treated_as_our_agent() -> None:
    token = host.process_start_token(os.getpid())
    assert token
    assert host.is_our_agent({"pid": os.getpid(), "startToken": token})
    # Same live PID, different start time: another program after a reboot.
    assert not host.is_our_agent({"pid": os.getpid(), "startToken": "1"})
    assert not host.is_our_agent({})


def test_stop_agent_never_kills_a_reused_pid(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(host, "LOCK_FILE", tmp_path / "lock")
    monkeypatch.setattr(host, "STATE_FILE", tmp_path / "state.json")
    killed: list[int] = []
    monkeypatch.setattr(host, "terminate_process", killed.append)
    host.write_state({"pid": os.getpid(), "startToken": "1", "configHash": "x"})
    assert host.stop_agent()["ok"] is True
    assert killed == []


def test_worker_health_detection_handles_transient_retry_and_failures() -> None:
    assert not is_worker_healthy("")
    assert not is_worker_healthy('{"message": "starting worker"}')
    assert is_worker_healthy('{"message": "registered worker", "agent_name": "ducky"}')
    # Transient disconnect followed by fresh registration is healthy
    recovered = (
        '{"message": "registered worker"}\n'
        '{"message": "failed to connect to livekit, retrying in 0s"}\n'
        '{"message": "registered worker"}\n'
    )
    assert is_worker_healthy(recovered)
    # Unrecovered failure after last registration is unhealthy
    failed = (
        '{"message": "registered worker"}\n'
        '{"message": "failed to connect to livekit, retrying in 0s"}\n'
    )
    assert not is_worker_healthy(failed)
    assert not is_worker_healthy(
        '{"message": "registered worker"}\n{"message": "worker failed"}\n'
    )
    assert not is_worker_healthy(
        '{"message": "registered worker"}\n{"message": "shutting down worker"}\n'
    )


def test_read_health_log_finds_registration_beyond_16kb(tmp_path, monkeypatch) -> None:
    log_path = tmp_path / "agent.log"
    padding = ('{"message": "received job request", "room": "r"}\n') * 12000  # >600KB
    log_path.write_text(
        '{"message": "starting worker"}\n'
        '{"message": "registered worker", "agent_name": "ducky"}\n' + padding,
        encoding="utf-8",
    )
    monkeypatch.setattr(host, "LOG_FILE", log_path)
    health_text = read_health_log()
    assert is_worker_healthy(health_text)


def test_summarize_log_error_extracts_json_details() -> None:
    log_text = (
        '{"message": "starting worker"}\n'
        '{"message": "failed to connect to livekit, retrying in 2s", '
        '"error": "Cannot connect to host bad.livekit.cloud:443 [getaddrinfo failed]"}\n'
        '{"message": "worker failed", "level": "ERROR", "exc_info": "RuntimeError: failed to connect to livekit after 16 attempts"}\n'
        '{"message": "draining worker", "level": "INFO"}\n'
        '{"message": "shutting down worker", "level": "INFO"}\n'
    )
    summary = summarize_log_error(log_text)
    assert "failed to connect to livekit" in summary
    assert summary != "shutting down worker"
    assert "code.line.number" not in summary


def test_host_lock_times_out_when_held_by_another_handle(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(host, "LOCK_FILE", tmp_path / "ducky.lock")
    entered = threading.Event()
    release = threading.Event()

    def hold_lock() -> None:
        with host._host_lock(timeout_seconds=2.0):
            entered.set()
            release.wait(timeout=3.0)

    t = threading.Thread(target=hold_lock)
    t.start()
    assert entered.wait(timeout=2.0)
    try:
        with pytest.raises(TimeoutError), host._host_lock(timeout_seconds=0.15):
            pass
    finally:
        release.set()
        t.join(timeout=2.0)


def test_ensure_agent_rejects_missing_credentials() -> None:
    resp = ensure_agent(
        {"action": "ensure_agent", "livekitUrl": "", "livekitApiKey": ""}
    )
    assert resp["ok"] is False
    assert "required" in resp["error"].lower()
