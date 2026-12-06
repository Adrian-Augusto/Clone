import { describe, expect, it } from 'vitest';
import { isInside, sanitizeFileName } from '../src/utils/sanitize';

describe('sanitizeFileName', () => {
  it('remove caracteres perigosos e acentos', () => {
    const n = sanitizeFileName('Vídeo: ação/“demo”?*<>|');
    expect(n).toBe('Video acaodemo');
    expect(n).toMatch(/^[A-Za-z0-9 ._-]+$/);
  });
  it('neutraliza path traversal', () => {
    const n = sanitizeFileName('../../etc/passwd');
    expect(n).not.toMatch(/[\\/]/);
    expect(n).not.toContain('..');
  });
  it('usa fallback para nomes vazios, reservados ou só símbolos', () => {
    expect(sanitizeFileName('???', 'fb')).toBe('fb');
    expect(sanitizeFileName('CON', 'fb')).toBe('fb');
    expect(sanitizeFileName('😀😀', 'fb')).toBe('fb');
  });
  it('limita o tamanho', () => {
    expect(sanitizeFileName('a'.repeat(500)).length).toBeLessThanOrEqual(80);
  });
  it('remove caracteres de controle e quebras de linha (header injection)', () => {
    expect(sanitizeFileName('a\r\nSet-Cookie: x=1')).not.toMatch(/[\r\n:]/);
  });
});

describe('isInside', () => {
  it('detecta traversal', () => {
    expect(isInside('/a/b', '/a/b/c')).toBe(true);
    expect(isInside('/a/b', '/a/b/../c')).toBe(false);
    expect(isInside('/a/b', '/a/b')).toBe(false);
    expect(isInside('/a/b', '/a/bc')).toBe(false);
  });
});
