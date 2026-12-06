import { Errors } from '../utils/errors';
import { classifyCommonExtractionError } from './classify';
import type { ParsedLink, PlatformResolver } from './types';

const SHORT_HOSTS = new Set(['vm.tiktok.com', 'vt.tiktok.com']);

export class TikTokResolver implements PlatformResolver {
  readonly platform = 'tiktok' as const;
  readonly displayName = 'TikTok';

  matches(url: URL): boolean {
    const h = url.hostname.toLowerCase();
    return h === 'tiktok.com' || h.endsWith('.tiktok.com');
  }

  needsRedirect(url: URL): boolean {
    const h = url.hostname.toLowerCase();
    return SHORT_HOSTS.has(h) || /^\/t\/[A-Za-z0-9]+\/?$/.test(url.pathname);
  }

  parse(url: URL): ParsedLink {
    const m = url.pathname.match(/^\/@([A-Za-z0-9._-]{1,64})\/video\/(\d{6,25})\/?$/);
    if (m) {
      const [, user, id] = m as unknown as [string, string, string];
      return {
        platform: 'tiktok',
        contentId: id,
        kind: 'video',
        canonicalUrl: `https://www.tiktok.com/@${user}/video/${id}`,
      };
    }
    if (/^\/@[^/]+\/photo\/\d+/.test(url.pathname)) {
      throw Errors.unavailable('publicação de fotos do TikTok não é vídeo');
    }
    const v = url.pathname.match(/^\/(?:v|embed\/v2)\/(\d{6,25})(?:\.html)?\/?$/);
    if (v) {
      const id = v[1] as string;
      return { platform: 'tiktok', contentId: id, kind: 'video', canonicalUrl: `https://www.tiktok.com/embed/v2/${id}` };
    }
    throw Errors.invalidUrl('o link do TikTok não aponta para um vídeo');
  }

  assertAccessible(): void {
    // Vídeos públicos do TikTok não exigem checagem prévia.
  }

  classifyExtractionError(stderr: string) {
    return classifyCommonExtractionError(stderr);
  }
}
