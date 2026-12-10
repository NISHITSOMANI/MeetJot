import { useCallback, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuthToken } from '../hooks/useAuthToken';
import AuthSection from '../components/AuthSection';
import Dashboard from '../components/Dashboard';
import ProcessingStatus from '../components/ProcessingStatus';

export default function PortalPage() {
    const [token, setToken] = useAuthToken();
    const location = useLocation();

    useEffect(() => {
        try {
            const qp = new URLSearchParams(location.search);
            if (qp.get('dev') === '1') {
                // Auto-auth for dev mode
                setToken('dev-mode-token');
            }
        } catch (e) { }
    }, [location.search, setToken]);

    const handleLogout = useCallback(() => setToken(''), [setToken]);

    return (
        <>
            <section className="layout-content" style={{ marginTop: '8rem' }}>
                <div className="glass-panel" style={{ maxWidth: token ? '1000px' : '600px', margin: '0 auto' }}>
                    {!token ? (
                        <>
                            <div style={{ textAlign: 'center', marginBottom: 'var(--space-12)', paddingBottom: 'var(--space-8)', borderBottom: '1px solid var(--border)' }}>
                                <h1 style={{ fontSize: 'clamp(2rem, 3vw, 2.5rem)', marginBottom: 'var(--space-4)' }}>
                                    Manage Your License
                                </h1>
                                <p style={{ color: 'var(--text-secondary)', maxWidth: '500px', margin: '0 auto' }}>
                                    Securely authenticate to activate your devices and manage license keys.
                                </p>
                            </div>
                            <AuthSection onAuthenticated={setToken} />
                        </>
                    ) : (
                        <Dashboard token={token} onLogout={handleLogout} />
                    )}
                </div>

                {!token && (
                    <div style={{
                        maxWidth: '600px',
                        margin: 'var(--space-12) auto 0',
                        padding: 'var(--space-6)',
                        background: 'var(--bg-tertiary)',
                        borderRadius: '16px',
                        border: '1px solid var(--border)'
                    }}>
                        <h4 style={{ marginBottom: 'var(--space-3)' }}>How It Works</h4>
                        <ol style={{
                            listStyle: 'none',
                            padding: 0,
                            display: 'grid',
                            gap: 'var(--space-4)',
                            counterReset: 'step-counter'
                        }}>
                            <li style={{ display: 'flex', gap: 'var(--space-3)', counterIncrement: 'step-counter' }}>
                                <div style={{
                                    minWidth: '32px',
                                    height: '32px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    background: 'var(--primary)',
                                    color: 'white',
                                    borderRadius: '50%',
                                    fontWeight: '700',
                                    fontSize: '0.875rem'
                                }}>
                                    1
                                </div>
                                <div>
                                    <strong style={{ display: 'block', marginBottom: 'var(--space-1)' }}>
                                        Download &amp; Install
                                    </strong>
                                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem' }}>
                                        Download MeetApp from our website and install it on your device.
                                    </span>
                                </div>
                            </li>
                            <li style={{ display: 'flex', gap: 'var(--space-3)' }}>
                                <div style={{
                                    minWidth: '32px',
                                    height: '32px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    background: 'var(--primary)',
                                    color: 'white',
                                    borderRadius: '50%',
                                    fontWeight: '700',
                                    fontSize: '0.875rem'
                                }}>
                                    2
                                </div>
                                <div>
                                    <strong style={{ display: 'block', marginBottom: 'var(--space-1)' }}>
                                        Generate System Token
                                    </strong>
                                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem' }}>
                                        Open the app and generate your system token from the activation screen.
                                    </span>
                                </div>
                            </li>
                            <li style={{ display: 'flex', gap: 'var(--space-3)' }}>
                                <div style={{
                                    minWidth: '32px',
                                    height: '32px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    background: 'var(--primary)',
                                    color: 'white',
                                    borderRadius: '50%',
                                    fontWeight: '700',
                                    fontSize: '0.875rem'
                                }}>
                                    3
                                </div>
                                <div>
                                    <strong style={{ display: 'block', marginBottom: 'var(--space-1)' }}>
                                        Login to Portal
                                    </strong>
                                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem' }}>
                                        Sign in above, paste your system token, and receive your activation key.
                                    </span>
                                </div>
                            </li>
                            <li style={{ display: 'flex', gap: 'var(--space-3)' }}>
                                <div style={{
                                    minWidth: '32px',
                                    height: '32px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    background: 'var(--primary)',
                                    color: 'white',
                                    borderRadius: '50%',
                                    fontWeight: '700',
                                    fontSize: '0.875rem'
                                }}>
                                    4
                                </div>
                                <div>
                                    <strong style={{ display: 'block', marginBottom: 'var(--space-1)' }}>
                                        Activate Your Device
                                    </strong>
                                    <span style={{ color: 'var(--text-secondary)', fontSize: '0.9375rem' }}>
                                        Copy the activation key back into MeetApp to complete the activation.
                                    </span>
                                </div>
                            </li>
                        </ol>
                    </div>
                )}
            </section>

            {/* Processing Status Notification */}
            <ProcessingStatus />
        </>
    );
}