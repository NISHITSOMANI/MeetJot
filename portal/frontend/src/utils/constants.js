import { config } from '../config';

export const API_BASE = config.API_BASE_URL;

// Installers are published as GitHub Releases by .github/workflows/release.yml on every
// push to main that changes the app. This link always serves the newest one.
export const GITHUB_REPO = 'NISHITSOMANI/MeetJot';
export const INSTALLER_ASSET = 'MeetJot-Setup.exe';
export const LATEST_INSTALLER_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/${INSTALLER_ASSET}`;
export const DOWNLOAD_URL = config.INSTALLER_URL || LATEST_INSTALLER_URL;

// Fallback shown until the latest release details load (hooks/useLatestRelease.js).
export const DOWNLOAD_METADATA = {
    version: 'latest',
    releaseDate: 'Latest release',
    releaseUrl: `https://github.com/${GITHUB_REPO}/releases/latest`,
    platforms: {
        windows: {
            size: 'about 1 GB',
            sha256: 'Listed on the GitHub release page',
            os: 'Windows 10/11 (64-bit)',
            icon: 'fa-windows'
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
