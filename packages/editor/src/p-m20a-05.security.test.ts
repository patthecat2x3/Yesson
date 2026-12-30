import katex from 'katex';
import { describe, expect, it, vi } from 'vitest';
import { docToStandaloneHtml, sanitizeCssBackground } from './html-export.js';
import { MAX_EQUATION_LATEX_LENGTH, renderLatexToHtml } from './extensions/inline-equation.js';

describe('P-M20A-05 (BUG-041): KaTeX Fallback Escaping & HTML Export Hardening', () => {
  it('HTML-escapes fallback text when katex.renderToString throws a non-ParseError', () => {
    const spy = vi.spyOn(katex, 'renderToString').mockImplementationOnce(() => {
      throw new Error('Unexpected KaTeX internal error');
    });
    try {
      const payload = '<img src=x onerror="alert(1)"><script>evil()</script>';
      const html = renderLatexToHtml(payload, false);
      expect(html).not.toContain('<img');
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
      expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');
    } finally {
      spy.mockRestore();
    }
  });

  it('caps oversized equation input length to MAX_EQUATION_LATEX_LENGTH', () => {
    const spy = vi.spyOn(katex, 'renderToString').mockImplementationOnce((input) => {
      expect(input.length).toBeLessThanOrEqual(MAX_EQUATION_LATEX_LENGTH);
      return '<span>ok</span>';
    });
    try {
      const huge = 'x+'.repeat(MAX_EQUATION_LATEX_LENGTH);
      expect(renderLatexToHtml(huge, true)).toBe('<span>ok</span>');
    } finally {
      spy.mockRestore();
    }
  });

  it('blocks data:image/svg+xml, protocol-relative // URLs, and cover CSS injection in docToStandaloneHtml', () => {
    const { html } = docToStandaloneHtml(
      {
        type: 'doc',
        content: [
          {
            type: 'imageBlock',
            attrs: {
              src: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
              caption: 'bad svg',
            },
          },
          {
            type: 'imageBlock',
            attrs: {
              src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB',
              caption: 'good png',
            },
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: 'protocol relative',
                marks: [{ type: 'link', attrs: { href: '//evil.example/phish' } }],
              },
            ],
          },
        ],
      },
      {
        title: 'Security Export',
        cover: {
          type: 'color',
          value: 'red; background-image: url(https://evil.example/exfil)',
        },
      },
    );

    expect(html).not.toContain('data:image/svg+xml');
    expect(html).toContain('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB');
    expect(html).not.toContain('href="//evil.example/phish"');
    expect(html).not.toContain('evil.example/exfil');
    expect(html).toContain('style="background: #f1f1ef;"');
  });

  it('allows safe hex colors and gradients while rejecting CSS injection in sanitizeCssBackground', () => {
    expect(sanitizeCssBackground('#2383e2')).toBe('#2383e2');
    expect(sanitizeCssBackground('linear-gradient(135deg, #667eea 0%, #764ba2 100%)')).toBe(
      'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
    );
    expect(sanitizeCssBackground('red; width: 0')).toBe('#f1f1ef');
    expect(sanitizeCssBackground('url(https://evil.example/x.png)')).toBe('#f1f1ef');
    expect(sanitizeCssBackground('expression(alert(1))')).toBe('#f1f1ef');
  });
});
