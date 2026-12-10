
import { Link } from 'react-router-dom';

export default function LandingPage() {
    return (
        <div className="layout-content">
            {/* Hero Section */}
            <div style={{
                position: 'relative',
                minHeight: '80vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                marginBottom: '4rem'
            }}>
                <div style={{ maxWidth: '900px', padding: '0 2rem' }}>
                    <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                        {/* Badges removed per user request */}
                    </div>

                    <h1 className="hero-title" style={{ fontSize: 'clamp(3.5rem, 6vw, 5rem)', marginBottom: '1.5rem', lineHeight: '1.1', color: 'var(--text-primary)' }}>
                        Don't just meet. <br />
                        <span style={{ color: 'var(--primary)' }}>Jot it down.</span>
                    </h1>

                    <p className="section-subtitle" style={{ maxWidth: '700px', margin: '0 auto 2.5rem' }}>
                        MeetJot is a privacy-first, local desktop assistant that turns chaotic meeting conversations into structured tickets and events.
                    </p>

                    <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
                        <Link to="/download" className="btn-primary" style={{ padding: '0.875rem 2rem', fontSize: '1.125rem' }}>
                            Download for Desktop
                        </Link>
                        <Link to="/plans" className="btn-secondary" style={{ padding: '0.875rem 2rem', fontSize: '1.125rem' }}>
                            View Plans
                        </Link>
                    </div>

                    <div style={{ marginTop: '3rem', color: 'var(--text-tertiary)', fontSize: '0.875rem', display: 'flex', gap: '2rem', justifyContent: 'center' }}>
                        <span><i className="fa-solid fa-check" style={{ color: 'var(--primary)', marginRight: '0.5rem' }}></i>Works with Zoom, Teams, Meet</span>
                        <span><i className="fa-solid fa-shield-halved" style={{ color: 'var(--primary)', marginRight: '0.5rem' }}></i>Local Processing</span>
                    </div>
                </div>
            </div>

            {/* Core Features - Bento Grid */}
            <div className="section-container" style={{ marginBottom: '6rem' }}>
                <div className="section-header">
                    <h2 className="section-title">Your Meeting Sidecar</h2>
                    <p className="section-subtitle">Powerful features that stay out of your way.</p>
                </div>

                <div className="grid-bento">
                    {/* Large Feature 1 (Span 8) */}
                    <div className="glass-card span-8" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem', color: 'var(--primary)' }}>
                            <i className="fa-solid fa-ear-listen"></i>
                        </div>
                        <h4 style={{ marginBottom: '0.75rem' }}>Universal Listening</h4>
                        <p style={{ margin: 0, fontSize: '1.125rem', color: 'var(--text-secondary)' }}>
                            Works with everything irrespective of platform. Whether it's Zoom, Teams, Google Meet, or Discord—if you can hear it, MeetJot can hear it.
                        </p>
                    </div>

                    {/* Small Feature 1 (Span 4) */}
                    <div className="glass-card span-4" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem', color: 'var(--primary)' }}>
                            <i className="fa-solid fa-microchip"></i>
                        </div>
                        <h4 style={{ marginBottom: '0.75rem' }}>Smart Context</h4>
                        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                            It understands "Next Friday" and urgent tones without cloud dependencies.
                        </p>
                    </div>

                    {/* Small Feature 2 (Span 4) */}
                    <div className="glass-card span-4" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem', color: 'var(--primary)' }}>
                            <i className="fa-solid fa-user-shield"></i>
                        </div>
                        <h4 style={{ marginBottom: '0.75rem' }}>Privacy-First</h4>
                        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                            Audio runs in RAM. No files stored on servers.
                        </p>
                    </div>

                    {/* Large Feature 2 (Span 8) */}
                    <div className="glass-card span-8" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem', color: 'var(--primary)' }}>
                            <i className="fa-solid fa-layer-group"></i>
                        </div>
                        <h4 style={{ marginBottom: '0.75rem' }}>3-Layer 3-Tenant 3-Agent System</h4>
                        <p style={{ margin: 0, fontSize: '1.125rem', color: 'var(--text-secondary)' }}>
                            Advanced architecture segregating data, processing, and agents. Enterprise-grade isolation ensures no cross-talk between tenants while maintaining maximum efficiency.
                        </p>
                    </div>

                    {/* Medium Feature 1 (Span 6) */}
                    <div className="glass-card span-6" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem', color: 'var(--primary)' }}>
                            <i className="fa-solid fa-list-check"></i>
                        </div>
                        <h4 style={{ marginBottom: '0.75rem' }}>Review Workflow</h4>
                        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                            Draft-Approve-Commit. MeetJot never messes with your boards automatically. You review every draft.
                        </p>
                    </div>

                    {/* Medium Feature 2 (Span 6) */}
                    <div className="glass-card span-6" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
                        <div style={{ fontSize: '2.5rem', marginBottom: '1rem', color: 'var(--primary)' }}>
                            <i className="fa-solid fa-calendar-check"></i>
                        </div>
                        <h4 style={{ marginBottom: '0.75rem' }}>Integrations</h4>
                        <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
                            Create JIRA tickets or schedule Google Calendar follow-ups instantly from verbal agreements.
                        </p>
                    </div>
                </div>
            </div>

            {/* Architecture Section */}
            <div className="glass-panel" style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 1fr) 1fr', gap: '4rem', alignItems: 'center', marginBottom: '6rem' }}>
                <div>
                    <h2 style={{ marginBottom: '1.5rem', marginTop: '1rem', fontSize: '2.5rem' }}>The Electron Sidecar Pattern</h2>
                    <p style={{ marginBottom: '1.5rem', fontSize: '1.125rem' }}>
                        MeetJot bundles a powerful Python engine inside a lightweight desktop app.
                    </p>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                        <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
                            <div style={{ background: 'var(--bg-muted)', padding: '0.75rem', borderRadius: '8px', color: 'var(--primary)' }}>
                                <i className="fa-brands fa-react fa-lg"></i>
                            </div>
                            <div>
                                <h4 style={{ fontSize: '1.125rem', marginBottom: '0.25rem' }}>Frontend (The Face)</h4>
                                <p style={{ fontSize: '0.9375rem', margin: 0 }}>Electron + React + TailwindCSS. Handles UI, System Tray, and User Interactions.</p>
                            </div>
                        </div>

                        <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
                            <div style={{ background: 'var(--bg-muted)', padding: '0.75rem', borderRadius: '8px', color: 'var(--primary)' }}>
                                <i className="fa-brands fa-python fa-lg"></i>
                            </div>
                            <div>
                                <h4 style={{ fontSize: '1.125rem', marginBottom: '0.25rem' }}>Backend (The Muscle)</h4>
                                <p style={{ fontSize: '0.9375rem', margin: 0 }}>Python FastAPI engine running locally. Taps into soundcard and manages SQLite storage.</p>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="glass-card" style={{ background: 'var(--bg-tertiary)', padding: '3rem', textAlign: 'center' }}>
                    <div style={{ fontSize: '5rem', color: 'var(--text-muted)', marginBottom: '1rem' }}>
                        <i className="fa-solid fa-layer-group"></i>
                    </div>
                    <p style={{ fontWeight: '500' }}>Local processing pipeline</p>
                </div>
            </div>

            {/* CTA */}
            <div className="text-center" style={{ padding: '6rem 2rem' }}>
                <h2 style={{ fontSize: '2.5rem', marginBottom: '1.5rem' }}>Ready to organize your meetings?</h2>
                <p className="section-subtitle" style={{ marginBottom: '3rem' }}>
                    Join the privacy-first productivity revolution.
                </p>
                <Link to="/download" className="btn-primary" style={{ padding: '1rem 3rem', fontSize: '1.25rem' }}>
                    Get MeetJot Free
                </Link>
            </div>
        </div>
    );
}
