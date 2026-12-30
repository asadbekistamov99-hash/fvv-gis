import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  ClipboardCheck,
  Clock,
  Database,
  FileWarning,
  Map as MapIcon,
  Route as RouteIcon,
  ShieldAlert,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { L10n } from '../core/localization';
import { AppRoute, categoryGroupFromId } from '../types/gis';
import { SectionCard, StatusPill, SyntheticBadge } from '../components/CommonComponents';
import { statusColor } from '../theme/colors';

function isDateOverdue(dateStr: string | null | undefined, todayIso: string): boolean {
  if (!dateStr) return false;
  return dateStr.slice(0, 10) < todayIso;
}

export const DashboardScreen: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({
  onNavigate,
}) => {
  const { state, regions, allObjects, allReports, syncQueue, auditLogs } = useApp();
  const locale = state.locale;
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const stats = useMemo(() => {
    const total = allObjects.length;
    const openReports = allReports.filter(
      (r) => r.status !== 'resolved' && r.status !== 'closed' && r.status !== 'rejected'
    ).length;
    const hazardous = allObjects.filter(
      (o) => categoryGroupFromId(o.categoryId) === 'HAZARDS' || o.operationalStatus === 'faulty'
    ).length;
    const overdue = allObjects.filter((o) => isDateOverdue(o.nextInspectionDate, todayIso)).length;
    const pendingSync = syncQueue.filter((q) => q.status === 'pending' || q.status === 'failed').length;
    const conflictCount = syncQueue.filter((q) => q.status === 'conflict').length;
    return { total, openReports, hazardous, overdue, pendingSync, conflictCount };
  }, [allObjects, allReports, syncQueue, todayIso]);

  const statusBreakdown = useMemo(() => {
    const keys = [
      'working',
      'under_maintenance',
      'faulty',
      'temporarily_unavailable',
      'not_inspected',
    ];
    return keys.map((key) => {
      const count = allObjects.filter((o) => o.operationalStatus === key).length;
      return {
        key,
        label: L10n.text(locale, key),
        count,
        color: statusColor(key),
        pct: allObjects.length > 0 ? Math.round((count / allObjects.length) * 100) : 0,
      };
    });
  }, [allObjects, locale]);

  const regionalStats = useMemo(() => {
    return regions
      .map((region) => {
        const objs = allObjects.filter((o) => o.regionId === region.id);
        const faulty = objs.filter((o) => o.operationalStatus === 'faulty').length;
        const reports = allReports.filter((r) => r.regionId === region.id).length;
        return {
          id: region.id,
          name:
            locale === 'ru' ? region.nameRu : locale === 'en' ? region.nameEn : region.nameUz,
          total: objs.length,
          faulty,
          reports,
        };
      })
      .sort((a, b) => b.total - a.total);
  }, [allObjects, allReports, locale, regions]);

  const maxRegionTotal = Math.max(1, ...regionalStats.map((r) => r.total));

  const reportByStatus = useMemo(() => {
    const statuses = ['received', 'in_progress', 'assigned', 'queued_offline', 'resolved', 'rejected'];
    return statuses.map((s) => ({
      status: s,
      count: allReports.filter((r) => r.status === s).length,
    }));
  }, [allReports]);

  return (
    <div className="p-4 lg:p-6 max-w-6xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <SyntheticBadge locale={locale} />
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--surface-elevated)] border border-[var(--outline)]/40 text-[11px] font-bold text-[var(--ink-muted)]">
              <Database className="w-3.5 h-3.5" aria-hidden="true" />
              {L10n.text(locale, 'storageMode')}: {state.storageBackend.toUpperCase()}
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[var(--ink)]">
            {L10n.text(locale, 'dashboard')}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--ink-muted)] mt-0.5">
            {L10n.pick(
              locale,
              'Barcha ko‘rsatkichlar SINTETIK DEMO ma’lumotlar asosida real vaqtda hisoblanmoqda.',
              'Все показатели вычисляются локально на основе СИНТЕТИЧЕСКИХ ДЕМО-данных.',
              'All metrics are computed live from SYNTHETIC DEMO local data.'
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate({ name: 'map' })}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--primary)] text-[var(--on-primary)] text-sm font-bold cursor-pointer hover:opacity-95"
          >
            <MapIcon className="w-4 h-4" />
            {L10n.text(locale, 'map')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate({ name: 'report' })}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[var(--outline)] bg-[var(--surface)] text-sm font-bold text-[var(--ink)] cursor-pointer hover:bg-[var(--surface-elevated)]"
          >
            <FileWarning className="w-4 h-4" />
            {L10n.text(locale, 'report')}
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => onNavigate({ name: state.isEmployee ? 'registry' : 'map' })}
          className="text-left rounded-[20px] p-4 bg-[var(--surface)] border border-[var(--outline)]/45 hover:border-[var(--primary)]/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[var(--ink-muted)]">
              {L10n.text(locale, 'totalObjects')}
            </span>
            <Building2 className="w-5 h-5 text-[var(--primary)]" />
          </div>
          <p className="font-display text-3xl font-extrabold text-[var(--ink)] tabular-nums">
            {stats.total}
          </p>
          <p className="text-[11px] text-[var(--ink-muted)] mt-1">
            {regions.length} {L10n.pick(locale, 'ta viloyat', 'регионов', 'regions')}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate({ name: state.account ? 'myReports' : 'auth' })}
          className="text-left rounded-[20px] p-4 bg-[var(--surface)] border border-[var(--outline)]/45 hover:border-[var(--primary)]/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[var(--ink-muted)]">
              {L10n.text(locale, 'openReports')}
            </span>
            <FileWarning className="w-5 h-5 text-amber-400" />
          </div>
          <p className="font-display text-3xl font-extrabold text-amber-400 tabular-nums">
            {stats.openReports}
          </p>
          <p className="text-[11px] text-[var(--ink-muted)] mt-1">
            {L10n.pick(locale, 'Jami murojaatlar:', 'Всего:', 'Total:')} {allReports.length}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate({ name: 'map' })}
          className="text-left rounded-[20px] p-4 bg-[var(--surface)] border border-[var(--outline)]/45 hover:border-red-500/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[var(--ink-muted)]">
              {L10n.text(locale, 'hazardousObjects')}
            </span>
            <ShieldAlert className="w-5 h-5 text-[var(--error)]" />
          </div>
          <p className="font-display text-3xl font-extrabold text-[var(--error)] tabular-nums">
            {stats.hazardous}
          </p>
          <p className="text-[11px] text-[var(--ink-muted)] mt-1">
            {L10n.pick(locale, 'Gaz, elektr va nosozlar', 'Газ, электро и аварии', 'Gas, power & faulty')}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate({ name: state.isEmployee ? 'inspections' : 'map' })}
          className="text-left rounded-[20px] p-4 bg-[var(--surface)] border border-[var(--outline)]/45 hover:border-orange-400/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[var(--ink-muted)]">
              {L10n.text(locale, 'overdueInspections')}
            </span>
            <Clock className="w-5 h-5 text-orange-400" />
          </div>
          <p className="font-display text-3xl font-extrabold text-orange-400 tabular-nums">
            {stats.overdue}
          </p>
          <p className="text-[11px] text-[var(--ink-muted)] mt-1">
            {L10n.pick(locale, 'Muddati o‘tgan obyektlar', 'Требуют проверки', 'Past due date')}
          </p>
        </button>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SectionCard
          title={L10n.pick(
            locale,
            'Obyektlar holati bo‘yicha taqsimot (DEMO)',
            'Распределение по состоянию (ДЕМО)',
            'Status distribution (DEMO)'
          )}
        >
          <div className="space-y-3">
            {statusBreakdown.map((item) => (
              <div key={item.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-[var(--ink)]">{item.label}</span>
                  <span className="font-mono tabular-nums text-[var(--ink-muted)]">
                    {item.count} ({item.pct}%)
                  </span>
                </div>
                <div className="h-3 rounded-full bg-[var(--surface-elevated)] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${Math.max(item.count > 0 ? 4 : 0, item.pct)}%`, backgroundColor: item.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>

        <SectionCard
          title={L10n.pick(
            locale,
            'Murojaatlar holati va sinxronlash (DEMO)',
            'Статусы обращений и очередь (ДЕМО)',
            'Reports & sync queue (DEMO)'
          )}
        >
          <div className="flex flex-wrap gap-2 mb-4">
            {reportByStatus.map((item) => (
              <div
                key={item.status}
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--surface-elevated)]/70 border border-[var(--outline)]/35"
              >
                <StatusPill value={item.status} locale={locale} />
                <span className="font-mono text-sm font-extrabold text-[var(--ink)] tabular-nums">
                  {item.count}
                </span>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--outline)]/35">
            <button
              type="button"
              onClick={() => onNavigate({ name: 'sync' })}
              className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-elevated)]/60 hover:bg-[var(--surface-elevated)] text-left cursor-pointer"
            >
              <div>
                <p className="text-xs text-[var(--ink-muted)] font-semibold">
                  {L10n.text(locale, 'queue')}
                </p>
                <p className="font-display text-xl font-extrabold text-[var(--ink)] tabular-nums">
                  {stats.pendingSync}
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-[var(--ink-muted)]" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate({ name: 'sync' })}
              className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-elevated)]/60 hover:bg-[var(--surface-elevated)] text-left cursor-pointer"
            >
              <div>
                <p className="text-xs text-[var(--ink-muted)] font-semibold">
                  {L10n.text(locale, 'conflict')}
                </p>
                <p className="font-display text-xl font-extrabold text-[var(--error)] tabular-nums">
                  {stats.conflictCount}
                </p>
              </div>
              <AlertTriangle className="w-4 h-4 text-[var(--error)]" />
            </button>
          </div>
        </SectionCard>
      </div>

      {/* Regional Chart */}
      <SectionCard
        title={L10n.pick(
          locale,
          '14 ta hudud bo‘yicha statistika (DEMO)',
          'Статистика по 14 регионам (ДЕМО)',
          '14-region summary (DEMO)'
        )}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
          {regionalStats.map((reg) => (
            <div key={reg.id} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[var(--ink)] truncate pr-2">{reg.name}</span>
                <span className="font-mono text-[var(--ink-muted)] tabular-nums shrink-0">
                  {reg.total} obyekt
                  {reg.faulty > 0 && (
                    <span className="text-[var(--error)] ml-1.5">· {reg.faulty} nosoz</span>
                  )}
                  {reg.reports > 0 && (
                    <span className="text-amber-400 ml-1.5">· {reg.reports} mur.</span>
                  )}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-[var(--surface-elevated)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--primary)]"
                  style={{ width: `${Math.max(reg.total > 0 ? 5 : 0, Math.round((reg.total / maxRegionTotal) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Quick Actions + Audit Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <SectionCard
          title={L10n.pick(locale, 'Tezkor bo‘limlar', 'Быстрые переходы', 'Quick actions')}
        >
          <div className="space-y-2">
            {[
              {
                label: L10n.text(locale, 'inspections'),
                icon: ClipboardCheck,
                route: { name: 'inspections' } as AppRoute,
              },
              {
                label: L10n.text(locale, 'route'),
                icon: RouteIcon,
                route: { name: 'routes' } as AppRoute,
              },
              {
                label: L10n.text(locale, 'sync'),
                icon: Database,
                route: { name: 'sync' } as AppRoute,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.route)}
                  className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[var(--surface-elevated)]/65 hover:bg-[var(--surface-elevated)] text-sm font-bold text-[var(--ink)] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-4 h-4 text-[var(--primary)]" />
                    {item.label}
                  </span>
                  <ArrowRight className="w-4 h-4 text-[var(--ink-muted)]" />
                </button>
              );
            })}
          </div>
        </SectionCard>

        <SectionCard
          title={L10n.text(locale, 'auditLogTitle')}
          className="lg:col-span-2"
        >
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {auditLogs.slice(0, 8).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 px-3 py-2 rounded-xl bg-[var(--surface-elevated)]/55 border border-[var(--outline)]/25 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-[var(--ink)] truncate">
                    {entry.entityLabel}{' '}
                    <span className="font-normal text-[var(--ink-muted)]">· {entry.details}</span>
                  </p>
                  <p className="text-[11px] text-[var(--ink-muted)]">
                    {entry.actorName} ({entry.actorRole})
                  </p>
                </div>
                <span className="font-mono text-[10px] text-[var(--ink-muted)] shrink-0">
                  {entry.createdAt.replace('T', ' ').slice(0, 16)}
                </span>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>
    </div>
  );
};
