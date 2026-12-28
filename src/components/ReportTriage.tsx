import React, { useMemo, useState } from 'react';
import { reportsSession, useApp } from '../context/AppContext';
import { formatDateTime } from '../core/dateTime';
import { localizedRegionName } from '../core/geoUtils';
import { L10n } from '../core/localization';
import { reportCategoryLabel, reportNumber } from '../core/reports';
import { EmptyPanel, SectionCard, StatusPill } from './CommonComponents';
import { ReportFiles } from './ReportFiles';

const REPORT_STATUS_OPTIONS = ['received', 'triaged', 'in_progress', 'resolved', 'closed'];

/** Citizens' reports within the reach of the administrator or regional supervisor who is signed in. */
export const ReportTriage: React.FC = () => {
  const { state, regions, categories, managedReports, updateCitizenReportStatus } = useApp();
  const locale = state.locale;
  const session = reportsSession();
  const regionsById = useMemo(() => new Map(regions.map((r) => [r.id, r])), [regions]);
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({});

  return (
    <div className="space-y-3">
      {!session || managedReports.length === 0 ? (
        <EmptyPanel locale={locale} />
      ) : (
        managedReports.map((rep) => (
          <SectionCard key={rep.id}>
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-[var(--primary)]">
                  {reportNumber(rep.id)} · {reportCategoryLabel(locale, rep.category, categories)}
                </span>
                <StatusPill value={rep.status} locale={locale} />
              </div>
              <p className="text-sm font-semibold text-[var(--ink)]">{rep.description}</p>
              <p className="text-xs text-[var(--ink-muted)]">
                {[
                  rep.regionId && regionsById.has(rep.regionId)
                    ? localizedRegionName(regionsById.get(rep.regionId)!, locale)
                    : null,
                  rep.contactPhone,
                  `${L10n.text(locale, 'reportWritten')}: ${formatDateTime(rep.reportedAt)}`,
                  `${L10n.text(locale, 'received')}: ${formatDateTime(rep.createdAt)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <ReportFiles reportId={rep.id} session={session} />
              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <input
                  type="text"
                  data-testid="admin_report_resolution"
                  value={resolutionDrafts[rep.id] ?? rep.resolution ?? ''}
                  onChange={(e) =>
                    setResolutionDrafts((prev) => ({ ...prev, [rep.id]: e.target.value }))
                  }
                  placeholder={L10n.pick(
                    locale,
                    'Izoh / yechim...',
                    'Комментарий / решение...',
                    'Resolution note...'
                  )}
                  className="flex-1 h-9 rounded-xl border border-[var(--outline)] bg-[var(--bg)] px-3 text-xs text-[var(--ink)]"
                />
                <div className="flex gap-1.5 flex-wrap">
                  {REPORT_STATUS_OPTIONS.map((st) => (
                    <button
                      key={st}
                      type="button"
                      data-testid={`admin_report_status_${st}`}
                      onClick={() =>
                        updateCitizenReportStatus(
                          rep.id,
                          st,
                          resolutionDrafts[rep.id] ?? rep.resolution ?? null
                        )
                      }
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer ${
                        rep.status === st
                          ? 'bg-[var(--primary)] text-[var(--on-primary)] border-[var(--primary)]'
                          : 'bg-[var(--surface-elevated)]/60 text-[var(--ink)] border-[var(--outline)]/50'
                      }`}
                    >
                      {L10n.text(locale, st)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </SectionCard>
        ))
      )}
    </div>
  );
};
