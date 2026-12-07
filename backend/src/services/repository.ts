import type { Platform, QualityOption, VideoInfo } from '../platforms/types';

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'canceled' | 'expired';
export type JobStage = 'downloading' | 'processing' | 'finalizing';

export interface AnalysisRecord {
  id: string;
  deviceId: string;
  platform: Platform;
  contentId: string;
  canonicalUrl: string;
  available: boolean;
  reasonCode?: string;
  info: VideoInfo;
  qualities: QualityOption[];
  formats: string[];
  createdAt: Date;
  expiresAt: Date;
}

export interface JobRecord {
  id: string;
  analysisId: string;
  deviceId: string;
  platform: Platform;
  canonicalUrl: string;
  format: string;
  quality: string;
  dedupeKey: string;
  status: JobStatus;
  stage?: JobStage;
  progress: number;
  errorCode?: string;
  cancelRequested: boolean;
  title?: string;
  fileName?: string;
  fileKey?: string;
  fileSize?: number;
  thumbnailKey?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
  videoCodec?: string;
  workerId?: string;
  heartbeatAt?: Date;
  createdAt: Date;
  startedAt?: Date;
  finishedAt?: Date;
  expiresAt?: Date;
}

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  plan: 'free' | 'pro';
  proUntil?: Date;
  mpPreapprovalId?: string;
  mpStatus?: string;
  createdAt: Date;
}

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface CompletionData {
  fileName: string;
  fileKey: string;
  fileSize: number;
  thumbnailKey?: string;
  durationSeconds: number;
  width: number;
  height: number;
  videoCodec: string;
  expiresAt: Date;
}

export interface Repository {
  insertAnalysis(a: AnalysisRecord): Promise<void>;
  getAnalysis(id: string): Promise<AnalysisRecord | undefined>;
  findRecentAvailableAnalysis(canonicalUrl: string, since: Date): Promise<AnalysisRecord | undefined>;
  deleteExpiredAnalyses(now: Date): Promise<number>;

  /** Insere o job; se já existir um ativo com a mesma dedupeKey, devolve o existente. */
  insertJobOrGetExisting(job: JobRecord): Promise<{ job: JobRecord; created: boolean }>;
  getJob(id: string): Promise<JobRecord | undefined>;
  listJobsByDevice(deviceId: string, limit: number): Promise<JobRecord[]>;
  countActiveByDevice(deviceId: string): Promise<number>;
  countQueued(): Promise<number>;

  claimNext(workerId: string): Promise<JobRecord | undefined>;
  updateProgress(id: string, progress: number, stage: JobStage): Promise<void>;
  completeJob(id: string, data: CompletionData): Promise<void>;
  failJob(id: string, errorCode: string, expiresAt: Date): Promise<void>;
  markCanceled(id: string, expiresAt: Date): Promise<void>;
  /** queued → canceled direto; processing → cancel_requested. Retorna o job atualizado. */
  requestCancel(id: string, expiresAt: Date): Promise<JobRecord | undefined>;
  cancelRequestedAmong(ids: string[]): Promise<string[]>;
  failStale(heartbeatBefore: Date, expiresAt: Date): Promise<number>;

  listExpiredJobs(now: Date, limit: number): Promise<JobRecord[]>;
  markExpired(id: string): Promise<void>;
  purgeJobsFinishedBefore(before: Date): Promise<number>;
  /** IDs de jobs ainda ativos/arquivos válidos (para varrer sobras no disco). */
  knownJobIds(): Promise<Set<string>>;
  ping(): Promise<void>;

  /** Downloads do dono (conta ou aparelho) a partir de `since` que ainda contam para a cota diária. */
  countQuotaUsed(ownerId: string, since: Date): Promise<number>;

  /** Devolve undefined se o e-mail já existe. */
  createUser(u: UserRecord): Promise<UserRecord | undefined>;
  getUserByEmail(email: string): Promise<UserRecord | undefined>;
  getUserById(id: string): Promise<UserRecord | undefined>;
  getUserByPreapproval(preapprovalId: string): Promise<UserRecord | undefined>;
  setUserPassword(id: string, passwordHash: string): Promise<void>;
  setUserPreapproval(id: string, preapprovalId: string): Promise<void>;
  setUserBilling(id: string, b: { plan: 'free' | 'pro'; proUntil?: Date; mpStatus?: string }): Promise<void>;

  insertSession(s: SessionRecord): Promise<void>;
  getSession(tokenHash: string): Promise<SessionRecord | undefined>;
  deleteSession(tokenHash: string): Promise<void>;
  /** Apaga as sessões da conta, exceto `exceptTokenHash` (se informado). */
  deleteUserSessions(userId: string, exceptTokenHash?: string): Promise<number>;
  deleteExpiredSessions(now: Date): Promise<number>;
}
