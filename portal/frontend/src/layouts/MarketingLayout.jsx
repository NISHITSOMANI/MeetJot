import { useState, useRef, useEffect } from 'react';
import { NavLink, Link, Outlet, useLocation } from 'react-router-dom';
import { NAV_LINKS } from '../utils/constants';
import AppIcon from '../assets/2-d-app-icon.png';

export default function MarketingLayout({ theme, onToggleTheme, downloadUrl, metadata }) {
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [pillStyle, setPillStyle] = useState({ left: 0, width: 0, opacity: 0 });
    const navRef = useRef(null);
    const location = useLocation();
    const [isThemeAnimating, setIsThemeAnimating] = useState(false);

    useEffect(() => {
        // Find the active link and animate pill to it
        // Add specific handling for root path matching exactly vs prefix
        const activeLink = navRef.current?.querySelector('a.active');

        if (activeLink) {
            setPillStyle({
                left: activeLink.offsetLeft,
                width: activeLink.offsetWidth,
                opacity: 1
            });
        } else {
            // If no active link (e.g. 404), maybe hide pill
            setPillStyle(prev => ({ ...prev, opacity: 0 }));
        }
    }, [location.pathname]); // Update on route change

    const [selectedDownloadPlatform, setSelectedDownloadPlatform] = useState(null);

    function openDownloadModal(platform) {
        setSelectedDownloadPlatform(platform || 'windows');
        setIsModalOpen(true);
    }

    function closeModal() {
        setIsModalOpen(false);
        setSelectedDownloadPlatform(null);
    }

    function confirmDownload() {
        setIsModalOpen(false);
        if (typeof window !== 'undefined') {
            const baseUrl = window.location.origin.includes('localhost')
                ? 'http://localhost:9100/api/download/installer'
                : 'https://meetjot.onrender.com/api/download/installer';

            window.location.href = `${baseUrl}?os=${selectedDownloadPlatform}`;
        }
        setSelectedDownloadPlatform(null);
    }

    function handleThemeToggle() {
        setIsThemeAnimating(true);
        // Wait for exit animation
        setTimeout(() => {
            onToggleTheme();
            // Wait a bit before entering again to smooth the transition
            setTimeout(() => {
                setIsThemeAnimating(false);
            }, 300);
        }, 300);
    }

    return (
        <div className="layout">
            {/* Fixed Brand Element */}
            <Link to="/" className="fixed-brand">
                {/* <img src={AppIcon} alt="MeetJot Logo" /> */}
                <span>MeetJot</span>
            </Link>

            {/* Fixed Download Button (Right Side) */}
            <Link
                to="/download"
                className="fixed-download"
                style={{
                    position: 'fixed',
                    top: '1.5rem',
                    right: '2rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.75rem',
                    padding: '0.5rem 1rem',
                    background: 'var(--glass-bg)',
                    backdropFilter: 'blur(12px)',
                    WebkitBackdropFilter: 'blur(12px)',
                    border: '1px solid var(--glass-border)',
                    borderRadius: '9999px',
                    zIndex: 1000,
                    transition: 'all 0.3s ease',
                    cursor: 'pointer',
                    fontWeight: '700',
                    color: 'var(--white)',
                    textDecoration: 'none',
                    fontFamily: 'var(--font-display)',
                    fontSize: '1.5rem',
                    lineHeight: '1',
                    paddingTop: '6px' // Visual alignment for Cursive font
                }}
            >
                <span>Download</span>
            </Link>

            <div className="navbar-container">
                <header className="navbar">
                    <nav className="nav-links" ref={navRef} style={{ position: 'relative' }}>
                        <div
                            className="nav-pill"
                            style={{
                                position: 'absolute',
                                height: '100%',
                                top: 0,
                                margin: 0,
                                borderRadius: '9999px',
                                background: 'var(--primary)',
                                transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                                zIndex: 0,
                                ...pillStyle
                            }}
                        />
                        {NAV_LINKS.map((link) => (
                            <NavLink
                                key={link.to}
                                to={link.to}
                                className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                                style={{ position: 'relative', zIndex: 1 }}
                                end={link.to === '/'}
                            >
                                {link.label}
                            </NavLink>
                        ))}
                    </nav>

                </header>
            </div>

            <main>
                <Outlet context={{ openDownload: openDownloadModal, metadata }} />
            </main>

            {/* Floating Theme Toggle */}
            <div
                className={`floating-theme-toggle ${isThemeAnimating ? 'animating' : ''}`}
                onClick={handleThemeToggle}
                role="button"
                tabIndex={0}
            >
                {theme === 'dark' ? <i className="fa-solid fa-moon"></i> : <i className="fa-solid fa-sun"></i>}
            </div>

            <footer className="footer">
                <div className="footer-content">
                    <div>
                        <div style={{ fontWeight: '700', fontSize: '1.25rem', marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
                            MeetJot
                        </div>
                        <div style={{ color: 'var(--text-tertiary)' }}>
                            © {new Date().getFullYear()} MeetJot. Private sidecar for your meetings.
                        </div>
                    </div>
                    <div className="footer-links">
                        <Link to="/privacy">Privacy</Link>
                        <Link to="/terms">Terms</Link>
                        <Link to="/plans">Pricing</Link>
                        <Link to="/about">About</Link>
                        <a href="mailto:contact@meetapp.dev">Contact</a>
                        <a href="https://github.com/yourrepo" target="_blank" rel="noreferrer">GitHub</a>
                    </div>
                </div>
            </footer>

            {
                isModalOpen && (
                    <div className="modal-backdrop">
                        <div className="glass-panel" style={{ maxWidth: '480px', width: '100%', margin: '1rem' }}>
                            <h3 style={{ fontSize: '1.5rem', fontWeight: '600', marginBottom: '1rem' }}>
                                Confirm Download
                            </h3>
                            <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>
                                You are downloading MeetJot version <strong>{metadata.version}</strong> for <span style={{ textTransform: 'capitalize' }}>{selectedDownloadPlatform}</span>. This build requires an activation key after installation.
                            </p>
                            <p style={{ color: 'var(--text-tertiary)', fontSize: '0.9375rem', marginBottom: '2rem' }}>
                                By continuing, you agree to the <Link to="/terms" style={{ color: 'var(--primary)', fontWeight: '500' }}>Terms of Use</Link> and understand the <Link to="/licensing" style={{ color: 'var(--primary)', fontWeight: '500' }}>licensing requirements</Link>.
                            </p>
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem' }}>
                                <button
                                    onClick={closeModal}
                                    style={{
                                        padding: '0.75rem 1.5rem',
                                        borderRadius: '12px',
                                        border: '1px solid var(--border-strong)',
                                        background: 'transparent',
                                        color: 'var(--text-secondary)',
                                        fontWeight: '500',
                                        transition: 'all 0.2s'
                                    }}
                                >
                                    Cancel
                                </button>
                                <button onClick={confirmDownload} className="btn-primary">
                                    I understand, download
                                </button>
                            </div>
                        </div>
                    </div>
                )
            }
        </div >
    );
}
