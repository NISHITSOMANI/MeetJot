// Shared helpers for meeting rows, transcripts and decision output (v2 + legacy).

export function parseJSON(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'object') return value;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

export function isValidTimeZone(tz) {
    if (!tz || typeof tz !== 'string') return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

export function getUserTimeZone(userConfig) {
    const tz = userConfig?.timezone;
    if (isValidTimeZone(tz)) return tz;
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
}

/** Parse an ISO string; strings without zone designator are treated as UTC (SQLite style). */
export function parseDate(value) {
    if (!value) return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    let s = String(value).trim();
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) {
        s = s.replace(' ', 'T') + 'Z';
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateTime(value, tz, opts = {}) {
    const d = parseDate(value);
    if (!d) return '';
    const options = {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: 'numeric', minute: '2-digit',
        ...opts,
    };
    if (isValidTimeZone(tz)) options.timeZone = tz;
    try {
        return d.toLocaleString(undefined, options);
    } catch {
        return d.toLocaleString();
    }
}

export function formatDateOnly(value, tz) {
    const d = parseDate(value);
    if (!d) return '';
    const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' };
    if (isValidTimeZone(tz)) options.timeZone = tz;
    return d.toLocaleDateString(undefined, options);
}

/** mm:ss for < 1h, h:mm:ss otherwise. */
export function formatDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Transcript offset (seconds) to [mm:ss]. */
export function formatOffset(seconds) {
    if (seconds == null || Number.isNaN(Number(seconds))) return '';
    return formatDuration(Number(seconds));
}

export function formatTotalTime(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    if (total < 60) return `${total}s`;
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function jobIdFromMeeting(meeting) {
    const dir = meeting?.job_dir;
    if (!dir || typeof dir !== 'string') return null;
    const parts = dir.split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : null;
}

// ---------------------------------------------------------------------------
// Transcript
// ---------------------------------------------------------------------------

/** Returns [{id, speaker, start, text}] tolerating old schemas. */
export function normalizeTranscript(transcriptJson) {
    const t = parseJSON(transcriptJson);
    if (!t) return { segments: [], warnings: [], fallbackText: '' };
    const raw = Array.isArray(t) ? t : (Array.isArray(t.segments) ? t.segments : []);
    const segments = raw
        .filter((seg) => seg && (seg.text || typeof seg === 'string'))
        .map((seg, i) => (typeof seg === 'string'
            ? { id: `s${i}`, speaker: null, start: null, text: seg }
            : {
                id: seg.id || `s${i}`,
                speaker: seg.speaker || null,
                start: typeof seg.start === 'number' ? seg.start : (seg.start != null ? Number(seg.start) : null),
                text: String(seg.text || '').trim(),
            }));
    const fallbackText = segments.length ? '' : String(t.full_transcript || t.text || t.transcript || '').trim();
    return { segments, warnings: Array.isArray(t.warnings) ? t.warnings : [], fallbackText };
}

// ---------------------------------------------------------------------------
// Decision output
// ---------------------------------------------------------------------------

const TYPE_ALIASES = {
    task: 'task', action: 'task', action_item: 'task', actionitem: 'task', todo: 'task', deadline: 'task',
    event: 'event', meeting: 'event', schedule: 'event', calendar: 'event',
    decision: 'decision', key_decision: 'decision',
    open_question: 'open_question', question: 'open_question',
};

export const TYPE_LABELS = {
    task: 'Tasks',
    event: 'Events',
    decision: 'Decisions',
    open_question: 'Open questions',
};

export function confidenceBand(item) {
    const c = item?.confidence;
    if (typeof c === 'string') {
        const l = c.toLowerCase();
        if (l === 'high') return 'High';
        if (l === 'review' || l === 'medium') return 'Review';
        if (l === 'low') return 'Low';
    }
    const score = typeof c === 'number' ? c : item?.confidence_score;
    if (typeof score === 'number') {
        if (score >= 0.75) return 'High';
        if (score >= 0.5) return 'Review';
        return 'Low';
    }
    return null;
}

function normalizeItem(raw, i) {
    if (typeof raw === 'string') {
        return { id: `legacy-${i}`, type: 'task', title: raw, evidence: [] };
    }
    if (!raw || typeof raw !== 'object') return null;
    const type = TYPE_ALIASES[String(raw.type || '').toLowerCase()] || 'task';
    const title = raw.title || raw.text || raw.description || raw.summary || '';
    let evidence = Array.isArray(raw.evidence) ? raw.evidence.filter(Boolean) : [];
    if (!evidence.length && (raw.context || raw.quote)) {
        evidence = [{ quote: raw.quote || raw.context, speaker: raw.speaker, start: raw.timestamp }];
    }
    return {
        id: raw.id || `legacy-${i}`,
        type,
        title: String(title),
        description: raw.description && raw.description !== title ? raw.description : '',
        owner: raw.owner || raw.assignee || null,
        due: raw.due && typeof raw.due === 'object' ? raw.due : null,
        dueText: typeof raw.due === 'string' ? raw.due : (raw.deadline || null),
        event: raw.event || null,
        priority: raw.priority || null,
        route: raw.route || null,
        commitment: raw.commitment || null,
        confidence: confidenceBand(raw),
        evidence,
        speaker: raw.speaker || null,
        timestamp: raw.timestamp,
    };
}

export function normalizeDecision(decisionJson) {
    const d = parseJSON(decisionJson);
    if (!d || typeof d !== 'object') return null;

    const ms = d.meeting_summary && typeof d.meeting_summary === 'object' ? d.meeting_summary : null;
    const legacySummary = typeof d.summary === 'string' ? d.summary
        : (d.summary && typeof d.summary === 'object' ? d.summary.overview : '');
    const summary = {
        overview: ms?.overview || legacySummary || '',
        key_points: Array.isArray(ms?.key_points) ? ms.key_points : [],
        decisions: Array.isArray(ms?.decisions) ? ms.decisions
            : (Array.isArray(d.key_decisions) ? d.key_decisions.map((k) => (typeof k === 'string' ? k : k?.text || k?.description || '')) : []),
        open_questions: Array.isArray(ms?.open_questions) ? ms.open_questions : [],
    };

    let rawItems = [];
    if (Array.isArray(d.extracted_items)) rawItems = d.extracted_items;
    else if (Array.isArray(d.action_items)) rawItems = d.action_items.map((a) => (typeof a === 'string' ? a : { type: 'task', ...a }));
    const items = rawItems.map(normalizeItem).filter(Boolean);

    return {
        schemaVersion: d.schema_version || 1,
        meeting: d.meeting || {},
        timezone: d.meeting?.timezone || null,
        extractionMethod: d.extraction_method || null,
        model: d.model || null,
        summary,
        items,
        warnings: Array.isArray(d.warnings) ? d.warnings : [],
    };
}

export function groupItems(items) {
    const groups = { task: [], event: [], decision: [], open_question: [] };
    (items || []).forEach((it) => {
        (groups[it.type] || groups.task).push(it);
    });
    return groups;
}

export function meetingItemCounts(meeting) {
    const d = normalizeDecision(meeting?.decision_output_json);
    if (!d) return { total: 0, tasks: 0, events: 0, jira: 0, calendar: 0 };
    const items = d.items;
    return {
        total: items.length,
        tasks: items.filter((i) => i.type === 'task').length,
        events: items.filter((i) => i.type === 'event').length,
        jira: items.filter((i) => i.route === 'jira' || (!i.route && i.type === 'task')).length,
        calendar: items.filter((i) => i.route === 'calendar' || (!i.route && i.type === 'event')).length,
    };
}

export function parsePushed(meeting) {
    const p = parseJSON(meeting?.pushed_items_json);
    return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
}

export function sortMeetings(meetings) {
    return [...(meetings || [])].sort((a, b) => {
        const da = parseDate(a.created_at)?.getTime() || 0;
        const db = parseDate(b.created_at)?.getTime() || 0;
        return db - da;
    });
}

// ---------------------------------------------------------------------------
// Timezone wall-clock conversion (for datetime-local inputs)
// ---------------------------------------------------------------------------

function tzOffsetMinutes(utcMs, tz) {
    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = {};
    fmt.formatToParts(new Date(utcMs)).forEach((p) => { parts[p.type] = p.value; });
    const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
    return Math.round((asUTC - Math.floor(utcMs / 1000) * 1000) / 60000);
}

/** ISO instant -> "YYYY-MM-DDTHH:mm" wall clock in tz. */
export function isoToLocalInput(iso, tz) {
    const d = parseDate(iso);
    if (!d) return '';
    const zone = isValidTimeZone(tz) ? tz : getUserTimeZone(null);
    const off = tzOffsetMinutes(d.getTime(), zone);
    const wall = new Date(d.getTime() + off * 60000);
    return wall.toISOString().slice(0, 16);
}

/** "YYYY-MM-DDTHH:mm" wall clock in tz -> ISO with offset, e.g. 2026-12-08T15:00:00+05:30 */
export function localInputToISO(value, tz) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || '');
    if (!m) return '';
    const zone = isValidTimeZone(tz) ? tz : getUserTimeZone(null);
    const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    let off = tzOffsetMinutes(guess, zone);
    const off2 = tzOffsetMinutes(guess - off * 60000, zone);
    if (off2 !== off) off = off2;
    const sign = off >= 0 ? '+' : '-';
    const abs = Math.abs(off);
    const hh = String(Math.floor(abs / 60)).padStart(2, '0');
    const mm = String(abs % 60).padStart(2, '0');
    return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00${sign}${hh}:${mm}`;
}

export function addMinutesToLocalInput(value, minutes) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || '');
    if (!m) return '';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + minutes * 60000);
    return d.toISOString().slice(0, 16);
}

// ---------------------------------------------------------------------------
// Fuzzy owner -> Jira user matching
// ---------------------------------------------------------------------------

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function matchUserByName(name, users) {
    const n = norm(name);
    if (!n || !Array.isArray(users) || !users.length) return null;
    if (['me', 'i', 'we', 'us', 'someone', 'everyone', 'team', 'remote'].includes(n)) return null;
    const scored = users.map((u) => {
        const dn = norm(u.displayName);
        const tokens = dn.split(' ');
        const emailLocal = norm(String(u.emailAddress || '').split('@')[0]);
        let score = 0;
        if (dn === n) score = 1;
        else if (tokens[0] === n || tokens.includes(n)) score = 0.9;
        else if (n.includes(' ') && dn.startsWith(n)) score = 0.85;
        else if (emailLocal && (emailLocal === n || emailLocal.startsWith(n.replace(/ /g, '')))) score = 0.75;
        else if (n.length >= 4 && dn.includes(n)) score = 0.7;
        return { u, score };
    }).filter((x) => x.score >= 0.7).sort((a, b) => b.score - a.score);
    if (!scored.length) return null;
    if (scored.length > 1 && scored[1].score === scored[0].score) return null; // ambiguous
    return scored[0].u;
}

export function openExternal(ipcRenderer, url) {
    if (!url) return;
    if (ipcRenderer) ipcRenderer.send('open-external-url', url);
    else window.open(url, '_blank', 'noopener');
}
