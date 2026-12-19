/**
 * Python process helpers shared by main.js and the pipeline.
 *
 * - resolvePython(): picks the interpreter deterministically instead of relying on
 *   whatever `python` happens to be first on PATH (often the Microsoft Store stub
 *   or a system Python without the AI dependencies).
 * - runPython(): spawns a script, ALWAYS resolves (never rejects, never throws an
 *   unhandled 'error' event), enforces a timeout, kills the whole process tree on
 *   timeout/cancel, and parses the script's JSON result.
 */

const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

// Development: the repository root. Installed app (asar disabled): __dirname is
// <install>/resources/app, so this is <install>/resources, which holds modules/,
// models/ and python/ laid out like the repository (see app/package.json build).
const REPO_ROOT = path.resolve(__dirname, '..');

// Python runtime shipped inside the installer (scripts/build_installer.py).
const BUNDLED_PYTHON = process.platform === 'win32'
    ? path.join(REPO_ROOT, 'python', 'python.exe')
    : path.join(REPO_ROOT, 'python', 'bin', 'python3');
const IS_BUNDLED_RUNTIME = fs.existsSync(BUNDLED_PYTHON);

let cachedPython = null;

function resolvePython() {
    if (cachedPython) return cachedPython;

    const candidates = [];
    if (process.env.PYTHON_BIN) candidates.push(process.env.PYTHON_BIN);
    if (IS_BUNDLED_RUNTIME) candidates.push(BUNDLED_PYTHON);
    if (process.platform === 'win32') {
        candidates.push(path.join(REPO_ROOT, '.venv', 'Scripts', 'python.exe'));
        candidates.push(path.join(__dirname, '.venv', 'Scripts', 'python.exe'));
    } else {
        candidates.push(path.join(REPO_ROOT, '.venv', 'bin', 'python'));
        candidates.push(path.join(__dirname, '.venv', 'bin', 'python'));
    }

    for (const candidate of candidates) {
        try {
            if (candidate && fs.existsSync(candidate)) {
                cachedPython = candidate;
                return cachedPython;
            }
        } catch (_) { /* ignore */ }
    }

    // Last resort: PATH lookup. The startup self-check reports if this lacks deps.
    cachedPython = process.platform === 'win32' ? 'python' : 'python3';
    return cachedPython;
}

function pythonEnv(extra = {}) {
    const env = {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        PYTHONUNBUFFERED: '1',
        ...extra,
    };
    if (IS_BUNDLED_RUNTIME) {
        // Installed app: use only the bundled interpreter's packages, never the
        // user's own Python setup, and never trust a development license key.
        env.MEETJOT_PACKAGED = '1';
        env.PYTHONNOUSERSITE = '1';
        delete env.PYTHONPATH;
        delete env.PYTHONHOME;
        delete env.MEETJOT_LICENSE_PUBLIC_KEY_PATH;
    }
    return env;
}

/** Kill a child and all of its descendants (Windows needs taskkill /T). */
function killTree(child) {
    if (!child || child.exitCode !== null || child.killed) return;
    try {
        if (process.platform === 'win32' && child.pid) {
            execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => { });
        } else {
            child.kill('SIGKILL');
        }
    } catch (_) { /* ignore */ }
}

/**
 * Find the JSON result in a script's stdout.
 * Order of preference: a `RESULT {...}` line, then the last line that parses as
 * JSON, then the whole stdout as JSON.
 */
function parseJsonOutput(stdout) {
    const lines = String(stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
        if (lines[i].startsWith('RESULT ')) {
            try { return JSON.parse(lines[i].slice(7)); } catch (_) { /* keep looking */ }
        }
    }
    for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i];
        if (!(line.startsWith('{') || line.startsWith('['))) continue;
        try { return JSON.parse(line); } catch (_) { /* keep looking */ }
    }
    try { return JSON.parse(String(stdout || '').trim()); } catch (_) { return undefined; }
}

/**
 * Run a Python script.
 * @param {string} script absolute path to the .py file (or null when using args like ['-c', code])
 * @param {string[]} args
 * @param {object} opts
 *   timeoutMs   (default 120000; 0 = no timeout)
 *   cwd         (default: script directory)
 *   stdin       string written to stdin (e.g. large JSON payloads)
 *   env         extra env vars
 *   onProgress  fn(obj) for `PROGRESS {...}` lines
 *   onStderr    fn(line)
 *   onSpawn     fn(child) — lets callers keep a handle for cancellation
 *   label       for log messages
 *   log         fn(msg)
 * @returns {Promise<{ok:boolean, code:number|null, result:any, stdout:string, stderr:string, error?:string, timedOut?:boolean}>}
 */
