import React, { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { AuthSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { useApp } from '../context/AppContext';
import { ReportFile, downloadFile, loadReportFiles } from '../data/reportsApi';

/** The files of a report on the server, listed on request. They open only after the virus scan. */
export const ReportFiles: React.FC<{ reportId: string; session: AuthSession }> = ({
  reportId,
  session,
}) => {
  const { state, showMessage } = useApp();
  const locale = state.locale;
  const [files, setFiles] = useState<ReportFile[] | null>(null);

  const handleList = async () => {
    try {
      setFiles(await loadReportFiles(session, reportId));
    } catch (err) {
      showMessage(apiErrorText(locale, err));
    }
  };

  const handleDownload = async (file: ReportFile) => {
    try {
      const url = URL.createObjectURL(await downloadFile(session, file.id));
      const link = document.createElement('a');
      link.href = url;
      link.download = file.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      showMessage(apiErrorText(locale, err));
    }
  };

  const buttonClass =
    'inline-flex items-center gap-1.5 text-xs font-bold text-[var(--primary)] cursor-pointer';
  if (!files) {
    return (
      <button type="button" onClick={() => void handleList()} data-testid="report_files_button" className={buttonClass}>
        <Paperclip className="w-3.5 h-3.5" />
        <span>{L10n.text(locale, 'reportFiles')}</span>
      </button>
    );
  }
  return (
    <ul data-testid="report_files_list" className="space-y-1 text-xs text-[var(--ink-muted)]">
      {files.length === 0 && <li>{L10n.text(locale, 'reportNoFiles')}</li>}
      {files.map((file) => (
        <li key={file.id}>
          {file.scan_status === 'clean' ? (
            <button type="button" onClick={() => void handleDownload(file)} className={buttonClass}>
              <Paperclip className="w-3.5 h-3.5" />
              <span>{file.filename}</span>
            </button>
          ) : (
            `${file.filename} · ${L10n.text(locale, file.scan_status === 'rejected' ? 'fileRejected' : 'fileScanning')}`
          )}
        </li>
      ))}
    </ul>
  );
};
