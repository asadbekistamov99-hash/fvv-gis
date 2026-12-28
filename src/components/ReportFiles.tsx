import React, { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { AuthSession } from '../core/authSession';
import { L10n, apiErrorText } from '../core/localization';
import { useApp } from '../context/AppContext';
import { ServerFile, loadFiles } from '../data/filesApi';
import { FILE_BUTTON_CLASS, FileList } from './FileList';

/** The files of a report on the server, listed on request. */
export const ReportFiles: React.FC<{ reportId: string; session: AuthSession }> = ({
  reportId,
  session,
}) => {
  const { state, showMessage } = useApp();
  const [files, setFiles] = useState<ServerFile[] | null>(null);

  const handleList = async () => {
    try {
      setFiles(await loadFiles(session, { report_id: reportId }));
    } catch (err) {
      showMessage(apiErrorText(state.locale, err));
    }
  };

  if (files) return <FileList files={files} session={session} />;
  return (
    <button
      type="button"
      onClick={() => void handleList()}
      data-testid="report_files_button"
      className={FILE_BUTTON_CLASS}
    >
      <Paperclip className="w-3.5 h-3.5" />
      <span>{L10n.text(state.locale, 'reportFiles')}</span>
    </button>
  );
};
