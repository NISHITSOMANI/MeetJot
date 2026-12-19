require('dotenv').config();
const { app, BrowserWindow, Menu, shell, ipcMain, Notification, Tray, nativeImage, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { PipelineManager, dbCommand } = require('./process_recording');
const { OllamaManager } = require('./ollama_manager');
const { resolvePython, pythonEnv, runPythonJson, killTree, checkPythonEnvironment, IS_BUNDLED_RUNTIME } = require('./python_runner');

// One data folder for dev and installed builds: %APPDATA%\meet-jot. The Python side
// (license service, database, audio output checks) uses the same folder.
app.setPath('userData', path.join(app.getPath('appData'), 'meet-jot'));
process.env.MEETJOT_USERDATA_DIR = app.getPath('userData');
if (app.isPackaged) {
    // The install folder may be read-only: keep the license service's cache in userData too.
    process.env.MEETJOT_LICENSE_DATA_DIR = path.join(app.getPath('userData'), 'license_data');
}

// Settings baked in at build time (scripts/build_installer.py writes build-config.json);
// app/.env (development) takes precedence.
const BUILD_CONFIG = (() => {
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, 'build-config.json'), 'utf8'));
    } catch (_) {
        return {};
    }
})();

// ---------------------------------------------------------------------------
// Credential storage
// New values are encrypted with Electron safeStorage (Windows DPAPI, bound to the
// OS user). Values written by older versions used AES with a key hard-coded in
// this file; they are still readable ONLY so they can be migrated, and are
// re-encrypted with safeStorage on first read.
// ---------------------------------------------------------------------------
const SAFE_PREFIX = 'ss1:';
const LEGACY_KEY = crypto.createHash('sha256').update(String('meetjot-secret-key-123')).digest('base64').substr(0, 32);
const SENSITIVE_FIELDS = ['jiraApiKey', 'jiraDomain', 'jiraEmail', 'googleCalendarApiKey'];

function encrypt(text) {
    if (!text) return text;
    if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Secure storage is not available on this system');
    }
    return SAFE_PREFIX + safeStorage.encryptString(String(text)).toString('base64');
}

function legacyDecrypt(text) {
    const parts = text.split(':');
    if (parts.length < 2 || !/^[0-9a-f]{32}$/i.test(parts[0])) return null;
    try {
        const iv = Buffer.from(parts.shift(), 'hex');
        const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.from(LEGACY_KEY), iv);
        const out = Buffer.concat([decipher.update(Buffer.from(parts.join(':'), 'hex')), decipher.final()]);
        return out.toString();
    } catch (_) {
        return null;
    }
}

/** Returns { value, legacy } — value is '' if it cannot be decrypted (fail closed). */
function decrypt(text) {
    if (!text) return { value: text, legacy: false };
    if (text.startsWith(SAFE_PREFIX)) {
        try {
            return { value: safeStorage.decryptString(Buffer.from(text.slice(SAFE_PREFIX.length), 'base64')), legacy: false };
        } catch (e) {
            logToFile(`[secure-storage] Failed to decrypt a stored credential: ${e.message}`);
            return { value: '', legacy: false };
        }
    }
    const legacy = legacyDecrypt(text);
    if (legacy !== null) return { value: legacy, legacy: true };
    // Plaintext from very old versions (or non-secret flags such as CONNECTED_VIA_OAUTH)
    return { value: text, legacy: true };
}

// --- Logging Setup ---
const LOG_FILE = path.join(app.getPath('userData'), 'startup_debug.log');
const ONBOARDING_FILE = path.join(app.getPath('userData'), 'onboarding.json');
const MEETINGS_DIR = path.join(app.getPath('userData'), 'meetings');

try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
} catch (e) {
    console.error('Failed to create log directory:', e);
}

function logToFile(msg) {
    const timestamp = new Date().toISOString();
    const logLine = `[${timestamp}] ${msg}\n`;
    try {
        fs.appendFileSync(LOG_FILE, logLine);
    } catch (e) {
        console.error('Failed to write to log file:', e);
    }
    console.log(msg);

    if (mainWindow && !mainWindow.isDestroyed()) {
        if (msg.startsWith('[startup]') || msg.includes('Error') || msg.includes('Failed')) {
            mainWindow.webContents.send('status-update', msg);
        }
    }
}

try {
    fs.writeFileSync(LOG_FILE, `[${new Date().toISOString()}] App Starting...\n`);
} catch (e) { }

if (process.platform === 'win32') {
    app.setAppUserModelId('MeetJot');
}

// Only one instance: a second instance would kill the first one's service (and its recording)
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
    app.quit();
}

// Keep global references
let mainWindow;
let licensingProcess;
let tray;
let reactLoaded = false;
let isRecording = false;
let recordingInFlight = false;
let quitAfterStop = false;
let currentSession = null;   // { name, startTime: Date, jobId, jobDir }

const IS_DEV = process.argv.includes('--dev');
const SERVICE_PORT = 12100;
// Random per-launch secret shared with the local service; required on /audio/* and license mutations
const SERVICE_TOKEN = crypto.randomBytes(32).toString('hex');

// --- Constants & Config ---
const CONFIG = {
    URLS: {
        licensing: `http://127.0.0.1:${SERVICE_PORT}/health`,
        portalApi: process.env.PORTAL_API_URL || 'https://meet-jot.vercel.app/api'
    },
    PATHS: {
        icon: app.isPackaged
            ? path.join(process.resourcesPath, 'assets', 'icon.png')
            : path.join(__dirname, 'assets', 'icon.png'),
        reactDevBuild: path.join(__dirname, 'frontend', 'build', 'index.html'),
        reactAsarBuild: path.join(__dirname, 'backend', 'static', 'index.html'),
        reactProdBuild: path.join(process.resourcesPath, 'backend', 'static', 'index.html'),
        reactUnpackedBuild: path.join(process.resourcesPath, 'app.asar.unpacked', 'backend', 'static', 'index.html'),
    }
};

const APP_GOOGLE_CREDENTIALS = {
    installed: {
        client_id: process.env.GOOGLE_CLIENT_ID || BUILD_CONFIG.googleClientId,
        project_id: "meetjot",
        auth_uri: "https://accounts.google.com/o/oauth2/auth",
        token_uri: "https://oauth2.googleapis.com/token",
        auth_provider_x509_cert_url: "https://www.googleapis.com/oauth2/v1/certs",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || BUILD_CONFIG.googleClientSecret,
        redirect_uris: ["http://localhost"]
    }
};

