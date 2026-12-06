import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../services/api';
import { downloadToDevice, saveToGallery } from '../services/files';
import { detectPlatform, extractUrl } from '../services/platform';
import type { AnalysisResponse, JobResponse } from '../types/api';
import type { FlowState } from '../types/app';
import { useHistory } from './useHistory';
import { useSettings } from './useSettings';

const POLL_MS = 1500;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ApiError('CANCELED', 0, 'Operação cancelada.'));
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new ApiError('CANCELED', 0, 'Operação cancelada.'));
    }, { once: true });
  });
}

const STAGE_LABEL: Record<string, string> = {
  downloading: 'Obtendo o vídeo…',
  processing: 'Verificando e otimizando o arquivo…',
  finalizing: 'Finalizando…',
};

export function useDownloadFlow() {
  const { api, settings } = useSettings();
  const history = useHistory();
  const [input, setInput] = useState('');
  const [state, setState] = useState<FlowState>({ kind: 'idle' });
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [quality, setQuality] = useState('best');
  const abortRef = useRef<AbortController | null>(null);
  const jobRef = useRef<string | null>(null);
  const sourceRef = useRef('');

  useEffect(() => () => abortRef.current?.abort(), []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    jobRef.current = null;
    setInput('');
    setAnalysis(null);
    setQuality('best');
    setState({ kind: 'idle' });
  }, []);

  const onChangeInput = useCallback((text: string) => {
    setInput(text);
    // Mudar o link invalida a análise anterior.
    setAnalysis(null);
    setState((s) => (s.kind === 'idle' ? s : { kind: 'idle' }));
  }, []);

  const analyze = useCallback(async (override?: string) => {
    const raw = (override ?? input).trim();
    const url = extractUrl(raw) ?? raw;
    if (!url) return;
    if (!detectPlatform(url)) {
      setState({ kind: 'unavailable', message: 'Por enquanto só aceitamos links do TikTok e do Instagram.' });
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    sourceRef.current = url;
    setInput(url);
    setAnalysis(null);
    setState({ kind: 'analyzing' });
    try {
      const a = await api.analyze(url, ctrl.signal);
      if (!a.available) {
        setState({ kind: 'unavailable', message: a.reason?.message ?? 'Este conteúdo não está disponível.' });
        return;
      }
      setAnalysis(a);
      setQuality(a.qualities[0]?.id ?? 'best');
      setState({ kind: 'ready', analysisId: a.analysisId });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setState({ kind: 'failed', message: err instanceof ApiError ? err.userMessage : 'Algo deu errado. Tente novamente.' });
    }
  }, [api, input]);

  const finishLocalDownload = useCallback(async (job: JobResponse, ctrl: AbortController) => {
    if (!job.file) throw new ApiError('INTERNAL', 0, 'O servidor não devolveu o arquivo.');
    setState({ kind: 'downloading', progress: 0 });
    const local = await downloadToDevice({
      url: job.file.downloadUrl,
      jobId: job.id,
      fileName: job.file.name,
      signal: ctrl.signal,
      onProgress: (f) => setState({ kind: 'downloading', progress: f }),
    });
    let saved = false;
    if (settings.autoSaveToGallery) {
      try {
        saved = await saveToGallery(local.uri);
      } catch {
        saved = false;
      }
    }
    history.patch(job.id, {
      status: 'completed',
      fileUri: local.uri,
      fileName: local.fileName,
      sizeBytes: local.sizeBytes || job.file.sizeBytes,
      ...(job.file.durationSeconds !== undefined ? { durationSeconds: job.file.durationSeconds } : {}),
      ...(job.file.thumbnailUrl ? { thumbnailUrl: job.file.thumbnailUrl } : {}),
      remote: false,
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setState({ kind: 'completed', fileUri: local.uri, savedToGallery: saved });
  }, [history, settings.autoSaveToGallery]);

  const start = useCallback(async () => {
    if (!analysis) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setState({ kind: 'started' });
    try {
      let job = await api.startDownload(analysis.analysisId, quality, ctrl.signal);
      jobRef.current = job.id;
      history.upsert({
        id: job.id,
        platform: analysis.platform,
        title: analysis.video?.title ?? `Vídeo do ${analysis.platform === 'tiktok' ? 'TikTok' : 'Instagram'}`,
        sourceUrl: sourceRef.current,
        quality,
        createdAt: new Date().toISOString(),
        status: 'processing',
        ...(analysis.video?.thumbnailUrl ? { thumbnailUrl: analysis.video.thumbnailUrl } : {}),
        ...(analysis.video?.durationSeconds ? { durationSeconds: analysis.video.durationSeconds } : {}),
      });

      while (job.status === 'queued' || job.status === 'processing') {
        setState({ kind: 'processing', progress: job.progress, ...(job.stage ? { stage: STAGE_LABEL[job.stage] ?? '' } : {}) });
        await sleep(POLL_MS, ctrl.signal);
        job = await api.getJob(job.id, ctrl.signal);
      }

      if (job.status === 'completed') {
        await finishLocalDownload(job, ctrl);
      } else if (job.status === 'canceled') {
        history.patch(job.id, { status: 'canceled' });
        setState({ kind: 'ready', analysisId: analysis.analysisId });
      } else {
        const message = job.error?.message ?? 'Não foi possível processar este vídeo.';
        history.patch(job.id, { status: 'failed', errorMessage: message });
        setState({ kind: 'failed', message });
      }
    } catch (err) {
      const id = jobRef.current;
      if (ctrl.signal.aborted) {
        if (id) history.patch(id, { status: 'canceled' });
        return;
      }
      const message = err instanceof ApiError ? err.userMessage : 'Não foi possível baixar o arquivo. Tente novamente.';
      if (id) history.patch(id, { status: 'failed', errorMessage: message });
      setState({ kind: 'failed', message });
    }
  }, [analysis, api, finishLocalDownload, history, quality]);

  const cancel = useCallback(async () => {
    const id = jobRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    if (id) {
      history.patch(id, { status: 'canceled' });
      jobRef.current = null;
      try {
        await api.cancelJob(id);
      } catch {
        /* o servidor encerra por expiração mesmo que a chamada falhe */
      }
    }
    setState(analysis ? { kind: 'ready', analysisId: analysis.analysisId } : { kind: 'idle' });
  }, [analysis, api, history]);

  return { input, onChangeInput, state, analysis, quality, setQuality, analyze, start, cancel, reset };
}
