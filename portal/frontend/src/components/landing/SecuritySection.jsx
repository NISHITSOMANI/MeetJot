export default function SecuritySection() {
    return (
        <section className="section-container layout-content">
            <div className="section-header">
                <h2 className="section-title">Built for trust and transparency</h2>
                <p className="section-subtitle">
                    Every feature designed with security at its core. No compromises on privacy or data protection.
                </p>
            </div>

            <div className="grid-two">
                <div className="glass-card">
                    <div style={{ fontSize: '3rem', marginBottom: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-lock"></i></div>
                    <h3 style={{ marginBottom: '1rem' }}>Enterprise Security</h3>
                    <ul className="feature-list" style={{ marginTop: '1.5rem' }}>
                        <li>All downloads delivered over HTTPS</li>
                        <li>No auto-updates without explicit consent</li>
                        <li>No admin or elevated privileges required</li>
                        <li>Zero background services after meetings end</li>
                    </ul>
                </div>

                <div className="glass-card">
                    <div style={{ fontSize: '3rem', marginBottom: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-magnifying-glass-chart"></i></div>
                    <h3 style={{ marginBottom: '1rem' }}>Full Transparency</h3>
                    <ul className="feature-list" style={{ marginTop: '1.5rem' }}>
                        <li>Clear licensing requirements before download</li>
                        <li>Privacy-first device fingerprinting with hashing</li>
                        <li>Published checksum for every release</li>
                        <li>Direct contact channels for resets and support</li>
                    </ul>
                </div>
            </div>
        </section>
    );
}