const pipeline = new PipelineManager({
    log: logToFile,
    emit: (channel, payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            try { mainWindow.webContents.send(channel, payload); } catch (_) { /* window closing */ }
        }
    },
    notify: (title, body) => {
        if (Notification.isSupported()) {
            new Notification({ title, body, icon: CONFIG.PATHS.icon }).show();
        }
    },
});

// Local LLM (Ollama): status for the dashboard, starts Ollama and downloads the model when needed
const ollama = new OllamaManager({
    log: (msg) => logToFile(msg),
    emit: (channel, payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            try { mainWindow.webContents.send(channel, payload); } catch (_) { /* window closing */ }
        }
    },
});

// --- Path Resolution Helpers ---

function resolveLicenseServiceBinary() {
    const executableName = 'meetjot-backend-service.exe';

    if (app.isPackaged) {
        // Installers built by scripts/build_installer.py ship Python: run the service from source.
        if (IS_BUNDLED_RUNTIME) return null;
        const prodPath = path.join(process.resourcesPath, 'backend', executableName);
        logToFile(`[Path Check] Checking Prod path: ${prodPath}`);
        if (fs.existsSync(prodPath)) {
            return { executable: prodPath, cwd: path.dirname(prodPath) };
        }
        logToFile(`[CRITICAL ERROR] EXE not found at: ${prodPath}`);
        return null;
    }

    // DEVELOPMENT: run the Python source so code changes take effect. The frozen exe
    // in backend/bin is a stale build; use it only when explicitly requested.
    if (process.env.MEETJOT_USE_BACKEND_EXE === '1') {
        const devPath = path.join(__dirname, 'backend', 'bin', executableName);
        if (fs.existsSync(devPath)) return { executable: devPath, cwd: path.dirname(devPath) };
    }
    return null;
}

/**
 * Kill any process currently listening on a port (Windows).
 */
function killProcessOnPort(port) {
    if (process.platform !== 'win32') return Promise.resolve();

    return new Promise((resolve) => {
        try {
            const { execSync } = require('child_process');
            const out = execSync(`netstat -ano -p tcp | findstr LISTENING | findstr :${port}`, { stdio: 'pipe', shell: true, windowsHide: true }).toString();
            const pids = new Set();
            out.split(/\r?\n/).forEach((line) => {
                const parts = line.trim().split(/\s+/);
                if (parts.length >= 5 && parts[1].endsWith(`:${port}`)) pids.add(parts[4]);
            });
            pids.forEach((pid) => {
                if (pid && pid !== '0' && pid !== String(process.pid)) {
                    try {
                        execSync(`taskkill /F /PID ${pid} /T`, { stdio: 'ignore', windowsHide: true });
                        logToFile(`[cleanup] Killed process ${pid} on port ${port}`);
                    } catch (_) { /* already gone */ }
                }
            });
        } catch (_) {
            // nothing listening
        }
        resolve();
    });
}

function startLicensingService() {
    if (licensingProcess) return;

    killProcessOnPort(SERVICE_PORT).then(() => {
        const binaryinfo = resolveLicenseServiceBinary();
        const env = pythonEnv({ MEETJOT_SERVICE_TOKEN: SERVICE_TOKEN });

        if (binaryinfo) {
            logToFile(`[licensing] Spawning binary: ${binaryinfo.executable}`);
            licensingProcess = spawn(binaryinfo.executable, [], {
                cwd: binaryinfo.cwd,
                env,
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true,
            });
        } else {
            const pythonBin = resolvePython();
            logToFile(`[licensing] Spawning Python service: ${pythonBin} -m license_service`);
            licensingProcess = spawn(pythonBin, ['-m', 'license_service'], {
                cwd: __dirname,
                env,
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true,
            });
        }

        const proc = licensingProcess;
        proc.stdout.on('data', (data) => logToFile(`[licensing-stdout] ${data.toString().trim()}`));
        proc.stderr.on('data', (data) => logToFile(`[licensing-stderr] ${data.toString().trim()}`));
        proc.on('exit', (code, signal) => {
            logToFile(`[licensing] Service exited: code=${code}, signal=${signal}`);
            if (licensingProcess === proc) licensingProcess = null;
        });
        proc.on('error', (err) => {
            logToFile(`[licensing] Spawn error: ${err.message}`);
            if (licensingProcess === proc) licensingProcess = null;
        });
    });
}

function stopLicensingService() {
    if (!licensingProcess) return;
    logToFile('[licensing] Stopping service...');
    killTree(licensingProcess);
    licensingProcess = null;
}

function restartLicensingService() {
    if (isRecording) {
        logToFile('[licensing] Refusing to restart the service while recording.');
        return;
    }
    stopLicensingService();
    setTimeout(startLicensingService, 500);
}

function waitForServer(url, name, timeoutMs = 30000) {
    const startTime = Date.now();
    logToFile(`[startup] Waiting for ${name} at ${url}...`);
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('status-update', `Starting ${name}...`);
    }

    return new Promise((resolve, reject) => {
        const check = () => {
            const req = http.get(url, (res) => {
                if (res.statusCode === 200) {
                    res.resume();
                    logToFile(`[startup] ${name} is ready.`);
                    if (mainWindow && !mainWindow.isDestroyed()) {
                        mainWindow.webContents.send('status-update', `${name} Ready.`);
                    }
                    resolve();
                } else {
                    res.resume();
                    retry();
                }
            });
            req.on('error', () => retry());
            req.end();
        };

        const retry = () => {
            const elapsed = Date.now() - startTime;
            if (elapsed > timeoutMs) {
                logToFile(`[startup] Timeout waiting for ${name}`);
                reject(new Error(`Timeout waiting for ${name} at ${url}`));
            } else {
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.webContents.send('status-update', `Waiting for ${name}... (${Math.round(elapsed / 1000)}s)`);
                }
                setTimeout(check, 500);
            }
        };

        check();
    });
}

