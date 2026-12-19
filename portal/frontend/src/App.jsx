import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useEffect } from 'react';
const { ipcRenderer } = window.require ? window.require('electron') : { on: () => { }, removeListener: () => { } };
import { useTheme } from './hooks/useTheme';
import { useLatestRelease } from './hooks/useLatestRelease';

import MarketingLayout from './layouts/MarketingLayout';
import LandingPage from './pages/LandingPage';
import PlansPage from './pages/PlansPage';
import DownloadPage from './pages/DownloadPage';
import LicensingPage from './pages/LicensingPage';
import PrivacyPage from './pages/PrivacyPage';
import TermsPage from './pages/TermsPage';
import AboutPage from './pages/AboutPage';
import PortalPage from './pages/PortalPage';

export default function App() {
    const [theme, toggleTheme] = useTheme();
    const navigate = useNavigate();
    const release = useLatestRelease();

    useEffect(() => {
        if (!ipcRenderer || !ipcRenderer.on) return;
        const handler = (_e, path) => {
            try {
                if (path) navigate(path);
            } catch (e) { /* ignore */ }
        };
        ipcRenderer.on('navigate', handler);
        return () => ipcRenderer.removeListener('navigate', handler);
    }, [navigate]);

    return (
        <Routes>
            <Route element={<MarketingLayout theme={theme} onToggleTheme={toggleTheme} downloadUrl={release.downloadUrl} metadata={release} />}>
                <Route index element={<LandingPage />} />
                <Route path="plans" element={<PlansPage />} />
                <Route path="download" element={<DownloadPage />} />
                <Route path="licensing" element={<LicensingPage />} />
                <Route path="privacy" element={<PrivacyPage />} />
                <Route path="terms" element={<TermsPage />} />
                <Route path="about" element={<AboutPage />} />
                <Route path="portal" element={<PortalPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    );
}
