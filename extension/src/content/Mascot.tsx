import React from 'react';
import type { AgentState } from '../shared/types';

interface MascotProps {
  size?: number;
  agentState?: AgentState;
  className?: string;
  showHalo?: boolean;
}

/**
 * Animated golden-yellow mascot wearing matte-black sunglasses.
 * Displays distinct motion and visual cues for idle, connecting, listening,
 * thinking (rising thought bubbles + head tilt), and speaking states.
 */
export function Mascot({
  size = 56,
  agentState = 'disconnected',
  className,
  showHalo = false,
}: MascotProps) {
  const uid = React.useId().replace(/:/g, '');
  const stateClass =
    agentState === 'speaking'
      ? 'ducky-mascot-speaking'
      : agentState === 'listening' || agentState === 'idle'
        ? 'ducky-mascot-listening'
        : agentState === 'thinking'
          ? 'ducky-mascot-thinking'
          : agentState === 'connecting' || agentState === 'initializing'
            ? 'ducky-mascot-connecting'
            : 'ducky-mascot-idle';

  const isListening = agentState === 'listening' || agentState === 'idle';
  const isThinking = agentState === 'thinking';
  const isConnecting = agentState === 'connecting' || agentState === 'initializing';
  const isSpeaking = agentState === 'speaking';

  return (
    <div
      className={['ducky-mascot-wrap', stateClass, className].filter(Boolean).join(' ')}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {showHalo && <span className={`ducky-mascot-halo ${agentState}`} />}
      {showHalo && isListening && (
        <>
          <span className="ducky-listen-ring ring-1" />
          <span className="ducky-listen-ring ring-2" />
        </>
      )}
      {showHalo && isConnecting && <span className="ducky-orbit-ring" />}
      {showHalo && isSpeaking && <span className="ducky-speak-ring" />}
      {isThinking && (
        <span className="ducky-thought-cluster">
          <span className="ducky-thought-bubble b1" />
          <span className="ducky-thought-bubble b2" />
          <span className="ducky-thought-bubble b3" />
        </span>
      )}

      <svg
        width={size}
        height={size}
        viewBox="0 0 80 86"
        fill="none"
        className="ducky-mascot-svg"
      >
        <defs>
          <radialGradient id={`headGrad-${uid}`} cx="36%" cy="30%" r="72%">
            <stop offset="0%" stopColor="#FFE15C" />
            <stop offset="55%" stopColor="#F5BD14" />
            <stop offset="100%" stopColor="#C98600" />
          </radialGradient>
          <radialGradient id={`bodyGrad-${uid}`} cx="38%" cy="32%" r="75%">
            <stop offset="0%" stopColor="#FFE055" />
            <stop offset="52%" stopColor="#F3B80C" />
            <stop offset="100%" stopColor="#C47E00" />
          </radialGradient>
          <linearGradient id={`shadesGrad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2A2A30" />
            <stop offset="45%" stopColor="#141418" />
            <stop offset="100%" stopColor="#09090B" />
          </linearGradient>
          <clipPath id={`lensClip-${uid}`}>
            <path d="M19.2 38.6C19.2 36.9 20.6 35.8 22.8 35.8H35.5C37.2 35.8 38.4 36.9 38.2 38.8L37.4 45.2C37 48.6 34.4 51 30.8 51H26.2C22.4 51 19.7 48.5 19.4 44.8L19.2 38.6Z" />
            <path d="M60.8 38.6C60.8 36.9 59.4 35.8 57.2 35.8H44.5C42.8 35.8 41.6 36.9 41.8 38.8L42.6 45.2C43 48.6 45.6 51 49.2 51H53.8C57.6 51 60.3 48.5 60.6 44.8L60.8 38.6Z" />
          </clipPath>
          <filter id={`plushShadow-${uid}`} x="-20%" y="-15%" width="140%" height="145%">
            <feDropShadow dx="0" dy="4" stdDeviation="3.5" floodColor="#000000" floodOpacity="0.48" />
          </filter>
        </defs>

        <g filter={`url(#plushShadow-${uid})`}>
          {/* Rounded-diamond plush body */}
          <path
            d="M40 24C43.2 24 46.2 25.3 48.5 27.6L64.8 43.9C68.9 48 68.9 54.6 64.8 58.7L47.5 76C43.4 80.1 36.6 80.1 32.5 76L15.2 58.7C11.1 54.6 11.1 48 15.2 43.9L31.5 27.6C33.8 25.3 36.8 24 40 24Z"
            fill={`url(#bodyGrad-${uid})`}
          />
          {/* Top spherical crown / head */}
          <g className="ducky-mascot-crown">
            <circle cx="40" cy="14.5" r="10.8" fill={`url(#headGrad-${uid})`} />
            <ellipse cx="36.5" cy="10.8" rx="4.2" ry="2.4" fill="#FFF3B0" opacity="0.45" />
          </g>

          {/* Cool matte-black wraparound sunglasses */}
          <g className="ducky-mascot-shades">
            <path d="M16 39.5L21 40.5V43.5L15.2 42.2Z" fill="#18181B" />
            <path d="M64 39.5L59 40.5V43.5L64.8 42.2Z" fill="#18181B" />
            <path
              d="M19.2 38.6C19.2 36.9 20.6 35.8 22.8 35.8H35.5C37.2 35.8 38.4 36.9 38.2 38.8L37.4 45.2C37 48.6 34.4 51 30.8 51H26.2C22.4 51 19.7 48.5 19.4 44.8L19.2 38.6Z"
              fill={`url(#shadesGrad-${uid})`}
            />
            <path
              d="M60.8 38.6C60.8 36.9 59.4 35.8 57.2 35.8H44.5C42.8 35.8 41.6 36.9 41.8 38.8L42.6 45.2C43 48.6 45.6 51 49.2 51H53.8C57.6 51 60.3 48.5 60.6 44.8L60.8 38.6Z"
              fill={`url(#shadesGrad-${uid})`}
            />
            <path d="M34 36.2H46L45.3 39.8C43.2 39.1 36.8 39.1 34.7 39.8L34 36.2Z" fill="#141418" />

            {/* Static lens sheen + animated gleam */}
            <g clipPath={`url(#lensClip-${uid})`}>
              <path d="M22.5 38.2L27.5 38.2L24 46.8H21.2L22.5 38.2Z" fill="#FFFFFF" opacity="0.11" />
              <path d="M45 38.2L50 38.2L46.5 46.8H43.7L45 38.2Z" fill="#FFFFFF" opacity="0.11" />
              <rect
                className="ducky-shades-gleam"
                x="-10"
                y="32"
                width="10"
                height="24"
                transform="skewX(-22)"
                fill="#FFFFFF"
                opacity="0.22"
              />
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}
