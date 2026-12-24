import { describe, expect, it } from 'vitest';
import { clampPosition, placePanel } from '../src/content/placement';

const viewports = [
  { width: 1280, height: 800 },
  { width: 700, height: 500 },
  { width: 360, height: 640 },
];

describe('widget placement', () => {
  it('keeps the panel on screen and off the launcher wherever it is dragged', () => {
    for (const viewport of viewports) {
      for (let right = -50; right <= viewport.width + 50; right += 37) {
        for (let y = -50; y <= viewport.height + 50; y += 37) {
          const launcher = clampPosition({ right, bottom: y }, viewport);
          const panel = placePanel(launcher, viewport);
          const bottom = panel.bottom ?? viewport.height - panel.top! - panel.maxHeight;
          expect(panel.maxHeight).toBeGreaterThan(150);
          expect(panel.right).toBeGreaterThanOrEqual(0);
          expect(panel.right + panel.width).toBeLessThanOrEqual(viewport.width);
          expect(bottom).toBeGreaterThanOrEqual(0);
          expect(bottom + panel.maxHeight).toBeLessThanOrEqual(viewport.height);
          const above = bottom >= launcher.bottom + 40;
          const below = bottom + panel.maxHeight <= launcher.bottom;
          expect(above || below).toBe(true);
        }
      }
    }
  });
});
