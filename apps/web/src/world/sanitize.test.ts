// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isBlankHtml, sanitizeHtml } from './sanitize';

describe('sanitizeHtml', () => {
  it('keeps ordinary content', () => {
    expect(sanitizeHtml('<p>hello <strong>world</strong></p>')).toContain('hello');
    expect(sanitizeHtml('<p>hello <strong>world</strong></p>')).toContain('world');
  });

  it('strips scripts and event handlers', () => {
    const out = sanitizeHtml('<p onclick="alert(1)">x<script>alert(2)</script></p>');
    expect(out).not.toContain('onclick');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('alert');
  });

  it('strips iframes, objects, embeds, svg and math', () => {
    const out = sanitizeHtml(
      '<iframe src="https://evil"></iframe><object data="x"></object><svg onload="x"></svg><math><mi>x</mi></math>',
    );
    expect(out).not.toContain('iframe');
    expect(out).not.toContain('object');
    expect(out).not.toContain('svg');
    expect(out).not.toContain('math');
  });

  it('strips dangerous URL schemes', () => {
    const out = sanitizeHtml('<a href="javascript:alert(1)">x</a><a href="data:text/html,x">y</a>');
    expect(out).not.toContain('javascript:');
    expect(out).not.toContain('data:');
  });

  it('keeps safe http/https/mailto links and forces new-tab', () => {
    const out = sanitizeHtml('<a href="https://example.com">x</a>');
    expect(out).toContain('https://example.com');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it('keeps images with safe src', () => {
    const out = sanitizeHtml('<img src="https://example.com/a.png" alt="pic">');
    expect(out).toContain('https://example.com/a.png');
    expect(out).not.toContain('onerror');
  });

  it('returns empty string for blank input', () => {
    expect(sanitizeHtml('')).toBe('');
  });
});

describe('isBlankHtml', () => {
  it('treats empty and tag-only content as blank', () => {
    expect(isBlankHtml(null)).toBe(true);
    expect(isBlankHtml(undefined)).toBe(true);
    expect(isBlankHtml('')).toBe(true);
    expect(isBlankHtml('<p></p><br>')).toBe(true);
  });

  it('treats real text as not blank', () => {
    expect(isBlankHtml('<p>hello</p>')).toBe(false);
  });
});
