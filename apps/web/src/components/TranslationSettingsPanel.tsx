import {
  isUuidV7,
  type TranslationProviderType,
  type TranslationTargetLocale,
  UpdateWorkspaceTranslationConfigRequestSchema,
  type WorkspaceTranslationConfig,
} from '@yesson/contracts';
import {
  Button,
  Callout,
  EmptyState,
  Input,
  Select,
  SettingRow,
  SettingSection,
  Switch,
} from '@yesson/ui';
import { Languages } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '../lib/i18n/I18nProvider';
import type { MessageKey } from '../lib/i18n/types';
import { listWorkspaceMembers } from '../lib/identity-api';
import {
  getTranslationConfig,
  saveTranslationConfig,
  testTranslationConnection,
  translationErrorKey,
  useTranslationErrorText,
  useTranslationLanguageOptions,
} from '../lib/translation';

export interface TranslationSettingsPanelProps {
  workspaceId: string;
  currentUserId?: string | undefined;
  isConnectedToServer: boolean;
  onConnectServer?: (() => void) | undefined;
}

const PROVIDERS: ReadonlyArray<{
  id: TranslationProviderType;
  label: MessageKey;
  hint: MessageKey;
  placeholder: string;
}> = [
  {
    id: 'libretranslate',
    label: 'translation.provider.libretranslate',
    hint: 'translation.provider.libretranslateHint',
    placeholder: 'https://translate.example.com',
  },
  {
    id: 'openai_compatible',
    label: 'translation.provider.openaiCompatible',
    hint: 'translation.provider.openaiCompatibleHint',
    placeholder: 'https://models.example.com/v1',
  },
  {
    id: 'external_mcp',
    label: 'translation.provider.externalMcp',
    hint: 'translation.provider.externalMcpHint',
    placeholder: 'https://connector.example.com/mcp',
  },
];

interface Draft {
  enabled: boolean;
  provider: TranslationProviderType;
  endpointUrl: string;
  modelName: string;
  apiKey: string;
  removeApiKey: boolean;
  targetLocale: TranslationTargetLocale;
}

const toDraft = (config: WorkspaceTranslationConfig): Draft => ({
  enabled: config.enabled,
  provider: config.provider_type,
  endpointUrl: config.endpoint_url,
  modelName: config.model_name ?? '',
  apiKey: '',
  removeApiKey: false,
  targetLocale: config.default_target_locale,
});

function originOf(url: string): string | null {
  try {
    return new URL(url.trim()).origin;
  } catch {
    return null;
  }
}

