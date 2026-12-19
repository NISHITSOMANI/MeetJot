import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    RefreshCw,
    ShieldAlert,
    Copy,
    Server,
    CheckCircle2,
    ExternalLink,
    ArrowRight,
    ArrowLeft,
    Key,
    User,
    Globe
} from 'lucide-react';
import ActivatedDashboard from './ActivatedDashboard';

const API_BASE = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_LOCAL_SERVICE_URL) || 'http://127.0.0.1:12100';
const LICENSE_RECHECK_MS = 10 * 60 * 1000;
const STATUS_RETRIES = 30;

/** Derive {entitled, reason} from a raw /license/status payload (fallback when the gate IPC is unavailable). */
function gateFromStatus(status) {
    if (!status) return null;
    const expired = status.renewal_status === 'expired'
        || (typeof status.days_remaining === 'number' && status.days_remaining < 0)
        || status.status_reason === 'expired';
    if (expired) return { entitled: false, reason: 'expired' };
    if (status.activated) return { entitled: true, reason: 'ok' };
    if (status.status_reason && status.status_reason !== 'not_activated' && status.status_reason !== 'ok') {
        return { entitled: false, reason: 'invalid' };
    }
    return { entitled: false, reason: 'not_activated' };
}

function onboardingStepFor(config) {
    if (!config?.userName) return 'name';
    if (!config?.country || !config?.timezone) return 'country';
    if (!config?.jiraDomain || !config?.jiraApiKey || !config?.jiraEmail) return 'jira';
    if (!config?.googleCalendarApiKey) return 'google';
    return null; // onboarding complete
}

