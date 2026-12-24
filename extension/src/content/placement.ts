export interface Position {
  right: number;
  bottom: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface PanelPlacement {
  width: number;
  right: number;
  maxHeight: number;
  height?: number;
  top?: number;
  bottom?: number;
}

export const DEFAULT_POSITION: Position = { right: 24, bottom: 24 };

const MARGIN = 12;
const GAP = 8;
const LAUNCHER = { width: 160, height: 40 };
const PANEL = { width: 368, height: 520 };

/** Keeps the launcher fully on screen. */
export function clampPosition(pos: Position, viewport: Viewport): Position {
  const maxRight = Math.max(MARGIN, viewport.width - LAUNCHER.width - MARGIN);
  const maxBottom = Math.max(MARGIN, viewport.height - LAUNCHER.height - MARGIN);
  return {
    right: Math.min(Math.max(MARGIN, pos.right), maxRight),
    bottom: Math.min(Math.max(MARGIN, pos.bottom), maxBottom),
  };
}

/**
 * Puts the panel above or below the launcher, on whichever side has more room.
 * With `fitContent` it is only as tall as it needs to be.
 */
export function placePanel(
  launcher: Position,
  viewport: Viewport,
  fitContent = false
): PanelPlacement {
  const width = Math.min(PANEL.width, viewport.width - 2 * MARGIN);
  const right = Math.max(MARGIN, Math.min(launcher.right, viewport.width - width - MARGIN));
  const roomAbove = viewport.height - launcher.bottom - LAUNCHER.height - GAP - MARGIN;
  const roomBelow = launcher.bottom - GAP - MARGIN;
  const maxHeight = Math.min(PANEL.height, Math.max(roomAbove, roomBelow));
  return {
    width,
    right,
    maxHeight,
    height: fitContent ? undefined : maxHeight,
    ...(roomAbove >= roomBelow
      ? { bottom: launcher.bottom + LAUNCHER.height + GAP }
      : { top: viewport.height - launcher.bottom + GAP }),
  };
}
