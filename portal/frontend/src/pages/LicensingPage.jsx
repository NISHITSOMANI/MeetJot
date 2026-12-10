export default function LicensingPage() {
    return (
        <section className="layout-content" style={{ marginTop: '8rem' }}>
            <div className="section-header">
                <h1 className="section-title">Licensing & Activation</h1>
                <p className="section-subtitle">
                    Device-bound activation with privacy-first fingerprinting and hardware upgrade tolerance.
                </p>
            </div>

            <div className="glass-panel" style={{ maxWidth: '800px', margin: '0 auto' }}>
                <div style={{ marginBottom: 'var(--space-12)' }}>
                    <h3 style={{ marginBottom: 'var(--space-4)', display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        <span style={{ fontSize: '2rem', color: 'var(--primary)' }}><i className="fa-solid fa-key"></i></span>
                        Device-Bound Activation
                    </h3>
                    <p style={{ color: 'var(--text-secondary)', lineHeight: '1.8' }}>
                        Licenses are bound to an anonymized device fingerprint. Activation happens on first launch after entering
                        a valid license key. Each key is intended for a single device to ensure fair usage.
                    </p>
                </div>

                <div style={{ marginBottom: 'var(--space-12)' }}>
                    <h3 style={{ marginBottom: 'var(--space-4)', display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        <span style={{ fontSize: '2rem', color: 'var(--primary)' }}><i className="fa-solid fa-shield-halved"></i></span>
                        Privacy-First Fingerprinting
                    </h3>
                    <p style={{ color: 'var(--text-secondary)', lineHeight: '1.8', marginBottom: 'var(--space-4)' }}>
                        We blend CPU, motherboard, and storage attributes into a salted hash. Raw identifiers never leave the
                        device—only anonymized fingerprints are transmitted.
                    </p>
                    <ul className="feature-list">
                        <li>No personally identifiable information (PII) collected</li>
                        <li>Hardware serials are hashed before transmission</li>
                        <li>Minor upgrades (RAM, SSD) automatically tolerated</li>
                    </ul>
                </div>

                <div style={{ marginBottom: 'var(--space-12)' }}>
                    <h3 style={{ marginBottom: 'var(--space-4)', display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        <span style={{ fontSize: '2rem', color: 'var(--primary)' }}><i className="fa-solid fa-gears"></i></span>
                        Hardware Change Tolerance
                    </h3>
                    <p style={{ color: 'var(--text-secondary)', lineHeight: '1.8', marginBottom: 'var(--space-4)' }}>
                        If you replace a critical component (e.g., motherboard), the device fingerprint may change enough to
                        require a reset. This is handled quickly via support.
                    </p>
                    <div style={{
                        padding: 'var(--space-4)',
                        background: 'var(--bg-tertiary)',
                        borderRadius: '12px',
                        border: '1px solid var(--border)'
                    }}>
                        <div style={{ fontWeight: '600', marginBottom: 'var(--space-2)', color: 'var(--text-primary)' }}>
                            Tolerated Changes:
                        </div>
                        <div style={{ display: 'grid', gap: 'var(--space-2)', fontSize: '0.9375rem', color: 'var(--text-secondary)' }}>
                            <div><i className="fa-solid fa-check" style={{ color: 'var(--primary)', marginRight: '0.5rem' }}></i> Adding RAM</div>
                            <div><i className="fa-solid fa-check" style={{ color: 'var(--primary)', marginRight: '0.5rem' }}></i> Swapping SSD/HDD</div>
                            <div><i className="fa-solid fa-check" style={{ color: 'var(--primary)', marginRight: '0.5rem' }}></i> Graphics card upgrade</div>
                            <div><i className="fa-solid fa-xmark" style={{ color: 'var(--section-secondary)', marginRight: '0.5rem' }}></i> Motherboard replacement (requires reset)</div>
                        </div>
                    </div>
                </div>

                <div style={{ marginBottom: 'var(--space-12)' }}>
                    <h3 style={{ marginBottom: 'var(--space-4)', display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                        <span style={{ fontSize: '2rem', color: 'var(--primary)' }}><i className="fa-solid fa-rotate-right"></i></span>
                        License Reset Process
                    </h3>
                    <p style={{ color: 'var(--text-secondary)', lineHeight: '1.8', marginBottom: 'var(--space-4)' }}>
                        Need to move your license to a new device? Contact support with your license ID and reason.
                    </p>
                    <div style={{
                        padding: 'var(--space-4)',
                        background: 'rgba(99, 102, 241, 0.05)',
                        borderLeft: '3px solid var(--primary)',
                        borderRadius: '0 8px 8px 0'
                    }}>
                        <div style={{ fontWeight: '600', marginBottom: 'var(--space-2)', color: 'var(--text-primary)' }}>
                            Reset Request:
                        </div>
                        <p style={{ color: 'var(--text-secondary)', margin: 0, lineHeight: '1.7' }}>
                            Email <a href="mailto:support@meetapp.dev" style={{ color: 'var(--primary)', fontWeight: '500' }}>support@meetapp.dev</a> with
                            your license ID and a brief reason. Resets are processed within one business day.
                        </p>
                    </div>
                </div>

                <div style={{
                    padding: 'var(--space-6)',
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border)',
                    borderRadius: '12px',
                    textAlign: 'center'
                }}>
                    <h4 style={{ marginBottom: 'var(--space-3)' }}>Ready to get started?</h4>
                    <p style={{ color: 'var(--text-secondary)', marginBottom: 'var(--space-6)' }}>
                        Download MeetApp and activate with your license key.
                    </p>
                    <div style={{ display: 'flex', gap: 'var(--space-4)', justifyContent: 'center', flexWrap: 'wrap' }}>
                        <a href="/download" className="btn-primary">
                            Download Now
                        </a>
                        <a href="/portal" className="btn-primary" style={{ background: 'transparent', color: 'var(--primary)', border: '1px solid var(--primary)', boxShadow: 'none' }}>
                            Get License Key
                        </a>
                    </div>
                </div>
            </div>
        </section>
    );
}
