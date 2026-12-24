# Agent behavior is covered by the simulations in scenarios.yaml, which run full
# conversations against the agent on LiveKit Cloud (see README.md). The eval
# below is kept as an example of the in-process testing framework
# (https://docs.livekit.io/agents/start/testing/) for turn-level checks that
# don't need a live session. Uncomment it and run `uv run pytest` to use it.
#
# import textwrap
#
# import pytest
# from livekit.agents import AgentSession, inference, llm
#
# from agent import Assistant
#
#
# def _judge_llm() -> llm.LLM:
#     return inference.LLM(model="openai/gpt-4.1-mini")
#
#
# @pytest.mark.asyncio
# async def test_offers_assistance() -> None:
#     """Evaluation of the agent's friendly nature."""
#     async with (
#         _judge_llm() as judge_llm,
#         AgentSession() as session,
#     ):
#         await session.start(Assistant())
#
#         # Run an agent turn following the user's greeting
#         result = await session.run(user_input="Hello")
#
#         # Evaluate the agent's response for friendliness
#         await (
#             result.expect.next_event()
#             .is_message(role="assistant")
#             .judge(
#                 judge_llm,
#                 intent=textwrap.dedent(
#                     """\
#                     Greets the user in a friendly manner.
#
#                     Optional context that may or may not be included:
#                     - Offer of assistance with any request the user may have
#                     - Other small talk or chit chat is acceptable, so long as it is friendly and not too intrusive
#                     """
#                 ),
#             )
#         )
#
#         # Ensures there are no function calls or other unexpected events
#         result.expect.no_more_events()


import json
from types import SimpleNamespace

import pytest

from agent import EditorState, Mentor, _build_server


def test_known_problem_keeps_curated_mentor_notes() -> None:
    state = EditorState(
        problem_id="two-sum",
        code="function twoSum(nums, target) {\n  return [];\n}",
        cursor_line=2,
    )
    block = state.context_block()
    assert "Problem: Two Sum (id two-sum)" in block
    assert "Key insight:" in block
    assert "  2|   return [];" in block


def test_dynamic_leetcode_problem_and_language_context() -> None:
    state = EditorState()
    state.switch_problem("reverse-linked-list")
    state.apply_metadata(
        {
            "title": "206. Reverse Linked List",
            "difficulty": "Easy",
            "language": "python3",
            "statement": "Given the head of a singly linked list, reverse the list.",
            "url": "https://leetcode.com/problems/reverse-linked-list/",
        }
    )
    state.code = "class Solution:\n    def reverseList(self, head):\n        pass"
    state.cursor_line = 3
    state.last_run = {
        "passed": 1,
        "total": 3,
        "status": "Wrong Answer",
        "failures": [
            {
                "input": "[1,2,3,4,5]",
                "expected": "[5,4,3,2,1]",
                "actual": "None",
            }
        ],
    }

    block = state.context_block()
    assert "206. Reverse Linked List (id reverse-linked-list, difficulty Easy)" in block
    assert "Language: python3." in block
    assert "Given the head of a singly linked list" in block
    assert "Two Sum" not in block
    assert "Wrong Answer" in block
    assert "1/3 tests passed" in block
    assert not state.solved


def test_compile_error_is_not_solved() -> None:
    state = EditorState(
        problem_id="valid-parentheses",
        last_run={
            "passed": 0,
            "total": 0,
            "status": "Compile Error",
            "fatalError": "SyntaxError: invalid syntax",
            "failures": [],
        },
    )
    assert not state.solved
    assert "Compile Error: SyntaxError: invalid syntax" in state.context_block()


def test_switch_problem_resets_previous_metadata_and_code() -> None:
    state = EditorState()
    state.switch_problem("reverse-linked-list")
    state.apply_metadata({"title": "Reverse Linked List", "difficulty": "Easy"})
    state.code = "def reverseList(head): pass"
    state.cursor_line = 5
    state.switch_problem("merge-k-sorted-lists")
    assert state.title == ""
    assert state.difficulty == ""
    assert state.code == ""
    assert state.cursor_line == 1
    assert state.last_run is None


def test_context_block_handles_none_failures() -> None:
    state = EditorState(
        problem_id="two-sum",
        last_run={"passed": 0, "total": 2, "failures": None},
    )
    block = state.context_block()
    assert "0/2 tests passed." in block


def test_switch_problem_same_id_does_not_reset_nudged_since_activity() -> None:
    state = EditorState(problem_id="two-sum")
    state.nudged_since_activity = True
    state.switch_problem("two-sum")
    assert state.nudged_since_activity is True


def test_build_server_respects_local_mode_env(monkeypatch) -> None:
    monkeypatch.setenv("AGENT_LOCAL_MODE", "1")
    monkeypatch.setenv("AGENT_LOAD_THRESHOLD", "")
    monkeypatch.setenv("AGENT_NUM_IDLE_PROCESSES", "")
    monkeypatch.setenv("AGENT_HTTP_PORT", "")
    srv = _build_server()
    assert srv._load_threshold == float("inf")
    assert srv._num_idle_processes == 1
    assert srv._port == 0


