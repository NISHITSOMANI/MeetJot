import { useEffect, useState } from 'react';
import { API_BASE } from '../utils/constants';

const inputStyle = {
    width: '100%',
    padding: 'var(--space-3) var(--space-4)',
    border: '1px solid var(--border-strong)',
    borderRadius: '12px',
    fontSize: '1rem',
    transition: 'border-color 0.2s',
    background: 'var(--bg-primary)',
    color: 'var(--text-primary)',
};

const labelStyle = { display: 'block', marginBottom: 'var(--space-2)', fontWeight: '500', color: 'var(--text-primary)' };

const linkButtonStyle = {
    background: 'none',
    border: 'none',
    color: 'var(--primary)',
    fontWeight: '500',
    cursor: 'pointer',
    fontSize: '0.9375rem',
    padding: 0,
};

function focusOn(e) { e.target.style.borderColor = 'var(--primary)'; }
function focusOff(e) { e.target.style.borderColor = 'var(--border-strong)'; }

function friendlyError(detail) {
    const [code, value] = String(detail || '').split(':');
    switch (code) {
        case 'email_not_configured':
            return 'Password reset by email is not set up on this server yet. Please contact support.';
        case 'email_send_failed':
            return 'We could not send the email right now. Please try again in a minute.';
        case 'please_wait':
            return `Please wait ${value || 'a few'} seconds before requesting another code.`;
        case 'invalid_code':
            return `That code is not correct. ${value} attempt${value === '1' ? '' : 's'} left.`;
        case 'too_many_attempts':
            return 'Too many wrong attempts. Request a new code.';
        case 'invalid_or_expired_code':
            return 'This code is invalid or has expired. Request a new code.';
        default:
            if (Array.isArray(detail)) return 'Please check the form and try again.';
            return detail || 'Something went wrong. Please try again.';
    }
}

