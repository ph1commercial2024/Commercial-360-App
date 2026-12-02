import { describe, it, expect } from 'vitest';
import { htmlEsc, escDeep } from '../lib/html.js';

describe('document text escaping', () => {
  it('turns markup into plain text', () => {
    expect(htmlEsc('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;');
    expect(htmlEsc('Smith & Sons "A" \'B\'')).toBe('Smith &amp; Sons &quot;A&quot; &#39;B&#39;');
    expect(htmlEsc(null)).toBe('');
  });
  it('escapes nested strings and leaves numbers, booleans and null alone', () => {
    const out = escDeep({ name: '<b>X</b>', slot: 2, ok: true, none: null, items: [{ d: 'a<b' }], ptd: { dp: '20' } });
    expect(out).toEqual({ name: '&lt;b&gt;X&lt;/b&gt;', slot: 2, ok: true, none: null, items: [{ d: 'a&lt;b' }], ptd: { dp: '20' } });
  });
  it('does not change the original object', () => {
    const src = { name: '<x>' };
    escDeep(src);
    expect(src.name).toBe('<x>');
  });
});
