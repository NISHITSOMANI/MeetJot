import { useEffect, useState } from 'react';
const { ipcRenderer } = window.require
    ? window.require('electron')
    : {
        on: () => { },
        removeListener: () => { },
        invoke: async () => ({ status: 'mock-mode', detail: 'Running in browser' })
    };

export default function RecordingDashboard() {
    const [recording, setRecording] = useState(false);
    const [status, setStatus] = useState('Idle');

    useEffect(() => {
        const handleTray = (_ev, action) => {
            if (action === 'start-recording') handleStart();
            if (action === 'stop-recording') handleStop();
        };
        ipcRenderer.on('tray-action', handleTray);
        return () => ipcRenderer.removeListener('tray-action', handleTray);
    }, []);

    async function handleStart() {
        setStatus('Starting...');
        try {
            const res = await ipcRenderer.invoke('record-start', { outdir: null });
            setRecording(true);
            setStatus(res.status || 'started');
        } catch (e) {
            setStatus('Error starting');
            console.error(e);
        }
    }

    async function handleStop() {
        setStatus('Stopping...');
        try {
            const res = await ipcRenderer.invoke('record-stop', {});
            setRecording(false);
            setStatus(res.status || 'stopped');
            if (res.mix) setStatus(`Saved: ${res.mix}`);
        } catch (e) {
            setStatus('Error stopping');
            console.error(e);
        }
    }

    return (
        <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                <h2>Recorder</h2>
                <div style={{ color: recording ? '#DC2626' : '#10B981', fontWeight: 600 }}>{recording ? 'Recording' : 'Idle'}</div>
            </div>

            <div style={{ display: 'flex', gap: '1rem', marginBottom: '1rem' }}>
                <button onClick={handleStart} style={{ padding: '0.8rem 1.2rem', borderRadius: 8, background: recording ? '#f3f4f6' : '#ef4444', color: 'white', border: 'none', cursor: recording ? 'not-allowed' : 'pointer' }} disabled={recording}>
                    Start Recording
                </button>
                <button onClick={handleStop} style={{ padding: '0.8rem 1.2rem', borderRadius: 8, background: recording ? '#10b981' : '#f3f4f6', color: recording ? 'white' : '#6b7280', border: 'none', cursor: recording ? 'pointer' : 'not-allowed' }} disabled={!recording}>
                    Stop Recording
                </button>
            </div>

            <div style={{ padding: '1rem', background: 'var(--bg-tertiary)', borderRadius: 8 }}>
                <strong>Status:</strong> <span style={{ marginLeft: '0.5rem' }}>{status}</span>
            </div>
        </div>
    );
}
