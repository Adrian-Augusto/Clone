import type { PlatformId } from './api';

export type HistoryStatus = 'processing' | 'completed' | 'failed' | 'canceled';

export interface HistoryItem {
  /** id do job no servidor */
  id: string;
  platform: PlatformId;
  title: string;
  sourceUrl: string;
  quality: string;
  createdAt: string;
  status: HistoryStatus;
  sizeBytes?: number;
  durationSeconds?: number;
  /** Caminho do arquivo no aparelho (se baixado). */
  fileUri?: string;
  fileName?: string;
  thumbnailUrl?: string;
  errorMessage?: string;
  /** Veio da sincronização e ainda não foi baixado neste aparelho. */
  remote?: boolean;
}

export interface Settings {
  apiUrl: string;
  autoPaste: boolean;
  autoSaveToGallery: boolean;
  syncHistory: boolean;
}

export type FlowState =
  | { kind: 'idle' }
  | { kind: 'analyzing' }
  | { kind: 'unavailable'; message: string }
  | { kind: 'ready'; analysisId: string }
  | { kind: 'started' }
  | { kind: 'processing'; progress: number; stage?: string }
  | { kind: 'downloading'; progress: number }
  | { kind: 'completed'; fileUri: string; savedToGallery: boolean }
  | { kind: 'failed'; message: string };