function fetchLicenseStatus() {
    return new Promise((resolve) => {
        // first call computes the hardware fingerprint (PowerShell/CIM), which can take 10s+ on a cold start
        const req = http.get(`http://127.0.0.1:${SERVICE_PORT}/license/status`, { timeout: 30000 }, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk.toString(); });
            res.on('end', () => {
                if (res.statusCode !== 200) {
                    logToFile(`[license] Status request returned ${res.statusCode}`);
                    resolve(null);
                    return;
                }
                try {
                    resolve(JSON.parse(body));
                } catch (err) {
                    logToFile(`[license] Failed to parse status response: ${err.message}`);
                    resolve(null);
                }
            });
        });
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', (err) => {
            logToFile(`[license] Error fetching status: ${err.message}`);
            resolve(null);
        });
        req.end();
    });
}

/**
 * The main process is the enforcement point for the license (the renderer UI is
 * only a convenience). Expired / invalid licenses block recording and pushes;
 * viewing past meetings stays allowed.
 */
async function getLicenseGate() {
    if (IS_DEV) return { entitled: true, reason: 'ok', status: null, dev: true };
    const status = await fetchLicenseStatus();
    if (!status) return { entitled: false, reason: 'service_unavailable', status: null };
    const expired = status.renewal_status === 'expired' || status.status_reason === 'expired'
        || (status.expires_at && typeof status.days_remaining === 'number' && status.days_remaining < 0);
    if (expired) return { entitled: false, reason: 'expired', status };
    if (!status.activated) {
        const reason = status.status_reason && status.status_reason !== 'ok' ? 'invalid' : 'not_activated';
        return { entitled: false, reason, status };
    }
    return { entitled: true, reason: 'ok', status };
}

function licenseBlockedMessage(reason) {
    if (reason === 'expired') return 'Your MeetJot license has expired. Renew it to record and send items to Jira/Calendar. Past meetings remain available.';
    if (reason === 'service_unavailable') return 'The local MeetJot service is not running. Try "Restart Licensing Service" from the tray menu.';
    return 'MeetJot is not activated on this device. Activate your license to record meetings.';
}

// --- Compliance & Periodic Checks ---
let complianceInterval;

function scheduleComplianceCheck() {
    const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
    if (complianceInterval) clearInterval(complianceInterval);
    setTimeout(checkCompliance, 60000);
    complianceInterval = setInterval(checkCompliance, CHECK_INTERVAL);
}

async function checkCompliance() {
    const gate = await getLicenseGate();
    if (gate.entitled) {
        logToFile('[compliance] License verified.');
        return;
    }
    logToFile(`[compliance] License not entitled: ${gate.reason}`);
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('license-compliance-warning', { ...(gate.status || {}), gate_reason: gate.reason });
    }
}

// --- UI Management ---

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1000,
        height: 700,
        show: false,
        icon: app.isPackaged
            ? path.join(process.resourcesPath, 'assets', 'icon.ico')
            : path.join(__dirname, 'assets', 'icon.ico'),
        webPreferences: {
            // NOTE: the renderer still uses window.require('electron'); moving to a
            // preload + contextIsolation is tracked as a follow-up.
            nodeIntegration: true,
            contextIsolation: false,
            webSecurity: false
        }
    });

    // Never navigate the app window to remote pages; open links in the browser instead
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        openExternalSafe(url);
        return { action: 'deny' };
    });
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (!url.startsWith('file://') && !url.startsWith('http://localhost:3000')) {
            event.preventDefault();
            openExternalSafe(url);
        }
    });

    const loadingPath = app.isPackaged
        ? path.join(process.resourcesPath, 'assets', 'loading.html')
        : path.join(__dirname, 'assets', 'loading.html');
    logToFile(`[UI] Loading splash from: ${loadingPath}`);
    mainWindow.loadFile(loadingPath);
    mainWindow.once('ready-to-show', () => mainWindow.show());
    mainWindow.on('closed', () => { mainWindow = null; });
}

function ensureWindowVisible() {
    if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow();
        reactLoaded = false;
        loadReactApp();
        return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}

function openExternalSafe(url) {
    try {
        const parsed = new URL(String(url));
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            logToFile(`[ipc] Blocked opening non-http URL: ${parsed.protocol}`);
            return;
        }
        shell.openExternal(parsed.toString()).catch((err) => logToFile(`[ipc] Failed to open external URL: ${err.message}`));
    } catch (_) {
        logToFile('[ipc] Blocked opening invalid URL');
    }
}

function loadReactApp() {
    if (!mainWindow || mainWindow.isDestroyed()) {
        logToFile('[startup] Main window not ready to load React app.');
        return;
    }

    if (reactLoaded) {
        logToFile('[startup] React app already loaded, refreshing window.');
        mainWindow.reload();
        return;
    }

    const candidatePaths = app.isPackaged
        ? [
            CONFIG.PATHS.reactProdBuild,
            CONFIG.PATHS.reactUnpackedBuild,
            CONFIG.PATHS.reactAsarBuild,
            path.join(process.resourcesPath, 'backend', 'static', 'index.htm'),
        ]
        : IS_DEV
            ? ['http://localhost:3000/portal?dev=1']
            : [CONFIG.PATHS.reactDevBuild];

    const devServerPath = candidatePaths.find((candidate) => candidate.startsWith('http'));
    if (devServerPath) {
        logToFile(`[startup] Loading React dev server from: ${devServerPath}`);
        mainWindow.loadURL(devServerPath);
        reactLoaded = true;
        return;
    }

    const resolved = candidatePaths.find((candidate) => fs.existsSync(candidate));
    if (resolved) {
        logToFile(`[startup] Loading React build from: ${resolved}`);
        mainWindow.loadFile(resolved);
        reactLoaded = true;
        return;
    }

    const message = app.isPackaged
        ? `[startup] CRITICAL ERROR: Packaged React build missing. Checked: ${candidatePaths.join(', ')}`
        : `[startup] CRITICAL ERROR: Local React build missing at ${candidatePaths[0]}. Run "npm run build" inside app/frontend or start dev server on port 3000.`;
    logToFile(message);

    mainWindow.webContents.send('status-update', 'CRITICAL ERROR: UI bundle missing. Please reinstall or rebuild.');
    const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8" /><title>UI Missing</title><style>body{font-family:system-ui;background:#111;color:#fff;display:flex;align-items:center;justify-content:center;height:100vh;padding:40px;text-align:center;}section{max-width:520px;background:#1f2933;border-radius:16px;padding:32px;}h1{font-size:24px;margin-bottom:16px;}p{line-height:1.5;color:#cbd5f5;}</style></head><body><section><h1>UI bundle missing</h1><p>The React files were not found.<br><strong>Checked paths:</strong><br>${candidatePaths.map(escapeHtml).join('<br>')}</p><p>Run <code>npm run build-client</code> in app/.</p></section></body></html>`));
}

