import { useState, useEffect } from 'react';
import { API_BASE } from '../utils/constants';

export default function Dashboard({ token, onLogout }) {
    const [licenses, setLicenses] = useState([]);
    const [selectedLicenseId, setSelectedLicenseId] = useState('');
    const [systemToken, setSystemToken] = useState('');
    const [licenseToken, setLicenseToken] = useState('');
    const [activationKeyCopied, setActivationKeyCopied] = useState(false);
    const [resetResult, setResetResult] = useState(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        async function fetchDashboard() {
            try {
                const response = await fetch(`${API_BASE}/dashboard`, {
                    headers: { Authorization: `Bearer ${token}` },
                });

                if (!response.ok) {
                    onLogout();
                    return;
                }

                const data = await response.json();
                setLicenses(data.licenses || []);

                if (data.licenses?.length) {
                    setSelectedLicenseId(data.licenses[0].license_id);
                }
            } catch (err) {
                console.error(err);
                setError('Failed to load dashboard');
            }
        }

        fetchDashboard();
    }, [token, onLogout]);

    async function requestActivation(event) {
        event.preventDefault();
        setLicenseToken('');
        setError('');
        setLoading(true);

        try {
            const response = await fetch(`${API_BASE}/license/activate`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    license_id: selectedLicenseId || undefined,
                    system_token: systemToken
                }),
            });

            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                let errorMessage = body.detail || 'Activation failed';
                if (typeof errorMessage === 'object' && errorMessage !== null) {
                    errorMessage = errorMessage.message || JSON.stringify(errorMessage);
                }
                setError(errorMessage);
                return;
            }

            const data = await response.json();
            setLicenseToken(data.license_token);
            setSystemToken(''); // Clear input after success
        } catch (err) {
            console.error(err);
            setError('Activation request failed');
        } finally {
            setLoading(false);
        }
    }

    async function resetLicense(event) {
        event.preventDefault();
        setResetResult(null);
        setError('');
        setLoading(true);

        try {
            const response = await fetch(`${API_BASE}/license/reset`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ license_id: selectedLicenseId }),
            });

            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                setError(body.detail || 'Reset failed');
                return;
            }

            const data = await response.json();
            setResetResult(data);
        } catch (err) {
            console.error(err);
            setError('Reset request failed');
        } finally {
            setLoading(false);
        }
    }

    return (
        <div>
            {/* Header */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 'var(--space-8)',
                flexWrap: 'wrap',
                gap: 'var(--space-4)'
            }}>
                <div>
                    <h2 style={{ marginBottom: 'var(--space-2)' }}>License Dashboard</h2>
                    <p style={{ color: 'var(--text-secondary)' }}>
                        Manage your device activations and license keys
                    </p>
                </div>
                <button
                    onClick={onLogout}
                    style={{
                        padding: 'var(--space-2) var(--space-4)',
                        border: '1px solid var(--border-strong)',
                        borderRadius: '8px',
                        background: 'transparent',
                        color: 'var(--text-secondary)',
                        fontWeight: '500',
                        cursor: 'pointer'
                    }}
                >
                    Sign Out
                </button>
            </div>

            <div style={{ display: 'grid', gap: 'var(--space-6)' }}>
                {/* License Selection */}
                <div className="glass-panel">
                    <h3 style={{ marginBottom: 'var(--space-4)' }}>Your Licenses</h3>

                    {licenses.length === 0 ? (
                        <div style={{
                            padding: 'var(--space-8)',
                            textAlign: 'center',
                            background: 'var(--bg-tertiary)',
                            borderRadius: '12px'
                        }}>
                            <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-4)' }}>
                                No licenses found. Contact support to get a license key.
                            </p>
                            <a href="mailto:support@meetapp.dev" className="btn-primary" style={{ display: 'inline-block' }}>
                                Contact Support
                            </a>
                        </div>
                    ) : (
                        <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
                            {licenses.map((license) => {
                                const isExpired = license.expires_at && new Date(license.expires_at) < new Date();
                                const expiresAt = license.expires_at ? new Date(license.expires_at).toLocaleDateString() : 'Never';

                                return (
                                    <label
                                        key={license.license_id}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 'var(--space-3)',
                                            padding: 'var(--space-4)',
                                            background: selectedLicenseId === license.license_id ? 'rgba(99, 102, 241, 0.05)' : 'var(--bg-tertiary)',
                                            border: `1px solid ${selectedLicenseId === license.license_id ? 'var(--primary)' : 'var(--border)'}`,
                                            borderRadius: '12px',
                                            cursor: 'pointer',
                                            transition: 'all 0.2s',
                                            opacity: isExpired ? 0.6 : 1
                                        }}
                                    >
                                        <input
                                            type="radio"
                                            name="license"
                                            value={license.license_id}
                                            checked={selectedLicenseId === license.license_id}
                                            onChange={() => setSelectedLicenseId(license.license_id)}
                                            style={{ accentColor: 'var(--primary)' }}
                                        />
                                        <div style={{ flex: 1 }}>
                                            <div style={{ fontWeight: '500', fontFamily: 'monospace', fontSize: '0.9375rem', marginBottom: '4px' }}>
                                                {license.license_id}
                                            </div>
                                            <div style={{ display: 'flex', gap: 'var(--space-3)', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>
                                                <span style={{ textTransform: 'capitalize' }}>
                                                    Plan: <strong>{(license.license_type || 'basic').replace('_', ' ')}</strong>
                                                </span>
                                                <span>•</span>
                                                <span>
                                                    Expires: <strong style={{ color: isExpired ? '#DC2626' : 'inherit' }}>{expiresAt}</strong>
                                                </span>
                                            </div>
                                        </div>
                                        {isExpired && (
                                            <span style={{
                                                padding: 'var(--space-1) var(--space-2)',
                                                background: 'rgba(239, 68, 68, 0.1)',
                                                color: '#DC2626',
                                                fontSize: '0.75rem',
                                                fontWeight: '600',
                                                borderRadius: '4px'
                                            }}>
                                                EXPIRED
                                            </span>
                                        )}
                                    </label>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Activation Request */}
                <div className="glass-panel">
                    <h3 style={{ marginBottom: 'var(--space-2)' }}>Request Activation Key</h3>
                    <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-6)' }}>
                        Paste the system token generated by the MeetApp desktop client below to receive your activation key.
                    </p>

                    <form onSubmit={requestActivation} style={{ display: 'grid', gap: 'var(--space-4)' }}>
                        <div>
                            <label style={{ display: 'block', marginBottom: 'var(--space-2)', fontWeight: '500' }}>
                                System Token
                            </label>
                            <textarea
                                value={systemToken}
                                onChange={(e) => setSystemToken(e.target.value)}
                                placeholder="Paste your system token here..."
                                required
                                style={{
                                    width: '100%',
                                    minHeight: '120px',
                                    padding: 'var(--space-3)',
                                    border: '1px solid var(--border-strong)',
                                    borderRadius: '12px',
                                    fontFamily: 'monospace',
                                    fontSize: '0.875rem',
                                    resize: 'vertical',
                                    background: 'var(--bg-primary)'
                                }}
                            />
                        </div>

                        <button type="submit" className="btn-primary" disabled={loading}>
                            {loading ? 'Processing...' : 'Get Activation Key'}
                        </button>
                    </form>

                    {licenseToken && (
                        <div style={{
                            marginTop: 'var(--space-6)',
                            padding: 'var(--space-4)',
                            background: 'rgba(34, 197, 94, 0.05)',
                            border: '1px solid rgba(34, 197, 94, 0.2)',
                            borderRadius: '12px',
                            maxWidth: '100%'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-3)' }}>
                                <strong style={{ color: '#059669' }}>✓ Activation Key Generated</strong>
                                <button
                                    onClick={() => {
                                        navigator.clipboard.writeText(licenseToken);
                                        setActivationKeyCopied(true);
                                        window.setTimeout(() => setActivationKeyCopied(false), 1500);
                                    }}
                                    className={activationKeyCopied ? 'copy-btn copied' : 'copy-btn'}
                                    style={{
                                        padding: 'var(--space-2) var(--space-3)',
                                        borderRadius: '6px',
                                        fontSize: '0.875rem',
                                        cursor: 'pointer'
                                    }}
                                >
                                    {activationKeyCopied ? '✓ Copied' : 'Copy'}
                                </button>
                            </div>
                            <pre style={{
                                margin: 0,
                                padding: 'var(--space-3)',
                                background: 'white',
                                color: '#111827',
                                borderRadius: '8px',
                                fontSize: '0.875rem',
                                maxWidth: '100%',
                                overflowX: 'auto',
                                overflowY: 'hidden',
                                whiteSpace: 'pre-wrap',
                                overflowWrap: 'anywhere',
                                border: '1px solid var(--border)'
                            }}>
                                {licenseToken}
                            </pre>
                        </div>
                    )}
                </div>

                {/* License Reset */}
                <div className="glass-panel">
                    <h3 style={{ marginBottom: 'var(--space-2)' }}>Reset Device Binding</h3>
                    <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-6)' }}>
                        Use this when you need to move your license to a new device or after major hardware changes.
                    </p>

                    <form onSubmit={resetLicense}>
                        <button
                            type="submit"
                            className="btn-primary reset-btn"
                            disabled={loading}
                            style={{
                                boxShadow: 'none'
                            }}
                        >
                            {loading ? 'Processing...' : 'Reset Selected License'}
                        </button>
                    </form>

                    {resetResult && (() => {
                        const resetExpired = resetResult.expires_at && new Date(resetResult.expires_at) < new Date();
                        return (
                            <div style={{
                                marginTop: 'var(--space-6)',
                                padding: 'var(--space-4)',
                                background: 'rgba(34, 197, 94, 0.08)',
                                border: '1px solid rgba(34, 197, 94, 0.3)',
                                borderRadius: '12px',
                                color: 'var(--text-primary)',
                                lineHeight: 1.6
                            }}>
                                <strong style={{ display: 'block', color: '#16A34A', marginBottom: 'var(--space-2)' }}>
                                    ✓ Device unbound
                                </strong>
                                <div>
                                    License <span style={{ fontFamily: 'monospace' }}>{resetResult.license_id}</span> is
                                    no longer tied to any computer. It was <strong>not</strong> deleted. To use it on a
                                    device, paste that device's System Token above and click Get Activation Key.
                                </div>
                                {resetExpired && (
                                    <div style={{ marginTop: 'var(--space-2)', color: '#DC2626' }}>
                                        Note: this license expired on {new Date(resetResult.expires_at).toLocaleDateString()}.
                                    </div>
                                )}
                            </div>
                        );
                    })()}
                </div>

                {/* Error Display */}
                {error && (
                    <div style={{
                        padding: 'var(--space-4)',
                        background: 'rgba(239, 68, 68, 0.1)',
                        border: '1px solid rgba(239, 68, 68, 0.3)',
                        borderRadius: '12px',
                        color: '#DC2626'
                    }}>
                        {error}
                    </div>
                )}
            </div>
        </div>
    );
}
