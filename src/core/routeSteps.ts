import { AppLocale } from '../types/gis';
import { L10n } from './localization';

/** A step as the routing service describes it; most streets on the map have no name. */
export interface RouteStep {
  name: string;
  distance_m: number;
  duration_s: number;
  maneuver?: { type?: string; modifier?: string; exit?: number };
}

const MODIFIERS: Record<string, [string, string, string]> = {
  left: ['Chapga buriling', 'Поверните налево', 'Turn left'],
  right: ['O‘ngga buriling', 'Поверните направо', 'Turn right'],
  'slight left': ['Biroz chapga', 'Держитесь левее', 'Bear left'],
  'slight right': ['Biroz o‘ngga', 'Держитесь правее', 'Bear right'],
  'sharp left': ['Keskin chapga buriling', 'Резко налево', 'Turn sharp left'],
  'sharp right': ['Keskin o‘ngga buriling', 'Резко направо', 'Turn sharp right'],
  uturn: ['Orqaga qayriling', 'Развернитесь', 'Make a U-turn'],
  straight: ['To‘g‘ri yuring', 'Двигайтесь прямо', 'Go straight'],
};

export function routeStepText(locale: AppLocale, step: RouteStep): string {
  const { type, modifier, exit } = step.maneuver ?? {};
  let action = L10n.pick(locale, ...MODIFIERS.straight);
  if (type === 'depart') {
    action = L10n.pick(locale, 'Yo‘lga chiqing', 'Начните движение', 'Set off');
  } else if (type === 'arrive') {
    action = L10n.pick(locale, 'Manzilga yetdingiz', 'Вы прибыли', 'You have arrived');
  } else if (type === 'roundabout' || type === 'rotary') {
    action = L10n.pick(locale, 'Aylanma harakat', 'Круговое движение', 'Roundabout');
    if (exit) action += ` (${L10n.pick(locale, `${exit}-chiqish`, `${exit}-й съезд`, `exit ${exit}`)})`;
  } else if (modifier && MODIFIERS[modifier]) {
    action = L10n.pick(locale, ...MODIFIERS[modifier]);
  }
  return step.name ? `${action} · ${step.name}` : action;
}
