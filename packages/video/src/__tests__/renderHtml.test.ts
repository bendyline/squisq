import { describe, it, expect } from 'vitest';
import type { Doc } from '@bendyline/squisq/schemas';
import { resolveTheme } from '@bendyline/squisq/schemas';
import { isResourceUrlAllowed } from '@bendyline/squisq/markdown';
import { generateRenderHtml } from '../renderHtml.js';

function minimalDoc(): Doc {
  return {
    articleId: 'test-doc',
    duration: 0,
    blocks: [],
    audio: { segments: [] },
  };
}

const PLAYER_STUB = 'window.SquisqPlayer = { mount: function(){} };';

describe('generateRenderHtml', () => {
  it('produces a self-contained HTML document mounting the player', () => {
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB });
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('id="squisq-root"');
    expect(html).toContain(PLAYER_STUB);
    expect(html).toContain('var root = document.getElementById("squisq-root")');
    expect(html).toContain('SquisqPlayer.mount');
    expect(html).toContain('renderMode: true');
    expect(html).not.toContain('window.seekTo');
    expect(html).not.toContain('window.getDuration');
  });

  it('mounts the slideshow rendition by default (no dashboard option line)', () => {
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB });
    expect(html).toContain('mode: "slideshow"');
    expect(html).not.toContain('dashboard:');
  });

  it('mounts the dashboard rendition with its option object when requested', () => {
    const html = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      displayMode: 'dashboard',
      dashboard: { layout: 'grid-2x2', title: false, documentTitle: 'Fleet Report' },
    });
    expect(html).toContain('mode: "dashboard"');
    expect(html).toContain('"layout":"grid-2x2"');
    expect(html).toContain('"title":false');
    expect(html).toContain('"documentTitle":"Fleet Report"');
  });

  it('emits an empty dashboard option object when none is supplied', () => {
    const html = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      displayMode: 'dashboard',
    });
    expect(html).toContain('mode: "dashboard"');
    expect(html).toContain('dashboard: {}');
  });

  it('applies the requested viewport dimensions', () => {
    const html = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      width: 800,
      height: 600,
    });
    expect(html).toContain('width:800px');
    expect(html).toContain('height:600px');
  });

  it('defaults to 1920x1080 when no dimensions are given', () => {
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB });
    expect(html).toContain('width:1920px');
    expect(html).toContain('height:1080px');
  });

  it('embeds images as base64 data URIs keyed by path', () => {
    const images = new Map<string, ArrayBuffer>([['hero.png', new Uint8Array([1, 2, 3]).buffer]]);
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB, images });
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('hero.png');
  });

  it.each([
    ['clip.mov', 'video/mp4'],
    ['clip.M4V', 'video/mp4'],
    ['clip.ogv', 'video/ogg'],
    ['song.m4a', 'audio/mp4'],
    ['song.aac', 'audio/aac'],
    ['song.flac', 'audio/flac'],
    ['song.opus', 'audio/ogg'],
    ['song.oga', 'audio/ogg'],
    ['clip.mp4#t=2', 'video/mp4'],
    ['clip.webm?v=2.1', 'video/webm'],
  ])('embeds %s under a media type the player accepts', (path, mimeType) => {
    const images = new Map([[path, new Uint8Array([1, 2, 3]).buffer]]);
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB, images });
    const dataUrl = html.match(/data:[^"\\]+/)?.[0] ?? '';
    expect(dataUrl).toBe(`data:${mimeType};base64,AQID`);
    expect(isResourceUrlAllowed(dataUrl)).toBe(true);
  });

  // The encoder builds the binary string in 32 KiB chunks rather than one byte
  // at a time (per-byte rope allocation was ~6-9x slower at 8-32 MB). Chunking
  // must not corrupt bytes at a chunk boundary or drop a partial final chunk.
  it('base64-encodes payloads spanning chunk boundaries byte-exactly', () => {
    // Deliberately not a multiple of the 32 KiB chunk size, so the last chunk
    // is partial. All 256 byte values appear, including NUL and high bytes.
    const size = 0x8000 * 2 + 1234;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) bytes[i] = i % 256;

    const images = new Map<string, ArrayBuffer>([['big.png', bytes.buffer]]);
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB, images });

    const match = html.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/);
    expect(match).not.toBeNull();

    const decoded = Uint8Array.from(atob(match![1]), (c) => c.charCodeAt(0));
    expect(decoded.length).toBe(size);
    expect(Array.from(decoded)).toEqual(Array.from(bytes));
  });

  it('passes a null audio map when no audio is supplied', () => {
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB });
    expect(html).toContain('var audio = null;');
  });

  it('runs its last script when the text mentions a comment and a script', () => {
    const doc = minimalDoc();
    doc.frontmatter = { title: 'Open <!-- and then <script> it' };
    const html = generateRenderHtml(doc, { playerScript: PLAYER_STUB });
    // Inside a script element, `<!--` and then `<script` hides the closing tag.
    expect(html).not.toMatch(/<!--/);
    expect(html.match(/<script/g)).toHaveLength(html.match(/<\/script>/g)!.length);
    const literal = /var doc = JSON\.parse\((".*")\);/.exec(html)![1];
    expect(JSON.parse(JSON.parse(literal) as string)).toEqual(doc);
  });

  it('neutralizes embedded </script> sequences in the player bundle', () => {
    const malicious = 'console.log("</script><script>alert(1)</script>");';
    const html = generateRenderHtml(minimalDoc(), { playerScript: malicious });
    // The raw closing tag must not appear verbatim inside the inlined script.
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).toContain('\\u003c/script>');
  });

  it('includes the caption style only when requested', () => {
    const withCaptions = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      captionStyle: 'social',
    });
    expect(withCaptions).toContain('captionStyle');
    expect(withCaptions).toContain('social');

    const withoutCaptions = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB });
    expect(withoutCaptions).not.toContain('captionStyle');
  });

  it('threads the animation policy to the standalone player', () => {
    const disabled = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      animationsEnabled: false,
    });
    expect(disabled).toContain('animationsEnabled: false');

    const defaults = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB });
    expect(defaults).toContain('animationsEnabled: true');
  });

  it('threads explicit theme and PIP settings to the standalone capture player', () => {
    const html = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      theme: resolveTheme('tech-dark'),
      videoPresentation: 'picture-in-picture',
      pipSize: 'large',
      pipShape: 'wide',
      pipPosition: 'bottom-right',
    });

    expect(html).toContain('theme: {"schemaVersion":"1","id":"tech-dark"');
    expect(html).toContain('videoPresentation: "picture-in-picture"');
    expect(html).toContain('pipSize: "large"');
    expect(html).toContain('pipShape: "wide"');
    expect(html).toContain('pipPosition: "bottom-right"');
  });
});

