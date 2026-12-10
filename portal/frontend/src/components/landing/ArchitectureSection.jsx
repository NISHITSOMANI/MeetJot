export default function ArchitectureSection() {
    return (
        <section className="section-container layout-content">
            <div className="section-header">
                <h2 className="section-title">Designed for modern teams</h2>
                <p className="section-subtitle">
                    MeetApp blends a lightweight Electron shell with a licensing service that tolerates hardware upgrades while keeping abuse in check.
                </p>
            </div>

            <div className="grid-three">
                <div className="glass-card">
                    <div style={{ fontSize: '3rem', marginBottom: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-bolt"></i></div>
                    <h3 style={{ marginBottom: '1rem' }}>Electron Desktop App</h3>
                    <p style={{ color: 'var(--text-secondary)' }}>
                        Native-feeling UI with auto-updates disabled by default and a minimal runtime footprint.
                    </p>
                </div>

                <div className="glass-card">
                    <div style={{ fontSize: '3rem', marginBottom: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-server"></i></div>
                    <h3 style={{ marginBottom: '1rem' }}>Server-Validated Licensing</h3>
                    <p style={{ color: 'var(--text-secondary)' }}>
                        License keys are checked against anonymized hardware fingerprints to authorize one device per seat.
                    </p>
                </div>

                <div className="glass-card">
                    <div style={{ fontSize: '3rem', marginBottom: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-fingerprint"></i></div>
                    <h3 style={{ marginBottom: '1rem' }}>Privacy-First Fingerprinting</h3>
                    <p style={{ color: 'var(--text-secondary)' }}>
                        Only hashed identifiers are transmitted. Minor hardware changes remain valid to avoid unnecessary friction.
                    </p>
                </div>
            </div>
        </section>
    );
}
