# Mr Leet — LeetCode Chrome Extension

Floating voice coding mentor for `leetcode.com`, supporting **Gemini Live API (with automatic API key rotation)** directly inside Chrome as well as **LiveKit Agents** (`../agent`).

## Features

- **Gemini Live API + Key Rotator (100% Browser-Only)**: Paste one or more Google AI Studio API keys (`AIza...`, comma- or line-separated) directly into the extension. Mr Leet connects via Gemini Live WebSockets (`BidiGenerateContent`) with 16kHz PCM mic capture, 24kHz PCM voice output, barge-in interruption, tool calling (`dictate_code_line`, `highlight_line`, `run_tests`), and automatic round-robin / rate-limit (`429` / `RESOURCE_EXHAUSTED`) key rotation with cooldown backoff—no Python server needed.
- **Customizable Mentor Name**: Defaults to **Mr Leet**, editable anytime in Settings.
- **LiveKit Agents Mode (Optional)**: Or choose **LiveKit API Keys** to auto-launch the local Python agent via `../agent/native_host/host.py`, or connect via a token endpoint / Sandbox ID.
- **Automatic Start on LeetCode**: Once configured, Mr Leet connects automatically whenever you open any `https://leetcode.com/problems/*` page and disconnects when all problem tabs are closed.
- **Floating Animated Mascot**: Draggable golden sunglasses mascot pill (`Mr Leet ›`) with live speaking equalizer, listening ripples, and rising thinking bubbles.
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
3. Click the **Mr Leet** icon in your toolbar (or click **Mr Leet ›** on LeetCode → gear icon):
   - **For Gemini Live API (Recommended browser-only)**: select **Gemini Live API (Direct + Key Rotator)**, paste one or more Gemini API keys (comma- or line-separated), pick **Round-Robin** or **Failover on 429**, click **Save & Enable Auto-Start**, and click **Allow Mic** once.
   - **For LiveKit**: run `powershell -ExecutionPolicy Bypass -File .\native_host\install.ps1` inside `../agent`, select **LiveKit API Keys (Self-Contained)**, and paste your LiveKit URL, API Key, and API Secret.

## Scripts

- `pnpm build` — bundle extension assets and icons into `dist/`
- `pnpm watch` — rebuild automatically on source changes
- `pnpm typecheck` — run `tsc --noEmit`
- `pnpm test` — run Vitest unit tests
