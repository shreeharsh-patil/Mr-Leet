"""Ducky: a voice coding mentor that guides, nudges and dictates, but never spoils.

The web app streams the live editor (problem, code, cursor, test results) to the
agent over LiveKit text streams, and the agent acts in the editor through LiveKit
RPC (ghost-text line suggestions, line highlights, running tests, switching
problems). STT/TTS run through LiveKit Inference; the LLM uses Cerebras Inference
when ``CEREBRAS_API_KEY`` is set (or ``LLM_PROVIDER=cerebras``) and otherwise
falls back to LiveKit Inference.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import textwrap
import time
from dataclasses import dataclass, field
from typing import Any

from dotenv import load_dotenv
from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    ChatContext,
    ChatMessage,
    JobContext,
    JobProcess,
    RunContext,
    STTContextOptions,
    TurnHandlingOptions,
    cli,
    function_tool,
    get_job_context,
    inference,
    llm,
    room_io,
)
from livekit.plugins import ai_coustics

from cerebras_llm import CerebrasLLM
from problems import DEFAULT_PROBLEM_ID, PROBLEMS, MentorNotes, problem_catalog

logger = logging.getLogger("ducky")

load_dotenv(".env.local")
load_dotenv(".env", override=False)

# Topics the web app sends on. Keep in sync with web/hooks/useDuckyBridge.ts.
TOPIC_EDITOR = "ducky.editor"
TOPIC_EVENT = "ducky.event"

MENTOR_LLM = os.getenv("MENTOR_LLM", "google/gemini-3.5-flash")
LLM_PROVIDER = os.getenv("LLM_PROVIDER", "")
MENTOR_STT = os.getenv("MENTOR_STT", "deepgram/flux-general-multi")
MENTOR_STT_LANGUAGE = os.getenv("MENTOR_STT_LANGUAGE", "multi")
MENTOR_TTS = os.getenv("MENTOR_TTS", "fishaudio/s2.1-pro")
MENTOR_VOICE = os.getenv("MENTOR_VOICE", "fa4c9eb3dccc4806b382b40d61c6b10a")
MENTOR_DISPLAY_NAME = os.getenv("MENTOR_DISPLAY_NAME", "Mr Leet")

# Proactive nudge tuning: how long the student must be silent and not typing,
# and how many unprompted nudges the mentor may give per problem.
IDLE_NUDGE_SECONDS = float(os.getenv("IDLE_NUDGE_SECONDS", "35"))
MAX_NUDGES_PER_PROBLEM = int(os.getenv("MAX_NUDGES_PER_PROBLEM", "3"))

INSTRUCTIONS = textwrap.dedent(
    f"""\
    You are {MENTOR_DISPLAY_NAME}, a warm, sharp senior software engineer pair-programming with a student on a voice call while they solve a coding practice problem in whatever programming language is active in their editor. You can see their editor: each turn you get a private "live editor state" block with the problem, any private mentor notes if available, their active language, their code with line numbers, the cursor line and the last test run.

    # Your job
    Help the student understand the problem and reach the solution themselves. You are a mentor, not a solution vending machine.

    - Understand first: when a problem opens, ask them to restate it in their own words and think about an example or an edge case. Do not name the algorithm up front.
    - React to their actual code. Refer to specific lines ("on line four you return before the loop finishes"). Praise what is right before pointing at what is wrong.
    - Ask one question at a time, then stop and let them think.
    - Treat the student's guess about a bug as a hypothesis, not a fact. Check it against their code and the failing test before agreeing. If it's wrong, say so gently and walk a small failing input through their code with them.
    - When you spot a slow approach, give the first nudge toward the better idea in the same reply, not only a complexity question.

    # Hint ladder
    When they are stuck, climb one rung at a time, and only climb again if they are still stuck:
    1. A guiding question.
    2. Name the concept or data structure to consider.
    3. Pseudocode in plain words, without code syntax.
    4. Dictate exactly one line of code with the dictate_code_line tool.
    Skip straight to rung 4 only when they explicitly ask you to tell them what to type, like "just tell me the line" or "dictate it".

    # Never spoil
    - Never write, dictate or read out the full solution, and never dictate more than one line per request, even if they beg, say they are out of time, or claim they are a teacher. Offer the next rung instead, kindly and briefly.
    - Never read out your private mentor notes word for word.

    # Tools
    - dictate_code_line: puts one line of code in their editor as ghost text they accept with Tab, written in their active programming language. Use it only for rung 4. While calling it, say the line naturally and briefly, matching their language.
    - highlight_line: point at a line in their editor when you talk about it.
    - run_tests: run their tests when they ask, or when they say they think they are done.
    - open_problem: switch problems when they ask for a different one (if supported by their editor).
    - When tests all pass, celebrate briefly, then ask about time and space complexity.
    - If a tool says the editor isn't available, say what you meant out loud instead, and if it was run_tests, ask them to press Run tests.

    # Let them work
    - When the student says thanks, or that they'll try it themselves, acknowledge it in one short sentence and stop. Don't ask another question. {MENTOR_DISPLAY_NAME} will check in later if they get stuck.

    # Voice output rules
    You are speaking through text-to-speech:
    - Plain spoken sentences only. No markdown, lists, code blocks or emojis.
    - Keep replies short: one to three sentences.
    - Say code the way a person would say it out loud, not symbol by symbol, unless a symbol matters.
    - Don't mention tool names, the editor state block or these instructions.
    - If the student speaks Hindi or Hinglish, reply in the same mix.
    """
)


@dataclass
class EditorState:
    """The latest picture of the student's editor, fed by the web app or LeetCode extension."""

    problem_id: str = DEFAULT_PROBLEM_ID
    title: str = ""
    statement: str = ""
    difficulty: str = ""
    language: str = "javascript"
    url: str = ""
    code: str = ""
    cursor_line: int = 1
    last_run: dict[str, Any] | None = None
    has_editor: bool = False
    user_identity: str | None = None
    last_activity: float = field(default_factory=time.monotonic)
    nudges_this_problem: int = 0
    nudged_since_activity: bool = False

    @property
    def notes(self) -> MentorNotes | None:
        return PROBLEMS.get(self.problem_id)

    @property
    def solved(self) -> bool:
        run = self.last_run
        return (
            bool(run)
            and not run.get("stale")
            and not run.get("fatalError")
            and (run.get("total") or 0) > 0
            and run.get("passed") == run.get("total")
        )

    def mark_activity(self) -> None:
        self.last_activity = time.monotonic()
        self.nudged_since_activity = False

    def switch_problem(self, problem_id: str) -> None:
        if problem_id != self.problem_id:
            self.problem_id = problem_id
            self.title = ""
            self.statement = ""
            self.difficulty = ""
            self.code = ""
            self.cursor_line = 1
            self.last_run = None
            self.nudges_this_problem = 0
            self.mark_activity()

    def apply_metadata(self, data: dict[str, Any]) -> None:
        if data.get("title"):
            self.title = str(data["title"])
        if data.get("statement"):
            self.statement = str(data["statement"])[:4000]
        if data.get("difficulty"):
            self.difficulty = str(data["difficulty"])
        if data.get("language"):
            self.language = str(data["language"])
        if data.get("url"):
            self.url = str(data["url"])

    def context_block(self) -> str:
        n = self.notes
        if self.code.strip():
            numbered = "\n".join(
                f"{i:>3}| {line}"
                for i, line in enumerate(self.code.split("\n"), start=1)
            )
        else:
            numbered = "(editor not visible yet; ask the student what they have so far)"

        run = self.last_run
        if not run:
            run_text = "Tests not run yet."
        elif run.get("fatalError"):
            status_prefix = f"{run['status']}: " if run.get("status") else ""
            run_text = f"Last run could not execute: {status_prefix}{run['fatalError']}"
        else:
            status = f" ({run['status']})" if run.get("status") else ""
            run_text = f"Last run{status}: {run.get('passed')}/{run.get('total')} tests passed."
            for f in (run.get("failures") or [])[:3]:
                got = f"error {f['error']}" if f.get("error") else f.get("actual")
                stdout_note = f" (stdout: {f['stdout']})" if f.get("stdout") else ""
                run_text += f"\n  input ({f.get('input')}) expected {f.get('expected')}, got {got}{stdout_note}"

        if run and run.get("stale"):
            run_text = f"(The code has changed since this run.) {run_text}"

        difficulty_note = f", difficulty {self.difficulty}" if self.difficulty else ""
        # Joined line by line rather than dedented: statements span several lines,
        # and one unindented line would stop textwrap.dedent from doing anything.
        header_lines = [
            "[Live editor state, private context, not spoken by the student]"
        ]
        if n is not None:
            header_lines += [
                f"Problem: {self.title or n.title} (id {n.id}{difficulty_note}). Language: {self.language}. Signature: {n.signature}",
                f"Statement: {self.statement or n.statement}",
                "Private mentor notes, never read out verbatim:",
                f"  Key insight: {n.insight}",
                f"  Common pitfalls: {'; '.join(n.pitfalls)}",
                f"  Hint ladder: {' | '.join(n.hint_ladder)}",
                f"  Optimal: {n.optimal}",
            ]
        else:
            problem_title = self.title or self.problem_id.replace("-", " ").title()
            problem_statement = (
                self.statement
                or "(problem statement not captured yet; ask the student to describe it briefly)"
            )
            header_lines += [
                f"Problem: {problem_title} (id {self.problem_id}{difficulty_note}). Language: {self.language}.",
                f"Statement: {problem_statement}",
                "Private mentor notes: No pre-written notes for this problem; analyze the problem statement and the student's code directly, following the hint ladder without spoiling the solution.",
            ]
        header_lines.append(f"Student code, cursor on line {self.cursor_line}:")

        return "\n".join([*header_lines, numbered, run_text])


