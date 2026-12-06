import path from 'node:path';

/** Remove tudo que não seja letra, número, espaço, ponto, hífen ou sublinhado. */
export function sanitizeFileName(input: string, fallback = 'video', maxLength = 80): string {
  const normalized = input.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  let name = normalized
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9 ._-]+/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+/, '')
    .replace(/[.\s]+$/, '');
  if (name.length > maxLength) name = name.slice(0, maxLength).trim();
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  if (!name || reserved.test(name)) return fallback;
  return name;
}

/** Garante que `child` está dentro de `root` (evita path traversal). */
export function isInside(root: string, child: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Identificadores de plataforma (ids de vídeo) só podem conter caracteres seguros. */
export function safeId(input: string): string {
  return input.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}
