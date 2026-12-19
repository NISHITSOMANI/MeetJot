/**
 * Ollama (local LLM) status and model download for the decision agent.
 *
 * Ollama is not bundled with MeetJot. This module:
 *   - checks whether Ollama is installed, running, and has the model,
 *   - starts the installed Ollama app if it is not running,
 *   - downloads the model automatically (POST /api/pull) once Ollama is available,
 *   - reports state to the renderer on the 'ollama-status' channel.
 * Until the model is ready the decision agent uses its rule-based fallback.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const OLLAMA_URL = process.env.MEETJOT_OLLAMA_URL || 'http://127.0.0.1:11434';
const OLLAMA_MODEL = process.env.MEETJOT_OLLAMA_MODEL || 'qwen2.5:3b-instruct';
const OLLAMA_DOWNLOAD_URL = 'https://ollama.com/download/windows';

function ollamaAppPath() {
    const local = process.env.LOCALAPPDATA;
    if (process.platform !== 'win32' || !local) return null;
    const candidate = path.join(local, 'Programs', 'Ollama', 'ollama app.exe');
    return fs.existsSync(candidate) ? candidate : null;
}

class OllamaManager {
    constructor({ log = () => { }, emit = () => { } } = {}) {
        this.log = log;
        this.emit = emit;
        this.state = {
            status: 'unknown', // unknown | not_installed | not_running | model_missing | pulling | ready | error
            model: OLLAMA_MODEL,
            downloadUrl: OLLAMA_DOWNLOAD_URL,
            progress: null, // 0-100 while pulling
            error: null,
        };
        this.pulling = false;
        this.checking = null;
        this.startAttempted = false;
        this.timer = null;
    }

    getState() {
        return { ...this.state };
    }

    _set(patch) {
        this.state = { ...this.state, ...patch };
        this.emit('ollama-status', this.getState());
    }

    _request(method, pathname, body, { timeoutMs = 5000, onLine = null } = {}) {
        return new Promise((resolve, reject) => {
            const url = new URL(pathname, OLLAMA_URL);
            const payload = body ? JSON.stringify(body) : null;
            const req = http.request(url, {
                method,
                headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
                timeout: timeoutMs,
            }, (res) => {
                let buf = '';
                let all = '';
                res.setEncoding('utf8');
                res.on('data', (chunk) => {
                    all += chunk;
                    if (!onLine) return;
                    buf += chunk;
                    const lines = buf.split('\n');
                    buf = lines.pop();
                    for (const line of lines) {
                        if (line.trim()) onLine(line);
                    }
                });
                res.on('end', () => {
                    if (onLine && buf.trim()) onLine(buf);
                    if (res.statusCode >= 400) {
                        reject(new Error(`Ollama HTTP ${res.statusCode}: ${all.slice(0, 200)}`));
                        return;
                    }
                    resolve(all);
                });
            });
            req.on('timeout', () => req.destroy(new Error('timeout')));
            req.on('error', reject);
            if (payload) req.write(payload);
            req.end();
        });
    }

    async _listModels() {
        const text = await this._request('GET', '/api/tags', null, { timeoutMs: 3000 });
        const data = JSON.parse(text || '{}');
        return (data.models || []).map((m) => m.name || m.model).filter(Boolean);
    }

    _hasModel(names) {
        return names.some((n) => n === OLLAMA_MODEL || n === `${OLLAMA_MODEL}:latest`);
    }

    _tryStartOllama() {
        const exe = ollamaAppPath();
        if (!exe || this.startAttempted) return false;
        this.startAttempted = true;
        try {
            const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: true });
            child.on('error', (err) => this.log(`[ollama] could not start Ollama: ${err.message}`));
            child.unref();
            this.log('[ollama] Ollama is installed but not running; started it.');
            return true;
        } catch (err) {
            this.log(`[ollama] could not start Ollama: ${err.message}`);
            return false;
        }
    }

    /** Check Ollama; download the model automatically when it is missing. */
    check({ autoPull = true } = {}) {
        if (this.pulling) return Promise.resolve(this.getState());
        if (this.checking) return this.checking;
        this.checking = (async () => {
            let names;
            try {
                names = await this._listModels();
            } catch (_) {
                if (this._tryStartOllama()) {
                    await new Promise((r) => setTimeout(r, 6000));
                    try { names = await this._listModels(); } catch (_) { /* still down */ }
                }
                if (!names) {
                    this._set({ status: ollamaAppPath() ? 'not_running' : 'not_installed', progress: null, error: null });
                    return this.getState();
                }
            }
            if (this._hasModel(names)) {
                this._set({ status: 'ready', progress: null, error: null });
            } else {
                this._set({ status: 'model_missing', progress: null, error: null });
                if (autoPull) this.pull();
            }
            return this.getState();
        })().finally(() => { this.checking = null; });
        return this.checking;
    }

    /** Download the model (streams progress). */
    async pull() {
        if (this.pulling) return;
        this.pulling = true;
        this.log(`[ollama] downloading model ${OLLAMA_MODEL}`);
        this._set({ status: 'pulling', progress: 0, error: null });
        let lastPct = -1;
        let streamError = null;
        try {
            await this._request('POST', '/api/pull', { model: OLLAMA_MODEL, name: OLLAMA_MODEL, stream: true }, {
                timeoutMs: 0,
                onLine: (line) => {
                    let msg;
                    try { msg = JSON.parse(line); } catch (_) { return; }
                    if (msg.error) {
                        streamError = String(msg.error);
                        return;
                    }
                    if (msg.total && msg.completed != null) {
                        const pct = Math.max(0, Math.min(100, Math.floor((msg.completed / msg.total) * 100)));
                        if (pct !== lastPct) {
                            lastPct = pct;
                            this._set({ status: 'pulling', progress: pct });
                        }
                    }
                },
            });
            if (streamError) throw new Error(streamError);
            this.pulling = false;
            this.log(`[ollama] model ${OLLAMA_MODEL} downloaded`);
            await this.check({ autoPull: false });
        } catch (err) {
            this.pulling = false;
            this.log(`[ollama] model download failed: ${err.message}`);
            this._set({ status: 'error', progress: null, error: `Model download failed: ${err.message}` });
        }
    }

    /** Check now and every intervalMs until the model is ready. */
    startWatching(intervalMs = 60000) {
        this.check().catch(() => { });
        if (this.timer) return;
        this.timer = setInterval(() => {
            if (this.state.status !== 'ready' && this.state.status !== 'error' && !this.pulling) {
                this.check().catch(() => { });
            }
        }, intervalMs);
    }

    stop() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }
}

module.exports = { OllamaManager, OLLAMA_MODEL, OLLAMA_DOWNLOAD_URL };
