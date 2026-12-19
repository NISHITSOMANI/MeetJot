export const config = {
    // Production builds call the backend on the same domain (Vercel serves it under /api).
    // Local dev (npm run dev) calls the uvicorn backend on port 9100. VITE_API_BASE_URL overrides both.
    // @ts-ignore
    API_BASE_URL: import.meta.env.VITE_API_BASE_URL || (import.meta.env.PROD ? '/api' : 'http://localhost:9100'),
    // Where the Download button sends people, e.g. a GitHub Releases asset. Unset: the backend's download endpoint.
    // @ts-ignore
    INSTALLER_URL: import.meta.env.VITE_INSTALLER_URL || '',
};
