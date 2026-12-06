import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { deleteLocalFile, fileExists } from '../services/files';
import { loadHistory, saveHistory } from '../services/storage';
import type { JobResponse } from '../types/api';
import type { HistoryItem } from '../types/app';
import { useSettings } from './useSettings';

interface Ctx {
  items: HistoryItem[];
  loaded: boolean;
  upsert: (item: HistoryItem) => void;
  patch: (id: string, patch: Partial<HistoryItem>) => void;
  remove: (id: string, deleteFile?: boolean) => void;
  clear: () => void;
  /** Reconcilia itens "em processamento" e, se habilitado, mescla o histórico do servidor. */
  refresh: () => Promise<void>;
}

const HistoryContext = createContext<Ctx | null>(null);

function fromJob(job: JobResponse, existing?: HistoryItem): HistoryItem {
  const status: HistoryItem['status'] =
    job.status === 'completed' ? 'completed' : job.status === 'failed' ? 'failed' : job.status === 'canceled' || job.status === 'expired' ? 'canceled' : 'processing';
  return {
    id: job.id,
    platform: job.platform,
    title: existing?.title ?? job.title ?? `Vídeo do ${job.platform === 'tiktok' ? 'TikTok' : 'Instagram'}`,
    sourceUrl: existing?.sourceUrl ?? '',
    quality: job.quality,
    createdAt: existing?.createdAt ?? job.createdAt,
    status,
    ...(job.file?.sizeBytes !== undefined ? { sizeBytes: job.file.sizeBytes } : existing?.sizeBytes !== undefined ? { sizeBytes: existing.sizeBytes } : {}),
    ...(job.file?.durationSeconds !== undefined ? { durationSeconds: job.file.durationSeconds } : {}),
    ...(existing?.fileUri ? { fileUri: existing.fileUri } : {}),
    ...(job.file?.name ? { fileName: job.file.name } : existing?.fileName ? { fileName: existing.fileName } : {}),
    ...(job.file?.thumbnailUrl ? { thumbnailUrl: job.file.thumbnailUrl } : existing?.thumbnailUrl ? { thumbnailUrl: existing.thumbnailUrl } : {}),
    ...(job.error?.message ? { errorMessage: job.error.message } : {}),
    ...(existing ? {} : { remote: true }),
  };
}

export function HistoryProvider({ children }: { children: React.ReactNode }) {
  const { settings, api, loaded: settingsLoaded } = useSettings();
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HistoryItem[]>([]);

  const commit = useCallback((next: HistoryItem[]) => {
    ref.current = next;
    setItems(next);
    void saveHistory(next);
  }, []);

  useEffect(() => {
    void loadHistory().then((h) => {
      ref.current = h;
      setItems(h);
      setLoaded(true);
    });
  }, []);

  const upsert = useCallback((item: HistoryItem) => {
    const others = ref.current.filter((i) => i.id !== item.id);
    commit([item, ...others]);
  }, [commit]);

  const patch = useCallback((id: string, p: Partial<HistoryItem>) => {
    commit(ref.current.map((i) => (i.id === id ? { ...i, ...p } : i)));
  }, [commit]);

  const remove = useCallback((id: string, deleteFile = true) => {
    const it = ref.current.find((i) => i.id === id);
    if (it && deleteFile) deleteLocalFile(it.fileUri);
    commit(ref.current.filter((i) => i.id !== id));
  }, [commit]);

  const clear = useCallback(() => {
    for (const i of ref.current) deleteLocalFile(i.fileUri);
    commit([]);
  }, [commit]);

  const refresh = useCallback(async () => {
    if (!settings.apiUrl) return;
    try {
      let next = [...ref.current];
      // Itens que ficaram "em processamento" (app fechado no meio): consulta o servidor.
      for (const it of next.filter((i) => i.status === 'processing')) {
        try {
          const job = await api.getJob(it.id);
          next = next.map((x) => (x.id === it.id ? { ...x, ...fromJob(job, x), fileUri: x.fileUri } : x));
        } catch {
          next = next.map((x) => (x.id === it.id ? { ...x, status: 'failed', errorMessage: 'Não foi possível confirmar este download.' } : x));
        }
      }
      if (settings.syncHistory) {
        const jobs = await api.listJobs();
        for (const job of jobs) {
          const existing = next.find((i) => i.id === job.id);
          if (!existing) next.push(fromJob(job));
          else if (existing.status === 'processing') next = next.map((x) => (x.id === job.id ? { ...fromJob(job, x), fileUri: x.fileUri } : x));
        }
      }
      commit(next);
    } catch {
      /* offline: mantém o histórico local */
    }
  }, [api, commit, settings.apiUrl, settings.syncHistory]);

  useEffect(() => {
    if (loaded && settingsLoaded) void refresh();
  }, [loaded, settingsLoaded, refresh]);

  const value = useMemo(() => ({ items, loaded, upsert, patch, remove, clear, refresh }), [items, loaded, upsert, patch, remove, clear, refresh]);
  return <HistoryContext.Provider value={value}>{children}</HistoryContext.Provider>;
}

export function useHistory(): Ctx {
  const ctx = useContext(HistoryContext);
  if (!ctx) throw new Error('useHistory fora do HistoryProvider');
  return ctx;
}

export { fileExists };
