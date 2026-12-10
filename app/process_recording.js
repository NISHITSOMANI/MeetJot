/**
 * Recording processing pipeline.
 *
 *   meta.json + audio_mic.wav + audio_system.wav   (per-meeting job folder)
 *     -> Listener Agent   (faster-whisper)  -> transcript.json
 *     -> Decision Agent   (local LLM)       -> decision_output.json
 *     -> Payload Converter                  -> payloads.json
 *     -> UPDATE the meeting's DB row
 *
 * Fixes vs. the previous version: every job has its own folder and passes
 * explicit --input/--output paths (no shared files in the source tree), jobs
 * run one at a time from a queue, every stage has a timeout and can be
 * cancelled, and a failure marks the meeting 'failed' instead of silently
 * reusing the previous meeting's results.
 */

const path = require('path');
const fs = require('fs');
const { REPO_ROOT, runPython, runPythonJson, killTree } = require('./python_runner');

const SCRIPTS = {
    listener: path.join(REPO_ROOT, 'modules', 'AI-agents', 'listener_agent', 'listner_agent.py'),
    decision: path.join(REPO_ROOT, 'modules', 'AI-agents', 'decision_agent', 'run_decision_agent.py'),
    converter: path.join(__dirname, 'payload_converter', 'converter.py'),
    db: path.join(__dirname, 'database', 'db_cli.py'),
};

// Progress ranges per stage (overall pct shown in the UI)
const STAGE_RANGES = {
    transcription: [2, 60],
    extraction: [60, 92],
    conversion: [92, 96],
    saving: [96, 100],
};

function dbCommand(cmd, log) {
    return runPythonJson(SCRIPTS.db, [], { stdin: JSON.stringify(cmd), timeoutMs: 60000, label: 'db_cli', log });
}

class PipelineManager {
    /**
     * @param {object} opts
     *   log(msg)                 – main-process logger
     *   emit(channel, payload)   – send an IPC event to the renderer
     *   notify(title, body)      – OS notification
     */
    constructor({ log = console.log, emit = () => { }, notify = () => { } } = {}) {
        this.log = log;
        this.emit = emit;
        this.notify = notify;
        this.queue = [];
        this.current = null;   // { job, child, cancelled }
    }

    /** job: { jobId, meetingId, jobDir, metaPath, durationSec } */
    enqueue(job) {
        this.queue.push(job);
        this._state(job, { status: 'queued', stage: 'transcription', pct: 0, message: this.current ? 'Waiting for the previous meeting to finish…' : 'Starting…' });
        setImmediate(() => this._drain());
        return job.jobId;
    }

    isBusy() {
        return Boolean(this.current) || this.queue.length > 0;
    }

    cancel(jobId) {
        const idx = this.queue.findIndex((j) => j.jobId === jobId);
        if (idx >= 0) {
            const [job] = this.queue.splice(idx, 1);
            this._finishCancelled(job);
            return true;
        }
        if (this.current && this.current.job.jobId === jobId) {
            this.current.cancelled = true;
            killTree(this.current.child);
            return true;
        }
        return false;
    }

    /** Kill everything (app quit). */
    shutdown() {
        this.queue = [];
        if (this.current) {
            this.current.cancelled = true;
            killTree(this.current.child);
        }
    }

    _state(job, payload) {
        this.emit('processing-state', { jobId: job.jobId, meetingId: job.meetingId, ...payload });
    }

    _jobLog(job, line) {
        try {
            fs.appendFileSync(path.join(job.jobDir, 'pipeline.log'), `[${new Date().toISOString()}] ${line}\n`);
        } catch (_) { /* ignore */ }
    }

    async _drain() {
        if (this.current || this.queue.length === 0) return;
        const job = this.queue.shift();
        this.current = { job, child: null, cancelled: false };
        try {
            await this._run(job);
        } catch (err) {
            this.log(`[pipeline] unexpected error: ${err && err.stack ? err.stack : err}`);
        } finally {
            this.current = null;
            setImmediate(() => this._drain());
        }
    }

    async _stage(job, stage, script, args, timeoutMs) {
        const [lo, hi] = STAGE_RANGES[stage];
        this._state(job, { status: 'running', stage, pct: lo, message: stageMessage(stage) });
        this._jobLog(job, `stage ${stage} start: ${path.basename(script)} ${args.join(' ')}`);

        const res = await runPython(script, args, {
            timeoutMs,
            cwd: job.jobDir,
            label: stage,
            log: this.log,
            onSpawn: (child) => { if (this.current) this.current.child = child; },
            onStderr: (line) => this._jobLog(job, `[${stage}] ${line}`),
            onProgress: (p) => {
                const inner = Math.max(0, Math.min(100, Number(p.pct) || 0));
                this._state(job, {
                    status: 'running',
                    stage,
                    pct: Math.round(lo + (hi - lo) * inner / 100),
                    message: p.message || stageMessage(stage),
                });
            },
        });
        if (this.current) this.current.child = null;

        if (this.current && this.current.cancelled) {
            const err = new Error('cancelled');
            err.cancelled = true;
            throw err;
        }
        const resultOk = res.result && typeof res.result === 'object' ? res.result.success !== false : true;
        if (!res.ok || !resultOk) {
            const msg = (res.result && res.result.error) || res.error || `${stage} failed`;
            this._jobLog(job, `stage ${stage} FAILED: ${msg}`);
            throw new Error(`${stageLabel(stage)} failed: ${msg}`);
        }
        this._jobLog(job, `stage ${stage} done`);
        return res.result;
    }

