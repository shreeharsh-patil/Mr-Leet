import { describe, expect, it } from 'vitest';
import { adaptForShadowRoot } from '../css.mjs';

describe('adaptForShadowRoot', () => {
  it('declares @property defaults that shadow trees would otherwise ignore', () => {
    const css = adaptForShadowRoot(
      '@property --tw-border-style{syntax:"*";inherits:false;initial-value:solid}@property --tw-ring{syntax:"*";inherits:false}'
    );
    expect(css).toContain('--tw-border-style:solid;');
    expect(css).toContain('--tw-ring:initial;');
  });

  it('converts rem to px so the host page font size has no effect', () => {
    expect(adaptForShadowRoot('a{margin:-.5rem;width:1.25rem}')).toContain(
      'a{margin:-8px;width:20px}'
    );
  });
});
