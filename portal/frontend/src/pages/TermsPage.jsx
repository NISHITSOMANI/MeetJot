export default function TermsPage() {
    return (
        <div className="layout-content">
            <div className="section-header">
                <h1 className="section-title">Terms of Service</h1>
                <p className="section-subtitle">
                    Please read these terms carefully before using MeetApp.
                </p>
            </div>

            <div className="glass-panel" style={{ maxWidth: '900px', margin: '0 auto' }}>
                <div style={{ padding: '0 1rem' }}>
                    <h3 style={{ marginBottom: '1rem', color: 'var(--primary)' }}>1. Acceptance of Terms</h3>
                    <p style={{ marginBottom: '2rem' }}>
                        By downloading, installing, or using the MeetApp software ("Service"), you agree to be bound by these Terms. If you disagree with any part of the terms, you may not access the Service.
                    </p>

                    <h3 style={{ marginBottom: '1rem', color: 'var(--primary)' }}>2. Licensing</h3>
                    <p style={{ marginBottom: '1rem' }}>
                        MeetApp is licensed, not sold. We grant you a revocable, non-exclusive, non-transferable, limited license to download, install and use the Application strictly in accordance with the terms of this Agreement.
                    </p>
                    <ul className="feature-list" style={{ marginBottom: '2rem' }}>
                        <li>Individual License: Strictly for personal, non-commercial use on a single device.</li>
                        <li>Commercial License: Required for any business or professional use.</li>
                    </ul>

                    <h3 style={{ marginBottom: '1rem', color: 'var(--primary)' }}>3. Restrictions</h3>
                    <p style={{ marginBottom: '2rem' }}>
                        You agree not to, and you will not permit others to: license, sell, rent, lease, assign, distribute, transmit, host, outsource, disclose or otherwise commercially exploit the Application or make the Application available to any third party.
                    </p>

                    <h3 style={{ marginBottom: '1rem', color: 'var(--primary)' }}>4. Termination</h3>
                    <p style={{ marginBottom: '2rem' }}>
                        We may terminate or suspend your license immediately, without prior notice or liability, for any reason whatsoever, including without limitation if you breach the Terms.
                    </p>

                    <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '3rem 0' }} />

                    <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
                        Last updated: January 9, 2026
                    </p>
                </div>
            </div>
        </div>
    );
}
