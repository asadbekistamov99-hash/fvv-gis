import { AppLocale } from '../types/gis';
import { L10n } from './localization';

export interface PassportFieldDef {
  key: string;
  kind: 'number' | 'text' | 'date' | 'datetime' | 'select';
  labelUz: string;
  labelRu: string;
  labelEn: string;
  placeholder?: string;
  /** The choices of a 'select' field. */
  options?: { value: string; labelUz: string; labelRu: string; labelEn: string }[];
}

const f = (
  key: string,
  kind: PassportFieldDef['kind'],
  labelUz: string,
  labelRu: string,
  labelEn: string,
  placeholder?: string
): PassportFieldDef => ({ key, kind, labelUz, labelRu, labelEn, placeholder });

const DIAMETER = f('diameter_mm', 'number', 'Diametri (mm)', 'Диаметр (мм)', 'Diameter (mm)', '250');
const LENGTH = f('length_m', 'number', 'Uzunligi (m)', 'Длина (м)', 'Length (m)', '420');
const DEPTH = f('depth_m', 'number', 'Chuqurligi (m)', 'Глубина (м)', 'Depth (m)', '1.8');
const PRESSURE = f('pressure_kpa', 'number', 'Bosim (kPa)', 'Давление (кПа)', 'Pressure (kPa)', '380');

const COMMON = [
  f('manufacturer', 'text', 'Ishlab chiqaruvchi', 'Производитель', 'Manufacturer'),
  f('material', 'text', 'Material', 'Материал', 'Material'),
  f('installation_date', 'date', 'O‘rnatilgan sana', 'Дата установки', 'Installation date'),
  f('notes', 'text', 'Izoh', 'Примечание', 'Notes'),
];
/** The value the server keeps for a hydrant that a fire engine cannot get to. */
export const ACCESS_BLOCKED = 'blocked';
const option = (value: string, labelUz: string, labelRu: string, labelEn: string) => ({
  value,
  labelUz,
  labelRu,
  labelEn,
});
const HYDRANT: PassportFieldDef[] = [
  {
    ...f('installation_type', 'select', 'O‘rnatilishi', 'Установка', 'Installation'),
    options: [
      option('underground', 'Yer osti', 'Подземный', 'Underground'),
      option('above_ground', 'Yer usti', 'Надземный', 'Above ground'),
    ],
  },
  f('hydrant_type', 'text', 'Gidrant turi yoki markasi', 'Тип или марка гидранта', 'Hydrant type or model'),
  {
    ...f('accessibility_status', 'select', 'Yong‘in mashinasi bora oladimi', 'Подъезд для пожарной машины', 'Fire engine access'),
    options: [
      option('accessible', 'Ha, bemalol', 'Свободный', 'Clear'),
      option('restricted', 'Qiyin', 'Затруднён', 'Difficult'),
      option(ACCESS_BLOCKED, 'Yo‘q, to‘silgan', 'Перекрыт', 'Blocked'),
    ],
  },
  f('visible_condition', 'text', 'Tashqi ko‘rinishi (qopqoq, zang, sizish)', 'Внешнее состояние (крышка, ржавчина, течь)', 'Visible condition (cover, rust, leaks)'),
  f('nominal_pressure_kpa', 'number', 'Tarmoqdagi me’yoriy bosim (kPa)', 'Номинальное давление сети (кПа)', 'Nominal network pressure (kPa)', '400'),
  f('measured_pressure_kpa', 'number', 'O‘lchangan bosim (kPa)', 'Измеренное давление (кПа)', 'Measured pressure (kPa)', '420'),
  f('flow_lps', 'number', 'Suv sarfi (L/s)', 'Расход воды (л/с)', 'Water flow (L/s)', '28'),
  f('measurement_date', 'datetime', 'O‘lchov sanasi', 'Дата измерения', 'Measurement date'),
  f('connection_diameter_mm', 'number', 'Ulanish diametri (mm)', 'Диаметр подключения (мм)', 'Connection diameter (mm)', '100'),
  f('measurement_method', 'text', 'O‘lchash usuli yoki asbobi', 'Метод или прибор измерения', 'Measuring method or device'),
];
const WATER = [DIAMETER, LENGTH, DEPTH, PRESSURE];
const STORAGE = [
  f('capacity_m3', 'number', 'Sig‘imi (m³)', 'Объём (м³)', 'Capacity (m³)', '1500'),
  DEPTH,
];
const PUMP = [
  f('pump_power_kw', 'number', 'Nasos quvvati (kW)', 'Мощность насоса (кВт)', 'Pump power (kW)', '75'),
  PRESSURE,
];
const SEWER = [
  DIAMETER,
  DEPTH,
  LENGTH,
  f('blockage_status', 'text', 'Tiqilish holati', 'Состояние засора', 'Blockage status'),
];
const GAS = [
  DIAMETER,
  PRESSURE,
  f('classification', 'text', 'Tasnifi', 'Классификация', 'Classification'),
];
const ELECTRICAL = [
  f('voltage_kv', 'number', 'Kuchlanish (kV)', 'Напряжение (кВ)', 'Voltage (kV)', '10'),
  f('power_kva', 'number', 'Quvvati (kVA)', 'Мощность (кВА)', 'Power (kVA)', '630'),
  f('cable_type', 'text', 'Kabel turi', 'Тип кабеля', 'Cable type'),
];

