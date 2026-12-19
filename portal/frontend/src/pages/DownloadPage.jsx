import { Link, useOutletContext } from 'react-router-dom';
import AppIcon3D from '../assets/3d-app-icon.png';

// MeetJot is built for Windows only (see scripts/build_installer.py).
export default function DownloadPage() {
    const { openDownload, metadata } = useOutletContext();
    const { version, releaseDate, platforms, releaseUrl } = metadata;
    const currentPlatformData = platforms.windows;

    const handleDownload = () => {
        openDownload('windows');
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
                    <i className="fa-brands fa-windows"></i>
                    Download for Windows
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
                    This button always downloads the newest MeetJot build. Windows may show a SmartScreen
                    warning because the installer is not code-signed yet: choose "More info", then "Run anyway".
                    For the best AI results also install{' '}
                    <a href="https://ollama.com/download/windows" target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: '500' }}>Ollama</a>
                    ; MeetJot downloads its AI model automatically.{' '}
                    {releaseUrl && (
                        <a href={releaseUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: '500' }}>Release notes</a>
                    )}
                </div>
            </div>
        </section>
    );
}
