import type { AppError } from '../utils/errors';

export type Platform = 'tiktok' | 'instagram';
export type ContentKind = 'video' | 'reel' | 'post' | 'story';

export interface ParsedLink {
  platform: Platform;
  contentId: string;
  kind: ContentKind;
  /** URL normalizada, usada para dedupe e para o extrator. */
  canonicalUrl: string;
}

export interface QualityOption {
  /** Identificador estável enviado de volta pelo app: "best" ou "720p". */
  id: string;
  label: string;
  height?: number;
  width?: number;
  fps?: number;
  /** Tamanho em bytes quando a plataforma informa. Nunca estimado por nós. */
  sizeBytes?: number;
  sizeIsApproximate?: boolean;
}

export interface VideoInfo {
  title?: string;
  uploader?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
}

export interface ExtractedMedia {
  info: VideoInfo;
  qualities: QualityOption[];
  /** Formatos de saída disponíveis. */
  formats: Array<'mp4'>;
}

export interface PlatformResolver {
  readonly platform: Platform;
  readonly displayName: string;
  /** O host pertence a esta plataforma? */
  matches(url: URL): boolean;
  /** Links curtos/compartilhamento que exigem seguir redirecionamentos antes de interpretar. */
  needsRedirect(url: URL): boolean;
  /** Interpreta a URL. Lança AppError se o link não for de um conteúdo de vídeo suportado. */
  parse(url: URL): ParsedLink;
  /**
   * Verificação sem rede: conteúdos que sabidamente exigem autorização
   * (ex.: Stories) são recusados aqui, sem tentar contornar nada.
   */
  assertAccessible(link: ParsedLink): void;
  /** Traduz a mensagem de erro do extrator em um erro de domínio. */
  classifyExtractionError(stderr: string): AppError;
}
