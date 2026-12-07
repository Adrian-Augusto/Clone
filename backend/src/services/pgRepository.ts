import { Pool } from 'pg';
import type { Platform } from '../platforms/types';
import type {
  AnalysisRecord,
  CompletionData,
  JobRecord,
  JobStage,
  JobStatus,
  Repository,
  SessionRecord,
  UserRecord,
} from './repository';

type Row = Record<string, unknown>;

const num = (v: unknown): number | undefined => (v === null || v === undefined ? undefined : Number(v));
const str = (v: unknown): string | undefined => (v === null || v === undefined ? undefined : String(v));
const date = (v: unknown): Date | undefined => (v instanceof Date ? v : v ? new Date(v as string) : undefined);

function rowToAnalysis(r: Row): AnalysisRecord {
  return {
    id: r.id as string,
    deviceId: r.device_id as string,
    platform: r.platform as Platform,
    contentId: r.content_id as string,
    canonicalUrl: r.canonical_url as string,
    available: r.available as boolean,
    ...(r.reason_code ? { reasonCode: r.reason_code as string } : {}),
    info: r.info as AnalysisRecord['info'],
    qualities: r.qualities as AnalysisRecord['qualities'],
    formats: r.formats as string[],
    createdAt: r.created_at as Date,
    expiresAt: r.expires_at as Date,
  };
}

function rowToUser(r: Row): UserRecord {
  const u: UserRecord = {
    id: r.id as string,
    email: r.email as string,
    passwordHash: r.password_hash as string,
    plan: r.plan as 'free' | 'pro',
    createdAt: r.created_at as Date,
  };
  const until = date(r.pro_until);
  if (until) u.proUntil = until;
  const pre = str(r.mp_preapproval_id);
  if (pre) u.mpPreapprovalId = pre;
  const st = str(r.mp_status);
  if (st) u.mpStatus = st;
  return u;
}

function rowToJob(r: Row): JobRecord {
  const job: JobRecord = {
    id: r.id as string,
    analysisId: r.analysis_id as string,
    deviceId: r.device_id as string,
    platform: r.platform as Platform,
    canonicalUrl: r.canonical_url as string,
    format: r.format as string,
    quality: r.quality as string,
    dedupeKey: r.dedupe_key as string,
    status: r.status as JobStatus,
    progress: Number(r.progress),
    cancelRequested: r.cancel_requested as boolean,
    createdAt: r.created_at as Date,
  };
  const opt = <K extends keyof JobRecord>(k: K, v: JobRecord[K] | undefined) => {
    if (v !== undefined) job[k] = v;
  };
  opt('stage', str(r.stage) as JobStage | undefined);
  opt('errorCode', str(r.error_code));
  opt('title', str(r.title));
  opt('fileName', str(r.file_name));
  opt('fileKey', str(r.file_key));
  opt('fileSize', num(r.file_size));
  opt('thumbnailKey', str(r.thumbnail_key));
  opt('durationSeconds', num(r.duration_seconds));
  opt('width', num(r.width));
  opt('height', num(r.height));
  opt('videoCodec', str(r.video_codec));
  opt('workerId', str(r.worker_id));
  opt('heartbeatAt', date(r.heartbeat_at));
  opt('startedAt', date(r.started_at));
  opt('finishedAt', date(r.finished_at));
  opt('expiresAt', date(r.expires_at));
  return job;
}

export class PgRepository implements Repository {
  constructor(private readonly pool: Pool) {}