@pytest.mark.asyncio
async def test_mentor_tools_sanitization_and_rpc_error_handling(monkeypatch) -> None:
    monkeypatch.setenv("LIVEKIT_API_KEY", "test-key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "test-secret-with-at-least-32-bytes!!")
    state = EditorState(problem_id="two-sum")
    mentor = Mentor(state)
    calls: list[tuple[str, dict]] = []

    async def fake_call_editor(method: str, payload: dict, timeout: float = 8.0) -> str:
        calls.append((method, payload))
        if method == "ducky.openProblem":
            raise RuntimeError("editor not connected")
        if method == "ducky.runTests":
            return json.dumps({"passed": 0, "total": 0, "failures": []})
        return "ok"

    mentor._call_editor = fake_call_editor  # type: ignore[method-assign]
    ctx = SimpleNamespace()

    # Blank code returns guidance without calling RPC
    blank_res = await mentor.dictate_code_line(ctx, 2, "  \n  ")  # type: ignore[arg-type]
    assert "No code line" in blank_res
    assert calls == []

    # Multi-line / CRLF code takes first non-empty line and clamps line_number >= 1
    ok_res = await mentor.dictate_code_line(
        ctx,  # type: ignore[arg-type]
        0,
        "\r\n  const seen = new Map();\r\n  return [];",
    )
    assert "suggested" in ok_res
    assert calls[-1] == (
        "ducky.suggestLine",
        {"line": 1, "code": "  const seen = new Map();"},
    )

    # open_problem failure does not mutate state or claim it opened
    open_res = await mentor.open_problem(ctx, "valid-parentheses")  # type: ignore[arg-type]
    assert "not connected" in open_res.lower()
    assert state.problem_id == "two-sum"
    assert "problem_opened" not in mentor.expecting_tool_event

    # run_tests handles 0/0 gracefully
    run_res = await mentor.run_tests(ctx)  # type: ignore[arg-type]
    assert "no test case results" in run_res.lower()


@pytest.mark.asyncio
async def test_leetcode_open_problem_and_invalid_run_json_do_not_leak_expected_events() -> (
    None
):
    state = EditorState(
        problem_id="two-sum",
        url="https://leetcode.com/problems/two-sum/",
    )
    mentor = Mentor(state)

    async def fake_call_editor(method: str, payload: dict, timeout: float = 8.0) -> str:
        if method == "ducky.openProblem":
            return payload["problemId"]
        if method == "ducky.runTests":
            return "{not-valid-json"
        return "ok"

    mentor._call_editor = fake_call_editor  # type: ignore[method-assign]
    ctx = SimpleNamespace()

    # On LeetCode, open_problem triggers full page reload without problem_opened event,
    # and spaces in problem_id are slugified cleanly.
    res = await mentor.open_problem(ctx, "Valid Parentheses")  # type: ignore[arg-type]
    assert "Opened" in res
    assert state.problem_id == "valid-parentheses"
    assert "problem_opened" not in mentor.expecting_tool_event

    # Invalid JSON from runTests clears tests_run expectation instead of crashing
    run_res = await mentor.run_tests(ctx)  # type: ignore[arg-type]
    assert "could not be parsed" in run_res.lower()
    assert "tests_run" not in mentor.expecting_tool_event


def test_context_block_is_not_indented_by_multiline_statements() -> None:
    state = EditorState(
        problem_id="two-sum", statement="Given nums.\n\nReturn indices."
    )
    block = state.context_block()
    assert "\nProblem: Two Sum" in block
    assert "\nStudent code, cursor on line 1:" in block


def test_stale_passing_run_no_longer_counts_as_solved() -> None:
    state = EditorState(last_run={"passed": 2, "total": 2, "failures": []})
    assert state.solved is True
    state.last_run = {**state.last_run, "stale": True}
    assert state.solved is False
    assert "changed since this run" in state.context_block()


@pytest.mark.asyncio
async def test_run_tests_ignores_non_object_results() -> None:
    previous = {"passed": 1, "total": 2, "failures": []}
    state = EditorState(last_run=previous)
    mentor = Mentor(state)

    async def fake_call_editor(method: str, payload: dict, timeout: float = 8.0) -> str:
        return "[1, 2]"

    mentor._call_editor = fake_call_editor  # type: ignore[method-assign]
    assert await mentor.run_tests(SimpleNamespace()) == "No results."  # type: ignore[arg-type]
    assert state.last_run == previous
    assert state.solved is False


def test_expected_tool_event_expires_after_ttl() -> None:
    mentor = Mentor(EditorState())
    mentor._expect_tool_event("tests_run", ttl_seconds=-1.0)
    assert mentor.consume_expected_tool_event("tests_run") is False
    assert "tests_run" not in mentor.expecting_tool_event
