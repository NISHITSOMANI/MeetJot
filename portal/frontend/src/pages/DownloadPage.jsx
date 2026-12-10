import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import AppIcon3D from '../assets/3d-app-icon.png';

const PLATFORMS = [
    { id: 'windows', label: 'Windows', icon: 'fa-windows' },
    { id: 'mac', label: 'macOS', icon: 'fa-apple' },
    { id: 'linux', label: 'Linux', icon: 'fa-linux' },
];

export default function DownloadPage() {
    const { openDownload, metadata } = useOutletContext();
    const [selectedPlatform, setSelectedPlatform] = useState('windows');
    const { version, releaseDate, platforms } = metadata;
    const currentPlatformData = platforms[selectedPlatform];

    const handleDownload = () => {
        openDownload(selectedPlatform);
    };

    return (
        <section className="layout-content" style={{ marginTop: '8rem' }}>
            <div className="glass-panel" style={{ textAlign: 'center', maxWidth: '700px', margin: '0 auto' }}>
                <img
                    src={AppIcon3D}
                    alt="MeetJot 3D Icon"
                    style={{
                        width: '140px',
                        height: '140px',
                        marginBottom: 'var(--space-8)',
                        filter: 'drop-shadow(0 10px 20px rgba(0,0,0,0.1))'
                    }}
                />

                <h1 style={{ fontSize: 'clamp(2.5rem, 4vw, 3.5rem)', marginBottom: 'var(--space-4)' }}>
                    Download MeetJot
                </h1>

                <p className="section-subtitle" style={{ margin: '0 auto var(--space-8)' }}>
                    Secure, privacy-first meeting intelligence for your desktop.
                </p>

                {/* OS Switcher */}
                <div style={{
                    display: 'inline-flex',
                    background: 'var(--bg-muted)',
                    padding: '4px',
                    borderRadius: '12px',
                    marginBottom: 'var(--space-6)'
                }}>
                    {PLATFORMS.map(platform => (
                        <button
                            key={platform.id}
                            onClick={() => setSelectedPlatform(platform.id)}
                            style={{
                                padding: '8px 16px',
                                borderRadius: '8px',
                                border: 'none',
                                background: selectedPlatform === platform.id ? 'var(--bg-main)' : 'transparent',
                                color: selectedPlatform === platform.id ? 'var(--text-primary)' : 'var(--text-secondary)',
                                boxShadow: selectedPlatform === platform.id ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                fontWeight: '500',
                                cursor: 'pointer',
                                transition: 'all 0.2s',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px'
                            }}
                        >
                            <i className={`fa-brands ${platform.icon}`}></i>
                            {platform.label}
                        </button>
                    ))}
                </div>

                <div style={{
                    background: 'var(--bg-tertiary)',
                    padding: 'var(--space-6)',
                    borderRadius: '16px',
                    marginBottom: 'var(--space-8)',
                    textAlign: 'left'
                }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', fontSize: '0.9375rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ color: 'var(--text-secondary)', fontWeight: '500' }}>Version:</span>
                            <span style={{ color: 'var(--text-primary)', fontWeight: '600' }}>{version}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ color: 'var(--text-secondary)', fontWeight: '500' }}>File Size:</span>
                            <span style={{ color: 'var(--text-primary)', fontWeight: '600' }}>{currentPlatformData.size}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ color: 'var(--text-secondary)', fontWeight: '500' }}>Release Date:</span>
                            <span style={{ color: 'var(--text-primary)', fontWeight: '600' }}>{releaseDate}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span style={{ color: 'var(--text-secondary)', fontWeight: '500' }}>OS Support:</span>
                            <span style={{ color: 'var(--text-primary)', fontWeight: '600' }}>{currentPlatformData.os}</span>
                        </div>
                        <div style={{ marginTop: 'var(--space-4)', borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)' }}>
                            <details>
                                <summary style={{ cursor: 'pointer', fontWeight: '600', color: 'var(--primary)', userSelect: 'none', fontSize: '0.875rem' }}>
                                    View SHA-256 Checksum
                                </summary>
                                <code style={{
                                    display: 'block',
                                    marginTop: 'var(--space-3)',
                                    padding: 'var(--space-3)',
                                    background: 'var(--bg-primary)',
                                    borderRadius: '8px',
                                    fontSize: '0.8125rem',
                                    wordBreak: 'break-all',
                                    fontFamily: 'monospace'
                                }}>
                                    {currentPlatformData.sha256}
                                </code>
                            </details>
                        </div>
                    </div>
                </div>

                <button
                    type="button"
                    className="btn-primary"
                    onClick={handleDownload}
                    style={{
                        fontSize: '1.125rem',
                        padding: 'var(--space-4) var(--space-12)',
                        marginBottom: 'var(--space-6)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '12px'
                    }}
                >
                    <i className={`fa-brands ${PLATFORMS.find(p => p.id === selectedPlatform).icon}`}></i>
                    Download for {PLATFORMS.find(p => p.id === selectedPlatform).label}
                </button>

                <p style={{ fontSize: '0.9375rem', color: 'var(--text-tertiary)' }}>
                    By downloading, you agree to the{' '}
                    <Link to="/terms" style={{ color: 'var(--primary)', fontWeight: '500' }}>Terms of Use</Link>
                    {' '}and understand the{' '}
                    <Link to="/licensing" style={{ color: 'var(--primary)', fontWeight: '500' }}>licensing requirements</Link>.
                </p>

                <div style={{
                    marginTop: 'var(--space-8)',
                    padding: 'var(--space-4)',
                    background: 'rgba(99, 102, 241, 0.05)',
                    borderLeft: '3px solid var(--primary)',
                    borderRadius: '0 8px 8px 0',
                    textAlign: 'left',
                    fontSize: '0.9375rem',
                    color: 'var(--text-secondary)'
                }}>
                    <strong style={{ display: 'block', marginBottom: 'var(--space-2)', color: 'var(--text-primary)' }}>
                        Note:
                    </strong>
                    {selectedPlatform === 'windows' && 'Windows may display an "Unknown Publisher" warning for unsigned builds. This is expected for hackathon releases.'}
                    {selectedPlatform === 'mac' && 'For macOS, you may need to right-click and select "Open" to bypass Gatekeeper for unnotarized apps.'}
                    {selectedPlatform === 'linux' && 'The AppImage is portable. Ensure you have given it permission to execute (chmod +x).'}
                </div>
            </div>
        </section>
    );
}
