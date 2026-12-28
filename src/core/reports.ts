import {
  AppLocale,
  CategoryEntity,
  CitizenReportEntity,
  InfrastructureObjectEntity,
} from '../types/gis';
import { localizedCategoryName } from './geoUtils';
import { L10n } from './localization';

export const REPORT_CATEGORIES = [
  { id: 'infrastructure_fault', uz: 'Infratuzilma nosozligi', ru: 'Неисправность объекта', en: 'Infrastructure fault' },
  { id: 'fire', uz: 'Yong‘in xavfi', ru: 'Пожарная опасность', en: 'Fire hazard' },
  { id: 'flood', uz: 'Suv toshqini / Sizib chiqish', ru: 'Подтопление / Утечка', en: 'Flood / Leak' },
  { id: 'gas_leak', uz: 'Gaz hidi / Quvur', ru: 'Запах газа / Трубопровод', en: 'Gas leak / Pipeline' },
  { id: 'other', uz: 'Boshqa', ru: 'Другое', en: 'Other' },
];

/** Marks a report made by dropping an emergency pin; an infrastructure category id follows. */
const EMERGENCY_PREFIX = 'emergency:';
const CLOSED_STATUSES = new Set(['resolved', 'closed', 'rejected']);

export function emergencyCategory(categoryId: string): string {
  return `${EMERGENCY_PREFIX}${categoryId}`;
}

export function isEmergencyReport(report: Pick<CitizenReportEntity, 'category'>): boolean {
  return report.category.startsWith(EMERGENCY_PREFIX);
}

export function reportCategoryLabel(
  locale: AppLocale,
  category: string,
  categories: CategoryEntity[]
): string {
  if (category.startsWith(EMERGENCY_PREFIX)) {
    const object = categories.find((c) => c.id === category.slice(EMERGENCY_PREFIX.length));
    const label = L10n.text(locale, 'entityEmergencyIncident');
    return object ? `${label} · ${localizedCategoryName(object, locale)}` : label;
  }
  const known = REPORT_CATEGORIES.find((c) => c.id === category);
  return known ? L10n.pick(locale, known.uz, known.ru, known.en) : category;
}

/** A number short enough to read out; the server's id is a UUID. */
export function reportNumber(reportId: string): string {
  return `#${reportId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

/** The map marker of an emergency report that is still open. */
const INCIDENT_ID_PREFIX = 'emg-';

/** Whether a map marker is a citizen's emergency report rather than a registered object. */
export const isIncident = ({ id }: { id: string }) => id.startsWith(INCIDENT_ID_PREFIX);

export function toIncident(report: CitizenReportEntity): InfrastructureObjectEntity | null {
  if (!isEmergencyReport(report) || !report.geometryJson) return null;
  if (CLOSED_STATUSES.has(report.status)) return null;
  const number = reportNumber(report.id).slice(1);
  return {
    id: `${INCIDENT_ID_PREFIX}${report.id}`,
    code: `EMG-${number}`,
    name: report.description.split(':')[0].slice(0, 80),
    description: report.description,
    categoryId: report.category.slice(EMERGENCY_PREFIX.length),
    regionId: report.regionId ?? '',
    districtId: null,
    geometryJson: report.geometryJson,
    operationalStatus: 'faulty',
    lifecycle: 'submitted',
    sensitivity: 'internal',
    version: 1,
    passportJson: '{}',
    accuracyM: null,
    updatedAt: report.updatedAt,
    isSynthetic: report.isSynthetic,
  };
}
