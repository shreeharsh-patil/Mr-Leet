"""Cerebras Inference LLM adapter for LiveKit Agents (OpenAI-compatible API).

Uses the existing ``openai`` async client against ``https://api.cerebras.ai/v1``
with Cerebras API Version 2 semantics:
- ``n`` is always ``1``.
- ``tool_stream`` is never sent.
- ``tools`` and ``response_format`` are never combined in the same request.
- Reasoning output is read directly from ``message.reasoning`` (non-streaming)
  or ``delta.reasoning`` (streaming) rather than parsing tags from ``content``.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field
from typing import Any, cast

import openai
from livekit.agents import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    llm,
)
from livekit.agents.types import (
    DEFAULT_API_CONNECT_OPTIONS,
    NOT_GIVEN,
    APIConnectOptions,
    NotGivenOr,
)
from livekit.agents.utils import is_given
from openai.types.chat import (
    ChatCompletionMessageParam,
    ChatCompletionToolChoiceOptionParam,
    ChatCompletionToolParam,
)
from openai.types.chat.chat_completion_chunk import Choice
from openai.types.chat.completion_create_params import ResponseFormat

logger = logging.getLogger("ducky.cerebras")

CEREBRAS_BASE_URL = "https://api.cerebras.ai/v1"
DEFAULT_CEREBRAS_MODEL = "qwen-3.8-27b"
SUPPORTED_CEREBRAS_MODELS = (
    "qwen-3.8-27b",
    "gpt-oss-120b",
    "kimi-k2.7-code",
)
DEFAULT_REASONING_FORMAT = "parsed"

_TIMEOUT_ERROR_NAMES = frozenset(
    {
        "TimeoutException",
        "ReadTimeout",
        "WriteTimeout",
        "ConnectTimeout",
        "PoolTimeout",
    }
)


class CerebrasAuthError(APIStatusError):
    """Raised when ``CEREBRAS_API_KEY`` is missing or rejected (HTTP 401)."""

    def __init__(
        self,
        message: str,
        *,
        request_id: str | None = None,
        body: object | None = None,
    ) -> None:
        super().__init__(
            message,
            status_code=401,
            request_id=request_id,
            body=body,
            retryable=False,
        )


class CerebrasRateLimitError(APIStatusError):
    """Raised when Cerebras returns HTTP 429 Too Many Requests."""

    def __init__(
        self,
        message: str,
        *,
        request_id: str | None = None,
        body: object | None = None,
        retry_after: float | None = None,
        rate_limit_headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(
            message,
            status_code=429,
            request_id=request_id,
            body=body,
            retryable=True,
        )
        self.retry_after = retry_after
        self.rate_limit_headers = rate_limit_headers or {}


@dataclass
class CerebrasResponse:
    """Normalized non-streaming response from Cerebras API Version 2."""

    id: str
    model: str
    content: str | None = None
    reasoning: str | None = None
    tool_calls: list[llm.FunctionToolCall] = field(default_factory=list)
    usage: llm.CompletionUsage | None = None
    finish_reason: str | None = None


def resolve_cerebras_api_key(api_key: str | None = None) -> str:
    """Return a non-empty Cerebras API key or raise ``CerebrasAuthError`` (401)."""
    raw = api_key if api_key is not None else os.getenv("CEREBRAS_API_KEY", "")
    resolved = raw.strip()
    if not resolved:
        raise CerebrasAuthError(
            "Missing CEREBRAS_API_KEY (HTTP 401). Set CEREBRAS_API_KEY in "
            "agent/.env.local, agent/.env, or your environment to use Cerebras Inference."
        )
    return resolved


def resolve_cerebras_model(model: str | None = None) -> str:
    """Resolve the Cerebras model name, defaulting to ``qwen-3.8-27b``."""
    raw = model if model is not None else os.getenv("CEREBRAS_MODEL", "")
    resolved = raw.strip()
    if resolved.startswith("cerebras/"):
        resolved = resolved[len("cerebras/") :].strip()
    return resolved or DEFAULT_CEREBRAS_MODEL


def extract_reasoning_field(obj: Any) -> str | None:
    """Read API Version 2 ``reasoning`` directly from a message or delta object.

    Never parses inline tags out of ``content``.
    """
    if obj is None:
        return None
    reasoning = getattr(obj, "reasoning", None)
    if reasoning is None:
        model_extra = getattr(obj, "model_extra", None)
        if isinstance(model_extra, dict):
            reasoning = model_extra.get("reasoning")
    if isinstance(reasoning, str) and reasoning:
        return reasoning
    return None


def _to_completion_usage(usage: Any) -> llm.CompletionUsage:
    tokens_details = getattr(usage, "prompt_tokens_details", None)
    cached_tokens = getattr(tokens_details, "cached_tokens", 0) if tokens_details else 0
    cache_creation_tokens = (
        getattr(tokens_details, "cache_write_tokens", 0) if tokens_details else 0
    )
    completion_details = getattr(usage, "completion_tokens_details", None)
    reasoning_tokens = (
        getattr(completion_details, "reasoning_tokens", 0) if completion_details else 0
    )
    return llm.CompletionUsage(
        completion_tokens=getattr(usage, "completion_tokens", 0) or 0,
        prompt_tokens=getattr(usage, "prompt_tokens", 0) or 0,
        prompt_cached_tokens=cached_tokens or 0,
        cache_creation_tokens=cache_creation_tokens or 0,
        reasoning_tokens=reasoning_tokens or 0,
        total_tokens=getattr(usage, "total_tokens", 0) or 0,
        service_tier=getattr(usage, "service_tier", None),
    )


def extract_cerebras_response(response: Any) -> CerebrasResponse:
    """Extract content and API Version 2 ``message.reasoning`` from a completion."""
    choices = getattr(response, "choices", None) or []
    choice = choices[0] if choices else None
    message = getattr(choice, "message", None) if choice is not None else None

    tool_calls: list[llm.FunctionToolCall] = []
    for tc in getattr(message, "tool_calls", None) or []:
        fn = getattr(tc, "function", None)
        if fn is None or not getattr(fn, "name", None):
            continue
        tool_calls.append(
            llm.FunctionToolCall(
                arguments=getattr(fn, "arguments", "") or "",
                name=fn.name,
                call_id=getattr(tc, "id", "") or "",
            )
        )

    usage_raw = getattr(response, "usage", None)
    return CerebrasResponse(
        id=getattr(response, "id", "") or "",
        model=getattr(response, "model", "") or "",
        content=getattr(message, "content", None) if message is not None else None,
        reasoning=extract_reasoning_field(message),
        tool_calls=tool_calls,
        usage=_to_completion_usage(usage_raw) if usage_raw is not None else None,
        finish_reason=(
            getattr(choice, "finish_reason", None) if choice is not None else None
        ),
    )


def _extract_rate_limit_info(headers: Any) -> tuple[float | None, dict[str, str]]:
    if not headers:
        return None, {}
    rl_headers: dict[str, str] = {}
    retry_after: float | None = None
    try:
        items = headers.items()
    except Exception:
        return None, {}
    for key, value in items:
        lower = str(key).lower()
        val_str = str(value)
        if lower == "retry-after":
            try:
                retry_after = float(val_str)
            except ValueError:
                retry_after = None
            rl_headers[lower] = val_str
        elif lower.startswith("x-ratelimit-"):
            rl_headers[lower] = val_str
    return retry_after, rl_headers


def _to_livekit_status_error(
    exc: openai.APIStatusError, *, model: str, retryable: bool
) -> APIStatusError:
    status_code = getattr(exc, "status_code", -1)
    request_id = getattr(exc, "request_id", None)
    body = getattr(exc, "body", None)
    detail = str(getattr(exc, "message", "") or "").strip()

    if status_code == 401:
        message = (
            f"Cerebras authentication failed (HTTP 401) for model '{model}': "
            "verify that CEREBRAS_API_KEY is valid and active."
        )
        if detail:
            message = f"{message} Detail: {detail}"
        logger.error(
            "Cerebras authentication failed",
            extra={"model": model, "request_id": request_id, "status_code": 401},
        )
        return CerebrasAuthError(message, request_id=request_id, body=body)

    if status_code == 429:
        response = getattr(exc, "response", None)
        headers = getattr(response, "headers", None)
        retry_after, rl_headers = _extract_rate_limit_info(headers)
        retry_hint = (
            f" Retry after {retry_after:g}s." if retry_after is not None else ""
        )
        message = (
            f"Cerebras rate limit exceeded (HTTP 429) for model '{model}'.{retry_hint}"
        )
        if detail:
            message = f"{message} Detail: {detail}"
        logger.warning(
            "Cerebras request rate limited",
            extra={
                "model": model,
                "request_id": request_id,
                "status_code": 429,
                "retry_after": retry_after,
                "rate_limit": rl_headers,
            },
        )
        return CerebrasRateLimitError(
            message,
            request_id=request_id,
            body=body,
            retry_after=retry_after,
            rate_limit_headers=rl_headers,
        )

    return APIStatusError(
        detail or f"Cerebras API error (HTTP {status_code})",
        status_code=status_code,
        request_id=request_id,
        body=body,
        retryable=retryable,
    )


def _is_timeout_error(exc: BaseException) -> bool:
    return isinstance(exc, TimeoutError) or type(exc).__name__ in _TIMEOUT_ERROR_NAMES


def _normalize_tool_choice(
    tool_choice: Any,
) -> ChatCompletionToolChoiceOptionParam | None:
    if isinstance(tool_choice, dict) and "function" in tool_choice:
        return {
            "type": "function",
            "function": {"name": tool_choice["function"]["name"]},
        }
    if tool_choice in ("auto", "required", "none"):
        return cast(ChatCompletionToolChoiceOptionParam, tool_choice)
    return None


def _prepare_request_kwargs(
    *,
    tool_schemas: list[ChatCompletionToolParam],
    response_format: NotGivenOr[ResponseFormat | type[llm.utils.ResponseFormatT]],
    parallel_tool_calls: NotGivenOr[bool],
    tool_choice: NotGivenOr[llm.ToolChoice],
    base_extra_kwargs: dict[str, Any],
    call_extra_kwargs: NotGivenOr[dict[str, Any]],
    reasoning_format: str | None,
) -> dict[str, Any]:
    extra: dict[str, Any] = dict(base_extra_kwargs)
    if is_given(call_extra_kwargs):
        extra.update(call_extra_kwargs)

    # Enforce n=1 for Cerebras compatibility.
    if "n" in extra and extra["n"] not in (None, 1):
        raise ValueError(f"Cerebras Inference requires n=1 (got n={extra['n']!r}).")
    extra["n"] = 1

    # Never send tool_stream to Cerebras.
    if "tool_stream" in extra:
        logger.warning("Ignoring unsupported 'tool_stream' parameter for Cerebras.")
        extra.pop("tool_stream", None)

    raw_extra_body = extra.get("extra_body")
    extra_body: dict[str, Any] = (
        dict(raw_extra_body) if isinstance(raw_extra_body, dict) else {}
    )
    if "tool_stream" in extra_body:
        logger.warning("Ignoring unsupported 'tool_stream' in extra_body for Cerebras.")
        extra_body.pop("tool_stream", None)

    if reasoning_format is not None:
        extra_body.setdefault("reasoning_format", reasoning_format)
    if extra_body:
        extra["extra_body"] = extra_body
    else:
        extra.pop("extra_body", None)

    # Resolve response_format and enforce mutual exclusion with tools.
    if is_given(response_format):
        extra["response_format"] = llm.utils.to_openai_response_format(response_format)
    has_response_format = extra.get("response_format") is not None
    if tool_schemas and has_response_format:
        raise ValueError(
            "Cerebras Inference does not support combining 'tools' and "
            "'response_format' in the same request."
        )

    if not tool_schemas:
        extra.pop("tool_choice", None)
        extra.pop("parallel_tool_calls", None)
    else:
        if is_given(parallel_tool_calls):
            extra["parallel_tool_calls"] = parallel_tool_calls
        if is_given(tool_choice):
            normalized_tc = _normalize_tool_choice(tool_choice)
            if normalized_tc is not None:
                extra["tool_choice"] = normalized_tc
        elif "tool_choice" in extra:
            normalized_tc = _normalize_tool_choice(extra["tool_choice"])
            if normalized_tc is not None:
                extra["tool_choice"] = normalized_tc

    return extra


class CerebrasLLM(llm.LLM):
    """LiveKit Agents LLM provider backed by Cerebras Inference."""

    def __init__(
        self,
        *,
        model: str | None = None,
        api_key: str | None = None,
        base_url: str = CEREBRAS_BASE_URL,
        extra_kwargs: dict[str, Any] | None = None,
        reasoning_format: str | None = DEFAULT_REASONING_FORMAT,
        strict_tool_schema: bool = True,
        client: openai.AsyncOpenAI | None = None,
    ) -> None:
        super().__init__()
        self._model = resolve_cerebras_model(model)
        self._base_url = base_url.rstrip("/")
        self._extra_kwargs = dict(extra_kwargs or {})
        self._reasoning_format = reasoning_format
        self._strict_tool_schema = strict_tool_schema

        if client is not None:
            self._client = client
        else:
            resolved_key = resolve_cerebras_api_key(api_key)
            self._client = openai.AsyncOpenAI(
                api_key=resolved_key,
                base_url=self._base_url,
                max_retries=0,
            )

    @property
    def model(self) -> str:
        return self._model

    @property
    def provider(self) -> str:
        return "cerebras"

    @property
    def base_url(self) -> str:
        return self._base_url

    async def _prewarm_impl(self) -> None:
        await self._client.models.list()

    async def aclose(self) -> None:
        await super().aclose()
        await self._client.close()

    def chat(
        self,
        *,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool] | None = None,
        conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
        parallel_tool_calls: NotGivenOr[bool] = NOT_GIVEN,
        tool_choice: NotGivenOr[llm.ToolChoice] = NOT_GIVEN,
        response_format: NotGivenOr[
            ResponseFormat | type[llm.utils.ResponseFormatT]
        ] = NOT_GIVEN,
        extra_kwargs: NotGivenOr[dict[str, Any]] = NOT_GIVEN,
    ) -> CerebrasLLMStream:
        tool_list = tools or []
        tool_schemas = cast(
            list[ChatCompletionToolParam],
            llm.ToolContext(tool_list).parse_function_tools(
                "openai", strict=self._strict_tool_schema
            ),
        )
        request_kwargs = _prepare_request_kwargs(
            tool_schemas=tool_schemas,
            response_format=response_format,
            parallel_tool_calls=parallel_tool_calls,
            tool_choice=tool_choice,
            base_extra_kwargs=self._extra_kwargs,
            call_extra_kwargs=extra_kwargs,
            reasoning_format=self._reasoning_format,
        )
        return CerebrasLLMStream(
            self,
            model=self._model,
            client=self._client,
            chat_ctx=chat_ctx,
            tools=tool_list,
            tool_schemas=tool_schemas,
            conn_options=conn_options,
            request_kwargs=request_kwargs,
        )

    async def complete(
        self,
        *,
        messages: list[ChatCompletionMessageParam],
        tools: list[ChatCompletionToolParam] | None = None,
        response_format: NotGivenOr[
            ResponseFormat | type[llm.utils.ResponseFormatT]
        ] = NOT_GIVEN,
        conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS,
        extra_kwargs: NotGivenOr[dict[str, Any]] = NOT_GIVEN,
    ) -> CerebrasResponse:
        """Issue a non-streaming completion and read API v2 ``message.reasoning``."""
        tool_schemas = list(tools or [])
        request_kwargs = _prepare_request_kwargs(
            tool_schemas=tool_schemas,
            response_format=response_format,
            parallel_tool_calls=NOT_GIVEN,
            tool_choice=NOT_GIVEN,
            base_extra_kwargs=self._extra_kwargs,
            call_extra_kwargs=extra_kwargs,
            reasoning_format=self._reasoning_format,
        )
        try:
            response = await self._client.chat.completions.create(
                messages=messages,
                tools=tool_schemas or openai.omit,
                model=self._model,
                stream=False,
                timeout=float(conn_options.timeout),
                **request_kwargs,
            )
        except openai.APITimeoutError:
            raise APITimeoutError(retryable=True) from None
        except openai.APIStatusError as exc:
            raise _to_livekit_status_error(
                exc, model=self._model, retryable=True
            ) from None
        except Exception as exc:
            if _is_timeout_error(exc):
                raise APITimeoutError(retryable=True) from exc
            raise APIConnectionError(retryable=True) from exc

        return extract_cerebras_response(response)


class CerebrasLLMStream(llm.LLMStream):
    """Streaming chat completion adapter reading API v2 ``delta.reasoning``."""

    def __init__(
        self,
        llm_v: CerebrasLLM,
        *,
        model: str,
        client: openai.AsyncOpenAI,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool],
        tool_schemas: list[ChatCompletionToolParam],
        conn_options: APIConnectOptions,
        request_kwargs: dict[str, Any],
    ) -> None:
        super().__init__(
            llm_v, chat_ctx=chat_ctx, tools=tools, conn_options=conn_options
        )
        self._model = model
        self._client = client
        self._tool_schemas = tool_schemas
        self._request_kwargs = request_kwargs

    async def _run(self) -> None:
        self._tool_call_id: str | None = None
        self._fnc_name: str | None = None
        self._fnc_raw_arguments: str | None = None
        self._tool_extra: dict[str, Any] | None = None
        self._tool_index: int | None = None
        last_chunk_id = ""
        retryable = True

        try:
            messages, _ = self._chat_ctx.to_provider_format(format="openai")
            stream = await self._client.chat.completions.create(
                messages=cast(list[ChatCompletionMessageParam], messages),
                tools=self._tool_schemas or openai.omit,
                model=self._model,
                stream=True,
                stream_options={"include_usage": True},
                timeout=float(self._conn_options.timeout),
                **self._request_kwargs,
            )

            async with stream:
                async for chunk in stream:
                    last_chunk_id = getattr(chunk, "id", "") or last_chunk_id
                    for choice in getattr(chunk, "choices", None) or []:
                        chat_chunk = self._parse_choice(last_chunk_id, choice)
                        if chat_chunk is not None:
                            if chat_chunk.has_response():
                                retryable = False
                            self._event_ch.send_nowait(chat_chunk)

                    usage = getattr(chunk, "usage", None)
                    if usage is not None:
                        self._event_ch.send_nowait(
                            llm.ChatChunk(
                                id=last_chunk_id,
                                usage=_to_completion_usage(usage),
                            )
                        )

            # Flush any buffered tool call if the stream ended without finish_reason.
            if self._tool_call_id and self._fnc_name:
                flushed = llm.ChatChunk(
                    id=last_chunk_id,
                    delta=llm.ChoiceDelta(
                        role="assistant",
                        tool_calls=[
                            llm.FunctionToolCall(
                                arguments=self._fnc_raw_arguments or "",
                                name=self._fnc_name,
                                call_id=self._tool_call_id,
                                extra=self._tool_extra,
                            )
                        ],
                    ),
                )
                retryable = False
                self._event_ch.send_nowait(flushed)
                self._tool_call_id = self._fnc_name = self._fnc_raw_arguments = None
                self._tool_extra = None

        except openai.APITimeoutError:
            raise APITimeoutError(retryable=retryable) from None
        except openai.APIStatusError as exc:
            raise _to_livekit_status_error(
                exc, model=self._model, retryable=retryable
            ) from None
        except Exception as exc:
            if _is_timeout_error(exc):
                raise APITimeoutError(retryable=retryable) from exc
            raise APIConnectionError(retryable=retryable) from exc

    def _parse_choice(self, chunk_id: str, choice: Choice) -> llm.ChatChunk | None:
        delta = getattr(choice, "delta", None)
        if delta is None:
            return None

        # API v2: read reasoning from delta.reasoning without parsing content tags.
        reasoning = extract_reasoning_field(delta)
        content = getattr(delta, "content", None)

        completed: list[llm.FunctionToolCall] = []
        for tool in getattr(delta, "tool_calls", None) or []:
            fn = getattr(tool, "function", None)
            if not fn:
                continue

            if self._fnc_raw_arguments is not None and (
                tool.index != self._tool_index
                or (tool.id and self._tool_call_id and tool.id != self._tool_call_id)
            ):
                if self._fnc_name:
                    completed.append(
                        llm.FunctionToolCall(
                            arguments=self._fnc_raw_arguments or "",
                            name=self._fnc_name,
                            call_id=self._tool_call_id or "",
                            extra=self._tool_extra,
                        )
                    )
                self._tool_call_id = self._fnc_name = self._fnc_raw_arguments = None
                self._tool_extra = None

            if fn.name:
                if self._fnc_name or tool.index != self._tool_index:
                    self._tool_call_id = self._fnc_raw_arguments = None
                self._tool_index = tool.index
                self._tool_call_id = tool.id or self._tool_call_id
                self._fnc_name = fn.name
                self._fnc_raw_arguments = (self._fnc_raw_arguments or "") + (
                    fn.arguments or ""
                )
                self._tool_extra = getattr(tool, "extra_content", None)
            elif fn.arguments:
                if self._fnc_raw_arguments is None:
                    self._tool_index = tool.index
                    self._tool_call_id = tool.id
                    self._fnc_raw_arguments = ""
                self._fnc_raw_arguments += fn.arguments

        if (
            getattr(choice, "finish_reason", None) in ("tool_calls", "stop")
            and self._tool_call_id
            and self._fnc_name
        ):
            completed.append(
                llm.FunctionToolCall(
                    arguments=self._fnc_raw_arguments or "",
                    name=self._fnc_name,
                    call_id=self._tool_call_id,
                    extra=self._tool_extra,
                )
            )
            self._tool_call_id = self._fnc_name = self._fnc_raw_arguments = None
            self._tool_extra = None

        raw_extra = getattr(delta, "extra_content", None)
        delta_extra: dict[str, Any] | None = (
            dict(raw_extra) if isinstance(raw_extra, dict) else None
        )
        if reasoning is not None:
            delta_extra = {**(delta_extra or {}), "reasoning": reasoning}

        if completed:
            return llm.ChatChunk(
                id=chunk_id,
                delta=llm.ChoiceDelta(
                    role="assistant",
                    content=content,
                    extra=delta_extra,
                    tool_calls=completed,
                ),
            )

        if not content and not delta_extra:
            return None

        return llm.ChatChunk(
            id=chunk_id,
            delta=llm.ChoiceDelta(
                role="assistant",
                content=content,
                extra=delta_extra,
            ),
        )
