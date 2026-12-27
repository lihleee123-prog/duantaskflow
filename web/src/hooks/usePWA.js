/**
 * usePWA
 * Quản lý: cài app (beforeinstallprompt), SW update available.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

export function usePWA() {
  const [installPrompt, setInstallPrompt] = useState(null);
  const [canInstall, setCanInstall] = useState(false);

  // SW update state từ vite-plugin-pwa
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegistered(reg) {
      // Kiểm tra update mỗi 60 giây (hữu ích khi app mở lâu)
      if (reg) {
        setInterval(() => reg.update(), 60_000);
      }
    },
    onRegisterError(err) {
      console.warn('[SW] Register error:', err);
    },
  });

  // Bắt sự kiện "Add to Home Screen"
  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
      setCanInstall(true);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  // Ẩn nút install sau khi app đã cài
  useEffect(() => {
    const handler = () => {
      setCanInstall(false);
      setInstallPrompt(null);
    };
    window.addEventListener('appinstalled', handler);
    return () => window.removeEventListener('appinstalled', handler);
  }, []);

  const install = useCallback(async () => {
    if (!installPrompt) return false;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setCanInstall(false);
      setInstallPrompt(null);
    }
    return outcome === 'accepted';
  }, [installPrompt]);

  const applyUpdate = useCallback(() => {
    updateServiceWorker(true);
  }, [updateServiceWorker]);

  return { canInstall, install, needRefresh, applyUpdate };
}
