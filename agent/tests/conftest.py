import pytest


@pytest.fixture(autouse=True)
def _offline_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    """Building a Mentor needs LiveKit credentials, but these tests never connect.

    Without this they only pass on machines that already have a .env.local.
    """
    monkeypatch.setenv("LIVEKIT_API_KEY", "test-key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "test-secret-with-at-least-32-bytes!!")
    for name in ("LLM_PROVIDER", "CEREBRAS_API_KEY", "CEREBRAS_MODEL", "MENTOR_LLM"):
        monkeypatch.delenv(name, raising=False)
