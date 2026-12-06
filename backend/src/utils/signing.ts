import crypto from 'node:crypto';

export type FileKind = 'file' | 'thumb';

function mac(secret: string, jobId: string, kind: FileKind, exp: number): string {
  return crypto.createHmac('sha256', secret).update(`${jobId}.${kind}.${exp}`).digest('base64url');
}

export function signFileUrl(opts: {
  secret: string;
  baseUrl: string;
  jobId: string;
  kind: FileKind;
  ttlSeconds: number;
  now?: number;
}): { url: string; expiresAt: Date } {
  const exp = Math.floor((opts.now ?? Date.now()) / 1000) + opts.ttlSeconds;
  const sig = mac(opts.secret, opts.jobId, opts.kind, exp);
  const path = opts.kind === 'file' ? 'file' : 'thumbnail';
  const base = opts.baseUrl.replace(/\/$/, '');
  return {
    url: `${base}/api/v1/media/jobs/${opts.jobId}/${path}?exp=${exp}&sig=${sig}`,
    expiresAt: new Date(exp * 1000),
  };
}

export function verifyFileSignature(opts: {
  secret: string;
  jobId: string;
  kind: FileKind;
  exp: number;
  sig: string;
  now?: number;
}): boolean {
  if (!Number.isFinite(opts.exp) || opts.exp * 1000 < (opts.now ?? Date.now())) return false;
  const expected = Buffer.from(mac(opts.secret, opts.jobId, opts.kind, opts.exp));
  const given = Buffer.from(opts.sig);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
