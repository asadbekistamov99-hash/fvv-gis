import React from 'react';
import { Paperclip } from 'lucide-react';
import { AuthSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { useApp } from '../context/AppContext';
import { ServerFile, downloadFile } from '../data/filesApi';

export const FILE_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 text-xs font-bold text-[var(--primary)] cursor-pointer';

/** Files on the server. They open only after the virus scan. */
export const FileList: React.FC<{ files: ServerFile[]; session: AuthSession }> = ({
  files,
  session,
}) => {
  const { state, showMessage } = useApp();
  const locale = state.locale;

  const handleDownload = async (file: ServerFile) => {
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

  return (
    <ul data-testid="file_list" className="space-y-1 text-xs text-[var(--ink-muted)]">
      {files.length === 0 && <li>{L10n.text(locale, 'noFiles')}</li>}
      {files.map((file) => (
        <li key={file.id}>
          {file.scan_status === 'clean' ? (
            <button type="button" onClick={() => void handleDownload(file)} className={FILE_BUTTON_CLASS}>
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