/** Keys must exist in the category's passport model in services/api/app/services/passports.py. */
const BY_CATEGORY: Record<string, PassportFieldDef[]> = {
  fire_hydrant: HYDRANT,
  water_pipeline: WATER,
  water_network: WATER,
  reservoir: STORAGE,
  emergency_water_source: STORAGE,
  pumping_station: PUMP,
  sewer_pipeline: SEWER,
  sewer_manhole: SEWER,
  drainage: SEWER,
  gas_pipeline: GAS,
  gas_valve: GAS,
  electrical_cable: ELECTRICAL,
  substation: ELECTRICAL,
};

export function passportFieldsFor(categoryId: string): PassportFieldDef[] {
  return [...(BY_CATEGORY[categoryId] ?? []), ...COMMON];
}

export function parsePassport(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function passportFieldText(field: PassportFieldDef, value: unknown): string {
  if (value === null || value === undefined) return '';
  return field.kind === 'datetime' ? String(value).slice(0, 10) : String(value);
}

/** The value as people read it, with the chosen option in their language. */
export function passportFieldDisplay(locale: AppLocale, field: PassportFieldDef, value: unknown): string {
  const text = passportFieldText(field, value);
  const chosen = field.options?.find((o) => o.value === text);
  return chosen ? L10n.pick(locale, chosen.labelUz, chosen.labelRu, chosen.labelEn) : text;
}

/** The server refuses a measured value whose date is unknown. */
export function lacksMeasurementDate(categoryId: string, texts: Record<string, string>): boolean {
  const filled = (key: string) => Boolean(texts[key]?.trim());
  return (
    categoryId === 'fire_hydrant' &&
    (filled('measured_pressure_kpa') || filled('flow_lps')) &&
    !filled('measurement_date')
  );
}

/** Applies the form's text to a passport, leaving values the form did not change exactly as they were. */
export function applyPassportFields(
  passport: Record<string, unknown>,
  categoryId: string,
  texts: Record<string, string>
): Record<string, unknown> {
  const next = { ...passport };
  for (const field of passportFieldsFor(categoryId)) {
    const text = texts[field.key]?.trim();
    if (text === undefined || text === passportFieldText(field, passport[field.key])) continue;
    if (text === '') next[field.key] = null;
    else if (field.kind === 'number') next[field.key] = Number(text);
    else if (field.kind === 'datetime') next[field.key] = `${text}T00:00:00+05:00`;
    else next[field.key] = text;
  }
  return next;
}
