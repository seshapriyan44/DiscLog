import { useEffect, useState } from 'react';
import { Network } from '@capacitor/network';
import type { PluginListenerHandle } from '@capacitor/core';
import { isNativePlatform } from '../lib/native.ts';

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    let active = true;
    let handle: PluginListenerHandle | null = null;

    if (isNativePlatform()) {
      void Network.getStatus()
        .then((status) => {
          if (active) setIsOnline(status.connected);
        })
        .catch(() => {
          // Fall back to navigator.onLine
        });

      void Network.addListener('networkStatusChange', (status) => {
        if (active) setIsOnline(status.connected);
      })
        .then((listener) => {
          if (!active) {
            void listener.remove();
          } else {
            handle = listener;
          }
        })
        .catch(() => {
          // Fall back to browser events
        });
    }

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (handle) {
        void handle.remove();
      }
    };
  }, []);

  return isOnline;
}
