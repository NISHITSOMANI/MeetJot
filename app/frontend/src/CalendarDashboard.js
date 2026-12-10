import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Calendar as CalendarIcon, AlertCircle, RefreshCw, Plus, Clock, MapPin, Users as UsersIcon, ExternalLink, Loader2, CheckCircle2 } from 'lucide-react';
import { ConfidenceBadge, EvidenceList } from './MeetingAnalysis';
import {
    parseJSON,
    parsePushed,
    formatDateTime,
    getUserTimeZone,
    isValidTimeZone,
    isoToLocalInput,
    localInputToISO,
    addMinutesToLocalInput,
    meetingItemCounts,
    confidenceBand,
    openExternal,
} from './meetingUtils';

const AUTH_CODES = new Set(['NOT_AUTHENTICATED', 'REAUTH_REQUIRED']);
const itemKey = (item, index) => item.meetjot_item_id || item.original_item?.id || `idx-${index}`;

function durationMinutes(item) {
    const s = Date.parse(item.start_time || '');
    const e = Date.parse(item.end_time || '');
    if (!Number.isNaN(s) && !Number.isNaN(e) && e > s) return Math.round((e - s) / 60000);
    return item.original_item?.event?.duration_min || 30;
}

/**
 * CalendarDashboard: review AI-extracted events and add them to Google Calendar (human in the loop).
 * Form values are wall-clock "YYYY-MM-DDTHH:mm" in the item's timezone; converted to ISO-with-offset on submit.
 */
