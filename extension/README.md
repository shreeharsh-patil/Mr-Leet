# Mr Leet — LeetCode Chrome Extension

Floating voice coding mentor for `leetcode.com`, supporting **Gemini Live API (with automatic API key rotation)** directly inside Chrome as well as **LiveKit Agents** (`../agent`).

## Features

- **Gemini Live API + Key Rotator (100% Browser-Only)**: Paste one or more Google AI Studio API keys (`AIza...`, comma- or line-separated) directly into the extension. Mr Leet connects via Gemini Live WebSockets (`BidiGenerateContent`) with 16kHz PCM mic capture, 24kHz PCM voice output, barge-in interruption, tool calling (`dictate_code_line`, `highlight_line`, `run_tests`), and automatic round-robin / rate-limit (`429` / `RESOURCE_EXHAUSTED`) key rotation with cooldown backoff—no Python server needed.
- **Customizable Mentor Name**: Defaults to **Mr Leet**, editable anytime in Settings.
- **LiveKit Agents Mode (Optional)**: Or choose **LiveKit API Keys** to auto-launch the local Python agent via `../agent/native_host/host.py`, or connect via a token endpoint / Sandbox ID.
- **Automatic Start on LeetCode**: Once configured, Mr Leet connects automatically whenever you open any `https://leetcode.com/problems/*` page and disconnects when all problem tabs are closed.
- **Floating Panel**: Draggable launcher and panel showing session state, transcript, latest test run, and suggested lines. Follows LeetCode's light or dark theme.
- **Any Problem & Language**: Reads the active LeetCode problem title, difficulty, statement, programming language, Monaco editor code, cursor line, and Run/Submit test results in real time.

## Setup

1. Build the extension:

   ```bash
   cd extension
   pnpm install
   pnpm build
   ```

2. Load the unpacked extension in `chrome://extensions` or `edge://extensions`:
   - Enable **Developer mode**
   - Click **Load unpacked** and select `extension/dist`
3. Click the **Mr Leet** icon in your toolbar (or open the panel on LeetCode and click the gear icon):
   - **Gemini (browser only)**: choose **Gemini**, paste one or more API keys (one per line), pick a key order, click **Save**, and allow the microphone once.
   - **LiveKit**: run `powershell -ExecutionPolicy Bypass -File .\native_host\install.ps1` inside `../agent`, choose **LiveKit**, and enter your LiveKit URL, API key, and API secret.
   - **Both** switches between Gemini keys and LiveKit. **Other** covers a token endpoint, a LiveKit token server ID, or a room URL and token.

## Scripts

- `pnpm build` — bundle extension assets and icons into `dist/`
- `pnpm watch` — rebuild automatically on source changes
- `pnpm typecheck` — run `tsc --noEmit`
- `pnpm test` — run Vitest unit tests

## UI

The widget, popup, and microphone page share the shadcn/ui components in `src/components/ui` and the tokens in `src/styles/ui.css`. `css.mjs` compiles Tailwind and adapts the output for the widget's shadow root. Add components with `pnpm dlx shadcn@latest add <name>`; ones that render in a portal (dialog, select, tooltip) need a container inside the shadow root.