// --- Menu & Tray ---

function buildMenu() {
    const isMac = process.platform === 'darwin';
    const template = [
        ...(isMac ? [{
            label: app.name,
            submenu: [
                { role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' },
                { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
            ],
        }] : [])
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function buildTrayMenu() {
    return Menu.buildFromTemplate([
        { label: 'Show MeetJot', click: ensureWindowVisible },
        { type: 'separator' },
        {
            label: 'Start Recording',
            enabled: !isRecording,
            click: () => {
                startRecordingSession({ origin: 'tray' }).catch((err) => logToFile(`[tray] start click failed: ${err.message}`));
            },
            id: 'start-recording'
        },
        {
            label: 'Stop Recording',
            enabled: isRecording,
            click: () => {
                stopRecordingSession({ origin: 'tray' }).catch((err) => logToFile(`[tray] stop click failed: ${err.message}`));
            },
            id: 'stop-recording'
        },
        { type: 'separator' },
        { label: 'Restart Licensing Service', enabled: !isRecording, click: restartLicensingService },
        { label: 'Open Logs', click: () => shell.openPath(LOG_FILE) },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
    ]);
}

function createTray() {
    if (tray || process.platform !== 'win32') return;

    const iconPath = CONFIG.PATHS.icon;
    let icon = nativeImage.createFromPath(iconPath);
    if (icon.isEmpty()) {
        console.warn('Tray icon is empty or incorrect path: ', iconPath);
    } else {
        icon = icon.resize({ width: 16, height: 16 });
    }

    tray = new Tray(icon.isEmpty() ? iconPath : icon);
    tray.setContextMenu(buildTrayMenu());
    tray.setToolTip('MeetJot');
    tray.on('double-click', ensureWindowVisible);
}

function updateTrayRecordingState(recording) {
    isRecording = Boolean(recording);
    if (!tray) return;

    try {
        const alertIcon = path.join(__dirname, 'assets', isRecording ? 'icon_alert.png' : 'icon.ico');
        let native = nativeImage.createFromPath(alertIcon);
        if (!native.isEmpty()) native = native.resize({ width: 16, height: 16 });
        tray.setImage(native.isEmpty() ? alertIcon : native);
        tray.setContextMenu(buildTrayMenu());
        tray.setToolTip(isRecording ? 'MeetJot — recording' : 'MeetJot');
    } catch (e) {
        logToFile(`[tray] Error updating state: ${e.message}`);
    }
}

// --- Local service (audio) client ---

function sendToAudioService(endpoint, method = 'POST', body = null, timeout = 15000) {
    return new Promise((resolve, reject) => {
        const payload = body ? JSON.stringify(body) : null;
        const headers = { 'X-MeetJot-Token': SERVICE_TOKEN };
        if (payload) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }

        const req = http.request(`http://127.0.0.1:${SERVICE_PORT}${endpoint}`, { method, headers }, (res) => {
            let data = '';
            res.on('data', (chunk) => { data += chunk.toString(); });
            res.on('end', () => {
                clearTimeout(timer);
                try {
                    const parsed = JSON.parse(data);
                    if (res.statusCode >= 400) {
                        resolve({ status: 'error', error: `http-${res.statusCode}`, detail: parsed.detail || parsed.error || data });
                    } else {
                        resolve(parsed);
                    }
                } catch (e) {
                    resolve({ status: 'error', error: `http-${res.statusCode}`, detail: 'Invalid JSON response from local service' });
                }
            });
        });

        const timer = setTimeout(() => {
            req.destroy(new Error('audio-service-timeout'));
        }, timeout);

        req.on('error', (err) => {
            clearTimeout(timer);
            reject(err);
        });

        if (payload) req.write(payload);
        req.end();
    });
}

function broadcastRecordingEvent(payload) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
        mainWindow.webContents.send('recording-state', payload);
    } catch (e) {
        logToFile(`[recording] Failed to broadcast state: ${e.message}`);
    }
}

// --- Time helpers (meeting-local ISO timestamps with offset) ---

function resolveTimezone(config) {
    const candidate = config && typeof config.timezone === 'string' ? config.timezone.trim() : '';
    if (candidate) {
        try {
            new Intl.DateTimeFormat('en-US', { timeZone: candidate });
            return candidate;
        } catch (_) {
            logToFile(`[time] Profile timezone "${candidate}" is invalid; using the system timezone`);
        }
    }
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function isoWithOffset(date, timeZone) {
    const parts = {};
    new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(date).forEach((p) => { parts[p.type] = p.value; });
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    const offsetMin = Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
    const sign = offsetMin >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMin);
    const off = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${off}`;
}

function newJobId(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    return `${stamp}-${crypto.randomBytes(3).toString('hex')}`;
}

// --- Recording sessions ---

async function startRecordingSession(options = {}) {
    const origin = options.origin || 'unknown';
    if (recordingInFlight) {
        const response = { status: 'busy', detail: 'Another recording action is already running.' };
        broadcastRecordingEvent({ action: 'start', origin, response, active: isRecording, files: {} });
        return response;
    }

    recordingInFlight = true;
    try {
        const gate = await getLicenseGate();
        if (!gate.entitled) {
            const response = { status: 'license_blocked', reason: gate.reason, detail: licenseBlockedMessage(gate.reason) };
            logToFile(`[recording] Start blocked by license: ${gate.reason}`);
            broadcastRecordingEvent({ action: 'start', origin, response, active: false, files: {} });
            return response;
        }

        const startTime = new Date();
        const jobId = newJobId(startTime);
        const jobDir = path.join(MEETINGS_DIR, jobId);
        fs.mkdirSync(jobDir, { recursive: true });

        const response = await sendToAudioService('/audio/start', 'POST', {
            channels: 1,
            blocksize: options.blocksize || 4096,
            outdir: jobDir,
            prefix: 'audio',
        });
        const active = response?.status === 'started' || response?.status === 'already_recording';
        if (response?.status === 'started') {
            currentSession = {
                name: (options.sessionName || '').trim() || 'Untitled Session',
                startTime,
                jobId,
                jobDir,
                warnings: response.warnings || [],
            };
            logToFile(`[recording] Started session "${currentSession.name}" (${jobId})`);
        } else {
            try { fs.rmdirSync(jobDir); } catch (_) { /* not empty or gone */ }
        }
        updateTrayRecordingState(active);
        broadcastRecordingEvent({ action: 'start', origin, response, active, files: {} });
        return response;
    } catch (error) {
        logToFile(`[recording] start failed: ${error.message}`);
        updateTrayRecordingState(false);
        const response = { status: 'error', detail: error.message };
        broadcastRecordingEvent({ action: 'start', origin, response, active: false, files: {} });
        return response;
    } finally {
        recordingInFlight = false;
    }
}

/**
 * Stop recording, create the meeting's single DB row, and queue the AI pipeline.
 * @param {object} options { origin, skipPipeline }
 */
async function stopRecordingSession(options = {}) {
    const origin = options.origin || 'unknown';
    if (recordingInFlight) {
        const response = { status: 'busy', detail: 'Another recording action is already running.' };
        broadcastRecordingEvent({ action: 'stop', origin, response, active: isRecording, files: {} });
        return response;
    }

    recordingInFlight = true;
    const session = currentSession || {
        name: 'Untitled Session',
        startTime: new Date(),
        jobId: newJobId(),
        jobDir: null,
    };
    if (!session.jobDir) {
        session.jobDir = path.join(MEETINGS_DIR, session.jobId);
        fs.mkdirSync(session.jobDir, { recursive: true });
    }

    try {
        // stop() returns only after the WAV files are fully written
        const response = await sendToAudioService('/audio/stop', 'POST', { outdir: session.jobDir, prefix: 'audio' }, 120000);
        logToFile(`[recording] stop response: ${JSON.stringify({ ...response, warnings: undefined })}`);
        const stopped = response?.status === 'stopped';
        const active = !(stopped || response?.status === 'not_recording' || response?.status === 'error');
        const files = { mic: response?.mic || null, system: response?.system || null, mix: null };
        updateTrayRecordingState(active);
        if (!active) currentSession = null;

        if (!stopped) {
            broadcastRecordingEvent({ action: 'stop', origin, response, active, files });
            return response;
        }

        const config = loadUserConfigSync();
        const timezone = resolveTimezone(config);
        const stopTime = new Date();
        const durationSec = Math.round(Number(response.duration_sec) || (stopTime - session.startTime) / 1000);
        const startedAt = isoWithOffset(session.startTime, timezone);

        const created = await dbCommand({
            cmd: 'create',
            session_name: session.name,
            status: 'processing',
            job_id: session.jobId,
            job_dir: session.jobDir,
            started_at: startedAt,
            duration: durationSec,
            mic_audio_path: files.mic,
            system_audio_path: files.system,
        }, logToFile);
        const meetingId = created && created.success ? created.meeting_id : null;
        if (!meetingId) {
            logToFile(`[recording] Failed to create meeting row: ${created && created.error}`);
        }

        const meta = {
            schema_version: 1,
            job_id: session.jobId,
            meeting_id: meetingId,
            session_name: session.name,
            started_at: startedAt,
            stopped_at: isoWithOffset(stopTime, timezone),
            duration_sec: durationSec,
            timezone,
            user_name: (config.userName || '').trim() || 'Me',
            mic_path: files.mic || '',
            system_path: files.system || '',
            capture_warnings: response.warnings || [],
        };
        const metaPath = path.join(session.jobDir, 'meta.json');
        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

        const result = { ...response, meetingId, jobId: session.jobId };
        broadcastRecordingEvent({ action: 'stop', origin, response: result, active: false, files, meetingId, jobId: session.jobId });
        if (meetingId) {
            pipeline.emit('meeting-updated', { meetingId });
            if (!options.skipPipeline) {
                pipeline.enqueue({ jobId: session.jobId, meetingId, jobDir: session.jobDir, metaPath, durationSec });
            }
        }
        return result;
    } catch (error) {
        logToFile(`[recording] stop failed: ${error.message}`);
        const response = { status: 'error', detail: error.message };
        broadcastRecordingEvent({ action: 'stop', origin, response, active: isRecording, files: {} });
        return response;
    } finally {
        recordingInFlight = false;
    }
}

async function reprocessMeeting(meetingId) {
    const res = await dbCommand({ cmd: 'get', id: meetingId }, logToFile);
    const meeting = res && res.meeting;
    if (!meeting) return { success: false, error: 'Meeting not found' };
    if (meeting.status === 'processing' && pipeline.isBusy()) {
        return { success: false, error: 'This meeting is already being processed' };
    }
    const metaPath = meeting.job_dir ? path.join(meeting.job_dir, 'meta.json') : null;
    if (!metaPath || !fs.existsSync(metaPath)) {
        return { success: false, error: 'This meeting was recorded with an older version and has no job folder to re-process.' };
    }
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch (_) { /* use defaults */ }
    meta.meeting_id = meeting.id;
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
    pipeline.enqueue({
        jobId: meeting.job_id || path.basename(meeting.job_dir),
        meetingId: meeting.id,
        jobDir: meeting.job_dir,
        metaPath,
        durationSec: meeting.duration || meta.duration_sec || 60,
    });
    return { success: true, jobId: meeting.job_id };
}

async function deleteRecordingFiles(paths = []) {
    if (!Array.isArray(paths) || !paths.length) return [];

    const allowedBases = [path.join(app.getPath('userData'), 'recordings'), MEETINGS_DIR].map((p) => path.resolve(p));
    const results = [];

    for (const candidate of paths) {
        const entry = { path: candidate, deleted: false };
        try {
            if (!candidate || typeof candidate !== 'string') {
                entry.error = 'invalid-path';
                results.push(entry);
                continue;
            }
            const resolved = path.resolve(candidate);
            const inside = allowedBases.some((base) => {
                const rel = path.relative(base, resolved);
                return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
            });
            if (!inside || !resolved.toLowerCase().endsWith('.wav')) {
                entry.error = 'outside-recordings-dir';
                entry.resolvedPath = resolved;
                results.push(entry);
                continue;
            }
            await fs.promises.unlink(resolved);
            entry.deleted = true;
            entry.resolvedPath = resolved;
        } catch (error) {
            entry.error = error?.code === 'ENOENT' ? 'not-found' : (error?.message || 'delete-failed');
        }
        results.push(entry);
    }
    return results;
}

// --- App Lifecycle ---

app.on('second-instance', () => {
    ensureWindowVisible();
});

app.on('ready', async () => {
    if (!gotSingleInstanceLock) return;
    logToFile('App ready event fired.');
    logToFile(`[startup] Python interpreter: ${resolvePython()}`);

    createWindow();
    setupNotificationBridge();
    createTray();
    buildMenu();

    // Meetings left 'processing' by a previous run (app closed mid-pipeline) -> 'failed' (re-processable)
    dbCommand({ cmd: 'fail_stale' }, logToFile).then((res) => {
        if (res && res.failed_ids && res.failed_ids.length) {
            logToFile(`[startup] Marked interrupted meetings as failed: ${res.failed_ids.join(', ')}`);
        }
    });

    checkPythonEnvironment().then((check) => {
        if (check.success) {
            logToFile(`[startup] Python environment OK (${check.python}, ${check.version})`);
        } else {
            const msg = check.missing && check.missing.length
                ? `Python at ${check.python} is missing packages: ${check.missing.join(', ')}. Run: ${check.python} -m pip install -r requirements.txt`
                : `Python check failed: ${check.error || 'unknown error'}`;
            logToFile(`[startup] Error: ${msg}`);
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('python-environment-error', { message: msg, ...check });
            }
        }
    });

    logToFile('[startup] Cleaning up ports...');
    await killProcessOnPort(SERVICE_PORT);

    if (IS_DEV) {
        logToFile('[startup] Dev mode detected (--dev). Skipping licensing and onboarding.');
        try {
            loadReactApp();
        } catch (e) {
            logToFile(`[startup] Failed to load React app in dev: ${e.message}`);
        }
        return;
    }

    loadReactApp();
    startLicensingService();

    waitForServer(CONFIG.URLS.licensing, 'License Service', 45000).then(async () => {
        const licenseStatus = await fetchLicenseStatus();
        logToFile(`[startup] License status: activated=${licenseStatus && licenseStatus.activated} reason=${licenseStatus && licenseStatus.status_reason}`);
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('backend-ready', licenseStatus);
        }
    }).catch((err) => {
        logToFile(`[startup] Startup sequence warning: ${err.message}`);
    });

    scheduleComplianceCheck();
    ollama.startWatching();
});

app.on('before-quit', (event) => {
    // Never lose a meeting: finish writing the recording before the service is killed
    if (isRecording && !quitAfterStop) {
        event.preventDefault();
        quitAfterStop = true;
        logToFile('[app] Quit requested while recording — stopping and saving the recording first.');
        stopRecordingSession({ origin: 'quit', skipPipeline: true })
            .catch((err) => logToFile(`[app] stop on quit failed: ${err.message}`))
            .finally(() => app.quit());
        return;
    }

    logToFile('[app] Before quit - cleaning up processes...');
    pipeline.shutdown();
    ollama.stop();
    stopLicensingService();
    tray?.destroy();
    tray = undefined;
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
    if (!mainWindow) createWindow();
});

// --- IPC ---

function setupNotificationBridge() {
    ipcMain.on('notify-system', (_event, payload = {}) => {
        if (!Notification.isSupported()) return;
        new Notification({
            title: String(payload.title || 'MeetJot'),
            body: String(payload.body || ''),
            silent: Boolean(payload.silent),
            icon: CONFIG.PATHS.icon,
        }).show();
    });

    ipcMain.on('open-external-url', (_event, url) => {
        if (url && typeof url === 'string') {
            openExternalSafe(url);
        }
    });

    // License portal web page; MEETJOT_PORTAL_WEB_URL (app/.env) points it at a local portal for testing
    ipcMain.on('open-portal', () => {
        openExternalSafe(process.env.MEETJOT_PORTAL_WEB_URL || 'https://meet-jot.vercel.app/portal');
    });

    ipcMain.on('onboarding-complete', (_event, responses = {}) => {
        const toSave = { ...responses };
        try {
            for (const field of SENSITIVE_FIELDS) {
                if (toSave[field]) toSave[field] = encrypt(toSave[field]);
            }
        } catch (err) {
            logToFile(`[onboarding] Error: could not encrypt credentials: ${err.message}`);
            return;
        }

        const sanitizedLog = {
            userName: toSave.userName ? '(set)' : undefined,
            country: toSave.country || undefined,
            timezone: toSave.timezone || undefined,
            jiraDomain: toSave.jiraDomain ? '***encrypted***' : undefined,
            jiraEmail: toSave.jiraEmail ? '***encrypted***' : undefined,
            jiraApiKey: toSave.jiraApiKey ? '***encrypted***' : undefined,
            googleCalendarApiKey: toSave.googleCalendarApiKey ? '***encrypted***' : undefined,
            licenseId: toSave.licenseId ? '***' : undefined
        };
        logToFile(`[onboarding] Saving profile update: ${JSON.stringify(sanitizedLog)}`);

        try {
            let existing = {};
            if (fs.existsSync(ONBOARDING_FILE)) {
                try { existing = JSON.parse(fs.readFileSync(ONBOARDING_FILE)); } catch (e) { }
            }
            fs.writeFileSync(ONBOARDING_FILE, JSON.stringify({ ...existing, ...toSave }, null, 2));
        } catch (err) {
            logToFile(`[onboarding] Error saving responses: ${err.message}`);
        }

        if (mainWindow && !mainWindow.isDestroyed() && !reactLoaded) {
            logToFile('[onboarding] Loading main application...');
            loadReactApp();
            reactLoaded = true;
        }
    });
}

/** Read onboarding.json and decrypt credentials; migrates legacy-encrypted values. */
function loadUserConfigSync() {
    try {
        if (!fs.existsSync(ONBOARDING_FILE)) return {};
        const raw = JSON.parse(fs.readFileSync(ONBOARDING_FILE));
        const data = { ...raw };
        let needsMigration = false;
        for (const field of SENSITIVE_FIELDS) {
            if (!raw[field]) continue;
            const { value, legacy } = decrypt(raw[field]);
            data[field] = value;
            if (legacy && value) {
                try {
                    raw[field] = encrypt(value);
                    needsMigration = true;
                } catch (_) { /* leave as is */ }
            }
        }
        if (needsMigration) {
            try {
                fs.writeFileSync(ONBOARDING_FILE, JSON.stringify(raw, null, 2));
                logToFile('[secure-storage] Migrated stored credentials to OS-protected encryption.');
            } catch (err) {
                logToFile(`[secure-storage] Migration write failed: ${err.message}`);
            }
        }
        return data;
    } catch (err) {
        logToFile(`[ipc] get-user-config failed: ${err.message}`);
        return {};
    }
}

ipcMain.handle('get-user-config', async () => loadUserConfigSync());

ipcMain.handle('get-service-token', async () => ({ token: SERVICE_TOKEN }));

ipcMain.handle('get-license-gate', async () => getLicenseGate());

// Audio recording IPC
ipcMain.handle('record-start', async (_ev, opts = {}) => startRecordingSession({ ...opts, origin: opts.origin || 'renderer' }));

ipcMain.handle('record-stop', async (_ev, opts = {}) => stopRecordingSession({ origin: opts.origin || 'renderer' }));

ipcMain.handle('record-status', async () => ({
    recording: isRecording,
    inFlight: recordingInFlight,
    sessionName: currentSession ? currentSession.name : null,
    startedAt: currentSession ? currentSession.startTime.toISOString() : null,
}));

ipcMain.handle('read-startup-log', async () => {
    try {
        const contents = await fs.promises.readFile(LOG_FILE, 'utf8');
        return { ok: true, contents };
    } catch (err) {
        logToFile(`[ipc] read-startup-log failed: ${err.message}`);
        return { ok: false, error: err.message };
    }
});

ipcMain.handle('record-delete', async (_ev, opts = {}) => {
    try {
        const candidatePaths = Array.isArray(opts?.paths) ? opts.paths : [];
        const results = await deleteRecordingFiles(candidatePaths);
        const ok = results.every((item) => item.deleted || item.error === 'not-found');
        return { ok, results };
    } catch (err) {
        logToFile(`[ipc] record-delete failed: ${err.message}`);
        return { ok: false, error: err.message };
    }
});

ipcMain.handle('get-license-status', async () => fetchLicenseStatus());

// The pipeline now owns the single meeting row; the renderer no longer saves meetings.
ipcMain.on('save-meeting-session', () => {
    logToFile('[database] Ignoring renderer save-meeting-session (meetings are saved by the pipeline).');
});

// --- Meetings ---

ipcMain.handle('ollama-status', async (_event, { recheck = false } = {}) => {
    if (recheck || ollama.getState().status === 'unknown') {
        try { return await ollama.check(); } catch (_) { /* fall through */ }
    }
    return ollama.getState();
});

ipcMain.handle('ollama-retry-download', async () => {
    ollama.pull();
    return ollama.getState();
});

ipcMain.handle('get-all-meetings', async () => {
    const res = await dbCommand({ cmd: 'list' }, logToFile);
    if (!res || res.success === false) {
        logToFile(`[database] get-all-meetings failed: ${res && res.error}`);
        return { success: false, error: (res && res.error) || 'Failed to load meetings', meetings: [] };
    }
    return { success: true, meetings: res.meetings || [] };
});

ipcMain.handle('get-meetings', async () => {
    const res = await dbCommand({ cmd: 'list' }, logToFile);
    return (res && res.meetings) || [];
});

ipcMain.handle('get-meeting', async (_ev, meetingId) => {
    const res = await dbCommand({ cmd: 'get', id: meetingId }, logToFile);
    return res || { success: false, error: 'Failed to load meeting' };
});

ipcMain.handle('cancel-processing', async (_ev, jobId) => ({ success: pipeline.cancel(jobId) }));

ipcMain.handle('reprocess-meeting', async (_ev, meetingId) => {
    try {
        return await reprocessMeeting(meetingId);
    } catch (err) {
        logToFile(`[pipeline] reprocess failed: ${err.message}`);
        return { success: false, error: err.message };
    }
});

/** Idempotency guard for pushes. Returns the existing push record or null. */
async function findPushedItem(meetingId, itemId) {
    if (!meetingId || !itemId) return null;
    const res = await dbCommand({ cmd: 'get', id: meetingId }, logToFile);
    const raw = res && res.meeting && res.meeting.pushed_items_json;
    if (!raw) return null;
    try {
        return JSON.parse(raw)[String(itemId)] || null;
    } catch (_) {
        return null;
    }
}

async function guardPush(meetingId, itemId) {
    const gate = await getLicenseGate();
    if (!gate.entitled) {
        return { success: false, code: 'LICENSE_EXPIRED', reason: gate.reason, error: licenseBlockedMessage(gate.reason) };
    }
    const pushed = await findPushedItem(meetingId, itemId);
    if (pushed) {
        return { success: false, code: 'ALREADY_PUSHED', key: pushed.key, url: pushed.url, target: pushed.target, error: `Already created (${pushed.key || 'done'})` };
    }
    return null;
}

// --- Jira ---

const JIRA_SCRIPT = path.join(__dirname, 'jira_service', 'dashboard_service.py');

/** Full-stdin mode: credentials and payload go through stdin, never the process list. */
function jiraCall(action, credentials = {}, params = {}) {
    const request = {
        domain: (credentials && credentials.domain) || '',
        email: (credentials && credentials.email) || '',
        apiToken: (credentials && credentials.apiToken) || '',
        ...params,
    };
    return runPythonJson(JIRA_SCRIPT, [action, '-'], {
        stdin: JSON.stringify(request), timeoutMs: 60000, label: `jira:${action}`, log: logToFile,
    });
}

ipcMain.handle('jira-fetch-projects', async (_ev, credentials) => jiraCall('fetch_projects', credentials));
ipcMain.handle('jira-fetch-users', async (_ev, credentials, projectKey) => jiraCall('fetch_users', credentials, { projectKey: projectKey || '' }));
ipcMain.handle('jira-fetch-issue-types', async (_ev, credentials, projectKey) => jiraCall('fetch_issue_types', credentials, { projectKey: projectKey || '' }));
ipcMain.handle('jira-fetch-priorities', async (_ev, credentials) => jiraCall('fetch_priorities', credentials));
ipcMain.handle('jira-search-issues', async (_ev, credentials, projectKey, keyword) => jiraCall('search_issues', credentials, { projectKey: projectKey || '', keyword: keyword || '' }));
ipcMain.handle('jira-validate', async (_ev, credentials) => jiraCall('validate', credentials));

ipcMain.handle('jira-create-issue', async (_ev, credentials, issueData = {}) => {
    const blocked = await guardPush(issueData.meetingId, issueData.meetjotItemId);
    if (blocked) return blocked;
    const result = await jiraCall('create_issue', credentials, { issueData });
    if (result && result.success && issueData.meetingId && issueData.meetjotItemId) {
        await dbCommand({ cmd: 'mark_pushed', id: issueData.meetingId, item_id: issueData.meetjotItemId, target: 'jira', key: result.key || null, url: result.url || null }, logToFile);
        pipeline.emit('meeting-updated', { meetingId: issueData.meetingId });
    }
    if (result && result.success === false) logToFile(`[jira] create-issue failed: ${result.error}`);
    return result;
});

ipcMain.handle('jira-update-issue', async (_ev, credentials, issueKey, updates) => {
    const gate = await getLicenseGate();
    if (!gate.entitled) return { success: false, code: 'LICENSE_EXPIRED', error: licenseBlockedMessage(gate.reason) };
    return jiraCall('update_issue', credentials, { issueKey: issueKey || '', updates: updates || {} });
});

// --- Payload converter (pure, deterministic) ---

ipcMain.handle('convert-decision-output', async (_ev, decisionOutput, projectKey) => {
    const converterScript = path.join(__dirname, 'payload_converter', 'converter.py');
    const args = ['convert_stdin'];
    if (projectKey) args.push('--project', projectKey);
    return runPythonJson(converterScript, args, {
        stdin: JSON.stringify(decisionOutput || {}),
        timeoutMs: 60000,
        label: 'converter',
        log: logToFile,
    });
});

// --- Google Calendar ---

const CALENDAR_SCRIPT = path.join(__dirname, 'calendar_service', 'service.py');
const GOOGLE_TOKEN_PATH = path.join(app.getPath('userData'), 'google_token.json');

function getGoogleCalendarCredentials() {
    if (APP_GOOGLE_CREDENTIALS.installed.client_id && APP_GOOGLE_CREDENTIALS.installed.client_id !== 'YOUR_CLIENT_ID_HERE') {
        return { success: true, credentials: JSON.stringify(APP_GOOGLE_CREDENTIALS) };
    }
    return {
        success: false,
        code: 'NOT_CONFIGURED',
        error: app.isPackaged
            ? 'Google Calendar is not available in this build (it was built without a Google OAuth client).'
            : 'Google Calendar is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in app/.env (dev) and restart MeetJot.',
    };
}

/** Run a calendar action with a short-lived client-secret file (deleted afterwards). */
async function calendarCall(action, extraArgs = [], { stdin = null, timeoutMs = 60000 } = {}) {
    const creds = getGoogleCalendarCredentials();
    if (!creds.success) return creds;

    const secretsPath = path.join(app.getPath('userData'), `client_secret_${crypto.randomBytes(4).toString('hex')}.json`);
    try {
        fs.writeFileSync(secretsPath, creds.credentials, { mode: 0o600 });
    } catch (e) {
        return { success: false, error: `Failed to write credentials file: ${e.message}` };
    }
    try {
        const result = await runPythonJson(CALENDAR_SCRIPT, [action, secretsPath, GOOGLE_TOKEN_PATH, ...extraArgs], {
            stdin, timeoutMs, label: `calendar:${action}`, log: logToFile,
        });
        if (result && result.success === false) logToFile(`[calendar] ${action} failed: ${result.code || ''} ${result.error || ''}`);
        return result;
    } finally {
        try { fs.unlinkSync(secretsPath); } catch (_) { /* ignore */ }
    }
}

// Interactive OAuth (browser) — only this action may open the consent screen
ipcMain.handle('calendar-authenticate', async () => calendarCall('authenticate', [], { timeoutMs: 240000 }));

ipcMain.handle('calendar-create-event', async (_ev, _credentials, eventData = {}) => {
    const blocked = await guardPush(eventData.meetingId, eventData.meetjotItemId);
    if (blocked) return blocked;
    const result = await calendarCall('create_event', ['-'], { stdin: JSON.stringify(eventData) });
    if (result && result.success && eventData.meetingId && eventData.meetjotItemId) {
        await dbCommand({ cmd: 'mark_pushed', id: eventData.meetingId, item_id: eventData.meetjotItemId, target: 'calendar', key: result.eventId || result.event_id || null, url: result.htmlLink || result.html_link || null }, logToFile);
        pipeline.emit('meeting-updated', { meetingId: eventData.meetingId });
    }
    return result;
});

ipcMain.handle('calendar-list-events', async (_ev, _credentials, maxResults) => calendarCall('list_events', [String(maxResults || 10)]));

ipcMain.handle('calendar-update-event', async (_ev, _credentials, eventId, updates) => {
    const gate = await getLicenseGate();
    if (!gate.entitled) return { success: false, code: 'LICENSE_EXPIRED', error: licenseBlockedMessage(gate.reason) };
    return calendarCall('update_event', [eventId || '', '-'], { stdin: JSON.stringify(updates || {}) });
});

ipcMain.handle('calendar-delete-event', async (_ev, _credentials, eventId) => calendarCall('delete_event', [eventId || '']));

ipcMain.handle('calendar-search-events', async (_ev, _credentials, query, maxResults) => calendarCall('search_events', [query || '', String(maxResults || 10)]));

// Lightweight token existence check — no network call, never triggers OAuth.
ipcMain.handle('calendar-check-token', () => {
    try {
        return { exists: fs.existsSync(GOOGLE_TOKEN_PATH) };
    } catch (err) {
        logToFile(`[calendar] check-token exception: ${err.message}`);
        return { exists: false };
    }
});

ipcMain.handle('calendar-disconnect', async () => {
    try {
        if (fs.existsSync(GOOGLE_TOKEN_PATH)) {
            fs.unlinkSync(GOOGLE_TOKEN_PATH);
            return { success: true, message: 'Disconnected from Google Calendar' };
        }
        return { success: true, message: 'Already disconnected' };
    } catch (err) {
        logToFile(`[calendar] disconnect exception: ${err.message}`);
        return { success: false, error: err.message };
    }
});