function runPython(script, args = [], opts = {}) {
    if (script) script = path.resolve(script);
    const {
        timeoutMs = 120000,
        cwd = script ? path.dirname(script) : REPO_ROOT,
        stdin = null,
        env = {},
        onProgress = null,
        onStderr = null,
        onSpawn = null,
        label = script ? path.basename(script) : 'python',
        log = () => { },
    } = opts;

    return new Promise((resolve) => {
        if (script && !fs.existsSync(script)) {
            resolve({ ok: false, code: null, result: undefined, stdout: '', stderr: '', error: `Script not found: ${script}` });
            return;
        }

        const python = resolvePython();
        const fullArgs = script ? [script, ...args] : [...args];
        let child;
        try {
            child = spawn(python, fullArgs, {
                cwd,
                env: pythonEnv(env),
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
        } catch (err) {
            resolve({ ok: false, code: null, result: undefined, stdout: '', stderr: '', error: `Failed to start Python (${python}): ${err.message}` });
            return;
        }

        if (onSpawn) {
            try { onSpawn(child); } catch (_) { /* ignore */ }
        }

        let stdout = '';
        let stderr = '';
        let stdoutBuf = '';
        let stderrBuf = '';
        let settled = false;
        let timedOut = false;
        let timer = null;

        const finish = (payload) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            resolve(payload);
        };

        if (timeoutMs > 0) {
            timer = setTimeout(() => {
                timedOut = true;
                log(`[python] ${label} timed out after ${Math.round(timeoutMs / 1000)}s; killing`);
                killTree(child);
            }, timeoutMs);
        }

        child.stdout.on('data', (data) => {
            const text = data.toString('utf8');
            stdout += text;
            stdoutBuf += text;
            const lines = stdoutBuf.split(/\r?\n/);
            stdoutBuf = lines.pop();
            for (const line of lines) {
                const trimmed = line.trim();
                if (onProgress && trimmed.startsWith('PROGRESS ')) {
                    try { onProgress(JSON.parse(trimmed.slice(9))); } catch (_) { /* ignore */ }
                }
            }
        });

        child.stderr.on('data', (data) => {
            const text = data.toString('utf8');
            stderr += text;
            if (stderr.length > 200000) stderr = stderr.slice(-100000);
            stderrBuf += text;
            const lines = stderrBuf.split(/\r?\n/);
            stderrBuf = lines.pop();
            if (onStderr) {
                for (const line of lines) {
                    if (line.trim()) {
                        try { onStderr(line); } catch (_) { /* ignore */ }
                    }
                }
            }
        });

        child.on('error', (err) => {
            finish({
                ok: false, code: null, result: undefined, stdout, stderr,
                error: err.code === 'ENOENT'
                    ? `Python interpreter not found (${python}). Create the project .venv or set PYTHON_BIN.`
                    : `Failed to run ${label}: ${err.message}`,
            });
        });

        child.on('close', (code) => {
            if (onStderr && stderrBuf.trim()) {
                try { onStderr(stderrBuf); } catch (_) { /* ignore */ }
            }
            const result = parseJsonOutput(stdout);
            if (timedOut) {
                finish({ ok: false, code, result, stdout, stderr, timedOut: true, error: `${label} timed out` });
                return;
            }
            if (code !== 0) {
                const fromResult = result && typeof result === 'object' && (result.error || result.detail);
                const tail = stderr.trim().split(/\r?\n/).slice(-5).join('\n');
                finish({ ok: false, code, result, stdout, stderr, error: fromResult || tail || `${label} exited with code ${code}` });
                return;
            }
            finish({ ok: true, code, result, stdout, stderr });
        });

        if (stdin !== null && stdin !== undefined) {
            child.stdin.on('error', () => { /* child may exit early */ });
            child.stdin.end(typeof stdin === 'string' ? stdin : JSON.stringify(stdin));
        } else {
            child.stdin.end();
        }
    });
}

/**
 * Convenience wrapper for IPC handlers: returns the script's JSON object, or a
 * {success:false, error} object. Never rejects.
 */
async function runPythonJson(script, args = [], opts = {}) {
    const res = await runPython(script, args, opts);
    if (res.result && typeof res.result === 'object' && !Array.isArray(res.result)) {
        if (!res.ok && res.result.success === undefined) {
            return { success: false, error: res.result.error || res.error, ...res.result };
        }
        return res.result;
    }
    if (res.ok && Array.isArray(res.result)) return res.result;
    return { success: false, error: res.error || 'Invalid response from Python script' };
}

/** Startup self-check: does the chosen interpreter have the pipeline's packages? */
async function checkPythonEnvironment() {
    const code = [
        'import importlib.util, json, sys',
        "mods = ['faster_whisper', 'sqlalchemy', 'dateparser', 'httpx', 'numpy']",
        'missing = [m for m in mods if importlib.util.find_spec(m) is None]',
        "print(json.dumps({'success': not missing, 'missing': missing, 'python': sys.executable, 'version': sys.version.split()[0]}))",
    ].join('\n');
    const res = await runPython(null, ['-c', code], { timeoutMs: 30000, label: 'python-self-check' });
    if (res.result && typeof res.result === 'object') return res.result;
    return { success: false, missing: [], python: resolvePython(), error: res.error };
}

module.exports = {
    REPO_ROOT,
    IS_BUNDLED_RUNTIME,
    resolvePython,
    pythonEnv,
    runPython,
    runPythonJson,
    parseJsonOutput,
    killTree,
    checkPythonEnvironment,
};
