import { useState, useEffect } from 'react';

export function useAuthToken() {
    const [token, setToken] = useState(() => (typeof window !== 'undefined' ? localStorage.getItem('authToken') || '' : ''));

    useEffect(() => {
        if (typeof window === 'undefined') {
            return;
        }
        if (token) {
            localStorage.setItem('authToken', token);
        } else {
            localStorage.removeItem('authToken');
        }
    }, [token]);

    return [token, setToken];
}
