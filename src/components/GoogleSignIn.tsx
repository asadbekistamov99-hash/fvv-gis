import React, { useEffect, useRef, useState } from 'react';
import { LogIn } from 'lucide-react';
import {
  loadGoogleIdentity,
  renderGoogleButton,
  requestAndroidCredential,
} from '../core/googleIdentity';
import { L10n } from '../core/localization';
import { AppLocale } from '../types/gis';

/** Google's own button on the web; in the Android app, the accounts of the phone. */
export const GoogleSignIn: React.FC<{
  locale: AppLocale;
  clientId: string;
  busy: boolean;
  onCredential: (credential: string) => void;
}> = ({ locale, clientId, busy, onCredential }) => {
  const inAndroidApp = Boolean(window.FvvAndroid);
  const buttonRef = useRef<HTMLDivElement | null>(null);
  const onCredentialRef = useRef(onCredential);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    onCredentialRef.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    if (inAndroidApp) return;
    let active = true;
    setFailed(false);
    loadGoogleIdentity()
      .then((identity) => {
        if (!active || !buttonRef.current) return;
        renderGoogleButton(identity, buttonRef.current, clientId, locale, (credential) =>
          onCredentialRef.current(credential)
        );
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [inAndroidApp, clientId, locale, attempt]);

  const signInOnPhone = async () => {
    setFailed(false);
    try {
      const credential = await requestAndroidCredential(clientId);
      if (credential) onCredential(credential);
    } catch {
      setFailed(true);
    }
  };

  if (inAndroidApp) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void signInOnPhone()}
          data-testid="auth_google_button"
          className="w-full h-12 rounded-full border border-[var(--outline)] bg-white text-[#1f1f1f] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <LogIn className="w-4 h-4" />
          <span>{L10n.text(locale, 'googleContinue')}</span>
        </button>
        {failed && (
          <p
            data-testid="auth_google_failed"
            className="text-xs font-semibold text-center text-[var(--error)]"
          >
            {L10n.text(locale, 'googleLoadFailedMsg')}
          </p>
        )}
      </div>
    );
  }

  if (failed) {
    return (
      <div className="space-y-2 text-center">
        <p data-testid="auth_google_failed" className="text-xs font-semibold text-[var(--error)]">
          {L10n.text(locale, 'googleLoadFailedMsg')}
        </p>
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="px-4 h-10 rounded-xl border border-[var(--outline)] text-xs font-bold text-[var(--ink)] cursor-pointer"
        >
          {L10n.text(locale, 'retry')}
        </button>
      </div>
    );
  }

  return (
    <div
      ref={buttonRef}
      data-testid="auth_google_button"
      aria-busy={busy}
      className={`min-h-11 flex justify-center ${busy ? 'pointer-events-none opacity-50' : ''}`}
    />
  );
};
