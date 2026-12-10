import { Link } from 'react-router-dom';
import { TRUST_BADGES } from '../../utils/constants';
import HeroImage from '../../assets/hero section.png';

export default function HeroSection({ openDownload, metadata }) {
    const { version } = metadata;

    return (
        <section className="hero-wrapper">
            <div className="hero-bg">
                <img src={HeroImage} alt="MeetApp Interface" />
            </div>
            <div className="hero-overlay"></div>

            <div className="hero-content">
                <h1 className="hero-title">
                    Secure meetings,<br />
                    <span className="gradient-text">simply delivered.</span>
                </h1>

                <p className="hero-subtitle">
                    The professional meeting platform with privacy-first licensing. Native performance, enterprise security, and simple deployment—no admin rights required.
                </p>

                <div className="hero-cta">
                    <button type="button" className="btn-primary" onClick={openDownload}>
                        Download for Windows
                    </button>
                    <Link to="/plans" className="btn-secondary">
                        View Plans →
                    </Link>
                </div>

                <div style={{
                    marginTop: '3rem',
                    display: 'flex',
                    justifyContent: 'center',
                    gap: '2rem',
                    flexWrap: 'wrap',
                    opacity: 0.8,
                    fontSize: '0.9375rem',
                    color: 'rgba(255, 255, 255, 0.8)'
                }}>
                    <span>Trusted by 10,000+ developers</span>
                    <span style={{ opacity: 0.5 }}>•</span>
                    <span>SHA-256 Verified</span>
                    <span style={{ opacity: 0.5 }}>•</span>
                    <span>Open Source Client</span>
                </div>
            </div >
        </section >
    );
}
