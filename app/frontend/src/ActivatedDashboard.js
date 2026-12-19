import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import PropTypes from 'prop-types';
import JiraDashboard from './JiraDashboard';
import CalendarDashboard from './CalendarDashboard';
import ProfileSettings from './ProfileSettings';
import { TranscriptModal } from './MeetingAnalysis';
import {
    getUserTimeZone,
    formatDateTime,
    formatDuration,
    formatTotalTime,
    meetingItemCounts,
    jobIdFromMeeting,
    parseDate,
    sortMeetings,
} from './meetingUtils';
import {
    Mic,
    FileText,
    CheckSquare,
    Calendar,
    Settings,
    Home,
    Clock,
    PlayCircle,
    StopCircle,
    Copy,
    Target,
    Zap,
    BarChart3,
    ChevronRight,
    ShieldCheck,
    ShieldAlert,
    Key,
    RefreshCw,
    XCircle,
    CheckCircle2,
    AlertCircle,
    Loader2,
    RotateCcw,
} from 'lucide-react';

const STAGE_LABELS = {
    transcription: 'Transcribing',
    extraction: 'Extracting action items',
    conversion: 'Preparing payloads',
    saving: 'Saving',
    complete: 'Complete',
};

const STATUS_STYLES = {
    completed: 'bg-green-100 text-green-700',
    processing: 'bg-yellow-100 text-yellow-800',
    failed: 'bg-red-100 text-red-700',
    cancelled: 'bg-gray-200 text-gray-700',
};

function licenseRemaining(status) {
    if (!status) return { label: '...', sub: 'loading', days: undefined };
    let val = status.days_remaining;
    if (val == null && status.expiration) val = (new Date(status.expiration) - new Date()) / 86400000;
    if (val == null) return { label: '∞', sub: 'Forever', days: null };
    if (val < 0) return { label: 'Expired', sub: 'license expired', days: val };
    if (val < 1 / 24) return { label: `${Math.max(1, Math.ceil(val * 1440))}m`, sub: 'until expiry', days: val };
    if (val < 1) {
        const totalMins = Math.ceil(val * 1440);
        const h = Math.floor(totalMins / 60);
        const m = totalMins % 60;
        return { label: m ? `${h}h ${m}m` : `${h}h`, sub: 'hours left', days: val };
    }
    return { label: `${Math.ceil(val)}d`, sub: 'days left', days: val };
}

const GATE_MESSAGES = {
    expired: 'Your license has expired. Past meetings and transcripts remain available, but recording and Jira/Calendar pushes are disabled until you renew.',
    not_activated: 'No active license found. Past meetings remain viewable; activate a license to record and push.',
    invalid: 'Your license could not be validated on this device. Past meetings remain viewable; re-apply your license to record and push.',
    service_unavailable: 'The local license service is not responding. Recording and pushes are disabled until it is reachable.',
};

