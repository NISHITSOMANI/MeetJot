import { FileText, Zap, User, Clock, X, Quote, CheckSquare, Calendar, Lightbulb, HelpCircle } from 'lucide-react';
import {
    normalizeDecision,
    normalizeTranscript,
    groupItems,
    TYPE_LABELS,
    formatDateTime,
    formatDuration,
    formatOffset,
    parsePushed,
} from './meetingUtils';

const ROUTE_STYLES = {
    jira: 'bg-blue-100 text-blue-700',
    calendar: 'bg-purple-100 text-purple-700',
    summary_only: 'bg-gray-100 text-gray-600',
};
const ROUTE_LABELS = { jira: 'Jira', calendar: 'Calendar', summary_only: 'Summary only' };

const BAND_STYLES = {
    High: 'bg-green-100 text-green-700',
    Review: 'bg-yellow-100 text-yellow-800',
    Low: 'bg-red-100 text-red-700',
};

const TYPE_ICONS = { task: CheckSquare, event: Calendar, decision: Lightbulb, open_question: HelpCircle };

export function ConfidenceBadge({ band }) {
    if (!band) return null;
    return (
        <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${BAND_STYLES[band] || 'bg-gray-100 text-gray-600'}`}
            title={band === 'Review' ? 'Please review before pushing' : `${band} confidence`}>
            {band === 'Review' ? 'Review' : `${band} confidence`}
        </span>
    );
}

export function RouteBadge({ route }) {
    if (!route) return null;
    return (
        <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${ROUTE_STYLES[route] || 'bg-gray-100 text-gray-600'}`}>
            {ROUTE_LABELS[route] || route}
        </span>
    );
}

export function EvidenceList({ evidence }) {
    if (!evidence || !evidence.length) return null;
    return (
        <div className="mt-2 space-y-1">
            {evidence.slice(0, 3).map((ev, i) => (
                <div key={i} className="text-xs text-gray-600 bg-gray-50 border-l-2 border-gray-300 pl-2 py-1">
                    <Quote className="inline h-3 w-3 mr-1 text-gray-400" />
                    <span className="italic">"{ev.quote}"</span>
                    {(ev.speaker || ev.start != null) && (
                        <span className="text-gray-400 ml-1">
                            — {ev.speaker || 'Speaker'}{ev.start != null && !Number.isNaN(Number(ev.start)) ? ` [${formatOffset(ev.start)}]` : ''}
                        </span>
                    )}
                </div>
            ))}
        </div>
    );
}

function formatDue(item, tz) {
    if (item.due?.iso) {
        return item.due.all_day
            ? formatDateTime(item.due.iso, tz, { hour: undefined, minute: undefined, weekday: 'short' })
            : formatDateTime(item.due.iso, tz, { weekday: 'short' });
    }
    if (item.due?.text) return item.due.text;
    return item.dueText || null;
}

function formatEventTime(item, tz) {
    if (!item.event?.start_iso) return null;
    return formatDateTime(item.event.start_iso, tz, { weekday: 'short' });
}

function ItemCard({ item, tz, pushed }) {
    const due = formatDue(item, tz);
    const when = formatEventTime(item, tz);
    return (
        <li className="bg-white p-3 rounded-lg shadow-sm border border-gray-200">
            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <RouteBadge route={item.route} />
                <ConfidenceBadge band={item.confidence} />
                {item.priority && item.type === 'task' && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">{item.priority}</span>
                )}
                {pushed?.key && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-green-100 text-green-700">Created {pushed.key}</span>
                )}
                {pushed && !pushed.key && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-green-100 text-green-700">
                        {pushed.target === 'calendar' ? 'Added to calendar' : 'Pushed'}
                    </span>
                )}
            </div>
            <p className="text-sm text-gray-900 font-medium">{item.title || '(untitled)'}</p>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
                {item.owner && (
                    <span className="flex items-center gap-1"><User className="h-3 w-3" />{item.owner}</span>
                )}
                {due && (
                    <span className="flex items-center gap-1"><Clock className="h-3 w-3" />Due {due}</span>
                )}
                {when && (
                    <span className="flex items-center gap-1"><Calendar className="h-3 w-3" />{when}{item.event?.duration_min ? ` (${item.event.duration_min} min)` : ''}</span>
                )}
            </div>
            <EvidenceList evidence={item.evidence} />
        </li>
    );
}

