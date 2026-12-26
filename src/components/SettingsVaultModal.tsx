import { useEffect, useState } from 'react';
import {
  DEFAULT_PROVIDER_BASE_URLS,
  PROVIDER_MODEL_OPTIONS,
  type AIProviderId,
  type AppSettings,
  type FirebaseConfig,
  type FontMode,
  type Persona,
  type ProviderCredentials,
  type SyncState,
  type TaskModelRouting,
  type ThemeMode,
} from '@/types/domain';
import { decryptVault, encryptVault, firebaseSync } from '@/services/storage';
import { SlidingSegmented } from './SlidingSegmented';

type SettingsSection = 'appearance' | 'models' | 'personas' | 'sync';

interface SettingsVaultModalProps {
  isOpen: boolean;
  settings: AppSettings;
  credentials: ProviderCredentials;
  personas: Persona[];
  syncState: SyncState;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onUpdateRouting: (patch: Partial<TaskModelRouting>) => void;
  onSaveCredentials: (creds: ProviderCredentials) => Promise<void>;
  onUpdatePersona: (personaId: string, patch: Partial<Persona>) => void;
  onCreatePersona: (persona: Omit<Persona, 'id' | 'isBuiltin' | 'updatedAt'>) => void;
  onDeletePersona: (personaId: string) => void;
  onSignInFirebase: (cfg: FirebaseConfig, email: string, password: string) => Promise<void>;
  onSignOutFirebase: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const SECTION_TABS: ReadonlyArray<{ id: SettingsSection; label: string }> = [
  { id: 'appearance', label: '外观与排版' },
  { id: 'models', label: '模型与 API' },
  { id: 'personas', label: '审稿人设' },
  { id: 'sync', label: '云同步与密钥库' },
];

const THEME_OPTIONS: ReadonlyArray<{ value: ThemeMode; label: string }> = [
  { value: 'paper', label: '宣纸日间' },
  { value: 'charcoal', label: '暖炭夜间' },
];

const FONT_OPTIONS: ReadonlyArray<{ value: FontMode; label: string }> = [
  { value: 'serif', label: '文学衬线' },
  { value: 'sans', label: '清朗黑体' },
];

function getAsrModelOptions(provider: 'gemini' | 'openai') {
  return PROVIDER_MODEL_OPTIONS[provider].filter((opt) => opt.id.includes('transcribe'));
}

function getTextModelOptions(provider: AIProviderId) {
  return PROVIDER_MODEL_OPTIONS[provider].filter((opt) => !opt.id.includes('transcribe'));
}

export function SettingsVaultModal({
  isOpen,
  settings,
  credentials,
  personas,
  syncState,
  onClose,
  onUpdateSettings,
  onUpdateRouting,
  onSaveCredentials,
  onUpdatePersona,
  onCreatePersona,
  onDeletePersona,
  onSignInFirebase,
  onSignOutFirebase,
  onSyncNow,
  onNotify,
}: SettingsVaultModalProps) {
  const [section, setSection] = useState<SettingsSection>('appearance');

  // Local credentials form state
  const [credDraft, setCredDraft] = useState<ProviderCredentials>(credentials);
  const [showKeys, setShowKeys] = useState(false);

  // Persona editing state
  const [editingPersonaId, setEditingPersonaId] = useState<string>(personas[0]?.id ?? '');
  const [creatingPersona, setCreatingPersona] = useState(false);
  const [newPersona, setNewPersona] = useState({
    name: '',
    shortName: '',
    roleFocus: '',
    provider: 'deepseek' as AIProviderId,
    model: getTextModelOptions('deepseek')[0]?.id ?? PROVIDER_MODEL_OPTIONS.deepseek[0].id,
    strictness: 'harsh' as Persona['strictness'],
    systemPrompt:
      '你是严苛的小说专题顾问。只做精准诊断与反问，绝不替作者代写正文，不打分，不说客套话。',
  });

  // Firebase + E2EE vault state
  const [fbDraft, setFbDraft] = useState<FirebaseConfig>({
    apiKey: settings.firebaseConfig?.apiKey ?? '',
    authDomain: settings.firebaseConfig?.authDomain ?? '',
    projectId: settings.firebaseConfig?.projectId ?? '',
    appId: settings.firebaseConfig?.appId ?? '',
    storageBucket: settings.firebaseConfig?.storageBucket ?? '',
    messagingSenderId: settings.firebaseConfig?.messagingSenderId ?? '',
  });
  const [email, setEmail] = useState(syncState.userEmail ?? '');
  const [password, setPassword] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);

