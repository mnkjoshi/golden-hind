// Tracks the browser's online/offline state.
import { useEffect, useState } from 'react';

export default function useOnline() {
    const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
    useEffect(() => {
        const up = () => setOnline(true), down = () => setOnline(false);
        window.addEventListener('online', up);
        window.addEventListener('offline', down);
        return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
    }, []);
    return online;
}
