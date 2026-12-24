import { loadExtensionSettings } from '../shared/storage';
import { DEFAULT_ASSISTANT_NAME } from '../shared/types';

const btn = document.getElementById('grant-btn') as HTMLButtonElement | null;
const statusEl = document.getElementById('status');
const descEl = document.querySelector('p');

let mentorName = DEFAULT_ASSISTANT_NAME;

function setStatus(text: string, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.dataset.error = String(isError);
}

async function applyMentorName() {
  const settings = await loadExtensionSettings();
  mentorName = settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
  if (descEl) {
    descEl.textContent = `${mentorName} needs your microphone to talk with you while you work on a problem.`;
  }
}

async function requestMic() {
  if (btn) btn.disabled = true;
  setStatus('Waiting for the browser prompt…');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    setStatus(`Microphone allowed. Connecting ${mentorName}…`);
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
      ? 'The microphone is blocked for this extension. Allow it from the icon in the address bar or in chrome://settings/content/microphone, then try again.'
      : err instanceof Error
        ? err.message
        : 'The request was dismissed. Try again when you are ready.';
    setStatus(msg, true);
    if (btn) btn.disabled = false;
  }
}

btn?.addEventListener('click', () => {
  void requestMic();
});

document.documentElement.classList.toggle(
  'dark',
  window.matchMedia('(prefers-color-scheme: dark)').matches
);

// Load mentor name then prompt immediately so the user gets the browser prompt in 1 step.
void applyMentorName().finally(() => {
  void requestMic();
});
