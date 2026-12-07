import { describe, expect, it } from 'vitest';
import { assertPublicHost, isAllowedHost, isPrivateIp, parseSafeUrl, resolveRedirects, type FetchLike } from '../src/utils/ssrf';
import { AppError } from '../src/utils/errors';

const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as AppError).code; }
  return 'NO_ERROR';
};
const codeAsync = async (fn: () => Promise<unknown>) => {
  try { await fn(); } catch (e) { return (e as AppError).code; }
  return 'NO_ERROR';
};

describe('parseSafeUrl — links válidos', () => {
  it.each([
    'https://www.tiktok.com/@user/video/7234567890123456789',
    'https://vm.tiktok.com/ZMabc123/',
    'http://www.instagram.com/reel/Cabc123xyz/',
    'https://instagram.com/p/Cabc123xyz/?utm_source=ig_web_copy_link',
    'https://instagr.am/p/Cabc123xyz/',
  ])('aceita %s', (u) => {
    const url = parseSafeUrl(u);
    expect(url.protocol).toBe('https:');
    expect(url.hash).toBe('');
  });
});

describe('parseSafeUrl — links inválidos', () => {
  it.each(['', '   ', 'não é url', 'tiktok.com/@a/video/1', 'ftp://www.tiktok.com/x', 'javascript:alert(1)', 'file:///etc/passwd'])(
    'recusa %j',
    (u) => expect(code(() => parseSafeUrl(u))).toBe('INVALID_URL'),
  );
  it('recusa URLs enormes e com caracteres de controle', () => {
    expect(code(() => parseSafeUrl('https://www.tiktok.com/' + 'a'.repeat(3000)))).toBe('INVALID_URL');
    expect(code(() => parseSafeUrl('https://www.tiktok.com/a\nb'))).toBe('INVALID_URL');
  });
});

describe('parseSafeUrl — domínios não permitidos e bypasses de SSRF', () => {
  it.each([
    'https://example.com/video',
    'https://youtube.com/watch?v=1',
    'https://tiktok.com.evil.com/@a/video/1',
    'https://eviltiktok.com/@a/video/1',
    'https://www.tiktok.com@evil.com/',
    'https://evil.com/?u=https://www.tiktok.com/',
    'https://notinstagram.com/p/abc',
  ])('recusa domínio %s', (u) => {
    expect(['UNSUPPORTED_PLATFORM', 'BLOCKED_URL']).toContain(code(() => parseSafeUrl(u)));
  });
  it.each([
    'http://localhost/x',
    'http://127.0.0.1/x',
    'http://127.1/x',
    'http://2130706433/x',
    'http://0x7f000001/x',
    'http://[::1]/x',
    'http://[::ffff:127.0.0.1]/x',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://10.0.0.5/x',
    'http://192.168.1.1/x',
    'http://printer.local/x',
  ])('bloqueia %s', (u) => {
    expect(['BLOCKED_URL', 'UNSUPPORTED_PLATFORM']).toContain(code(() => parseSafeUrl(u)));
  });
  it('bloqueia credenciais e portas', () => {
    expect(code(() => parseSafeUrl('https://user:pass@www.tiktok.com/@a/video/1'))).toBe('BLOCKED_URL');
    expect(code(() => parseSafeUrl('https://www.tiktok.com:8443/@a/video/1'))).toBe('BLOCKED_URL');
  });
  it('subdomínios corretos são aceitos', () => {
    expect(isAllowedHost('www.tiktok.com')).toBe(true);
    expect(isAllowedHost('tiktok.com.')).toBe(true);
    expect(isAllowedHost('faketiktok.com')).toBe(false);
  });
});

describe('isPrivateIp', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.0.1', '198.18.0.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
    '64:ff9b::7f00:1', '2001:db8::1', 'não-é-ip',
  ])('%s é privado/bloqueado', (ip) => expect(isPrivateIp(ip)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '23.45.67.89', '2606:4700:4700::1111', '::ffff:8.8.8.8'])(
    '%s é público',
    (ip) => expect(isPrivateIp(ip)).toBe(false),
  );
});

describe('assertPublicHost', () => {
  it('aceita host com IPs públicos', async () => {
    await expect(assertPublicHost('www.tiktok.com', async () => ['23.45.67.89'])).resolves.toBeUndefined();
  });
  it('bloqueia host que resolve para IP interno (DNS rebinding)', async () => {
    expect(await codeAsync(() => assertPublicHost('www.tiktok.com', async () => ['127.0.0.1']))).toBe('BLOCKED_URL');
  });
  it('bloqueia se QUALQUER endereço for interno', async () => {
    expect(await codeAsync(() => assertPublicHost('www.tiktok.com', async () => ['8.8.8.8', '10.0.0.1']))).toBe('BLOCKED_URL');
  });
  it('falha de DNS vira conteúdo indisponível', async () => {
    expect(await codeAsync(() => assertPublicHost('www.tiktok.com', async () => { throw new Error('ENOTFOUND'); }))).toBe('CONTENT_UNAVAILABLE');
  });
});

