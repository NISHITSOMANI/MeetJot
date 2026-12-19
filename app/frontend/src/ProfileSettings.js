import { useState, useEffect, useCallback, useRef } from 'react';
import {
    User,
    Server,
    Calendar,
    Shield,
    Bell,
    Save,
    Eye,
    EyeOff,
    RefreshCw,
    CheckCircle2,
    AlertCircle,
    ExternalLink,
    Clock
} from 'lucide-react';

/**
 * ProfileSettings Component
 * Allows users to view and update credentials, license info, and token rotation settings
 */
const ProfileSettings = ({ userConfig, ipcRenderer, status, licenseGate }) => {
    // User info
    const [userName, setUserName] = useState('');

    // Jira credentials
    const [jiraDomain, setJiraDomain] = useState('');
    const [jiraEmail, setJiraEmail] = useState('');
    const [jiraApiKey, setJiraApiKey] = useState('');
    const [showJiraKey, setShowJiraKey] = useState(false);

    // Google Calendar credentials
    const [, setGoogleCalendarCreds] = useState('');

    // Token rotation settings
    const [tokenRotationEnabled, setTokenRotationEnabled] = useState(false);
    const [tokenRotationDays, setTokenRotationDays] = useState(30);
    const [lastRotationDate, setLastRotationDate] = useState(null);

    // UI state
    const [loading, setLoading] = useState(false);
    const [message, setMessage] = useState({ type: '', text: '' });
    const [editMode, setEditMode] = useState(false);

    // Calendar Status
    const [isCalendarConnected, setIsCalendarConnected] = useState(false);
    const [calendarNeedsReauth, setCalendarNeedsReauth] = useState(false);
    const messageTimerRef = useRef(null);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
        };
    }, []);

    const licenseActive = licenseGate ? Boolean(licenseGate.entitled) : Boolean(status?.activated);
    const licenseExpired = licenseGate?.reason === 'expired' || status?.renewal_status === 'expired';

    // Sync with userConfig prop initially and on change
    useEffect(() => {
        if (userConfig?.googleCalendarApiKey === "CONNECTED_VIA_OAUTH") {
            setIsCalendarConnected(true);
        }
    }, [userConfig]);

    // Check calendar status on mount — only checks if the token file exists.
    // We do NOT call the live Google API here to avoid triggering the OAuth
    // browser popup automatically when the user visits the profile page.
    const checkCalendarStatus = useCallback(async () => {
        if (!ipcRenderer) return;
        try {
            // Ask main process if the google_token.json file exists (no network call)
            const result = await ipcRenderer.invoke('calendar-check-token');
            if (mountedRef.current) setIsCalendarConnected(result?.exists === true);
        } catch (err) {
            console.warn('Calendar token check exception:', err);
            if (mountedRef.current) setIsCalendarConnected(false);
        }
    }, [ipcRenderer]);

    useEffect(() => {
        checkCalendarStatus();
    }, [checkCalendarStatus]);

    // Load user config on mount
    useEffect(() => {
        if (userConfig) {
            setUserName(userConfig.userName || '');
            setJiraDomain(userConfig.jiraDomain || '');
            setJiraEmail(userConfig.jiraEmail || '');
            setJiraApiKey(userConfig.jiraApiKey || '');
            setGoogleCalendarCreds(userConfig.googleCalendarApiKey || '');
            setTokenRotationEnabled(userConfig.tokenRotationEnabled || false);
            setTokenRotationDays(userConfig.tokenRotationDays || 30);
            setLastRotationDate(userConfig.lastRotationDate || null);
        }
    }, [userConfig]);

    const showNotification = useCallback((title, body) => {
        if (ipcRenderer) {
            ipcRenderer.send('notify-system', { title, body });
        }
    }, [ipcRenderer]);

    // Check if token rotation reminder is due
    useEffect(() => {
        if (tokenRotationEnabled && lastRotationDate) {
            const daysSinceRotation = Math.floor(
                (new Date() - new Date(lastRotationDate)) / (1000 * 60 * 60 * 24)
            );

            if (daysSinceRotation >= tokenRotationDays) {
                showNotification(
                    'Token Rotation Reminder',
                    `It's been ${daysSinceRotation} days since your last token rotation. Consider updating your API tokens for security.`
                );
            }
        }
    }, [tokenRotationEnabled, lastRotationDate, tokenRotationDays, showNotification]);

    const showMessage = (type, text) => {
        setMessage({ type, text });
        if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
        messageTimerRef.current = setTimeout(() => {
            if (mountedRef.current) setMessage({ type: '', text: '' });
        }, 6000);
    };

    const handleSaveSettings = async () => {
        setLoading(true);
        try {
            const updates = {
                userName,
                jiraDomain,
                jiraEmail,
                jiraApiKey,
                // Ensure we don't accidentally wipe the connection flag if the UI state says connected
                googleCalendarApiKey: isCalendarConnected ? "CONNECTED_VIA_OAUTH" : "",
                tokenRotationEnabled,
                tokenRotationDays,
                // Only reset the rotation clock when the API token actually changed
                lastRotationDate: jiraApiKey !== (userConfig?.jiraApiKey || '') || !lastRotationDate
                    ? new Date().toISOString()
                    : lastRotationDate
            };

            if (ipcRenderer) {
                ipcRenderer.send('onboarding-complete', updates);
                showMessage('success', 'Settings saved successfully!');
                setEditMode(false);
            }
        } catch (err) {
            showMessage('error', `Failed to save settings: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    const handleTestJiraConnection = async () => {
        setLoading(true);
        try {
            const credentials = {
                domain: jiraDomain,
                email: jiraEmail,
                apiToken: jiraApiKey
            };
            const result = await ipcRenderer.invoke('jira-fetch-projects', credentials);
            if (result?.success) {
                const count = Array.isArray(result.projects) ? result.projects.length : 0;
                const who = result.user?.displayName ? ` as ${result.user.displayName}` : '';
                showMessage(count > 0 ? 'success' : 'error', count > 0
                    ? `Jira connection successful${who}. Found ${count} project${count === 1 ? '' : 's'}.`
                    : `Connected${who}, but this account cannot see any projects (check "Browse Projects" permission).`);
            } else {
                const hints = {
                    AUTH_FAILED: 'Jira rejected the credentials. Check the account email and API token.',
                    NOT_FOUND: 'Jira site not found. Check the domain (e.g. your-team.atlassian.net).',
                    NETWORK: 'Could not reach Jira. Check the domain and your network connection.',
                    MISSING_CREDENTIALS: 'Please fill in the Jira domain, email and API token.',
                };
                showMessage('error', hints[result?.code] || result?.error || 'Jira connection failed.');
            }
        } catch (err) {
            showMessage('error', `Connection test failed: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    const handleTestCalendarConnection = async () => {
        setLoading(true);
        try {
            const result = await ipcRenderer.invoke('calendar-list-events', {}, 1);
            if (result?.success) {
                setIsCalendarConnected(true);
                setCalendarNeedsReauth(false);
                showMessage('success', 'Google Calendar connection successful!');
            } else if (result?.code === 'REAUTH_REQUIRED' || result?.code === 'NOT_AUTHENTICATED') {
                setIsCalendarConnected(false);
                setCalendarNeedsReauth(result.code === 'REAUTH_REQUIRED');
                showMessage('error', result.code === 'REAUTH_REQUIRED'
                    ? 'Google Calendar access expired or was revoked. Click "Reconnect Google Calendar".'
                    : 'Google Calendar is not connected.');
            } else {
                showMessage('error', result?.error || 'Calendar connection failed.');
            }
        } catch (err) {
            showMessage('error', `Connection test failed: ${err.message}`);
        } finally {
            setLoading(false);
        }
    };

    const getDaysUntilRotation = () => {
        if (!lastRotationDate) return tokenRotationDays;
        const daysSince = Math.floor(
            (new Date() - new Date(lastRotationDate)) / (1000 * 60 * 60 * 24)
        );
        return Math.max(0, tokenRotationDays - daysSince);
    };

    return (
        <div className="p-6 bg-gray-50 min-h-screen text-gray-900">
            <div className="max-w-4xl mx-auto space-y-6">
                {/* Header */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-8 mb-6">
                    <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <User size={32} className="text-blue-600" />
                            <h1 className="text-4xl font-light text-gray-900">Profile & Settings</h1>
                        </div>
                        <button
                            onClick={() => setEditMode(!editMode)}
                            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition flex items-center gap-2 shadow-sm"
                        >
                            {editMode ? 'Cancel' : 'Edit Settings'}
                        </button>
                    </div>
                </div>

                {/* Message Display */}
                {message.text && (
                    <div className={`p-4 rounded-xl flex items-center gap-3 ${message.type === 'success'
                        ? 'bg-green-50 border border-green-200 text-green-700'
                        : 'bg-red-50 border border-red-200 text-red-700'
                        }`}>
                        {message.type === 'success' ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
                        <span>{message.text}</span>
                    </div>
                )}

                {/* License Information */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                    <div className="flex items-center gap-3 mb-4">
                        <Shield size={24} className="text-green-600" />
                        <h2 className="text-2xl font-light text-gray-900">License Information</h2>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                        <div>
                            <p className="text-sm text-gray-600 mb-1">Status</p>
                            <p className="text-lg font-semibold flex items-center gap-2">
                                {licenseActive ? (
                                    <>
                                        <CheckCircle2 size={20} className="text-green-600" />
                                        <span className="text-green-600">Active</span>
                                    </>
                                ) : (
                                    <>
                                        <AlertCircle size={20} className="text-red-600" />
                                        <span className="text-red-600">{licenseExpired ? 'Expired' : 'Inactive'}</span>
                                    </>
                                )}
                            </p>
                        </div>
                        <div>
                            <p className="text-sm text-gray-600 mb-1">License ID</p>
                            <p className="text-lg font-medium font-mono text-blue-600">
                                {status?.license_id || userConfig?.licenseId || 'N/A'}
                            </p>
                        </div>
                        <div>
                            <p className="text-sm text-gray-600 mb-1">Expires On</p>
                            <p className="text-lg font-medium text-gray-900">
                                {(() => {
                                    const exp = status?.expiration || userConfig?.expiration;
                                    if (exp) {
                                        // Use the user's own timezone (set during onboarding) so the
                                        // date is correct for everyone globally, not just UTC users.
                                        const tz = userConfig?.timezone || 'UTC';
                                        const d = new Date(exp);
                                        return d.toLocaleDateString('en-US', { timeZone: tz });
                                    }
                                    if (status?.activated) return 'Lifetime';
                                    return 'N/A';
                                })()}
                            </p>
                        </div>
                        <div>
                            <p className="text-sm text-gray-600 mb-1">
                                {(() => {
                                    // Dynamically change label based on how much time is left
                                    const exp = status?.expiration || userConfig?.expiration;
                                    let daysLeft = status?.days_remaining;
                                    if (daysLeft == null && exp) {
                                        daysLeft = (new Date(exp) - new Date()) / 86400000;
                                    }
                                    if (daysLeft == null) return 'Time Remaining';
                                    if (daysLeft < 0) return 'Time Remaining';
                                    if (daysLeft < 1 / 60) return 'Minutes Remaining';
                                    if (daysLeft < 1) return 'Hours Remaining';
                                    return 'Days Remaining';
                                })()}
                            </p>
                            <p className={`text-lg font-medium ${(() => {
                                let val = status?.days_remaining;
                                if ((val == null) && (status?.expiration || userConfig?.expiration)) {
                                    const exp = status?.expiration || userConfig?.expiration;
                                    val = (new Date(exp) - new Date()) / 86400000;
                                }
                                if (val != null && val < 0) return 'text-red-600';
                                if (val != null && val < 1) return 'text-red-600 animate-pulse';
                                if (val != null && val < 7) return 'text-orange-600';
                                return 'text-green-600';
                            })()}`}>
                                {(() => {
                                    const exp = status?.expiration || userConfig?.expiration;
                                    let val = status?.days_remaining;
                                    if (val == null && exp) {
                                        val = (new Date(exp) - new Date()) / 86400000;
                                    }
                                    if (val != null) {
                                        if (val < 0) return 'Expired';
                                        // Less than 1 hour → show minutes
                                        if (val < 1 / 24) {
                                            const mins = Math.ceil(val * 24 * 60);
                                            return `${mins}m`;
                                        }
                                        // Less than 1 day → show hours and minutes
                                        if (val < 1) {
                                            const totalMins = Math.ceil(val * 24 * 60);
                                            const hrs = Math.floor(totalMins / 60);
                                            const mins = totalMins % 60;
                                            return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
                                        }
                                        // 1 day or more → show days
                                        return `${Math.ceil(val)}d`;
                                    }
                                    // Only show Lifetime/N/A if there is genuinely no expiry date
                                    if (status?.activated) return 'Lifetime';
                                    return 'N/A';
                                })()}
                            </p>
                        </div>
                    </div>
                </div>

                {/* User Information */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                    <div className="flex items-center gap-3 mb-4">
                        <User size={24} className="text-blue-600" />
                        <h2 className="text-2xl font-light text-gray-900">User Information</h2>
                    </div>
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">Name</label>
                        <input
                            type="text"
                            value={userName}
                            onChange={(e) => setUserName(e.target.value)}
                            disabled={!editMode}
                            className="w-full px-4 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 disabled:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                        />
                    </div>
                </div>

                {/* Jira Credentials */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3">
                            <Server size={24} className="text-blue-600" />
                            <h2 className="text-2xl font-light text-gray-900">Jira Integration</h2>
                        </div>
                        {!editMode && (
                            <button
                                onClick={handleTestJiraConnection}
                                disabled={loading}
                                className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm flex items-center gap-2 disabled:opacity-50 shadow-sm"
                            >
                                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                                Test Connection
                            </button>
                        )}
                    </div>
                    <div className="space-y-4">
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <label className="block text-sm font-medium text-gray-700">Jira Domain</label>
                                {editMode && (
                                    <a
                                        href="https://support.atlassian.com/organization-administration/docs/manage-an-organization-with-a-domain/"
                                        onClick={(e) => {
                                            e.preventDefault();
                                            ipcRenderer?.send('open-external-url', 'https://support.atlassian.com/organization-administration/docs/manage-an-organization-with-a-domain/');
                                        }}
                                        className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1"
                                    >
                                        Find my domain <ExternalLink size={12} />
                                    </a>
                                )}
                            </div>
                            <input
                                type="text"
                                value={jiraDomain}
                                onChange={(e) => setJiraDomain(e.target.value)}
                                disabled={!editMode}
                                placeholder="your-domain.atlassian.net"
                                className="w-full px-4 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 disabled:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-2">Jira Email</label>
                            <input
                                type="text"
                                value={jiraEmail}
                                onChange={(e) => setJiraEmail(e.target.value)}
                                disabled={!editMode}
                                placeholder="email@company.com"
                                className="w-full px-4 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 disabled:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                            />
                        </div>
                        <div>
                            <div className="flex items-center justify-between mb-2">
                                <label className="block text-sm font-medium text-gray-700">API Token</label>
                                <div className="flex items-center gap-2">
                                    {editMode && (
                                        <a
                                            href="https://id.atlassian.com/manage-profile/security/api-tokens"
                                            onClick={(e) => {
                                                e.preventDefault();
                                                ipcRenderer?.send('open-external-url', 'https://id.atlassian.com/manage-profile/security/api-tokens');
                                            }}
                                            className="text-xs text-blue-600 hover:text-blue-700 flex items-center gap-1"
                                        >
                                            Create new token <ExternalLink size={12} />
                                        </a>
                                    )}
                                    <button
                                        onClick={() => setShowJiraKey(!showJiraKey)}
                                        className="text-gray-600 hover:text-gray-900"
                                    >
                                        {showJiraKey ? <EyeOff size={16} /> : <Eye size={16} />}
                                    </button>
                                </div>
                            </div>
                            <input
                                type={showJiraKey ? 'text' : 'password'}
                                value={jiraApiKey}
                                onChange={(e) => setJiraApiKey(e.target.value)}
                                disabled={!editMode}
                                placeholder="Enter Jira API Token"
                                className="w-full px-4 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 font-mono text-sm disabled:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                            />
                        </div>
                    </div>
                </div>

                {/* Google Calendar Credentials */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3">
                            <Calendar size={24} className="text-blue-600" />
                            <h2 className="text-2xl font-light text-gray-900">Google Calendar Integration</h2>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className={`text-sm font-medium px-3 py-1.5 rounded-lg ${isCalendarConnected ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                                {isCalendarConnected ? 'Connected' : 'Not Connected'}
                            </span>
                            {isCalendarConnected && (
                                <button
                                    onClick={handleTestCalendarConnection}
                                    disabled={loading}
                                    className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-sm flex items-center gap-2 transition disabled:opacity-50"
                                >
                                    Test
                                </button>
                            )}
                            {isCalendarConnected ? (
                                <button
                                    onClick={async () => {
                                        if (window.confirm('Are you sure you want to disconnect Google Calendar?')) {
                                            setLoading(true);
                                            try {
                                                const result = await ipcRenderer.invoke('calendar-disconnect');
                                                if (result.success) {
                                                    setIsCalendarConnected(false);
                                                    setCalendarNeedsReauth(false);
                                                    // ALSO clear from onboarding config so it doesn't auto-reconnect or show partial state on reload
                                                    ipcRenderer.send('onboarding-complete', { googleCalendarApiKey: "" });
                                                    setGoogleCalendarCreds("");
                                                    showMessage('success', 'Disconnected from Google Calendar');
                                                } else {
                                                    showMessage('error', result.error);
                                                }
                                            } catch (err) {
                                                showMessage('error', err.message);
                                            } finally {
                                                setLoading(false);
                                            }
                                        }
                                    }}
                                    disabled={loading}
                                    className="px-3 py-2 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg text-sm flex items-center gap-2 transition disabled:opacity-50"
                                >
                                    Disconnect
                                </button>
                            ) : (
                                <button
                                    onClick={async () => {
                                        setLoading(true);
                                        try {
                                            const result = await ipcRenderer.invoke('calendar-authenticate');
                                            if (result?.success) {
                                                setIsCalendarConnected(true);
                                                setCalendarNeedsReauth(false);
                                                // Save configuration so onboarding knows we are set up
                                                ipcRenderer.send('onboarding-complete', { googleCalendarApiKey: "CONNECTED_VIA_OAUTH" });
                                                setGoogleCalendarCreds("CONNECTED_VIA_OAUTH");
                                                showMessage('success', 'Connected to Google Calendar successfully!');
                                            } else {
                                                showMessage('error', result.error);
                                            }
                                        } catch (err) {
                                            showMessage('error', err.message);
                                        } finally {
                                            setLoading(false);
                                        }
                                    }}
                                    disabled={loading}
                                    className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm flex items-center gap-2 disabled:opacity-50 shadow-sm"
                                >
                                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                                    {calendarNeedsReauth ? 'Reconnect Google Calendar' : 'Connect'}
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Show connection info when connected */}
                    {isCalendarConnected && (
                        <div className="mt-4 p-4 bg-green-50 border border-green-200 rounded-lg">
                            <div className="flex items-start gap-3">
                                <CheckCircle2 size={20} className="text-green-600 mt-0.5" />
                                <div>
                                    <p className="text-sm font-medium text-green-900">Calendar Connected</p>
                                    <p className="text-xs text-green-700 mt-1">
                                        Your Google Calendar is connected and ready to use. Events can be created and managed directly from the dashboard.
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* Show help text when not connected */}
                    {!isCalendarConnected && (
                        <div className="mt-4 p-4 bg-gray-50 border border-gray-200 rounded-lg">
                            <div className="flex items-start gap-3">
                                <AlertCircle size={20} className="text-gray-600 mt-0.5" />
                                <div>
                                    <p className="text-sm font-medium text-gray-900">Not Connected</p>
                                    <p className="text-xs text-gray-600 mt-1">
                                        Click "Connect" to authenticate with Google Calendar using OAuth2. You'll be redirected to Google to authorize access.
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {/* Token Rotation Settings */}
                <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-6">
                    <div className="flex items-center gap-3 mb-4">
                        <Bell size={24} className="text-yellow-600" />
                        <h2 className="text-2xl font-light text-gray-900">Token Rotation Reminders</h2>
                    </div>
                    <div className="space-y-4">
                        <div className="flex items-center justify-between">
                            <div>
                                <p className="font-medium text-gray-900">Enable Rotation Reminders</p>
                                <p className="text-sm text-gray-600">Get notified to rotate your API tokens for security</p>
                            </div>
                            <button
                                onClick={() => setTokenRotationEnabled(!tokenRotationEnabled)}
                                disabled={!editMode}
                                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${tokenRotationEnabled ? 'bg-blue-600' : 'bg-gray-300'
                                    } disabled:opacity-50 disabled:cursor-not-allowed`}
                            >
                                <span
                                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${tokenRotationEnabled ? 'translate-x-6' : 'translate-x-1'
                                        }`}
                                />
                            </button>
                        </div>

                        {tokenRotationEnabled && (
                            <>
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">Reminder Frequency</label>
                                    <select
                                        value={tokenRotationDays}
                                        onChange={(e) => setTokenRotationDays(Number(e.target.value))}
                                        disabled={!editMode}
                                        className="w-full px-4 py-2 bg-white border border-gray-300 rounded-lg text-gray-900 disabled:bg-gray-100 disabled:opacity-50 disabled:cursor-not-allowed focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                    >
                                        <option value={30}>Every 30 days</option>
                                        <option value={45}>Every 45 days</option>
                                        <option value={60}>Every 60 days</option>
                                        <option value={90}>Every 90 days</option>
                                    </select>
                                </div>

                                {lastRotationDate && (
                                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                                        <div className="flex items-center gap-2 mb-2">
                                            <Clock size={16} className="text-blue-600" />
                                            <p className="text-sm font-medium text-gray-900">Rotation Status</p>
                                        </div>
                                        <p className="text-sm text-gray-600">
                                            Last rotated: {new Date(lastRotationDate).toLocaleDateString()}
                                        </p>
                                        <p className="text-sm text-gray-600">
                                            Next reminder in: {getDaysUntilRotation()} days
                                        </p>
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                </div>

                {/* Save Button */}
                {editMode && (
                    <div className="flex justify-end gap-3">
                        <button
                            onClick={() => setEditMode(false)}
                            className="px-6 py-3 bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition shadow-sm"
                        >
                            Cancel
                        </button>
                        <button
                            onClick={handleSaveSettings}
                            disabled={loading}
                            className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition flex items-center gap-2 disabled:opacity-50 shadow-sm"
                        >
                            {loading ? (
                                <>
                                    <RefreshCw size={20} className="animate-spin" />
                                    Saving...
                                </>
                            ) : (
                                <>
                                    <Save size={20} />
                                    Save Settings
                                </>
                            )}
                        </button>
                    </div>
                )}
            </div>
        </div >
    );
};

export default ProfileSettings;