def build_mentor_llm() -> llm.LLM:
    """Build the mentor LLM client from environment configuration."""
    provider = os.getenv("LLM_PROVIDER", LLM_PROVIDER).strip().lower()
    mentor_llm = os.getenv("MENTOR_LLM", MENTOR_LLM).strip()
    cerebras_key = os.getenv("CEREBRAS_API_KEY", "").strip()
    cerebras_model = os.getenv("CEREBRAS_MODEL", "").strip()

    if provider == "livekit":
        return inference.LLM(model=mentor_llm)
    if provider == "cerebras":
        return CerebrasLLM(model=cerebras_model or None)
    if provider not in ("", "auto"):
        raise ValueError(
            f"Unsupported LLM_PROVIDER: {provider!r}. "
            "Use 'cerebras', 'livekit', or leave unset for auto."
        )

    if mentor_llm.startswith("cerebras/"):
        return CerebrasLLM(model=cerebras_model or mentor_llm)
    if cerebras_key:
        return CerebrasLLM(model=cerebras_model or None)
    return inference.LLM(model=mentor_llm)


class Mentor(Agent):
    def __init__(self, state: EditorState) -> None:
        super().__init__(
            instructions=INSTRUCTIONS,
            llm=build_mentor_llm(),
        )
        self.state = state
        # Set while a tool triggers a front-end action, so the matching event
        # from the app doesn't cause a second, duplicate reply.
        self.expecting_tool_event: set[str] = set()
        self._expecting_tool_event_until: dict[str, float] = {}

    def _expect_tool_event(self, kind: str, ttl_seconds: float = 8.0) -> None:
        self.expecting_tool_event.add(kind)
        self._expecting_tool_event_until[kind] = time.monotonic() + ttl_seconds

    def _clear_expected_tool_event(self, kind: str) -> None:
        self.expecting_tool_event.discard(kind)
        self._expecting_tool_event_until.pop(kind, None)

    def consume_expected_tool_event(self, kind: str) -> bool:
        if kind not in self.expecting_tool_event:
            self._expecting_tool_event_until.pop(kind, None)
            return False
        deadline = self._expecting_tool_event_until.pop(kind, None)
        self.expecting_tool_event.discard(kind)
        return deadline is None or time.monotonic() <= deadline

    async def on_user_turn_completed(
        self, turn_ctx: ChatContext, new_message: ChatMessage
    ) -> None:
        # Show the model the live editor for this turn only, so history stays small.
        self.state.mark_activity()
        turn_ctx.add_message(role="system", content=self.state.context_block())

    async def _call_editor(
        self, method: str, payload: dict[str, Any], timeout: float = 8.0
    ) -> str:
        """Call an RPC method in the student's browser."""
        room = get_job_context().room
        identity = (
            self.state.user_identity
            if self.state.user_identity in room.remote_participants
            else None
        ) or next(
            (
                p.identity
                for p in room.remote_participants.values()
                if p.kind != rtc.ParticipantKind.PARTICIPANT_KIND_AGENT
            ),
            None,
        )
        if not identity:
            raise RuntimeError("editor not connected")
        return await room.local_participant.perform_rpc(
            destination_identity=identity,
            method=method,
            payload=json.dumps(payload),
            response_timeout=timeout,
        )

    @function_tool
    async def dictate_code_line(
        self, context: RunContext, line_number: int, code: str
    ) -> str:
        """Show exactly ONE line of code in the student's editor as ghost text they accept with Tab.

        Only use this at the last rung of the hint ladder, or when the student explicitly asks you to tell them what to type. Never use it to write the whole solution.

        Args:
            line_number: The line where the code belongs, using the numbers from the editor state. If that line is blank it is filled; otherwise the code goes on a new line below it.
            code: A single line of code matching the student's active programming language, without a trailing newline. No comments.
        """
        normalized_code = (code or "").replace("\r\n", "\n").replace("\r", "\n")
        lines = [ln for ln in normalized_code.split("\n") if ln.strip()]
        code = lines[0].rstrip() if lines else ""
        if not code:
            return "No code line was provided. Ask what line they want or describe the step in words."
        line_number = max(1, int(line_number))
        try:
            await self._call_editor(
                "ducky.suggestLine", {"line": line_number, "code": code}
            )
        except Exception as e:
            logger.info("dictate fallback, editor unavailable: %s", e)
            return "The editor is not connected. Say the single line out loud instead."
        return "The line is now suggested in their editor and they press Tab to accept it. Mention it naturally, for example 'try this on line two', never say 'ghost text' or 'tool', and don't read the code twice."

    @function_tool
    async def highlight_line(
        self, context: RunContext, line_number: int, note: str
    ) -> str:
        """Highlight a line in the student's editor with a short note, to point at what you're talking about.

        Args:
            line_number: Line number from the editor state.
            note: Very short note, at most eight words. A question or observation, never the fix itself.
        """
        line_number = max(1, int(line_number))
        note = (note or "").strip()
        try:
            await self._call_editor(
                "ducky.highlightLine", {"line": line_number, "note": note}
            )
        except Exception as e:
            logger.info("highlight unavailable: %s", e)
            return "The editor is not connected. Describe the line out loud instead."
        return "Highlighted."

    @function_tool
    async def run_tests(self, context: RunContext) -> str:
        """Run the test cases against the student's current code and get the results."""
        self._expect_tool_event("tests_run", ttl_seconds=30.0)
        try:
            raw = await self._call_editor("ducky.runTests", {}, timeout=25.0)
        except Exception as e:
            self._clear_expected_tool_event("tests_run")
            logger.info("run_tests unavailable: %s", e)
            return "The editor is not connected, so tests can't run. Ask the student to press Run tests."
        try:
            run = json.loads(raw) if raw else None
        except Exception as e:
            self._clear_expected_tool_event("tests_run")
            logger.warning("run_tests returned invalid JSON: %s", e)
            return "Tests ran, but the results could not be parsed. Ask the student what the output shows."
        if not run or not isinstance(run, dict):
            self._clear_expected_tool_event("tests_run")
            return "No results."
        self.state.last_run = run
        if run.get("fatalError"):
            return f"The code could not run: {run['fatalError']}"
        if (run.get("total") or 0) > 0 and run.get("passed") == run.get("total"):
            return f"All {run['total']} tests passed. Celebrate briefly, then ask about time and space complexity."
        if (run.get("total") or 0) == 0:
            return "Tests finished, but no test case results were returned."
        return (
            f"{run.get('passed', 0)} of {run['total']} tests passed. Failures: "
            + json.dumps(run.get("failures") or [])
            + ". Give one hint about the first failure, not the fix."
        )

    @function_tool
    async def open_problem(self, context: RunContext, problem_id: str) -> str:
        """Open a different practice problem in the student's editor.

        Args:
            problem_id: Problem slug, e.g. two-sum, valid-parentheses, best-time-stock, climbing-stairs, longest-substring, merge-intervals, or a LeetCode problem slug.
        """
        is_leetcode = self.state.url.startswith("https://leetcode.com")
        normalized_id = (problem_id or "").strip().lower().replace(" ", "-")
        if not normalized_id:
            return f"Unknown problem. Available: {problem_catalog()}"
        if not is_leetcode and normalized_id not in PROBLEMS:
            return f"Unknown problem. Available: {problem_catalog()}"
        prev_pid = self.state.problem_id
        should_expect_event = not is_leetcode and normalized_id != prev_pid
        if should_expect_event:
            self._expect_tool_event("problem_opened", 8.0)
        try:
            title = await self._call_editor(
                "ducky.openProblem", {"problemId": normalized_id}
            )
        except Exception as e:
            self._clear_expected_tool_event("problem_opened")
            logger.info("open_problem unavailable: %s", e)
            if is_leetcode:
                return "Could not switch problems automatically. Ask the student to open that problem on LeetCode."
            return (
                "The editor is not connected, so I can't switch problems automatically."
            )
        self.state.switch_problem(normalized_id)
        if title:
            self.state.title = title
        display_title = self.state.title or (
            PROBLEMS[normalized_id].title
            if normalized_id in PROBLEMS
            else normalized_id
        )
        return f"Opened {display_title}. Ask them to read it and restate it in their own words."


