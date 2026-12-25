# Mr Leet — Voice Coding Mentor for LeetCode

**A real-time voice mentor that watches your LeetCode problem, code and test results, then nudges you toward the answer without spoiling it.**

Mr Leet is a three-part monorepo: a Chrome/Edge extension that lives on `leetcode.com`, a Python LiveKit voice agent, and a Next.js practice workspace with a Monaco editor and built-in problem runner. Talk through a problem out loud, ask for a hint, or let the mentor react to a failing test — the mentor sees exactly what you see (statement, language, code, cursor line, latest run result) and responds with questions, hints, dictated lines, highlights and test runs.

## Repository layout

| Package | What it is | Stack |
|---|---|---|
| [`extension/`](extension) | Manifest V3 browser extension with a floating voice mentor on LeetCode | TypeScript, React 19, Tailwind v4, shadcn/ui, esbuild, Vitest, pnpm |
| [`agent/`](agent) | LiveKit Agents voice agent ("Ducky" in code, "Mr Leet" on screen) | Python 3.10–3.14, `uv`, LiveKit Agents, pytest, Docker |
| [`web/`](web) | Self-contained practice workspace: problem panel, code editor, tests, mentor call | Next.js 15, React 19, LiveKit Agents UI, Monaco, pnpm |

Each package has its own dependencies and lockfile — there is no root workspace; build and run the pieces you need.

## How it works

1. **`extension/` reads the page.** Content scripts and a `MAIN`-world page bridge capture the active LeetCode problem title, difficulty, statement, active language, Monaco editor code, cursor line and Run/Submit test results. A draggable floating widget shows session state, transcript, latest test run and suggested lines, following LeetCode's light or dark theme.
2. **Two ways to think.**
   - **Gemini Live (browser only):** the extension opens Gemini Live WebSockets directly from Chrome, captures 16 kHz PCM mic audio, plays 24 kHz PCM voice, supports barge-in, tool calling and round-robin key rotation with cooldown/backoff on `429` or `RESOURCE_EXHAUSTED` — no server needed.
   - **LiveKit (optional):** the extension connects to the Python agent, either auto-started through a Native Messaging host (`agent/native_host/host.py`) or reached via a token endpoint / Sandbox ID / manual room token. The agent can also be driven from the `web/` workspace.
3. **The mentor teaches, not solves.** The agent prompt and extension tools (`dictate_code_line`, `highlight_line`, `run_tests`) keep replies Socratic: restate the problem, react to specific lines, ask one question at a time, check hypotheses against the code and failing tests. A live editor state block is sent privately each turn; private mentor notes and a hint ladder per problem live in `agent/src/problems.py`, and the public statements and tests live in `web/lib/problems.ts`.
4. **Both mentor runtimes share behaviour.** The extension's Gemini mode mirrors the agent's guidance tools, while the LiveKit agent (default model routed through LiveKit Inference, optional Cerebras Inference) adds proactive nudges — after 35 seconds of silence with no typing, up to 3 unprompted nudges per problem.

## Built-in problems

Six problems are wired end-to-end (statements/tests in `web/lib/problems.ts`, private notes in `agent/src/problems.py`):

`two-sum` · `valid-parentheses` · `best-time-stock` · `climbing-stairs` · `longest-substring` · `merge-intervals`

When adding a problem, add the same `id` to both files: the web app owns the statement and tests, and the agent owns the mentor insight, pitfalls and hint ladder.

## Getting started

