import pino from 'pino';

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
  base: { service: 'video-downloader' },
  timestamp: pino.stdTimeFunctions.isoTime,
  // Nunca registrar cabeçalhos sensíveis ou tokens de URL.
  redact: ['req.headers.authorization', 'req.headers.cookie', '*.token'],
});
