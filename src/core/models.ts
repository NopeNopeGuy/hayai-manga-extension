export interface TranslationModel {
  id: string;
  name: string;
  provider: string;
  model: string;
  credits: number;
  isDefault: boolean;
  available: boolean;
  isOpenOrZdrOverride?: boolean | null;
}

export const FALLBACK_MODELS: readonly TranslationModel[] = [
  {
    id: 'deepseek-flash',
    name: 'DeepSeek V4.1 Flash',
    provider: 'deepseek',
    model: 'deepseek/deepseek-v4.1-flash-eoy-holiday',
    credits: 1.0,
    isDefault: true,
    available: true,
  },
  {
    id: 'gemini-flash-lite',
    name: 'Gemini Flash Lite',
    provider: 'google',
    model: 'gemini-3.5-flash-lite',
    credits: 1.5,
    isDefault: false,
    available: true,
    isOpenOrZdrOverride: false,
  },
];

export function modelFromJson(json: Record<string, unknown>): TranslationModel {
  const overrideFlag =
    typeof json.open === 'boolean'
      ? json.open
      : typeof json.zdr === 'boolean'
        ? json.zdr
        : null;
  const id = typeof json.id === 'string' ? json.id : '';
  return {
    id,
    name: typeof json.name === 'string' ? json.name : id || 'Unknown',
    provider: typeof json.provider === 'string' ? json.provider : '',
    model: typeof json.model === 'string' ? json.model : '',
    credits: typeof json.credits === 'number' && Number.isFinite(json.credits) ? json.credits : 1.0,
    isDefault: json.default === true,
    available: json.available !== false,
    isOpenOrZdrOverride: overrideFlag,
  };
}

/**
 * Matches `TranslationModel.isDeepSeekGlmOrOpen` in the Flutter app.
 * Open/ZDR models are recommended for NSFW sites because closed upstream
 * providers may reject NSFW pages while still consuming credits.
 */
export function isDeepSeekGlmOrOpen(model: TranslationModel): boolean {
  if (typeof model.isOpenOrZdrOverride === 'boolean') {
    return model.isOpenOrZdrOverride;
  }
  const descriptor = `${model.id} ${model.name} ${model.provider} ${model.model}`.toLowerCase();
  const safeTokens = [
    'deepseek',
    'glm',
    'zai',
    'qwen',
    'llama',
    'mistral',
    'mixtral',
    'gemma',
    'gpt-oss',
    'open',
  ];
  return safeTokens.some((token) => descriptor.includes(token));
}

export function requiresUpstreamNsfwWarning(model: TranslationModel): boolean {
  return !isDeepSeekGlmOrOpen(model);
}

export interface ExtensionSettings {
  sourceLangCode: string;
  targetLangCode: string;
  selectedModelId: string;
  autoDetectFab: boolean;
  autoTranslateOnScroll: boolean;
  showOriginalToggle: boolean;
  dismissedUpstreamNsfwWarning: boolean;
  minImageDimension: number;
  maxImageDimension: number;
  jpegQuality: number;
  preferSeamlessOverlay: boolean;
  activeSeriesOverride: string;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  sourceLangCode: 'JPN',
  targetLangCode: 'ENG',
  selectedModelId: 'deepseek-flash',
  autoDetectFab: true,
  autoTranslateOnScroll: false,
  showOriginalToggle: true,
  dismissedUpstreamNsfwWarning: false,
  minImageDimension: 260,
  maxImageDimension: 2048,
  jpegQuality: 0.9,
  preferSeamlessOverlay: true,
  activeSeriesOverride: '',
};

export interface AuthSession {
  uid: string;
  email: string | null;
  isAnonymous: boolean;
  idToken: string;
  refreshToken: string;
  /** Epoch milliseconds when idToken expires. */
  expiresAt: number;
}

export interface SitePreferences {
  fabHidden: boolean;
  autoTranslate: boolean;
  seriesId?: string;
}

