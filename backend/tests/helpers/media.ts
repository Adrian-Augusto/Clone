import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function tmpDir(prefix = 'vd-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function ff(args: string[]): void {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' });
}

const SRC = ['-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2'];

/** Gera vídeos reais com FFmpeg para os testes. */
export function makeFixtures(dir: string) {
  const h264 = path.join(dir, 'h264.mp4');
  ff([...SRC, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', h264]);
  const hevc = path.join(dir, 'hevc.mp4');
  ff([...SRC, '-c:v', 'libx265', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', hevc]);
  const vp9 = path.join(dir, 'vp9.webm');
  ff([...SRC, '-c:v', 'libvpx-vp9', '-b:v', '200k', '-c:a', 'libopus', '-shortest', vp9]);
  const mkvH264 = path.join(dir, 'h264.mkv');
  ff([...SRC, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', mkvH264]);
  const opusMp4 = path.join(dir, 'h264-opus.mp4');
  ff([...SRC, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-strict', '-2', '-shortest', opusMp4]);
  const truncated = path.join(dir, 'truncated.mp4');
  const buf = fs.readFileSync(h264);
  fs.writeFileSync(truncated, buf.subarray(0, Math.floor(buf.length / 2)));
  const fakeMp4 = path.join(dir, 'fake.mp4');
  fs.writeFileSync(fakeMp4, '<html><body>not a video at all, just text pretending</body></html>'.repeat(5));
  const empty = path.join(dir, 'empty.mp4');
  fs.writeFileSync(empty, '');
  return { h264, hevc, vp9, mkvH264, opusMp4, truncated, fakeMp4, empty };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs = 15000, stepMs = 50): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await cond()) return;
    await sleep(stepMs);
  }
  throw new Error('waitFor: tempo esgotado');
}