export default function LicensePortal() {
    const [systemToken, setSystemToken] = useState(null);
    const [status, setStatus] = useState(null);
    const [licenseGate, setLicenseGate] = useState(null); // {entitled, reason, status}
    const [statusUnavailable, setStatusUnavailable] = useState(false);
    const [licenseInput, setLicenseInput] = useState('');
    const [loading, setLoading] = useState(false);
    const [error] = useState('');
    const [message, setMessage] = useState('');
    const [copied, setCopied] = useState(false);
    const ipcRendererRef = useRef(null);
    const hasAnnouncedActivationRef = useRef(false);
    const statusRequestSeqRef = useRef(0);
    const mountedRef = useRef(true);
    const timersRef = useRef(new Set());
    const [recordingActive, setRecordingActive] = useState(false);
    const [recordingStatus, setRecordingStatus] = useState('Idle');
    const [recordingError, setRecordingError] = useState('');
    const [lastRecordingPath, setLastRecordingPath] = useState('');

    // Onboarding State
    const [step, setStep] = useState('loading'); // loading, name, country, jira, google, checking, license, dashboard
    const [onboardingDone, setOnboardingDone] = useState(false);
    const [nameInput, setNameInput] = useState('');
    const [country, setCountry] = useState('');
    const [timezone, setTimezone] = useState('');

    const [jiraDomain, setJiraDomain] = useState('');
    const [jiraEmail, setJiraEmail] = useState('');
    const [jiraKey, setJiraKey] = useState('');
    const [, setGoogleKey] = useState('');
    const [userConfig, setUserConfig] = useState(null);
    const [isReady, setIsReady] = useState(false);
    const initialStepDecidedRef = useRef(false);

    useEffect(() => {
        mountedRef.current = true;
        const timers = timersRef.current;
        return () => {
            mountedRef.current = false;
            timers.forEach((t) => clearTimeout(t));
            timers.clear();
        };
    }, []);

    const schedule = useCallback((fn, ms) => {
        const t = setTimeout(() => {
            timersRef.current.delete(t);
            if (mountedRef.current) fn();
        }, ms);
        timersRef.current.add(t);
        return t;
    }, []);

    const getServiceToken = useCallback(async () => {
        const ipcRenderer = ipcRendererRef.current;
        if (!ipcRenderer) return '';
        try {
            const res = await ipcRenderer.invoke('get-service-token');
            return res?.token || '';
        } catch {
            return '';
        }
    }, []);

    const fetchGate = useCallback(async () => {
        const ipcRenderer = ipcRendererRef.current;
        if (!ipcRenderer) return null;
        try {
            const gate = await ipcRenderer.invoke('get-license-gate');
            if (!mountedRef.current || !gate || typeof gate.entitled !== 'boolean') return null;
            setLicenseGate(gate);
            if (gate.status && typeof gate.status === 'object') {
                setStatus((prev) => prev || gate.status);
            }
            return gate;
        } catch (err) {
            console.warn('get-license-gate failed:', err);
            return null;
        }
    }, []);

    const fetchStatus = useCallback(async (retries = 0) => {
        const requestId = ++statusRequestSeqRef.current;
        try {
            const response = await fetch(`${API_BASE}/license/status`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data = await response.json();
            if (mountedRef.current && statusRequestSeqRef.current === requestId) {
                setStatus(data);
                setStatusUnavailable(false);
            }
        } catch (err) {
            if (!mountedRef.current) return;
            if (retries < STATUS_RETRIES) {
                schedule(() => fetchStatus(retries + 1), 1000);
            } else {
                console.error('Gave up waiting for license service.');
                setStatusUnavailable(true);
            }
        }
    }, [schedule]);

    const refreshLicense = useCallback(async () => {
        await Promise.all([fetchStatus(STATUS_RETRIES - 2), fetchGate()]);
    }, [fetchStatus, fetchGate]);

    const fetchSystemToken = useCallback(async (retries = 0) => {
        try {
            const response = await fetch(`${API_BASE}/system-token`);
            if (!response.ok) throw new Error('Response not ok');
            const data = await response.json();
            if (mountedRef.current) setSystemToken(data);
        } catch (err) {
            if (mountedRef.current && retries < STATUS_RETRIES) {
                schedule(() => fetchSystemToken(retries + 1), 1000);
            }
        }
    }, [schedule]);

    // Effective gate: prefer main's gate; fall back to the raw status.
    const effectiveGate = useMemo(() => {
        const fromStatus = gateFromStatus(status);
        if (licenseGate) {
            // If the service now says expired/inactive, never stay entitled on a stale gate.
            if (licenseGate.entitled && fromStatus && !fromStatus.entitled) return fromStatus;
            return licenseGate;
        }
        if (fromStatus) return fromStatus;
        if (statusUnavailable) return { entitled: false, reason: 'service_unavailable' };
        return null;
    }, [licenseGate, status, statusUnavailable]);

    const isEntitled = Boolean(effectiveGate?.entitled);

    // IPC bridge + backend-ready listener
    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.require !== 'function') {
            setStep('name');
            return undefined;
        }
        let ipcRenderer = null;
        try {
            ipcRenderer = window.require('electron').ipcRenderer;
        } catch (err) {
            console.warn('IPC bridge unavailable:', err);
        }
        if (!ipcRenderer) {
            setStep('name');
            return undefined;
        }
        ipcRendererRef.current = ipcRenderer;
        setIsReady(true);

        const onBackendReady = (_event, data) => {
            if (data && typeof data === 'object') {
                ++statusRequestSeqRef.current;
                setStatus(data);
                setStatusUnavailable(false);
            }
            fetchGate();
        };
        ipcRenderer.on('backend-ready', onBackendReady);
        return () => {
            ipcRenderer.removeListener('backend-ready', onBackendReady);
        };
    }, [fetchGate]);

    // Initial license fetch + periodic re-check
    useEffect(() => {
        if (!isReady) return undefined;
        fetchStatus();
        fetchSystemToken();
        fetchGate();
        const interval = setInterval(() => {
            fetchStatus(STATUS_RETRIES - 2);
            fetchGate();
        }, LICENSE_RECHECK_MS);
        return () => clearInterval(interval);
    }, [isReady, fetchStatus, fetchSystemToken, fetchGate]);

    // Load user config ONCE and decide the onboarding step
    useEffect(() => {
        if (!isReady || initialStepDecidedRef.current) return;
        const ipcRenderer = ipcRendererRef.current;
        initialStepDecidedRef.current = true;
        ipcRenderer.invoke('get-user-config').then((config) => {
            if (!mountedRef.current) return;
            setUserConfig(config || {});
            setNameInput(config?.userName || '');
            setCountry(config?.country || '');
            setTimezone(config?.timezone || '');
            setJiraDomain(config?.jiraDomain || '');
            setJiraEmail(config?.jiraEmail || '');
            setJiraKey(config?.jiraApiKey || '');
            setGoogleKey(config?.googleCalendarApiKey || '');
            const onboardingStep = onboardingStepFor(config);
            if (onboardingStep) {
                setStep(onboardingStep);
            } else {
                setOnboardingDone(true);
                setStep('checking'); // wait for the license service before choosing dashboard/license
            }
        }).catch((err) => {
            console.error('Failed to load user config', err);
            if (mountedRef.current) setStep('name');
        });
    }, [isReady]);

    // Resolve the post-onboarding step once license info is known.
    useEffect(() => {
        if (step !== 'checking' || !effectiveGate) return;
        if (effectiveGate.entitled) {
            setStep('dashboard');
        } else if (effectiveGate.reason === 'expired' || effectiveGate.reason === 'invalid') {
            // Expired: dashboard in restricted mode (past meetings viewable, record/push disabled)
            setStep('dashboard');
        } else if (effectiveGate.reason === 'service_unavailable') {
            setStep(userConfig?.isActivated ? 'dashboard' : 'license');
        } else {
            setStep('license');
        }
    }, [step, effectiveGate, userConfig?.isActivated]);

    // On the license screen, move to the dashboard as soon as a license becomes active.
    useEffect(() => {
        if (step === 'license' && isEntitled) setStep('dashboard');
    }, [step, isEntitled]);

    // Persist activation details (informational only — never used for gating).
    useEffect(() => {
        if (!status?.activated) {
            hasAnnouncedActivationRef.current = false;
            return;
        }
        setUserConfig((prev) => ({
            ...prev,
            expiration: status.expiration,
            features: status.features,
        }));
        const ipcRenderer = ipcRendererRef.current;
        if (!ipcRenderer || hasAnnouncedActivationRef.current) return;
        try {
            ipcRenderer.send('onboarding-complete', {
                source: 'license-activation',
                licenseId: status.license_id ?? null,
                activatedAt: new Date().toISOString(),
                isActivated: true,
                expiration: status.expiration,
                features: status.features,
            });
            hasAnnouncedActivationRef.current = true;
        } catch (err) {
            console.warn('IPC bridge unavailable:', err);
        }
    }, [status]);

    // Reset recording UI when entitlement is lost
    useEffect(() => {
        if (effectiveGate && !effectiveGate.entitled && !recordingActive) {
            setRecordingStatus('Idle');
        }
    }, [effectiveGate, recordingActive]);

    const handleSaveName = () => {
        if (!nameInput.trim()) return;
        setUserConfig((prev) => ({ ...prev, userName: nameInput }));
        ipcRendererRef.current?.send('onboarding-complete', { userName: nameInput });
        setStep('country');
    };

    const handleSaveCountry = () => {
        if (!country.trim() || !timezone.trim()) {
            setMessage('Please select your country and timezone.');
            return;
        }
        setUserConfig((prev) => ({ ...prev, country, timezone }));
        ipcRendererRef.current?.send('onboarding-complete', { country, timezone });
        setMessage('');
        setStep('jira');
    };

    const handleSaveJira = () => {
        if (!jiraDomain.trim() || !jiraEmail.trim() || !jiraKey.trim()) {
            setMessage('Please fill in all Jira fields.');
            return;
        }
        setUserConfig((prev) => ({ ...prev, jiraDomain, jiraEmail, jiraApiKey: jiraKey }));
        ipcRendererRef.current?.send('onboarding-complete', { jiraDomain, jiraEmail, jiraApiKey: jiraKey });
        setMessage('');
        setStep('google');
    };

    const finishOnboarding = useCallback(() => {
        setOnboardingDone(true);
        setMessage('');
        setStep(isEntitled ? 'dashboard' : (effectiveGate?.reason === 'expired' ? 'dashboard' : 'license'));
    }, [isEntitled, effectiveGate]);

    const applyRecordingPayload = useCallback((payload) => {
        if (!payload) return;
        const { action, response, active, lastRecordingPath: payloadPath } = payload;
        const st = response?.status;

        if (typeof active === 'boolean') setRecordingActive(active);
        if (payloadPath) setLastRecordingPath(payloadPath);

        if (action === 'start') {
            if (st === 'license_blocked') {
                setRecordingStatus('Blocked');
                setRecordingActive(false);
                setRecordingError(response?.detail || 'Your license is not active. Renew it to record new meetings.');
                return;
            }
            if (st === 'error') {
                setRecordingStatus('Error');
                setRecordingActive(false);
                setRecordingError(response?.detail || response?.error || 'Audio service reported an error while starting.');
                return;
            }
            if (st === 'busy') {
                setRecordingStatus('Busy');
                setRecordingError(response?.detail || 'Another recording action is already running.');
                return;
            }
            if (st === 'already_recording') {
                setRecordingStatus('Already recording');
                setRecordingActive(true);
                setRecordingError('');
                return;
            }
            if (st === 'started') {
                setRecordingError('');
                setRecordingActive(true);
                setRecordingStatus('Recording');
                setMessage('');
            }
            return;
        }

        if (action === 'stop') {
            if (st === 'error') {
                setRecordingStatus('Error');
                setRecordingActive(false);
                setRecordingError(response?.detail || response?.error || 'Audio service reported an error while stopping.');
                return;
            }
            if (st === 'not_running' || st === 'not_recording') {
                setRecordingStatus('Idle');
                setRecordingActive(false);
                setRecordingError(st === 'not_running' ? (response?.detail || 'Audio recorder was not running.') : '');
                return;
            }
            if (st === 'stopped') {
                setRecordingError('');
                setRecordingActive(false);
                setRecordingStatus('Stopped — processing in the background');
                setMessage('');
            }
        }
    }, []);

    useEffect(() => {
        if (!isReady) return undefined;
        const ipcRenderer = ipcRendererRef.current;
        const handler = (_event, payload) => applyRecordingPayload(payload);
        ipcRenderer.on('recording-state', handler);
        return () => {
            ipcRenderer.removeListener('recording-state', handler);
        };
    }, [isReady, applyRecordingPayload]);

    const handleStartRecording = useCallback(async (options = {}) => {
        const ipcRenderer = ipcRendererRef.current;
        if (!ipcRenderer) {
            setRecordingError('Recording controls unavailable in this environment.');
            return null;
        }
        try {
            setRecordingError('');
            setRecordingStatus('Starting…');
            const result = await ipcRenderer.invoke('record-start', {
                ...options,
                origin: options.origin || 'renderer-dashboard',
            });
            applyRecordingPayload({ action: 'start', response: result });
            if (result?.status === 'license_blocked') refreshLicense();
            return result;
        } catch (err) {
            console.error(err);
            setRecordingStatus('Idle');
            setRecordingActive(false);
            setRecordingError(err?.message || 'Failed to start recording.');
            return null;
        }
    }, [applyRecordingPayload, refreshLicense]);

    const handleStopRecording = useCallback(async (options = {}) => {
        const ipcRenderer = ipcRendererRef.current;
        if (!ipcRenderer) {
            setRecordingError('Recording controls unavailable in this environment.');
            return null;
        }
        try {
            setRecordingError('');
            setRecordingStatus('Stopping…');
            const result = await ipcRenderer.invoke('record-stop', {
                ...options,
                origin: options.origin || 'renderer-dashboard',
            });
            applyRecordingPayload({ action: 'stop', response: result });
            return result;
        } catch (err) {
            console.error(err);
            setRecordingError(err?.message || 'Failed to stop recording.');
            setRecordingStatus('Idle');
            return null;
        }
    }, [applyRecordingPayload]);

    const formattedSystemToken = useMemo(() => (systemToken ? systemToken.token : ''), [systemToken]);

    const [notification, setNotification] = useState(null);

    const handleCopyToken = () => {
        if (!formattedSystemToken || !navigator?.clipboard) return;
        navigator.clipboard.writeText(formattedSystemToken).catch(() => { });
        setCopied(true);
        schedule(() => setCopied(false), 2000);
    };

    const showToast = (type, msg) => {
        setNotification({ type, message: msg });
        schedule(() => setNotification(null), 4000);
    };

    const copyToClipboard = useCallback((value, label) => {
        if (typeof value !== 'string' || !value || !navigator?.clipboard) return;
        navigator.clipboard.writeText(value)
            .then(() => { if (mountedRef.current) setMessage(`${label} copied to clipboard.`); })
            .catch(() => { });
    }, []);

    async function submitLicense() {
        if (!licenseInput.trim()) {
            showToast('error', 'Please enter a license token.');
            return;
        }

        setLoading(true);
        // Artificial 5-second delay as requested
        await new Promise((resolve) => setTimeout(resolve, 5000));
        if (!mountedRef.current) return;

        try {
            const token = await getServiceToken();
            const response = await fetch(`${API_BASE}/license/apply`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { 'X-MeetJot-Token': token } : {}),
                },
                body: JSON.stringify({ license_token: licenseInput.trim() }),
            });

            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                showToast('error', (typeof data.detail === 'string' && data.detail) || 'Activation failed.');
                return;
            }

            const data = await response.json();
            ++statusRequestSeqRef.current;
            setStatus(data);
            setStatusUnavailable(false);
            await fetchGate();
            showToast('success', 'License applied successfully.');
            setLicenseInput('');
            ipcRendererRef.current?.send('notify-system', { title: 'MeetJot', body: 'License activated successfully.' });
        } catch (err) {
            console.error(err);
            showToast('error', 'Activation failed. Check connection.');
        } finally {
            if (mountedRef.current) setLoading(false);
        }
    }

    const handleResetLicense = useCallback(async () => {
        try {
            const token = await getServiceToken();
            await fetch(`${API_BASE}/license`, {
                method: 'DELETE',
                headers: token ? { 'X-MeetJot-Token': token } : {},
            });
        } catch (err) {
            console.error(err);
        }
        window.location.reload();
    }, [getServiceToken]);

    // Conditional Rendering Logic
    if (step === 'loading' || step === 'checking') {
        return (
            <div className="flex flex-col h-screen items-center justify-center bg-slate-900 text-white gap-4">
                <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-white"></div>
                <div className="text-white/60 text-sm font-mono animate-pulse">
                    {step === 'checking' ? 'Checking license…' : 'Initializing Services...'}
                </div>
            </div>
        );
    }

    if (step === 'dashboard') {
        return (
            <ActivatedDashboard
                status={status}
                licenseGate={effectiveGate}
                message={message}
                error={error}
                loading={loading}
                recordingActive={recordingActive}
                recordingStatus={recordingStatus}
                recordingError={recordingError}
                lastRecordingPath={lastRecordingPath}
                userConfig={userConfig}
                ipcRenderer={ipcRendererRef.current}
                onStartRecording={handleStartRecording}
                onStopRecording={handleStopRecording}
                onRefreshStatus={refreshLicense}
                onRenewLicense={() => setStep('license')}
                onResetLicense={handleResetLicense}
                onCopyRecordingPath={(pathValue) => copyToClipboard(pathValue, 'Recording path')}
            />
        );
    }

    // Step 0: Name Input
    if (step === 'name') {
        return (
            <div className="relative flex h-screen flex-col items-center justify-center bg-[linear-gradient(to_bottom_right,#03045e,#023e8a,#0077b6)] px-4 font-sans text-slate-100 overflow-hidden">
                <div className="w-full max-w-lg space-y-8">
                    <header className="text-center space-y-4">
                        <h1 className="text-5xl font-bold text-white font-['Caveat']">Welcome</h1>
                        <p className="text-blue-100/70 text-lg">Let's get you set up. What should we call you?</p>
                    </header>
                    <div className="group rounded-3xl border border-white/10 bg-white/5 p-8 backdrop-blur-md">
                        <div className="relative">
                            <span className="absolute left-4 top-4 text-white/40">
                                <User className="h-6 w-6" />
                            </span>
                            <input
                                type="text"
                                value={nameInput}
                                onChange={(e) => setNameInput(e.target.value)}
                                placeholder="Enter your name"
                                className="h-14 w-full rounded-2xl bg-black/20 pl-14 pr-4 text-lg text-white placeholder-white/20 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
                                autoFocus
                            />
                        </div>
                        <button
                            onClick={handleSaveName}
                            disabled={!nameInput.trim()}
                            className="mt-8 w-full rounded-2xl bg-white py-4 text-center font-bold text-blue-900 shadow-xl shadow-blue-900/20 transition-all hover:bg-blue-50 hover:shadow-2xl disabled:opacity-50"
                        >
                            Next Step <ArrowRight className="ml-2 inline-block h-5 w-5" />
                        </button>
                    </div>
                </div>
            </div>
        );
    }


    // Step 1: Country/Timezone Selection
    if (step === 'country') {
        const countries = [
            { name: 'Afghanistan', code: 'AF', timezones: ['Asia/Kabul'] },
            { name: 'Albania', code: 'AL', timezones: ['Europe/Tirane'] },
            { name: 'Algeria', code: 'DZ', timezones: ['Africa/Algiers'] },
            { name: 'Andorra', code: 'AD', timezones: ['Europe/Andorra'] },
            { name: 'Angola', code: 'AO', timezones: ['Africa/Luanda'] },
            { name: 'Antigua and Barbuda', code: 'AG', timezones: ['America/Antigua'] },
            { name: 'Argentina', code: 'AR', timezones: ['America/Argentina/Buenos_Aires', 'America/Argentina/Cordoba', 'America/Argentina/Mendoza'] },
            { name: 'Armenia', code: 'AM', timezones: ['Asia/Yerevan'] },
            { name: 'Australia', code: 'AU', timezones: ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Brisbane', 'Australia/Adelaide', 'Australia/Perth', 'Australia/Darwin', 'Australia/Hobart'] },
            { name: 'Austria', code: 'AT', timezones: ['Europe/Vienna'] },
            { name: 'Azerbaijan', code: 'AZ', timezones: ['Asia/Baku'] },
            { name: 'Bahamas', code: 'BS', timezones: ['America/Nassau'] },
            { name: 'Bahrain', code: 'BH', timezones: ['Asia/Bahrain'] },
            { name: 'Bangladesh', code: 'BD', timezones: ['Asia/Dhaka'] },
            { name: 'Barbados', code: 'BB', timezones: ['America/Barbados'] },
            { name: 'Belarus', code: 'BY', timezones: ['Europe/Minsk'] },
            { name: 'Belgium', code: 'BE', timezones: ['Europe/Brussels'] },
            { name: 'Belize', code: 'BZ', timezones: ['America/Belize'] },
            { name: 'Benin', code: 'BJ', timezones: ['Africa/Porto-Novo'] },
            { name: 'Bhutan', code: 'BT', timezones: ['Asia/Thimphu'] },
            { name: 'Bolivia', code: 'BO', timezones: ['America/La_Paz'] },
            { name: 'Bosnia and Herzegovina', code: 'BA', timezones: ['Europe/Sarajevo'] },
            { name: 'Botswana', code: 'BW', timezones: ['Africa/Gaborone'] },
            { name: 'Brazil', code: 'BR', timezones: ['America/Sao_Paulo', 'America/Manaus', 'America/Fortaleza', 'America/Belem', 'America/Recife', 'America/Cuiaba', 'America/Porto_Velho'] },
            { name: 'Brunei', code: 'BN', timezones: ['Asia/Brunei'] },
            { name: 'Bulgaria', code: 'BG', timezones: ['Europe/Sofia'] },
            { name: 'Burkina Faso', code: 'BF', timezones: ['Africa/Ouagadougou'] },
            { name: 'Burundi', code: 'BI', timezones: ['Africa/Bujumbura'] },
            { name: 'Cambodia', code: 'KH', timezones: ['Asia/Phnom_Penh'] },
            { name: 'Cameroon', code: 'CM', timezones: ['Africa/Douala'] },
            { name: 'Canada', code: 'CA', timezones: ['America/Toronto', 'America/Vancouver', 'America/Edmonton', 'America/Winnipeg', 'America/Halifax', 'America/St_Johns', 'America/Regina'] },
            { name: 'Cape Verde', code: 'CV', timezones: ['Atlantic/Cape_Verde'] },
            { name: 'Central African Republic', code: 'CF', timezones: ['Africa/Bangui'] },
            { name: 'Chad', code: 'TD', timezones: ['Africa/Ndjamena'] },
            { name: 'Chile', code: 'CL', timezones: ['America/Santiago', 'Pacific/Easter'] },
            { name: 'China', code: 'CN', timezones: ['Asia/Shanghai', 'Asia/Urumqi'] },
            { name: 'Colombia', code: 'CO', timezones: ['America/Bogota'] },
            { name: 'Comoros', code: 'KM', timezones: ['Indian/Comoro'] },
            { name: 'Congo (DRC)', code: 'CD', timezones: ['Africa/Kinshasa', 'Africa/Lubumbashi'] },
            { name: 'Congo (Republic)', code: 'CG', timezones: ['Africa/Brazzaville'] },
            { name: 'Costa Rica', code: 'CR', timezones: ['America/Costa_Rica'] },
            { name: 'Croatia', code: 'HR', timezones: ['Europe/Zagreb'] },
            { name: 'Cuba', code: 'CU', timezones: ['America/Havana'] },
            { name: 'Cyprus', code: 'CY', timezones: ['Asia/Nicosia'] },
            { name: 'Czech Republic', code: 'CZ', timezones: ['Europe/Prague'] },
            { name: 'Denmark', code: 'DK', timezones: ['Europe/Copenhagen'] },
            { name: 'Djibouti', code: 'DJ', timezones: ['Africa/Djibouti'] },
            { name: 'Dominican Republic', code: 'DO', timezones: ['America/Santo_Domingo'] },
            { name: 'Ecuador', code: 'EC', timezones: ['America/Guayaquil', 'Pacific/Galapagos'] },
            { name: 'Egypt', code: 'EG', timezones: ['Africa/Cairo'] },
            { name: 'El Salvador', code: 'SV', timezones: ['America/El_Salvador'] },
            { name: 'Equatorial Guinea', code: 'GQ', timezones: ['Africa/Malabo'] },
            { name: 'Eritrea', code: 'ER', timezones: ['Africa/Asmara'] },
            { name: 'Estonia', code: 'EE', timezones: ['Europe/Tallinn'] },
            { name: 'Eswatini', code: 'SZ', timezones: ['Africa/Mbabane'] },
            { name: 'Ethiopia', code: 'ET', timezones: ['Africa/Addis_Ababa'] },
            { name: 'Fiji', code: 'FJ', timezones: ['Pacific/Fiji'] },
            { name: 'Finland', code: 'FI', timezones: ['Europe/Helsinki'] },
            { name: 'France', code: 'FR', timezones: ['Europe/Paris'] },
            { name: 'Gabon', code: 'GA', timezones: ['Africa/Libreville'] },
            { name: 'Gambia', code: 'GM', timezones: ['Africa/Banjul'] },
            { name: 'Georgia', code: 'GE', timezones: ['Asia/Tbilisi'] },
            { name: 'Germany', code: 'DE', timezones: ['Europe/Berlin'] },
            { name: 'Ghana', code: 'GH', timezones: ['Africa/Accra'] },
            { name: 'Greece', code: 'GR', timezones: ['Europe/Athens'] },
            { name: 'Grenada', code: 'GD', timezones: ['America/Grenada'] },
            { name: 'Guatemala', code: 'GT', timezones: ['America/Guatemala'] },
            { name: 'Guinea', code: 'GN', timezones: ['Africa/Conakry'] },
            { name: 'Guinea-Bissau', code: 'GW', timezones: ['Africa/Bissau'] },
            { name: 'Guyana', code: 'GY', timezones: ['America/Guyana'] },
            { name: 'Haiti', code: 'HT', timezones: ['America/Port-au-Prince'] },
            { name: 'Honduras', code: 'HN', timezones: ['America/Tegucigalpa'] },
            { name: 'Hong Kong', code: 'HK', timezones: ['Asia/Hong_Kong'] },
            { name: 'Hungary', code: 'HU', timezones: ['Europe/Budapest'] },
            { name: 'Iceland', code: 'IS', timezones: ['Atlantic/Reykjavik'] },
            { name: 'India', code: 'IN', timezones: ['Asia/Kolkata'] },
            { name: 'Indonesia', code: 'ID', timezones: ['Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'] },
            { name: 'Iran', code: 'IR', timezones: ['Asia/Tehran'] },
            { name: 'Iraq', code: 'IQ', timezones: ['Asia/Baghdad'] },
            { name: 'Ireland', code: 'IE', timezones: ['Europe/Dublin'] },
            { name: 'Israel', code: 'IL', timezones: ['Asia/Jerusalem'] },
            { name: 'Italy', code: 'IT', timezones: ['Europe/Rome'] },
            { name: 'Ivory Coast', code: 'CI', timezones: ['Africa/Abidjan'] },
            { name: 'Jamaica', code: 'JM', timezones: ['America/Jamaica'] },
            { name: 'Japan', code: 'JP', timezones: ['Asia/Tokyo'] },
            { name: 'Jordan', code: 'JO', timezones: ['Asia/Amman'] },
            { name: 'Kazakhstan', code: 'KZ', timezones: ['Asia/Almaty', 'Asia/Aqtau', 'Asia/Aqtobe'] },
            { name: 'Kenya', code: 'KE', timezones: ['Africa/Nairobi'] },
            { name: 'Kiribati', code: 'KI', timezones: ['Pacific/Tarawa', 'Pacific/Enderbury', 'Pacific/Kiritimati'] },
            { name: 'Kosovo', code: 'XK', timezones: ['Europe/Belgrade'] },
            { name: 'Kuwait', code: 'KW', timezones: ['Asia/Kuwait'] },
            { name: 'Kyrgyzstan', code: 'KG', timezones: ['Asia/Bishkek'] },
            { name: 'Laos', code: 'LA', timezones: ['Asia/Vientiane'] },
            { name: 'Latvia', code: 'LV', timezones: ['Europe/Riga'] },
            { name: 'Lebanon', code: 'LB', timezones: ['Asia/Beirut'] },
            { name: 'Lesotho', code: 'LS', timezones: ['Africa/Maseru'] },
            { name: 'Liberia', code: 'LR', timezones: ['Africa/Monrovia'] },
            { name: 'Libya', code: 'LY', timezones: ['Africa/Tripoli'] },
            { name: 'Liechtenstein', code: 'LI', timezones: ['Europe/Vaduz'] },
            { name: 'Lithuania', code: 'LT', timezones: ['Europe/Vilnius'] },
            { name: 'Luxembourg', code: 'LU', timezones: ['Europe/Luxembourg'] },
            { name: 'Macau', code: 'MO', timezones: ['Asia/Macau'] },
            { name: 'Madagascar', code: 'MG', timezones: ['Indian/Antananarivo'] },
            { name: 'Malawi', code: 'MW', timezones: ['Africa/Blantyre'] },
            { name: 'Malaysia', code: 'MY', timezones: ['Asia/Kuala_Lumpur', 'Asia/Kuching'] },
            { name: 'Maldives', code: 'MV', timezones: ['Indian/Maldives'] },
            { name: 'Mali', code: 'ML', timezones: ['Africa/Bamako'] },
            { name: 'Malta', code: 'MT', timezones: ['Europe/Malta'] },
            { name: 'Marshall Islands', code: 'MH', timezones: ['Pacific/Majuro'] },
            { name: 'Mauritania', code: 'MR', timezones: ['Africa/Nouakchott'] },
            { name: 'Mauritius', code: 'MU', timezones: ['Indian/Mauritius'] },
            { name: 'Mexico', code: 'MX', timezones: ['America/Mexico_City', 'America/Cancun', 'America/Monterrey', 'America/Tijuana', 'America/Chihuahua', 'America/Hermosillo'] },
            { name: 'Micronesia', code: 'FM', timezones: ['Pacific/Pohnpei', 'Pacific/Chuuk', 'Pacific/Kosrae'] },
            { name: 'Moldova', code: 'MD', timezones: ['Europe/Chisinau'] },
            { name: 'Monaco', code: 'MC', timezones: ['Europe/Monaco'] },
            { name: 'Mongolia', code: 'MN', timezones: ['Asia/Ulaanbaatar', 'Asia/Hovd'] },
            { name: 'Montenegro', code: 'ME', timezones: ['Europe/Podgorica'] },
            { name: 'Morocco', code: 'MA', timezones: ['Africa/Casablanca'] },
            { name: 'Mozambique', code: 'MZ', timezones: ['Africa/Maputo'] },
            { name: 'Myanmar', code: 'MM', timezones: ['Asia/Rangoon'] },
            { name: 'Namibia', code: 'NA', timezones: ['Africa/Windhoek'] },
            { name: 'Nauru', code: 'NR', timezones: ['Pacific/Nauru'] },
            { name: 'Nepal', code: 'NP', timezones: ['Asia/Kathmandu'] },
            { name: 'Netherlands', code: 'NL', timezones: ['Europe/Amsterdam'] },
            { name: 'New Zealand', code: 'NZ', timezones: ['Pacific/Auckland', 'Pacific/Chatham'] },
            { name: 'Nicaragua', code: 'NI', timezones: ['America/Managua'] },
            { name: 'Niger', code: 'NE', timezones: ['Africa/Niamey'] },
            { name: 'Nigeria', code: 'NG', timezones: ['Africa/Lagos'] },
            { name: 'North Korea', code: 'KP', timezones: ['Asia/Pyongyang'] },
            { name: 'North Macedonia', code: 'MK', timezones: ['Europe/Skopje'] },
            { name: 'Norway', code: 'NO', timezones: ['Europe/Oslo'] },
            { name: 'Oman', code: 'OM', timezones: ['Asia/Muscat'] },
            { name: 'Pakistan', code: 'PK', timezones: ['Asia/Karachi'] },
            { name: 'Palau', code: 'PW', timezones: ['Pacific/Palau'] },
            { name: 'Palestine', code: 'PS', timezones: ['Asia/Gaza', 'Asia/Hebron'] },
            { name: 'Panama', code: 'PA', timezones: ['America/Panama'] },
            { name: 'Papua New Guinea', code: 'PG', timezones: ['Pacific/Port_Moresby'] },
            { name: 'Paraguay', code: 'PY', timezones: ['America/Asuncion'] },
            { name: 'Peru', code: 'PE', timezones: ['America/Lima'] },
            { name: 'Philippines', code: 'PH', timezones: ['Asia/Manila'] },
            { name: 'Poland', code: 'PL', timezones: ['Europe/Warsaw'] },
            { name: 'Portugal', code: 'PT', timezones: ['Europe/Lisbon', 'Atlantic/Azores', 'Atlantic/Madeira'] },
            { name: 'Qatar', code: 'QA', timezones: ['Asia/Qatar'] },
            { name: 'Romania', code: 'RO', timezones: ['Europe/Bucharest'] },
            { name: 'Russia', code: 'RU', timezones: ['Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Yakutsk', 'Asia/Vladivostok', 'Asia/Magadan', 'Asia/Kamchatka'] },
            { name: 'Rwanda', code: 'RW', timezones: ['Africa/Kigali'] },
            { name: 'Saint Kitts and Nevis', code: 'KN', timezones: ['America/St_Kitts'] },
            { name: 'Saint Lucia', code: 'LC', timezones: ['America/St_Lucia'] },
            { name: 'Saint Vincent and the Grenadines', code: 'VC', timezones: ['America/St_Vincent'] },
            { name: 'Samoa', code: 'WS', timezones: ['Pacific/Apia'] },
            { name: 'San Marino', code: 'SM', timezones: ['Europe/San_Marino'] },
            { name: 'Sao Tome and Principe', code: 'ST', timezones: ['Africa/Sao_Tome'] },
            { name: 'Saudi Arabia', code: 'SA', timezones: ['Asia/Riyadh'] },
            { name: 'Senegal', code: 'SN', timezones: ['Africa/Dakar'] },
            { name: 'Serbia', code: 'RS', timezones: ['Europe/Belgrade'] },
            { name: 'Seychelles', code: 'SC', timezones: ['Indian/Mahe'] },
            { name: 'Sierra Leone', code: 'SL', timezones: ['Africa/Freetown'] },
            { name: 'Singapore', code: 'SG', timezones: ['Asia/Singapore'] },
            { name: 'Slovakia', code: 'SK', timezones: ['Europe/Bratislava'] },
            { name: 'Slovenia', code: 'SI', timezones: ['Europe/Ljubljana'] },
            { name: 'Solomon Islands', code: 'SB', timezones: ['Pacific/Guadalcanal'] },
            { name: 'Somalia', code: 'SO', timezones: ['Africa/Mogadishu'] },
            { name: 'South Africa', code: 'ZA', timezones: ['Africa/Johannesburg'] },
            { name: 'South Korea', code: 'KR', timezones: ['Asia/Seoul'] },
            { name: 'South Sudan', code: 'SS', timezones: ['Africa/Juba'] },
            { name: 'Spain', code: 'ES', timezones: ['Europe/Madrid', 'Atlantic/Canary'] },
            { name: 'Sri Lanka', code: 'LK', timezones: ['Asia/Colombo'] },
            { name: 'Sudan', code: 'SD', timezones: ['Africa/Khartoum'] },
            { name: 'Suriname', code: 'SR', timezones: ['America/Paramaribo'] },
            { name: 'Sweden', code: 'SE', timezones: ['Europe/Stockholm'] },
            { name: 'Switzerland', code: 'CH', timezones: ['Europe/Zurich'] },
            { name: 'Syria', code: 'SY', timezones: ['Asia/Damascus'] },
            { name: 'Taiwan', code: 'TW', timezones: ['Asia/Taipei'] },
            { name: 'Tajikistan', code: 'TJ', timezones: ['Asia/Dushanbe'] },
            { name: 'Tanzania', code: 'TZ', timezones: ['Africa/Dar_es_Salaam'] },
            { name: 'Thailand', code: 'TH', timezones: ['Asia/Bangkok'] },
            { name: 'Timor-Leste', code: 'TL', timezones: ['Asia/Dili'] },
            { name: 'Togo', code: 'TG', timezones: ['Africa/Lome'] },
            { name: 'Tonga', code: 'TO', timezones: ['Pacific/Tongatapu'] },
            { name: 'Trinidad and Tobago', code: 'TT', timezones: ['America/Port_of_Spain'] },
            { name: 'Tunisia', code: 'TN', timezones: ['Africa/Tunis'] },
            { name: 'Turkey', code: 'TR', timezones: ['Europe/Istanbul'] },
            { name: 'Turkmenistan', code: 'TM', timezones: ['Asia/Ashgabat'] },
            { name: 'Tuvalu', code: 'TV', timezones: ['Pacific/Funafuti'] },
            { name: 'Uganda', code: 'UG', timezones: ['Africa/Kampala'] },
            { name: 'Ukraine', code: 'UA', timezones: ['Europe/Kiev', 'Europe/Uzhgorod', 'Europe/Zaporozhye'] },
            { name: 'United Arab Emirates', code: 'AE', timezones: ['Asia/Dubai'] },
            { name: 'United Kingdom', code: 'GB', timezones: ['Europe/London'] },
            { name: 'United States', code: 'US', timezones: ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'America/Phoenix'] },
            { name: 'Uruguay', code: 'UY', timezones: ['America/Montevideo'] },
            { name: 'Uzbekistan', code: 'UZ', timezones: ['Asia/Tashkent', 'Asia/Samarkand'] },
            { name: 'Vanuatu', code: 'VU', timezones: ['Pacific/Efate'] },
            { name: 'Vatican City', code: 'VA', timezones: ['Europe/Vatican'] },
            { name: 'Venezuela', code: 'VE', timezones: ['America/Caracas'] },
            { name: 'Vietnam', code: 'VN', timezones: ['Asia/Ho_Chi_Minh'] },
            { name: 'Yemen', code: 'YE', timezones: ['Asia/Aden'] },
            { name: 'Zambia', code: 'ZM', timezones: ['Africa/Lusaka'] },
            { name: 'Zimbabwe', code: 'ZW', timezones: ['Africa/Harare'] },
        ];

        const selectedCountryData = countries.find(c => c.name === country);

        return (
            <div className="relative flex h-screen flex-col items-center justify-center bg-[linear-gradient(to_bottom_right,#03045e,#023e8a,#0077b6)] px-4 font-sans text-slate-100 overflow-hidden">
                <div className="w-full max-w-xl space-y-8">
                    <div className="text-center space-y-4">
                        <h1 className="text-5xl font-bold text-white font-['Caveat']">Your Location</h1>
                        <p className="text-blue-100/70 text-lg">Help us show you the right times for your meetings</p>
                    </div>

                    <div className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-md p-8 shadow-2xl space-y-6">
                        <div>
                            <label className="block text-sm font-semibold text-blue-100 mb-3">Country</label>
                            <div className="relative">
                                <span className="absolute left-4 top-3.5 text-white/40">
                                    <Globe className="h-5 w-5" />
                                </span>
                                <select
                                    value={country}
                                    onChange={(e) => {
                                        setCountry(e.target.value);
                                        setTimezone('');
                                    }}
                                    className="h-14 w-full rounded-2xl bg-black/20 border border-white/10 pl-14 pr-4 text-lg text-white focus:outline-none focus:ring-2 focus:ring-blue-400/50 focus:border-transparent transition-all appearance-none cursor-pointer"
                                >
                                    <option value="" className="bg-slate-800">Select your country</option>
                                    {countries.map(c => (
                                        <option key={c.code} value={c.name} className="bg-slate-800">{c.name}</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {country && selectedCountryData && (
                            <div>
                                <label className="block text-sm font-semibold text-blue-100 mb-3">Timezone</label>
                                <div className="relative">
                                    <span className="absolute left-4 top-4 text-white/40">
                                        <User className="h-6 w-6" />
                                    </span>
                                    <select
                                        value={timezone}
                                        onChange={(e) => setTimezone(e.target.value)}
                                        className="h-14 w-full rounded-2xl bg-black/20 border border-white/10 pl-14 pr-4 text-lg text-white focus:outline-none focus:ring-2 focus:ring-blue-400/50 focus:border-transparent transition-all appearance-none cursor-pointer"
                                    >
                                        <option value="" className="bg-slate-800">Select your timezone</option>
                                        {selectedCountryData.timezones.map(tz => (
                                            <option key={tz} value={tz} className="bg-slate-800">
                                                {tz.replace(/_/g, ' ')}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>
                        )}

                        <div className="bg-purple-500/10 border border-purple-400/20 rounded-xl p-4 mt-6">
                            <div className="flex gap-3">
                                <div className="flex-shrink-0">
                                    <div className="h-8 w-8 rounded-full bg-purple-400/20 flex items-center justify-center">
                                        <Globe className="h-4 w-4 text-purple-300" />
                                    </div>
                                </div>
                                <div className="space-y-1">
                                    <p className="text-sm font-semibold text-purple-100">Why we need this:</p>
                                    <p className="text-xs text-purple-200/70">
                                        We'll use your timezone to display meeting times correctly and schedule calendar events at the right time.
                                    </p>
                                </div>
                            </div>
                        </div>

                        {message && (
                            <div className="bg-red-500/10 border border-red-400/30 rounded-xl p-3 text-sm text-red-200">
                                {message}
                            </div>
                        )}

                        <div className="flex gap-3 mt-8">
                            <button
                                onClick={() => setStep('name')}
                                className="flex-1 rounded-2xl bg-white/10 border border-white/20 py-4 text-center font-semibold text-white hover:bg-white/20 transition-all"
                            >
                                Back
                            </button>
                            <button
                                onClick={handleSaveCountry}
                                disabled={!country.trim() || !timezone.trim()}
                                className="flex-2 rounded-2xl bg-white py-4 px-8 text-center font-bold text-blue-900 shadow-xl shadow-blue-900/20 transition-all hover:bg-blue-50 hover:shadow-2xl disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                            >
                                Next Step
                                <ArrowRight className="h-5 w-5" />
                            </button>
                        </div>


                    </div>
                </div>
            </div>
        );
    }

    // Step 2: Jira Integration
    if (step === 'jira') {
        return (
            <div className="relative flex h-screen flex-col items-center justify-center bg-[linear-gradient(to_bottom_right,#03045e,#023e8a,#0077b6)] px-4 font-sans text-slate-100 overflow-hidden">
                <div className="w-full max-w-xl space-y-8">
                    <div className="text-center space-y-4">
                        <h1 className="text-5xl font-bold text-white font-['Caveat']">Jira Integration</h1>
                        <p className="text-blue-100/70 text-lg">Connect your Jira workspace to automate task creation</p>
                    </div>

                    <div className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-md p-8 shadow-2xl space-y-6">
                        <div>
                            <div className="flex items-center justify-between mb-3">
                                <label className="block text-sm font-semibold text-blue-100">Jira Domain</label>
                                <a
                                    href="https://support.atlassian.com/organization-administration/docs/manage-an-organization-with-a-domain/"
                                    onClick={(e) => {
                                        e.preventDefault();
                                        const url = 'https://support.atlassian.com/organization-administration/docs/manage-an-organization-with-a-domain/';
                                        if (ipcRendererRef.current) {
                                            ipcRendererRef.current.send('open-external-url', url);
                                        } else {
                                            window.open(url, '_blank');
                                        }
                                    }}
                                    className="text-xs text-blue-200 hover:text-blue-100 flex items-center gap-1 transition-colors"
                                >
                                    <span>Find my domain</span>
                                    <ExternalLink className="h-3 w-3" />
                                </a>
                            </div>
                            <div className="relative">
                                <span className="absolute left-4 top-4 text-white/40">
                                    <Server className="h-6 w-6" />
                                </span>
                                <input
                                    type="text"
                                    value={jiraDomain}
                                    onChange={(e) => setJiraDomain(e.target.value)}
                                    placeholder="your-domain.atlassian.net"
                                    className="h-14 w-full rounded-2xl bg-black/20 pl-14 pr-4 text-lg text-white placeholder-white/20 focus:outline-none focus:ring-2 focus:ring-blue-400/50 transition-all"
                                />
                            </div>
                        </div>

                        <div>
                            <div className="flex items-center justify-between mb-3">
                                <label className="block text-sm font-semibold text-blue-100">Account Email</label>
                                <a
                                    href="https://id.atlassian.com/manage-profile/profile-and-visibility"
                                    onClick={(e) => {
                                        e.preventDefault();
                                        const url = 'https://id.atlassian.com/manage-profile/profile-and-visibility';
                                        if (ipcRendererRef.current) {
                                            ipcRendererRef.current.send('open-external-url', url);
                                        } else {
                                            window.open(url, '_blank');
                                        }
                                    }}
                                    className="text-xs text-blue-200 hover:text-blue-100 flex items-center gap-1 transition-colors"
                                >
                                    <span>Manage profile</span>
                                    <ExternalLink className="h-3 w-3" />
                                </a>
                            </div>
                            <div className="relative">
                                <span className="absolute left-4 top-4 text-white/40">
                                    <User className="h-6 w-6" />
                                </span>
                                <input
                                    type="email"
                                    value={jiraEmail}
                                    onChange={(e) => setJiraEmail(e.target.value)}
                                    placeholder="your.email@company.com"
                                    className="h-14 w-full rounded-2xl bg-black/20 pl-14 pr-4 text-lg text-white placeholder-white/20 focus:outline-none focus:ring-2 focus:ring-blue-400/50 transition-all"
                                />
                            </div>
                        </div>

                        <div>
                            <div className="flex items-center justify-between mb-3">
                                <label className="block text-sm font-semibold text-blue-100">API Token</label>
                                <a
                                    href="https://id.atlassian.com/manage-profile/security/api-tokens"
                                    onClick={(e) => {
                                        e.preventDefault();
                                        const url = 'https://id.atlassian.com/manage-profile/security/api-tokens';
                                        if (ipcRendererRef.current) {
                                            ipcRendererRef.current.send('open-external-url', url);
                                        } else {
                                            window.open(url, '_blank');
                                        }
                                    }}
                                    className="text-xs text-blue-200 hover:text-blue-100 flex items-center gap-1 transition-colors"
                                >
                                    <span>Create token</span>
                                    <ExternalLink className="h-3 w-3" />
                                </a>
                            </div>
                            <div className="relative">
                                <span className="absolute left-4 top-4 text-white/40">
                                    <Key className="h-6 w-6" />
                                </span>
                                <input
                                    type="password"
                                    value={jiraKey}
                                    onChange={(e) => setJiraKey(e.target.value)}
                                    placeholder="Enter your Jira API token"
                                    className="h-14 w-full rounded-2xl bg-black/20 pl-14 pr-4 text-lg text-white placeholder-white/20 focus:outline-none focus:ring-2 focus:ring-blue-400/50 transition-all"
                                />
                            </div>
                        </div>

                        {message && (
                            <div className="bg-red-500/10 border border-red-400/30 rounded-xl p-3 text-sm text-red-200">
                                {message}
                            </div>
                        )}

                        <div className="flex gap-3 mt-8">
                            <button
                                onClick={() => setStep('country')}
                                className="flex-1 rounded-2xl bg-white/10 border border-white/20 py-4 text-center font-semibold text-white hover:bg-white/20 transition-all"
                            >
                                Back
                            </button>
                            <button
                                onClick={handleSaveJira}
                                disabled={!jiraDomain.trim() || !jiraKey.trim()}
                                className="flex-2 rounded-2xl bg-white py-4 px-8 text-center font-bold text-blue-900 shadow-xl shadow-blue-900/20 transition-all hover:bg-blue-50 hover:shadow-2xl disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                            >
                                Next Step
                                <ArrowRight className="h-5 w-5" />
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    // Step 3: Google Calendar Integration
    if (step === 'google') {
        const handleConnectGoogle = async () => {
            const ipcRenderer = ipcRendererRef.current;
            if (!ipcRenderer) {
                setMessage("Cannot connect in browser mode. Please use the desktop app.");
                return;
            }

            setLoading(true);
            setMessage('Opening browser for authentication...');

            try {
                const result = await ipcRenderer.invoke('calendar-authenticate');
                if (result.success) {
                    // Save a flag indicating we are connected. 
                    const newConfig = {
                        ...userConfig,
                        googleCalendarApiKey: "CONNECTED_VIA_OAUTH"
                    };
                    setUserConfig(newConfig);

                    if (ipcRendererRef.current) {
                        ipcRendererRef.current.send('onboarding-complete', {
                            googleCalendarApiKey: "CONNECTED_VIA_OAUTH"
                        });
                    }

                    setMessage("Successfully connected!");

                    // Delay slightly to show success message before moving on
                    schedule(() => finishOnboarding(), 1000);
                } else {
                    setMessage(`Connection failed: ${result.error}`);
                    if (result.error && result.error.includes("GOOGLE_CLIENT_ID")) {
                        setGoogleKey("");
                    }
                }
            } catch (e) {
                console.error("Calendar auth error:", e);
                setMessage(`Error: ${e.message}`);
            } finally {
                setLoading(false);
            }
        };

        return (
            <div className="relative flex h-screen flex-col items-center justify-center bg-[linear-gradient(to_bottom_right,#03045e,#023e8a,#0077b6)] px-4 font-sans text-slate-100 overflow-hidden">
                <div className="w-full max-w-xl space-y-8">
                    <div className="text-center space-y-4">
                        <h1 className="text-5xl font-bold text-white font-['Caveat']">Google Calendar</h1>
                        <p className="text-blue-100/70 text-lg">Connect your calendar to auto-create events from meetings</p>
                    </div>

                    <div className="rounded-3xl border border-white/10 bg-white/5 backdrop-blur-md p-8 shadow-2xl space-y-6">
                        <div className="flex flex-col items-center justify-center py-8 space-y-6">
                            <div className="h-20 w-20 rounded-full bg-white flex items-center justify-center shadow-lg">
                                <img src="https://upload.wikimedia.org/wikipedia/commons/a/a5/Google_Calendar_icon_%282020%29.svg" alt="Google Calendar" className="h-12 w-12" />
                            </div>

                            <p className="text-center text-blue-100/80 max-w-sm">
                                MeetJot will open your browser to securely connect with your Google account. No API keys required.
                            </p>

                            <button
                                onClick={handleConnectGoogle}
                                disabled={loading}
                                className="group relative flex items-center gap-3 rounded-2xl bg-white px-8 py-4 font-bold text-blue-900 shadow-xl transition-all hover:bg-blue-50 hover:shadow-2xl hover:-translate-y-0.5 disabled:opacity-70 disabled:hover:translate-y-0"
                            >
                                {loading ? (
                                    <div className="h-5 w-5 animate-spin rounded-full border-2 border-blue-900/30 border-t-blue-900"></div>
                                ) : (
                                    <svg className="h-5 w-5" viewBox="0 0 48 48">
                                        <title>Google Logo</title>
                                        <clipPath id="g">
                                            <path d="M44.5 20H24v8.5h11.8C34.7 33.9 30.1 37 24 37c-7.2 0-13-5.8-13-13s5.8-13 13-13c3.1 0 5.9 1.1 8.1 2.9l6.4-6.4C34.6 4.1 29.6 2 24 2 11.8 2 2 11.8 2 24s9.8 22 22 22c11 0 21-8 21-22 0-1.3-.2-2.7-.5-4z" />
                                        </clipPath>
                                        <g className="colors" clipPath="url(#g)">
                                            <path fill="#FBBC05" d="M0 37V11l17 13z" />
                                            <path fill="#EA4335" d="M0 11l17 13 7-6.1L48 14V0H0z" />
                                            <path fill="#34A853" d="M0 37l30-23 7.9 1L48 0v48H0z" />
                                            <path fill="#4285F4" d="M48 48L17 24l-4-3 35-10z" />
                                        </g>
                                    </svg>
                                )}
                                <span>{loading ? 'Connecting...' : 'Connect Google Calendar'}</span>
                            </button>
                        </div>

                        {message && (
                            <div className={`border rounded-xl p-3 text-center text-sm ${message.includes('Success')
                                ? 'bg-green-500/10 border-green-400/30 text-green-200'
                                : 'bg-red-500/10 border-red-400/30 text-red-200'
                                }`}>
                                {message}
                            </div>
                        )}

                        <div className="flex gap-3 mt-4">
                            <button
                                onClick={() => setStep('jira')}
                                className="flex-1 rounded-2xl bg-white/10 border border-white/20 py-4 text-center font-semibold text-white hover:bg-white/20 transition-all"
                            >
                                Back
                            </button>
                            <button
                                onClick={finishOnboarding}
                                className="flex-1 rounded-2xl bg-transparent border border-white/10 py-4 text-center font-medium text-white/40 hover:text-white/80 hover:bg-white/5 transition-all"
                            >
                                Skip for now
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    // Default: License Step (Offline Licensing)
    return (
        <div className="relative flex h-screen flex-col items-center justify-center bg-[linear-gradient(to_bottom_right,#03045e,#023e8a,#0077b6)] px-4 font-sans text-slate-100 overflow-hidden">

            {/* Full Screen Loader Overlay */}
            {loading && (
                <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/60 backdrop-blur-md animate-in fade-in duration-300">
                    <div className="relative flex h-20 w-20 items-center justify-center">
                        <div className="absolute inset-0 animate-ping rounded-full bg-blue-500 opacity-20"></div>
                        <div className="h-16 w-16 animate-spin rounded-full border-4 border-white/20 border-t-white shadow-2xl"></div>
                    </div>
                    <p className="mt-8 animate-pulse text-lg font-medium text-white tracking-widest">ACTIVATING...</p>
                </div>
            )}

            {/* Top Right Toast Notification */}
            {notification && (
                <div className={`absolute top-6 right-6 z-50 flex items-center gap-3 rounded-2xl px-6 py-4 shadow-xl backdrop-blur-sm transition-all animate-in slide-in-from-right duration-300 ${notification.type === 'success'
                    ? 'bg-green-100 border border-green-200 text-green-800'
                    : 'bg-red-100 border border-red-200 text-red-800'
                    }`}>
                    {notification.type === 'success' ? <CheckCircle2 className="h-6 w-6" /> : <ShieldAlert className="h-6 w-6" />}
                    <span className="font-medium text-lg">{notification.message}</span>
                </div>
            )}

            <div className="w-full max-w-2xl space-y-8">
                <header className="flex flex-col items-center text-center space-y-4">
                    <h1 className="text-7xl font-bold text-white font-['Caveat']">Offline Licensing</h1>
                    <p className="text-blue-100/70 text-lg">Securely activate your offline environment</p>
                </header>

                <div className="space-y-6">
                    {/* System Token Section */}
                    <div className="group rounded-3xl border border-white/10 bg-white/5 p-1 backdrop-blur-md transition-all hover:bg-white/10 hover:shadow-2xl">
                        <div className="flex items-center justify-between px-6 py-3">
                            <label className="text-sm font-semibold text-blue-100/80">System Token</label>
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => {
                                        const portalUrl = 'https://meet-jot.vercel.app/portal';
                                        if (ipcRendererRef.current) {
                                            // main opens MEETJOT_PORTAL_WEB_URL (local testing) or the hosted portal
                                            ipcRendererRef.current.send('open-portal');
                                        } else {
                                            window.open(portalUrl, '_blank');
                                        }
                                    }}
                                    className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white transition-all hover:bg-white/20 hover:text-white"
                                >
                                    <span>Activate License Here</span>
                                    <ExternalLink className="h-3 w-3" />
                                </button>
                                <button onClick={fetchSystemToken} className="rounded-full p-2 text-white/50 hover:bg-white/10 hover:text-white transition-colors" title="Refresh Token">
                                    <RefreshCw className="h-4 w-4" />
                                </button>
                            </div>
                        </div>
                        <div className="relative mx-2 mb-2">
                            <div className="flex w-full items-center justify-between rounded-2xl bg-black/20 px-6 py-5">
                                <span className="font-mono text-xl tracking-[0.2em] text-white/60 select-none">
                                    {formattedSystemToken ? '••••••••••••••••••••••••' : 'Loading...'}
                                </span>
                                <button
                                    onClick={handleCopyToken}
                                    className="ml-4 flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold text-white transition-all hover:bg-white/20 active:scale-95"
                                >
                                    {copied ? <CheckCircle2 className="h-4 w-4 text-green-400" /> : <Copy className="h-4 w-4" />}
                                    {copied ? 'Copied' : 'Copy'}
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Apply License Section */}
                    <div className="group rounded-3xl border border-white/10 bg-white/5 p-1 backdrop-blur-md transition-all hover:bg-white/10 hover:shadow-2xl">
                        <div className="flex items-center justify-between px-6 py-3">
                            <label className="text-sm font-semibold text-blue-100/80">License Key</label>
                        </div>
                        <div className="relative mx-2 mb-2">
                            <div className="flex w-full items-center rounded-2xl bg-black/20 px-6 py-2">
                                <input
                                    type="password"
                                    value={licenseInput}
                                    onChange={(e) => setLicenseInput(e.target.value)}
                                    placeholder="Paste your license key here..."
                                    className="h-[3.5rem] w-full bg-transparent font-mono text-lg text-white placeholder-white/20 focus:outline-none"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Expired / inactive notice */}
                    {effectiveGate && !effectiveGate.entitled && effectiveGate.reason !== 'not_activated' && (
                        <div className="rounded-2xl border border-amber-300/40 bg-amber-500/10 px-6 py-4 text-sm text-amber-100">
                            {effectiveGate.reason === 'expired'
                                ? 'Your license has expired. Apply a renewed license key to resume recording and pushing to Jira/Calendar.'
                                : effectiveGate.reason === 'service_unavailable'
                                    ? 'The local license service is not responding. Try again in a moment.'
                                    : 'Your license could not be validated on this device. Re-apply your license key.'}
                        </div>
                    )}

                    {/* Action Button */}
                    <div className="flex justify-center gap-3 pt-4">
                        {onboardingDone && (
                            <button
                                onClick={() => setStep('dashboard')}
                                className="flex items-center gap-2 rounded-2xl border border-white/20 bg-white/10 px-6 py-4 font-semibold text-white transition-all hover:bg-white/20"
                            >
                                <ArrowLeft className="h-5 w-5" /> View past meetings
                            </button>
                        )}
                        <button
                            onClick={submitLicense}
                            disabled={loading}
                            className="w-auto rounded-2xl bg-white px-12 py-4 text-center font-bold text-blue-900 shadow-xl shadow-blue-900/20 transition-all hover:bg-blue-50 hover:shadow-2xl hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-70 disabled:hover:translate-y-0"
                        >
                            Activate License
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
