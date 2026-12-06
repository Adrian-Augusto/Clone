import { Errors } from '../utils/errors';
import { InstagramResolver } from './instagram';
import { TikTokResolver } from './tiktok';
import type { PlatformResolver } from './types';

export * from './types';

export class PlatformRegistry {
  constructor(private readonly resolvers: PlatformResolver[]) {}

  /** Escolhe o resolver pelo host. */
  resolve(url: URL): PlatformResolver {
    const r = this.resolvers.find((x) => x.matches(url));
    if (!r) throw Errors.unsupportedPlatform(`sem resolver para ${url.hostname}`);
    return r;
  }

  byPlatform(platform: string): PlatformResolver {
    const r = this.resolvers.find((x) => x.platform === platform);
    if (!r) throw Errors.unsupportedPlatform(platform);
    return r;
  }
}

export function createDefaultRegistry(): PlatformRegistry {
  return new PlatformRegistry([new TikTokResolver(), new InstagramResolver()]);
}