**Prerequisites:** Node.js 24 (the web package pins `24.x`), pnpm 9+ (or corepack), Python 3.10–3.14 and [`uv`](https://docs.astral.sh/uv/), Chrome or Edge. A [LiveKit Cloud](https://cloud.livekit.io) project is needed for LiveKit mode; a Google AI Studio API key (or several) for Gemini mode. A Cerebras API key is optional.

### Option A — Browser-only Gemini Live (fastest)

```bash
cd extension
pnpm install
pnpm build
```

1. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**, click **Load unpacked** and choose `extension/dist`.
2. Click the **Mr Leet** toolbar icon (or gear inside the widget). Choose **Gemini**, paste one or more Google AI Studio keys (one per line or comma-separated, `AIza…`), pick their order and save.
3. Open any `https://leetcode.com/problems/*` page and allow microphone access once. The mentor connects automatically while problem tabs are open.

More details — scripts, LiveKit options, shadcn UI notes — are in [`extension/README.md`](extension/README.md).

### Option B — LiveKit voice agent + extension

```bash
cd agent
cp .env.example .env.local     # fill in LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
uv sync
```

- In Chrome, load the extension as above, choose **LiveKit** in its settings and enter the same LiveKit URL / API key / API secret.
- Register the Native Messaging host so the extension can launch the local agent on demand (from `agent/`, Windows):

  ```powershell
  powershell -ExecutionPolicy Bypass -File .\native_host\install.ps1
  ```

- Or run the agent yourself while developing:

  ```bash
  uv run src/agent.py dev      # or: uv run src/agent.py console
  ```

- To route the LLM through Cerebras instead of LiveKit Inference, set `CEREBRAS_API_KEY` in `agent/.env.local` (optionally `LLM_PROVIDER=cerebras`, `CEREBRAS_MODEL=qwen-3.8-27b | gpt-oss-120b | kimi-k2.7-code`).
- A `Dockerfile` is included for deploying the agent alongside LiveKit (for example LiveKit Cloud).

### Option C — Web practice workspace

```bash
cd web
cp .env.example .env.local
pnpm install
pnpm dev
```

Open <http://localhost:3000>. Configure the workspace with any one of:

| Variable(s) | Meaning |
|---|---|
| `LIVEKIT_TOKEN_SERVER_ID` | LiveKit Cloud development token server (easiest for local dev) |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Enables the included token endpoint at `app/api/token/route.ts` |
| `AGENT_NAME` | Agent name for dispatch — defaults to `ducky`; leave blank for automatic dispatch |

If none are set, the page connects to LiveKit's homepage demo agent (voice/text only). The included token endpoint is for development — add authentication before exposing it in production.

> Naming: "Mr Leet" is the default display name (`MENTOR_DISPLAY_NAME`). The code, package names and agent identity use "Ducky" internally.

## Configuration reference

### `extension/`
Configured in the extension popup — no `.env` file. Modes: **Gemini** (one or more API keys, ordered rotation), **LiveKit** (URL, API key, API secret — passed to the native host), **Both** (Gemini keys with LiveKit), **Other** (token endpoint, token server Sandbox ID, or room URL + token). The mentor name is editable. Manifest permissions: `storage`, `offscreen`, `tabs`, `nativeMessaging`; hosts: `leetcode.com`, `localhost`/`127.0.0.1`, `*.livekit.cloud`, `cloud-api.livekit.io`, `generativelanguage.googleapis.com`.

### `agent/.env.local`

| Variable | Purpose |
|---|---|
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | LiveKit project credentials (required) |
| `LLM_PROVIDER` | Set to `cerebras` to route the LLM to Cerebras |
| `CEREBRAS_API_KEY` | Cerebras Inference key; blank keeps LiveKit Inference (`MENTOR_LLM`) |
| `CEREBRAS_MODEL` | `qwen-3.8-27b` (default), `gpt-oss-120b`, `kimi-k2.7-code` |
| `MENTOR_LLM` | LiveKit Inference model, default `google/gemini-3.5-flash` |
| `MENTOR_STT`, `MENTOR_TTS`, `MENTOR_VOICE` | Speech pipeline overrides (defaults: `deepgram/flux-general-multi`, `fishaudio/s2.1-pro`) |
| `MENTOR_DISPLAY_NAME` | Shown name, default `Mr Leet` |
| `IDLE_NUDGE_SECONDS`, `MAX_NUDGES_PER_PROBLEM` | Proactive nudge tuning, defaults `35` and `3` |

### `web/.env.local`

`LIVEKIT_TOKEN_SERVER_ID` **or** `LIVEKIT_URL` + `LIVEKIT_API_KEY` + `LIVEKIT_API_SECRET`; optional `AGENT_NAME` (defaults to `ducky`). See [`web/.env.example`](web/.env.example).

## Scripts and tests

| Where | Command | Does |
|---|---|---|
| `extension/` | `pnpm build` / `pnpm watch` | Bundle assets, icons and CSS into `dist/` (or rebuild on change) |
| | `pnpm typecheck` | `tsc --noEmit` |
| | `pnpm test` | Vitest suite (`extension/tests/*.test.ts`: parser, key/provider rotation, widgets, audio worklets, storage, settings) |
| `agent/` | `uv run pytest` | Python tests (`tests/test_agent.py`, `test_cerebras_llm.py`, `test_native_host.py`) |
| | `uv run ruff check` / `uv run ruff format` | Lint and format (also run in CI) |
| | `lk agent simulate text --scenarios scenarios.yaml --yes` | Run text simulations against the agent |
| `web/` | `pnpm lint` / `pnpm format:check` | ESLint and Prettier checks |
| | `pnpm build` | Production Next.js build |

GitHub Actions workflows live in `agent/.github/workflows/` and `web/.github/workflows/`.

## Project structure

```
.
├── extension/                     # Chrome/Edge MV3 extension
│   ├── public/                    # manifest.json, popup.html, offscreen.html, mic-setup.html
│   ├── src/
│   │   ├── background/            # service worker
│   │   ├── content/               # FloatingWidget, placement, page-theme hook
│   │   ├── offscreen/             # Gemini Live session + PCM capture/playback worklets
│   │   ├── page/                  # MAIN-world page bridge
│   │   ├── pages/                 # popup, mic setup
│   │   ├── shared/                # key/provider rotators, LeetCode parser, token helper, storage, suggestion
│   │   └── components/            # React UI + shadcn components
│   ├── tests/                     # Vitest suites
│   ├── build.mjs                  # esbuild + CSS pipeline
│   └── README.md                  # extension-specific guide
├── agent/                         # LiveKit Python voice agent
│   ├── src/                       # agent.py, cerebras_llm.py, problems.py (mentor notes)
│   ├── native_host/               # host.py + install.ps1 native-messaging launcher
│   ├── tests/                     # pytest suites
│   ├── scenarios.yaml             # agent simulations
│   ├── taskfile.yaml / Dockerfile
│   └── AGENTS.md                  # LiveKit agent conventions
└── web/                           # Next.js practice workspace
    ├── app/                       # layout, page, api/token/route.ts
    ├── components/
    │   ├── app/                   # shell, theme, view controller, welcome
    │   ├── ducky/                 # app, code editor, problem panel/select, mentor panel, test results
    │   └── agents-ui/             # LiveKit audio visualizers, transcript, control bar
    ├── hooks/                     # useDuckyBridge, useDebug, LiveKit agents-ui hooks
    ├── lib/                       # problems.ts (statements/tests), runner.ts, utils
    └── .github/                   # workflows and README assets
```

## Licenses

`agent/LICENSE` and `web/LICENSE` are MIT-licensed (Copyright © LiveKit, Inc.) and retain the LiveKit agent starter structure; see those files for details.
