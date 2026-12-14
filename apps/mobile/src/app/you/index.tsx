import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';

import { useAppData } from '@/data/context';
import { useT } from '@/i18n/useT';
import { AppHeader } from '@/ui/AppHeader';
import { AppText } from '@/ui/AppText';
import { Button } from '@/ui/controls';
import { latestShareHref } from '@/ui/daily/shareTarget';
import { CapHeader, ListGroup, ListRow } from '@/ui/ListGroup';
import { tile } from '@/ui/manage/tiles';
import { NoticeCard } from '@/ui/NoticeCard';
import { Screen } from '@/ui/Screen';
import { SearchField } from '@/ui/SearchField';
import { ProfileCard } from '@/ui/settings/ProfileCard';
import { useProfileStats } from '@/ui/settings/profileStats';
import { AboutSettings, type AboutSheet } from '@/ui/settings/sections/AboutSettings';
import { AccuracySettings } from '@/ui/settings/sections/AccuracySettings';
import { CoachSettings } from '@/ui/settings/sections/CoachSettings';
import { ConnectionSettings } from '@/ui/settings/sections/ConnectionSettings';
import { GeneralSettings } from '@/ui/settings/sections/GeneralSettings';
import { NotificationSettings } from '@/ui/settings/sections/NotificationSettings';
import { PrivacySettings } from '@/ui/settings/sections/PrivacySettings';
import { ProfileSettings } from '@/ui/settings/sections/ProfileSettings';
import { TodaySettings } from '@/ui/settings/sections/TodaySettings';
import type { SettingFilter } from '@/ui/settings/SettingRowView';
import { SEARCH_ONLY, SECTION_TITLE, SETTING_SECTIONS, searchSettings, type SettingSection } from '@/ui/settings/settingsIndex';
import { useTheme } from '@/ui/theme';

const MAX_QUERY = 80;

function sectionOf(value: string | string[] | undefined): SettingSection | null {
  if (typeof value !== 'string') return null;
  return SETTING_SECTIONS.find((section) => section === value) ?? null;
}

function sheetOf(value: string | string[] | undefined): AboutSheet | null {
  return value === 'about' || value === 'support' ? value : null;
}

function HelpEntry() {
  const { t } = useT();
  const { colors } = useTheme();
  return (
    <ListGroup>
      <ListRow icon={tile(colors, 'help')} title={t('help.row')} subtitle={t('help.rowSub')} href="/help" testID="you-help" />
    </ListGroup>
  );
}

function Shortcuts() {
  const { t } = useT();
  const { colors } = useTheme();
  const { days, activities } = useAppData();
  const shareHref = latestShareHref(days, activities);
  return (
    <>
      <CapHeader title={t('more.tools')} />
      <ListGroup>
        <ListRow icon={tile(colors, 'alarm', 'purple')} title={t('reminders.row')} subtitle={t('reminders.rowSub')} href="/reminders" testID="you-reminders" />
        <ListRow icon={tile(colors, 'alarm', 'purple')} title={t('more.sleepPlanner')} href="/sleep/tonight" testID="you-sleep-planner" />
        <ListRow icon={tile(colors, 'report', 'plain')} title={t('more.reports')} href="/week" testID="you-reports" />
        <ListRow
          testID="community-share"
          icon={tile(colors, 'share')}
          title={t('community.shareActivity')}
          subtitle={shareHref === null ? t('community.noActivity') : t('community.shareActivityBody')}
          href={shareHref ?? undefined}
        />
        <ListRow testID="community-report" icon={tile(colors, 'file')} title={t('community.shareReport')} subtitle={t('community.reportBody')} href="/week" />
      </ListGroup>
    </>
  );
}

export default function YouScreen() {
  const { t } = useT();
  const params = useLocalSearchParams<{ section?: string; q?: string; open?: string }>();
  const [query, setQuery] = useState(typeof params.q === 'string' ? params.q.slice(0, MAX_QUERY) : '');
  const [focus, setFocus] = useState<SettingSection | null>(sectionOf(params.section));
  const [linkedSection, setLinkedSection] = useState(params.section);
  if (params.section !== linkedSection) {
    setLinkedSection(params.section);
    setFocus(sectionOf(params.section));
  }
  const profileStats = useProfileStats();
  const trimmed = query.trim();
  const matches = useMemo(() => (trimmed === '' ? null : new Set(searchSettings(trimmed, t).map((setting) => setting.id))), [trimmed, t]);
  const show: SettingFilter =
    matches !== null
      ? (setting) => matches.has(setting.id)
      : focus !== null
        ? (setting) => setting.section === focus && !SEARCH_ONLY.has(setting.id)
        : (setting) => !SEARCH_ONLY.has(setting.id);
  const browsing = matches === null && focus === null;

  return (
    <Screen header={<AppHeader title={focus === null ? t('you.title') : t(SECTION_TITLE[focus])} back />} tint="neutral" testID="you">
      <NoticeCard />
      <SearchField value={query} onChangeText={(text) => setQuery(text.slice(0, MAX_QUERY))} label={t('set.search')} testID="settings-search" />
      {browsing ? <ProfileCard stats={profileStats} /> : null}
      {browsing ? <HelpEntry /> : null}
      {focus !== null && matches === null ? (
        <Button label={t('set.showAll')} variant="soft" compact onPress={() => setFocus(null)} testID="settings-show-all" />
      ) : null}
      {matches !== null && matches.size === 0 ? (
        <AppText variant="body" muted testID="settings-no-match">
          {t('set.noMatch')}
        </AppText>
      ) : null}
      <GeneralSettings show={show} />
      <NotificationSettings show={show} />
      <TodaySettings show={show} />
      <ProfileSettings show={show} level={profileStats.level} />
      <PrivacySettings show={show} />
      <ConnectionSettings show={show} />
      <AccuracySettings show={show} />
      <CoachSettings show={show} />
      <AboutSettings show={show} opened={sheetOf(params.open)} />
      {matches !== null ? (
        <ListGroup>
          <ListRow
            title={t('set.searchTerms', { query: trimmed })}
            subtitle={t('set.searchTerms.sub')}
            href={{ pathname: '/settings/terms', params: { q: trimmed } }}
            testID="settings-search-terms"
          />
        </ListGroup>
      ) : null}
      {browsing ? <Shortcuts /> : null}
    </Screen>
  );
}
