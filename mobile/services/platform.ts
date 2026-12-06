export type DetectedPlatform = 'tiktok' | 'instagram' | null;

const URL_RE = /https?:\/\/[^\s<>"']+/i;

/** Extrai a primeira URL de um texto (útil quando o usuário cola a mensagem inteira de compartilhamento). */
export function extractUrl(text: string): string | null {
  const m = text.match(URL_RE);
  if (!m) return null;
  return m[0].replace(/[),.;!?]+$/, '');
}

/** Identificação apenas visual/UX. A validação de verdade é feita pelo servidor. */
export function detectPlatform(input: string): DetectedPlatform {
  const url = extractUrl(input.trim()) ?? input.trim();
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok';
  if (host === 'instagram.com' || host.endsWith('.instagram.com') || host === 'instagr.am') return 'instagram';
  return null;
}

export function platformName(p: 'tiktok' | 'instagram'): string {
  return p === 'tiktok' ? 'TikTok' : 'Instagram';
}
