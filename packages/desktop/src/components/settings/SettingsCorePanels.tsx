import { Coins, Palette } from 'lucide-react';
import { SettingsRow, SettingsSection, SettingsToggle } from './SettingsPrimitives';

type TFunction = (key: string, fallback?: string) => string;

export function SettingsTokenPanel({
  t,
  thinkingLevel,
  reasoningDisplay,
  onThinkingLevelChange,
  onReasoningDisplayChange,
}: {
  t: TFunction;
  thinkingLevel: string;
  reasoningDisplay: string;
  onThinkingLevelChange: (value: string) => void;
  onReasoningDisplayChange: (value: string) => void;
}) {
  const thinkingTokens = { off: 0, minimal: 100, low: 300, medium: 800, high: 2000 }[thinkingLevel || 'low'] || 300;

  return (
    <SettingsSection title={(
      <span className="inline-flex items-center gap-2">
        <Coins size={15} className="text-zinc-300" />
        {t('settings.token')}
      </span>
    )}>
      <SettingsRow label={t('settings.token.thinkingLevel')} desc={t('settings.token.thinkingLevel.desc')}>
        <select
          value={thinkingLevel || 'low'}
          onChange={(event) => onThinkingLevelChange(event.target.value)}
          className="settings-select text-sm"
        >
          <option value="off">{t('settings.token.thinkingOff')}</option>
          <option value="minimal">{t('settings.token.thinkingMinimal')}</option>
          <option value="low">{t('settings.token.thinkingLow')}</option>
          <option value="medium">{t('settings.token.thinkingMedium')}</option>
          <option value="high">{t('settings.token.thinkingHigh')}</option>
        </select>
      </SettingsRow>
      <SettingsRow label={t('settings.token.reasoningDisplay')} desc={t('settings.token.reasoningDisplay.desc')}>
        <select
          value={reasoningDisplay || 'on'}
          onChange={(event) => onReasoningDisplayChange(event.target.value)}
          className="settings-select text-sm"
        >
          <option value="off">{t('settings.token.reasoningOff')}</option>
          <option value="on">{t('settings.token.reasoningOn')}</option>
          <option value="stream">{t('settings.token.reasoningStream')}</option>
        </select>
      </SettingsRow>
      <SettingsRow label={t('settings.token.estimate')} desc={t('settings.token.estimate.desc')}>
        <span className="settings-mono-badge">
          ~{((thinkingTokens + 500) / 1000).toFixed(1)}k {t('settings.token.overhead')}
        </span>
      </SettingsRow>
    </SettingsSection>
  );
}

export function SettingsAppearancePanel({
  t,
  language,
  onLanguageChange,
}: {
  t: TFunction;
  language: string;
  onLanguageChange: (value: string) => void;
}) {
  return (
    <SettingsSection title={(
      <span className="inline-flex items-center gap-2">
        <Palette size={15} className="text-zinc-300" />
        {t('settings.appearance')}
      </span>
    )}>
      <SettingsRow label={t('settings.language')}>
        <select
          value={language}
          onChange={(event) => onLanguageChange(event.target.value)}
          className="settings-select text-sm"
        >
          <option value="zh">中文</option>
          <option value="en">English</option>
          <option value="ja">日本語</option>
          <option value="ko">한국어</option>
          <option value="ar">العربية</option>
        </select>
      </SettingsRow>
    </SettingsSection>
  );
}