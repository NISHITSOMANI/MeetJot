import { FAQ_ITEMS } from '../../utils/constants';

export default function ReleaseNotesSection() {
    return (
        <section className="section-container layout-content">
            <div className="section-header">
                <h2 className="section-title">Release Notes & FAQ</h2>
                <p className="section-subtitle">
                    Current version details, known issues, and answers to common questions.
                </p>
            </div>

            <div className="grid-two">
                <div className="glass-panel">
                    <h3 style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <span style={{ fontSize: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-clipboard-list"></i></span>
                        Changelog
                    </h3>
                    <ul className="feature-list">
                        <li>0.1.0 — Initial hackathon release with device-based activation</li>
                        <li>Preview licensing portal for issuing activation responses</li>
                        <li>Added tolerance rules for common hardware upgrades</li>
                    </ul>
                </div>

                <div className="glass-panel">
                    <h3 style={{ marginBottom: '1.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <span style={{ fontSize: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-triangle-exclamation"></i></span>
                        Known Issues
                    </h3>
                    <ul className="feature-list">
                        <li>Unsigned build triggers Windows SmartScreen prompt</li>
                        <li>License portal requires manual page refresh after long inactivity</li>
                        <li>Linux and macOS builds planned but not yet available</li>
                    </ul>
                </div>
            </div>

            <div className="glass-panel" style={{ marginTop: '2rem' }}>
                <h3 style={{ marginBottom: '2rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <span style={{ fontSize: '1.5rem', color: 'var(--primary)' }}><i className="fa-solid fa-comments"></i></span>
                    Frequently Asked Questions
                </h3>
                <div style={{ display: 'grid', gap: '1.5rem' }}>
                    {FAQ_ITEMS.map((item) => (
                        <div
                            key={item.question}
                            style={{
                                padding: '1.5rem',
                                background: 'var(--bg-tertiary)',
                                borderRadius: '12px',
                                border: '1px solid var(--border)'
                            }}
                        >
                            <strong style={{ display: 'block', marginBottom: '0.75rem', color: 'var(--text-primary)', fontSize: '1.0625rem' }}>
                                {item.question}
                            </strong>
                            <span style={{ color: 'var(--text-secondary)', lineHeight: '1.7' }}>
                                {item.answer}
                            </span>
                        </div>
                    ))}
                </div>
            </div>

            <div style={{
                marginTop: '3rem',
                padding: '1.5rem',
                background: 'var(--bg-tertiary)',
                borderRadius: '12px',
                borderLeft: '4px solid var(--primary)',
                color: 'var(--text-secondary)',
                fontSize: '0.9375rem'
            }}>
                <strong style={{ display: 'block', marginBottom: '0.5rem', color: 'var(--text-primary)' }}>
                    Architecture Overview
                </strong>
                Electron client ↔ HTTPS licensing API ↔ datastore with salted, hashed hardware identifiers. No personal productivity data leaves the device.
            </div>
        </section>
    );
}
