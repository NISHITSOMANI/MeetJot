import { useEffect, useState } from 'react';
import { DOWNLOAD_METADATA, DOWNLOAD_URL, GITHUB_REPO, INSTALLER_ASSET } from '../utils/constants';

function formatSize(bytes) {
    if (!bytes) return DOWNLOAD_METADATA.platforms.windows.size;
    return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

/**
 * Details of the newest published installer (GitHub Releases, built by
 * .github/workflows/release.yml). The download link itself always points at
 * ".../releases/latest/download/MeetJot-Setup.exe", so it is current even if this
 * lookup fails; the lookup only fills in version, size, date and checksum.
 */
export function useLatestRelease() {
    const [metadata, setMetadata] = useState({ ...DOWNLOAD_METADATA, downloadUrl: DOWNLOAD_URL });

    useEffect(() => {
        let cancelled = false;
        fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
            headers: { Accept: 'application/vnd.github+json' },
        })
            .then((res) => (res.ok ? res.json() : null))
            .then((release) => {
                if (cancelled || !release) return;
                const asset = (release.assets || []).find((a) => a.name === INSTALLER_ASSET);
                const published = release.published_at ? new Date(release.published_at) : null;
                setMetadata((prev) => ({
                    ...prev,
                    version: String(release.tag_name || prev.version).replace(/^v/, ''),
                    releaseDate: published
                        ? published.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
                        : prev.releaseDate,
                    releaseUrl: release.html_url || prev.releaseUrl,
                    platforms: {
                        ...prev.platforms,
                        windows: {
                            ...prev.platforms.windows,
                            size: formatSize(asset?.size),
                            sha256: asset?.digest ? String(asset.digest).replace(/^sha256:/, '') : prev.platforms.windows.sha256,
                        },
                    },
                }));
            })
            .catch(() => { /* keep the static fallback */ });
        return () => {
            cancelled = true;
        };
    }, []);

    return metadata;
}
