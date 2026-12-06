/**
 * Códigos de erro estáveis. O app mapeia cada código para uma mensagem amigável;
 * detalhes técnicos ficam somente nos logs.
 */
export type ErrorCode =
  | 'INVALID_URL'
  | 'UNSUPPORTED_PLATFORM'
  | 'BLOCKED_URL'
  | 'CONTENT_UNAVAILABLE'
  | 'CONTENT_PRIVATE'
  | 'LOGIN_REQUIRED'
  | 'EXTRACTION_FAILED'
  | 'FILE_TOO_LARGE'
  | 'DURATION_TOO_LONG'
  | 'FILE_CORRUPTED'
  | 'ANALYSIS_NOT_FOUND'
  | 'ANALYSIS_EXPIRED'
  | 'JOB_NOT_FOUND'
  | 'JOB_NOT_READY'
  | 'JOB_CANCELED'
  | 'FILE_EXPIRED'
  | 'INVALID_QUALITY'
  | 'TOO_MANY_JOBS'
  | 'RATE_LIMITED'
  | 'SERVER_BUSY'
  | 'TIMEOUT'
  | 'VALIDATION_ERROR'
  | 'FORBIDDEN'
  | 'INTERNAL';

const FRIENDLY: Record<ErrorCode, string> = {
  INVALID_URL: 'Este link não parece válido. Confira e tente novamente.',
  UNSUPPORTED_PLATFORM: 'Por enquanto só aceitamos links do TikTok e do Instagram.',
  BLOCKED_URL: 'Este link não pode ser processado.',
  CONTENT_UNAVAILABLE: 'Este conteúdo não está disponível ou foi removido.',
  CONTENT_PRIVATE: 'Este conteúdo é privado e não pode ser baixado sem autorização.',
  LOGIN_REQUIRED: 'Este conteúdo exige login e não pode ser baixado por aqui.',
  EXTRACTION_FAILED: 'Não conseguimos obter este vídeo agora. Tente novamente mais tarde.',
  FILE_TOO_LARGE: 'O vídeo é maior que o limite permitido.',
  DURATION_TOO_LONG: 'O vídeo é mais longo que o limite permitido.',
  FILE_CORRUPTED: 'O arquivo gerado estava danificado. Tente novamente.',
  ANALYSIS_NOT_FOUND: 'Análise não encontrada. Analise o link novamente.',
  ANALYSIS_EXPIRED: 'A análise expirou. Analise o link novamente.',
  JOB_NOT_FOUND: 'Download não encontrado.',
  JOB_NOT_READY: 'O arquivo ainda não está pronto.',
  JOB_CANCELED: 'O download foi cancelado.',
  FILE_EXPIRED: 'O arquivo expirou. Faça o download novamente.',
  INVALID_QUALITY: 'A qualidade escolhida não está disponível para este vídeo.',
  TOO_MANY_JOBS: 'Você já tem downloads demais em andamento. Aguarde terminar.',
  RATE_LIMITED: 'Muitas tentativas em pouco tempo. Aguarde um instante.',
  SERVER_BUSY: 'O servidor está ocupado. Tente novamente em alguns minutos.',
  TIMEOUT: 'A operação demorou demais. Tente novamente.',
  VALIDATION_ERROR: 'Os dados enviados são inválidos.',
  FORBIDDEN: 'Acesso não autorizado.',
  INTERNAL: 'Algo deu errado do nosso lado. Tente novamente em instantes.',
};

export function friendlyMessage(code: ErrorCode): string {
  return FRIENDLY[code];
}

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: number,
    /** Detalhe técnico — somente para logs, nunca enviado ao cliente. */
    public readonly detail?: string,
  ) {
    super(detail ?? code);
    this.name = 'AppError';
  }

  get userMessage(): string {
    return FRIENDLY[this.code];
  }
}

export const Errors = {
  invalidUrl: (d?: string) => new AppError('INVALID_URL', 400, d),
  unsupportedPlatform: (d?: string) => new AppError('UNSUPPORTED_PLATFORM', 400, d),
  blockedUrl: (d?: string) => new AppError('BLOCKED_URL', 400, d),
  unavailable: (d?: string) => new AppError('CONTENT_UNAVAILABLE', 404, d),
  private: (d?: string) => new AppError('CONTENT_PRIVATE', 403, d),
  loginRequired: (d?: string) => new AppError('LOGIN_REQUIRED', 403, d),
  extraction: (d?: string) => new AppError('EXTRACTION_FAILED', 502, d),
  tooLarge: (d?: string) => new AppError('FILE_TOO_LARGE', 413, d),
  tooLong: (d?: string) => new AppError('DURATION_TOO_LONG', 413, d),
  corrupted: (d?: string) => new AppError('FILE_CORRUPTED', 422, d),
  analysisNotFound: () => new AppError('ANALYSIS_NOT_FOUND', 404),
  analysisExpired: () => new AppError('ANALYSIS_EXPIRED', 410),
  jobNotFound: () => new AppError('JOB_NOT_FOUND', 404),
  jobNotReady: () => new AppError('JOB_NOT_READY', 409),
  fileExpired: () => new AppError('FILE_EXPIRED', 410),
  invalidQuality: () => new AppError('INVALID_QUALITY', 400),
  tooManyJobs: () => new AppError('TOO_MANY_JOBS', 429),
  busy: (d?: string) => new AppError('SERVER_BUSY', 503, d),
  timeout: (d?: string) => new AppError('TIMEOUT', 504, d),
  forbidden: () => new AppError('FORBIDDEN', 403),
  internal: (d?: string) => new AppError('INTERNAL', 500, d),
};