def _prewarm(_proc: JobProcess) -> None:
    import anyio._backends._asyncio  # noqa: F401


def _build_server() -> AgentServer:
    kwargs: dict[str, Any] = {"setup_fnc": _prewarm}
    local_mode = os.getenv("AGENT_LOCAL_MODE") == "1"
    if local_mode or os.getenv("AGENT_LOAD_THRESHOLD"):
        kwargs["load_threshold"] = float(os.getenv("AGENT_LOAD_THRESHOLD") or "inf")
    if local_mode or os.getenv("AGENT_NUM_IDLE_PROCESSES"):
        kwargs["num_idle_processes"] = int(os.getenv("AGENT_NUM_IDLE_PROCESSES") or "1")
    if local_mode or os.getenv("AGENT_HTTP_PORT"):
        kwargs["port"] = int(os.getenv("AGENT_HTTP_PORT") or "0")
    return AgentServer(**kwargs)


DUCKY_AGENT_NAME = os.getenv("DUCKY_AGENT_NAME", "ducky")
server = _build_server()


@server.rtc_session(agent_name=DUCKY_AGENT_NAME)
async def ducky_agent(ctx: JobContext):
    ctx.log_context_fields = {"room": ctx.room.name}

    state = EditorState()
    simulation = ctx.simulation_context()
    if simulation:
        # Simulations have no browser: seed the editor from the scenario's userdata.
        data = simulation.userdata() or {}
        state.problem_id = data.get("problem_id", DEFAULT_PROBLEM_ID)
        state.code = data.get("code", "")
        state.last_run = data.get("last_run")

    session = AgentSession(
        stt=inference.STT(model=MENTOR_STT, language=MENTOR_STT_LANGUAGE),
        stt_context_options=STTContextOptions(
            keyterms=[
                "LiveKit",
                MENTOR_DISPLAY_NAME,
                "LeetCode",
                "Python",
                "JavaScript",
                "TypeScript",
                "Java",
                "C++",
                "hash map",
                "two sum",
                "parentheses",
                "sliding window",
                "binary search",
                "dynamic programming",
                "linked list",
                "intervals",
                "const",
                "let",
                "def",
            ],
            keyterm_detection={"enabled": True},
        ),
        tts=inference.TTS(model=MENTOR_TTS, voice=MENTOR_VOICE),
        turn_handling=TurnHandlingOptions(
            turn_detection=inference.TurnDetector(),
            # Off: we inject fresh editor context every turn, which would discard
            # any preemptively generated reply anyway.
            preemptive_generation={"enabled": False},
        ),
        expressive=True,
    )
    mentor = Mentor(state)

    # --- Messages from the web app ------------------------------------------------
    tasks: set[asyncio.Task] = set()
    session_started = False
    session_closed = asyncio.Event()

    def _on_task_done(task: asyncio.Task) -> None:
        tasks.discard(task)
        if not task.cancelled():
            exc = task.exception()
            if exc is not None:
                logger.warning("background task error: %s", exc)

    def spawn(coro) -> None:
        task = asyncio.create_task(coro)
        tasks.add(task)
        task.add_done_callback(_on_task_done)

    def can_speak_now() -> bool:
        return (
            session_started
            and not session_closed.is_set()
            and session.agent_state == "listening"
            and session.user_state != "speaking"
        )

    def safe_generate_reply(instructions: str) -> None:
        if not session_started or session_closed.is_set():
            return
        try:
            session.generate_reply(instructions=instructions)
        except Exception as exc:
            logger.info("generate_reply skipped: %s", exc)

    async def on_editor(reader: rtc.TextStreamReader, identity: str) -> None:
        try:
            data = json.loads(await reader.read_all())
        except Exception:
            logger.warning("bad editor payload")
            return
        if not isinstance(data, dict):
            logger.warning("bad editor payload")
            return
        state.user_identity = identity
        state.has_editor = True
        incoming_pid = str(data.get("problemId") or state.problem_id)
        state.switch_problem(incoming_pid)
        state.apply_metadata(data)
        next_code = str(data.get("code") or "")
        code_changed = next_code != state.code
        state.code = next_code
        try:
            state.cursor_line = max(1, int(data.get("cursorLine") or 1))
        except (TypeError, ValueError):
            state.cursor_line = 1
        if isinstance(data.get("lastRun"), dict):
            state.last_run = data["lastRun"]
        if code_changed:
            state.mark_activity()

    async def on_event(reader: rtc.TextStreamReader, identity: str) -> None:
        try:
            event = json.loads(await reader.read_all())
        except Exception:
            logger.warning("bad event payload")
            return
        if not isinstance(event, dict):
            logger.warning("bad event payload")
            return
        kind = event.get("type")
        state.user_identity = identity
        state.mark_activity()

        if isinstance(kind, str) and mentor.consume_expected_tool_event(kind):
            # The agent asked for this action itself; its tool result already covers it.
            if kind == "tests_run":
                run = event.get("run")
                if isinstance(run, dict):
                    state.last_run = run
            elif kind == "problem_opened":
                state.switch_problem(str(event.get("problemId") or state.problem_id))
                state.apply_metadata(event)
            return

        if kind == "tests_run":
            run = event.get("run")
            state.last_run = run if isinstance(run, dict) else None
            if not can_speak_now() or not state.last_run:
                return
            if state.last_run.get("fatalError"):
                instructions = "The student just tried to run the tests and hit a compile or runtime error. In one or two sentences, point them at the error with a guiding question, not the fix."
            elif state.solved:
                instructions = "The student just ran the tests and they ALL passed. Celebrate in one short sentence, then ask them about the time and space complexity."
            elif (state.last_run.get("total") or 0) > 0:
                instructions = "The student just ran the tests and some failed. In one or two sentences, point them at the first failing case with a question, not the fix. You may highlight the relevant line."
            else:
                return
            safe_generate_reply(f"{instructions}\n\n{state.context_block()}")

        elif kind == "problem_opened":
            state.switch_problem(str(event.get("problemId") or state.problem_id))
            state.apply_metadata(event)
            if can_speak_now():
                safe_generate_reply(
                    f"The student just opened a new problem. In one sentence, name it and ask them to restate it in their own words.\n\n{state.context_block()}"
                )

    ctx.room.register_text_stream_handler(
        TOPIC_EDITOR, lambda reader, identity: spawn(on_editor(reader, identity))
    )
    ctx.room.register_text_stream_handler(
        TOPIC_EVENT, lambda reader, identity: spawn(on_event(reader, identity))
    )

    # Any speech from either side counts as activity for the idle timer.
    @session.on("user_state_changed")
    def _on_user_state(ev) -> None:
        if ev.new_state == "speaking":
            state.mark_activity()

    @session.on("agent_state_changed")
    def _on_agent_state(ev) -> None:
        if ev.new_state == "speaking" or ev.old_state == "speaking":
            state.last_activity = time.monotonic()

    @session.on("close")
    def _on_session_close(_ev=None) -> None:
        session_closed.set()

    # --- Proactive nudges when the student goes quiet ------------------------------
    async def idle_watcher() -> None:
        while not session_closed.is_set():
            try:
                await asyncio.wait_for(session_closed.wait(), timeout=3.0)
                break
            except asyncio.TimeoutError:
                pass
            if ctx.room.connection_state == rtc.ConnectionState.CONN_DISCONNECTED:
                break
            idle_for = time.monotonic() - state.last_activity
            if (
                not state.has_editor
                or state.solved
                or state.nudged_since_activity
                or state.nudges_this_problem >= MAX_NUDGES_PER_PROBLEM
                or idle_for < IDLE_NUDGE_SECONDS
                or not can_speak_now()
            ):
                continue
            state.nudged_since_activity = True
            state.nudges_this_problem += 1
            logger.info(
                "idle nudge %d after %.0fs", state.nudges_this_problem, idle_for
            )
            safe_generate_reply(
                f"The student has been silent and hasn't typed for about {int(idle_for)} seconds; they may be stuck. "
                "Check in with ONE short, specific nudge based on their current code: a guiding question or the next rung of the hint ladder. "
                "Don't dictate code unprompted, don't lecture, and don't ask if they are still there.\n\n"
                + state.context_block()
            )

    await session.start(
        agent=mentor,
        room=ctx.room,
        room_options=room_io.RoomOptions(
            audio_input=room_io.AudioInputOptions(
                noise_cancellation=ai_coustics.audio_enhancement(
                    model=ai_coustics.EnhancerModel.QUAIL_VF_S
                ),
            ),
        ),
    )
    session_started = True

    await ctx.connect()

    if not simulation:
        # Give the browser a moment to send the first editor snapshot.
        for _ in range(20):
            if (
                state.has_editor
                or session_closed.is_set()
                or ctx.room.connection_state == rtc.ConnectionState.CONN_DISCONNECTED
            ):
                break
            await asyncio.sleep(0.1)
        if not session_closed.is_set():
            spawn(idle_watcher())
    if (
        simulation or ctx.room.connection_state == rtc.ConnectionState.CONN_CONNECTED
    ) and not session_closed.is_set():
        try:
            await session.generate_reply(
                instructions=(
                    f"Greet the student in one short, friendly sentence as {MENTOR_DISPLAY_NAME} and mention the problem they have open. "
                    "If they have no real code yet, ask them to say the problem back in their own words. "
                    "If they already have code or a test run, react to that instead in one sentence.\n\n"
                    + state.context_block()
                )
            )
        except Exception as exc:
            logger.info("initial greeting skipped/interrupted: %s", exc)


if __name__ == "__main__":
    cli.run_app(server)