describe('generateRenderHtml viewport', () => {
  it('always pins the mount viewport to the export dimensions', () => {
    const portrait = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      width: 1080,
      height: 1920,
    });
    expect(portrait).toContain('viewport: {"width":1080,"height":1920}');
    const defaults = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB });
    expect(defaults).toContain('viewport: {"width":1920,"height":1080}');
  });
});

describe('generateRenderHtml motion', () => {
  it('forwards a motion profile to the mount and omits the line when unset', () => {
    const vibrant = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      motion: 'vibrant',
    });
    expect(vibrant).toContain('motion: "vibrant"');
    const spec = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      motion: { profile: 'documentary', countUp: false },
    });
    expect(spec).toContain('motion: {"profile":"documentary","countUp":false}');
    expect(generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB })).not.toContain(
      'motion:',
    );
  });
});

describe('generateRenderHtml fonts', () => {
  const bytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1, 2, 3]).buffer;

  it('embeds each face as a @font-face rule with a data URL and loads it before mounting', () => {
    const html = generateRenderHtml(minimalDoc(), {
      playerScript: PLAYER_STUB,
      fonts: [
        { family: 'DM Sans', data: bytes, weight: '100 1000', unicodeRange: 'U+0000-00FF, U+2122' },
        { family: 'DM Sans', data: bytes, style: 'italic', format: 'truetype', weight: 700 },
      ],
    });
    const data = `data:font/woff2;base64,${btoa('wOF2\x01\x02\x03')}`;
    expect(html).toContain(
      `@font-face{font-family:"DM Sans";src:url(${data}) format("woff2");font-weight:100 1000;font-style:normal;font-display:block;unicode-range:U+0000-00FF, U+2122}`,
    );
    expect(html).toContain(
      'format("truetype");font-weight:700;font-style:italic;font-display:block}',
    );
    expect(html).toContain('data:font/ttf;base64,');
    const load = html.indexOf('document.fonts.forEach');
    expect(load).toBeGreaterThan(-1);
    expect(load).toBeLessThan(html.indexOf('SquisqPlayer.mount(root'));
  });

  it('adds nothing when no fonts are supplied', () => {
    const html = generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB, fonts: [] });
    expect(html).toBe(generateRenderHtml(minimalDoc(), { playerScript: PLAYER_STUB }));
    expect(html).not.toContain('@font-face');
    expect(html).not.toContain('document.fonts');
  });

  it('rejects values that could break out of the rule', () => {
    const render = (face: Record<string, unknown>) =>
      generateRenderHtml(minimalDoc(), {
        playerScript: PLAYER_STUB,
        fonts: [{ family: 'DM Sans', data: bytes, ...face }],
      });
    expect(() => render({ family: 'Evil"}body{display:none' })).toThrow(/font family/);
    expect(() => render({ weight: '400;src:url(x)' })).toThrow(/font weight/);
    expect(() => render({ unicodeRange: 'U+0000-00FF}' })).toThrow(/unicode-range/);
    expect(() => render({ style: 'oblique' })).toThrow(/font style/);
    expect(() => render({ format: 'svg' })).toThrow(/font format/);
  });
});