  useEffect(() => {
    setCredDraft(credentials);
  }, [credentials]);

  useEffect(() => {
    if (settings.firebaseConfig) {
      setFbDraft({
        apiKey: settings.firebaseConfig.apiKey ?? '',
        authDomain: settings.firebaseConfig.authDomain ?? '',
        projectId: settings.firebaseConfig.projectId ?? '',
        appId: settings.firebaseConfig.appId ?? '',
        storageBucket: settings.firebaseConfig.storageBucket ?? '',
        messagingSenderId: settings.firebaseConfig.messagingSenderId ?? '',
      });
    }
  }, [settings.firebaseConfig]);

  useEffect(() => {
    if (!personas.some((p) => p.id === editingPersonaId) && personas[0]) {
      setEditingPersonaId(personas[0].id);
    }
  }, [personas, editingPersonaId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const activePersona = personas.find((p) => p.id === editingPersonaId) ?? personas[0];

  const handleSaveCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveCredentials({
      deepseekApiKey: credDraft.deepseekApiKey.trim(),
      deepseekBaseUrl: credDraft.deepseekBaseUrl?.trim() || DEFAULT_PROVIDER_BASE_URLS.deepseek,
      geminiApiKey: credDraft.geminiApiKey.trim(),
      openaiApiKey: credDraft.openaiApiKey.trim(),
      openaiBaseUrl: credDraft.openaiBaseUrl?.trim() || DEFAULT_PROVIDER_BASE_URLS.openai,
    });
    onNotify('本机 API 密钥与端点已保存');
  };

  const handleCreatePersonaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPersona.name.trim() || !newPersona.roleFocus.trim()) return;
    onCreatePersona({
      name: newPersona.name.trim(),
      shortName: (newPersona.shortName.trim() || newPersona.name.trim()).slice(0, 4),
      roleFocus: newPersona.roleFocus.trim(),
      provider: newPersona.provider,
      model:
        newPersona.model.trim() ||
        getTextModelOptions(newPersona.provider)[0]?.id ||
        PROVIDER_MODEL_OPTIONS[newPersona.provider][0].id,
      strictness: newPersona.strictness,
      systemPrompt: newPersona.systemPrompt.trim(),
    });
    setCreatingPersona(false);
    setNewPersona((prev) => ({ ...prev, name: '', shortName: '', roleFocus: '' }));
    onNotify('已新建自定义审稿视角');
  };

  const saveFirebaseConfigToSettings = (): FirebaseConfig => {
    const cleaned: FirebaseConfig = {
      apiKey: fbDraft.apiKey.trim(),
      authDomain: fbDraft.authDomain.trim(),
      projectId: fbDraft.projectId.trim(),
      appId: fbDraft.appId.trim(),
      storageBucket: fbDraft.storageBucket?.trim() || undefined,
      messagingSenderId: fbDraft.messagingSenderId?.trim() || undefined,
    };
    onUpdateSettings({ firebaseConfig: cleaned });
    return cleaned;
  };

  const handleFirebaseSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const cfg = saveFirebaseConfigToSettings();
    if (!firebaseSync.isConfigured(cfg)) {
      onNotify('请先填齐 Firebase 的 apiKey、authDomain、projectId 与 appId');
      return;
    }
    if (!email.trim() || !password) {
      onNotify('请输入作者私人账号邮箱与密码');
      return;
    }
    setVaultBusy(true);
    try {
      await onSignInFirebase(cfg, email.trim(), password);
      setPassword('');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleToggleE2ee = async (enabled: boolean) => {
    onUpdateSettings({ e2eeSyncEnabled: enabled });
    if (!enabled) {
      const cfg = settings.firebaseConfig;
      if (cfg && firebaseSync.isConfigured(cfg) && syncState.userEmail) {
        setVaultBusy(true);
        try {
          await firebaseSync.deleteRemoteVault(cfg);
          onNotify('已切换为仅存本机，并清除云端密钥密文');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : '清除云端密文失败');
        } finally {
          setVaultBusy(false);
        }
      } else {
        onNotify('已切换为 API Key 仅存本机');
      }
    }
  };

  const handlePushVault = async () => {
    const cfg = saveFirebaseConfigToSettings();
    if (!firebaseSync.isConfigured(cfg) || !syncState.userEmail) {
      onNotify('请先登录您的私人 Firebase 账号');
      return;
    }
    if (passphrase.trim().length < 6) {
      onNotify('同步口令至少需要 6 位字符');
      return;
    }
    setVaultBusy(true);
    try {
      const payload = await encryptVault(credDraft, passphrase.trim());
      await firebaseSync.pushEncryptedVault(cfg, payload);
      onUpdateSettings({ e2eeSyncEnabled: true });
      onNotify('已通过 AES-256-GCM 加密并上传云端密钥库');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加密上传密钥库失败');
    } finally {
      setVaultBusy(false);
    }
  };

  const handlePullVault = async () => {
    const cfg = saveFirebaseConfigToSettings();
    if (!firebaseSync.isConfigured(cfg) || !syncState.userEmail) {
      onNotify('请先登录您的私人 Firebase 账号');
      return;
    }
    if (!passphrase.trim()) {
      onNotify('请输入同步口令以解密密钥库');
      return;
    }
    setVaultBusy(true);
    try {
      const payload = await firebaseSync.pullEncryptedVault(cfg);
      if (!payload) {
        onNotify('云端暂无已加密的密钥库记录');
        return;
      }
      const decrypted = await decryptVault(payload, passphrase.trim());
      setCredDraft(decrypted);
      await onSaveCredentials(decrypted);
      onUpdateSettings({ e2eeSyncEnabled: true });
      onNotify('已从云端解密并还原 API 密钥至本机');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '口令错误或密文损坏，解密失败');
    } finally {
      setVaultBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="设置与密钥"
      aria-hidden={!isOpen}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={`spotlight-backdrop ${
        isOpen ? '' : 'is-closed'
      } fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6`}
      style={{ background: 'var(--scrim)', backdropFilter: 'blur(4px)' }}
    >
      <div className="spotlight-panel glass-popover w-full max-w-[700px] max-h-[86vh] rounded-[22px] overflow-hidden flex flex-col">
        {/* Top Modal Bar */}
        <div
          className="shrink-0 h-13 px-5 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--hairline)' }}
        >
          <span className="text-[14.5px] font-medium ink">设置与密钥</span>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn"
            aria-label="关闭设置"
          >
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body: Apple Settings Split Rail */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row">
          {/* Section Navigation */}
          <nav
            className="shrink-0 sm:w-[164px] p-2.5 flex sm:flex-col gap-1 overflow-x-auto sm:overflow-visible"
            style={{ borderBottom: '1px solid var(--hairline)', borderRight: '1px solid var(--hairline)' }}
          >
            {SECTION_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`sidebar-row shrink-0 sm:shrink whitespace-nowrap ${
                  section === tab.id ? 'is-active' : ''
                }`}
              >
                <span>{tab.label}</span>
              </button>
            ))}
          </nav>

          {/* Section Content */}
          <div className="flex-1 min-w-0 overflow-y-auto thin-scroll p-5 space-y-5 text-xs">
            {/* ---------------- 1. 外观与排版 ---------------- */}
            {section === 'appearance' && (
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[13px] font-medium ink">纸面色调</div>
                    <div className="ink-3 mt-0.5">宣纸日间与暖炭夜间</div>
                  </div>
                  <SlidingSegmented
                    options={THEME_OPTIONS}
                    value={settings.theme}
                    onChange={(theme) => onUpdateSettings({ theme })}
                    ariaLabel="纸面色调"
                  />
                </div>

                <div
                  className="pt-4 flex items-center justify-between gap-4"
                  style={{ borderTop: '1px solid var(--hairline)' }}
                >
                  <div>
                    <div className="text-[13px] font-medium ink">正文字体</div>
                    <div className="ink-3 mt-0.5">自动两字缩进 · 1.98 舒展行高</div>
                  </div>
                  <SlidingSegmented
                    options={FONT_OPTIONS}
                    value={settings.font}
                    onChange={(font) => onUpdateSettings({ font })}
                    ariaLabel="正文字体"
                  />
                </div>

                <div
                  className="pt-4 flex items-center justify-between gap-4"
                  style={{ borderTop: '1px solid var(--hairline)' }}
                >
                  <div>
                    <div className="text-[13px] font-medium ink">净纸模式</div>
                    <div className="ink-3 mt-0.5">
                      隐去全部红笔下划线与角标（快捷键 <span className="mono-num">⌘\</span> /{' '}
                      <span className="mono-num">Ctrl+\</span>）
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ cleanPaper: !settings.cleanPaper })}
                    className="tactile px-3 py-1 rounded-full font-medium"
                    style={{
                      background: settings.cleanPaper
                        ? 'var(--ink)'
                        : 'var(--sidebar-row-hover)',
                      color: settings.cleanPaper ? 'var(--ink-inv)' : 'var(--ink-2)',
                    }}
                  >
                    {settings.cleanPaper ? '已开启' : '关闭'}
                  </button>
                </div>

                <div
                  className="pt-4 space-y-2"
                  style={{ borderTop: '1px solid var(--hairline)' }}
                >
                  <label className="block text-[13px] font-medium ink" htmlFor="device-label-input">
                    本机设备名称
                  </label>
                  <input
                    id="device-label-input"
                    type="text"
                    value={settings.deviceLabel}
                    onChange={(e) => onUpdateSettings({ deviceLabel: e.target.value })}
                    placeholder="如：MacBook Pro / Windows 台式 / Android"
                    className="calm-input"
                  />
                  <div className="ink-3">用于版本快照与跨端冲突副本标注来源设备。</div>
                </div>

                <div
                  className="pt-4 grid grid-cols-2 gap-2 ink-3"
                  style={{ borderTop: '1px solid var(--hairline)' }}
                >
                  <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg" style={{ background: 'var(--sidebar-row-hover)' }}>
                    <span>联网考据</span>
                    <span className="mono-num ink-2">⌘K / Ctrl+K</span>
                  </div>
                  <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg" style={{ background: 'var(--sidebar-row-hover)' }}>
                    <span>净纸模式</span>
                    <span className="mono-num ink-2">⌘\ / Ctrl+\</span>
                  </div>
                </div>
              </div>
            )}

            {/* ---------------- 2. 模型与 API ---------------- */}
            {section === 'models' && (
              <div className="space-y-5">
                <form onSubmit={(e) => void handleSaveCreds(e)} className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium ink">官方 BYOK API 密钥</span>
                    <button
                      type="button"
                      onClick={() => setShowKeys((s) => !s)}
                      className="ink-3 hover:ink tactile"
                    >
                      {showKeys ? '隐藏明文' : '显示明文'}
                    </button>
                  </div>

                  {/* DeepSeek */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="ink-2 font-medium">DeepSeek API</span>
                      <span className="ink-3">主编 · 语音润色</span>
                    </div>
                    <input
                      type={showKeys ? 'text' : 'password'}
                      value={credDraft.deepseekApiKey}
                      onChange={(e) =>
                        setCredDraft((prev) => ({ ...prev, deepseekApiKey: e.target.value }))
                      }
                      placeholder="sk-..."
                      autoComplete="off"
                      className="calm-input mono-num"
                    />
                    <input
                      type="url"
                      value={credDraft.deepseekBaseUrl ?? ''}
                      onChange={(e) =>
                        setCredDraft((prev) => ({ ...prev, deepseekBaseUrl: e.target.value }))
                      }
                      placeholder={`自定义 Base URL（默认 ${DEFAULT_PROVIDER_BASE_URLS.deepseek}）`}
                      className="calm-input mono-num text-[11.5px]"
                    />
                  </div>

                  {/* Gemini */}
                  <div className="space-y-1.5 pt-2" style={{ borderTop: '1px solid var(--hairline)' }}>
                    <div className="flex items-center justify-between">
                      <span className="ink-2 font-medium">Gemini API</span>
                      <span className="ink-3">导演 · 语音转写 · 联网考据</span>
                    </div>
                    <input
                      type={showKeys ? 'text' : 'password'}
                      value={credDraft.geminiApiKey}
                      onChange={(e) =>
                        setCredDraft((prev) => ({ ...prev, geminiApiKey: e.target.value }))
                      }
                      placeholder="AIza..."
                      autoComplete="off"
                      className="calm-input mono-num"
                    />
                  </div>

                  {/* OpenAI */}
                  <div className="space-y-1.5 pt-2" style={{ borderTop: '1px solid var(--hairline)' }}>
                    <div className="flex items-center justify-between">
                      <span className="ink-2 font-medium">OpenAI API</span>
                      <span className="ink-3">编剧 · 备用语音与考据</span>
                    </div>
                    <input
                      type={showKeys ? 'text' : 'password'}
                      value={credDraft.openaiApiKey}
                      onChange={(e) =>
                        setCredDraft((prev) => ({ ...prev, openaiApiKey: e.target.value }))
                      }
                      placeholder="sk-..."
                      autoComplete="off"
                      className="calm-input mono-num"
                    />
                    <input
                      type="url"
                      value={credDraft.openaiBaseUrl ?? ''}
                      onChange={(e) =>
                        setCredDraft((prev) => ({ ...prev, openaiBaseUrl: e.target.value }))
                      }
                      placeholder={`自定义 Base URL（默认 ${DEFAULT_PROVIDER_BASE_URLS.openai}）`}
                      className="calm-input mono-num text-[11.5px]"
                    />
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      className="tactile px-4 py-1.5 rounded-full font-medium"
                      style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                    >
                      保存密钥至本机
                    </button>
                  </div>
                </form>

                {/* Per-Task Routing */}
                <div
                  className="pt-4 space-y-3"
                  style={{ borderTop: '1px solid var(--hairline)' }}
                >
                  <div className="text-[13px] font-medium ink">任务模型路由</div>

                  {/* ASR */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                    <span className="ink-2">语音识别 (ASR)</span>
                    <select
                      aria-label="语音识别提供商"
                      value={settings.routing.voiceAsrProvider}
                      onChange={(e) => {
                        const provider = e.target.value as 'gemini' | 'openai';
                        const defaultModel =
                          getAsrModelOptions(provider)[0]?.id ??
                          (provider === 'gemini' ? 'gemini-transcribe-1' : 'gpt-4o-transcribe');
                        onUpdateRouting({
                          voiceAsrProvider: provider,
                          voiceAsrModel: defaultModel,
                        });
                      }}
                      className="calm-input"
                    >
                      <option value="gemini">Gemini</option>
                      <option value="openai">OpenAI</option>
                    </select>
                    <select
                      aria-label="语音识别模型"
                      value={settings.routing.voiceAsrModel}
                      onChange={(e) => onUpdateRouting({ voiceAsrModel: e.target.value })}
                      className="calm-input"
                    >
                      {getAsrModelOptions(settings.routing.voiceAsrProvider).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Polishing */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                    <span className="ink-2">三档语音润色</span>
                    <select
                      aria-label="三档语音润色提供商"
                      value={settings.routing.voicePolishProvider}
                      onChange={(e) => {
                        const provider = e.target.value as AIProviderId;
                        onUpdateRouting({
                          voicePolishProvider: provider,
                          voicePolishModel:
                            getTextModelOptions(provider)[0]?.id ??
                            PROVIDER_MODEL_OPTIONS[provider][0].id,
                        });
                      }}
                      className="calm-input"
                    >
                      <option value="deepseek">DeepSeek</option>
                      <option value="gemini">Gemini</option>
                      <option value="openai">OpenAI</option>
                    </select>
                    <select
                      aria-label="三档语音润色模型"
                      value={settings.routing.voicePolishModel}
                      onChange={(e) => onUpdateRouting({ voicePolishModel: e.target.value })}
                      className="calm-input"
                    >
                      {getTextModelOptions(settings.routing.voicePolishProvider).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Web Research */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                    <span className="ink-2">联网考据</span>
                    <select
                      aria-label="联网考据提供商"
                      value={settings.routing.researchWebProvider}
                      onChange={(e) => {
                        const provider = e.target.value as 'gemini' | 'openai';
                        onUpdateRouting({
                          researchWebProvider: provider,
                          researchWebModel:
                            getTextModelOptions(provider)[0]?.id ??
                            PROVIDER_MODEL_OPTIONS[provider][0].id,
                        });
                      }}
                      className="calm-input"
                    >
                      <option value="gemini">Gemini</option>
                      <option value="openai">OpenAI</option>
                    </select>
                    <select
                      aria-label="联网考据模型"
                      value={settings.routing.researchWebModel}
                      onChange={(e) => onUpdateRouting({ researchWebModel: e.target.value })}
                      className="calm-input"
                    >
                      {getTextModelOptions(settings.routing.researchWebProvider).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Fast Q&A */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
                    <span className="ink-2">快速知识问答</span>
                    <select
                      aria-label="快速知识问答提供商"
                      value={settings.routing.researchFastProvider}
                      onChange={(e) => {
                        const provider = e.target.value as AIProviderId;
                        onUpdateRouting({
                          researchFastProvider: provider,
                          researchFastModel:
                            getTextModelOptions(provider)[0]?.id ??
                            PROVIDER_MODEL_OPTIONS[provider][0].id,
                        });
                      }}
                      className="calm-input"
                    >
                      <option value="deepseek">DeepSeek</option>
                      <option value="gemini">Gemini</option>
                      <option value="openai">OpenAI</option>
                    </select>
                    <select
                      aria-label="快速知识问答模型"
                      value={settings.routing.researchFastModel}
                      onChange={(e) => onUpdateRouting({ researchFastModel: e.target.value })}
                      className="calm-input"
                    >
                      {getTextModelOptions(settings.routing.researchFastProvider).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* ---------------- 3. 审稿人设 ---------------- */}
            {section === 'personas' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {personas.map((p) => {
                      const active = !creatingPersona && activePersona?.id === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setCreatingPersona(false);
                            setEditingPersonaId(p.id);
                          }}
                          className={`tactile px-3 py-1 rounded-full ${
                            active ? 'ink font-medium' : 'ink-3 hover:ink-2'
                          }`}
                          style={{
                            background: active
                              ? 'var(--sidebar-row-active)'
                              : 'var(--sidebar-row-hover)',
                          }}
                        >
                          {p.name}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setCreatingPersona((prev) => !prev)}
                    className="tactile px-3 py-1 rounded-full font-medium"
                    style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                  >
                    {creatingPersona ? '取消新建' : '+ 自定义视角'}
                  </button>
                </div>

                {creatingPersona ? (
                  <form onSubmit={handleCreatePersonaSubmit} className="space-y-3 pt-1">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={newPersona.name}
                        onChange={(e) =>
                          setNewPersona((prev) => ({ ...prev, name: e.target.value }))
                        }
                        placeholder="角色全称（如：民国器物顾问）"
                        className="calm-input"
                        required
                      />
                      <input
                        type="text"
                        value={newPersona.shortName}
                        onChange={(e) =>
                          setNewPersona((prev) => ({ ...prev, shortName: e.target.value }))
                        }
                        placeholder="简称（≤4字，如：考据）"
                        className="calm-input"
                      />
                    </div>
                    <input
                      type="text"
                      value={newPersona.roleFocus}
                      onChange={(e) =>
                        setNewPersona((prev) => ({ ...prev, roleFocus: e.target.value }))
                      }
                      placeholder="关注维度（如：年代器物、语言时代感、细节破绽）"
                      className="calm-input"
                      required
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        aria-label="新建人设提供商"
                        value={newPersona.provider}
                        onChange={(e) => {
                          const provider = e.target.value as AIProviderId;
                          setNewPersona((prev) => ({
                            ...prev,
                            provider,
                            model:
                              getTextModelOptions(provider)[0]?.id ??
                              PROVIDER_MODEL_OPTIONS[provider][0].id,
                          }));
                        }}
                        className="calm-input"
                      >
                        <option value="deepseek">DeepSeek</option>
                        <option value="gemini">Gemini</option>
                        <option value="openai">OpenAI</option>
                      </select>
                      <select
                        aria-label="新建人设模型"
                        value={newPersona.model}
                        onChange={(e) =>
                          setNewPersona((prev) => ({ ...prev, model: e.target.value }))
                        }
                        className="calm-input"
                      >
                        {getTextModelOptions(newPersona.provider).map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      value={newPersona.systemPrompt}
                      onChange={(e) =>
                        setNewPersona((prev) => ({ ...prev, systemPrompt: e.target.value }))
                      }
                      rows={4}
                      placeholder="审稿人设提示词……"
                      className="calm-input resize-y leading-relaxed"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        className="tactile px-4 py-1.5 rounded-full font-medium"
                        style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                      >
                        创建人设
                      </button>
                    </div>
                  </form>
                ) : (
                  activePersona && (
                    <div className="space-y-3 pt-1">
                      <div className="flex items-center justify-between">
                        <span className="ink-3">
                          {activePersona.isBuiltin ? '内置核心视角' : '自定义视角'}
                        </span>
                        {!activePersona.isBuiltin && (
                          <button
                            type="button"
                            onClick={() => onDeletePersona(activePersona.id)}
                            className="ink-vermilion hover:opacity-80 tactile"
                          >
                            删除此视角
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="ink-3">角色名称</label>
                          <input
                            type="text"
                            value={activePersona.name}
                            onChange={(e) =>
                              onUpdatePersona(activePersona.id, { name: e.target.value })
                            }
                            className="calm-input"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="ink-3">简称</label>
                          <input
                            type="text"
                            value={activePersona.shortName}
                            onChange={(e) =>
                              onUpdatePersona(activePersona.id, { shortName: e.target.value })
                            }
                            className="calm-input"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="ink-3">审稿侧重</label>
                        <input
                          type="text"
                          value={activePersona.roleFocus}
                          onChange={(e) =>
                            onUpdatePersona(activePersona.id, { roleFocus: e.target.value })
                          }
                          className="calm-input"
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <div className="space-y-1">
                          <label className="ink-3">提供商</label>
                          <select
                            aria-label="人设提供商"
                            value={activePersona.provider}
                            onChange={(e) => {
                              const provider = e.target.value as AIProviderId;
                              onUpdatePersona(activePersona.id, {
                                provider,
                                model:
                                  getTextModelOptions(provider)[0]?.id ??
                                  PROVIDER_MODEL_OPTIONS[provider][0].id,
                              });
                            }}
                            className="calm-input"
                          >
                            <option value="deepseek">DeepSeek</option>
                            <option value="gemini">Gemini</option>
                            <option value="openai">OpenAI</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="ink-3">绑定模型</label>
                          <select
                            aria-label="人设绑定模型"
                            value={activePersona.model}
                            onChange={(e) =>
                              onUpdatePersona(activePersona.id, { model: e.target.value })
                            }
                            className="calm-input"
                          >
                            {getTextModelOptions(activePersona.provider).map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.label}
                              </option>
                            ))}
                            {!getTextModelOptions(activePersona.provider).some(
                              (o) => o.id === activePersona.model,
                            ) && <option value={activePersona.model}>{activePersona.model}</option>}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="ink-3">严苛度</label>
                          <select
                            value={activePersona.strictness}
                            onChange={(e) =>
                              onUpdatePersona(activePersona.id, {
                                strictness: e.target.value as Persona['strictness'],
                              })
                            }
                            className="calm-input"
                          >
                            <option value="harsh">严苛挑刺</option>
                            <option value="balanced">平衡探讨</option>
                          </select>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="ink-3">人设指令（系统仍会自动附加反代写与零打分红线）</label>
                        <textarea
                          value={activePersona.systemPrompt}
                          onChange={(e) =>
                            onUpdatePersona(activePersona.id, { systemPrompt: e.target.value })
                          }
                          rows={5}
                          className="calm-input resize-y leading-relaxed"
                        />
                      </div>
                    </div>
                  )
                )}
              </div>
            )}

            {/* ---------------- 4. 云同步与密钥库 ---------------- */}
            {section === 'sync' && (
              <div className="space-y-5">
                {/* Sync Status Summary */}
                <div
                  className="p-3.5 rounded-2xl flex items-center justify-between gap-3"
                  style={{ background: 'var(--sidebar-row-hover)' }}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[13px] font-medium ink flex items-center gap-2">
                      <span>{syncState.userEmail || '未连接私人 Firebase'}</span>
                      {syncState.status === 'synced' && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] ink-sage"
                          style={{ background: 'var(--sage-soft)' }}
                        >
                          已同步
                        </span>
                      )}
                    </div>
                    <div className="ink-3 mono-num">
                      {syncState.lastSyncedAt
                        ? `上次同步：${new Date(syncState.lastSyncedAt).toLocaleTimeString('zh-CN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : '全部手稿默认本地优先保存'}
                      {syncState.pendingConflicts > 0
                        ? ` · 已保护 ${syncState.pendingConflicts} 份冲突副本`
                        : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {syncState.userEmail && (
                      <>
                        <button
                          type="button"
                          disabled={syncState.status === 'syncing' || vaultBusy}
                          onClick={() => void onSyncNow()}
                          className="tactile px-3 py-1.5 rounded-full font-medium disabled:opacity-50"
                          style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                        >
                          {syncState.status === 'syncing' ? '同步中…' : '立即同步'}
                        </button>
                        <button
                          type="button"
                          disabled={vaultBusy}
                          onClick={() => void onSignOutFirebase()}
                          className="tactile px-2.5 py-1.5 rounded-full ink-3 hover:ink"
                        >
                          退出
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Firebase Project Config */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-medium ink">Firebase 私人项目配置</span>
                    <button
                      type="button"
                      onClick={() => {
                        saveFirebaseConfigToSettings();
                        onNotify('Firebase 配置已保存');
                      }}
                      className="ink-2 hover:ink tactile"
                    >
                      保存配置
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={fbDraft.projectId}
                      onChange={(e) => setFbDraft((p) => ({ ...p, projectId: e.target.value }))}
                      placeholder="projectId"
                      className="calm-input mono-num"
                    />
                    <input
                      type="text"
                      value={fbDraft.authDomain}
                      onChange={(e) => setFbDraft((p) => ({ ...p, authDomain: e.target.value }))}
                      placeholder="authDomain (xxx.firebaseapp.com)"
                      className="calm-input mono-num"
                    />
                    <input
                      type="text"
                      value={fbDraft.apiKey}
                      onChange={(e) => setFbDraft((p) => ({ ...p, apiKey: e.target.value }))}
                      placeholder="apiKey"
                      className="calm-input mono-num"
                    />
                    <input
                      type="text"
                      value={fbDraft.appId}
                      onChange={(e) => setFbDraft((p) => ({ ...p, appId: e.target.value }))}
                      placeholder="appId"
                      className="calm-input mono-num"
                    />
                  </div>
                </div>

                {/* Single-Owner Sign-In */}
                {!syncState.userEmail && (
                  <form
                    onSubmit={(e) => void handleFirebaseSignIn(e)}
                    className="pt-4 space-y-2.5"
                    style={{ borderTop: '1px solid var(--hairline)' }}
                  >
                    <div className="text-[13px] font-medium ink">单人私有账号登录</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="作者邮箱"
                        className="calm-input"
                      />
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="登录密码"
                        className="calm-input"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={vaultBusy}
                        className="tactile px-4 py-1.5 rounded-full font-medium disabled:opacity-50"
                        style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                      >
                        {vaultBusy ? '正在登录…' : '登录并启用云同步'}
                      </button>
                    </div>
                  </form>
                )}

                {/* E2EE API Key Vault */}
                <div
                  className="pt-4 space-y-3"
                  style={{ borderTop: '1px solid var(--hairline)' }}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium ink flex items-center gap-2">
                        <span>API Key 端到端加密同步</span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] mono-num ink-sage"
                          style={{ background: 'var(--sage-soft)' }}
                        >
                          PBKDF2 · AES-256-GCM
                        </span>
                      </div>
                      <div className="ink-3 mt-0.5">
                        口令仅在本机派生密钥，永不上传；关闭后立即删除云端密文。
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() => void handleToggleE2ee(!settings.e2eeSyncEnabled)}
                      className="tactile px-3 py-1 rounded-full shrink-0 font-medium"
                      style={{
                        background: settings.e2eeSyncEnabled
                          ? 'var(--sage-soft)'
                          : 'var(--sidebar-row-hover)',
                        color: settings.e2eeSyncEnabled ? 'var(--sage)' : 'var(--ink-2)',
                      }}
                    >
                      {settings.e2eeSyncEnabled ? '云端密文' : '仅存本机'}
                    </button>
                  </div>

                  <div className="space-y-2">
                    <input
                      type="password"
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      placeholder="输入个人同步口令（用于本机加密或新设备解密）"
                      className="calm-input"
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        disabled={vaultBusy}
                        onClick={() => void handlePullVault()}
                        className="tactile px-3 py-1.5 rounded-full ink-2 hover:ink disabled:opacity-50"
                        style={{ background: 'var(--sidebar-row-hover)' }}
                      >
                        从云端解密拉取
                      </button>
                      <button
                        type="button"
                        disabled={vaultBusy}
                        onClick={() => void handlePushVault()}
                        className="tactile px-3.5 py-1.5 rounded-full font-medium disabled:opacity-50"
                        style={{ background: 'var(--ink)', color: 'var(--ink-inv)' }}
                      >
                        加密并上传密钥库
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
