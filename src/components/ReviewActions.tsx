import React, { useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { L10n } from '../core/localization';
import { useApp } from '../context/AppContext';
import { InfrastructureObjectEntity, REVIEW_LIFECYCLES } from '../types/gis';
import { ModalSheet } from './CommonComponents';

/** Publish or return an object that waits for review; the server requires a reason for returning it. */
export const ReviewActions: React.FC<{ object: InfrastructureObjectEntity; compact?: boolean }> = ({
  object,
  compact = false,
}) => {
  const { state, approveObject, returnObject } = useApp();
  const locale = state.locale;
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (!REVIEW_LIFECYCLES.has(object.lifecycle)) return null;

  const size = compact ? 'px-3 py-2 text-xs' : 'flex-1 min-w-[160px] h-12 text-sm';
  const buttonClass = `${size} rounded-xl text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer`;

  const handleReturn = (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length === 0) return;
    returnObject(object.id, reason.trim());
    setReasonOpen(false);
    setReason('');
  };

  return (
    <>
      <button
        type="button"
        onClick={() => approveObject(object.id)}
        data-testid="passport_approve_publish_button"
        className={`${buttonClass} bg-[#4CAF50]`}
      >
        <CheckCircle2 className="w-4 h-4" />
        <span>{L10n.text(locale, 'publish')}</span>
      </button>
      {object.lifecycle !== 'approved' && (
        <button
          type="button"
          onClick={() => setReasonOpen(true)}
          data-testid="passport_reject_button"
          className={`${buttonClass} bg-[var(--error)]`}
        >
          <XCircle className="w-4 h-4" />
          <span>{L10n.text(locale, 'reject')}</span>
        </button>
      )}
      <ModalSheet
        open={reasonOpen}
        onClose={() => setReasonOpen(false)}
        title={L10n.text(locale, 'returnReason')}
        subtitle={`${object.code} · ${object.name}`}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleReturn} className="space-y-3.5">
          <textarea
            rows={3}
            required
            autoFocus
            maxLength={4000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-label={L10n.text(locale, 'returnReason')}
            data-testid="review_reason_input"
            className="w-full rounded-xl border border-[var(--outline)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)]"
          />
          <button
            type="submit"
            data-testid="review_reason_submit"
            className="w-full h-11 rounded-xl bg-[var(--error)] text-white text-sm font-bold cursor-pointer"
          >
            {L10n.text(locale, 'reject')}
          </button>
        </form>
      </ModalSheet>
    </>
  );
};
