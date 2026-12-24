import type { SessionViewState } from './types';

const STATE_LABEL: Record<string, string> = {
  disconnected: 'Offline',
  connecting: 'Connecting',
  initializing: 'Starting',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  idle: 'Listening',
};

export function sessionLabel(session: SessionViewState): string {
  if (session.connecting) return STATE_LABEL.connecting;
  if (!session.connected) return STATE_LABEL.disconnected;
  if (session.micMuted && session.agentState !== 'speaking' && session.agentState !== 'thinking') {
    return 'Muted';
  }
  return STATE_LABEL[session.agentState] ?? session.agentState;
}
