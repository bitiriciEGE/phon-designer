const { app, BrowserWindow, desktopCapturer, ipcMain, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');

const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = 8765;
const BACKEND_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const VENV_PYTHON = path.join(PROJECT_ROOT, 'backend', '.venv', 'Scripts', 'python.exe');
const DIST_INDEX = path.join(__dirname, '..', 'dist', 'index.html');
const ICON_PATH = path.join(__dirname, '..', 'build', 'icon.ico');

// Generate a cryptographically strong per-session token for backend API & WS auth
let sessionToken = crypto.randomBytes(32).toString('base64url');

let mainWindow = null;
let backendProcess = null;
let ownsBackend = false;

function getDataDir() {
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'data');
  }
  return PROJECT_ROOT;
}

function getRuntimeStateFile() {
  return path.join(getDataDir(), '.cache', 'runtime.json');
}

function loadExistingRuntimeToken() {
  try {
    const file = getRuntimeStateFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (parsed && typeof parsed.token === 'string' && parsed.token.length >= 16) {
        return parsed.token;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

// True only if the process on the port proves it already knows `token`,
// so the token is never handed to an unrelated process that grabbed the port.
function checkHealth(token) {
  if (!token) return Promise.resolve(false);
  return new Promise((resolve) => {
    const nonce = crypto.randomBytes(24).toString('hex');
    const req = http.get(`${BACKEND_URL}/api/health?nonce=${nonce}`, { timeout: 1200 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 4096) req.destroy();
      });
      res.on('close', () => resolve(false));
      res.on('end', () => {
        try {
          const expected = crypto.createHmac('sha256', token).update(nonce).digest('hex');
          resolve(res.statusCode === 200 && JSON.parse(body).proof === expected);
        } catch {
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForBackend(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await checkHealth(sessionToken)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

function resolveBackendCommand() {
  if (app.isPackaged) {
    const frozenExe = path.join(process.resourcesPath, 'backend', 'phon-designer-backend.exe');
    return { command: frozenExe, args: ['--mode', 'api'], cwd: path.dirname(frozenExe) };
  }
  return {
    command: VENV_PYTHON,
    args: ['-m', 'phon_designer.api_server'],
    cwd: path.join(PROJECT_ROOT, 'backend'),
  };
}

async function ensureBackendRunning() {
  const existingTok = loadExistingRuntimeToken();
  if (await checkHealth(existingTok)) {
    sessionToken = existingTok;
    return true;
  }

  const { command, args, cwd } = resolveBackendCommand();
  if (!fs.existsSync(command)) {
    console.error(`[Phon Designer] Backend binary not found: ${command}`);
    return false;
  }

  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  const env = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUNBUFFERED: '1',
    PHON_API_TOKEN: sessionToken,
    PHON_DATA_DIR: dataDir,
  };

  backendProcess = spawn(command, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  ownsBackend = true;

  backendProcess.stdout.on('data', (chunk) => {
    process.stdout.write(`[backend] ${chunk}`);
  });
  backendProcess.stderr.on('data', (chunk) => {
    process.stderr.write(`[backend] ${chunk}`);
  });
  backendProcess.on('exit', (code) => {
    console.log(`[Phon Designer] Backend exited with code ${code}`);
    backendProcess = null;
    ownsBackend = false;
  });

  return await waitForBackend(30000);
}

function stopBackend() {
  if (ownsBackend && backendProcess) {
    const pid = backendProcess.pid;
    try {
      if (process.platform === 'win32' && Number.isInteger(pid) && pid > 0) {
        spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(pid), '/f', '/t'], {
          windowsHide: true,
        });
      } else {
        backendProcess.kill('SIGTERM');
      }
    } catch (err) {
      console.error('[Phon Designer] Failed to stop backend:', err);
    }
    backendProcess = null;
    ownsBackend = false;
  }
}

function isAllowedNavigation(url) {
  const devUrl = process.env.ELECTRON_DEV_URL;
  try {
    if (devUrl && new URL(url).origin === new URL(devUrl).origin) {
      return true;
    }
  } catch {
    return false;
  }
  const allowedFile = pathToFileURL(DIST_INDEX).href;
  return url === allowedFile || url.startsWith(`${allowedFile}#`) || url.startsWith(`${allowedFile}?`);
}

function configureCsp() {
  const devUrl = process.env.ELECTRON_DEV_URL;
  const csp = devUrl
    ? "default-src 'self' http://localhost:5173 ws://localhost:5173; img-src 'self' data: blob: http://127.0.0.1:8765 http://localhost:5173; media-src 'self' blob: mediastream:; connect-src 'self' http://127.0.0.1:8765 ws://127.0.0.1:8765 http://localhost:5173 ws://localhost:5173; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' http://localhost:5173;"
    : "default-src 'self'; img-src 'self' data: blob: http://127.0.0.1:8765; media-src 'self' blob: mediastream:; connect-src 'self' http://127.0.0.1:8765 ws://127.0.0.1:8765; style-src 'self' 'unsafe-inline'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';";

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...details.responseHeaders };
    if (details.url.startsWith('file://') || (devUrl && details.url.startsWith(devUrl))) {
      responseHeaders['Content-Security-Policy'] = [csp];
    }
    callback({ responseHeaders });
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 920,
    minWidth: 1120,
    minHeight: 740,
    backgroundColor: '#09090d',
    title: 'Phon Designer — iPhone Ana Ekran & MCP Stüdyosu',
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (typeof url === 'string' && url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
    }
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(DIST_INDEX);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('phon:get-config', () => ({
  apiBaseUrl: BACKEND_URL,
  wsUrl: `ws://${BACKEND_HOST}:${BACKEND_PORT}/ws`,
  apiToken: sessionToken,
  isPackaged: app.isPackaged,
}));

ipcMain.handle('phon:open-external', async (_event, url) => {
  if (typeof url === 'string' && url.startsWith('https://')) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('phon:list-windows', async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    return sources
      .filter((s) => s.name && !s.name.includes('Phon Designer'))
      .map((s) => ({ id: s.id, name: s.name }));
  } catch {
    return [];
  }
});

// Single-instance lock so double-clicking the shortcut focuses the open window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    configureCsp();
    await ensureBackendRunning();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('before-quit', () => {
    stopBackend();
  });

  app.on('window-all-closed', () => {
    stopBackend();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
