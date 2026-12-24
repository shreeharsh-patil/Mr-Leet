"""Chrome/Edge Native Messaging host that auto-starts the Mr Leet LiveKit agent.

Receives LiveKit credentials directly from the Chrome extension settings and ensures
`src/agent.py start` is running in the background with those credentials.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import struct
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

if sys.platform == "win32":
    import ctypes
    import msvcrt
else:
    import fcntl

AGENT_DIR = Path(__file__).resolve().parent.parent
STATE_FILE = AGENT_DIR / ".ducky-agent-state.json"
LOG_FILE = AGENT_DIR / ".ducky-agent.log"
LOCK_FILE = AGENT_DIR / ".ducky-agent.lock"
AGENT_SCRIPT = AGENT_DIR / "src" / "agent.py"


def _configure_windows_binary_stdio() -> None:
    if sys.platform == "win32":
        for stream in (sys.stdin, sys.stdout):
            with contextlib.suppress(Exception):
                msvcrt.setmode(stream.fileno(), os.O_BINARY)


@contextlib.contextmanager
def _host_lock(timeout_seconds: float = 25.0) -> Iterator[None]:
    LOCK_FILE.parent.mkdir(parents=True, exist_ok=True)
    fh = LOCK_FILE.open("a+b")
    locked = False
    deadline = time.monotonic() + timeout_seconds
    try:
        while True:
            try:
                if sys.platform == "win32":
                    fh.seek(0)
                    if fh.tell() == 0 and LOCK_FILE.stat().st_size == 0:
                        fh.write(b"\0")
                        fh.flush()
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                locked = True
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError(
                        "Timed out waiting for native host lock."
                    ) from None
                time.sleep(0.05)
        yield
    finally:
        if locked:
            with contextlib.suppress(OSError):
                if sys.platform == "win32":
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
        fh.close()


def read_native_message(stream: Any = None) -> dict[str, Any] | None:
    buf = stream or sys.stdin.buffer
    raw_len = buf.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    if msg_len <= 0 or msg_len > 1_048_576:
        return None
    payload = buf.read(msg_len)
    if len(payload) < msg_len:
        return None
    return json.loads(payload.decode("utf-8"))


def write_native_message(data: dict[str, Any], stream: Any = None) -> None:
    buf = stream or sys.stdout.buffer
    encoded = json.dumps(data).encode("utf-8")
    buf.write(struct.pack("<I", len(encoded)))
    buf.write(encoded)
    buf.flush()


def compute_config_hash(
    url: str,
    api_key: str,
    api_secret: str,
    agent_name: str,
    assistant_name: str = "Mr Leet",
) -> str:
    payload = json.dumps(
        {
            "schema": 2,
            "url": url.strip(),
            "key": api_key.strip(),
            "secretHash": hashlib.sha256(
                api_secret.strip().encode("utf-8")
            ).hexdigest(),
            "agentName": agent_name.strip() or "ducky",
            "assistantName": assistant_name.strip() or "Mr Leet",
        },
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def is_process_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return False
    if sys.platform == "win32":
        process_query_limited_information = 0x1000
        still_active = 259
        handle = ctypes.windll.kernel32.OpenProcess(
            process_query_limited_information, False, int(pid)
        )
        if not handle:
            return False
        try:
            exit_code = ctypes.c_ulong()
            if not ctypes.windll.kernel32.GetExitCodeProcess(
                handle, ctypes.byref(exit_code)
            ):
                return False
            return exit_code.value == still_active
        finally:
            ctypes.windll.kernel32.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def process_start_token(pid: int | None) -> str | None:
    """Identify a process by its start time, so a reused PID isn't mistaken for it."""
    if not pid or pid <= 0:
        return None
    if sys.platform == "win32":
        process_query_limited_information = 0x1000
        kernel32 = ctypes.windll.kernel32
        kernel32.OpenProcess.restype = ctypes.c_void_p
        handle = kernel32.OpenProcess(
            process_query_limited_information, False, int(pid)
        )
        if not handle:
            return None
        handle = ctypes.c_void_p(handle)
        try:
            created, exited, kernel, user = (ctypes.c_ulonglong() for _ in range(4))
            if not kernel32.GetProcessTimes(
                handle,
                ctypes.byref(created),
                ctypes.byref(exited),
                ctypes.byref(kernel),
                ctypes.byref(user),
            ):
                return None
            return str(created.value)
        finally:
            kernel32.CloseHandle(handle)
    try:
        result = subprocess.run(
            ["ps", "-o", "lstart=", "-p", str(pid)],
            capture_output=True,
            text=True,
            check=False,
            env={**os.environ, "LC_ALL": "C"},
        )
    except OSError:
        return None
    return result.stdout.strip() or None


