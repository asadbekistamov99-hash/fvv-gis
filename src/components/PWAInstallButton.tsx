import React, { useState } from 'react';
import { Download, Share, PlusSquare } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { L10n } from '../core/localization';
import { AppLocale } from '../types/gis';
import { ModalSheet } from './CommonComponents';

export const PWAInstallButton: React.FC<{
  locale: AppLocale;
  className?: string;
}> = ({ locale, className = '' }) => {
  const { isInstalled, isIOS, canPrompt, install } = usePWAInstall();
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  if (isInstalled || (!canPrompt && !isIOS)) {
    return null;
  }

  const handleClick = () => {
    if (canPrompt) {
      void install();
      return;
    }
    if (isIOS) {
      setIosGuideOpen(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        data-testid="pwa_install_button"
        aria-label={L10n.text(locale, 'pwaInstallTitle')}
        className={`min-h-[44px] w-full rounded-xl border border-[var(--primary)]/45 bg-[var(--primary-container)]/35 px-4 text-sm font-bold text-[var(--primary)] flex items-center justify-center gap-2 hover:bg-[var(--primary-container)]/60 cursor-pointer whitespace-nowrap transition-colors ${className}`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>{L10n.text(locale, 'pwaInstall')}</span>
      </button>

      <ModalSheet
        open={iosGuideOpen}
        onClose={() => setIosGuideOpen(false)}
        title={L10n.text(locale, 'pwaIOSGuideTitle')}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] flex items-center justify-center shrink-0">
              <Share className="w-4 h-4" />
            </div>
            <p className="text-sm text-[var(--ink)] pt-1">{L10n.text(locale, 'pwaIOSGuideStep1')}</p>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[var(--primary-container)] text-[var(--on-primary-container)] flex items-center justify-center shrink-0">
              <PlusSquare className="w-4 h-4" />
            </div>
            <p className="text-sm text-[var(--ink)] pt-1">{L10n.text(locale, 'pwaIOSGuideStep2')}</p>
          </div>

          <button
            type="button"
            onClick={() => setIosGuideOpen(false)}
            className="min-h-[44px] w-full rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold cursor-pointer"
          >
            OK
          </button>
        </div>
      </ModalSheet>
    </>
  );
};
