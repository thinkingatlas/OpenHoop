import type { Language } from '@/data/types';
import { isIos } from '@/lib/platform';

import coreEn from './en.json';
import coreNl from './nl.json';
import activityEn from './sections/activity.en.json';
import activityNl from './sections/activity.nl.json';
import backupEn from './sections/backup.en.json';
import backupNl from './sections/backup.nl.json';
import bandEn from './sections/band.en.json';
import bandNl from './sections/band.nl.json';
import coachEn from './sections/coach.en.json';
import coachNl from './sections/coach.nl.json';
import dailyEn from './sections/daily.en.json';
import dailyNl from './sections/daily.nl.json';
import explainEn from './sections/explain.en.json';
import explainNl from './sections/explain.nl.json';
import findEn from './sections/find.en.json';
import findNl from './sections/find.nl.json';
import healthEn from './sections/health.en.json';
import healthNl from './sections/health.nl.json';
import helpEn from './sections/help.en.json';
import helpNl from './sections/help.nl.json';
import journalEn from './sections/journal.en.json';
import journalNl from './sections/journal.nl.json';
import strengthEn from './sections/strength.en.json';
import strengthNl from './sections/strength.nl.json';
import lookBackEn from './sections/lookBack.en.json';
import lookBackNl from './sections/lookBack.nl.json';
import manageEn from './sections/manage.en.json';
import manageNl from './sections/manage.nl.json';
import onboardingEn from './sections/onboarding.en.json';
import onboardingNl from './sections/onboarding.nl.json';
import planEn from './sections/plan.en.json';
import planNl from './sections/plan.nl.json';
import readinessEn from './sections/readiness.en.json';
import readinessNl from './sections/readiness.nl.json';
import remindersEn from './sections/reminders.en.json';
import remindersNl from './sections/reminders.nl.json';
import routeEn from './sections/route.en.json';
import routeNl from './sections/route.nl.json';
import sleepEn from './sections/sleep.en.json';
import sleepNl from './sections/sleep.nl.json';
import settingsEn from './sections/settings.en.json';
import settingsNl from './sections/settings.nl.json';
import stravaEn from './sections/strava.en.json';
import stravaNl from './sections/strava.nl.json';
import updatesEn from './sections/updates.en.json';
import updatesNl from './sections/updates.nl.json';
import vitalEn from './sections/vital.en.json';
import vitalNl from './sections/vital.nl.json';
import trainingEn from './sections/training.en.json';
import trainingNl from './sections/training.nl.json';

const nl = { ...coreNl, ...manageNl, ...dailyNl, ...activityNl, ...healthNl, ...coachNl, ...strengthNl, ...routeNl, ...stravaNl, ...explainNl, ...readinessNl, ...planNl, ...sleepNl, ...onboardingNl, ...journalNl, ...bandNl, ...settingsNl, ...trainingNl, ...vitalNl, ...findNl, ...helpNl, ...backupNl, ...updatesNl, ...lookBackNl, ...remindersNl };
const en = { ...coreEn, ...manageEn, ...dailyEn, ...activityEn, ...healthEn, ...coachEn, ...strengthEn, ...routeEn, ...stravaEn, ...explainEn, ...readinessEn, ...planEn, ...sleepEn, ...onboardingEn, ...journalEn, ...bandEn, ...settingsEn, ...trainingEn, ...vitalEn, ...findEn, ...helpEn, ...backupEn, ...updatesEn, ...lookBackEn, ...remindersEn };

export type TranslationKey = keyof typeof nl;
export type TranslationParams = Record<string, string | number>;

const dictionaries: Record<Language, Record<TranslationKey, string>> = { nl, en };

export const allTranslations: Readonly<Record<Language, Readonly<Record<string, string>>>> = { nl, en };

export const KNOWN_REASONS = ['no-data', 'low-coverage', 'no-sleep', 'missing-signal', 'needs-history', 'no-profile', 'implausible-sleep', 'implausible-heart-rate'] as const;
export type KnownReason = (typeof KNOWN_REASONS)[number];

const APPLE_HEALTH: Readonly<Record<Language, string>> = { en: 'Apple Health', nl: 'Apple Gezondheid' };

export function healthStoreName(language: Language): string {
  return isIos() ? APPLE_HEALTH[language] : 'Health Connect';
}

export function translate(language: Language, key: TranslationKey, params?: TranslationParams): string {
  return dictionaries[language][key].replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params?.[name] ?? (name === 'store' ? healthStoreName(language) : undefined);
    return value === undefined ? match : String(value);
  });
}

export function isTranslationKey(key: string): key is TranslationKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

export function countKey<K extends TranslationKey>(count: number, one: K, other: K): K {
  return count === 1 ? one : other;
}

export function detectLanguage(languageCode: string | null | undefined): Language {
  return languageCode === 'nl' ? 'nl' : 'en';
}

export function isKnownReason(reason: string): reason is KnownReason {
  return (KNOWN_REASONS as readonly string[]).includes(reason);
}

export function reasonKey(reason: string | null): TranslationKey {
  if (reason === null) return 'reason.no-data';
  return isKnownReason(reason) ? `reason.${reason}` : 'reason.unknown';
}

export function reasonText(language: Language, reason: string | null): string {
  return translate(language, reasonKey(reason));
}
