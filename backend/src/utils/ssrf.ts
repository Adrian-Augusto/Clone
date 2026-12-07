import dns from 'node:dns';
import net from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';
import { Errors } from './errors';

/** Domínios permitidos (o próprio domínio e qualquer subdomínio). */
export const ALLOWED_DOMAINS = ['tiktok.com', 'instagram.com', 'instagr.am'] as const;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const MAX_URL_LENGTH = 2048;

export function isAllowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return ALLOWED_DOMAINS.some((d) => h === d || h.endsWith(`.${d}`));
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;
}

const V4_BLOCKS: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local + metadados de nuvem (169.254.169.254)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reservado + broadcast
];

function isPrivateV4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === (ipv4ToInt(base) & mask) >>> 0;
  });
}

function expandV6(ip: string): number[] | null {
  let addr = ip.split('%')[0] ?? ip;
  // converte sufixo IPv4 embutido (::ffff:1.2.3.4)
  const m = addr.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) {
    const n = ipv4ToInt(m[2] as string);
    addr = `${m[1]}${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? (halves[1] as string).split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const nums = groups.map((g) => parseInt(g, 16));
  return nums.length === 8 && nums.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffff) ? nums : null;
}

function isPrivateV6(ip: string): boolean {
  const g = expandV6(ip);
  if (!g) return true; // não conseguiu interpretar → bloqueia
  const [a, b, c, d, e, f, gg, h] = g as [number, number, number, number, number, number, number, number];
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && h === 1) return true; // ::1
  if ((a & 0xfe00) === 0xfc00) return true; // fc00::/7 (ULA)
  if ((a & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((a & 0xffc0) === 0xfec0) return true; // fec0::/10 (site-local)
  if ((a & 0xff00) === 0xff00) return true; // multicast
  // IPv4 mapeado (::ffff:a.b.c.d) e compatível (::a.b.c.d)
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && (f === 0xffff || f === 0)) {
    return isPrivateV4(`${gg >> 8}.${gg & 255}.${h >> 8}.${h & 255}`);
  }
  // NAT64 64:ff9b::/96
  if (a === 0x64 && b === 0xff9b && c === 0 && d === 0 && e === 0 && f === 0) {
    return isPrivateV4(`${gg >> 8}.${gg & 255}.${h >> 8}.${h & 255}`);
  }
  if (a === 0x2001 && b === 0x0db8) return true; // documentação
  if (a === 0x2002) return isPrivateV4(`${b >> 8}.${b & 255}.${c >> 8}.${c & 255}`); // 6to4
  return false;
}

/** true se o IP é privado, interno, reservado ou inválido. */
export function isPrivateIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) return isPrivateV4(ip);
  if (v === 6) return isPrivateV6(ip);
  return true;
}

export type LookupFn = (hostname: string) => Promise<string[]>;

export const defaultLookup: LookupFn = async (hostname) => {
  const res = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return res.map((r) => r.address);
};

/** Valida a sintaxe e as regras estáticas da URL. Não faz rede. */
export function parseSafeUrl(raw: string): URL {
  if (typeof raw !== 'string') throw Errors.invalidUrl('não é string');
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) throw Errors.invalidUrl('tamanho inválido');
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) throw Errors.invalidUrl('caracteres de controle/espaço');

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw Errors.invalidUrl('não foi possível interpretar');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw Errors.invalidUrl('protocolo não permitido');
  if (url.username || url.password) throw Errors.blockedUrl('credenciais na URL');
  if (url.port && url.port !== '443' && url.port !== '80') throw Errors.blockedUrl('porta não permitida');

  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || net.isIP(host.replace(/^\[|\]$/g, '')) !== 0) throw Errors.blockedUrl('IP literal não permitido');
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    throw Errors.blockedUrl('hostname interno');
  }
  if (!isAllowedHost(host)) throw Errors.unsupportedPlatform(`domínio fora da lista: ${host}`);

  url.protocol = 'https:';
  url.port = '';
  url.hash = '';
  return url;
}

/** Resolve DNS e garante que TODOS os endereços sejam públicos. */
export async function assertPublicHost(hostname: string, lookup: LookupFn = defaultLookup): Promise<void> {
  let addrs: string[];
  try {
    addrs = await lookup(hostname);
  } catch {
    throw Errors.unavailable(`DNS falhou para ${hostname}`);
  }
  if (addrs.length === 0) throw Errors.unavailable(`sem endereços para ${hostname}`);
  for (const a of addrs) {
    if (isPrivateIp(a)) throw Errors.blockedUrl(`${hostname} resolve para endereço interno (${a})`);
  }
}

export function makeConnectLookup(lookup: LookupFn, isBlocked: (ip: string) => boolean = isPrivateIp) {
  // Node 20+ chama o lookup com `all: true` (autoSelectFamily) e espera uma lista de {address, family};
  // sem `all`, espera (err, address, family). Atendemos os dois formatos.
  return (
    hostname: string,
    opts: { all?: boolean } | undefined,
    cb: (err: Error | null, address: unknown, family?: number) => void,
  ): void => {
    lookup(hostname).then(
      (addrs) => {
        if (addrs.length === 0 || addrs.some((a) => isBlocked(a))) {
          cb(new Error('endereço bloqueado'), opts?.all ? [] : '', 0);
          return;
        }
        const ordered = [...addrs.filter((a) => net.isIPv4(a)), ...addrs.filter((a) => !net.isIPv4(a))];
        if (opts?.all) {
          cb(null, ordered.map((address) => ({ address, family: net.isIP(address) })));
          return;
        }
        const first = ordered[0] as string;
        cb(null, first, net.isIP(first));
      },
      (err: Error) => cb(err, opts?.all ? [] : '', 0),
    );
  };
}

/**
 * Dispatcher cujo `lookup` valida o IP no momento da conexão, fechando a janela de
 * DNS rebinding entre a checagem e o uso.
 */
function createSafeAgent(lookup: LookupFn): Agent {
  return new Agent({ connect: { lookup: makeConnectLookup(lookup) as never } });
}

export interface FetchLike {
  (url: string, init: { method: string; redirect: 'manual'; signal: AbortSignal; headers: Record<string, string> }): Promise<{
    status: number;
    headers: { get(name: string): string | null };
    body?: { cancel(): Promise<void> } | null;
  }>;
}

export interface ResolveOptions {
  maxHops?: number;
  timeoutMs?: number;
  lookup?: LookupFn;
  fetchImpl?: FetchLike;
}

/**
 * Segue redirecionamentos HTTP manualmente. Cada salto é revalidado: esquema, domínio
 * permitido e IPs públicos. Retorna a URL final (ainda dentro da lista permitida).
 */
export async function resolveRedirects(start: URL, opts: ResolveOptions = {}): Promise<URL> {
  const maxHops = opts.maxHops ?? 5;
  const lookup = opts.lookup ?? defaultLookup;
  const agent = opts.fetchImpl ? undefined : createSafeAgent(lookup);
  const doFetch: FetchLike =
    opts.fetchImpl ??
    ((url, init) =>
      undiciFetch(url, { ...init, dispatcher: agent }) as unknown as ReturnType<FetchLike>);

  let current = start;
  try {
    for (let hop = 0; hop <= maxHops; hop++) {
      await assertPublicHost(current.hostname, lookup);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 8000);
      let res;
      try {
        res = await doFetch(current.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: ctrl.signal,
          headers: { 'user-agent': 'Mozilla/5.0 (compatible; VideoDownloaderBot/1.0)', accept: 'text/html' },
        });
      } catch (err) {
        if ((err as Error).name === 'AppError') throw err;
        throw Errors.unavailable(`falha ao seguir redirecionamento: ${(err as Error).message}`);
      } finally {
        clearTimeout(timer);
      }
      await res.body?.cancel().catch(() => undefined);

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw Errors.unavailable('redirecionamento sem destino');
        let next: URL;
        try {
          next = new URL(loc, current);
        } catch {
          throw Errors.blockedUrl('destino de redirecionamento inválido');
        }
        // Reaplica todas as regras estáticas (esquema, lista de domínios, IP literal...).
        current = parseSafeUrl(next.toString());
        continue;
      }
      return current;
    }
  } finally {
    await agent?.close().catch(() => undefined);
  }
  throw Errors.blockedUrl('redirecionamentos demais');
}
