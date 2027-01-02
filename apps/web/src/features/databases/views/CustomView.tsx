import {
  createUuidV7,
  type CustomViewConfig,
  type CustomViewEditorMode,
  type CustomViewTemplateId,
} from '@yesson/contracts';
import { Select, Switch } from '@yesson/ui';
import { Code2, Columns2, Eye, Lock, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canEditWithLevel, type ClientPermissionLevel } from '../../../types/collaboration';
import {
  type ClientCollection,
  type ClientCollectionView,
  type ClientPropertyDef,
  DEFAULT_CUSTOM_VIEW_SETTINGS,
  type EvaluatedRow,
} from '../types';
import {
  type BridgeDataChangeMessage,
  type BridgeResponseMessage,
  buildCustomViewSrcDoc,
  canCustomViewWrite,
  CUSTOM_VIEW_BRIDGE_VERSION,
  CUSTOM_VIEW_IFRAME_REFERRER,
  CUSTOM_VIEW_IFRAME_SANDBOX,
  CUSTOM_VIEW_STARTER_TEMPLATES,
  getCustomViewTemplate,
  isValidBridgeRequest,
  repairSavedTemplateHtml,
  sanitizeCustomViewUpdatePatch,
  serializeBridgeRows,
  serializeBridgeSchema,
} from './custom-view-bridge';
import { useI18n } from '../../../lib/i18n/I18nProvider';

export interface CustomViewProps {
  collection: ClientCollection;
  view: ClientCollectionView;
  rows: readonly EvaluatedRow[];
  visibleProperties: readonly ClientPropertyDef[];
  permissionLevel?: ClientPermissionLevel;
  onUpdateView: (updater: (prev: ClientCollectionView) => ClientCollectionView) => void;
  onUpdateRow: (
    rowId: string,
    patch: { title?: string; properties?: Record<string, unknown> },
  ) => void;
  onOpenRow: (rowId: string) => void;
}