export default function ActivatedDashboard({
    status,
    licenseGate,
    message,
    error,
    loading,
    recordingActive,
    recordingStatus,
    recordingError,
    lastRecordingPath,
    userConfig,
    ipcRenderer,
    onStartRecording,
    onStopRecording,
    onRefreshStatus,
    onRenewLicense,
    onCopyRecordingPath,
}) {
    const [activeTab, setActiveTab] = useState('home');
    const [sidebarExpanded, setSidebarExpanded] = useState(false);
    const [meetingDuration, setMeetingDuration] = useState(0);
    const [showNameModal, setShowNameModal] = useState(false);
    const [sessionName, setSessionName] = useState('');
    const [meetings, setMeetings] = useState([]);
    const [meetingsLoading, setMeetingsLoading] = useState(true);
    const [meetingsError, setMeetingsError] = useState('');
    const [transcriptMeetingId, setTranscriptMeetingId] = useState(null);
    const [jobs, setJobs] = useState({});
    const [toasts, setToasts] = useState([]);
    const [navTarget, setNavTarget] = useState(null); // { meetingId, nonce }
    const [busy, setBusy] = useState({}); // meetingId -> 'reprocess' | 'cancel'
    const [stopping, setStopping] = useState(false);
    const [ollama, setOllama] = useState(null); // local LLM status from main (ollama_manager.js)

    const mountedRef = useRef(true);
    const loadSeqRef = useRef(0);
    const timersRef = useRef(new Set());
    const reloadTimerRef = useRef(null);

    const userTz = getUserTimeZone(userConfig);
    const entitled = licenseGate ? Boolean(licenseGate.entitled) : Boolean(status?.activated);
    const gateReason = licenseGate?.reason || (entitled ? 'ok' : 'not_activated');

    useEffect(() => {
        mountedRef.current = true;
        const timers = timersRef.current;
        return () => {
            mountedRef.current = false;
            timers.forEach((t) => clearTimeout(t));
            timers.clear();
            if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
        };
    }, []);

    const later = useCallback((fn, ms) => {
        const t = setTimeout(() => {
            timersRef.current.delete(t);
            if (mountedRef.current) fn();
        }, ms);
        timersRef.current.add(t);
    }, []);

    const pushToast = useCallback((type, text, action) => {
        const id = `${Date.now()}-${Math.random()}`;
        setToasts((prev) => [...prev.slice(-3), { id, type, text, action }]);
        later(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6000);
    }, [later]);

    // ---------------------------------------------------------------- meetings
    const loadMeetings = useCallback(async () => {
        if (!ipcRenderer) {
            setMeetingsLoading(false);
            return;
        }
        const seq = ++loadSeqRef.current;
        try {
            const result = await ipcRenderer.invoke('get-all-meetings');
            if (!mountedRef.current || seq !== loadSeqRef.current) return;
            if (result?.success) {
                setMeetings(sortMeetings(result.meetings || []));
                setMeetingsError('');
            } else {
                setMeetingsError(result?.error || 'Failed to load meetings');
            }
        } catch (err) {
            if (mountedRef.current && seq === loadSeqRef.current) setMeetingsError(err?.message || 'Failed to load meetings');
        } finally {
            if (mountedRef.current && seq === loadSeqRef.current) setMeetingsLoading(false);
        }
    }, [ipcRenderer]);

    const scheduleReload = useCallback(() => {
        if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
        reloadTimerRef.current = setTimeout(() => {
            reloadTimerRef.current = null;
            if (mountedRef.current) loadMeetings();
        }, 250);
    }, [loadMeetings]);

    useEffect(() => {
        loadMeetings();
    }, [loadMeetings]);

    // ------------------------------------------------- IPC event subscriptions
    useEffect(() => {
        if (!ipcRenderer) return undefined;

        const onMeetingChanged = () => scheduleReload();

        const onProcessingState = (_event, payload) => {
            if (!payload || !payload.jobId) return;
            const { jobId, status: st } = payload;
            setJobs((prev) => ({ ...prev, [jobId]: { ...(prev[jobId] || {}), ...payload, updatedAt: Date.now() } }));
            if (st === 'completed') {
                const mid = payload.meetingId;
                pushToast('success', 'Meeting processed — transcript and action items are ready.',
                    mid != null ? { label: 'View', onClick: () => setTranscriptMeetingId(mid) } : null);
                scheduleReload();
                later(() => setJobs((prev) => {
                    const next = { ...prev };
                    delete next[jobId];
                    return next;
                }), 4000);
            } else if (st === 'cancelled') {
                pushToast('info', 'Processing cancelled.');
                scheduleReload();
                setJobs((prev) => {
                    const next = { ...prev };
                    delete next[jobId];
                    return next;
                });
            } else if (st === 'error') {
                pushToast('error', `Processing failed: ${payload.error || payload.message || 'unknown error'}`);
                scheduleReload();
            }
        };

        ipcRenderer.on('meeting-updated', onMeetingChanged);
        ipcRenderer.on('meeting-saved', onMeetingChanged);
        ipcRenderer.on('processing-state', onProcessingState);
        return () => {
            ipcRenderer.removeListener('meeting-updated', onMeetingChanged);
            ipcRenderer.removeListener('meeting-saved', onMeetingChanged);
            ipcRenderer.removeListener('processing-state', onProcessingState);
        };
    }, [ipcRenderer, scheduleReload, pushToast, later]);

    // ------------------------------------------------------------ recording
    useEffect(() => {
        if (!recordingActive) {
            setMeetingDuration(0);
            return undefined;
        }
        const startedAt = Date.now();
        const interval = setInterval(() => {
            setMeetingDuration(Math.floor((Date.now() - startedAt) / 1000));
        }, 1000);
        return () => clearInterval(interval);
    }, [recordingActive]);

    const handleStartClick = () => {
        if (!entitled) {
            pushToast('error', 'Recording is disabled until your license is renewed.');
            return;
        }
        setSessionName('');
        setShowNameModal(true);
    };

    const handleConfirmStart = async () => {
        const name = sessionName.trim();
        if (!name) return;
        setShowNameModal(false);
        const result = await onStartRecording?.({ sessionName: name });
        if (result?.status === 'license_blocked') {
            pushToast('error', 'Recording blocked: your license is not active. Renew to continue.');
        }
    };

    const handleStopMeeting = async () => {
        if (stopping) return;
        setStopping(true);
        try {
            const result = await onStopRecording?.();
            if (result?.jobId) {
                setJobs((prev) => ({
                    ...prev,
                    [result.jobId]: prev[result.jobId] || {
                        jobId: result.jobId,
                        meetingId: result.meetingId,
                        status: 'queued',
                        stage: 'transcription',
                        pct: 0,
                        message: 'Queued for processing',
                    },
                }));
            }
            scheduleReload();
        } finally {
            if (mountedRef.current) setStopping(false);
        }
    };

    // ------------------------------------------------------ meeting actions
    const jobForMeeting = useCallback((meeting) => {
        const list = Object.values(jobs);
        const byId = list.find((j) => j.meetingId != null && String(j.meetingId) === String(meeting.id));
        if (byId) return byId;
        const jid = jobIdFromMeeting(meeting);
        return jid ? jobs[jid] || null : null;
    }, [jobs]);

    const handleReprocess = async (meeting) => {
        if (!ipcRenderer || busy[meeting.id]) return;
        setBusy((b) => ({ ...b, [meeting.id]: 'reprocess' }));
        try {
            const result = await ipcRenderer.invoke('reprocess-meeting', meeting.id);
            if (result?.success) {
                if (result.jobId) {
                    setJobs((prev) => ({
                        ...prev,
                        [result.jobId]: { jobId: result.jobId, meetingId: meeting.id, status: 'queued', stage: 'transcription', pct: 0, message: 'Queued for re-processing' },
                    }));
                }
                pushToast('info', `Re-processing "${meeting.session_name || 'meeting'}"…`);
                scheduleReload();
            } else {
                pushToast('error', `Could not re-process: ${result?.error || 'unknown error'}`);
            }
        } catch (err) {
            pushToast('error', `Could not re-process: ${err?.message || err}`);
        } finally {
            if (mountedRef.current) setBusy((b) => { const n = { ...b }; delete n[meeting.id]; return n; });
        }
    };

    const handleCancel = async (meeting, jobId) => {
        if (!ipcRenderer || !jobId || busy[meeting.id]) return;
        setBusy((b) => ({ ...b, [meeting.id]: 'cancel' }));
        try {
            const result = await ipcRenderer.invoke('cancel-processing', jobId);
            if (!result?.success) pushToast('error', `Could not cancel: ${result?.error || 'job not running'}`);
            scheduleReload();
        } catch (err) {
            pushToast('error', `Could not cancel: ${err?.message || err}`);
        } finally {
            if (mountedRef.current) setBusy((b) => { const n = { ...b }; delete n[meeting.id]; return n; });
        }
    };

    const dismissJob = (jobId) => setJobs((prev) => { const n = { ...prev }; delete n[jobId]; return n; });

    const goToIntegration = (tab, meeting) => {
        setNavTarget({ meetingId: meeting.id, nonce: Date.now() });
        setActiveTab(tab);
    };

    // ------------------------------------------------------------- derived
    const stats = useMemo(() => {
        const weekAgo = Date.now() - 7 * 86400000;
        let actionItems = 0;
        let totalSeconds = 0;
        let thisWeek = 0;
        meetings.forEach((m) => {
            actionItems += meetingItemCounts(m).tasks;
            totalSeconds += Number(m.duration) || 0;
            const d = parseDate(m.created_at);
            if (d && d.getTime() >= weekAgo) thisWeek += 1;
        });
        return { totalMeetings: meetings.length, actionItems, totalTime: formatTotalTime(totalSeconds), thisWeek };
    }, [meetings]);

    const transcriptMeeting = useMemo(
        () => meetings.find((m) => String(m.id) === String(transcriptMeetingId)) || null,
        [meetings, transcriptMeetingId],
    );

    const activeJobs = Object.values(jobs).sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
    const remaining = licenseRemaining(status);

    const navItems = [
        { id: 'home', label: 'Dashboard', icon: Home },
        { id: 'meetings', label: 'Meetings', icon: FileText },
        { id: 'jira', label: 'Jira Tasks', icon: CheckSquare },
        { id: 'calendar', label: 'Calendar', icon: Calendar },
        { id: 'settings', label: 'Profile', icon: Settings },
    ];

    // ------------------------------------------------------------ renderers
    const renderStatusBadge = (meeting) => (
        <span className={`text-xs px-2 py-1 rounded-full font-medium ${STATUS_STYLES[meeting.status] || 'bg-gray-100 text-gray-600'}`}>
            {meeting.status || 'unknown'}
        </span>
    );

    const renderMeetingCard = (meeting, { compact = false } = {}) => {
        const counts = meetingItemCounts(meeting);
        const job = jobForMeeting(meeting);
        const jobId = job?.jobId || jobIdFromMeeting(meeting);
        const isProcessing = meeting.status === 'processing';
        const isCompleted = meeting.status === 'completed';
        const canRetry = meeting.status === 'failed' || meeting.status === 'cancelled';
        const busyState = busy[meeting.id];

        return (
            <div key={meeting.id} className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 hover:border-blue-300 transition-all">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-3 mb-1 flex-wrap">
                            <h3 className="text-lg font-medium text-gray-900 truncate">{meeting.session_name || 'Untitled meeting'}</h3>
                            {renderStatusBadge(meeting)}
                        </div>
                        <div className="flex items-center gap-4 text-sm text-gray-600 flex-wrap">
                            <span className="flex items-center gap-1"><Calendar className="h-4 w-4" />{formatDateTime(meeting.created_at, userTz) || '—'}</span>
                            <span className="flex items-center gap-1"><Clock className="h-4 w-4" />{meeting.duration ? formatDuration(meeting.duration) : '—'}</span>
                            {isCompleted && (
                                <span className="flex items-center gap-1">
                                    <CheckSquare className="h-4 w-4" />
                                    {counts.total === 0 ? 'No items' : `${counts.tasks} task${counts.tasks === 1 ? '' : 's'} · ${counts.events} event${counts.events === 1 ? '' : 's'}`}
                                </span>
                            )}
                        </div>
                        {isProcessing && job && (
                            <div className="mt-3">
                                <div className="flex justify-between text-xs text-gray-600 mb-1">
                                    <span>{STAGE_LABELS[job.stage] || job.stage || 'Processing'}{job.message ? ` — ${job.message}` : ''}</span>
                                    <span>{Math.round(job.pct || 0)}%</span>
                                </div>
                                <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
                                    <div className="h-full bg-blue-500 transition-all" style={{ width: `${Math.min(100, Math.max(2, job.pct || 0))}%` }} />
                                </div>
                            </div>
                        )}
                        {isProcessing && !job && <p className="mt-2 text-xs text-gray-500">Processing in the background…</p>}
                        {meeting.status === 'failed' && meeting.error && (
                            <p className="mt-2 text-sm text-red-600 break-words">{meeting.error}</p>
                        )}
                    </div>
                </div>
                {!compact && (
                    <div className="flex items-center gap-2 pt-4 mt-4 border-t border-gray-200 flex-wrap">
                        <button
                            onClick={() => setTranscriptMeetingId(meeting.id)}
                            disabled={!meeting.transcript_json && !meeting.decision_output_json}
                            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium flex items-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            <FileText className="h-4 w-4" /> View Transcript
                        </button>
                        {isCompleted && counts.jira > 0 && (
                            <button onClick={() => goToIntegration('jira', meeting)}
                                className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 text-sm font-medium flex items-center gap-2">
                                <CheckSquare className="h-4 w-4" /> Send to Jira
                            </button>
                        )}
                        {isCompleted && counts.calendar > 0 && (
                            <button onClick={() => goToIntegration('calendar', meeting)}
                                className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 text-sm font-medium flex items-center gap-2">
                                <Calendar className="h-4 w-4" /> Add to Calendar
                            </button>
                        )}
                        {canRetry && (
                            <button onClick={() => handleReprocess(meeting)} disabled={Boolean(busyState)}
                                className="px-4 py-2 bg-amber-100 text-amber-800 rounded-lg hover:bg-amber-200 text-sm font-medium flex items-center gap-2 disabled:opacity-50">
                                {busyState === 'reprocess' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Re-process
                            </button>
                        )}
                        {isProcessing && jobId && (
                            <button onClick={() => handleCancel(meeting, jobId)} disabled={Boolean(busyState)}
                                className="px-4 py-2 bg-red-50 text-red-700 rounded-lg hover:bg-red-100 text-sm font-medium flex items-center gap-2 disabled:opacity-50">
                                {busyState === 'cancel' ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />} Cancel
                            </button>
                        )}
                    </div>
                )}
            </div>
        );
    };

    const renderMeetingList = (list, opts) => {
        if (meetingsLoading && meetings.length === 0) {
            return (
                <div className="flex items-center gap-2 text-gray-500 p-6"><Loader2 className="h-4 w-4 animate-spin" /> Loading meetings…</div>
            );
        }
        if (meetingsError && meetings.length === 0) {
            return (
                <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700 text-sm flex items-center justify-between">
                    <span>{meetingsError}</span>
                    <button onClick={loadMeetings} className="underline">Retry</button>
                </div>
            );
        }
        if (list.length === 0) {
            return (
                <div className="bg-white rounded-xl border border-gray-200 p-10 text-center">
                    <FileText className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                    <h3 className="text-lg font-medium text-gray-900 mb-1">No meetings yet</h3>
                    <p className="text-gray-600 text-sm">Start a meeting to see it appear here.</p>
                </div>
            );
        }
        return <div className="space-y-3">{list.map((m) => renderMeetingCard(m, opts))}</div>;
    };

    const renderProcessingBanner = () => {
        if (!activeJobs.length) return null;
        return (
            <div className="space-y-2 mb-6">
                {activeJobs.map((job) => {
                    const isError = job.status === 'error';
                    const isDone = job.status === 'completed';
                    const meeting = meetings.find((m) => String(m.id) === String(job.meetingId));
                    return (
                        <div key={job.jobId}
                            className={`rounded-xl border p-4 ${isError ? 'bg-red-50 border-red-200' : isDone ? 'bg-green-50 border-green-200' : 'bg-blue-50 border-blue-200'}`}>
                            <div className="flex items-center justify-between gap-4">
                                <div className="flex items-center gap-3 min-w-0">
                                    {isError ? <AlertCircle className="h-5 w-5 text-red-600 flex-shrink-0" />
                                        : isDone ? <CheckCircle2 className="h-5 w-5 text-green-600 flex-shrink-0" />
                                            : <Loader2 className="h-5 w-5 text-blue-600 animate-spin flex-shrink-0" />}
                                    <div className="min-w-0">
                                        <p className="text-sm font-medium text-gray-900 truncate">
                                            {isError ? 'Processing failed' : isDone ? 'Processing complete' : (STAGE_LABELS[job.stage] || 'Processing')}
                                            {meeting?.session_name ? ` · ${meeting.session_name}` : ''}
                                        </p>
                                        <p className={`text-xs truncate ${isError ? 'text-red-700' : 'text-gray-600'}`}>
                                            {isError ? (job.error || job.message || 'Unknown error') : (job.message || '')}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0">
                                    {!isError && !isDone && <span className="text-sm text-gray-700 tabular-nums">{Math.round(job.pct || 0)}%</span>}
                                    {!isError && !isDone && (
                                        <button onClick={() => ipcRenderer?.invoke('cancel-processing', job.jobId).catch(() => {})}
                                            className="text-xs px-2 py-1 rounded-md bg-white border border-gray-200 hover:bg-gray-50">Cancel</button>
                                    )}
                                    {isError && meeting && (
                                        <button onClick={() => { dismissJob(job.jobId); handleReprocess(meeting); }}
                                            className="text-xs px-2 py-1 rounded-md bg-white border border-red-200 text-red-700 hover:bg-red-100">Re-process</button>
                                    )}
                                    {(isError || isDone) && (
                                        <button onClick={() => dismissJob(job.jobId)} className="p-1 rounded hover:bg-white/60" aria-label="Dismiss">
                                            <XCircle className="h-4 w-4 text-gray-500" />
                                        </button>
                                    )}
                                </div>
                            </div>
                            {!isError && !isDone && (
                                <div className="mt-3 h-1.5 bg-white rounded-full overflow-hidden">
                                    <div className="h-full bg-blue-500 transition-all" style={{ width: `${Math.min(100, Math.max(2, job.pct || 0))}%` }} />
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        );
    };

    useEffect(() => {
        if (!ipcRenderer) return undefined;
        const onOllama = (_event, payload) => {
            if (mountedRef.current) setOllama(payload);
        };
        ipcRenderer.on('ollama-status', onOllama);
        ipcRenderer.invoke('ollama-status').then((s) => {
            if (mountedRef.current && s) setOllama(s);
        }).catch(() => { });
        return () => ipcRenderer.removeListener('ollama-status', onOllama);
    }, [ipcRenderer]);

    const recheckOllama = () => {
        ipcRenderer?.invoke('ollama-status', { recheck: true }).then((s) => s && setOllama(s)).catch(() => { });
    };

    const renderOllamaBanner = () => {
        const s = ollama?.status;
        if (!s || s === 'ready' || s === 'unknown') return null;
        const basic = 'Until then MeetJot uses basic rule-based extraction, which finds fewer tasks and decisions.';
        let title;
        let body;
        let actions = null;
        if (s === 'not_installed') {
            title = 'Install Ollama for full AI extraction';
            body = `MeetJot's AI runs locally through Ollama (free). After you install it, MeetJot downloads its AI model (${ollama.model}, about 2 GB) automatically. ${basic}`;
            actions = (
                <>
                    <button onClick={() => window.open(ollama.downloadUrl, '_blank')} className="px-3 py-2 text-sm rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 flex items-center gap-1">
                        <Zap className="h-4 w-4" /> Install Ollama
                    </button>
                    <button onClick={recheckOllama} className="px-3 py-2 text-sm rounded-lg bg-white border border-indigo-300 text-indigo-800 hover:bg-indigo-100 flex items-center gap-1">
                        <RefreshCw className="h-4 w-4" /> Check again
                    </button>
                </>
            );
        } else if (s === 'not_running') {
            title = 'Ollama is not running';
            body = `Start Ollama from the Start menu so MeetJot can use its local AI. ${basic}`;
            actions = (
                <button onClick={recheckOllama} className="px-3 py-2 text-sm rounded-lg bg-white border border-indigo-300 text-indigo-800 hover:bg-indigo-100 flex items-center gap-1">
                    <RefreshCw className="h-4 w-4" /> Check again
                </button>
            );
        } else if (s === 'model_missing' || s === 'pulling') {
            const pct = ollama.progress ?? 0;
            title = `Downloading the AI model (${ollama.model})`;
            body = (
                <span className="block">
                    <span className="block mb-2">{pct}% · about 2 GB, one time only. You can keep using MeetJot meanwhile.</span>
                    <span className="block w-full max-w-md bg-indigo-100 rounded-full h-2 overflow-hidden">
                        <span className="block h-full bg-indigo-600 rounded-full transition-all duration-500" style={{ width: `${pct}%` }} />
                    </span>
                </span>
            );
        } else if (s === 'error') {
            title = 'AI model download failed';
            body = `${ollama.error || 'Unknown error.'} ${basic}`;
            actions = (
                <button onClick={() => ipcRenderer?.invoke('ollama-retry-download').then((st) => st && setOllama(st)).catch(() => { })} className="px-3 py-2 text-sm rounded-lg bg-white border border-indigo-300 text-indigo-800 hover:bg-indigo-100 flex items-center gap-1">
                    <RotateCcw className="h-4 w-4" /> Retry download
                </button>
            );
        } else {
            return null;
        }
        return (
            <div className="mb-6 rounded-xl border border-indigo-200 bg-indigo-50 p-4 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                    {s === 'pulling' || s === 'model_missing'
                        ? <Loader2 className="h-5 w-5 text-indigo-600 mt-0.5 flex-shrink-0 animate-spin" />
                        : <Zap className="h-5 w-5 text-indigo-600 mt-0.5 flex-shrink-0" />}
                    <div className="min-w-0">
                        <p className="font-medium text-indigo-900">{title}</p>
                        <div className="text-sm text-indigo-800">{body}</div>
                    </div>
                </div>
                {actions && <div className="flex gap-2 flex-shrink-0">{actions}</div>}
            </div>
        );
    };

    const renderLicenseBanner = () => {
        if (entitled) return null;
        return (
            <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                    <ShieldAlert className="h-5 w-5 text-amber-600 mt-0.5 flex-shrink-0" />
                    <div>
                        <p className="font-medium text-amber-900">{gateReason === 'expired' ? 'License expired' : 'License inactive'}</p>
                        <p className="text-sm text-amber-800">{GATE_MESSAGES[gateReason] || GATE_MESSAGES.not_activated}</p>
                    </div>
                </div>
                <div className="flex gap-2 flex-shrink-0">
                    <button onClick={() => onRefreshStatus?.()} className="px-3 py-2 text-sm rounded-lg bg-white border border-amber-300 text-amber-800 hover:bg-amber-100 flex items-center gap-1">
                        <RefreshCw className="h-4 w-4" /> Re-check
                    </button>
                    {onRenewLicense && (
                        <button onClick={onRenewLicense} className="px-3 py-2 text-sm rounded-lg bg-amber-600 text-white hover:bg-amber-700 flex items-center gap-1">
                            <Key className="h-4 w-4" /> Renew / enter license
                        </button>
                    )}
                </div>
            </div>
        );
    };

    const renderHome = () => (
        <div className="space-y-6">
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8">
                <h1 className="text-4xl font-light text-gray-900 mb-3">Welcome to MeetJot{userConfig?.userName ? `, ${userConfig.userName}` : ''}</h1>
                <p className="text-gray-600 max-w-2xl leading-relaxed">
                    Record a meeting, and when you stop MeetJot transcribes it locally, extracts tasks and events,
                    and lets you review them before sending anything to Jira or Google Calendar.
                </p>
            </div>

            {error && <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-red-700">{error}</div>}
            {message && <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 text-green-700">{message}</div>}

            {/* License Status Card */}
            <div className="bg-gradient-to-br from-indigo-900 to-slate-900 rounded-2xl shadow-lg border border-indigo-500/30 p-8 text-white relative overflow-hidden">
                <div className="absolute top-0 right-0 p-3 opacity-10"><ShieldCheck className="w-48 h-48" /></div>
                <div className="relative z-10">
                    <div className="flex items-center justify-between mb-6">
                        <div>
                            <h2 className="text-2xl font-light text-white mb-1">License Status</h2>
                            <p className="text-indigo-200 text-sm">Your subscription details</p>
                        </div>
                        <div className={`px-4 py-1.5 rounded-full text-sm font-medium flex items-center gap-2 ${entitled ? 'bg-green-500/20 text-green-300 border border-green-500/30' : 'bg-red-500/20 text-red-300 border border-red-500/30'}`}>
                            <div className={`h-2 w-2 rounded-full ${entitled ? 'bg-green-400 animate-pulse' : 'bg-red-400'}`} />
                            {entitled ? 'ACTIVE' : (gateReason === 'expired' ? 'EXPIRED' : 'INACTIVE')}
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                        <div>
                            <p className="text-indigo-300 text-xs font-medium uppercase tracking-wider mb-2">License ID</p>
                            <div className="flex items-center gap-2">
                                <Key className="h-5 w-5 text-indigo-400" />
                                <p className="font-mono text-lg truncate">{status?.license_id || userConfig?.licenseId || '—'}</p>
                            </div>
                        </div>
                        <div>
                            <p className="text-indigo-300 text-xs font-medium uppercase tracking-wider mb-2">Expires On</p>
                            <div className="flex items-center gap-2">
                                <Calendar className="h-5 w-5 text-indigo-400" />
                                <p className="text-lg">
                                    {status?.expiration
                                        ? formatDateTime(status.expiration, userTz, { hour: undefined, minute: undefined, month: 'long' })
                                        : (!status ? (loading ? 'Loading…' : '—') : (status.activated ? 'Lifetime License' : '—'))}
                                </p>
                            </div>
                        </div>
                        <div>
                            <p className="text-indigo-300 text-xs font-medium uppercase tracking-wider mb-2">Time Remaining</p>
                            <div className="flex items-center gap-4">
                                <div className="flex-1 bg-white/10 rounded-full h-3 overflow-hidden">
                                    <div
                                        className={`h-full rounded-full transition-all duration-1000 ${remaining.days == null ? 'bg-green-400' : remaining.days < 1 ? 'bg-red-500' : remaining.days < 7 ? 'bg-yellow-400' : 'bg-green-400'}`}
                                        style={{ width: `${remaining.days == null ? (remaining.days === null ? 100 : 5) : remaining.days <= 0 ? 5 : Math.min(100, Math.max(5, (remaining.days / 30) * 100))}%` }}
                                    />
                                </div>
                                <span className="text-lg font-medium min-w-[4ch] text-right">{remaining.label}</span>
                            </div>
                            <p className="text-xs text-indigo-300 mt-1 text-right">{remaining.sub}</p>
                        </div>
                    </div>
                </div>
            </div>

            {/* Meeting Controls */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8">
                <div className="flex items-center justify-between mb-6 gap-4">
                    <div>
                        <h2 className="text-2xl font-light text-gray-900 mb-2">Meeting Controls</h2>
                        <p className="text-gray-600">Capture mic and system audio; transcription and AI extraction run locally after you stop.</p>
                    </div>
                    <div className="flex items-center gap-4">
                        <div className={`px-3 py-1.5 rounded-full flex items-center gap-2 text-sm font-medium ${recordingActive ? 'bg-red-50 text-red-700 border border-red-200' : 'bg-gray-50 text-gray-600 border border-gray-200'}`}>
                            <div className={`h-2 w-2 rounded-full ${recordingActive ? 'bg-red-500 animate-pulse' : 'bg-gray-400'}`} />
                            {recordingActive ? 'RECORDING' : 'IDLE'}
                        </div>
                        {!recordingActive ? (
                            <button
                                onClick={handleStartClick}
                                disabled={loading || !entitled}
                                title={!entitled ? 'Recording is disabled until your license is renewed' : undefined}
                                className="flex items-center gap-2 px-5 py-2.5 rounded-lg font-medium transition-all bg-blue-600 text-white hover:bg-blue-700 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                <PlayCircle className="h-4 w-4" /> Start Meeting
                            </button>
                        ) : (
                            <button
                                onClick={handleStopMeeting}
                                disabled={stopping}
                                className="flex items-center gap-2 px-5 py-2.5 rounded-lg font-medium transition-all bg-red-600 text-white hover:bg-red-700 shadow-sm disabled:opacity-60"
                            >
                                {stopping ? <Loader2 className="h-4 w-4 animate-spin" /> : <StopCircle className="h-4 w-4" />} Stop Meeting
                            </button>
                        )}
                    </div>
                </div>

                {recordingActive && (
                    <div className="bg-gradient-to-r from-blue-50 to-purple-50 rounded-xl p-6 mb-6 border border-blue-200">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-4">
                                <div className="bg-white rounded-full p-3 shadow-sm"><Clock className="h-6 w-6 text-blue-600" /></div>
                                <div>
                                    <p className="text-sm text-gray-600 mb-1">Meeting Duration</p>
                                    <p className="text-3xl font-light text-gray-900 tabular-nums">{formatDuration(meetingDuration)}</p>
                                </div>
                            </div>
                            <div className="text-right">
                                <p className="text-sm text-gray-600 mb-1">Status</p>
                                <p className="text-sm font-medium text-blue-600">● Recording… transcription starts when you stop</p>
                            </div>
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-2 gap-4 pt-6 border-t border-gray-200">
                    {[
                        [Mic, 'Audio Capture', 'Microphone + system audio'],
                        [FileText, 'Local Transcription', 'Runs on this PC after you stop'],
                        [Zap, 'AI Summarization', 'Key points, decisions, questions'],
                        [Target, 'Action Items', 'Review, then send to Jira / Calendar'],
                    ].map(([Icon, title, sub]) => (
                        <div key={title} className="flex items-start gap-3">
                            <div className="bg-blue-100 rounded-lg p-2"><Icon className="h-4 w-4 text-blue-600" /></div>
                            <div>
                                <p className="font-medium text-gray-900 text-sm">{title}</p>
                                <p className="text-xs text-gray-600">{sub}</p>
                            </div>
                        </div>
                    ))}
                </div>

                {(lastRecordingPath || recordingError) && (
                    <div className="mt-6 bg-gray-50 rounded-xl p-4 border border-gray-200">
                        <p className="text-sm text-gray-600 mb-2">{recordingStatus}</p>
                        {lastRecordingPath && (
                            <div className="flex items-center gap-2 mt-2">
                                <p className="text-xs text-gray-500 truncate flex-1">{lastRecordingPath}</p>
                                <button onClick={() => onCopyRecordingPath?.(lastRecordingPath)} className="text-xs text-blue-600 hover:text-blue-700 font-medium flex items-center gap-1">
                                    <Copy className="h-3 w-3" /> Copy
                                </button>
                            </div>
                        )}
                        {recordingError && <p className="text-xs text-red-600 mt-2">{recordingError}</p>}
                    </div>
                )}
            </div>

            {/* Recent Meetings */}
            <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8">
                <div className="flex items-center justify-between mb-6">
                    <div>
                        <h2 className="text-2xl font-light text-gray-900 mb-1">Recent Meetings</h2>
                        <p className="text-gray-600">Your latest recordings</p>
                    </div>
                    <button onClick={() => setActiveTab('meetings')} className="text-blue-600 hover:text-blue-700 text-sm font-medium flex items-center gap-1">
                        View All <ChevronRight className="h-4 w-4" />
                    </button>
                </div>
                {renderMeetingList(meetings.slice(0, 3), { compact: false })}
            </div>

            {/* Quick Stats */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                    [FileText, 'Total Meetings', stats.totalMeetings],
                    [CheckSquare, 'Tasks Extracted', stats.actionItems],
                    [Clock, 'Total Time', stats.totalTime],
                    [BarChart3, 'Last 7 Days', stats.thisWeek],
                ].map(([Icon, label, value]) => (
                    <div key={label} className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
                        <div className="flex items-center gap-3 mb-2">
                            <div className="bg-blue-100 rounded-lg p-2"><Icon className="h-5 w-5 text-blue-600" /></div>
                            <p className="text-sm text-gray-600">{label}</p>
                        </div>
                        <p className="text-3xl font-light text-gray-900">{meetingsLoading && meetings.length === 0 ? '…' : value}</p>
                    </div>
                ))}
            </div>
        </div>
    );

    const renderContent = () => {
        switch (activeTab) {
            case 'home':
                return renderHome();
            case 'meetings':
                return (
                    <div className="space-y-6">
                        <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8 flex items-center justify-between">
                            <div>
                                <h1 className="text-4xl font-light text-gray-900 mb-2">Meetings & Transcripts</h1>
                                <p className="text-gray-600">Transcripts, summaries and extracted items for every recording</p>
                            </div>
                            <button onClick={loadMeetings} className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium">
                                <RefreshCw className={`h-4 w-4 ${meetingsLoading ? 'animate-spin' : ''}`} /> Refresh
                            </button>
                        </div>
                        {meetingsError && meetings.length > 0 && (
                            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-2 text-sm text-red-700">{meetingsError}</div>
                        )}
                        {renderMeetingList(meetings)}
                    </div>
                );
            case 'jira':
                return (
                    <JiraDashboard
                        userConfig={userConfig}
                        ipcRenderer={ipcRenderer}
                        meetings={meetings}
                        meetingsLoading={meetingsLoading}
                        onReloadMeetings={loadMeetings}
                        initialMeetingId={navTarget?.meetingId ?? null}
                        navNonce={navTarget?.nonce ?? 0}
                        canPush={entitled}
                    />
                );
            case 'calendar':
                return (
                    <CalendarDashboard
                        userConfig={userConfig}
                        ipcRenderer={ipcRenderer}
                        meetings={meetings}
                        meetingsLoading={meetingsLoading}
                        onReloadMeetings={loadMeetings}
                        initialMeetingId={navTarget?.meetingId ?? null}
                        navNonce={navTarget?.nonce ?? 0}
                        canPush={entitled}
                    />
                );
            case 'settings':
                return <ProfileSettings userConfig={userConfig} ipcRenderer={ipcRenderer} status={status} licenseGate={licenseGate} />;
            default:
                return null;
        }
    };

    return (
        <div className="flex min-h-screen bg-gray-50" style={{ fontFamily: '"Space Grotesk", sans-serif', fontWeight: 300 }}>
            {/* Sidebar */}
            <div
                className={`fixed left-0 top-0 h-full bg-white border-r border-gray-200 transition-all duration-300 ease-in-out z-50 shadow-sm ${sidebarExpanded ? 'w-64' : 'w-20'}`}
                onMouseEnter={() => setSidebarExpanded(true)}
                onMouseLeave={() => setSidebarExpanded(false)}
            >
                <div className="flex flex-col h-full">
                    <nav className="flex-1 p-4 space-y-2">
                        {navItems.map((item) => {
                            const Icon = item.icon;
                            const isActive = activeTab === item.id;
                            return (
                                <button
                                    key={item.id}
                                    onClick={() => setActiveTab(item.id)}
                                    className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${isActive ? 'bg-blue-600 text-white shadow-md' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'}`}
                                >
                                    <Icon className="h-5 w-5 flex-shrink-0" />
                                    {sidebarExpanded && <span className="font-medium whitespace-nowrap">{item.label}</span>}
                                </button>
                            );
                        })}
                    </nav>
                    {sidebarExpanded && (
                        <div className="p-4 border-t border-gray-200">
                            <div className="text-xs text-gray-500 text-center">MeetJot v1.0.0</div>
                        </div>
                    )}
                </div>
            </div>

            {/* Main Content */}
            <div className={`flex-1 transition-all duration-300 ${sidebarExpanded ? 'ml-64' : 'ml-20'}`}>
                <div className="p-8 max-w-7xl mx-auto">
                    {renderLicenseBanner()}
                    {renderOllamaBanner()}
                    {renderProcessingBanner()}
                    {renderContent()}
                </div>
            </div>

            {/* Toasts */}
            <div className="fixed top-4 right-4 z-[120] space-y-2 w-80">
                {toasts.map((t) => (
                    <div key={t.id}
                        className={`rounded-xl shadow-lg border px-4 py-3 text-sm flex items-start gap-2 ${t.type === 'success' ? 'bg-green-50 border-green-200 text-green-800' : t.type === 'error' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-white border-gray-200 text-gray-800'}`}>
                        {t.type === 'success' ? <CheckCircle2 className="h-4 w-4 mt-0.5 flex-shrink-0" /> : t.type === 'error' ? <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0" /> : <Zap className="h-4 w-4 mt-0.5 flex-shrink-0" />}
                        <div className="flex-1">
                            <p>{t.text}</p>
                            {t.action && (
                                <button onClick={() => { t.action.onClick(); setToasts((p) => p.filter((x) => x.id !== t.id)); }}
                                    className="mt-1 font-medium underline">{t.action.label}</button>
                            )}
                        </div>
                        <button onClick={() => setToasts((p) => p.filter((x) => x.id !== t.id))} aria-label="Dismiss">
                            <XCircle className="h-4 w-4 opacity-60" />
                        </button>
                    </div>
                ))}
            </div>

            {/* Session Name Modal */}
            {showNameModal && (
                <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
                    <div className="bg-white rounded-2xl shadow-2xl p-8 max-w-md w-full mx-4">
                        <h2 className="text-2xl font-semibold text-gray-900 mb-2">Name Your Session</h2>
                        <p className="text-gray-600 mb-6">Give this meeting a name before starting.</p>
                        <input
                            type="text"
                            value={sessionName}
                            onChange={(e) => setSessionName(e.target.value)}
                            placeholder="e.g., Team Standup, Client Review"
                            className="w-full px-4 py-3 border border-gray-300 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none mb-6 text-gray-900 bg-white placeholder-gray-400"
                            autoFocus
                            onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmStart(); }}
                        />
                        <div className="flex gap-3">
                            <button
                                onClick={() => { setShowNameModal(false); setSessionName(''); }}
                                className="flex-1 px-4 py-3 border border-gray-300 text-gray-700 rounded-xl hover:bg-gray-50 font-medium transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleConfirmStart}
                                disabled={!sessionName.trim()}
                                className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 font-medium transition-colors disabled:opacity-50"
                            >
                                Start Meeting
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {transcriptMeeting && (
                <TranscriptModal meeting={transcriptMeeting} userTimeZone={userTz} onClose={() => setTranscriptMeetingId(null)} />
            )}
        </div>
    );
}

ActivatedDashboard.propTypes = {
    status: PropTypes.object,
    licenseGate: PropTypes.shape({
        entitled: PropTypes.bool,
        reason: PropTypes.string,
    }),
    message: PropTypes.string,
    error: PropTypes.string,
    loading: PropTypes.bool,
    recordingActive: PropTypes.bool.isRequired,
    recordingStatus: PropTypes.string.isRequired,
    recordingError: PropTypes.string,
    lastRecordingPath: PropTypes.string,
    onStartRecording: PropTypes.func.isRequired,
    onStopRecording: PropTypes.func.isRequired,
    onRefreshStatus: PropTypes.func,
    onRenewLicense: PropTypes.func,
    onCopyRecordingPath: PropTypes.func,
    userConfig: PropTypes.object,
    ipcRenderer: PropTypes.object,
};
