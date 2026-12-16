'use client';

import { useState } from 'react';
import {
  useSessionContext,
  useSessionMessages,
  useVoiceAssistant,
} from '@livekit/components-react';
import { AgentAudioVisualizerBar } from '@/components/agents-ui/agent-audio-visualizer-bar';
import { AgentChatTranscript } from '@/components/agents-ui/agent-chat-transcript';
import { AgentControlBar } from '@/components/agents-ui/agent-control-bar';
import { Button } from '@/components/ui/button';

const STATE_LABEL: Record<string, string> = {
  connecting: 'Joining…',
  initializing: 'Waking up…',
  listening: 'Listening',
  thinking: 'Thinking…',
  speaking: 'Speaking',
  idle: 'Listening',
  disconnected: 'Offline',
};

export function MentorPanel() {
  const session = useSessionContext();
  const { messages } = useSessionMessages(session);
  const { state, audioTrack } = useVoiceAssistant();
  const [isChatOpen, setIsChatOpen] = useState(false);

  if (!session.isConnected) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <div className="text-6xl" aria-hidden>
          🦆
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold">Meet Ducky</h2>
          <p className="text-muted-foreground max-w-64 text-sm leading-6">
            Your senior dev on a voice call. Ducky explains the problem, watches your code and
            nudges you along without spoiling the answer.
          </p>
        </div>
        <Button
          size="lg"
          onClick={() => session.start()}
          className="w-56 rounded-full font-mono text-xs font-bold tracking-wider uppercase"
        >
          Talk to Ducky
        </Button>
        <p className="text-muted-foreground text-xs">
          Say “just tell me the line” when you’re stuck.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-border flex items-center gap-3 border-b px-4 py-3">
        <span className="text-2xl" aria-hidden>
          🦆
        </span>
        <div className="flex-1">
          <div className="text-sm font-semibold">Ducky</div>
          <div className="text-muted-foreground text-xs">{STATE_LABEL[state] ?? state}</div>
        </div>
        <AgentAudioVisualizerBar
          size="icon"
          barCount={5}
          state={state}
          audioTrack={audioTrack}
          className="h-8 w-16 *:min-h-1 *:w-1.5"
        />
      </div>

      <div className="min-h-0 flex-1">
        <AgentChatTranscript
          agentState={state}
          messages={messages}
          className="h-full **:data-[slot=message-scroller-content]:p-4"
        />
      </div>

      <div className="border-border border-t p-3">
        <AgentControlBar
          variant="livekit"
          controls={{
            leave: true,
            microphone: true,
            chat: true,
            camera: false,
            screenShare: false,
          }}
          isChatOpen={isChatOpen}
          isConnected={session.isConnected}
          onDisconnect={session.end}
          onIsChatOpenChange={setIsChatOpen}
        />
      </div>
    </div>
  );
}
