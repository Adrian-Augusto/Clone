import { AppError, Errors } from '../utils/errors';

/** Classificação comum de mensagens do yt-dlp. A mensagem bruta nunca vai ao usuário. */
export function classifyCommonExtractionError(stderr: string): AppError {
  const s = stderr.toLowerCase();
  if (/(private|this account is private|friends only|not authorized|permission)/.test(s)) {
    return Errors.private(stderr.slice(0, 500));
  }
  if (/(login required|log in|sign in|logged-in|cookies|authentication|age-restricted|confirm your age)/.test(s)) {
    return Errors.loginRequired(stderr.slice(0, 500));
  }
  if (/(ip address is blocked|blocked from accessing)/.test(s)) {
    // A plataforma recusou o IP do servidor. Não tentamos contornar: apenas informamos com precisão.
    return Errors.extraction(`bloqueio da plataforma ao IP do servidor: ${stderr.slice(0, 500)}`);
  }
  if (/(not available|unavailable|has been removed|video was deleted|404|not found|does not exist|no video|no video formats)/.test(s)) {
    return Errors.unavailable(stderr.slice(0, 500));
  }
  if (/(unsupported url)/.test(s)) {
    return Errors.unsupportedPlatform(stderr.slice(0, 500));
  }
  if (/(429|rate.?limit|too many requests|blocked|captcha)/.test(s)) {
    // Não tentamos contornar bloqueios/CAPTCHA: apenas informamos que não deu.
    return Errors.extraction(`bloqueio/limite da plataforma: ${stderr.slice(0, 500)}`);
  }
  return Errors.extraction(stderr.slice(0, 500));
}
