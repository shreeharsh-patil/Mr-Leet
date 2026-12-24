"""Unit tests for the Cerebras Inference adapter and provider selection."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import httpx2
import openai
import pytest
from livekit.agents import APITimeoutError, llm

from agent import build_mentor_llm
from cerebras_llm import (
    CEREBRAS_BASE_URL,
    DEFAULT_CEREBRAS_MODEL,
    CerebrasAuthError,
    CerebrasLLM,
    CerebrasRateLimitError,
    extract_cerebras_response,
    resolve_cerebras_api_key,
    resolve_cerebras_model,
)


class _AsyncChunkStream:
    def __init__(self, chunks: list[Any]) -> None:
        self._chunks = chunks
        self._index = 0

    async def __aenter__(self) -> _AsyncChunkStream:
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:
        return None

    def __aiter__(self) -> _AsyncChunkStream:
        return self

    async def __anext__(self) -> Any:
        if self._index >= len(self._chunks):
            raise StopAsyncIteration
        chunk = self._chunks[self._index]
        self._index += 1
        return chunk


class _FakeCompletions:
    def __init__(self, result: Any = None, exc: BaseException | None = None) -> None:
        self.calls: list[dict[str, Any]] = []
        self._result = result
        self._exc = exc

    async def create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        if self._exc is not None:
            raise self._exc
        return self._result


class _FakeOpenAIClient:
    def __init__(self, result: Any = None, exc: BaseException | None = None) -> None:
        self.chat = SimpleNamespace(completions=_FakeCompletions(result, exc))
        self.closed = False

    async def close(self) -> None:
        self.closed = True


def _make_status_error(
    status_code: int,
    message: str,
    headers: dict[str, str] | None = None,
) -> openai.APIStatusError:
    request = httpx2.Request("POST", f"{CEREBRAS_BASE_URL}/chat/completions")
    response = httpx2.Response(
        status_code,
        headers=headers or {},
        json={"error": {"message": message}},
        request=request,
    )
    return openai.APIStatusError(
        message,
        response=response,
        body={"error": {"message": message}},
    )


def test_missing_api_key_raises_clear_401(monkeypatch) -> None:
    monkeypatch.delenv("CEREBRAS_API_KEY", raising=False)
    with pytest.raises(CerebrasAuthError) as exc_info:
        resolve_cerebras_api_key()
    assert exc_info.value.status_code == 401
    assert exc_info.value.retryable is False
    assert "CEREBRAS_API_KEY" in exc_info.value.message


def test_resolve_model_defaults_and_strips_prefix(monkeypatch) -> None:
    monkeypatch.delenv("CEREBRAS_MODEL", raising=False)
    assert resolve_cerebras_model() == DEFAULT_CEREBRAS_MODEL
    assert DEFAULT_CEREBRAS_MODEL == "qwen-3.8-27b"
    monkeypatch.setenv("CEREBRAS_MODEL", "gpt-oss-120b")
    assert resolve_cerebras_model() == "gpt-oss-120b"
    assert resolve_cerebras_model("cerebras/kimi-k2.7-code") == "kimi-k2.7-code"


def test_extract_cerebras_response_reads_api_v2_reasoning_without_tag_parsing() -> None:
    response = SimpleNamespace(
        id="chatcmpl-1",
        model="qwen-3.8-27b",
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(
                    content="<think>literal user text</think>Final answer.",
                    reasoning="Internal reasoning step.",
                    tool_calls=None,
                ),
            )
        ],
        usage=SimpleNamespace(
            prompt_tokens=10,
            completion_tokens=20,
            total_tokens=30,
            prompt_tokens_details=SimpleNamespace(
                cached_tokens=4, cache_write_tokens=0
            ),
            completion_tokens_details=SimpleNamespace(reasoning_tokens=12),
            service_tier=None,
        ),
    )
    parsed = extract_cerebras_response(response)
    assert parsed.reasoning == "Internal reasoning step."
    assert parsed.content == "<think>literal user text</think>Final answer."
    assert parsed.usage is not None
    assert parsed.usage.reasoning_tokens == 12
    assert parsed.usage.prompt_cached_tokens == 4


def test_rejects_invalid_n_and_tools_with_response_format() -> None:
    fake_client = _FakeOpenAIClient()
    model = CerebrasLLM(client=fake_client)  # type: ignore[arg-type]
    chat_ctx = llm.ChatContext()
    chat_ctx.add_message(role="user", content="Hi")

    with pytest.raises(ValueError, match="n=1"):
        model.chat(chat_ctx=chat_ctx, extra_kwargs={"n": 2})

    @llm.function_tool
    async def ping() -> str:
        """Ping tool."""
        return "pong"

    with pytest.raises(ValueError, match="response_format"):
        model.chat(
            chat_ctx=chat_ctx,
            tools=[ping],
            response_format={"type": "json_object"},
        )


@pytest.mark.asyncio
async def test_stream_reads_delta_reasoning_and_omits_tool_stream() -> None:
    chunks = [
        SimpleNamespace(
            id="chatcmpl-stream-1",
            choices=[
                SimpleNamespace(
                    delta=SimpleNamespace(
                        content=None,
                        reasoning="Thinking...",
                        tool_calls=None,
                    ),
                    finish_reason=None,
                )
            ],
            usage=None,
        ),
        SimpleNamespace(
            id="chatcmpl-stream-1",
            choices=[
                SimpleNamespace(
                    delta=SimpleNamespace(
                        content="Hello student!",
                        model_extra={},
                        tool_calls=None,
                    ),
                    finish_reason="stop",
                )
            ],
            usage=None,
        ),
        SimpleNamespace(
            id="chatcmpl-stream-1",
            choices=[],
            usage=SimpleNamespace(
                prompt_tokens=5,
                completion_tokens=7,
                total_tokens=12,
                prompt_tokens_details=None,
                completion_tokens_details=SimpleNamespace(reasoning_tokens=3),
                service_tier=None,
            ),
        ),
    ]
    fake_client = _FakeOpenAIClient(result=_AsyncChunkStream(chunks))
    model = CerebrasLLM(
        model="kimi-k2.7-code",
        client=fake_client,  # type: ignore[arg-type]
    )
    chat_ctx = llm.ChatContext()
    chat_ctx.add_message(role="user", content="Help me with Two Sum.")

    received: list[llm.ChatChunk] = []
    async with model.chat(
        chat_ctx=chat_ctx,
        extra_kwargs={"tool_stream": True, "extra_body": {"tool_stream": True}},
    ) as stream:
        async for chunk in stream:
            received.append(chunk)

    call = fake_client.chat.completions.calls[0]
    assert call["model"] == "kimi-k2.7-code"
    assert call["n"] == 1
    assert call["stream"] is True
    assert call["stream_options"] == {"include_usage": True}
    assert "tool_stream" not in call
    assert "tool_stream" not in call.get("extra_body", {})
    assert call["extra_body"]["reasoning_format"] == "parsed"

    # First chunk carries reasoning only in extra, not content (so TTS won't speak it).
    assert received[0].delta is not None
    assert received[0].delta.content is None
    assert received[0].delta.extra == {"reasoning": "Thinking..."}
    assert received[0].has_response() is False

    # Second chunk carries spoken answer verbatim.
    assert received[1].delta is not None
    assert received[1].delta.content == "Hello student!"
    assert received[1].has_response() is True

    # Usage chunk includes reasoning tokens.
    assert received[2].usage is not None
    assert received[2].usage.reasoning_tokens == 3


@pytest.mark.asyncio
async def test_stream_handles_tool_calls_and_errors() -> None:
    tool_chunks = [
        SimpleNamespace(
            id="chatcmpl-tc-1",
            choices=[
                SimpleNamespace(
                    delta=SimpleNamespace(
                        content=None,
                        reasoning=None,
                        tool_calls=[
                            SimpleNamespace(
                                index=0,
                                id="call_1",
                                function=SimpleNamespace(
                                    name="highlight_line",
                                    arguments='{"line_number": 3,',
                                ),
                            )
                        ],
                    ),
                    finish_reason=None,
                )
            ],
            usage=None,
        ),
        SimpleNamespace(
            id="chatcmpl-tc-1",
            choices=[
                SimpleNamespace(
                    delta=SimpleNamespace(
                        content=None,
                        reasoning=None,
                        tool_calls=[
                            SimpleNamespace(
                                index=0,
                                id=None,
                                function=SimpleNamespace(
                                    name=None,
                                    arguments=' "note": "Check return"}',
                                ),
                            )
                        ],
                    ),
                    finish_reason="tool_calls",
                )
            ],
            usage=None,
        ),
    ]
    fake_client = _FakeOpenAIClient(result=_AsyncChunkStream(tool_chunks))
    model = CerebrasLLM(client=fake_client)  # type: ignore[arg-type]
    chat_ctx = llm.ChatContext()
    chat_ctx.add_message(role="user", content="Look at line 3.")

    @llm.function_tool
    async def highlight_line(line_number: int, note: str) -> str:
        """Highlight a line."""
        return f"{line_number}:{note}"

    async with model.chat(chat_ctx=chat_ctx, tools=[highlight_line]) as stream:
        collected = await stream.collect()

    assert len(collected.tool_calls) == 1
    assert collected.tool_calls[0].name == "highlight_line"
    assert collected.tool_calls[0].call_id == "call_1"
    assert (
        collected.tool_calls[0].arguments
        == '{"line_number": 3, "note": "Check return"}'
    )


def test_extract_cerebras_response_reads_model_extra_reasoning() -> None:
    response = SimpleNamespace(
        id="chatcmpl-2",
        model="gpt-oss-120b",
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(
                    content="Done.",
                    model_extra={"reasoning": "Checked via model_extra."},
                    tool_calls=None,
                ),
            )
        ],
        usage=None,
    )
    parsed = extract_cerebras_response(response)
    assert parsed.reasoning == "Checked via model_extra."
    assert parsed.content == "Done."


@pytest.mark.asyncio
async def test_complete_sends_stream_false_n_1_and_reads_reasoning() -> None:
    response = SimpleNamespace(
        id="chatcmpl-complete-1",
        model="qwen-3.8-27b",
        choices=[
            SimpleNamespace(
                finish_reason="stop",
                message=SimpleNamespace(
                    content="Consider a hash map.",
                    reasoning="Student used O(n^2) nested loops.",
                    tool_calls=None,
                ),
            )
        ],
        usage=None,
    )
    fake_client = _FakeOpenAIClient(result=response)
    model = CerebrasLLM(client=fake_client)  # type: ignore[arg-type]
    res = await model.complete(
        messages=[{"role": "user", "content": "Hint please"}],
        extra_kwargs={"tool_stream": True},
    )
    call = fake_client.chat.completions.calls[0]
    assert call["n"] == 1
    assert call["stream"] is False
    assert "tool_stream" not in call
    assert call["extra_body"]["reasoning_format"] == "parsed"
    assert res.reasoning == "Student used O(n^2) nested loops."
    assert res.content == "Consider a hash map."


@pytest.mark.asyncio
async def test_complete_maps_401_429_and_timeout_errors() -> None:
    err_401 = _make_status_error(401, "Invalid API key")
    model_401 = CerebrasLLM(client=_FakeOpenAIClient(exc=err_401))  # type: ignore[arg-type]
    with pytest.raises(CerebrasAuthError) as auth_exc:
        await model_401.complete(messages=[{"role": "user", "content": "Hi"}])
    assert auth_exc.value.status_code == 401
    assert auth_exc.value.retryable is False
    assert "CEREBRAS_API_KEY" in auth_exc.value.message

    err_429 = _make_status_error(
        429,
        "Too many requests",
        headers={
            "retry-after": "12",
            "x-ratelimit-remaining-requests-minute": "0",
        },
    )
    model_429 = CerebrasLLM(client=_FakeOpenAIClient(exc=err_429))  # type: ignore[arg-type]
    with pytest.raises(CerebrasRateLimitError) as rl_exc:
        await model_429.complete(messages=[{"role": "user", "content": "Hi"}])
    assert rl_exc.value.status_code == 429
    assert rl_exc.value.retryable is True
    assert rl_exc.value.retry_after == 12.0
    assert (
        rl_exc.value.rate_limit_headers["x-ratelimit-remaining-requests-minute"] == "0"
    )
    assert "12s" in rl_exc.value.message

    model_timeout = CerebrasLLM(
        client=_FakeOpenAIClient(exc=httpx2.ReadTimeout("timed out"))  # type: ignore[arg-type]
    )
    with pytest.raises(APITimeoutError):
        await model_timeout.complete(messages=[{"role": "user", "content": "Hi"}])


def test_build_mentor_llm_provider_selection(monkeypatch) -> None:
    monkeypatch.setenv("LIVEKIT_API_KEY", "test-key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "test-secret-with-at-least-32-bytes!!")
    monkeypatch.delenv("CEREBRAS_API_KEY", raising=False)
    monkeypatch.delenv("CEREBRAS_MODEL", raising=False)
    monkeypatch.delenv("LLM_PROVIDER", raising=False)
    monkeypatch.delenv("MENTOR_LLM", raising=False)

    # Default stays LiveKit Inference when CEREBRAS_API_KEY is unset.
    default_llm = build_mentor_llm()
    assert default_llm.provider == "livekit"

    # Setting CEREBRAS_API_KEY automatically routes to Cerebras (default qwen-3.8-27b).
    monkeypatch.setenv("CEREBRAS_API_KEY", "test-cerebras-key")
    auto_cerebras = build_mentor_llm()
    assert isinstance(auto_cerebras, CerebrasLLM)
    assert auto_cerebras.provider == "cerebras"
    assert auto_cerebras.base_url == CEREBRAS_BASE_URL
    assert auto_cerebras.model == "qwen-3.8-27b"

    # Explicit LLM_PROVIDER=livekit overrides CEREBRAS_API_KEY.
    monkeypatch.setenv("LLM_PROVIDER", "livekit")
    forced_lk = build_mentor_llm()
    assert forced_lk.provider == "livekit"

    # Explicit LLM_PROVIDER=cerebras with missing key fails clearly with 401.
    monkeypatch.setenv("LLM_PROVIDER", "cerebras")
    monkeypatch.delenv("CEREBRAS_API_KEY", raising=False)
    with pytest.raises(CerebrasAuthError) as exc_info:
        build_mentor_llm()
    assert exc_info.value.status_code == 401
