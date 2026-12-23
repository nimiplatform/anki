import path from 'node:path';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, net, protocol, session, shell, webContents } from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import { AnkiRslibBackend, isNimiAnkiApiPath } from './backend.js';
import {
  generateNimiAnkiHostKey,
  injectHostKeyMetaIntoHtml,
  isAuthorizedNimiAnkiApiRequest,
} from './host-api-security.js';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

try {
  configureNimiElectronAppHostProfile(app);
} catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${error instanceof Error ? error.message : String(error)}\n`);
  app.exit(78);
  throw error;
}

const {
  createNimiElectronAppChromeHost,
  isAllowedElectronRendererUrl,
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
  registerNimiElectronAppBridge,
} = await import('@nimiplatform/kit/shell/electron/main');

const APP_ID = 'io.github.nimiplatform.anki';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.io.github.nimiplatform.anki';
const IS_PRODUCTION_BUNDLE =
  typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined' && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
const appIconPath = path.join(
  currentDir,
  process.platform === 'win32'
    ? 'app-icon.ico'
    : process.platform === 'darwin'
      ? 'app-icon-macos.png'
      : 'app-icon.png',
);
if (IS_PRODUCTION_BUNDLE && !existsSync(appIconPath)) {
  throw new Error('Packaged App icon is missing.');
}
const windowIcon = existsSync(appIconPath) ? appIconPath : undefined;
const preloadPath = path.join(currentDir, 'preload.cjs');
const productionRendererUrl = 'https://anki.invalid/';
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];

let quitting = false;
let shutdownCompleted = false;
const hostApiKey = generateNimiAnkiHostKey();
let backend: AnkiRslibBackend | undefined;

app.setName('Anki');
if (process.platform === 'win32') {
  app.setAppUserModelId(IS_PRODUCTION_BUNDLE ? NATIVE_BUNDLE_IDENTIFIER : `ai.nimi.dev.apps.${APP_ID}`);
}

const chromeHost = createNimiElectronAppChromeHost({
  metadata: { name: 'Anki', version: '25.9.0' },
  allowedRendererUrls,
  app,
  titleBarStyle: 'native',
  menu: {
    buildFromTemplate: (template) =>
      Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]),
    setApplicationMenu: (menu) => Menu.setApplicationMenu(menu as Electron.Menu | null),
  },
});

protocol.registerSchemesAsPrivileged([NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION]);

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function jsonApiResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "sandbox; default-src 'none'",
      'x-content-type-options': 'nosniff',
    },
  });
}

async function handleAnkiHostApi(pathname: string, request: Request): Promise<Response> {
  if (!backend) {
    return jsonApiResponse({ ok: false, error: 'Anki rslib backend is not running.' }, 503);
  }
  const subPath = pathname.slice('/api/nimi-anki'.length) || '/';
  if (subPath === '/open-data-dir' && request.method === 'POST') {
    await shell.openPath(backend.getCollectionDir());
    return jsonApiResponse({ ok: true, collectionDir: backend.getCollectionDir() });
  }
  try {
    return await backend.proxyRequest(subPath, request);
  } catch (error) {
    return jsonApiResponse(
      { ok: false, error: error instanceof Error ? error.message : 'Anki rslib backend request failed.' },
      502,
    );
  }
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !IS_PRODUCTION_BUNDLE && windowIcon) {
    app.dock?.setIcon(windowIcon);
  }

  const renderer = new URL(rendererUrl);
  backend = new AnkiRslibBackend({
    appRoot,
    userDataDir: app.getPath('userData'),
    packaged: IS_PRODUCTION_BUNDLE,
  });
  void backend.waitForReady().then(
    (info) => {
      process.stdout.write(
        `[anki-rslib] Ready on ${info.origin} (collection: ${info.collectionDir})\n`,
      );
    },
    (error: unknown) => {
      process.stderr.write(
        `[anki-rslib] ${error instanceof Error ? error.message : String(error)}\n`,
      );
    },
  );

  registerNimiElectronAppBridge({
    chromeHost,
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
  });

  protocol.handle(renderer.protocol.slice(0, -1), async (request) => {
    const url = new URL(request.url);
    if (url.host !== renderer.host) {
      return new Response(null, { status: 403 });
    }

    if (isNimiAnkiApiPath(url.pathname)) {
      if (!isAuthorizedNimiAnkiApiRequest(request, renderer.origin, hostApiKey)) {
        return new Response(null, { status: 403 });
      }
      return handleAnkiHostApi(url.pathname, request);
    }

    const isRendererIndex = url.pathname === '/' || url.pathname === '/index.html';

    if (developmentRendererUrl) {
      const upstream = await net.fetch(request, { bypassCustomProtocolHandlers: true });
      const contentType = upstream.headers.get('content-type') || '';
      if (isRendererIndex && upstream.ok && contentType.toLowerCase().includes('text/html')) {
        const html = injectHostKeyMetaIntoHtml(await upstream.text(), hostApiKey);
        const headers = new Headers(upstream.headers);
        headers.set('content-type', 'text/html; charset=utf-8');
        headers.set('cache-control', 'no-store');
        headers.delete('content-length');
        return new Response(html, { status: upstream.status, headers });
      }
      return upstream;
    }

    const baseDir = path.join(appRoot, 'dist', 'renderer');
    const requestedPath = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const resolvedFile = path.resolve(baseDir, `.${requestedPath}`);
    const normalizedBase = path.resolve(baseDir);
    const within =
      process.platform === 'win32'
        ? resolvedFile.toLowerCase().startsWith(`${normalizedBase.toLowerCase()}${path.sep}`)
        : resolvedFile.startsWith(`${normalizedBase}${path.sep}`);
    if (within && existsSync(resolvedFile) && statSync(resolvedFile).isFile()) {
      if (isRendererIndex) {
        const html = injectHostKeyMetaIntoHtml(readFileSync(resolvedFile, 'utf8'), hostApiKey);
        return new Response(html, {
          status: 200,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
          },
        });
      }
      return net.fetch(pathToFileURL(resolvedFile).href);
    }
    return new Response(null, { status: 404 });
  });

  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && BrowserWindow.getAllWindows().length === 0) {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  quitting = true;
  const activeBackend = backend;
  if (!activeBackend || shutdownCompleted) {
    return;
  }
  event.preventDefault();
  backend = undefined;
  void activeBackend.stop().finally(() => {
    shutdownCompleted = true;
    app.exit(0);
  });
});

async function createMainWindow(): Promise<void> {
  const renderer = new URL(rendererUrl);
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 720,
    minHeight: 560,
    title: 'Anki',
    icon: windowIcon,
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  chromeHost.bindWindow(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (
      !parsed ||
      !isAllowedElectronRendererUrl(url, allowedRendererUrls) ||
      isNimiAnkiApiPath(parsed.pathname)
    ) {
      event.preventDefault();
      if (parsed && parsed.origin !== renderer.origin && isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
    }
  });

  if (!quitting) {
    await win.loadURL(rendererUrl);
  }
}

function readDevelopmentRendererUrl(): string {
  const flag = '--nimi-dev-renderer-url';
  const prefix = '--nimi-dev-renderer-url=';
  const hasDevArg = process.argv.some((value) => value === flag || value.startsWith(prefix));
  if (IS_PRODUCTION_BUNDLE && hasDevArg) {
    throw new Error('Production Electron bundle rejects --nimi-dev-renderer-url.');
  }
  if (process.argv.includes(flag)) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const values = process.argv.filter((value) => value.startsWith(prefix));
  if (values.length === 0) return '';
  if (values.length !== 1) throw new Error('Nimi development renderer URL must be singular.');
  const raw = values[0]!.slice(prefix.length);
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase()) ||
    !parsed.port
  ) {
    throw new Error('Nimi development renderer URL must be exact loopback.');
  }
  return parsed.origin;
}
