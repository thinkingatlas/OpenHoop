import type { ReactElement, ReactNode } from 'react';

import { AppDataContext, LiveDataContext } from '@/data/context';
import { createFixtureDays, createFixtureDevice, createFixtureSettings } from '@/data/fixtureSource';
import { DEFAULT_ALARM_PLAN } from '@/data/alarm';
import { EMPTY_REMINDERS, type ReminderActions } from '@/data/reminders';
import { IDLE_CALCULATION } from '@/data/calculationChoice';
import { NO_BACKGROUND_VIEW } from '@/data/backgroundSync/view';
import { NO_BACKUP, type BackupActions } from '@/data/backup/state';
import type { AlarmActions, AppData, BandActions, EcgActions, Language, LiveData, LiveDataStore, MotionActions, RawStreamActions, StrengthActions } from '@/data/types';
import { defaultHealthConnectState } from '@/data/healthConnectState';
import { emptyUpdateState } from '@/data/updateCheck';
import { defaultUserData } from '@/data/userData';
import { ViewRangeProvider } from '@/data/ViewRangeProvider';

import { ExplainProvider } from '@/ui/explain/ExplainProvider';

import { StravaHost, makeStrava } from './strava';

export const FIXTURE_NOW = new Date('2026-11-25T12:00:00Z');

export function fixtureStrengthActions(): StrengthActions {
  return {
    saveExercise: async () => true,
    removeExercise: async () => true,
    saveTemplate: async () => 1,
    removeTemplate: async () => true,
    startSession: async () => 1,
    addSessionExercise: async () => true,
    removeSessionExercise: async () => true,
    logSet: async () => true,
    updateSet: async () => true,
    removeSet: async () => true,
    setSetPhase: async () => true,
    finishSession: async () => true,
    setSessionRpe: async () => true,
    removeSession: async () => true,
  };
}

export function fixtureBandActions(): BandActions {
  return {
    buzz: async () => true,
    buzzIfConnected: async () => true,
    stopBuzz: async () => true,
    setHeartRateBroadcast: async () => true,
    writeConfig: async () => true,
    restoreConfig: async () => true,
    syncClock: async () => true,
    rename: async () => true,
  };
}

export function fixtureAlarmActions(): AlarmActions {
  return { save: async () => 'on-band', ring: async () => true };
}

export function fixtureReminderActions(): ReminderActions {
  return {
    add: async () => 'added',
    remove: async () => undefined,
    done: async () => undefined,
    snooze: async () => undefined,
    setLead: async () => undefined,
    setSettings: async () => undefined,
    loadToBand: async () => true,
    clearBand: async () => true,
    testBuzz: async () => true,
    findCalendars: async () => undefined,
    setCalendar: async () => undefined,
  };
}

export function fixtureEcgActions(): EcgActions {
  return { start: async () => 1, stop: () => undefined, samples: async () => [], remove: async () => true, setSymptoms: async () => true };
}

export function fixtureMotionActions(): MotionActions {
  return { setHighRate: async () => true, setAutoSets: async () => true, detectSets: async () => 0, setBandRecording: async () => true, liveReps: async () => null, resumeStream: async () => undefined };
}

export function fixtureRawStreams(): RawStreamActions {
  return { start: async () => true, stop: async () => undefined, setBandRecording: async () => true, imuSeconds: () => [], opticalSeconds: () => [] };
}

export function fixtureBackupActions(): BackupActions {
  const noop = async (): Promise<void> => undefined;
  return {
    make: noop,
    save: noop,
    share: noop,
    discardCopy: () => undefined,
    choose: noop,
    inspect: noop,
    restore: noop,
    cancelRestore: () => undefined,
    clearRestored: noop,
    acceptRestoreUndone: noop,
    setReminder: async () => true,
    tryKept: noop,
    deleteKept: async () => true,
  };
}

export type AppDataOverrides = Partial<AppData & LiveData>;

export function fixtureLiveData(overrides: AppDataOverrides = {}): LiveData {
  return {
    live: overrides.live ?? { active: false, heartRate: null, lastRrMs: null, updatedAt: null },
    syncProgress: overrides.syncProgress ?? null,
    pendingDelete: overrides.pendingDelete ?? null,
    ecgLive: overrides.ecgLive ?? { active: false, elapsedMs: 0, samples: 0, tail: [], quality: null },
    rawLive: overrides.rawLive ?? { owners: { developer: [], workout: [] }, imu: null, optical: null },
  };
}

export function staticLiveStore(data: LiveData): LiveDataStore {
  return { subscribe: () => () => undefined, getSnapshot: () => data };
}

