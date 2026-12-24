import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { isNativePlatform } from './lib/native.ts';
import './index.css';

if (typeof window !== 'undefined' && !isNativePlatform()) {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(<App />);
