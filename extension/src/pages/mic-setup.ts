import { loadExtensionSettings } from '../shared/storage';
import { DEFAULT_ASSISTANT_NAME } from '../shared/types';

const btn = document.getElementById('grant-btn') as HTMLButtonElement | null;
const statusEl = document.getElementById('status');
const headingEl = document.querySelector('h1');
const descEl = document.querySelector('p');

let mentorName = DEFAULT_ASSISTANT_NAME;

function setStatus(text: string, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.className = isError ? 'status error' : 'status';
}

async function applyMentorName() {
  const settings = await loadExtensionSettings();
  mentorName = settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
  document.title = `${mentorName} — Microphone Setup`;
  if (headingEl) headingEl.textContent = `Enable Microphone for ${mentorName}`;
  if (descEl) {
    descEl.textContent = `Allow microphone access once so ${mentorName} can talk with you while you solve LeetCode problems.`;
  }
}

async function requestMic() {
  if (btn) btn.disabled = true;
  setStatus('Waiting for browser permission prompt…');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    setStatus(`Microphone allowed! Connecting ${mentorName}…`);
    await chrome.runtime.sendMessage({ type: 'MIC_PERMISSION_GRANTED' });
    window.setTimeout(() => window.close(), 350);
  } catch (err) {
    let blockedInSettings = false;
    try {
      const perm = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      blockedInSettings = perm.state === 'denied';
    } catch {
      // Ignore Permissions API errors.
    }
    const msg = blockedInSettings
      ? 'Microphone is blocked in browser settings. Click the lock/mic icon in the address bar (or open chrome://settings/content/microphone) to allow it, then click Allow Microphone.'
      : err instanceof Error
        ? err.message
        : 'Microphone permission was dismissed. Click Allow Microphone to try again.';
    setStatus(msg, true);
    if (btn) btn.disabled = false;
  }
}

btn?.addEventListener('click', () => {
  void requestMic();
});

// Load mentor name then prompt immediately so the user gets the browser prompt in 1 step.
void applyMentorName().finally(() => {
  void requestMic();
});