export function CustomView({
  collection,
  view,
  rows,
  visibleProperties,
  permissionLevel = 'full_access',
  onUpdateView,
  onUpdateRow,
  onOpenRow,
}: CustomViewProps) {
  const { t, tSource } = useI18n();
  const cfg: CustomViewConfig = useMemo(() => {
    const raw = view.settings.custom;
    if (!raw) {
      const tpl = getCustomViewTemplate('status_matrix');
      return {
        ...DEFAULT_CUSTOM_VIEW_SETTINGS,
        html: tpl.html,
        templateId: tpl.id,
        templateLabel: tpl.label,
      };
    }
    const html =
      raw.html && raw.html.length > 0
        ? repairSavedTemplateHtml(raw.html)
        : getCustomViewTemplate(raw.templateId ?? 'status_matrix').html;
    return {
      ...DEFAULT_CUSTOM_VIEW_SETTINGS,
      ...raw,
      html,
    };
  }, [view.settings.custom]);

  const canEdit = canEditWithLevel(permissionLevel);
  const canEditSchema = canEdit && !collection.isLocked;
  const editorMode: CustomViewEditorMode = cfg.editorMode ?? 'preview';

  const [draftHtml, setDraftHtml] = useState<string>(cfg.html);
  const [appliedHtml, setAppliedHtml] = useState<string>(cfg.html);
  const [channelId] = useState<string>(() => createUuidV7());
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const debounceTimerRef = useRef<number | null>(null);

  // Sync external updates (e.g. switching views or templates)
  useEffect(() => {
    setDraftHtml(cfg.html);
    setAppliedHtml(cfg.html);
  }, [view.id, cfg.html]);

  const updateCustomConfig = useCallback(
    (updater: (prev: CustomViewConfig) => CustomViewConfig) => {
      onUpdateView((prev) => {
        const current: CustomViewConfig = {
          ...DEFAULT_CUSTOM_VIEW_SETTINGS,
          ...(prev.settings.custom ?? {}),
        };
        return {
          ...prev,
          settings: {
            ...prev.settings,
            custom: updater(current),
          },
        };
      });
    },
    [onUpdateView],
  );

  const handleHtmlChange = (nextHtml: string) => {
    setDraftHtml(nextHtml);
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      setAppliedHtml(nextHtml);
      updateCustomConfig((prev) => ({ ...prev, html: nextHtml }));
    }, 250);
  };

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const handleSelectTemplate = (templateId: CustomViewTemplateId) => {
    if (!canEditSchema) return;
    const tpl = getCustomViewTemplate(templateId);
    setDraftHtml(tpl.html);
    setAppliedHtml(tpl.html);
    updateCustomConfig((prev) => ({
      ...prev,
      html: tpl.html,
      templateId: tpl.id,
      templateLabel: tpl.label,
    }));
  };

  const bridgeSchema = useMemo(
    () =>
      serializeBridgeSchema(collection, visibleProperties, {
        allowWrites: cfg.allowWrites,
        permissionLevel,
      }),
    [collection, visibleProperties, cfg.allowWrites, permissionLevel],
  );

  const bridgeRows = useMemo(
    () => serializeBridgeRows(rows, visibleProperties),
    [rows, visibleProperties],
  );

  // Keep fresh refs so the single message listener never uses stale state or remounts iframe
  const stateRef = useRef({
    collection,
    rows,
    bridgeSchema,
    bridgeRows,
    cfg,
    permissionLevel,
    onOpenRow,
    onUpdateRow,
  });
  stateRef.current = {
    collection,
    rows,
    bridgeSchema,
    bridgeRows,
    cfg,
    permissionLevel,
    onOpenRow,
    onUpdateRow,
  };

  // Validate & dispatch incoming postMessage requests strictly from our sandboxed iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const iframeWindow = iframeRef.current?.contentWindow;
      if (!iframeWindow || event.source !== iframeWindow) return;
      // Sandboxed srcdoc without allow-same-origin ALWAYS has opaque origin 'null'
      if (event.origin !== 'null') return;
      if (!isValidBridgeRequest(event.data, channelId)) return;

      const req = event.data;
      const cur = stateRef.current;

      const reply = (
        payload: Omit<BridgeResponseMessage, 'source' | 'version' | 'channelId' | 'requestId'>,
      ) => {
        const response: BridgeResponseMessage = {
          source: 'yesson-host',
          version: CUSTOM_VIEW_BRIDGE_VERSION,
          channelId,
          requestId: req.requestId,
          ...payload,
        };
        // Opaque 'null' origin cannot be addressed by origin string; source window + channelId are already verified
        iframeWindow.postMessage(response, '*');
      };

      switch (req.method) {
        case 'getSchema': {
          reply({ ok: true, result: cur.bridgeSchema });
          return;
        }
        case 'getRows': {
          reply({ ok: true, result: cur.bridgeRows });
          return;
        }
        case 'openRow': {
          const rowId = typeof req.params?.['rowId'] === 'string' ? req.params['rowId'] : '';
          const exists = cur.rows.some((er) => er.row.id === rowId);
          if (!rowId || !exists) {
            reply({
              ok: false,
              error: { code: 'NOT_FOUND', message: 'Row not found in current view' },
            });
            return;
          }
          cur.onOpenRow(rowId);
          reply({ ok: true, result: { opened: true, rowId } });
          return;
        }
        case 'updateRow': {
          const gate = canCustomViewWrite({
            allowWrites: cur.cfg.allowWrites,
            permissionLevel: cur.permissionLevel,
            isLocked: cur.collection.isLocked,
          });
          if (!gate.allowed) {
            reply({
              ok: false,
              error: { code: gate.code, message: gate.message },
            });
            return;
          }
          const rowId = typeof req.params?.['rowId'] === 'string' ? req.params['rowId'] : '';
          const rawProps = req.params?.['properties'];
          if (!rowId || !rawProps || typeof rawProps !== 'object' || Array.isArray(rawProps)) {
            reply({
              ok: false,
              error: { code: 'INVALID_PARAMS', message: 'updateRow requires (rowId, properties)' },
            });
            return;
          }
          const exists = cur.rows.some((er) => er.row.id === rowId);
          if (!exists) {
            reply({
              ok: false,
              error: { code: 'NOT_FOUND', message: 'Row not found in current view' },
            });
            return;
          }
          const sanitized = sanitizeCustomViewUpdatePatch(
            rawProps as Record<string, unknown>,
            cur.collection.properties,
          );
          if (sanitized.title === undefined && Object.keys(sanitized.properties).length === 0) {
            reply({
              ok: false,
              error: { code: 'INVALID_PARAMS', message: 'No writable properties provided' },
            });
            return;
          }
          cur.onUpdateRow(rowId, sanitized);
          reply({ ok: true, result: { updated: true, rowId } });
          return;
        }
        default: {
          reply({
            ok: false,
            error: { code: 'UNKNOWN_METHOD', message: `Unsupported method: ${String(req.method)}` },
          });
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [channelId]);

  // Reactive push to iframe whenever rows, filters, or schema change
  useEffect(() => {
    const iframeWindow = iframeRef.current?.contentWindow;
    if (!iframeWindow) return;
    const msg: BridgeDataChangeMessage = {
      source: 'yesson-host',
      version: CUSTOM_VIEW_BRIDGE_VERSION,
      channelId,
      event: 'dataChange',
      payload: {
        schema: bridgeSchema,
        rows: bridgeRows,
      },
    };
    iframeWindow.postMessage(msg, '*');
  }, [channelId, bridgeSchema, bridgeRows]);

  const srcDoc = useMemo(
    () => buildCustomViewSrcDoc(appliedHtml, channelId),
    [appliedHtml, channelId],
  );

  const handleStartHeightResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canEditSchema) return;
    e.preventDefault();
    const startY = e.clientY;
    const startH = cfg.height ?? 480;
    const onMove = (ev: PointerEvent) => {
      const nextH = Math.max(200, Math.min(1600, Math.round(startH + (ev.clientY - startY))));
      updateCustomConfig((prev) => ({ ...prev, height: nextH }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      data-testid="db-custom-view"
      className="flex flex-col gap-2.5 p-4"
      style={{ color: 'var(--yesson-text)' }}
    >
      {/* Editor Toolbar: Preview | Code | Split + Starter Templates + Allow Writes */}
      <div
        data-testid="custom-view-toolbar"
        className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border px-3 py-2"
        style={{
          borderColor: 'var(--yesson-border)',
          backgroundColor: 'var(--yesson-bg-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Preview | Code | Split segmented toggle */}
          <div
            className="inline-flex items-center rounded-[7px] border p-0.5"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
            }}
          >
            {(
              [
                { mode: 'preview', label: t('history.preview'), icon: Eye },
                { mode: 'code', label: t('editor.code'), icon: Code2 },
                { mode: 'split', label: t('databases.split'), icon: Columns2 },
              ] as const
            ).map(({ mode, label, icon: Icon }) => {
              const active = editorMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  data-testid={`custom-view-mode-${mode}`}
                  onClick={() => updateCustomConfig((prev) => ({ ...prev, editorMode: mode }))}
                  className="inline-flex items-center gap-1 rounded-[5px] px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--yesson-accent-subtle)' : 'transparent',
                    color: active ? 'var(--yesson-accent)' : 'var(--yesson-text-muted)',
                  }}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* Built-in Non-AI Starter Templates */}
          <Select
            data-testid="custom-view-template-select"
            disabled={!canEditSchema}
            value={cfg.templateId ?? 'status_matrix'}
            onValueChange={(val) => handleSelectTemplate(val as CustomViewTemplateId)}
            aria-label={t('databases.starterTemplate')}
            options={CUSTOM_VIEW_STARTER_TEMPLATES.map((tpl) => ({
              value: tpl.id,
              label: t('databases.templateLabel', { label: tSource(tpl.label) }),
            }))}
            className="h-7 min-w-[160px] text-xs"
          />
        </div>

        {/* Security & ACL Status + Allow Writes Switch */}
        <div className="flex flex-wrap items-center gap-3">
          <span
            data-testid="custom-view-sandbox-badge"
            className="inline-flex items-center gap-1 text-[11px]"
            style={{ color: 'var(--yesson-text-muted)' }}
            title={t('databases.strictlySandboxedIframeWithoutAllowSame')}
          >
            <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--yesson-color-green)' }} />
            <span>
              {t('databases.sandboxedBridgeVCustomViewBridge', { CUSTOM_VIEW_BRIDGE_VERSION })}
            </span>
          </span>

          <label
            className="inline-flex items-center gap-2 text-xs"
            title={
              !canEdit
                ? t('databases.readOnlyRolePermissionLevelCannotEnable', { permissionLevel })
                : collection.isLocked
                  ? t('databases.databaseIsLocked')
                  : t('databases.allowWindowYessonUpdateRowForUsers')
            }
          >
            {collection.isLocked && <Lock className="h-3 w-3 opacity-60" />}
            <span style={{ color: 'var(--yesson-text-muted)' }}>{t('databases.allowWrites')}</span>
            <Switch
              data-testid="custom-view-allow-writes-toggle"
              checked={Boolean(cfg.allowWrites)}
              disabled={!canEditSchema}
              onCheckedChange={(checked) =>
                updateCustomConfig((prev) => ({ ...prev, allowWrites: checked }))
              }
              aria-label={t('databases.allowCustomViewWrites')}
            />
          </label>
        </div>
      </div>

      {/* Main Preview / Code / Split Workspace */}
      <div
        className={`grid gap-3 ${editorMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}
      >
        {(editorMode === 'code' || editorMode === 'split') && (
          <div
            className="flex flex-col overflow-hidden rounded-[10px] border"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
            }}
          >
            <div
              className="flex items-center justify-between border-b px-3 py-1.5 text-[11px]"
              style={{
                borderColor: 'var(--yesson-border)',
                backgroundColor: 'var(--yesson-bg-subtle)',
                color: 'var(--yesson-text-muted)',
              }}
            >
              <span>HTML / CSS / JS · window.yesson API</span>
              <span>
                getSchema() · getRows() · onDataChange(cb) · openRow(id) · updateRow(id, props)
              </span>
            </div>
            <textarea
              data-testid="custom-view-code-editor"
              value={draftHtml}
              disabled={!canEditSchema}
              onChange={(e) => handleHtmlChange(e.target.value)}
              spellCheck={false}
              className="w-full flex-1 resize-none p-3 font-mono text-xs leading-relaxed outline-none disabled:opacity-60"
              style={{
                minHeight: `${cfg.height ?? 480}px`,
                backgroundColor: 'var(--yesson-bg)',
                color: 'var(--yesson-text)',
              }}
              aria-label={t('databases.customViewHtmlCssAndJavaScript')}
            />
          </div>
        )}

        {(editorMode === 'preview' || editorMode === 'split') && (
          <div
            className="flex flex-col overflow-hidden rounded-[10px] border"
            style={{
              borderColor: 'var(--yesson-border)',
              backgroundColor: 'var(--yesson-bg)',
            }}
          >
            <iframe
              ref={iframeRef}
              data-testid="custom-view-iframe"
              title={`${collection.title} — ${view.name}`}
              srcDoc={srcDoc}
              sandbox={CUSTOM_VIEW_IFRAME_SANDBOX}
              referrerPolicy={CUSTOM_VIEW_IFRAME_REFERRER}
              className="w-full border-0"
              style={{ height: `${cfg.height ?? 480}px`, backgroundColor: '#ffffff' }}
            />
            {canEditSchema && (
              <div
                data-testid="custom-view-height-handle"
                onPointerDown={handleStartHeightResize}
                className="flex h-2.5 cursor-ns-resize items-center justify-center border-t"
                style={{
                  borderColor: 'var(--yesson-border)',
                  backgroundColor: 'var(--yesson-bg-subtle)',
                }}
                title={t('databases.dragToResizeHeight')}
              >
                <span
                  className="h-0.5 w-10 rounded-full"
                  style={{ backgroundColor: 'var(--yesson-border-strong)' }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