  static fromUrl(url: string): PgRepository {
    return new PgRepository(new Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 }));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async insertAnalysis(a: AnalysisRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO analyses (id, device_id, platform, content_id, canonical_url, available, reason_code, info, qualities, formats, created_at, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [a.id, a.deviceId, a.platform, a.contentId, a.canonicalUrl, a.available, a.reasonCode ?? null,
        JSON.stringify(a.info), JSON.stringify(a.qualities), JSON.stringify(a.formats), a.createdAt, a.expiresAt],
    );
  }

  async getAnalysis(id: string): Promise<AnalysisRecord | undefined> {
    const r = await this.pool.query('SELECT * FROM analyses WHERE id = $1', [id]);
    return r.rows[0] ? rowToAnalysis(r.rows[0]) : undefined;
  }

  async findRecentAvailableAnalysis(canonicalUrl: string, since: Date): Promise<AnalysisRecord | undefined> {
    const r = await this.pool.query(
      `SELECT * FROM analyses WHERE canonical_url = $1 AND available = true AND created_at >= $2 AND expires_at > now()
       ORDER BY created_at DESC LIMIT 1`,
      [canonicalUrl, since],
    );
    return r.rows[0] ? rowToAnalysis(r.rows[0]) : undefined;
  }

  async deleteExpiredAnalyses(now: Date): Promise<number> {
    // Só remove análises sem jobs (a FK é ON DELETE CASCADE e apagaria histórico).
    const r = await this.pool.query(
      `DELETE FROM analyses a WHERE a.expires_at < $1 AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.analysis_id = a.id)`,
      [now],
    );
    return r.rowCount ?? 0;
  }

  async insertJobOrGetExisting(job: JobRecord): Promise<{ job: JobRecord; created: boolean }> {
    const ins = await this.pool.query(
      `INSERT INTO jobs (id, analysis_id, device_id, platform, canonical_url, format, quality, dedupe_key, status, progress, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'queued',0,$9)
       ON CONFLICT DO NOTHING RETURNING *`,
      [job.id, job.analysisId, job.deviceId, job.platform, job.canonicalUrl, job.format, job.quality, job.dedupeKey, job.createdAt],
    );
    if (ins.rows[0]) return { job: rowToJob(ins.rows[0]), created: true };
    const ex = await this.pool.query(
      `SELECT * FROM jobs WHERE dedupe_key = $1 AND status IN ('queued','processing','completed') LIMIT 1`,
      [job.dedupeKey],
    );
    if (!ex.rows[0]) throw new Error('conflito de dedupe sem job existente');
    return { job: rowToJob(ex.rows[0]), created: false };
  }

  async getJob(id: string): Promise<JobRecord | undefined> {
    const r = await this.pool.query('SELECT * FROM jobs WHERE id = $1', [id]);
    return r.rows[0] ? rowToJob(r.rows[0]) : undefined;
  }

  async listJobsByDevice(deviceId: string, limit: number): Promise<JobRecord[]> {
    const r = await this.pool.query('SELECT * FROM jobs WHERE device_id = $1 ORDER BY created_at DESC LIMIT $2', [deviceId, limit]);
    return r.rows.map(rowToJob);
  }

  async countActiveByDevice(deviceId: string): Promise<number> {
    const r = await this.pool.query(`SELECT count(*)::int AS n FROM jobs WHERE device_id = $1 AND status IN ('queued','processing')`, [deviceId]);
    return r.rows[0].n as number;
  }

  async countQueued(): Promise<number> {
    const r = await this.pool.query(`SELECT count(*)::int AS n FROM jobs WHERE status = 'queued'`);
    return r.rows[0].n as number;
  }

  async claimNext(workerId: string): Promise<JobRecord | undefined> {
    const r = await this.pool.query(
      `UPDATE jobs SET status = 'processing', stage = 'downloading', worker_id = $1, started_at = now(), heartbeat_at = now()
       WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND cancel_requested = false ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
       RETURNING *`,
      [workerId],
    );
    return r.rows[0] ? rowToJob(r.rows[0]) : undefined;
  }

  async updateProgress(id: string, progress: number, stage: JobStage): Promise<void> {
    await this.pool.query(
      `UPDATE jobs SET progress = GREATEST(progress, $2), stage = $3, heartbeat_at = now() WHERE id = $1 AND status = 'processing'`,
      [id, Math.round(progress), stage],
    );
  }

  async completeJob(id: string, d: CompletionData): Promise<void> {
    await this.pool.query(
      `UPDATE jobs SET status = 'completed', stage = NULL, progress = 100, file_name = $2, file_key = $3, file_size = $4,
         thumbnail_key = $5, duration_seconds = $6, width = $7, height = $8, video_codec = $9, expires_at = $10, finished_at = now()
       WHERE id = $1 AND status = 'processing' AND cancel_requested = false`,
      [id, d.fileName, d.fileKey, d.fileSize, d.thumbnailKey ?? null, d.durationSeconds, d.width, d.height, d.videoCodec, d.expiresAt],
    );
  }

  async failJob(id: string, errorCode: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      `UPDATE jobs SET status = 'failed', quota_counted = false, stage = NULL, error_code = $2, finished_at = now(), expires_at = $3
       WHERE id = $1 AND status IN ('queued','processing')`,
      [id, errorCode, expiresAt],
    );
  }

  async markCanceled(id: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      `UPDATE jobs SET status = 'canceled', quota_counted = false, stage = NULL, finished_at = now(), expires_at = $2 WHERE id = $1 AND status IN ('queued','processing')`,
      [id, expiresAt],
    );
  }

  async requestCancel(id: string, expiresAt: Date): Promise<JobRecord | undefined> {
    const r = await this.pool.query(
      `UPDATE jobs SET
         status = CASE WHEN status = 'queued' THEN 'canceled' ELSE status END,
         quota_counted = CASE WHEN status = 'queued' THEN false ELSE quota_counted END,
         cancel_requested = true,
         finished_at = CASE WHEN status = 'queued' THEN now() ELSE finished_at END,
         expires_at = CASE WHEN status = 'queued' THEN $2 ELSE expires_at END
       WHERE id = $1 AND status IN ('queued','processing') RETURNING *`,
      [id, expiresAt],
    );
    return r.rows[0] ? rowToJob(r.rows[0]) : this.getJob(id);
  }

  async cancelRequestedAmong(ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const r = await this.pool.query(`SELECT id FROM jobs WHERE id = ANY($1::uuid[]) AND cancel_requested = true`, [ids]);
    return r.rows.map((x) => x.id as string);
  }

  async failStale(heartbeatBefore: Date, expiresAt: Date): Promise<number> {
    const r = await this.pool.query(
      `UPDATE jobs SET status = 'failed', quota_counted = false, stage = NULL, error_code = 'TIMEOUT', finished_at = now(), expires_at = $2
       WHERE status = 'processing' AND heartbeat_at < $1`,
      [heartbeatBefore, expiresAt],
    );
    return r.rowCount ?? 0;
  }

  async listExpiredJobs(now: Date, limit: number): Promise<JobRecord[]> {
    const r = await this.pool.query(
      `SELECT * FROM jobs WHERE expires_at < $1 AND status IN ('completed','failed','canceled') ORDER BY expires_at LIMIT $2`,
      [now, limit],
    );
    return r.rows.map(rowToJob);
  }

  async markExpired(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE jobs SET status = 'expired', file_key = NULL, thumbnail_key = NULL WHERE id = $1`,
      [id],
    );
  }

  async purgeJobsFinishedBefore(before: Date): Promise<number> {
    const r = await this.pool.query(`DELETE FROM jobs WHERE status = 'expired' AND finished_at < $1`, [before]);
    return r.rowCount ?? 0;
  }

  async countQuotaUsed(ownerId: string, since: Date): Promise<number> {
    const r = await this.pool.query(
      `SELECT count(*)::int AS n FROM jobs WHERE device_id = $1 AND quota_counted AND created_at >= $2`,
      [ownerId, since],
    );
    return Number(r.rows[0]?.n ?? 0);
  }

  async createUser(u: UserRecord): Promise<UserRecord | undefined> {
    const r = await this.pool.query(
      `INSERT INTO users (id, email, password_hash, plan, created_at) VALUES ($1,$2,$3,'free',$4)
       ON CONFLICT DO NOTHING RETURNING *`,
      [u.id, u.email, u.passwordHash, u.createdAt],
    );
    return r.rows[0] ? rowToUser(r.rows[0]) : undefined;
  }

  async getUserByEmail(email: string): Promise<UserRecord | undefined> {
    const r = await this.pool.query(`SELECT * FROM users WHERE lower(email) = lower($1)`, [email]);
    return r.rows[0] ? rowToUser(r.rows[0]) : undefined;
  }

  async getUserById(id: string): Promise<UserRecord | undefined> {
    const r = await this.pool.query(`SELECT * FROM users WHERE id = $1`, [id]);
    return r.rows[0] ? rowToUser(r.rows[0]) : undefined;
  }

  async getUserByPreapproval(preapprovalId: string): Promise<UserRecord | undefined> {
    const r = await this.pool.query(`SELECT * FROM users WHERE mp_preapproval_id = $1`, [preapprovalId]);
    return r.rows[0] ? rowToUser(r.rows[0]) : undefined;
  }

  async setUserPassword(id: string, passwordHash: string): Promise<void> {
    await this.pool.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [id, passwordHash]);
  }

  async setUserPreapproval(id: string, preapprovalId: string): Promise<void> {
    await this.pool.query(`UPDATE users SET mp_preapproval_id = $2 WHERE id = $1`, [id, preapprovalId]);
  }

  async setUserBilling(id: string, b: { plan: 'free' | 'pro'; proUntil?: Date; mpStatus?: string }): Promise<void> {
    await this.pool.query(
      `UPDATE users SET plan = $2, pro_until = $3, mp_status = COALESCE($4, mp_status) WHERE id = $1`,
      [id, b.plan, b.proUntil ?? null, b.mpStatus ?? null],
    );
  }

  async insertSession(s: SessionRecord): Promise<void> {
    await this.pool.query(`INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ($1,$2,$3,$4)`, [
      s.tokenHash,
      s.userId,
      s.createdAt,
      s.expiresAt,
    ]);
  }

  async getSession(tokenHash: string): Promise<SessionRecord | undefined> {
    const r = await this.pool.query(`SELECT * FROM sessions WHERE token_hash = $1`, [tokenHash]);
    const x = r.rows[0];
    return x
      ? { tokenHash: x.token_hash as string, userId: x.user_id as string, createdAt: x.created_at as Date, expiresAt: x.expires_at as Date }
      : undefined;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await this.pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
  }

  async deleteUserSessions(userId: string, exceptTokenHash?: string): Promise<number> {
    const r = await this.pool.query(`DELETE FROM sessions WHERE user_id = $1 AND token_hash IS DISTINCT FROM $2`, [
      userId,
      exceptTokenHash ?? null,
    ]);
    return r.rowCount ?? 0;
  }

  async deleteExpiredSessions(now: Date): Promise<number> {
    const r = await this.pool.query(`DELETE FROM sessions WHERE expires_at < $1`, [now]);
    return r.rowCount ?? 0;
  }

  async knownJobIds(): Promise<Set<string>> {
    const r = await this.pool.query(`SELECT id FROM jobs WHERE status IN ('queued','processing','completed')`);
    return new Set(r.rows.map((x) => x.id as string));
  }
}