export interface DetectedImageCandidate {
  id: string;
  kind: 'img' | 'canvas' | 'bg';
  src: string;
  width: number;
  height: number;
  top: number;
  left: number;
  index: number;
}

export interface TranslationProgress {
  jobId: string;
  tabId: number;
  status: 'idle' | 'fetching' | 'connecting' | 'translating' | 'done' | 'error' | 'cancelled';
  message: string;
  total: number;
  completed: number;
  failed: number;
  progress: number;
  error?: string;
}

export type ExtensionMessage =
  | { type: 'HAYAI_GET_STATE'; tabId?: number; url?: string }
  | { type: 'HAYAI_GET_MODELS'; force?: boolean }
  | { type: 'HAYAI_FETCH_CREDITS' }
  | { type: 'HAYAI_AUTH_SIGN_IN'; email: string; password: string }
  | { type: 'HAYAI_AUTH_SIGN_UP'; email: string; password: string }
  | { type: 'HAYAI_AUTH_SIGN_IN_ANON' }
  | { type: 'HAYAI_AUTH_SIGN_OUT' }
  | { type: 'HAYAI_SYNC_WEB_AUTH'; session: AuthSession; force?: boolean }
  | { type: 'HAYAI_TRY_WEB_AUTO_SIGN_IN'; force?: boolean }
  | { type: 'HAYAI_CONTENT_READ_WEB_AUTH' }
  | { type: 'HAYAI_SAVE_SETTINGS'; patch: Partial<ExtensionSettings> }
  | { type: 'HAYAI_GET_GLOSSARY'; seriesId: string }
  | { type: 'HAYAI_SET_GLOSSARY'; seriesId: string; entries: Record<string, string> }
  | { type: 'HAYAI_LIST_GLOSSARIES' }
  | { type: 'HAYAI_DELETE_GLOSSARY'; seriesId: string }
  | { type: 'HAYAI_GET_SITE_PREFS'; hostname: string }
  | { type: 'HAYAI_SET_SITE_PREFS'; hostname: string; patch: Partial<SitePreferences> }
  | {
      type: 'HAYAI_FETCH_IMAGE_BYTES';
      url: string;
      referer?: string;
    }
  | {
      type: 'HAYAI_START_JOB';
      tabId?: number;
      seriesId: string;
      pageUrl: string;
      images: Array<{
        id: string;
        src: string;
        kind: 'img' | 'canvas' | 'bg';
        dataBase64?: string;
        mimeType?: string;
      }>;
    }
  | { type: 'HAYAI_CANCEL_JOB'; jobId?: string; tabId?: number }
  | { type: 'HAYAI_TRANSLATE_SINGLE_URL'; src: string; pageUrl: string; tabId?: number }
  // Background -> Content script events
  | { type: 'HAYAI_CONTENT_SCAN' }
  | { type: 'HAYAI_CONTENT_TRANSLATE_ALL' }
  | { type: 'HAYAI_CONTENT_TRANSLATE_SINGLE'; src: string }
  | { type: 'HAYAI_CONTENT_TOGGLE_ORIGINAL' }
  | { type: 'HAYAI_CONTENT_RESET_PAGE' }
  | { type: 'HAYAI_CONTENT_TOGGLE_DRAWER' }
  | { type: 'HAYAI_CONTENT_JOB_PROGRESS'; progress: TranslationProgress }
  | {
      type: 'HAYAI_CONTENT_PAGE_DONE';
      jobId: string;
      id: string;
      index: number;
      mimeType: string;
      dataBase64: string;
    }
  | {
      type: 'HAYAI_CONTENT_PAGE_ERROR';
      jobId: string;
      id: string;
      index: number;
      error: string;
    }
  | {
      type: 'HAYAI_CONTENT_REQUEST_IMAGE_DATA';
      jobId: string;
      id: string;
      src: string;
      kind: 'img' | 'canvas' | 'bg';
    };
