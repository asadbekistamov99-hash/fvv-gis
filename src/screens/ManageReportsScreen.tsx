import React from 'react';
import { ReportTriage } from '../components/ReportTriage';
import { useApp } from '../context/AppContext';
import { L10n } from '../core/localization';

export const ManageReportsScreen: React.FC = () => {
  const { state } = useApp();
  return (
    <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-4">
      <h2 className="font-display text-xl font-extrabold text-[var(--ink)]">
        {L10n.text(state.locale, 'adminReportsTriage')}
      </h2>
      <ReportTriage />
    </div>
  );
};
