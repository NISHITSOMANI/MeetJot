import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { CheckSquare, AlertCircle, RefreshCw, Plus, ExternalLink, Loader2, CheckCircle2 } from 'lucide-react';
import { ConfidenceBadge, EvidenceList } from './MeetingAnalysis';
import {
    parseJSON,
    parsePushed,
    formatDateTime,
    getUserTimeZone,
    matchUserByName,
    meetingItemCounts,
    confidenceBand,
    openExternal,
} from './meetingUtils';

const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];

const ERROR_HINTS = {
    AUTH_FAILED: 'Jira rejected your credentials. Check the account email and API token in Profile.',
    NOT_FOUND: 'Jira site not found. Check the Jira domain in Profile.',
    NETWORK: 'Could not reach Jira. Check your network connection.',
    MISSING_CREDENTIALS: 'Jira is not configured. Add your domain, email and API token in Profile.',
};

const itemKey = (item, index) => item.meetjot_item_id || item.original_item?.id || `idx-${index}`;

function normalizePriority(p) {
    if (!p) return 'Medium';
    const match = PRIORITIES.find((x) => x.toLowerCase() === String(p).toLowerCase());
    return match || 'Medium';
}

/**
 * JiraDashboard: review AI-extracted tasks of a meeting and create Jira issues (human in the loop).
 */
