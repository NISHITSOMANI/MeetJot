import { Link } from 'react-router-dom';

export default function PlansPage() {
    return (
        <section className="layout-content">
            <div className="section-header">
                <h2 className="section-title">One simple price</h2>
                <p className="section-subtitle">
                    Start for free with our individual developer license, or contact us for enterprise-grade deployments.
                </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '2rem', marginTop: '3rem' }}>
                {/* Individual Plan */}
                <div className="glass-card" style={{
                    border: '2px solid var(--primary)',
                    position: 'relative',
                    transform: 'scale(1.02)',
                    boxShadow: 'var(--shadow-xl)'
                }}>

                    <div className="text-center" style={{ paddingTop: '1rem' }}>
                        <h3 style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>Individual</h3>
                        <div style={{ fontSize: '4rem', fontWeight: '800', fontFamily: 'var(--font-display)', margin: '1.5rem 0', color: 'var(--text-primary)' }}>
                            $0
                        </div>
                        <p style={{ color: 'var(--text-secondary)', marginBottom: '2rem' }}>
                            Free forever for personal use on a single device.
                        </p>
                    </div>

                    <ul className="feature-list" style={{ marginBottom: '2rem' }}>
                        <li>1 Device License</li>
                        <li>Community Support</li>
                        <li>Personal Use Only</li>
                        <li>Basic Device Fingerprinting</li>
                        <li>Standard Security Features</li>
                    </ul>

                    <Link to="/download" className="btn-primary" style={{ display: 'block', textAlign: 'center', width: '100%' }}>
                        Download Now
                    </Link>

                    <p style={{ marginTop: '1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.875rem' }}>
                        No credit card required
                    </p>
                </div>

                {/* Organization Plan */}
                <div className="glass-panel" style={{ opacity: 0.85 }}>
                    <div className="text-center" style={{ paddingTop: '1rem' }}>
                        <h3 style={{ fontSize: '1.5rem', marginBottom: '0.5rem', color: 'var(--text-secondary)' }}>Organization</h3>
                        <div style={{ fontSize: '4rem', fontWeight: '700', fontFamily: 'var(--font-display)', margin: '1.5rem 0', color: 'var(--text-muted)' }}>
                            Custom
                        </div>
                        <p style={{ color: 'var(--text-secondary)', marginBottom: '2rem' }}>
                            Volume licensing for teams with centralized management.
                        </p>
                    </div>

                    <ul className="feature-list" style={{ marginBottom: '2rem', opacity: 0.7 }}>
                        <li>Unlimited Device Seats</li>
                        <li>Priority Email & Phone Support</li>
                        <li>Self-Service Admin Portal</li>
                        <li>Advanced Hardware Tolerance</li>
                        <li>Commercial Use Allowed</li>
                        <li>SSO & Audit Logging</li>
                    </ul>

                    <button disabled className="btn-primary" style={{ width: '100%', background: 'var(--bg-muted)', color: 'var(--text-muted)', cursor: 'not-allowed', boxShadow: 'none' }}>
                        Coming Soon
                    </button>

                    <p style={{ marginTop: '1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.875rem' }}>
                        Targeting Q3 2026
                    </p>
                </div>
            </div>

            {/* Comparison Table */}
            <div className="section-container">
                <div className="section-header" style={{ marginBottom: '2rem' }}>
                    <h2 className="section-title">Compare Features</h2>
                    <p className="section-subtitle">Detailed breakdown of what's included in each plan.</p>
                </div>

                <div className="glass-panel" style={{ padding: '0', overflow: 'hidden' }}>
                    <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                            <thead>
                                <tr style={{ borderBottom: '2px solid var(--border)', background: 'var(--bg-subtle)' }}>
                                    <th style={{ padding: '1.5rem', textAlign: 'left', color: 'var(--text-primary)', fontWeight: '600' }}>Feature</th>
                                    <th style={{ padding: '1.5rem', textAlign: 'center', fontWeight: '600', color: 'var(--text-primary)' }}>Individual</th>
                                    <th style={{ padding: '1.5rem', textAlign: 'center', fontWeight: '600', color: 'var(--text-primary)' }}>Organization</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                                    <td style={{ padding: '1.25rem 1.5rem', fontWeight: '500' }}>Device Limit</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>1 Device</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Unlimited</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                                    <td style={{ padding: '1.25rem 1.5rem', fontWeight: '500' }}>Support Level</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Community</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Priority 24/7</td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                                    <td style={{ padding: '1.25rem 1.5rem', fontWeight: '500' }}>Commercial Use</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-xmark" style={{ color: 'var(--text-muted)' }}></i></td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-check" style={{ color: 'var(--primary)' }}></i></td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                                    <td style={{ padding: '1.25rem 1.5rem', fontWeight: '500' }}>Admin Portal</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-xmark" style={{ color: 'var(--text-muted)' }}></i></td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-check" style={{ color: 'var(--primary)' }}></i></td>
                                </tr>
                                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                                    <td style={{ padding: '1.25rem 1.5rem', fontWeight: '500' }}>SSO Integration</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-xmark" style={{ color: 'var(--text-muted)' }}></i></td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-check" style={{ color: 'var(--primary)' }}></i></td>
                                </tr>
                                <tr>
                                    <td style={{ padding: '1.25rem 1.5rem', fontWeight: '500' }}>Audit Logs</td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-xmark" style={{ color: 'var(--text-muted)' }}></i></td>
                                    <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}><i className="fa-solid fa-check" style={{ color: 'var(--primary)' }}></i></td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {/* Pricing FAQ */}
            <div className="section-container">
                <div className="section-header">
                    <h2 className="section-title">Common Questions</h2>
                    <p className="section-subtitle">Everything you need to know about our pricing and licensing.</p>
                </div>

                <div className="grid-two">
                    <div className="glass-card">
                        <h4 style={{ marginBottom: '0.75rem' }}>Do I need a credit card?</h4>
                        <p style={{ margin: 0 }}>No. The Individual plan is completely free and requires no payment information. Just download and activate.</p>
                    </div>
                    <div className="glass-card">
                        <h4 style={{ marginBottom: '0.75rem' }}>Can I move my license?</h4>
                        <p style={{ margin: 0 }}>Yes. You can request a license reset via our support portal if you get a new computer or upgrade major hardware.</p>
                    </div>
                    <div className="glass-card">
                        <h4 style={{ marginBottom: '0.75rem' }}>What counts as commercial use?</h4>
                        <p style={{ margin: 0 }}>Using the software for paid client work or within a company with more than 10 employees requires a Commercial license (coming soon).</p>
                    </div>
                    <div className="glass-card">
                        <h4 style={{ marginBottom: '0.75rem' }}>Is the software open source?</h4>
                        <p style={{ margin: 0 }}>The client is open source for transparency, but the licensing server and proprietary codecs are closed source.</p>
                    </div>
                </div>
            </div>

            {/* CTA */}
            <div className="text-center" style={{ marginTop: '4rem', padding: '3rem', background: 'var(--bg-subtle)', borderRadius: '16px' }}>
                <h3 style={{ marginBottom: '1rem' }}>Still have questions?</h3>
                <p style={{ marginBottom: '2rem', color: 'var(--text-secondary)' }}>Our team is available to help you find the right plan for your needs.</p>
                <a href="mailto:contact@meetapp.dev" className="btn-secondary">Contact Sales</a>
            </div>
        </section>
    );
}
