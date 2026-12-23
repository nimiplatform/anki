import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export interface AnkiBackendOptions {
  readonly appRoot: string;
  readonly userDataDir: string;
  readonly packaged: boolean;
}

export interface AnkiBackendInfo {
  readonly origin: string;
  readonly port: number;
  readonly token: string;
  readonly collectionDir: string;
  readonly binaryPath: string;
}

export function isNimiAnkiApiPath(pathname: string): boolean {
  return pathname === '/api/nimi-anki' || pathname.startsWith('/api/nimi-anki/');
}

export class AnkiRslibBackend {
  private readonly options: AnkiBackendOptions;
  private readonly collectionDir: string;
  private readonly token: string;
  private child: ChildProcess | null = null;
  private readyPromise: Promise<AnkiBackendInfo> | null = null;
  private info: AnkiBackendInfo | null = null;
  private stopped = false;

  constructor(options: AnkiBackendOptions) {
    this.options = options;
    this.collectionDir = path.join(options.userDataDir, 'anki-collection');
    this.token = randomBytes(24).toString('hex');
  }

  getCollectionDir(): string {
    return this.collectionDir;
  }

  private resolveBinaryPath(): string {
    const exeName = process.platform === 'win32' ? 'nimi-anki-server.exe' : 'nimi-anki-server';
    const candidates: string[] = [];
    if (this.options.packaged) {
      candidates.push(path.join(process.resourcesPath, 'anki-server', exeName));
    }
    candidates.push(
      path.join(this.options.appRoot, 'dist-rust', exeName),
      path.join(this.options.appRoot, 'target', 'release', exeName),
      path.join(this.options.appRoot, 'target', 'debug', exeName),
    );
    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    throw new Error(
      `Anki rslib sidecar binary (${exeName}) not found. Run "pnpm run build:rust" first.`,
    );
  }

  waitForReady(): Promise<AnkiBackendInfo> {
    if (!this.readyPromise) {
      this.readyPromise = this.start();
    }
    return this.readyPromise;
  }

  private async start(): Promise<AnkiBackendInfo> {
    mkdirSync(this.collectionDir, { recursive: true });
    const binaryPath = this.resolveBinaryPath();

    const child = spawn(
      binaryPath,
      ['--port', '0', '--data-dir', this.collectionDir, '--token', this.token],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    this.child = child;

    const port = await new Promise<number>((resolve, reject) => {
      let stdoutBuf = '';
      let stderrBuf = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`Timed out waiting for nimi-anki-server startup. stderr=${stderrBuf}`));
        }
      }, 20_000);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdoutBuf += chunk.toString('utf8');
        const match = /NIMI_ANKI_READY\s+port=(\d+)/u.exec(stdoutBuf);
        if (match && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve(Number(match[1]));
        }
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
      });

      child.once('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });

      child.once('exit', (code, signal) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(
            new Error(
              `nimi-anki-server exited prematurely (code=${String(code)}, signal=${String(signal)}): ${stderrBuf}`,
            ),
          );
        }
      });
    });

    const origin = `http://127.0.0.1:${port}`;
    const health = await fetch(`${origin}/health`);
    if (!health.ok) {
      throw new Error(`nimi-anki-server /health failed (${health.status})`);
    }

    this.info = {
      origin,
      port,
      token: this.token,
      collectionDir: this.collectionDir,
      binaryPath,
    };
    return this.info;
  }

  async proxyRequest(subPath: string, request: Request): Promise<Response> {
    const info = await this.waitForReady();
    const incomingUrl = new URL(request.url);
    const targetPath = subPath === '/health' ? '/health' : `/api${subPath}`;
    const targetUrl = `${info.origin}${targetPath}${incomingUrl.search}`;

    const headers = new Headers();
    headers.set('x-nimi-anki-token', info.token);
    const contentType = request.headers.get('content-type');
    if (contentType) {
      headers.set('content-type', contentType);
    }

    const method = request.method.toUpperCase();
    const body =
      method === 'GET' || method === 'HEAD'
        ? undefined
        : Buffer.from(await request.arrayBuffer());

    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body,
    });

    const respHeaders = new Headers();
    const upstreamType = upstream.headers.get('content-type');
    if (upstreamType) respHeaders.set('content-type', upstreamType);
    const disposition = upstream.headers.get('content-disposition');
    if (disposition) respHeaders.set('content-disposition', disposition);
    respHeaders.set('cache-control', 'no-store');
    respHeaders.set('x-content-type-options', 'nosniff');

    const payload = Buffer.from(await upstream.arrayBuffer());
    return new Response(payload, {
      status: upstream.status,
      headers: respHeaders,
    });
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) {
      return;
    }
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(killTimer);
        resolve();
      }
    });
  }
}
