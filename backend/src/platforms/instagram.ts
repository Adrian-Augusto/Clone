import { Errors } from '../utils/errors';
import { classifyCommonExtractionError } from './classify';
import type { ParsedLink, PlatformResolver } from './types';

export class InstagramResolver implements PlatformResolver {
  readonly platform = 'instagram' as const;
  readonly displayName = 'Instagram';

  matches(url: URL): boolean {
    const h = url.hostname.toLowerCase();
    return h === 'instagram.com' || h.endsWith('.instagram.com') || h === 'instagr.am' || h.endsWith('.instagr.am');
  }

  needsRedirect(url: URL): boolean {
    return /^\/share\//.test(url.pathname) || url.hostname.toLowerCase().endsWith('instagr.am');
  }

  parse(url: URL): ParsedLink {
    const story = url.pathname.match(/^\/stories\/([A-Za-z0-9._]{1,64})\/(\d{5,25})\/?$/);
    if (story) {
      const [, user, id] = story as unknown as [string, string, string];
      return {
        platform: 'instagram',
        contentId: id,
        kind: 'story',
        canonicalUrl: `https://www.instagram.com/stories/${user}/${id}/`,
      };
    }
    // /reel/CODE, /reels/CODE, /p/CODE, /tv/CODE, também com /usuario/ na frente
    const m = url.pathname.match(/^(?:\/[A-Za-z0-9._]{1,64})?\/(reel|reels|p|tv)\/([A-Za-z0-9_-]{5,30})\/?$/);
    if (!m) throw Errors.invalidUrl('o link do Instagram não aponta para um Reel, post ou vídeo');
    const [, type, code] = m as unknown as [string, string, string];
    const kind = type === 'p' ? 'post' : 'reel';
    const path = type === 'p' ? 'p' : type === 'tv' ? 'tv' : 'reel';
    return {
      platform: 'instagram',
      contentId: code,
      kind,
      canonicalUrl: `https://www.instagram.com/${path}/${code}/`,
    };
  }

  assertAccessible(link: ParsedLink): void {
    if (link.kind === 'story') {
      // Stories exigem sessão autenticada. Não armazenamos cookies/credenciais
      // nem tentamos contornar o login, então são recusados.
      throw Errors.loginRequired('Stories do Instagram exigem autorização da conta');
    }
  }

  classifyExtractionError(stderr: string) {
    return classifyCommonExtractionError(stderr);
  }
}