describe('resolveRedirects', () => {
  const publicLookup = async () => ['23.45.67.89'];
  const mkFetch = (chain: Record<string, { status: number; location?: string }>): FetchLike =>
    async (url) => {
      const step = chain[url];
      if (!step) throw new Error(`inesperado: ${url}`);
      return { status: step.status, headers: { get: (n) => (n.toLowerCase() === 'location' ? step.location ?? null : null) }, body: null };
    };

  it('segue links curtos até o destino permitido', async () => {
    const f = mkFetch({
      'https://vm.tiktok.com/ZM1/': { status: 301, location: 'https://www.tiktok.com/@u/video/7234567890123456789?x=1' },
      'https://www.tiktok.com/@u/video/7234567890123456789?x=1': { status: 200 },
    });
    const out = await resolveRedirects(parseSafeUrl('https://vm.tiktok.com/ZM1/'), { fetchImpl: f, lookup: publicLookup });
    expect(out.pathname).toBe('/@u/video/7234567890123456789');
  });
  it.each([
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'https://evil.com/x',
    'file:///etc/passwd',
    'https://www.tiktok.com.evil.com/x',
  ])('bloqueia redirecionamento para %s', async (target) => {
    const f = mkFetch({ 'https://vm.tiktok.com/ZM1/': { status: 302, location: target } });
    const c = await codeAsync(() => resolveRedirects(parseSafeUrl('https://vm.tiktok.com/ZM1/'), { fetchImpl: f, lookup: publicLookup }));
    expect(['BLOCKED_URL', 'UNSUPPORTED_PLATFORM', 'INVALID_URL']).toContain(c);
  });
  it('bloqueia quando o destino permitido resolve para IP interno', async () => {
    const f = mkFetch({ 'https://vm.tiktok.com/ZM1/': { status: 302, location: 'https://www.tiktok.com/@u/video/7234567890123456789' } });
    let n = 0;
    const lookup = async () => (n++ === 0 ? ['23.45.67.89'] : ['10.0.0.9']);
    expect(await codeAsync(() => resolveRedirects(parseSafeUrl('https://vm.tiktok.com/ZM1/'), { fetchImpl: f, lookup }))).toBe('BLOCKED_URL');
  });
  it('limita o número de saltos', async () => {
    const f: FetchLike = async () => ({ status: 302, headers: { get: () => 'https://vm.tiktok.com/loop' }, body: null });
    expect(await codeAsync(() => resolveRedirects(parseSafeUrl('https://vm.tiktok.com/loop'), { fetchImpl: f, lookup: publicLookup, maxHops: 3 }))).toBe('BLOCKED_URL');
  });
  it('redirecionamento sem Location é tratado como indisponível', async () => {
    const f = mkFetch({ 'https://vm.tiktok.com/ZM1/': { status: 302 } });
    expect(await codeAsync(() => resolveRedirects(parseSafeUrl('https://vm.tiktok.com/ZM1/'), { fetchImpl: f, lookup: publicLookup }))).toBe('CONTENT_UNAVAILABLE');
  });
});

import http from 'node:http';
import { Agent, fetch as undiciFetch } from 'undici';
import { makeConnectLookup } from '../src/utils/ssrf';

describe('makeConnectLookup (Node 20+ com all:true)', () => {
  it('conecta de verdade quando o IP é permitido', async () => {
    const srv = http.createServer((_q, r) => { r.writeHead(301, { location: 'https://www.tiktok.com/x' }); r.end(); });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const port = (srv.address() as { port: number }).port;
    const agent = new Agent({ connect: { lookup: makeConnectLookup(async () => ['127.0.0.1'], () => false) as never } });
    try {
      const r = await undiciFetch(`http://localhost:${port}/`, { redirect: 'manual', dispatcher: agent });
      expect(r.status).toBe(301);
    } finally {
      await agent.close();
      srv.close();
    }
  });

  it('bloqueia IP interno e devolve o formato correto', async () => {
    const run = (all: boolean) =>
      new Promise<{ err: Error | null; res: unknown }>((ok) =>
        makeConnectLookup(async () => ['10.0.0.5'])('x.tiktok.com', { all }, (err, res) => ok({ err, res })),
      );
    expect((await run(true)).err?.message).toBe('endereço bloqueado');
    expect((await run(false)).err?.message).toBe('endereço bloqueado');
  });

  it('prefere IPv4 e devolve lista com all:true', async () => {
    const r = await new Promise<unknown>((ok) =>
      makeConnectLookup(async () => ['2606:4700::1', '93.184.216.34'])('a.tiktok.com', { all: true }, (_e, res) => ok(res)),
    );
    expect(r).toEqual([{ address: '93.184.216.34', family: 4 }, { address: '2606:4700::1', family: 6 }]);
  });
});
