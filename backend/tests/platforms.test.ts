import { describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../src/platforms';
import { parseSafeUrl } from '../src/utils/ssrf';
import type { AppError } from '../src/utils/errors';

const reg = createDefaultRegistry();
const parse = (u: string) => {
  const url = parseSafeUrl(u);
  return reg.resolve(url).parse(url);
};
const errCode = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as AppError).code; }
  return 'NO_ERROR';
};

describe('TikTokResolver', () => {
  it('normaliza vídeos', () => {
    const p = parse('https://www.tiktok.com/@some.user/video/7234567890123456789?is_from_webapp=1&sender_device=pc');
    expect(p).toMatchObject({ platform: 'tiktok', contentId: '7234567890123456789', kind: 'video', canonicalUrl: 'https://www.tiktok.com/@some.user/video/7234567890123456789' });
  });
  it('detecta links curtos que precisam de redirecionamento', () => {
    const r = reg.resolve(parseSafeUrl('https://vm.tiktok.com/ZM123/'));
    expect(r.needsRedirect(parseSafeUrl('https://vm.tiktok.com/ZM123/'))).toBe(true);
    expect(r.needsRedirect(parseSafeUrl('https://www.tiktok.com/t/ZT123/'))).toBe(true);
    expect(r.needsRedirect(parseSafeUrl('https://www.tiktok.com/@a/video/7234567890123456789'))).toBe(false);
  });
  it('recusa páginas que não são de vídeo', () => {
    expect(errCode(() => parse('https://www.tiktok.com/@someone'))).toBe('INVALID_URL');
    expect(errCode(() => parse('https://www.tiktok.com/discover'))).toBe('INVALID_URL');
    expect(errCode(() => parse('https://www.tiktok.com/@a/photo/7234567890123456789'))).toBe('CONTENT_UNAVAILABLE');
  });
});

describe('InstagramResolver', () => {
  it.each([
    ['https://www.instagram.com/reel/Cabc123xyz/?igsh=abc', 'reel', 'https://www.instagram.com/reel/Cabc123xyz/'],
    ['https://www.instagram.com/reels/Cabc123xyz/', 'reel', 'https://www.instagram.com/reel/Cabc123xyz/'],
    ['https://www.instagram.com/p/Cabc123xyz/', 'post', 'https://www.instagram.com/p/Cabc123xyz/'],
    ['https://www.instagram.com/someuser/reel/Cabc123xyz/', 'reel', 'https://www.instagram.com/reel/Cabc123xyz/'],
  ])('interpreta %s', (u, kind, canonical) => {
    expect(parse(u)).toMatchObject({ platform: 'instagram', kind, canonicalUrl: canonical });
  });
  it('Stories são reconhecidos mas recusados por exigirem autorização', () => {
    const url = parseSafeUrl('https://www.instagram.com/stories/someuser/3012345678901234567/');
    const r = reg.resolve(url);
    const link = r.parse(url);
    expect(link.kind).toBe('story');
    expect(errCode(() => r.assertAccessible(link))).toBe('LOGIN_REQUIRED');
  });
  it('recusa perfis e páginas gerais', () => {
    expect(errCode(() => parse('https://www.instagram.com/someuser/'))).toBe('INVALID_URL');
    expect(errCode(() => parse('https://www.instagram.com/explore/'))).toBe('INVALID_URL');
  });
});

describe('PlatformRegistry', () => {
  it('recusa host sem resolver', () => {
    expect(errCode(() => reg.resolve(new URL('https://example.com/')))).toBe('UNSUPPORTED_PLATFORM');
  });
});
