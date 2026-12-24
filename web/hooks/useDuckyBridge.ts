'use client';

import { useEffect, useRef } from 'react';
import { ConnectionState, type Room, RpcError } from 'livekit-client';
import type { RunSummary } from '@/lib/runner';

/** Topics the app sends to the agent. Keep in sync with agent/src/agent.py. */
export const TOPIC_EDITOR = 'ducky.editor';
export const TOPIC_EVENT = 'ducky.event';

export interface EditorSnapshot {
  problemId: string;
  title: string;
  code: string;
  cursorLine: number;
  lastRun: CompactRun | null;
}

export interface CompactRun {
  passed: number;
  total: number;
  fatalError?: string;
  failures: { input: string; expected: string; actual: string; error?: string }[];
  /** The code was edited after this run, so it no longer describes what's in the editor. */
  stale?: boolean;
}

const MAX_CODE_CHARS = 8000;
const MAX_FIELD_CHARS = 600;

function clip(text: string, max = MAX_FIELD_CHARS) {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Shrinks a run for the agent. RPC responses above 15 KB are rejected, so values are clipped. */
export function compactRun(run: RunSummary | null, stale = false): CompactRun | null {
  if (!run) return null;
  return {
    passed: run.passed,
    total: run.total,
    fatalError: run.fatalError && clip(run.fatalError),
    stale: stale || undefined,
    failures: run.results
      .filter((r) => !r.passed)
      .slice(0, 3)
      .map(({ input, expected, actual, error }) => ({
        input: clip(input),
        expected: clip(expected),
        actual: clip(actual),
        error: error && clip(error),
      })),
  };
}

export interface DuckyHandlers {
  suggestLine: (line: number, code: string) => void;
  highlightLine: (line: number, note: string) => void;
  clearMarks: () => void;
  runTests: () => Promise<RunSummary>;
  openProblem: (problemId: string) => string | null;
}

function isConnected(room: Room) {
  return room.state === ConnectionState.Connected;
}

async function send(room: Room, topic: string, data: unknown) {
  if (!isConnected(room)) return;
  try {
    await room.localParticipant.sendText(JSON.stringify(data), { topic });
  } catch (err) {
    console.warn(`[ducky] failed to send ${topic}`, err);
  }
}

/**
 * Connects the editor to the Ducky agent:
 * - streams editor snapshots (debounced) and events to the agent over text streams
 * - registers RPC methods the agent calls to act in the editor
 */
export function useDuckyBridge(
  room: Room,
  connected: boolean,
  agentConnected: boolean,
  snapshot: EditorSnapshot,
  handlers: DuckyHandlers
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  // RPC methods the agent can call.
  useEffect(() => {
    const parse = (payload: string) => {
      try {
        return JSON.parse(payload || '{}');
      } catch {
        throw new RpcError(1600, 'Invalid JSON payload');
      }
    };

    const methods: Record<string, (payload: string) => Promise<string>> = {
      'ducky.suggestLine': async (payload) => {
        const { line, code } = parse(payload);
        if (typeof code !== 'string' || !code.trim()) throw new RpcError(1601, 'code is required');
        handlersRef.current.suggestLine(Number(line) || 1, code);
        return 'shown';
      },
      'ducky.highlightLine': async (payload) => {
        const { line, note } = parse(payload);
        handlersRef.current.highlightLine(Number(line) || 1, String(note ?? ''));
        return 'highlighted';
      },
      'ducky.clearMarks': async () => {
        handlersRef.current.clearMarks();
        return 'cleared';
      },
      'ducky.runTests': async () => {
        const run = await handlersRef.current.runTests();
        return JSON.stringify(compactRun(run));
      },
      'ducky.openProblem': async (payload) => {
        const { problemId } = parse(payload);
        const title = handlersRef.current.openProblem(String(problemId));
        if (!title) throw new RpcError(1602, `Unknown problem: ${problemId}`);
        return title;
      },
    };

    for (const [name, fn] of Object.entries(methods)) {
      room.registerRpcMethod(name, (data) => fn(data.payload));
    }
    return () => {
      for (const name of Object.keys(methods)) room.unregisterRpcMethod(name);
    };
  }, [room]);

  // Debounced editor snapshots.
  const serialized = JSON.stringify({
    ...snapshot,
    code: snapshot.code.slice(0, MAX_CODE_CHARS),
  });
  const serializedRef = useRef(serialized);
  serializedRef.current = serialized;

  useEffect(() => {
    if (!connected) return;
    const t = setTimeout(() => void send(room, TOPIC_EDITOR, JSON.parse(serialized)), 600);
    return () => clearTimeout(t);
  }, [room, connected, serialized]);

  // Resend the full snapshot as soon as the agent joins, so it never starts blind.
  useEffect(() => {
    if (connected && agentConnected) {
      void send(room, TOPIC_EDITOR, JSON.parse(serializedRef.current));
    }
  }, [room, connected, agentConnected]);
}

export function sendDuckyEvent(room: Room, event: Record<string, unknown>) {
  void send(room, TOPIC_EVENT, event);
}
