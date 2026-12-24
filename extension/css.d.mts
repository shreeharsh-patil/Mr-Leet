import type { Plugin } from 'esbuild';

export function adaptForShadowRoot(css: string): string;
export function buildCss(): string;
export function uiCssPlugin(distDir: string): Plugin;