export function fixtureAppData(language: Language = 'en', overrides: AppDataOverrides = {}): AppData {
  const { live: _live, syncProgress: _syncProgress, pendingDelete: _pendingDelete, ecgLive: _ecgLive, rawLive: _rawLive, ...appOverrides } = overrides;
  const noop = async (): Promise<void> => undefined;
  return {
    ready: true,
    storageProblem: null,
    notice: null,
    clearNotice: () => undefined,
    days: createFixtureDays(FIXTURE_NOW),
    sleepEdits: [],
    sleepEditLimits: { napMaxS: 4 * 3_600, sleepMaxS: 16 * 3_600 },
    device: createFixtureDevice(FIXTURE_NOW),
    profile: { birthYear: null, maxHeartRate: null },
    settings: createFixtureSettings(language, FIXTURE_NOW),
    userData: { ...defaultUserData(), onboardingDone: true },
    bodyMeasurements: [],
    labResults: [],
    cuffReadings: [],
    cycle: { periods: [], symptoms: [], pregnancy: null },
    strength: { customExercises: [], templates: [], sessions: [] },
    strengthActions: fixtureStrengthActions(),
    journalNotes: [],
    vendorData: { cycles: [], sleeps: [], workouts: [], journal: [] },
    vendorImportedAt: null,
    algoChoices: {},
    observedMaxHr: null,
    calculation: IDLE_CALCULATION,
    calculationFailure: null,
    scan: async () => [],
    pair: noop,
    unpairBand: async () => ({ bond: 'forgotten', alarmStillSet: false }),
    sync: noop,
    startLive: noop,
    reportLiveLoad: () => undefined,
    readBandConfig: noop,
    bandActions: fixtureBandActions(),
    alarm: { plan: DEFAULT_ALARM_PLAN, armed: null, events: [], problem: null, smartAvailable: true, smartLog: [] },
    alarmActions: fixtureAlarmActions(),
    reminders: EMPTY_REMINDERS,
    reminderActions: fixtureReminderActions(),
    ecgRecordings: [],
    ecgWrist: 'left',
    ecgActions: fixtureEcgActions(),
    rawStreams: fixtureRawStreams(),
    motion: { highRate: false, autoSets: false, bandRecording: false, sets: {} },
    motionActions: fixtureMotionActions(),
    stopLive: noop,
    exportData: noop,
    exportDays: noop,
    storageStats: async () => null,
    chargeHistory: async () => [],
    bandEvents: async () => [],
    consoleLines: async () => [],
    syncDiagnostics: async () => ({ unknownFrames: null, clockOffsetS: null, readPage: null, writePage: null, trimPage: null }),
    wearDetection: async () => null,
    lastSignal: () => null,
    historySamples: async () => null,
    exportHistorySamples: async () => true,
    deleteAllData: async () => true,
    listDonationDays: async () => [],
    buildDonation: async () => {
      throw new Error('buildDonation is not stubbed in this test');
    },
    saveDonation: async () => ({ kind: 'cancelled' }),
    shareDonationPart: noop,
    discardDonation: () => undefined,
    backup: NO_BACKUP,
    backupActions: fixtureBackupActions(),
    backgroundSync: NO_BACKGROUND_VIEW,
    backgroundSyncActions: {
      set: async () => true,
      openBatterySettings: () => true,
      checkBand: async () => ({ permission: true, bluetoothOn: true, paired: true, unrestrictedBattery: null, problem: null }),
    },
    updateProfile: noop,
    setAlgoChoice: async () => true,
    previewCalculation: noop,
    updateSettings: noop,
    updateUserData: async () => true,
    saveBodyMeasurement: async () => true,
    removeBodyMeasurement: async () => true,
    saveLabResult: async () => true,
    removeLabResult: async () => true,
    saveCuffReading: async () => true,
    removeCuffReading: async () => true,
    savePeriod: async () => true,
    removePeriod: async () => true,
    saveSymptom: async () => true,
    removeSymptom: async () => true,
    savePregnancy: async () => true,
    removePregnancy: async () => true,
    removeAllCycleData: async () => true,
    saveJournalNote: async () => true,
    removeJournalNote: async () => true,
    importVendorFiles: async () => null,
    importSampleFiles: async () => null,
    removeVendorData: async () => true,
    heartRateBetween: async () => [],
    spo2Between: async () => [],
    hrvSeries: async () => [],
    skinTempSeries: async () => [],
    motionSeries: async () => [],
    respiratorySeries: async () => [],
    beatIntervalsCsv: async () => 'local_time,unix_s,rr_ms\r\n',
    sleepStagesBetween: async () => [],
    routeFor: async () => [],
    inbox: [],
    update: emptyUpdateState(),
    whatsNew: null,
    checkForUpdate: noop,
    dismissWhatsNew: () => undefined,
    notificationPermission: 'undetermined',
    refreshNotifications: noop,
    setNotificationsEnabled: async () => 'granted',
    requestNotificationPermission: async () => 'granted',
    refreshWidgets: noop,
    refreshWidgetsAfterPin: noop,
    markInboxRead: noop,
    clearInbox: noop,
    saveSleepEdit: async () => 'saved',
    deleteSleepEdit: async () => true,
    removeDetectedSleep: async () => true,
    setSleepRole: async () => null,
    undoSleepRole: async () => true,
    healthConnect: { availability: 'available', granted: [], state: defaultHealthConnectState(), syncing: false },
    refreshHealthConnect: noop,
    setHealthConnectType: async () => true,
    setHealthConnectTypes: async () => [],
    setHealthConnectAfterSync: noop,
    setHealthConnectSleepStages: noop,
    requestHealthConnectAccess: noop,
    syncHealthConnect: noop,
    openHealthConnectSettings: () => undefined,
    installHealthConnect: noop,
    activities: [],
    asideActivities: [],
    setAside: [],
    saveActivity: async () => 1,
    deleteActivity: async () => true,
    undoDelete: noop,
    mergeEntries: async () => ({ ok: false, problem: 'error' }),
    splitMerged: async () => true,
    ...appOverrides,
  };
}

export function withAppData(children: ReactNode, language: Language = 'en', overrides: AppDataOverrides = {}, nowS?: number): ReactElement {
  return (
    <LiveDataContext.Provider value={staticLiveStore(fixtureLiveData(overrides))}>
      <AppDataContext.Provider value={fixtureAppData(language, overrides)}>
        <ViewRangeProvider>
          <StravaHost controller={makeStrava().controller}>
            <ExplainProvider now={nowS === undefined ? undefined : () => nowS}>{children}</ExplainProvider>
          </StravaHost>
        </ViewRangeProvider>
      </AppDataContext.Provider>
    </LiveDataContext.Provider>
  );
}
