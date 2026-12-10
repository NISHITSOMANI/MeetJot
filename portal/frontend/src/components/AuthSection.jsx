import { useState, useEffect } from 'react';
import { API_BASE } from '../utils/constants';
import ForgotPassword from './ForgotPassword';

export default function AuthSection({ onAuthenticated }) {
    const [mode, setMode] = useState('login'); // 'login', 'register', 'select-plan'
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [selectedPlan, setSelectedPlan] = useState('monthly');
    const [plans, setPlans] = useState({});
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    // Fetch available plans on mount
    useEffect(() => {
        async function fetchPlans() {
            try {
                const response = await fetch(`${API_BASE}/plans`);
                if (response.ok) {
                    const data = await response.json();
                    setPlans(data.plans || {});
                }
            } catch (err) {
                console.error('Failed to fetch plans:', err);
            }
        }
        fetchPlans();
    }, []);

    async function handleCredentialsSubmit(event) {
        event.preventDefault();
        setError('');

        if (mode === 'login') {
            // Login directly
            await performLogin();
        } else if (mode === 'register') {
            // Move to plan selection
            setMode('select-plan');
        }
    }

    async function performLogin() {
        setLoading(true);
        try {
            const response = await fetch(`${API_BASE}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
            });

            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                setError(body.detail || 'Login failed');
                return;
            }

            const data = await response.json();
            onAuthenticated(data.token);
        } catch (err) {
            setError('Request failed. Please check your connection.');
            console.error(err);
        } finally {
            setLoading(false);
        }
    }

    async function handlePlanSubmit(event) {
        event.preventDefault();
        setError('');
        setLoading(true);

        try {
            const response = await fetch(`${API_BASE}/auth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password, plan_id: selectedPlan }),
            });

            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                setError(body.detail || 'Registration failed');
                return;
            }

            const data = await response.json();
            onAuthenticated(data.token);
        } catch (err) {
            setError('Request failed. Please check your connection.');
            console.error(err);
        } finally {
            setLoading(false);
        }
    }

    if (mode === 'forgot') {
        return (
            <ForgotPassword
                initialEmail={email}
                onBack={() => { setMode('login'); setError(''); setPassword(''); }}
                onAuthenticated={onAuthenticated}
            />
        );
    }

    // Render plan selection step
    if (mode === 'select-plan') {
        return (
            <div style={{ maxWidth: '500px', margin: '0 auto' }}>
                <div style={{ textAlign: 'center', marginBottom: 'var(--space-8)' }}>
                    <h2 style={{ marginBottom: 'var(--space-3)' }}>Choose Your Plan</h2>
                    <p style={{ color: 'var(--text-secondary)' }}>
                        Select a subscription plan to complete your registration
                    </p>
                </div>

                <form onSubmit={handlePlanSubmit} style={{ display: 'grid', gap: 'var(--space-4)' }}>
                    <div>
                        <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
                            {Object.entries(plans).map(([planId, planInfo]) => (
                                <label
                                    key={planId}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 'var(--space-3)',
                                        padding: 'var(--space-4)',
                                        background: selectedPlan === planId ? 'rgba(99, 102, 241, 0.05)' : 'var(--bg-tertiary)',
                                        border: `2px solid ${selectedPlan === planId ? 'var(--primary)' : 'var(--border)'}`,
                                        borderRadius: '12px',
                                        cursor: 'pointer',
                                        transition: 'all 0.2s'
                                    }}
                                >
                                    <input
                                        type="radio"
                                        name="plan"
                                        value={planId}
                                        checked={selectedPlan === planId}
                                        onChange={(e) => setSelectedPlan(e.target.value)}
                                        style={{ accentColor: 'var(--primary)', width: '20px', height: '20px' }}
                                    />
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontWeight: '600', fontSize: '1.125rem', textTransform: 'capitalize', marginBottom: '4px' }}>
                                            {planId.replace('_', ' ')}
                                        </div>
                                        <div style={{ fontSize: '0.9375rem', color: 'var(--text-secondary)' }}>
                                            Valid for {planInfo.duration_display}
                                        </div>
                                    </div>
                                    {selectedPlan === planId && (
                                        <div style={{
                                            padding: 'var(--space-1) var(--space-3)',
                                            background: 'var(--primary)',
                                            color: 'white',
                                            fontSize: '0.75rem',
                                            fontWeight: '600',
                                            borderRadius: '6px'
                                        }}>
                                            SELECTED
                                        </div>
                                    )}
                                </label>
                            ))}
                        </div>
                    </div>

                    {error && (
                        <div style={{
                            padding: 'var(--space-3) var(--space-4)',
                            background: 'rgba(239, 68, 68, 0.1)',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            borderRadius: '8px',
                            color: '#DC2626',
                            fontSize: '0.9375rem'
                        }}>
                            {error}
                        </div>
                    )}

                    <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
                        <button
                            type="button"
                            onClick={() => {
                                setMode('register');
                                setError('');
                            }}
                            style={{
                                flex: 1,
                                padding: 'var(--space-3) var(--space-4)',
                                border: '1px solid var(--border-strong)',
                                borderRadius: '12px',
                                background: 'transparent',
                                color: 'var(--text-primary)',
                                fontWeight: '500',
                                cursor: 'pointer',
                                fontSize: '1rem'
                            }}
                        >
                            Back
                        </button>
                        <button
                            type="submit"
                            className="btn-primary"
                            disabled={loading}
                            style={{
                                flex: 2,
                                opacity: loading ? 0.6 : 1,
                                cursor: loading ? 'not-allowed' : 'pointer'
                            }}
                        >
                            {loading ? 'Creating Account...' : 'Complete Registration'}
                        </button>
                    </div>
                </form>
            </div>
        );
    }

    // Render login/register credentials step
    return (
        <div style={{ maxWidth: '450px', margin: '0 auto' }}>
            <div style={{ textAlign: 'center', marginBottom: 'var(--space-8)' }}>
                <h2 style={{ marginBottom: 'var(--space-3)' }}>
                    {mode === 'register' ? 'Create Account' : 'Welcome Back'}
                </h2>
                <p style={{ color: 'var(--text-secondary)' }}>
                    {mode === 'register'
                        ? 'Enter your email and password to get started'
                        : 'Sign in to access the licensing portal and manage your devices.'}
                </p>
            </div>

            <form onSubmit={handleCredentialsSubmit} style={{ display: 'grid', gap: 'var(--space-4)' }}>
                <div>
                    <label style={{ display: 'block', marginBottom: 'var(--space-2)', fontWeight: '500', color: 'var(--text-primary)' }}>
                        Email Address
                    </label>
                    <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                        style={{
                            width: '100%',
                            padding: 'var(--space-3) var(--space-4)',
                            border: '1px solid var(--border-strong)',
                            borderRadius: '12px',
                            fontSize: '1rem',
                            transition: 'border-color 0.2s',
                            background: 'var(--bg-primary)',
                            color: 'var(--text-primary)'
                        }}
                        onFocus={(e) => e.target.style.borderColor = 'var(--primary)'}
                        onBlur={(e) => e.target.style.borderColor = 'var(--border-strong)'}
                    />
                </div>

                <div>
                    <label style={{ display: 'block', marginBottom: 'var(--space-2)', fontWeight: '500', color: 'var(--text-primary)' }}>
                        Password
                    </label>
                    <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        minLength={6}
                        style={{
                            width: '100%',
                            padding: 'var(--space-3) var(--space-4)',
                            border: '1px solid var(--border-strong)',
                            borderRadius: '12px',
                            fontSize: '1rem',
                            transition: 'border-color 0.2s',
                            background: 'var(--bg-primary)',
                            color: 'var(--text-primary)'
                        }}
                        onFocus={(e) => e.target.style.borderColor = 'var(--primary)'}
                        onBlur={(e) => e.target.style.borderColor = 'var(--border-strong)'}
                    />
                    {mode === 'register' && (
                        <p style={{ fontSize: '0.875rem', color: 'var(--text-tertiary)', marginTop: 'var(--space-2)' }}>
                            Must be at least 6 characters
                        </p>
                    )}
                    {mode === 'login' && (
                        <div style={{ textAlign: 'right', marginTop: 'var(--space-2)' }}>
                            <button
                                type="button"
                                onClick={() => { setMode('forgot'); setError(''); }}
                                style={{
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    color: 'var(--primary)',
                                    fontWeight: '500',
                                    cursor: 'pointer',
                                    fontSize: '0.875rem'
                                }}
                            >
                                Forgot password?
                            </button>
                        </div>
                    )}
                </div>

                {error && (
                    <div style={{
                        padding: 'var(--space-3) var(--space-4)',
                        background: 'rgba(239, 68, 68, 0.1)',
                        border: '1px solid rgba(239, 68, 68, 0.3)',
                        borderRadius: '8px',
                        color: '#DC2626',
                        fontSize: '0.9375rem'
                    }}>
                        {error}
                    </div>
                )}

                <button
                    type="submit"
                    className="btn-primary"
                    disabled={loading}
                    style={{
                        width: '100%',
                        opacity: loading ? 0.6 : 1,
                        cursor: loading ? 'not-allowed' : 'pointer'
                    }}
                >
                    {loading ? 'Please wait...' : (mode === 'register' ? 'Continue' : 'Sign In')}
                </button>

                <div style={{ textAlign: 'center', paddingTop: 'var(--space-6)', borderTop: '1px solid var(--border)' }}>
                    <button
                        type="button"
                        onClick={() => {
                            setMode(mode === 'register' ? 'login' : 'register');
                            setError('');
                        }}
                        className="auth-toggle-link"
                        style={{
                            background: 'none',
                            border: 'none',
                            color: 'var(--primary)',
                            fontWeight: '500',
                            cursor: 'pointer',
                            fontSize: '0.9375rem'
                        }}
                    >
                        {mode === 'register' ? 'Already have an account? Sign in' : "Don't have an account? Register"}
                    </button>
                </div>
            </form>
        </div>
    );
}
