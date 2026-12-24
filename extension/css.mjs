import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = import.meta.dirname;
const cliDir = path.dirname(
  createRequire(import.meta.url).resolve('@tailwindcss/cli/package.json')
);

/**
 * Adapts Tailwind's output to the widget's shadow root, which breaks two of its assumptions:
 * - browsers ignore @property inside shadow trees, so the defaults that borders, shadows and
 *   transforms rely on have to be declared as ordinary custom properties
 * - rem follows the host page's <html> font size, which LeetCode controls, not us
 */
export function adaptForShadowRoot(css) {
  const defaults = [...css.matchAll(/@property\s+(--[\w-]+)\s*\{([^}]*)\}/g)].map(
    ([, name, body]) => {
      const initial = body.match(/initial-value:\s*([^;}]+)/)?.[1].trim();
      return `${name}:${initial ?? 'initial'};`;
    }
  );
  const layer = `@layer properties{*,::before,::after,::backdrop{${defaults.join('')}}}`;
  return `${css}\n${layer}`.replace(
    /(-?(?:\d+\.\d+|\.\d+|\d+))rem\b/g,
    (_, n) => `${Number((Number(n) * 16).toFixed(4))}px`
  );
}

/** Compiles src/styles/ui.css with the classes used across the extension. */
export function buildCss() {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ducky-css-'));
  const outFile = path.join(outDir, 'ui.css');
  try {
    execFileSync(
      process.execPath,
      [path.join(cliDir, 'dist/index.mjs'), '-i', 'src/styles/ui.css', '-o', outFile, '--minify'],
      { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] }
    );
    return fs.readFileSync(outFile, 'utf8');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

/** Serves the stylesheet to the content script as text, and to extension pages as dist/ui.css. */
export function uiCssPlugin(distDir) {
  return {
    name: 'ui-css',
    setup(build) {
      build.onResolve({ filter: /^virtual:ui\.css$/ }, () => ({
        path: 'ui.css',
        namespace: 'ui-css',
      }));
      build.onLoad({ filter: /.*/, namespace: 'ui-css' }, () => {
        const css = buildCss();
        fs.writeFileSync(path.join(distDir, 'ui.css'), css);
        const src = path.join(root, 'src');
        const dirs = fs
          .readdirSync(src, { withFileTypes: true, recursive: true })
          .filter((e) => e.isDirectory())
          .map((e) => path.join(e.parentPath, e.name));
        const files = fs
          .readdirSync(src, { withFileTypes: true, recursive: true })
          .filter((e) => e.isFile())
          .map((e) => path.join(e.parentPath, e.name));
        return {
          contents: adaptForShadowRoot(css),
          loader: 'text',
          watchDirs: [src, ...dirs],
          watchFiles: files,
        };
      });
    },
  };
}