const CalendarDashboard = ({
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

    const [upcomingEvents, setUpcomingEvents] = useState([]);
    const [eventsLoading, setEventsLoading] = useState(false);
    const [eventsError, setEventsError] = useState('');
    const [authState, setAuthState] = useState('unknown'); // unknown | connected | not_connected | reauth
    const [connecting, setConnecting] = useState(false);
    const [eventFilter, setEventFilter] = useState('all');

    const [editingItems, setEditingItems] = useState({});
    const [inFlight, setInFlight] = useState({});
    const [itemErrors, setItemErrors] = useState({});
    const [localPushed, setLocalPushed] = useState({});
    const [licenseBlocked, setLicenseBlocked] = useState(false);

    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    const userTz = getUserTimeZone(userConfig);
    const pushAllowed = canPush && !licenseBlocked;

    const selectedMeeting = useMemo(
        () => meetings.find((m) => String(m.id) === String(selectedMeetingId)) || null,
        [meetings, selectedMeetingId],
    );
    const completedMeetings = useMemo(() => meetings.filter((m) => m.status === 'completed' || (!m.status && m.decision_output_json)), [meetings]);

    const handleAuthError = useCallback((result) => {
        if (result?.code === 'REAUTH_REQUIRED') setAuthState('reauth');
        else if (result?.code === 'NOT_AUTHENTICATED') setAuthState('not_connected');
    }, []);

    // ----------------------------------------------------- upcoming events
    const loadUpcomingEvents = useCallback(async () => {
        if (!ipcRenderer) return;
        setEventsLoading(true);
        setEventsError('');
        try {
            const result = await ipcRenderer.invoke('calendar-list-events', {}, 25);
            if (!mountedRef.current) return;
            if (result?.success) {
                setUpcomingEvents(Array.isArray(result.events) ? result.events : []);
                setAuthState('connected');
            } else if (AUTH_CODES.has(result?.code)) {
                setUpcomingEvents([]);
                handleAuthError(result);
            } else {
                setEventsError(result?.error || 'Failed to load upcoming events');
            }
        } catch (err) {
            if (mountedRef.current) setEventsError(err?.message || 'Failed to load upcoming events');
        } finally {
            if (mountedRef.current) setEventsLoading(false);
        }
    }, [ipcRenderer, handleAuthError]);

    useEffect(() => {
        loadUpcomingEvents();
    }, [loadUpcomingEvents]);

    const handleConnect = async () => {
        if (!ipcRenderer || connecting) return;
        setConnecting(true);
        setEventsError('');
        try {
            const result = await ipcRenderer.invoke('calendar-authenticate');
            if (!mountedRef.current) return;
            if (result?.success) {
                ipcRenderer.send('onboarding-complete', { googleCalendarApiKey: 'CONNECTED_VIA_OAUTH' });
                setAuthState('connected');
                loadUpcomingEvents();
            } else {
                setEventsError(result?.error || 'Google sign-in failed');
            }
        } catch (err) {
            if (mountedRef.current) setEventsError(err?.message || 'Google sign-in failed');
        } finally {
            if (mountedRef.current) setConnecting(false);
        }
    };

    // ---------------------------------------------------- preselect meeting
    useEffect(() => {
        if (initialMeetingId != null) setSelectedMeetingId(initialMeetingId);
    }, [initialMeetingId, navNonce]);

    // ------------------------------------------------------------ payloads
    const selectedPayloadSource = selectedMeeting
        ? `${selectedMeeting.id}|${selectedMeeting.payloads_json ? 'p' : ''}|${selectedMeeting.decision_output_json ? selectedMeeting.decision_output_json.length : 0}`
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
        if (stored && Array.isArray(stored.calendar_items)) {
            setPayloads(stored);
            return undefined;
        }
        const decision = parseJSON(selectedMeeting.decision_output_json);
        if (!decision || !ipcRenderer) {
            setPayloads({ calendar_items: [] });
            return undefined;
        }
        setPayloadsLoading(true);
        ipcRenderer.invoke('convert-decision-output', decision, null)
            .then((converted) => {
                if (cancelled) return;
                const data = converted?.calendar_items ? converted : (converted?.payloads || converted?.data || null);
                if (data && Array.isArray(data.calendar_items)) setPayloads(data);
                else {
                    setPayloads({ calendar_items: [] });
                    if (converted?.success === false) setPayloadError(converted.error || 'Failed to prepare calendar payloads');
                }
            })
            .catch((err) => { if (!cancelled) setPayloadError(err?.message || 'Failed to prepare calendar payloads'); })
            .finally(() => { if (!cancelled) setPayloadsLoading(false); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedPayloadSource, ipcRenderer]);

    const calendarItems = useMemo(() => (Array.isArray(payloads?.calendar_items) ? payloads.calendar_items : []), [payloads]);
    const meetingTz = payloads?.meeting?.timezone;

    useEffect(() => {
        const next = {};
        calendarItems.forEach((item, index) => {
            const tz = [item.timezone, meetingTz, userTz].find(isValidTimeZone) || userTz;
            const allDay = Boolean(item.all_day);
            const startLocal = item.start_time ? isoToLocalInput(item.start_time, tz) : '';
            const endLocal = item.end_time ? isoToLocalInput(item.end_time, tz) : '';
            next[itemKey(item, index)] = {
                summary: item.summary || '',
                description: item.description || '',
                allDay,
                tz,
                startLocal,
                endLocal: endLocal || (startLocal ? addMinutesToLocalInput(startLocal, durationMinutes(item)) : ''),
                startDate: item.start_time ? (allDay ? String(item.start_time).slice(0, 10) : startLocal.slice(0, 10)) : '',
                location: item.location || '',
                attendees: Array.isArray(item.attendees) ? item.attendees.join(', ') : '',
                needsTime: !item.start_time,
            };
        });
        setEditingItems(next);
    }, [calendarItems, meetingTz, userTz]);

    const handleFieldChange = (key, field, value) => {
        setEditingItems((prev) => {
            const cur = prev[key] || {};
            const upd = { ...cur, [field]: value };
            // keep the duration when the start moves
            if (field === 'startLocal' && value) {
                const oldDur = cur.startLocal && cur.endLocal ? (Date.parse(`${cur.endLocal}:00Z`) - Date.parse(`${cur.startLocal}:00Z`)) / 60000 : 30;
                upd.endLocal = addMinutesToLocalInput(value, oldDur > 0 ? oldDur : 30);
                upd.startDate = value.slice(0, 10);
            }
            return { ...prev, [key]: upd };
        });
    };

    const pushedMap = useMemo(() => {
        const fromRow = parsePushed(selectedMeeting);
        const out = {};
        Object.entries(fromRow).forEach(([k, v]) => { if (!v?.target || v.target === 'calendar') out[k] = v; });
        Object.entries(localPushed).forEach(([k, v]) => {
            const idx = k.indexOf(':');
            if (selectedMeeting && String(selectedMeeting.id) === k.slice(0, idx)) out[k.slice(idx + 1)] = v;
        });
        return out;
    }, [selectedMeeting, localPushed]);

    const isReady = (edit) => edit && edit.summary.trim() && (edit.allDay ? Boolean(edit.startDate) : Boolean(edit.startLocal));

    const handleCreateEvent = async (item, index) => {
        const key = itemKey(item, index);
        const edit = editingItems[key];
        if (!edit || !selectedMeeting || inFlight[key]) return;
        if (!isReady(edit)) {
            setItemErrors((p) => ({ ...p, [key]: edit.allDay ? 'Pick a date.' : 'Pick a start time.' }));
            return;
        }
        let startTime;
        let endTime;
        if (edit.allDay) {
            startTime = edit.startDate;
            endTime = '';
        } else {
            startTime = localInputToISO(edit.startLocal, edit.tz);
            endTime = edit.endLocal ? localInputToISO(edit.endLocal, edit.tz) : '';
            if (endTime && Date.parse(endTime) <= Date.parse(startTime)) {
                setItemErrors((p) => ({ ...p, [key]: 'End time must be after the start time.' }));
                return;
            }
        }
        const eventData = {
            summary: edit.summary.trim(),
            description: edit.description || '',
            start_time: startTime,
            end_time: endTime,
            all_day: edit.allDay,
            timezone: edit.tz,
            location: edit.location || '',
            attendees: edit.attendees.split(',').map((a) => a.trim()).filter((a) => a.includes('@')),
            meetingId: selectedMeeting.id,
            meetjotItemId: item.meetjot_item_id || item.original_item?.id || key,
        };
        setInFlight((p) => ({ ...p, [key]: true }));
        setItemErrors((p) => ({ ...p, [key]: '' }));
        try {
            const result = await ipcRenderer.invoke('calendar-create-event', {}, eventData);
            if (!mountedRef.current) return;
            if (result?.success || result?.code === 'ALREADY_PUSHED') {
                const link = result.htmlLink || result.html_link || result.url || null;
                setLocalPushed((p) => ({ ...p, [`${selectedMeeting.id}:${eventData.meetjotItemId}`]: { target: 'calendar', eventId: result.eventId || result.event_id || result.key, url: link } }));
                if (result.code === 'ALREADY_PUSHED') setItemErrors((p) => ({ ...p, [key]: 'This item was already added to your calendar.' }));
                onReloadMeetings?.();
                loadUpcomingEvents();
            } else if (result?.code === 'LICENSE_EXPIRED') {
                setLicenseBlocked(true);
                setItemErrors((p) => ({ ...p, [key]: 'Your license has expired. Renew it to add calendar events.' }));
            } else if (AUTH_CODES.has(result?.code)) {
                handleAuthError(result);
                setItemErrors((p) => ({ ...p, [key]: result.code === 'REAUTH_REQUIRED' ? 'Google access expired — reconnect Google Calendar.' : 'Connect Google Calendar first.' }));
            } else {
                setItemErrors((p) => ({ ...p, [key]: result?.error || 'Failed to create event.' }));
            }
        } catch (err) {
            if (mountedRef.current) setItemErrors((p) => ({ ...p, [key]: err?.message || 'Failed to create event.' }));
        } finally {
            if (mountedRef.current) setInFlight((p) => { const n = { ...p }; delete n[key]; return n; });
        }
    };

    // ------------------------------------------------------ event filters
    const filteredEvents = useMemo(() => {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        let start = null;
        let end = null;
        if (eventFilter === 'today') { start = today; end = new Date(today.getTime() + 86400000); }
        if (eventFilter === 'week') { start = new Date(today); start.setDate(today.getDate() - today.getDay()); end = new Date(start); end.setDate(end.getDate() + 7); }
        if (eventFilter === 'month') { start = new Date(now.getFullYear(), now.getMonth(), 1); end = new Date(now.getFullYear(), now.getMonth() + 1, 1); }
        if (eventFilter === 'year') { start = new Date(now.getFullYear(), 0, 1); end = new Date(now.getFullYear() + 1, 0, 1); }
        const list = upcomingEvents.filter((e) => {
            if (!start) return true;
            const d = new Date(e.start);
            return d >= start && d < end;
        });
        return [...list].sort((a, b) => new Date(a.start) - new Date(b.start));
    }, [upcomingEvents, eventFilter]);

    const formatEventStart = (ev) => (ev.all_day || /^\d{4}-\d{2}-\d{2}$/.test(ev.start || '')
        ? `${ev.start} (all day)`
        : formatDateTime(ev.start, userTz, { weekday: 'short' }));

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
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-purple-100 text-purple-700">{(original.type || 'event').toUpperCase()}</span>
                    <ConfidenceBadge band={band} />
                </div>
                <p className="text-sm text-gray-900 font-medium">{original.title || original.text || item.summary}</p>
                <EvidenceList evidence={original.evidence || (original.context ? [{ quote: original.context, speaker: original.speaker, start: original.timestamp }] : [])} />

                {pushed ? (
                    <div className="mt-4 p-3 rounded-lg bg-green-50 border border-green-200 flex items-center justify-between">
                        <span className="text-sm text-green-800 flex items-center gap-2"><CheckCircle2 className="h-4 w-4" /> Added to Google Calendar</span>
                        {pushed.url && (
                            <button onClick={() => openExternal(ipcRenderer, pushed.url)} className="text-sm text-green-800 underline flex items-center gap-1">
                                Open <ExternalLink className="h-3 w-3" />
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="mt-4 space-y-3 bg-gray-50 border border-gray-200 p-4 rounded-xl">
                        <div>
                            <label className="block text-xs font-medium text-gray-700 mb-1">Event title *</label>
                            <input type="text" value={edit.summary} onChange={(e) => handleFieldChange(key, 'summary', e.target.value)} className={inputCls} disabled={busy} />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-gray-700 mb-1">Description</label>
                            <textarea value={edit.description} onChange={(e) => handleFieldChange(key, 'description', e.target.value)} className={inputCls} rows={3} disabled={busy} />
                        </div>
                        <label className="flex items-center gap-2 text-sm text-gray-700">
                            <input type="checkbox" checked={edit.allDay} onChange={(e) => handleFieldChange(key, 'allDay', e.target.checked)} disabled={busy} />
                            All-day event
                        </label>
                        {edit.needsTime && !(edit.allDay ? edit.startDate : edit.startLocal) && (
                            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                                No time was mentioned for this event — please pick one before adding it.
                            </p>
                        )}
                        {edit.allDay ? (
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Date *</label>
                                <input type="date" value={edit.startDate} onChange={(e) => handleFieldChange(key, 'startDate', e.target.value)} className={inputCls} disabled={busy} />
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-medium text-gray-700 mb-1">Start *</label>
                                    <input type="datetime-local" value={edit.startLocal} onChange={(e) => handleFieldChange(key, 'startLocal', e.target.value)} className={inputCls} disabled={busy} />
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-gray-700 mb-1">End</label>
                                    <input type="datetime-local" value={edit.endLocal} onChange={(e) => handleFieldChange(key, 'endLocal', e.target.value)} className={inputCls} disabled={busy} />
                                </div>
                            </div>
                        )}
                        <p className="text-[11px] text-gray-500">Times are in {edit.tz.replace(/_/g, ' ')}.</p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Location</label>
                                <input type="text" value={edit.location} onChange={(e) => handleFieldChange(key, 'location', e.target.value)} className={inputCls} disabled={busy} placeholder="Room or meeting link" />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Attendees</label>
                                <input type="text" value={edit.attendees} onChange={(e) => handleFieldChange(key, 'attendees', e.target.value)} className={inputCls} disabled={busy} placeholder="email1@example.com, email2@example.com" />
                            </div>
                        </div>
                        {err && <p className="text-sm text-red-600">{err}</p>}
                        <button
                            onClick={() => handleCreateEvent(item, index)}
                            disabled={busy || !pushAllowed || !isReady(edit) || authState === 'not_connected' || authState === 'reauth'}
                            title={!pushAllowed ? 'License expired — renew to add calendar events' : undefined}
                            className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium transition shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            {busy ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                            {busy ? 'Adding…' : 'Add to Calendar'}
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
                            <CalendarIcon size={32} className="text-blue-600" />
                            <h1 className="text-4xl font-light text-gray-900">Calendar Dashboard</h1>
                        </div>
                        <button
                            onClick={() => { onReloadMeetings?.(); loadUpcomingEvents(); }}
                            disabled={eventsLoading}
                            className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition disabled:opacity-50 shadow-sm"
                        >
                            <RefreshCw size={16} className={eventsLoading || meetingsLoading ? 'animate-spin' : ''} /> Refresh
                        </button>
                    </div>
                </div>

                {!pushAllowed && (
                    <div className="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 text-sm flex items-center gap-2">
                        <AlertCircle size={18} /> Your license is not active. You can review items, but adding calendar events is disabled until you renew.
                    </div>
                )}

                {(authState === 'not_connected' || authState === 'reauth') && (
                    <div className="mb-4 p-4 bg-yellow-50 border border-yellow-200 rounded-xl flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2 text-yellow-800 text-sm">
                            <AlertCircle size={18} />
                            {authState === 'reauth'
                                ? 'Google Calendar access expired or was revoked.'
                                : 'Google Calendar is not connected.'}
                        </div>
                        <button onClick={handleConnect} disabled={connecting}
                            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium flex items-center gap-2 disabled:opacity-50">
                            {connecting && <Loader2 size={14} className="animate-spin" />}
                            {authState === 'reauth' ? 'Reconnect Google Calendar' : 'Connect Google Calendar'}
                        </button>
                    </div>
                )}

                {eventsError && (
                    <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-700">
                        <AlertCircle size={20} /> <span>{eventsError}</span>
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
                                            <span className={`inline-block mt-2 px-2 py-0.5 text-xs rounded font-medium ${active ? 'bg-blue-500 text-white' : 'bg-purple-100 text-purple-700'}`}>
                                                {counts.calendar} event{counts.calendar === 1 ? '' : 's'}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>

                    <div className="lg:col-span-2 bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                        <h2 className="text-2xl font-light text-gray-900 mb-4">Events → Google Calendar</h2>
                        {!selectedMeeting ? (
                            <p className="text-gray-600">Select a meeting to review its events.</p>
                        ) : (
                            <div>
                                <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-xl">
                                    <p className="font-medium text-gray-900">{selectedMeeting.session_name}</p>
                                    <p className="text-sm text-gray-600 mt-1">{formatDateTime(selectedMeeting.created_at, userTz)}</p>
                                    {!payloadsLoading && <p className="text-xs text-blue-600 mt-2 font-medium">{calendarItems.length} event(s) found</p>}
                                </div>
                                {payloadError && <p className="text-sm text-red-600 mb-3">{payloadError}</p>}
                                {payloadsLoading ? (
                                    <p className="text-gray-600 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Preparing items…</p>
                                ) : calendarItems.length === 0 ? (
                                    <p className="text-gray-600">No events to schedule were found in this meeting. (Task deadlines go to Jira, not the calendar.)</p>
                                ) : (
                                    calendarItems.map(renderItem)
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {authState === 'connected' && (
                    <div className="mt-6 bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                        <div className="flex items-center justify-between mb-4">
                            <h2 className="text-2xl font-light text-gray-900">Upcoming Events</h2>
                            <div className="flex bg-gray-100 p-1 rounded-lg">
                                {['all', 'today', 'week', 'month', 'year'].map((filter) => (
                                    <button
                                        key={filter}
                                        onClick={() => setEventFilter(filter)}
                                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${eventFilter === filter ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                                    >
                                        {filter.charAt(0).toUpperCase() + filter.slice(1)}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {filteredEvents.length > 0 ? filteredEvents.map((event) => (
                                <div key={event.id} className="bg-gray-50 border border-gray-200 rounded-xl p-4 hover:border-blue-300 transition">
                                    <h3 className="font-medium text-gray-900 mb-2 truncate" title={event.summary}>{event.summary}</h3>
                                    <div className="space-y-1 text-sm text-gray-600">
                                        <div className="flex items-center gap-2"><Clock size={14} className="text-blue-600 flex-shrink-0" /><span>{formatEventStart(event)}</span></div>
                                        {event.location && <div className="flex items-center gap-2"><MapPin size={14} className="text-blue-600 flex-shrink-0" /><span className="truncate">{event.location}</span></div>}
                                        {event.attendees?.length > 0 && <div className="flex items-center gap-2"><UsersIcon size={14} className="text-blue-600 flex-shrink-0" /><span>{event.attendees.length} attendees</span></div>}
                                    </div>
                                </div>
                            )) : (
                                <div className="col-span-full text-center py-8 text-gray-500">
                                    {eventsLoading ? 'Loading…' : `No events found for ${eventFilter === 'all' ? 'the upcoming period' : `this ${eventFilter}`}.`}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default CalendarDashboard;