/** Settings of the translation service a workspace chose. Off until an administrator turns it on. */
export function TranslationSettingsPanel({
  workspaceId,
  currentUserId,
  isConnectedToServer,
  onConnectServer,
}: TranslationSettingsPanelProps) {
  const { t } = useI18n();
  const errorText = useTranslationErrorText();
  const errorTextRef = useRef(errorText);
  errorTextRef.current = errorText;
  const languageOptions = useTranslationLanguageOptions();
  const fieldId = useId();
  const connected = isConnectedToServer && isUuidV7(workspaceId);

  const [saved, setSaved] = useState<WorkspaceTranslationConfig | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [canManage, setCanManage] = useState(true);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [notice, setNotice] = useState<{
    variant: 'info' | 'critical';
    title?: string;
    text: string;
  } | null>(null);

  useEffect(() => {
    setSaved(null);
    setDraft(null);
    setNotice(null);
    setCanManage(true);
    if (!connected) return;
    let cancelled = false;
    getTranslationConfig(workspaceId)
      .then((config) => {
        if (cancelled) return;
        setSaved(config);
        setDraft(toDraft(config));
      })
      .catch((err: unknown) => {
        if (!cancelled) setNotice({ variant: 'critical', text: errorTextRef.current(err) });
      });
    // Decides only whether the fields are shown as editable; the server checks every change.
    listWorkspaceMembers(workspaceId)
      .then((members) => {
        const role = members.find((member) => member.user_id === currentUserId)?.role;
        if (!cancelled && role) {
          setCanManage(role === 'workspace_owner' || role === 'membership_admin');
        }
      })
      .catch(() => {
        // Unknown role: leave the fields editable.
      });
    return () => {
      cancelled = true;
    };
  }, [connected, currentUserId, workspaceId]);

  if (!connected) {
    return (
      <EmptyState
        data-testid="translation-not-connected"
        icon={<Languages size={20} />}
        title={t('translation.settings.needsServerTitle')}
        description={t('translation.settings.needsServer')}
        action={
          onConnectServer ? (
            <Button size="sm" variant="secondary" onClick={onConnectServer}>
              {t('common.connectServer')}
            </Button>
          ) : undefined
        }
      />
    );
  }

  const noticeCallout = notice && (
    <div role={notice.variant === 'critical' ? 'alert' : 'status'}>
      <Callout variant={notice.variant} title={notice.title} data-testid="translation-notice">
        {notice.text}
      </Callout>
    </div>
  );
  if (!saved || !draft) {
    return (
      <div data-testid="translation-settings-panel" className="space-y-4" aria-busy={!notice}>
        {noticeCallout}
      </div>
    );
  }

  const provider = PROVIDERS.find((entry) => entry.id === draft.provider)!;
  const usesModel = draft.provider !== 'libretranslate';
  const keepsKey = saved.has_api_key && !draft.removeApiKey && !draft.apiKey.trim();
  // The server sends a key only to the address it was entered for.
  const keyBelongsElsewhere =
    keepsKey && originOf(draft.endpointUrl) !== null
      ? originOf(draft.endpointUrl) !== originOf(saved.endpoint_url)
      : false;
  const connection = {
    provider_type: draft.provider,
    endpoint_url: draft.endpointUrl.trim(),
    model_name: (usesModel && draft.modelName.trim()) || null,
    ...(draft.apiKey.trim()
      ? { api_key: draft.apiKey.trim() }
      : draft.removeApiKey || keyBelongsElsewhere
        ? { api_key: null }
        : {}),
  };
  const request = {
    ...connection,
    enabled: draft.enabled,
    default_target_locale: draft.targetLocale,
  };
  const isComplete = UpdateWorkspaceTranslationConfigRequestSchema.safeParse(request).success;
  const isDirty = JSON.stringify(draft) !== JSON.stringify(toDraft(saved));
  const locked = !canManage || busy !== null;

  const update = (patch: Partial<Draft>) => {
    setNotice(null);
    setDraft({ ...draft, ...patch });
  };

  const save = async () => {
    setBusy('save');
    setNotice(null);
    try {
      const next = await saveTranslationConfig(workspaceId, request);
      setSaved(next);
      setDraft(toDraft(next));
      setNotice({
        variant: 'info',
        text: t(next.enabled ? 'translation.settings.savedOn' : 'translation.settings.savedOff'),
      });
    } catch (err) {
      setNotice({ variant: 'critical', text: errorText(err) });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    setNotice(null);
    try {
      const result = await testTranslationConnection(workspaceId, {
        ...connection,
        target_locale: draft.targetLocale,
      });
      setNotice(
        result.ok
          ? {
              variant: 'info',
              title: t('translation.settings.testOk', { ms: result.latency_ms }),
              text: t('translation.settings.testSample', { sample: result.sample ?? '' }),
            }
          : { variant: 'critical', text: t(translationErrorKey(result.reason)) },
      );
    } catch (err) {
      setNotice({ variant: 'critical', text: errorText(err) });
    } finally {
      setBusy(null);
    }
  };

  const field = (
    name: string,
    label: MessageKey,
    description: ReactNode,
    input: ReactNode,
    extra?: ReactNode,
  ) => (
    <SettingRow
      title={<label htmlFor={`${fieldId}-${name}`}>{t(label)}</label>}
      description={<span id={`${fieldId}-${name}-hint`}>{description}</span>}
      control={extra}
    >
      {input}
    </SettingRow>
  );
  const inputProps = (name: string) => ({
    id: `${fieldId}-${name}`,
    'aria-describedby': `${fieldId}-${name}-hint`,
    disabled: locked,
    autoComplete: 'off',
    spellCheck: false,
  });

  return (
    <div data-testid="translation-settings-panel" className="space-y-6">
      {!canManage && (
        <Callout data-testid="translation-read-only">{t('translation.settings.readOnly')}</Callout>
      )}

      <SettingSection
        title={t('translation.settings.title')}
        description={t('translation.settings.description')}
      >
        <SettingRow
          title={t('translation.settings.enable')}
          description={t('translation.settings.enableHint')}
          control={
            <Switch
              data-testid="translation-enabled-toggle"
              checked={draft.enabled}
              disabled={locked}
              ariaLabel={t('translation.settings.enable')}
              onCheckedChange={(enabled) => update({ enabled })}
            />
          }
        />
      </SettingSection>

      <SettingSection title={t('translation.settings.service')}>
        {field(
          'provider',
          'translation.settings.provider',
          t(provider.hint),
          <Select
            id={`${fieldId}-provider`}
            data-testid="translation-provider-select"
            size="md"
            fullWidth
            disabled={locked}
            ariaLabel={t('translation.settings.provider')}
            value={draft.provider}
            options={PROVIDERS.map((entry) => ({ value: entry.id, label: t(entry.label) }))}
            onValueChange={(next) => update({ provider: next })}
          />,
        )}
        {field(
          'endpoint',
          'translation.settings.endpoint',
          t('translation.settings.endpointHint'),
          <Input
            {...inputProps('endpoint')}
            data-testid="translation-endpoint-input"
            type="url"
            inputMode="url"
            placeholder={provider.placeholder}
            value={draft.endpointUrl}
            onChange={(e) => update({ endpointUrl: e.target.value })}
          />,
        )}
        {usesModel &&
          field(
            'model',
            draft.provider === 'external_mcp'
              ? 'translation.settings.tool'
              : 'translation.settings.model',
            t(
              draft.provider === 'external_mcp'
                ? 'translation.settings.toolHint'
                : 'translation.settings.modelHint',
            ),
            <Input
              {...inputProps('model')}
              data-testid="translation-model-input"
              maxLength={200}
              placeholder={draft.provider === 'external_mcp' ? 'translate' : undefined}
              value={draft.modelName}
              onChange={(e) => update({ modelName: e.target.value })}
            />,
          )}
        {field(
          'key',
          'translation.settings.apiKey',
          draft.removeApiKey
            ? t('translation.settings.apiKeyRemoved')
            : keyBelongsElsewhere
              ? t('translation.settings.apiKeyElsewhere')
              : t(
                  saved.has_api_key
                    ? 'translation.settings.apiKeySaved'
                    : 'translation.settings.apiKeyHint',
                ),
          <Input
            {...inputProps('key')}
            data-testid="translation-api-key-input"
            type="password"
            autoComplete="new-password"
            placeholder={keepsKey && !keyBelongsElsewhere ? '••••••••••••' : undefined}
            value={draft.apiKey}
            onChange={(e) => update({ apiKey: e.target.value, removeApiKey: false })}
          />,
          saved.has_api_key && !draft.removeApiKey && canManage ? (
            <Button
              size="sm"
              variant="ghost"
              data-testid="translation-remove-key-btn"
              disabled={locked}
              onClick={() => update({ apiKey: '', removeApiKey: true })}
            >
              {t('translation.settings.removeKey')}
            </Button>
          ) : undefined,
        )}
        {field(
          'language',
          'translation.settings.language',
          t('translation.settings.languageHint'),
          <Select
            id={`${fieldId}-language`}
            data-testid="translation-language-select"
            size="md"
            fullWidth
            disabled={locked}
            ariaLabel={t('translation.settings.language')}
            value={draft.targetLocale}
            options={languageOptions}
            onValueChange={(targetLocale) => update({ targetLocale })}
          />,
        )}
      </SettingSection>

      {noticeCallout}

      {canManage && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            data-testid="translation-save-btn"
            disabled={locked || !isDirty || !isComplete}
            onClick={() => void save()}
          >
            {busy === 'save' ? t('translation.settings.saving') : t('common.save')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            data-testid="translation-test-btn"
            disabled={locked || !isComplete}
            onClick={() => void test()}
          >
            {busy === 'test' ? t('translation.settings.testing') : t('translation.settings.test')}
          </Button>
        </div>
      )}

      <p
        data-testid="translation-privacy-note"
        className="text-xs leading-relaxed"
        style={{ color: 'var(--yesson-text-muted)' }}
      >
        {t('translation.settings.privacy')}
      </p>
    </div>
  );
}
