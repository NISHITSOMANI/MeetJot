import { useState, useEffect } from 'react';

/**
 * ProcessingStatus Component
 * Displays the real-time status of the AI processing pipeline
 * (Transcription -> Decision Extraction)
 */
export default function ProcessingStatus() {
    const [processingState, setProcessingState] = useState(null);
    const [showNotification, setShowNotification] = useState(false);

    useEffect(() => {
        // Check if we're in Electron environment
        if (!window.require) return;

        try {
            const { ipcRenderer } = window.require('electron');

            // Listen for processing state updates
            const handleProcessingState = (event, state) => {
                console.log('[ProcessingStatus] Received state:', state);
                setProcessingState(state);
                setShowNotification(true);

                // Auto-hide notification after 5 seconds if completed or error
                if (state.status === 'completed' || state.status === 'error') {
                    setTimeout(() => {
                        setShowNotification(false);
                    }, 5000);
                }
            };

            ipcRenderer.on('processing-state', handleProcessingState);

            return () => {
                ipcRenderer.removeListener('processing-state', handleProcessingState);
            };
        } catch (error) {
            console.error('[ProcessingStatus] Error setting up IPC:', error);
        }
    }, []);

    if (!showNotification || !processingState) {
        return null;
    }

    const getStatusColor = () => {
        switch (processingState.status) {
            case 'started':
                return '#3B82F6'; // Blue
            case 'completed':
                return '#10B981'; // Green
            case 'error':
                return '#EF4444'; // Red
            default:
                return '#6B7280'; // Gray
        }
    };

    const getStatusIcon = () => {
        switch (processingState.status) {
            case 'started':
                return '⏳';
            case 'completed':
                return '✅';
            case 'error':
                return '❌';
            default:
                return '📊';
        }
    };

    const getStageText = () => {
        switch (processingState.stage) {
            case 'transcription':
                return 'Transcribing audio...';
            case 'decision':
                return 'Extracting tasks and decisions...';
            case 'complete':
                return 'Processing complete!';
            case 'error':
                return 'Processing failed';
            default:
                return processingState.message || 'Processing...';
        }
    };

    return (
        <div
            style={{
                position: 'fixed',
                bottom: '24px',
                right: '24px',
                maxWidth: '400px',
                padding: '16px 20px',
                background: 'rgba(17, 24, 39, 0.95)',
                backdropFilter: 'blur(12px)',
                border: `2px solid ${getStatusColor()}`,
                borderRadius: '12px',
                boxShadow: '0 10px 40px rgba(0, 0, 0, 0.3)',
                zIndex: 9999,
                animation: 'slideInRight 0.3s ease-out'
            }}
        >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                <div
                    style={{
                        fontSize: '24px',
                        lineHeight: 1,
                        animation: processingState.status === 'started' ? 'pulse 2s infinite' : 'none'
                    }}
                >
                    {getStatusIcon()}
                </div>
                <div style={{ flex: 1 }}>
                    <div
                        style={{
                            fontWeight: '600',
                            fontSize: '15px',
                            color: getStatusColor(),
                            marginBottom: '4px'
                        }}
                    >
                        {processingState.status === 'started' && 'AI Processing'}
                        {processingState.status === 'completed' && 'Success'}
                        {processingState.status === 'error' && 'Error'}
                    </div>
                    <div
                        style={{
                            fontSize: '14px',
                            color: '#D1D5DB',
                            lineHeight: '1.5'
                        }}
                    >
                        {getStageText()}
                    </div>
                    {processingState.status === 'completed' && processingState.results && (
                        <div
                            style={{
                                marginTop: '12px',
                                padding: '8px 12px',
                                background: 'rgba(16, 185, 129, 0.1)',
                                borderRadius: '6px',
                                fontSize: '13px',
                                color: '#10B981'
                            }}
                        >
                            <div>📄 Transcript generated</div>
                            <div>🎯 Tasks extracted</div>
                        </div>
                    )}
                    {processingState.status === 'error' && (
                        <div
                            style={{
                                marginTop: '8px',
                                fontSize: '13px',
                                color: '#FCA5A5'
                            }}
                        >
                            {processingState.error || 'An error occurred during processing'}
                        </div>
                    )}
                </div>
                <button
                    onClick={() => setShowNotification(false)}
                    style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#9CA3AF',
                        cursor: 'pointer',
                        fontSize: '20px',
                        lineHeight: 1,
                        padding: '0',
                        marginLeft: '8px'
                    }}
                >
                    ×
                </button>
            </div>

            <style>{`
                @keyframes slideInRight {
                    from {
                        transform: translateX(100%);
                        opacity: 0;
                    }
                    to {
                        transform: translateX(0);
                        opacity: 1;
                    }
                }

                @keyframes pulse {
                    0%, 100% {
                        opacity: 1;
                    }
                    50% {
                        opacity: 0.5;
                    }
                }
            `}</style>
        </div>
    );
}
