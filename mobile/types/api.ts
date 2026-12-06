export type PlatformId = 'tiktok' | 'instagram';

export interface QualityOption {
  id: string;
  label: string;
  height?: number;
  width?: number;
  fps?: number;
  sizeBytes?: number;
  sizeIsApproximate?: boolean;
}

export interface VideoInfo {
  title?: string;
  uploader?: string;
  durationSeconds?: number;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
}

export interface AnalysisResponse {
  analysisId: string;
  platform: PlatformId;
  available: boolean;
  reason?: { code: string; message: string };
  video?: VideoInfo;
  qualities: QualityOption[];
  formats: string[];
  expiresAt: string;
}

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'canceled' | 'expired';

export interface JobFile {
  name: string;
  sizeBytes?: number;
  durationSeconds?: number;
  width?: number;
  height?: number;
  codec?: string;
  downloadUrl: string;
  thumbnailUrl?: string;
  urlExpiresAt: string;
  expiresAt?: string;
}

export interface JobResponse {
  id: string;
  analysisId: string;
  status: JobStatus;
  stage?: 'downloading' | 'processing' | 'finalizing';
  progress: number;
  platform: PlatformId;
  format: string;
  quality: string;
  title?: string;
  deduplicated?: boolean;
  error?: { code: string; message: string };
  file?: JobFile;
  createdAt: string;
  finishedAt?: string;
}
