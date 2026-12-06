import { Directory, File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';

function videosDir(): Directory {
  const dir = new Directory(Paths.document, 'videos');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

function safeName(name: string, fallback: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9 ._-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return cleaned && cleaned !== '.mp4' ? cleaned : fallback;
}

/** Baixa o arquivo do link temporário para a pasta do app, com progresso e cancelamento. */
export async function downloadToDevice(opts: {
  url: string;
  jobId: string;
  fileName: string;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<{ uri: string; sizeBytes: number; fileName: string }> {
  const dir = videosDir();
  const name = safeName(opts.fileName, 'video.mp4');
  const target = new File(dir, `${opts.jobId.slice(0, 8)}-${name}`);
  if (target.exists) target.delete();
  const file = await File.downloadFileAsync(opts.url, target, {
    signal: opts.signal,
    onProgress: ({ bytesWritten, totalBytes }) => {
      if (totalBytes > 0) opts.onProgress?.(Math.min(1, bytesWritten / totalBytes));
    },
  });
  return { uri: file.uri, sizeBytes: file.size ?? 0, fileName: name };
}

export function fileExists(uri?: string): boolean {
  if (!uri) return false;
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

export function deleteLocalFile(uri?: string): void {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    /* já removido */
  }
}

export async function saveToGallery(uri: string): Promise<boolean> {
  const perm = await MediaLibrary.requestPermissionsAsync(true);
  if (!perm.granted) return false;
  await MediaLibrary.Asset.create(uri);
  return true;
}

export async function shareFile(uri: string): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  await Sharing.shareAsync(uri, { mimeType: 'video/mp4', dialogTitle: 'Compartilhar vídeo', UTI: 'public.mpeg-4' });
  return true;
}

/** Abre no visualizador do sistema quando possível; senão cai para o menu de compartilhamento. */
export async function openFile(uri: string): Promise<boolean> {
  try {
    const f = new File(uri);
    if (await File.canPreview(f)) {
      await f.preview();
      return true;
    }
  } catch {
    /* tenta o compartilhamento */
  }
  return shareFile(uri);
}

export function clearAllDownloads(): void {
  const dir = new Directory(Paths.document, 'videos');
  if (dir.exists) dir.delete();
}
