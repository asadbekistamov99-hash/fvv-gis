import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { L10n } from '../core/localization';
import { AppLocale } from '../types/gis';

export const OfflineIndicator: React.FC<{ locale: AppLocale }> = ({ locale }) => {
  const [offline, setOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa_offline_indicator"
      className="fixed bottom-20 md:bottom-5 left-4 right-4 md:left-auto md:right-5 md:max-w-sm z-40 rounded-xl border border-[var(--tertiary)]/50 bg-[var(--tertiary-container)] text-[var(--on-tertiary-container)] px-3.5 py-2.5 text-xs font-semibold shadow-lg flex items-center gap-2.5"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>{L10n.text(locale, 'pwaOfflineNotice')}</span>
    </div>
  );
};