export function AnalysisPanel({ meeting, userTimeZone }) {
    const decision = normalizeDecision(meeting?.decision_output_json);
    if (!decision) {
        return <p className="text-gray-500 italic text-sm">No analysis available.</p>;
    }
    const tz = decision.timezone || userTimeZone;
    const groups = groupItems(decision.items);
    const pushed = parsePushed(meeting);
    const { summary } = decision;
    const hasSummary = summary.overview || summary.key_points.length || summary.decisions.length || summary.open_questions.length;

    return (
        <div className="space-y-6">
            {decision.extractionMethod === 'rule_based_fallback' && (
                <p className="text-xs text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg p-2">
                    Extracted with the rule-based fallback (local AI model unavailable). Review items carefully.
                </p>
            )}
            {hasSummary ? (
                <div className="space-y-3">
                    <h4 className="text-sm font-bold text-gray-700 uppercase tracking-wider">Summary</h4>
                    {summary.overview && (
                        <p className="text-sm text-gray-700 leading-relaxed bg-white p-3 rounded-lg border border-gray-200">{summary.overview}</p>
                    )}
                    {[['Key points', summary.key_points], ['Decisions', summary.decisions], ['Open questions', summary.open_questions]]
                        .filter(([, list]) => list.length > 0)
                        .map(([label, list]) => (
                            <div key={label}>
                                <p className="text-xs font-semibold text-gray-600 mb-1">{label}</p>
                                <ul className="space-y-1">
                                    {list.map((txt, i) => (
                                        <li key={i} className="text-sm text-gray-800 flex items-start gap-2">
                                            <span className="h-1.5 w-1.5 rounded-full bg-purple-500 mt-2 flex-shrink-0" />
                                            {typeof txt === 'string' ? txt : JSON.stringify(txt)}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                </div>
            ) : null}

            {decision.items.length === 0 ? (
                <p className="text-sm text-gray-500">No action items or events detected.</p>
            ) : (
                Object.entries(groups).filter(([, list]) => list.length > 0).map(([type, list]) => {
                    const Icon = TYPE_ICONS[type] || CheckSquare;
                    return (
                        <div key={type}>
                            <h4 className="text-sm font-bold text-gray-700 uppercase tracking-wider mb-2 flex items-center gap-2">
                                <Icon className="h-4 w-4" /> {TYPE_LABELS[type]} ({list.length})
                            </h4>
                            <ul className="space-y-2">
                                {list.map((item) => (
                                    <ItemCard key={item.id} item={item} tz={tz} pushed={pushed[item.id]} />
                                ))}
                            </ul>
                        </div>
                    );
                })
            )}
        </div>
    );
}

export function TranscriptView({ meeting }) {
    const { segments, warnings, fallbackText } = normalizeTranscript(meeting?.transcript_json);
    if (!segments.length && !fallbackText) {
        return <p className="text-gray-500 italic">No transcript available for this meeting.</p>;
    }
    return (
        <div className="space-y-4">
            {warnings.length > 0 && (
                <div className="text-xs text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg p-2">
                    {warnings.map((w, i) => <p key={i}>{typeof w === 'string' ? w : JSON.stringify(w)}</p>)}
                </div>
            )}
            {fallbackText && <p className="text-gray-800 whitespace-pre-wrap leading-relaxed">{fallbackText}</p>}
            {segments.map((seg) => (
                <div key={seg.id} className="flex gap-4">
                    <div className="flex-shrink-0 w-14 text-xs text-gray-400 font-mono pt-1 text-right">
                        {seg.start != null && !Number.isNaN(seg.start) ? `[${formatOffset(seg.start)}]` : ''}
                    </div>
                    <div className="flex-1">
                        {seg.speaker && <p className="text-sm font-medium text-blue-900 mb-0.5">{seg.speaker}</p>}
                        <p className="text-gray-800 leading-relaxed">{seg.text}</p>
                    </div>
                </div>
            ))}
        </div>
    );
}

export function TranscriptModal({ meeting, userTimeZone, onClose }) {
    if (!meeting) return null;
    return (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4" onClick={onClose}>
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between p-6 border-b border-gray-200 bg-gray-50">
                    <div>
                        <h2 className="text-2xl font-bold text-gray-900">{meeting.session_name || 'Untitled meeting'}</h2>
                        <p className="text-sm text-gray-500 mt-1">
                            {formatDateTime(meeting.created_at, userTimeZone)}
                            {meeting.duration ? ` · ${formatDuration(meeting.duration)}` : ''}
                        </p>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-gray-200 rounded-full transition-colors" aria-label="Close">
                        <X className="w-6 h-6 text-gray-500" />
                    </button>
                </div>
                <div className="flex-1 min-h-0 flex flex-col md:flex-row">
                    <div className="flex-1 p-6 border-r border-gray-200 overflow-y-auto">
                        <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                            <FileText className="h-5 w-5 text-blue-600" /> Transcript
                        </h3>
                        <TranscriptView meeting={meeting} />
                    </div>
                    <div className="w-full md:w-2/5 bg-gray-50 p-6 overflow-y-auto">
                        <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                            <Zap className="h-5 w-5 text-purple-600" /> AI Analysis
                        </h3>
                        <AnalysisPanel meeting={meeting} userTimeZone={userTimeZone} />
                    </div>
                </div>
            </div>
        </div>
    );
}
