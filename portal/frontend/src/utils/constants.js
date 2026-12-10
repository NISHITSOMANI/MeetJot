import { config } from '../config';

export const API_BASE = config.API_BASE_URL;
export const DOWNLOAD_URLS = {
    windows: `${API_BASE}/api/download/installer?os=windows`,
    mac: `${API_BASE}/api/download/installer?os=mac`,
    linux: `${API_BASE}/api/download/installer?os=linux`,
};
// Backward compatibility for existing imports in App.jsx
export const DOWNLOAD_URL = DOWNLOAD_URLS.windows;

export const DOWNLOAD_METADATA = {
    version: '0.1.0',
    releaseDate: 'January 9, 2026',
    platforms: {
        windows: {
            size: '~15 MB',
            sha256: 'To be calculated',
            os: 'Windows 10+ (64-bit)',
            icon: 'fa-windows'
        },
        mac: {
            size: '~18 MB',
            sha256: 'To be calculated',
            os: 'macOS 12+ (Universal)',
            icon: 'fa-apple'
        },
        linux: {
            size: '~20 MB',
            sha256: 'To be calculated',
            os: 'Ubuntu 20.04+ / Debian',
            icon: 'fa-linux'
        }
    }
};

export const NAV_LINKS = [
    { label: 'About', to: '/about' },
    { label: 'Activation', to: '/portal' },
    { label: 'Privacy', to: '/privacy' },
    { label: 'Terms', to: '/terms' },
    { label: 'Licensing', to: '/licensing' },
    { label: 'See Pricing', to: '/plans' },
];

export const TRUST_BADGES = [
    'Requires license key after install',
    'Internet required for first activation',
    'Built with Electron (open-source stack)',
];

export const FAQ_ITEMS = [
    {
        question: 'What if I change hardware?',
        answer:
            'Minor upgrades such as SSD swaps or adding storage are automatically tolerated. For major changes like a motherboard replacement, email support@meetapp.dev for a fast license reset.',
    },
    {
        question: 'Do I need an internet connection every time?',
        answer:
            'Only the first activation requires internet access. Afterwards, MeetApp works offline and performs occasional lightweight validation checks.',
    },
    {
        question: 'Is any personal data stored?',
        answer:
            'No. MeetApp stores only hashed hardware identifiers and license usage metadata needed to verify entitlement. Personal meetings, files, and settings stay on your device.',
    },
];

export const THEME_STORAGE_KEY = 'meetapp-theme';