def is_our_agent(state: dict[str, Any]) -> bool:
    """True if the saved PID is alive and still the agent process we launched.

    The state file outlives reboots, after which the PID can belong to any other
    program: trusting it would report a dead agent as running, or kill a stranger.
    """
    pid = state.get("pid")
    if not isinstance(pid, int) or not is_process_alive(pid):
        return False
    saved = state.get("startToken")
    # State written before start tokens existed has nothing to compare against.
    return saved is None or saved == process_start_token(pid)


def terminate_process(pid: int | None) -> None:
    if not pid or pid <= 0:
        return
    if sys.platform == "win32":
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
    else:
        with contextlib.suppress(OSError):
            os.kill(pid, 15)


def wait_for_exit(pid: int | None, timeout_seconds: float = 2.0) -> None:
    deadline = time.monotonic() + timeout_seconds
    while is_process_alive(pid) and time.monotonic() < deadline:
        time.sleep(0.1)


def read_state() -> dict[str, Any]:
    if not STATE_FILE.exists():
        return {}
    try:
        return json.loads(STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def write_state(state: dict[str, Any]) -> None:
    STATE_FILE.write_text(json.dumps(state), encoding="utf-8")


def clear_state() -> None:
    if STATE_FILE.exists():
        STATE_FILE.unlink(missing_ok=True)


def tail_log(max_chars: int = 800) -> str:
    if not LOG_FILE.exists():
        return ""
    try:
        size = LOG_FILE.stat().st_size
        # Read only enough trailing bytes for max_chars (up to 4 bytes/char UTF-8)
        read_bytes = max(max_chars * 4, 4096)
        with LOG_FILE.open("rb") as fh:
            if size > read_bytes:
                fh.seek(size - read_bytes)
            raw = fh.read()
        text = raw.decode("utf-8", errors="replace").strip()
        return text[-max_chars:]
    except Exception:
        return ""


def read_health_log(max_bytes: int = 524_288) -> str:
    """Reads trailing log bytes sufficient to locate the latest worker registration."""
    if not LOG_FILE.exists():
        return ""
    try:
        size = LOG_FILE.stat().st_size
        with LOG_FILE.open("rb") as fh:
            if size <= max_bytes:
                return fh.read().decode("utf-8", errors="replace")
            # Scan backwards in chunks so long-lived sessions don't lose 'registered worker'.
            chunk_size = 131_072
            pos = size
            chunks: list[bytes] = []
            collected = 0
            while pos > 0 and collected < 4 * 1024 * 1024:
                start = max(0, pos - chunk_size)
                fh.seek(start)
                chunk = fh.read(pos - start)
                chunks.append(chunk)
                collected += len(chunk)
                pos = start
                lowered = chunk.lower()
                if b"registered worker" in lowered or b"starting worker" in lowered:
                    break
            return b"".join(reversed(chunks)).decode("utf-8", errors="replace")
    except Exception:
        return ""


def summarize_log_error(log_text: str, max_chars: int = 240) -> str:
    lines = [ln.strip() for ln in log_text.splitlines() if ln.strip()]
    fallback_msg = ""
    for ln in reversed(lines):
        if ln.startswith("{"):
            try:
                rec = json.loads(ln)
            except Exception:
                continue
            err = rec.get("error") or rec.get("exc_info")
            msg = str(rec.get("message") or "").strip()
            level = str(rec.get("level") or "").upper()
            if err:
                detail = str(err).strip()
                combined = f"{msg}: {detail}" if msg and detail != msg else detail
                return combined[-max_chars:]
            if level in ("ERROR", "CRITICAL") and msg:
                return msg[-max_chars:]
            if not fallback_msg and msg:
                fallback_msg = msg
    if fallback_msg:
        return fallback_msg[-max_chars:]
    return log_text.strip()[-max_chars:]


def is_worker_healthy(log_text: str) -> bool:
    lowered = log_text.lower()
    last_reg = lowered.rfind("registered worker")
    if last_reg < 0:
        return False
    after_reg = lowered[last_reg:]
    fatal_markers = (
        "failed to connect to livekit",
        "exiting worker",
        "worker failed",
        "shutting down worker",
        "traceback (most recent call last)",
    )
    return not any(marker in after_reg for marker in fatal_markers)


def _open_log_for_write(retries: int = 10) -> Any:
    for attempt in range(retries):
        try:
            return LOG_FILE.open("wb")
        except PermissionError:
            if attempt == retries - 1:
                raise
            time.sleep(0.1)


def ensure_agent(msg: dict[str, Any]) -> dict[str, Any]:
    url = str(msg.get("livekitUrl") or "").strip()
    api_key = str(msg.get("livekitApiKey") or "").strip()
    api_secret = str(msg.get("livekitApiSecret") or "").strip()
    agent_name = str(msg.get("agentName") or "ducky").strip() or "ducky"
    assistant_name = str(msg.get("assistantName") or "Mr Leet").strip() or "Mr Leet"

    if not url or not api_key or not api_secret:
        return {
            "ok": False,
            "error": "LiveKit URL, API Key, and API Secret are required to launch the mentor agent.",
        }

    try:
        with _host_lock():
            cfg_hash = compute_config_hash(
                url, api_key, api_secret, agent_name, assistant_name
            )
            prev = read_state()
            prev_pid = prev.get("pid")
            prev_is_ours = is_our_agent(prev)
            if (
                prev_is_ours
                and prev.get("configHash") == cfg_hash
                and is_worker_healthy(read_health_log())
            ):
                return {"ok": True, "status": "already_running", "pid": prev_pid}

            if prev_is_ours:
                terminate_process(prev_pid)
                wait_for_exit(prev_pid, 2.0)

            env = os.environ.copy()
            env["LIVEKIT_URL"] = url
            env["LIVEKIT_API_KEY"] = api_key
            env["LIVEKIT_API_SECRET"] = api_secret
            env["DUCKY_AGENT_NAME"] = agent_name
            env["MENTOR_DISPLAY_NAME"] = assistant_name
            env["PYTHONUNBUFFERED"] = "1"
            env["AGENT_LOCAL_MODE"] = "1"
            env["AGENT_LOAD_THRESHOLD"] = "inf"
            env["AGENT_NUM_IDLE_PROCESSES"] = "1"
            env["AGENT_HTTP_PORT"] = "0"

            try:
                log_handle = _open_log_for_write()
            except Exception as exc:
                return {
                    "ok": False,
                    "error": f"Failed to open {assistant_name} agent log file: {exc}",
                }

            creation_flags = 0
            if sys.platform == "win32":
                creation_flags = (
                    subprocess.CREATE_NEW_PROCESS_GROUP
                    | subprocess.DETACHED_PROCESS
                    | subprocess.CREATE_NO_WINDOW
                )

            try:
                proc = subprocess.Popen(
                    [sys.executable, "-u", str(AGENT_SCRIPT), "start"],
                    cwd=str(AGENT_DIR),
                    env=env,
                    stdin=subprocess.DEVNULL,
                    stdout=log_handle,
                    stderr=subprocess.STDOUT,
                    close_fds=True,
                    creationflags=creation_flags,
                )
            except Exception as exc:
                log_handle.close()
                return {
                    "ok": False,
                    "error": f"Failed to launch {assistant_name} agent: {exc}",
                }
            finally:
                log_handle.close()

            deadline = time.monotonic() + 15.0
            registered = False
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    clear_state()
                    details = summarize_log_error(tail_log(4000))
                    return {
                        "ok": False,
                        "error": f"{assistant_name} agent exited early (code {proc.returncode}). {details}".strip(),
                    }
                if "registered worker" in read_health_log().lower():
                    if proc.poll() is not None:
                        clear_state()
                        details = summarize_log_error(tail_log(4000))
                        return {
                            "ok": False,
                            "error": f"{assistant_name} agent exited early (code {proc.returncode}). {details}".strip(),
                        }
                    registered = True
                    break
                time.sleep(0.25)

            if not registered:
                details = summarize_log_error(tail_log(4000))
                terminate_process(proc.pid)
                wait_for_exit(proc.pid, 2.0)
                clear_state()
                return {
                    "ok": False,
                    "error": f"{assistant_name} agent failed to register with LiveKit within 15s. {details}".strip(),
                }

            write_state(
                {
                    "pid": proc.pid,
                    "startToken": process_start_token(proc.pid),
                    "configHash": cfg_hash,
                }
            )
            return {
                "ok": True,
                "status": "registered",
                "pid": proc.pid,
            }
    except TimeoutError as exc:
        return {"ok": False, "error": str(exc)}


def stop_agent() -> dict[str, Any]:
    try:
        with _host_lock():
            prev = read_state()
            prev_pid = prev.get("pid")
            if is_our_agent(prev):
                terminate_process(prev_pid)
                wait_for_exit(prev_pid, 2.0)
            clear_state()
            return {"ok": True, "status": "stopped"}
    except TimeoutError as exc:
        return {"ok": False, "error": str(exc)}


def main() -> None:
    _configure_windows_binary_stdio()
    msg = read_native_message()
    if msg is None:
        return
    action = msg.get("action")
    if action == "ensure_agent":
        resp = ensure_agent(msg)
    elif action == "stop_agent":
        resp = stop_agent()
    elif action == "status":
        prev = read_state()
        pid = prev.get("pid")
        resp = {
            "ok": True,
            "running": is_our_agent(prev) and is_worker_healthy(read_health_log()),
            "pid": pid,
        }
    else:
        resp = {"ok": False, "error": f"Unknown action: {action}"}
    write_native_message(resp)


if __name__ == "__main__":
    main()
