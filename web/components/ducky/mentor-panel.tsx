'use client';

import { useState } from 'react';
import { ConnectionState } from 'livekit-client';
import { MicIcon } from 'lucide-react';
import { toast } from 'sonner';
import {
  useSessionContext,
  useSessionMessages,
  useVoiceAssistant,
} from '@livekit/components-react';
import { AgentAudioVisualizerBar } from '@/components/agents-ui/agent-audio-visualizer-bar';
import { AgentChatTranscript } from '@/components/agents-ui/agent-chat-transcript';
import { AgentControlBar } from '@/components/agents-ui/agent-control-bar';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';

const STATE_LABEL: Record<string, string> = {
  connecting: 'Joining',
  'pre-connect-buffering': 'Joining',
  initializing: 'Starting',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  idle: 'Listening',
  disconnected: 'Offline',
  failed: 'Unavailable',
};

export function MentorPanel() {
  const session = useSessionContext();
  const { messages } = useSessionMessages(session);
  const { state, audioTrack } = useVoiceAssistant();
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [starting, setStarting] = useState(false);

  const handleStart = async () => {
    setStarting(true);
    try {
      await session.start();
    } catch (error) {
      console.error('[ducky] could not start the session', error);
      toast.error('Could not start the session', {
        description: error instanceof Error ? error.message : 'Check the connection and try again.',
      });
    } finally {
      setStarting(false);
    }
  };

  if (!session.isConnected) {
    const connecting = starting || session.connectionState === ConnectionState.Connecting;
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle className="text-base">Work through it out loud</EmptyTitle>
          <EmptyDescription>
            Ducky can see your code and test results. It asks questions and gives hints, and only
            gives you a line when you ask for one.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => void handleStart()} disabled={connecting}>
            {connecting ? <Spinner /> : <MicIcon />}
            {connecting ? 'Connecting' : 'Start voice session'}
          </Button>
          <p className="text-muted-foreground text-xs">Uses your microphone.</p>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-4 text-sm">
        <h2 className="font-medium">Ducky</h2>
        <span className="text-muted-foreground text-xs" role="status">
          {STATE_LABEL[state] ?? state}
        </span>
        <AgentAudioVisualizerBar
          size="icon"
          barCount={5}
          state={state}
          audioTrack={audioTrack}
          className="ml-auto"
        />
      </div>

      <div className="min-h-0 flex-1">
        <AgentChatTranscript
          agentState={state}
          messages={messages}
          className="h-full **:data-[slot=message-scroller-content]:p-4"
        />
      </div>

      <AgentControlBar
        controls={{
          leave: true,
          microphone: true,
          chat: true,
          camera: false,
          screenShare: false,
        }}
        isChatOpen={isChatOpen}
        isConnected={session.isConnected}
        onIsChatOpenChange={setIsChatOpen}
        className="rounded-none border-0 border-t drop-shadow-none"
      />
    </div>
  );
}
