export default function PrivacyPage() {
    return (
        <div className="layout-content">
            <div className="section-header">
                <h1 className="section-title">Privacy Policy</h1>
                <p className="section-subtitle">
                    Your data belongs to you. We're transparent about what we collect.
                </p>
            </div>

            <div className="grid-two" style={{ maxWidth: '1000px', margin: '0 auto', gap: '2rem' }}>
                <div className="glass-card">
                    <div style={{ color: 'var(--primary)', fontSize: '2rem', marginBottom: '1rem' }}>
                        <i className="fa-solid fa-server"></i>
                    </div>
                    <h3 style={{ marginBottom: '1rem' }}>What We Collect</h3>
                    <p style={{ marginBottom: '1rem' }}>
                        We only collect the absolute minimum data required for licensing:
                    </p>
                    <ul className="feature-list">
                        <li>Device Hardware ID (hashed)</li>
                        <li>Operating System Version</li>
                        <li>IP Address (during activation only)</li>
                    </ul>
                </div>

                <div className="glass-card">
                    <div style={{ color: 'var(--primary)', fontSize: '2rem', marginBottom: '1rem' }}>
                        <i className="fa-solid fa-ban"></i>
                    </div>
                    <h3 style={{ marginBottom: '1rem' }}>What We Don't Collect</h3>
                    <p style={{ marginBottom: '1rem' }}>
                        We believe in zero-knowledge architecture where possible:
                    </p>
                    <ul className="feature-list">
                        <li>No Meeting Content or Logs</li>
                        <li>No Personal Contact Lists</li>
                        <li>No Microphone/Camera Data</li>
                    </ul>
                </div>
            </div>

            <div className="glass-panel" style={{ maxWidth: '1000px', margin: '3rem auto 0' }}>
                <h3 style={{ marginBottom: '1.5rem', color: 'var(--primary)' }}>Data Usage & Storage</h3>
                <p style={{ marginBottom: '1.5rem' }}>
                    All licensing data is stored in SOC 2 compliant data centers in the United States. We do not sell your data to third parties. We do not use your data for advertising.
                </p>

                <h4 style={{ marginBottom: '1rem' }}>Local Storage</h4>
                <p style={{ marginBottom: '2rem' }}>
                    The MeetApp client stores your preferences and saved meeting links locally on your device. Uninstalling the application removes this data permanently.
                </p>

                <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '2rem 0' }} />

                <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
                    For privacy inquiries, contact <a href="mailto:privacy@meetapp.dev" style={{ color: 'var(--primary)' }}>privacy@meetapp.dev</a>
                </p>
            </div>
        </div>
    );
}