    async _run(job) {
        const files = {
            transcript: path.join(job.jobDir, 'transcript.json'),
            decision: path.join(job.jobDir, 'decision_output.json'),
            payloads: path.join(job.jobDir, 'payloads.json'),
        };
        // Never let a previous run's output be mistaken for this run's
        for (const f of Object.values(files)) {
            try { fs.unlinkSync(f); } catch (_) { /* not there */ }
        }

        const audioMinutes = Math.max(1, (job.durationSec || 60) / 60);
        // CPU-only budget: generous multiple of real time
        const listenerTimeout = Math.max(10 * 60000, audioMinutes * 2.5 * 60000);
        // local LLM on CPU: allow for a cold model load (~5-8 min on battery) plus generation
        const decisionTimeout = Math.max(15 * 60000, audioMinutes * 1.5 * 60000);

        this.log(`[pipeline] job ${job.jobId} (meeting ${job.meetingId}) started`);
        await dbCommand({ cmd: 'update', id: job.meetingId, fields: { status: 'processing', error: null } }, this.log);
        this.emit('meeting-updated', { meetingId: job.meetingId });

        try {
            await this._stage(job, 'transcription', SCRIPTS.listener,
                ['--meta', job.metaPath, '--output', files.transcript], listenerTimeout);

            await this._stage(job, 'extraction', SCRIPTS.decision,
                ['--input', files.transcript, '--output', files.decision], decisionTimeout);

            await this._stage(job, 'conversion', SCRIPTS.converter,
                ['convert_decision_output_file', files.decision, '--output', files.payloads], 2 * 60000);

            this._state(job, { status: 'running', stage: 'saving', pct: STAGE_RANGES.saving[0], message: 'Saving results…' });
            const saved = await dbCommand({
                cmd: 'update',
                id: job.meetingId,
                fields: { status: 'completed', error: null },
                files: {
                    transcript_json: files.transcript,
                    decision_output_json: files.decision,
                    payloads_json: files.payloads,
                },
            }, this.log);
            if (!saved || saved.success === false) {
                throw new Error(`Saving results failed: ${(saved && saved.error) || 'unknown error'}`);
            }

            this._jobLog(job, 'completed');
            this.log(`[pipeline] job ${job.jobId} completed`);
            this._state(job, { status: 'completed', stage: 'complete', pct: 100, message: 'Processing complete' });
            this.emit('meeting-updated', { meetingId: job.meetingId });
            this.emit('meeting-saved', { meetingId: job.meetingId });
            this.notify('MeetJot - Processing complete', 'Your meeting has been transcribed and analyzed. Review the items before sending them to Jira or Calendar.');
        } catch (err) {
            if (err.cancelled) {
                this._finishCancelled(job);
                return;
            }
            const message = err.message || String(err);
            this.log(`[pipeline] job ${job.jobId} failed: ${message}`);
            // keep whatever partial output exists (e.g. the transcript) so the user still sees it
            const partial = {};
            if (fs.existsSync(files.transcript)) partial.transcript_json = files.transcript;
            if (fs.existsSync(files.decision)) partial.decision_output_json = files.decision;
            await dbCommand({ cmd: 'update', id: job.meetingId, fields: { status: 'failed', error: message }, files: partial }, this.log);
            this._state(job, { status: 'error', stage: 'error', pct: 100, message: `Processing failed: ${message}`, error: message });
            this.emit('meeting-updated', { meetingId: job.meetingId });
            this.notify('MeetJot - Processing failed', message);
        }
    }

    async _finishCancelled(job) {
        this._jobLog(job, 'cancelled');
        await dbCommand({ cmd: 'update', id: job.meetingId, fields: { status: 'cancelled', error: 'Cancelled by user' } }, this.log);
        this._state(job, { status: 'cancelled', stage: 'complete', pct: 100, message: 'Processing cancelled' });
        this.emit('meeting-updated', { meetingId: job.meetingId });
    }
}

function stageLabel(stage) {
    return {
        transcription: 'Transcription',
        extraction: 'Action item extraction',
        conversion: 'Payload conversion',
        saving: 'Saving',
    }[stage] || stage;
}

function stageMessage(stage) {
    return {
        transcription: 'Transcribing audio…',
        extraction: 'Extracting action items and decisions…',
        conversion: 'Preparing Jira and Calendar items…',
        saving: 'Saving results…',
    }[stage] || 'Processing…';
}

module.exports = { PipelineManager, dbCommand, SCRIPTS };
