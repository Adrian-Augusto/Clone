import type {
  AnalysisRecord, CompletionData, JobRecord, JobStage, Repository,
} from '../../src/services/repository';

/** Repositório em memória usado SOMENTE nos testes (a produção usa PgRepository). */
export class MemoryRepo implements Repository {
  analyses = new Map<string, AnalysisRecord>();
  jobs = new Map<string, JobRecord>();

  async ping() {}
  async insertAnalysis(a: AnalysisRecord) { this.analyses.set(a.id, { ...a }); }
  async getAnalysis(id: string) { return this.analyses.get(id); }
  async findRecentAvailableAnalysis(url: string, since: Date) {
    return [...this.analyses.values()]
      .filter((a) => a.canonicalUrl === url && a.available && a.createdAt >= since && a.expiresAt > new Date())
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  }
  async deleteExpiredAnalyses(now: Date) {
    let n = 0;
    for (const [id, a] of this.analyses) {
      const hasJobs = [...this.jobs.values()].some((j) => j.analysisId === id);
      if (a.expiresAt < now && !hasJobs) { this.analyses.delete(id); n++; }
    }
    return n;
  }
  async insertJobOrGetExisting(job: JobRecord) {
    const ex = [...this.jobs.values()].find(
      (j) => j.dedupeKey === job.dedupeKey && ['queued', 'processing', 'completed'].includes(j.status),
    );
    if (ex) return { job: { ...ex }, created: false };
    const j: JobRecord = { ...job, status: 'queued', progress: 0, cancelRequested: false };
    this.jobs.set(j.id, j);
    return { job: { ...j }, created: true };
  }
  async getJob(id: string) { const j = this.jobs.get(id); return j ? { ...j } : undefined; }
  async listJobsByDevice(deviceId: string, limit: number) {
    return [...this.jobs.values()].filter((j) => j.deviceId === deviceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, limit).map((j) => ({ ...j }));
  }
  async countActiveByDevice(deviceId: string) {
    return [...this.jobs.values()].filter((j) => j.deviceId === deviceId && ['queued', 'processing'].includes(j.status)).length;
  }
  async countQueued() { return [...this.jobs.values()].filter((j) => j.status === 'queued').length; }
  async claimNext(workerId: string) {
    const j = [...this.jobs.values()]
      .filter((x) => x.status === 'queued' && !x.cancelRequested)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    if (!j) return undefined;
    Object.assign(j, { status: 'processing', stage: 'downloading', workerId, startedAt: new Date(), heartbeatAt: new Date() });
    return { ...j };
  }
  async updateProgress(id: string, progress: number, stage: JobStage) {
    const j = this.jobs.get(id);
    if (j && j.status === 'processing') Object.assign(j, { progress: Math.max(j.progress, Math.round(progress)), stage, heartbeatAt: new Date() });
  }
  async completeJob(id: string, d: CompletionData) {
    const j = this.jobs.get(id);
    if (!j || j.status !== 'processing' || j.cancelRequested) return;
    Object.assign(j, { status: 'completed', stage: undefined, progress: 100, ...d, finishedAt: new Date() });
  }
  async failJob(id: string, errorCode: string, expiresAt: Date) {
    const j = this.jobs.get(id);
    if (j && ['queued', 'processing'].includes(j.status)) Object.assign(j, { status: 'failed', stage: undefined, errorCode, finishedAt: new Date(), expiresAt });
  }
  async markCanceled(id: string, expiresAt: Date) {
    const j = this.jobs.get(id);
    if (j && ['queued', 'processing'].includes(j.status)) Object.assign(j, { status: 'canceled', stage: undefined, finishedAt: new Date(), expiresAt });
  }
  async requestCancel(id: string, expiresAt: Date) {
    const j = this.jobs.get(id);
    if (!j) return undefined;
    if (j.status === 'queued') Object.assign(j, { status: 'canceled', cancelRequested: true, finishedAt: new Date(), expiresAt });
    else if (j.status === 'processing') j.cancelRequested = true;
    return { ...j };
  }
  async cancelRequestedAmong(ids: string[]) { return ids.filter((id) => this.jobs.get(id)?.cancelRequested); }
  async failStale(before: Date, expiresAt: Date) {
    let n = 0;
    for (const j of this.jobs.values()) {
      if (j.status === 'processing' && j.heartbeatAt && j.heartbeatAt < before) {
        Object.assign(j, { status: 'failed', errorCode: 'TIMEOUT', finishedAt: new Date(), expiresAt }); n++;
      }
    }
    return n;
  }
  async listExpiredJobs(now: Date, limit: number) {
    return [...this.jobs.values()]
      .filter((j) => j.expiresAt && j.expiresAt < now && ['completed', 'failed', 'canceled'].includes(j.status))
      .slice(0, limit).map((j) => ({ ...j }));
  }
  async markExpired(id: string) {
    const j = this.jobs.get(id);
    if (j) { j.status = 'expired'; delete j.fileKey; delete j.thumbnailKey; }
  }
  async purgeJobsFinishedBefore(before: Date) {
    let n = 0;
    for (const [id, j] of this.jobs) if (j.status === 'expired' && j.finishedAt && j.finishedAt < before) { this.jobs.delete(id); n++; }
    return n;
  }
  async knownJobIds() {
    return new Set([...this.jobs.values()].filter((j) => ['queued', 'processing', 'completed'].includes(j.status)).map((j) => j.id));
  }
}
