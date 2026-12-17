export const WIDGET_CSS = `
:host {
  all: initial;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
  color: #f4f4f6;
}

* {
  box-sizing: border-box;
}

.ducky-root {
  position: fixed;
  z-index: 2147483647;
  user-select: none;
  touch-action: none;
  animation: ducky-launcher-in 380ms cubic-bezier(0.22, 1.25, 0.36, 1) both;
}

/* --- Mascot Container & Halo --- */
.ducky-mascot-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transform-origin: center bottom;
}

.ducky-mascot-svg {
  position: relative;
  z-index: 2;
  display: block;
}

.ducky-mascot-halo {
  position: absolute;
  inset: 6px;
  border-radius: 9999px;
  background: radial-gradient(circle, rgba(245, 183, 0, 0.36) 0%, rgba(245, 183, 0, 0) 72%);
  z-index: 1;
  opacity: 0.4;
  pointer-events: none;
  transition: opacity 220ms ease, transform 220ms ease;
}

.ducky-mascot-halo.listening,
.ducky-mascot-halo.idle {
  background: radial-gradient(circle, rgba(34, 197, 94, 0.35) 0%, rgba(34, 197, 94, 0) 72%);
  animation: ducky-halo-pulse 2.2s ease-in-out infinite;
}

.ducky-mascot-halo.speaking {
  background: radial-gradient(circle, rgba(245, 183, 0, 0.58) 0%, rgba(245, 183, 0, 0) 72%);
  animation: ducky-halo-pulse 0.85s ease-in-out infinite;
}

.ducky-mascot-halo.connecting,
.ducky-mascot-halo.initializing,
.ducky-mascot-halo.thinking {
  background: radial-gradient(circle, rgba(251, 191, 36, 0.45) 0%, rgba(251, 191, 36, 0) 72%);
  animation: ducky-halo-pulse 1.25s ease-in-out infinite;
}

.ducky-listen-ring {
  position: absolute;
  inset: 4px;
  border-radius: 9999px;
  border: 1.5px solid rgba(34, 197, 94, 0.55);
  pointer-events: none;
  z-index: 1;
  animation: ducky-ripple-out 2.2s cubic-bezier(0.16, 1, 0.3, 1) infinite;
}

.ducky-listen-ring.ring-2 {
  animation-delay: 1.1s;
}

.ducky-speak-ring {
  position: absolute;
  inset: 2px;
  border-radius: 9999px;
  border: 2px solid rgba(245, 183, 0, 0.6);
  pointer-events: none;
  z-index: 1;
  animation: ducky-ripple-out 1.1s ease-out infinite;
}

.ducky-orbit-ring {
  position: absolute;
  inset: 2px;
  border-radius: 9999px;
  border: 2px solid rgba(245, 183, 0, 0.16);
  border-top-color: #f5b700;
  pointer-events: none;
  z-index: 1;
  animation: ducky-spin 1.05s linear infinite;
}

.ducky-thought-cluster {
  position: absolute;
  top: -6px;
  right: -2px;
  width: 20px;
  height: 22px;
  pointer-events: none;
  z-index: 4;
}

.ducky-thought-bubble {
  position: absolute;
  border-radius: 9999px;
  background: #fde68a;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
}

.ducky-thought-bubble.b1 {
  width: 4px;
  height: 4px;
  left: 2px;
  bottom: 1px;
  animation: ducky-thought-rise 1.5s ease-in-out infinite;
}

.ducky-thought-bubble.b2 {
  width: 6px;
  height: 6px;
  left: 7px;
  bottom: 6px;
  animation: ducky-thought-rise 1.5s ease-in-out 0.22s infinite;
}

.ducky-thought-bubble.b3 {
  width: 8px;
  height: 8px;
  left: 11px;
  bottom: 13px;
  animation: ducky-thought-rise 1.5s ease-in-out 0.44s infinite;
}

/* --- Collapsed Launcher (Mascot perched atop dark pill, matching reference) --- */
.ducky-launcher {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  cursor: grab;
  transition: transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.ducky-launcher:active {
  cursor: grabbing;
  transform: scale(0.95);
}

.ducky-launcher:hover {
  transform: translateY(-3px) scale(1.03);
}

.ducky-launcher-mascot {
  margin-bottom: -14px;
  position: relative;
  z-index: 2;
  pointer-events: none;
  transition: transform 240ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.ducky-launcher:hover .ducky-launcher-mascot {
  transform: translateY(-3px) rotate(-4deg) scale(1.04);
}

.ducky-launcher:hover .ducky-mascot-halo {
  opacity: 0.85;
}

.ducky-pill {
  position: relative;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 7px 14px 7px 15px;
  border-radius: 9999px;
  background: rgba(21, 21, 24, 0.95);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow:
    0 10px 26px rgba(0, 0, 0, 0.52),
    0 2px 6px rgba(0, 0, 0, 0.35),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(14px);
  color: #ffffff;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1;
  overflow: hidden;
  transition:
    border-color 180ms ease,
    box-shadow 200ms ease,
    background 180ms ease,
    transform 180ms ease;
}

.ducky-launcher:hover .ducky-pill {
  border-color: rgba(245, 183, 0, 0.52);
  box-shadow:
    0 14px 32px rgba(0, 0, 0, 0.62),
    0 0 0 1px rgba(245, 183, 0, 0.2),
    0 0 18px rgba(245, 183, 0, 0.16);
}

.ducky-pill-live {
  border-color: rgba(245, 183, 0, 0.58);
  animation: ducky-pill-glow 2.4s ease-in-out infinite;
}

.ducky-pill-connecting {
  border-color: rgba(251, 191, 36, 0.45);
}

.ducky-pill-eq {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 12px;
}

.ducky-pill-eq-bar {
  width: 2.5px;
  border-radius: 9999px;
  background: #f5b700;
  transition: height 85ms ease;
}

.ducky-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  background: #22c55e;
  box-shadow: 0 0 8px rgba(34, 197, 94, 0.8);
}

.ducky-status-dot.speaking {
  background: #f5b700;
  box-shadow: 0 0 10px rgba(245, 183, 0, 0.9);
  animation: ducky-pulse 0.85s ease-in-out infinite;
}

.ducky-status-dot.thinking,
.ducky-status-dot.connecting,
.ducky-status-dot.initializing {
  background: #fbbf24;
  animation: ducky-pulse 1.05s ease-in-out infinite;
}

.ducky-chevron {
  opacity: 0.72;
  transition: transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 160ms ease;
}

.ducky-launcher:hover .ducky-chevron {
  transform: translateX(2px);
  opacity: 1;
}

.ducky-chevron.open {
  transform: rotate(90deg);
  opacity: 1;
}

.ducky-launcher:hover .ducky-chevron.open {
  transform: rotate(90deg) translateX(1.5px);
}

/* --- Expanded Floating Panel --- */
.ducky-panel {
  position: fixed;
  width: 368px;
  max-width: calc(100vw - 24px);
  height: 510px;
  max-height: calc(100vh - 106px);
  display: flex;
  flex-direction: column;
  border-radius: 20px;
  background: rgba(20, 20, 24, 0.97);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow:
    0 24px 60px rgba(0, 0, 0, 0.65),
    0 4px 16px rgba(0, 0, 0, 0.4),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(20px);
  overflow: hidden;
  user-select: text;
  animation: ducky-panel-in 240ms cubic-bezier(0.22, 1.22, 0.36, 1) both;
}

.ducky-panel.closing {
  pointer-events: none;
  animation: ducky-panel-out 160ms cubic-bezier(0.4, 0, 1, 1) both;
}

.ducky-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  background: rgba(255, 255, 255, 0.025);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  cursor: grab;
  user-select: none;
}

.ducky-header:active {
  cursor: grabbing;
}

.ducky-activity-bar {
  position: relative;
  height: 2px;
  width: 100%;
  background: rgba(245, 183, 0, 0.14);
  overflow: hidden;
  flex-shrink: 0;
}

.ducky-activity-bar::after {
  content: "";
  position: absolute;
  inset: 0;
  width: 42%;
  background: linear-gradient(90deg, transparent, #f5b700, #fde68a, transparent);
  animation: ducky-activity-sweep 1.25s ease-in-out infinite;
}

.ducky-header-title {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.ducky-name {
  font-size: 14px;
  font-weight: 700;
  color: #ffffff;
  line-height: 1.2;
}

.ducky-state-label {
  font-size: 11.5px;
  color: #a1a1aa;
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 1px;
}

.ducky-viz {
  display: flex;
  align-items: center;
  gap: 3px;
  height: 20px;
  padding: 0 4px;
}

.ducky-viz-bar {
  width: 3px;
  border-radius: 9999px;
  background: #f5b700;
  transition: height 85ms ease;
}

.ducky-viz.wave .ducky-viz-bar {
  animation: ducky-wave-bar 1.1s ease-in-out infinite;
}

.ducky-viz.wave .ducky-viz-bar:nth-child(2) {
  animation-delay: 0.14s;
}

.ducky-viz.wave .ducky-viz-bar:nth-child(3) {
  animation-delay: 0.28s;
}

.ducky-viz.wave .ducky-viz-bar:nth-child(4) {
  animation-delay: 0.42s;
}

.ducky-viz.wave .ducky-viz-bar:nth-child(5) {
  animation-delay: 0.56s;
}

.ducky-viz.thinking .ducky-viz-bar {
  background: #fde68a;
  animation: ducky-think-bar 0.85s ease-in-out infinite;
}

.ducky-viz.thinking .ducky-viz-bar:nth-child(2) {
  animation-delay: 0.12s;
}

.ducky-viz.thinking .ducky-viz-bar:nth-child(3) {
  animation-delay: 0.24s;
}

.ducky-viz.thinking .ducky-viz-bar:nth-child(4) {
  animation-delay: 0.36s;
}

.ducky-viz.thinking .ducky-viz-bar:nth-child(5) {
  animation-delay: 0.48s;
}

.ducky-pill-eq.listening .ducky-pill-eq-bar {
  background: #4ade80;
  animation: ducky-pill-wave 1.15s ease-in-out infinite;
}

.ducky-pill-eq.listening .ducky-pill-eq-bar:nth-child(2) {
  animation-delay: 0.18s;
}

.ducky-pill-eq.listening .ducky-pill-eq-bar:nth-child(3) {
  animation-delay: 0.36s;
}

.ducky-pill-thinking {
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
}

.ducky-pill-thinking span {
  width: 3.5px;
  height: 3.5px;
  border-radius: 9999px;
  background: #fbbf24;
  animation: ducky-dot-bounce 0.95s ease-in-out infinite;
}

.ducky-pill-thinking span:nth-child(2) {
  animation-delay: 0.16s;
}

.ducky-pill-thinking span:nth-child(3) {
  animation-delay: 0.32s;
}

.ducky-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9999px;
  border: 1px solid transparent;
  background: transparent;
  color: #a1a1aa;
  cursor: pointer;
  transition:
    background 140ms ease,
    color 140ms ease,
    transform 160ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.ducky-icon-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
  transform: scale(1.08);
}

.ducky-icon-btn:active {
  transform: scale(0.92);
}

.ducky-icon-btn.active {
  background: rgba(245, 183, 0, 0.16);
  color: #f5b700;
}

/* --- LeetCode Context Strip --- */
.ducky-context {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  background: rgba(255, 255, 255, 0.02);
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  font-size: 12px;
}

.ducky-problem-title {
  font-weight: 600;
  color: #e4e4e7;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
}

.ducky-badge {
  padding: 2px 7px;
  border-radius: 9999px;
  font-size: 10.5px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.08);
  color: #d4d4d8;
  flex-shrink: 0;
}

.ducky-badge.easy {
  background: rgba(34, 197, 94, 0.14);
  color: #4ade80;
}

.ducky-badge.medium {
  background: rgba(245, 158, 11, 0.16);
  color: #fbbf24;
}

.ducky-badge.hard {
  background: rgba(239, 68, 68, 0.16);
  color: #f87171;
}

.ducky-run-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 14px;
  font-size: 11.5px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  background: rgba(245, 183, 0, 0.06);
  color: #fde68a;
  animation: ducky-slide-down 200ms ease both;
}

.ducky-run-strip.pass {
  background: rgba(34, 197, 94, 0.1);
  color: #86efac;
}

.ducky-run-strip.fail {
  background: rgba(239, 68, 68, 0.09);
  color: #fca5a5;
}

.ducky-suggestion-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  background: rgba(245, 183, 0, 0.1);
  border-bottom: 1px solid rgba(245, 183, 0, 0.25);
  font-size: 11.5px;
  animation: ducky-slide-down 200ms ease both;
}

.ducky-suggestion-code {
  flex: 1;
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: #fde68a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ducky-mini-btn {
  padding: 4px 9px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 140ms ease, filter 140ms ease;
}

.ducky-mini-btn:hover {
  transform: translateY(-1px);
  filter: brightness(1.08);
}

.ducky-mini-btn.gold {
  border: 0;
  background: #f5b700;
  color: #141417;
}

/* --- Body Views --- */
.ducky-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.ducky-welcome {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px 22px;
  text-align: center;
  gap: 12px;
  animation: ducky-fade-in 200ms ease both;
}

.ducky-welcome h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: #ffffff;
}

.ducky-welcome p {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: #a1a1aa;
  max-width: 270px;
}

.ducky-cta {
  position: relative;
  overflow: hidden;
  margin-top: 4px;
  width: 100%;
  max-width: 230px;
  padding: 11px 18px;
  border-radius: 9999px;
  border: 0;
  background: linear-gradient(135deg, #ffd13b 0%, #f5b700 100%);
  color: #141417;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 8px 20px rgba(245, 183, 0, 0.28);
  transition:
    transform 180ms cubic-bezier(0.34, 1.56, 0.64, 1),
    box-shadow 180ms ease,
    filter 140ms ease;
}

.ducky-cta::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(
    110deg,
    transparent 25%,
    rgba(255, 255, 255, 0.36) 48%,
    transparent 70%
  );
  transform: translateX(-120%);
  animation: ducky-cta-sheen 4.2s ease-in-out infinite;
}

.ducky-cta:hover {
  transform: translateY(-2px) scale(1.02);
  box-shadow: 0 12px 26px rgba(245, 183, 0, 0.38);
}

.ducky-cta:active {
  transform: scale(0.97);
}

.ducky-cta:disabled {
  opacity: 0.65;
  cursor: wait;
  transform: none;
}

.ducky-hint-foot {
  font-size: 11.5px;
  color: #71717a;
}

.ducky-error-box {
  width: 100%;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(239, 68, 68, 0.12);
  border: 1px solid rgba(239, 68, 68, 0.28);
  color: #fca5a5;
  font-size: 12px;
  line-height: 1.45;
  text-align: left;
  animation: ducky-fade-in 180ms ease both;
}

.ducky-error-link {
  margin-top: 6px;
  background: transparent;
  border: 0;
  padding: 0;
  color: #fbbf24;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
}

/* --- Transcript --- */
.ducky-transcript {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ducky-transcript::-webkit-scrollbar {
  width: 5px;
}

.ducky-transcript::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.14);
  border-radius: 9999px;
}

.ducky-empty-chat {
  margin: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  font-size: 12.5px;
  color: #a1a1aa;
  max-width: 245px;
  line-height: 1.5;
  animation: ducky-fade-in 240ms ease both;
}

.ducky-msg-row {
  display: flex;
  animation: ducky-msg-in 200ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.ducky-msg-row.user {
  justify-content: flex-end;
}

.ducky-msg-row.agent {
  justify-content: flex-start;
}

.ducky-msg-bubble {
  max-width: 84%;
  padding: 9px 12px;
  border-radius: 14px;
  font-size: 13px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
}

.ducky-msg-row.user .ducky-msg-bubble {
  background: #27272e;
  color: #f4f4f6;
  border-bottom-right-radius: 5px;
}

.ducky-msg-row.agent .ducky-msg-bubble {
  background: rgba(245, 183, 0, 0.1);
  border: 1px solid rgba(245, 183, 0, 0.22);
  color: #fafafa;
  border-bottom-left-radius: 5px;
}

.ducky-thinking {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 550;
  color: #fde68a;
  padding: 6px 12px 6px 8px;
  border-radius: 16px 16px 16px 5px;
  background: linear-gradient(
    90deg,
    rgba(245, 183, 0, 0.1) 0%,
    rgba(245, 183, 0, 0.2) 50%,
    rgba(245, 183, 0, 0.1) 100%
  );
  background-size: 200% 100%;
  border: 1px solid rgba(245, 183, 0, 0.24);
  animation:
    ducky-msg-in 180ms ease both,
    ducky-think-shimmer 2s linear infinite;
}

.ducky-dots {
  display: inline-flex;
  gap: 3px;
}

.ducky-dots span {
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background: #fbbf24;
  animation: ducky-dot-bounce 1s ease-in-out infinite;
}

.ducky-dots span:nth-child(2) {
  animation-delay: 0.15s;
}

.ducky-dots span:nth-child(3) {
  animation-delay: 0.3s;
}

/* --- Chat Composer + Control Bar --- */
.ducky-chat-form {
  display: flex;
  gap: 6px;
  padding: 8px 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  background: rgba(255, 255, 255, 0.02);
  animation: ducky-slide-down 180ms ease both;
}

.ducky-chat-input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #1c1c21;
  color: #ffffff;
  font-size: 12.5px;
  outline: none;
  transition: border-color 140ms ease;
}

.ducky-chat-input:focus {
  border-color: rgba(245, 183, 0, 0.55);
}

.ducky-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.02);
}

.ducky-ctrl-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ducky-ctrl-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 13px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.13);
  background: #23232a;
  color: #f4f4f6;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background 140ms ease,
    border-color 140ms ease,
    transform 160ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.ducky-ctrl-btn:hover {
  background: #2d2d36;
  transform: translateY(-1px);
}

.ducky-ctrl-btn:active {
  transform: scale(0.95);
}

.ducky-ctrl-btn.muted {
  background: rgba(239, 68, 68, 0.16);
  border-color: rgba(239, 68, 68, 0.35);
  color: #fca5a5;
}

.ducky-ctrl-btn.active {
  background: rgba(245, 183, 0, 0.16);
  border-color: rgba(245, 183, 0, 0.35);
  color: #fde68a;
}

.ducky-leave-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border-radius: 9999px;
  border: 0;
  background: #dc2626;
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 650;
  cursor: pointer;
  transition:
    background 140ms ease,
    transform 160ms cubic-bezier(0.34, 1.56, 0.64, 1);
}

.ducky-leave-btn:hover {
  background: #ef4444;
  transform: translateY(-1px);
}

.ducky-leave-btn:active {
  transform: scale(0.95);
}

/* --- Settings Panel --- */
.ducky-settings {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  animation: ducky-fade-in 180ms ease both;
}

.ducky-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ducky-field label {
  font-size: 11.5px;
  font-weight: 600;
  color: #a1a1aa;
}

.ducky-field input,
.ducky-field select,
.ducky-field textarea {
  width: 100%;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #1c1c21;
  color: #f4f4f6;
  font-size: 12.5px;
  font-family: inherit;
  outline: none;
  transition: border-color 140ms ease;
}

.ducky-field textarea {
  min-height: 74px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.45;
}

.ducky-field input:focus,
.ducky-field select:focus,
.ducky-field textarea:focus {
  border-color: #f5b700;
}

.ducky-key-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px;
  border-radius: 9999px;
  background: rgba(245, 183, 0, 0.12);
  border: 1px solid rgba(245, 183, 0, 0.28);
  color: #fde68a;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 140ms ease, transform 140ms ease;
}

.ducky-key-pill:hover:not(:disabled) {
  background: rgba(245, 183, 0, 0.22);
  transform: translateY(-1px);
}

.ducky-key-pill:disabled {
  opacity: 0.65;
  cursor: default;
}

.ducky-field-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.ducky-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ducky-key-count {
  font-size: 10.5px;
  font-weight: 600;
  color: #4ade80;
}

.ducky-mode-tabs {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
  padding: 4px;
  border-radius: 12px;
  background: #1a1a1f;
  border: 1px solid rgba(255, 255, 255, 0.09);
}

.ducky-mode-tab {
  padding: 6px 4px;
  border-radius: 8px;
  border: 0;
  background: transparent;
  color: #a1a1aa;
  font-size: 11px;
  font-weight: 650;
  cursor: pointer;
  transition: background 140ms ease, color 140ms ease;
}

.ducky-mode-tab:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.05);
}

.ducky-mode-tab.active {
  background: #f5b700;
  color: #141417;
}

.ducky-slot-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.ducky-slot-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 9999px;
  background: rgba(245, 183, 0, 0.12);
  border: 1px solid rgba(245, 183, 0, 0.25);
  color: #fde68a;
  font-size: 10.5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.ducky-quick-switch {
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px dashed rgba(245, 183, 0, 0.35);
  background: rgba(245, 183, 0, 0.07);
  color: #fde68a;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  text-align: center;
}

.ducky-quick-switch:hover {
  background: rgba(245, 183, 0, 0.14);
}

.ducky-input-row {
  position: relative;
  display: flex;
  align-items: center;
}

.ducky-input-row input {
  padding-right: 34px;
}

.ducky-input-eye {
  position: absolute;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #a1a1aa;
  cursor: pointer;
}

.ducky-input-eye:hover {
  color: #ffffff;
}

.ducky-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 10px;
  background: #1c1c21;
  border: 1px solid rgba(255, 255, 255, 0.1);
  cursor: pointer;
}

.ducky-toggle-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ducky-toggle-title {
  font-size: 12px;
  font-weight: 600;
  color: #f4f4f6;
}

.ducky-toggle-sub {
  font-size: 11px;
  color: #8f8f99;
}

.ducky-toggle-row input[type="checkbox"] {
  width: 16px;
  height: 16px;
  accent-color: #f5b700;
  cursor: pointer;
  flex-shrink: 0;
}

.ducky-field-note {
  font-size: 11px;
  line-height: 1.4;
  color: #8f8f99;
}

.ducky-settings-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.ducky-btn-secondary {
  flex: 1;
  padding: 9px 12px;
  border-radius: 9999px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #23232a;
  color: #e4e4e7;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: transform 140ms ease, background 140ms ease;
}

.ducky-btn-secondary:hover {
  background: #2c2c35;
  transform: translateY(-1px);
}

.ducky-btn-primary {
  flex: 1;
  padding: 9px 12px;
  border-radius: 9999px;
  border: 0;
  background: #f5b700;
  color: #141417;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  transition: transform 140ms ease, filter 140ms ease;
}

.ducky-btn-primary:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}

/* --- Keyframes --- */
@keyframes ducky-launcher-in {
  from {
    opacity: 0;
    transform: translateY(16px) scale(0.88);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes ducky-panel-in {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.94);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes ducky-panel-out {
  from {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
  to {
    opacity: 0;
    transform: translateY(8px) scale(0.95);
  }
}

@keyframes ducky-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes ducky-slide-down {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes ducky-msg-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes ducky-pulse {
  0%, 100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.55;
    transform: scale(0.82);
  }
}

@keyframes ducky-halo-pulse {
  0%, 100% {
    opacity: 0.35;
    transform: scale(0.92);
  }
  50% {
    opacity: 0.85;
    transform: scale(1.16);
  }
}

@keyframes ducky-pill-glow {
  0%, 100% {
    box-shadow:
      0 10px 26px rgba(0, 0, 0, 0.52),
      0 0 12px rgba(245, 183, 0, 0.22);
  }
  50% {
    box-shadow:
      0 10px 28px rgba(0, 0, 0, 0.56),
      0 0 22px rgba(245, 183, 0, 0.42);
  }
}

@keyframes ducky-wave-bar {
  0%, 100% {
    height: 4px;
    opacity: 0.5;
  }
  50% {
    height: 15px;
    opacity: 1;
  }
}

@keyframes ducky-think-bar {
  0%, 100% {
    height: 4px;
    opacity: 0.4;
    transform: translateY(0px);
  }
  50% {
    height: 11px;
    opacity: 1;
    transform: translateY(-2px);
  }
}

@keyframes ducky-pill-wave {
  0%, 100% {
    height: 4px;
    opacity: 0.55;
  }
  50% {
    height: 11px;
    opacity: 1;
  }
}

@keyframes ducky-ripple-out {
  0% {
    opacity: 0.72;
    transform: scale(0.86);
  }
  100% {
    opacity: 0;
    transform: scale(1.42);
  }
}

@keyframes ducky-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes ducky-thought-rise {
  0%, 100% {
    opacity: 0.35;
    transform: translateY(2px) scale(0.85);
  }
  50% {
    opacity: 1;
    transform: translateY(-3px) scale(1.08);
  }
}

@keyframes ducky-activity-sweep {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(340%);
  }
}

@keyframes ducky-think-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

@keyframes ducky-dot-bounce {
  0%, 80%, 100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  40% {
    transform: translateY(-4px);
    opacity: 1;
  }
}

@keyframes ducky-cta-sheen {
  0%, 62% {
    transform: translateX(-120%);
  }
  100% {
    transform: translateX(140%);
  }
}

/* --- Mascot State Animations --- */
.ducky-mascot-idle {
  animation: ducky-float 3.2s ease-in-out infinite;
}

.ducky-mascot-connecting {
  animation: ducky-wake-bob 0.95s ease-in-out infinite;
}

.ducky-mascot-speaking {
  animation: ducky-speak-groove 0.58s ease-in-out infinite;
}

.ducky-mascot-listening {
  animation: ducky-breathe 2.6s ease-in-out infinite;
}

.ducky-mascot-thinking {
  animation: ducky-tilt 1.4s ease-in-out infinite;
}

.ducky-mascot-speaking .ducky-mascot-shades {
  transform-box: fill-box;
  transform-origin: center;
  animation: ducky-shades-nod 0.58s ease-in-out infinite;
}

.ducky-mascot-connecting .ducky-mascot-crown {
  transform-box: fill-box;
  transform-origin: center;
  animation: ducky-crown-hop 0.95s ease-in-out infinite;
}

.ducky-shades-gleam {
  animation: ducky-gleam-sweep 4.5s ease-in-out infinite;
}

@keyframes ducky-float {
  0%, 100% {
    transform: translateY(0px) rotate(0deg);
  }
  50% {
    transform: translateY(-3.5px) rotate(1.2deg);
  }
}

@keyframes ducky-wake-bob {
  0%, 100% {
    transform: translateY(0px) scale(1);
  }
  50% {
    transform: translateY(-4px) scale(1.04);
  }
}

@keyframes ducky-speak-groove {
  0%, 100% {
    transform: translateY(0px) rotate(-1.5deg);
  }
  50% {
    transform: translateY(-4.5px) rotate(1.8deg);
  }
}

@keyframes ducky-shades-nod {
  0%, 100% {
    transform: translateY(0px);
  }
  50% {
    transform: translateY(-1.2px);
  }
}

@keyframes ducky-crown-hop {
  0%, 100% {
    transform: translateY(0px);
  }
  50% {
    transform: translateY(-2px);
  }
}

@keyframes ducky-breathe {
  0%, 100% {
    transform: scale(1) translateY(0px);
  }
  50% {
    transform: scale(1.035) translateY(-1.5px);
  }
}

@keyframes ducky-tilt {
  0%, 100% {
    transform: rotate(0deg) translateY(0px);
  }
  25% {
    transform: rotate(-5.5deg) translateY(-1.5px);
  }
  75% {
    transform: rotate(5deg) translateY(-1px);
  }
}

@keyframes ducky-gleam-sweep {
  0%, 68% {
    transform: translateX(0px) skewX(-22deg);
    opacity: 0;
  }
  74% {
    opacity: 0.28;
  }
  92% {
    transform: translateX(92px) skewX(-22deg);
    opacity: 0;
  }
  100% {
    transform: translateX(92px) skewX(-22deg);
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ducky-root,
  .ducky-mascot-idle,
  .ducky-mascot-connecting,
  .ducky-mascot-speaking,
  .ducky-mascot-listening,
  .ducky-mascot-thinking,
  .ducky-mascot-speaking .ducky-mascot-shades,
  .ducky-mascot-connecting .ducky-mascot-crown,
  .ducky-mascot-halo,
  .ducky-listen-ring,
  .ducky-speak-ring,
  .ducky-orbit-ring,
  .ducky-thought-bubble,
  .ducky-activity-bar::after,
  .ducky-shades-gleam,
  .ducky-status-dot,
  .ducky-pill-live,
  .ducky-pill-eq.listening .ducky-pill-eq-bar,
  .ducky-pill-thinking span,
  .ducky-viz.wave .ducky-viz-bar,
  .ducky-viz.thinking .ducky-viz-bar,
  .ducky-thinking,
  .ducky-dots span,
  .ducky-cta::after,
  .ducky-panel,
  .ducky-panel.closing,
  .ducky-msg-row,
  .ducky-run-strip,
  .ducky-suggestion-bar {
    animation: none !important;
  }
}
`;