export default function ForgotPassword({ initialEmail = '', onBack, onAuthenticated }) {
    const [step, setStep] = useState('email'); // 'email' | 'code'
    const [email, setEmail] = useState(initialEmail);
    const [code, setCode] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [error, setError] = useState('');
    const [info, setInfo] = useState('');
    const [loading, setLoading] = useState(false);
    const [cooldown, setCooldown] = useState(0);

    useEffect(() => {
        if (cooldown <= 0) return undefined;
        const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
        return () => clearTimeout(t);
    }, [cooldown]);

    async function requestCode() {
        setError('');
        setInfo('');
        setLoading(true);
        try {
            const response = await fetch(`${API_BASE}/auth/forgot-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email }),
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                const detail = body.detail;
                if (String(detail || '').startsWith('please_wait')) {
                    setCooldown(Number(String(detail).split(':')[1]) || 60);
                }
                setError(friendlyError(detail));
                return;
            }
            setCooldown(body.resend_after_seconds || 60);
            setStep('code');
            setCode('');
            const minutes = Math.round((body.expires_in_seconds || 900) / 60);
            setInfo(`If an account exists for ${email}, a 6-digit code has been sent. It expires in ${minutes} minutes.`);
        } catch (err) {
            console.error(err);
            setError('Request failed. Please check your connection.');
        } finally {
            setLoading(false);
        }
    }

    async function submitReset(event) {
        event.preventDefault();
        setError('');
        if (newPassword !== confirmPassword) {
            setError('The passwords do not match.');
            return;
        }
        setLoading(true);
        try {
            const response = await fetch(`${API_BASE}/auth/reset-password`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, code, new_password: newPassword }),
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                setError(friendlyError(body.detail));
                return;
            }
            onAuthenticated(body.token);
        } catch (err) {
            console.error(err);
            setError('Request failed. Please check your connection.');
        } finally {
            setLoading(false);
        }
    }

    const errorBox = error && (
        <div style={{
            padding: 'var(--space-3) var(--space-4)',
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: '8px',
            color: '#DC2626',
            fontSize: '0.9375rem',
        }}>
            {error}
        </div>
    );

    const infoBox = info && (
        <div style={{
            padding: 'var(--space-3) var(--space-4)',
            background: 'rgba(59, 130, 246, 0.1)',
            border: '1px solid rgba(59, 130, 246, 0.3)',
            borderRadius: '8px',
            color: 'var(--text-primary)',
            fontSize: '0.9375rem',
        }}>
            {info}
        </div>
    );

    return (
        <div style={{ maxWidth: '450px', margin: '0 auto' }}>
            <div style={{ textAlign: 'center', marginBottom: 'var(--space-8)' }}>
                <h2 style={{ marginBottom: 'var(--space-3)' }}>Reset Password</h2>
                <p style={{ color: 'var(--text-secondary)' }}>
                    {step === 'email'
                        ? 'Enter your account email and we will send you a 6-digit code.'
                        : 'Enter the code from your email and choose a new password.'}
                </p>
            </div>

            {step === 'email' ? (
                <form
                    onSubmit={(e) => { e.preventDefault(); requestCode(); }}
                    style={{ display: 'grid', gap: 'var(--space-4)' }}
                >
                    <div>
                        <label style={labelStyle}>Email Address</label>
                        <input
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            required
                            autoFocus
                            style={inputStyle}
                            onFocus={focusOn}
                            onBlur={focusOff}
                        />
                    </div>
                    {errorBox}
                    <button
                        type="submit"
                        className="btn-primary"
                        disabled={loading || cooldown > 0}
                        style={{ width: '100%', opacity: loading || cooldown > 0 ? 0.6 : 1, cursor: loading || cooldown > 0 ? 'not-allowed' : 'pointer' }}
                    >
                        {loading ? 'Sending...' : cooldown > 0 ? `Send code (${cooldown}s)` : 'Send code'}
                    </button>
                </form>
            ) : (
                <form onSubmit={submitReset} style={{ display: 'grid', gap: 'var(--space-4)' }}>
                    {infoBox}
                    <div>
                        <label style={labelStyle}>6-digit code</label>
                        <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            value={code}
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            required
                            pattern="\d{6}"
                            autoFocus
                            placeholder="123456"
                            style={{ ...inputStyle, letterSpacing: '0.5em', fontSize: '1.25rem', textAlign: 'center' }}
                            onFocus={focusOn}
                            onBlur={focusOff}
                        />
                    </div>
                    <div>
                        <label style={labelStyle}>New password</label>
                        <input
                            type="password"
                            autoComplete="new-password"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            required
                            minLength={6}
                            style={inputStyle}
                            onFocus={focusOn}
                            onBlur={focusOff}
                        />
                        <p style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)', marginTop: 'var(--space-2)' }}>
                            Must be at least 6 characters
                        </p>
                    </div>
                    <div>
                        <label style={labelStyle}>Confirm new password</label>
                        <input
                            type="password"
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            required
                            minLength={6}
                            style={inputStyle}
                            onFocus={focusOn}
                            onBlur={focusOff}
                        />
                    </div>
                    {errorBox}
                    <button
                        type="submit"
                        className="btn-primary"
                        disabled={loading || code.length !== 6}
                        style={{ width: '100%', opacity: loading || code.length !== 6 ? 0.6 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}
                    >
                        {loading ? 'Please wait...' : 'Reset password & sign in'}
                    </button>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9375rem' }}>
                        <button
                            type="button"
                            onClick={() => { setStep('email'); setError(''); setInfo(''); }}
                            style={linkButtonStyle}
                        >
                            Change email
                        </button>
                        <button
                            type="button"
                            onClick={requestCode}
                            disabled={loading || cooldown > 0}
                            style={{ ...linkButtonStyle, opacity: cooldown > 0 ? 0.5 : 1, cursor: cooldown > 0 ? 'not-allowed' : 'pointer' }}
                        >
                            {cooldown > 0 ? `Resend code (${cooldown}s)` : 'Resend code'}
                        </button>
                    </div>
                </form>
            )}

            <div style={{ textAlign: 'center', paddingTop: 'var(--space-6)', marginTop: 'var(--space-4)', borderTop: '1px solid var(--border)' }}>
                <button type="button" onClick={onBack} className="auth-toggle-link" style={linkButtonStyle}>
                    Back to sign in
                </button>
            </div>
        </div>
    );
}