const JiraDashboard = ({
    userConfig,
    ipcRenderer,
    meetings = [],
    meetingsLoading = false,
    onReloadMeetings,
    initialMeetingId = null,
    navNonce = 0,
    canPush = true,
}) => {
    const [selectedMeetingId, setSelectedMeetingId] = useState(null);
    const [payloads, setPayloads] = useState(null);
    const [payloadsLoading, setPayloadsLoading] = useState(false);
    const [payloadError, setPayloadError] = useState('');

    const [projects, setProjects] = useState([]);
    const [projectsLoading, setProjectsLoading] = useState(false);
    const [projectsError, setProjectsError] = useState(null); // {code, error}
    const [users, setUsers] = useState([]);

    const [editingItems, setEditingItems] = useState({});
    const [inFlight, setInFlight] = useState({});
    const [itemErrors, setItemErrors] = useState({});
    const [localPushed, setLocalPushed] = useState({}); // `${meetingId}:${itemId}` -> {key,url}
    const [licenseBlocked, setLicenseBlocked] = useState(false);

    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    const userTz = getUserTimeZone(userConfig);
    const pushAllowed = canPush && !licenseBlocked;

    const credentials = useMemo(() => ({
        domain: userConfig?.jiraDomain || '',
        email: userConfig?.jiraEmail || '',
        apiToken: userConfig?.jiraApiKey || '',
    }), [userConfig?.jiraDomain, userConfig?.jiraEmail, userConfig?.jiraApiKey]);

    const selectedMeeting = useMemo(
        () => meetings.find((m) => String(m.id) === String(selectedMeetingId)) || null,
        [meetings, selectedMeetingId],
    );

    const completedMeetings = useMemo(() => meetings.filter((m) => m.status === 'completed' || (!m.status && m.decision_output_json)), [meetings]);

    // ----------------------------------------------------------- projects
    const loadProjects = useCallback(async () => {
        if (!ipcRenderer) return;
        if (!credentials.domain || !credentials.email || !credentials.apiToken) {
            setProjectsError({ code: 'MISSING_CREDENTIALS', error: ERROR_HINTS.MISSING_CREDENTIALS });
            return;
        }
        setProjectsLoading(true);
        setProjectsError(null);
        try {
            const result = await ipcRenderer.invoke('jira-fetch-projects', credentials);
            if (!mountedRef.current) return;
            if (result?.success) {
                setProjects(Array.isArray(result.projects) ? result.projects : []);
            } else {
                setProjects([]);
                setProjectsError({ code: result?.code, error: ERROR_HINTS[result?.code] || result?.error || 'Failed to load Jira projects' });
            }
        } catch (err) {
            if (mountedRef.current) setProjectsError({ code: 'NETWORK', error: err?.message || String(err) });
        } finally {
            if (mountedRef.current) setProjectsLoading(false);
        }
    }, [ipcRenderer, credentials]);

    useEffect(() => {
        loadProjects();
    }, [loadProjects]);

    // ----------------------------------------------------- preselect meeting
    useEffect(() => {
        if (initialMeetingId != null) setSelectedMeetingId(initialMeetingId);
    }, [initialMeetingId, navNonce]);

    // -------------------------------------------- payloads for the meeting
    const selectedPayloadSource = selectedMeeting
        ? `${selectedMeeting.id}|${selectedMeeting.payloads_json ? 'p' : ''}|${selectedMeeting.decision_output_json ? (selectedMeeting.decision_output_json.length) : 0}`
        : '';

    useEffect(() => {
        let cancelled = false;
        setPayloadError('');
        setItemErrors({});
        if (!selectedMeeting) {
            setPayloads(null);
            return undefined;
        }
        const stored = parseJSON(selectedMeeting.payloads_json);
        if (stored && Array.isArray(stored.jira_items)) {
            setPayloads(stored);
            return undefined;
        }
        const decision = parseJSON(selectedMeeting.decision_output_json);
        if (!decision || !ipcRenderer) {
            setPayloads({ jira_items: [] });
            return undefined;
        }
        setPayloadsLoading(true);
        ipcRenderer.invoke('convert-decision-output', decision, '')
            .then((converted) => {
                if (cancelled) return;
                const data = converted?.jira_items ? converted : (converted?.payloads || converted?.data || null);
                if (data && Array.isArray(data.jira_items)) setPayloads(data);
                else {
                    setPayloads({ jira_items: [] });
                    if (converted?.success === false) setPayloadError(converted.error || 'Failed to prepare Jira payloads');
                }
            })
            .catch((err) => { if (!cancelled) setPayloadError(err?.message || 'Failed to prepare Jira payloads'); })
            .finally(() => { if (!cancelled) setPayloadsLoading(false); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedPayloadSource, ipcRenderer]);

    const jiraItems = useMemo(() => (Array.isArray(payloads?.jira_items) ? payloads.jira_items : []), [payloads]);

    // Initialise the edit form whenever the item set changes
    useEffect(() => {
        const defaultProject = projects.length === 1 ? projects[0].key : '';
        const next = {};
        jiraItems.forEach((item, index) => {
            const key = itemKey(item, index);
            const projectFromPayload = item.project && projects.some((p) => p.key === item.project) ? item.project : '';
            next[key] = {
                project: projectFromPayload || defaultProject,
                summary: item.summary || '',
                description: item.description || '',
                priority: normalizePriority(item.priority),
                issueType: item.issueType || 'Task',
                dueDate: item.dueDate ? String(item.dueDate).slice(0, 10) : '',
                labels: Array.isArray(item.labels) ? item.labels.join(', ') : (item.labels || ''),
                assignee: '',
                assigneeTouched: false,
                ownerName: item.assigneeName || item.original_item?.owner || '',
            };
        });
        setEditingItems(next);
        // projects only provide defaults; don't reset user edits when they load later
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [jiraItems]);

    // Fill in project default once projects arrive (only where still empty)
    useEffect(() => {
        if (projects.length !== 1) return;
        setEditingItems((prev) => {
            let changed = false;
            const next = { ...prev };
            Object.keys(next).forEach((k) => {
                if (!next[k].project) { next[k] = { ...next[k], project: projects[0].key }; changed = true; }
            });
            return changed ? next : prev;
        });
    }, [projects]);

    // ------------------------------------------------------------- users
    const projectKeysStr = useMemo(() => {
        const keys = [...new Set(Object.values(editingItems).map((e) => e.project).filter(Boolean))].sort();
        return JSON.stringify(keys);
    }, [editingItems]);

    useEffect(() => {
        const keys = JSON.parse(projectKeysStr);
        if (!ipcRenderer || keys.length === 0) {
            setUsers([]);
            return undefined;
        }
        let cancelled = false;
        ipcRenderer.invoke('jira-fetch-users', credentials, JSON.stringify(keys))
            .then((result) => {
                if (cancelled) return;
                if (result?.success && Array.isArray(result.users)) setUsers(result.users);
            })
            .catch(() => { });
        return () => { cancelled = true; };
    }, [projectKeysStr, ipcRenderer, credentials]);

    // Pre-select assignees by fuzzy matching the owner name (unless the user picked one)
    useEffect(() => {
        if (!users.length) return;
        setEditingItems((prev) => {
            let changed = false;
            const next = { ...prev };
            Object.entries(next).forEach(([k, e]) => {
                if (e.assigneeTouched || e.assignee || !e.ownerName) return;
                const match = matchUserByName(e.ownerName, users);
                if (match) { next[k] = { ...e, assignee: match.accountId }; changed = true; }
            });
            return changed ? next : prev;
        });
    }, [users]);

    const handleFieldChange = (key, field, value) => {
        setEditingItems((prev) => ({
            ...prev,
            [key]: { ...prev[key], [field]: value, ...(field === 'assignee' ? { assigneeTouched: true } : {}) },
        }));
    };

    // ------------------------------------------------------------- push
    const pushedMap = useMemo(() => {
        const fromRow = parsePushed(selectedMeeting);
        const out = {};
        Object.entries(fromRow).forEach(([k, v]) => { if (!v?.target || v.target === 'jira') out[k] = v; });
        Object.entries(localPushed).forEach(([k, v]) => {
            const [mid, iid] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
            if (selectedMeeting && String(selectedMeeting.id) === mid) out[iid] = v;
        });
        return out;
    }, [selectedMeeting, localPushed]);

    const handleCreateIssue = async (item, index) => {
        const key = itemKey(item, index);
        const edit = editingItems[key];
        if (!edit || !selectedMeeting || inFlight[key]) return;
        if (!edit.project || !edit.summary.trim()) {
            setItemErrors((p) => ({ ...p, [key]: 'Project and summary are required.' }));
            return;
        }
        setInFlight((p) => ({ ...p, [key]: true }));
        setItemErrors((p) => ({ ...p, [key]: '' }));
        const issueData = {
            project: edit.project,
            summary: edit.summary.trim(),
            description: edit.description || '',
            priority: edit.priority,
            issueType: edit.issueType || 'Task',
            dueDate: edit.dueDate || undefined,
            labels: edit.labels.split(',').map((l) => l.trim()).filter(Boolean),
            assigneeAccountId: edit.assignee || undefined,
            meetingId: selectedMeeting.id,
            meetjotItemId: item.meetjot_item_id || item.original_item?.id || key,
        };
        try {
            const result = await ipcRenderer.invoke('jira-create-issue', credentials, issueData);
            if (!mountedRef.current) return;
            if (result?.success || result?.code === 'ALREADY_PUSHED') {
                const issueKey = result.key || result.issue?.key;
                const url = result.url || (issueKey && credentials.domain ? `https://${credentials.domain.replace(/^https?:\/\//, '').replace(/\/$/, '')}/browse/${issueKey}` : null);
                setLocalPushed((p) => ({ ...p, [`${selectedMeeting.id}:${issueData.meetjotItemId}`]: { target: 'jira', key: issueKey, url, warnings: result.warnings } }));
                if (result.code === 'ALREADY_PUSHED') setItemErrors((p) => ({ ...p, [key]: `Already created as ${issueKey || 'an issue'}.` }));
                else if (Array.isArray(result.warnings) && result.warnings.length) {
                    setItemErrors((p) => ({ ...p, [key]: `Created, but: ${result.warnings.join('; ')}` }));
                }
                onReloadMeetings?.();
            } else if (result?.code === 'LICENSE_EXPIRED') {
                setLicenseBlocked(true);
                setItemErrors((p) => ({ ...p, [key]: 'Your license has expired. Renew it to push to Jira.' }));
            } else {
                setItemErrors((p) => ({ ...p, [key]: ERROR_HINTS[result?.code] || result?.error || 'Failed to create issue.' }));
            }
        } catch (err) {
            if (mountedRef.current) setItemErrors((p) => ({ ...p, [key]: err?.message || 'Failed to create issue.' }));
        } finally {
            if (mountedRef.current) setInFlight((p) => { const n = { ...p }; delete n[key]; return n; });
        }
    };

    // ------------------------------------------------------------ render
    const renderItem = (item, index) => {
        const key = itemKey(item, index);
        const edit = editingItems[key];
        if (!edit) return null;
        const original = item.original_item || {};
        const pushed = pushedMap[item.meetjot_item_id || original.id || key];
        const band = confidenceBand(item.confidence ? { confidence: item.confidence } : original);
        const busy = Boolean(inFlight[key]);
        const err = itemErrors[key];
        const inputCls = 'w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:bg-gray-100';

        return (
            <div key={key} className="border border-gray-200 rounded-xl p-5 mb-4 bg-white shadow-sm">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-blue-100 text-blue-700">{(original.type || 'task').toUpperCase()}</span>
                    <ConfidenceBadge band={band} />
                    {(item.assigneeName || original.owner) && <span className="text-xs text-gray-600">Owner: {item.assigneeName || original.owner}</span>}
                </div>
                <p className="text-sm text-gray-900 font-medium">{original.title || original.text || item.summary}</p>
                <EvidenceList evidence={original.evidence || (original.context ? [{ quote: original.context, speaker: original.speaker, start: original.timestamp }] : [])} />

                {pushed ? (
                    <div className="mt-4 p-3 rounded-lg bg-green-50 border border-green-200 flex items-center justify-between">
                        <span className="text-sm text-green-800 flex items-center gap-2">
                            <CheckCircle2 className="h-4 w-4" /> Created {pushed.key || 'issue'}
                        </span>
                        {pushed.url && (
                            <button onClick={() => openExternal(ipcRenderer, pushed.url)} className="text-sm text-green-800 underline flex items-center gap-1">
                                Open <ExternalLink className="h-3 w-3" />
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="mt-4 space-y-3 bg-gray-50 border border-gray-200 p-4 rounded-xl">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Project *</label>
                                <select value={edit.project} onChange={(e) => handleFieldChange(key, 'project', e.target.value)} className={inputCls} disabled={busy}>
                                    <option value="">Select project</option>
                                    {projects.map((p) => <option key={p.id || p.key} value={p.key}>{p.name} ({p.key})</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Assignee</label>
                                <select value={edit.assignee} onChange={(e) => handleFieldChange(key, 'assignee', e.target.value)} className={inputCls} disabled={busy || !edit.project}>
                                    <option value="">Unassigned</option>
                                    {users.map((u) => <option key={u.accountId} value={u.accountId}>{u.displayName}</option>)}
                                </select>
                                {edit.ownerName && !edit.assignee && users.length > 0 && !edit.assigneeTouched && (
                                    <p className="text-[11px] text-gray-500 mt-1">No unique Jira user matched "{edit.ownerName}".</p>
                                )}
                            </div>
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-gray-700 mb-1">Summary *</label>
                            <input type="text" value={edit.summary} onChange={(e) => handleFieldChange(key, 'summary', e.target.value)} className={inputCls} disabled={busy} />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-gray-700 mb-1">Description</label>
                            <textarea value={edit.description} onChange={(e) => handleFieldChange(key, 'description', e.target.value)} className={inputCls} rows={4} disabled={busy} />
                        </div>
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Priority</label>
                                <select value={edit.priority} onChange={(e) => handleFieldChange(key, 'priority', e.target.value)} className={inputCls} disabled={busy}>
                                    {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Due date</label>
                                <input type="date" value={edit.dueDate} onChange={(e) => handleFieldChange(key, 'dueDate', e.target.value)} className={inputCls} disabled={busy} />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Issue type</label>
                                <input type="text" value={edit.issueType} onChange={(e) => handleFieldChange(key, 'issueType', e.target.value)} className={inputCls} disabled={busy} placeholder="Task" />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Labels</label>
                                <input type="text" value={edit.labels} onChange={(e) => handleFieldChange(key, 'labels', e.target.value)} className={inputCls} disabled={busy} placeholder="comma separated" />
                            </div>
                        </div>
                        {err && <p className="text-sm text-red-600">{err}</p>}
                        <button
                            onClick={() => handleCreateIssue(item, index)}
                            disabled={busy || !pushAllowed || !edit.project || !edit.summary.trim()}
                            title={!pushAllowed ? 'License expired — renew to push to Jira' : undefined}
                            className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                            {busy ? 'Creating…' : 'Create Issue'}
                        </button>
                    </div>
                )}
                {pushed && err && <p className="text-xs text-gray-600 mt-2">{err}</p>}
            </div>
        );
    };

    return (
        <div className="p-6 bg-gray-50 min-h-screen text-gray-900">
            <div className="max-w-7xl mx-auto">
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8 mb-6">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <CheckSquare size={32} className="text-blue-600" />
                            <h1 className="text-4xl font-light text-gray-900">Jira Dashboard</h1>
                        </div>
                        <button
                            onClick={() => { onReloadMeetings?.(); loadProjects(); }}
                            disabled={projectsLoading}
                            className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition disabled:opacity-50 shadow-sm"
                        >
                            <RefreshCw size={16} className={projectsLoading || meetingsLoading ? 'animate-spin' : ''} /> Refresh
                        </button>
                    </div>
                </div>

                {!pushAllowed && (
                    <div className="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-sm flex items-center gap-2">
                        <AlertCircle size={18} /> Your license is not active. You can review items, but creating Jira issues is disabled until you renew.
                    </div>
                )}

                {projectsError && (
                    <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-700">
                        <AlertCircle size={20} />
                        <span>{projectsError.error}</span>
                    </div>
                )}

                {!projectsError && !projectsLoading && projects.length === 0 && credentials.apiToken && (
                    <div className="mb-4 p-4 bg-yellow-50 border border-yellow-200 rounded-xl text-sm text-yellow-800">
                        Connected to Jira, but this account cannot see any projects. Check that it has "Browse Projects" permission.
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-1 bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                        <h2 className="text-2xl font-light text-gray-900 mb-4">Meetings</h2>
                        {meetingsLoading && meetings.length === 0 ? (
                            <p className="text-gray-600 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading meetings…</p>
                        ) : completedMeetings.length === 0 ? (
                            <p className="text-gray-600">No processed meetings yet. Record a meeting to get started.</p>
                        ) : (
                            <div className="space-y-2">
                                {completedMeetings.map((meeting) => {
                                    const counts = meetingItemCounts(meeting);
                                    const active = String(selectedMeetingId) === String(meeting.id);
                                    return (
                                        <div
                                            key={meeting.id}
                                            onClick={() => setSelectedMeetingId(meeting.id)}
                                            className={`p-4 rounded-xl cursor-pointer transition border ${active ? 'bg-blue-600 text-white border-blue-600 shadow-md' : 'bg-gray-50 border-gray-200 hover:border-blue-300 text-gray-900'}`}
                                        >
                                            <p className="font-medium text-sm">{meeting.session_name || 'Untitled meeting'}</p>
                                            <p className={`text-xs mt-1 ${active ? 'text-blue-100' : 'text-gray-600'}`}>{formatDateTime(meeting.created_at, userTz)}</p>
                                            <span className={`inline-block mt-2 px-2 py-0.5 text-xs rounded font-medium ${active ? 'bg-blue-500 text-white' : 'bg-blue-100 text-blue-700'}`}>
                                                {counts.jira} task{counts.jira === 1 ? '' : 's'}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div className="lg:col-span-2 bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                        <h2 className="text-2xl font-light text-gray-900 mb-4">Tasks → Jira Issues</h2>
                        {!selectedMeeting ? (
                            <p className="text-gray-600">Select a meeting to review its tasks and create Jira issues.</p>
                        ) : (
                            <div>
                                <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-xl">
                                    <p className="font-medium text-gray-900">{selectedMeeting.session_name}</p>
                                    <p className="text-sm text-gray-600 mt-1">{formatDateTime(selectedMeeting.created_at, userTz)}</p>
                                    {!payloadsLoading && <p className="text-xs text-blue-600 mt-2 font-medium">{jiraItems.length} task(s) found</p>}
                                </div>
                                {payloadError && <p className="text-sm text-red-600 mb-3">{payloadError}</p>}
                                {payloadsLoading ? (
                                    <p className="text-gray-600 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Preparing items…</p>
                                ) : jiraItems.length === 0 ? (
                                    <p className="text-gray-600">No Jira tasks were extracted from this meeting.</p>
                                ) : (
                                    jiraItems.map(renderItem)
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default JiraDashboard;
