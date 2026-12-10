export default function AboutPage() {
    return (
        <div className="layout-content">
            <div className="section-header">
                <h1 className="section-title">About MeetJot</h1>
                <p className="section-subtitle">
                    We believe privacy is a fundamental right, not a premium feature.
                </p>
            </div>

            <div className="grid-two" style={{ alignItems: 'center', marginBottom: '6rem' }}>
                <div className="glass-panel">
                    <h3>The Mission</h3>
                    <p>
                        MeetJot was born out of frustration with existing video conferencing tools that require invasive installation privileges, track user data, and lock essential security features behind enterprise paywalls.
                    </p>
                    <p>
                        We set out to build a lightweight, secure "sidecar" that puts user privacy first. By leveraging modern web technologies and a native Electron wrapper, we deliver a high-performance experience without the bloat.
                    </p>
                    <div style={{ marginTop: '2rem' }}>
                        <div className="feature-list">
                            <li>Open Source Client</li>
                            <li>Zero PII Data Collection</li>
                            <li>Community Driven</li>
                        </div>
                    </div>
                </div>
                <div className="glass-panel" style={{ textAlign: 'center', padding: '4rem 2rem' }}>
                    <div style={{ fontSize: '4rem', color: 'var(--primary)', marginBottom: '1rem' }}>
                        <i className="fa-solid fa-code"></i>
                    </div>
                    <h4>Open Architecture</h4>
                    <p>
                        Our code is available for audit. We believe trust is earned through transparency.
                    </p>
                </div>
            </div>

            <div className="section-container">
                <div className="glass-card">
                    <h2 className="text-center" style={{ marginBottom: '3rem' }}>The Team</h2>
                    <div className="grid-two" style={{ maxWidth: '800px', margin: '0 auto', rowGap: '3rem' }}>
                        <div className="text-center">
                            <div style={{ width: '80px', height: '80px', background: 'var(--bg-muted)', borderRadius: '50%', margin: '0 auto 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2rem', color: 'var(--primary)' }}>
                                <i className="fa-solid fa-robot"></i>
                            </div>
                            <h4>Nishit Somani</h4>
                            <p style={{ fontSize: '0.875rem' }}>Automated Engineering & Optimization</p>
                            <p style={{ fontSize: '0.75rem', color: 'var(--text-tertiary)' }}>(Kaptaan Sahab)</p>
                        </div>
                        <div className="text-center">
                            <div style={{ width: '80px', height: '80px', background: 'var(--bg-muted)', borderRadius: '50%', margin: '0 auto 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2rem', color: 'var(--primary)' }}>
                                <i className="fa-solid fa-database"></i>
                            </div>
                            <h4>Vedant Hingu</h4>
                            <p style={{ fontSize: '0.875rem' }}>Database Organization & Engineering</p>
                        </div>
                        <div className="text-center">
                            <div style={{ width: '80px', height: '80px', background: 'var(--bg-muted)', borderRadius: '50%', margin: '0 auto 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2rem', color: 'var(--primary)' }}>
                                <i className="fa-solid fa-gauge-high"></i>
                            </div>
                            <h4>Neel Patel</h4>
                            <p style={{ fontSize: '0.875rem' }}>Backend Monitoring & Tool Control</p>
                        </div>
                        <div className="text-center">
                            <div style={{ width: '80px', height: '80px', background: 'var(--bg-muted)', borderRadius: '50%', margin: '0 auto 1.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2rem', color: 'var(--primary)' }}>
                                <i className="fa-solid fa-server"></i>
                            </div>
                            <h4>Utsav Mistry</h4>
                            <p style={{ fontSize: '0.875rem' }}>Backend Implementation & Architecture</p>
                        </div>
                    </div>
                </div>
            </div>

            <div className="text-center" style={{ marginTop: '4rem' }}>
                <h3>Join the movement</h3>
                <p style={{ marginBottom: '2rem' }}>Experience the difference of privacy-first software.</p>
                <a href="/download" className="btn-primary">Get Started</a>
            </div>
        </div>
    );
}
