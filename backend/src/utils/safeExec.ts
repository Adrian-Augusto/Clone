import { spawn } from 'node:child_process';

export interface ExecOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  /** Máximo de bytes guardados de stdout (evita estourar memória). */
  maxStdoutBytes?: number;
  cwd?: string;
  /** Chamado a cada linha de stdout/stderr (progresso). */
  onLine?: (line: string) => void;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export class ExecTimeoutError extends Error {
  constructor(cmd: string) {
    super(`Tempo esgotado ao executar ${cmd}`);
    this.name = 'ExecTimeoutError';
  }
}

export class ExecAbortedError extends Error {
  constructor(cmd: string) {
    super(`Execução cancelada: ${cmd}`);
    this.name = 'ExecAbortedError';
  }
}

/**
 * Executa um binário externo SEM shell: os argumentos são passados como array,
 * portanto entrada do usuário nunca é interpretada como comando.
 */
export function safeExec(file: string, args: readonly string[], opts: ExecOptions): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new ExecAbortedError(file));
      return;
    }
    const child = spawn(file, args, {
      shell: false,
      cwd: opts.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // Grupo de processos próprio: ao cancelar, matamos também os filhos (ffmpeg, etc.).
      detached: process.platform !== 'win32',
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '/tmp', LANG: 'C.UTF-8' },
    });

    const maxOut = opts.maxStdoutBytes ?? 20 * 1024 * 1024;
    let stdout = '';
    let stderr = '';
    let outBytes = 0;
    let settled = false;
    let abortedByCaller = false;
    let timedOut = false;

    const kill = () => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        /* processo já terminou */
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    const onAbort = () => {
      abortedByCaller = true;
      kill();
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fn();
    };

    const feedLines = (buf: string, tail: { v: string }) => {
      if (!opts.onLine) return;
      tail.v += buf;
      const parts = tail.v.split(/\r?\n|\r/);
      tail.v = parts.pop() ?? '';
      for (const p of parts) if (p) opts.onLine(p);
    };
    const outTail = { v: '' };
    const errTail = { v: '' };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => {
      outBytes += Buffer.byteLength(d);
      if (outBytes <= maxOut) stdout += d;
      else kill();
      feedLines(d, outTail);
    });
    child.stderr.on('data', (d: string) => {
      if (stderr.length < 64 * 1024) stderr += d;
      feedLines(d, errTail);
    });
    child.on('error', (err) => finish(() => reject(err)));
    child.on('close', (code) => {
      finish(() => {
        if (abortedByCaller) reject(new ExecAbortedError(file));
        else if (timedOut) reject(new ExecTimeoutError(file));
        else if (outBytes > maxOut) reject(new Error('Saída do processo excedeu o limite'));
        else resolve({ stdout, stderr, code });
      });
    });
  });
}
