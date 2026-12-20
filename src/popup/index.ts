import { getActiveTab, getExtApi, sendRuntimeMessage, sendTabMessage } from '../core/browser.ts';
import { LANGUAGE_OPTIONS, WEB_APP_URL } from '../core/constants.ts';
import { requiresUpstreamNsfwWarning } from '../core/models.ts';
import type {
  ExtensionMessage,
  ExtensionSettings,
  TranslationModel,
  TranslationProgress,
} from '../core/models.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const creditsBadge = $<HTMLButtonElement>('creditsBadge');
const creditsText = $<HTMLSpanElement>('creditsText');
const statusBanner = $<HTMLDivElement>('statusBanner');
const pageCountTitle = $<HTMLDivElement>('pageCountTitle');
const seriesHintText = $<HTMLDivElement>('seriesHintText');
const rescanBtn = $<HTMLButtonElement>('rescanBtn');
const progressWrap = $<HTMLDivElement>('progressWrap');
const progressBar = $<HTMLDivElement>('progressBar');
const progressMessage = $<HTMLDivElement>('progressMessage');
const translateAllBtn = $<HTMLButtonElement>('translateAllBtn');
const cancelBtn = $<HTMLButtonElement>('cancelBtn');
const toggleOriginalBtn = $<HTMLButtonElement>('toggleOriginalBtn');
const resetPageBtn = $<HTMLButtonElement>('resetPageBtn');
const sourceLangSelect = $<HTMLSelectElement>('sourceLangSelect');
const targetLangSelect = $<HTMLSelectElement>('targetLangSelect');
const modelSelect = $<HTMLSelectElement>('modelSelect');
const nsfwWarning = $<HTMLDivElement>('nsfwWarning');
const autoFabToggle = $<HTMLInputElement>('autoFabToggle');
const authSignedOutCard = $<HTMLElement>('authSignedOutCard');
const authSignedInCard = $<HTMLElement>('authSignedInCard');
const accountEmailText = $<HTMLDivElement>('accountEmailText');
const emailInput = $<HTMLInputElement>('emailInput');
const passwordInput = $<HTMLInputElement>('passwordInput');
const signInBtn = $<HTMLButtonElement>('signInBtn');
const signUpBtn = $<HTMLButtonElement>('signUpBtn');
const syncWebAuthBtn = $<HTMLButtonElement>('syncWebAuthBtn');
const guestBtn = $<HTMLButtonElement>('guestBtn');
const signOutBtn = $<HTMLButtonElement>('signOutBtn');
const openOptionsBtn = $<HTMLButtonElement>('openOptionsBtn');
const openWebAppBtn = $<HTMLButtonElement>('openWebAppBtn');

let currentTabId: number | undefined;
let models: TranslationModel[] = [];
let currentSettings: ExtensionSettings | null = null;

function showBanner(text: string, isError = false): void {
  statusBanner.textContent = text;
  statusBanner.classList.toggle('error', isError);
  statusBanner.classList.remove('hidden');
}

function clearBanner(): void {
  statusBanner.classList.add('hidden');
}

function populateLanguages(sourceCode: string, targetCode: string): void {
  sourceLangSelect.textContent = '';
  targetLangSelect.textContent = '';
  for (const [code, name] of Object.entries(LANGUAGE_OPTIONS)) {
    const optS = document.createElement('option');
    optS.value = code;
    optS.textContent = name;
    if (code === sourceCode) optS.selected = true;
    sourceLangSelect.appendChild(optS);

    const optT = document.createElement('option');
    optT.value = code;
    optT.textContent = name;
    if (code === targetCode) optT.selected = true;
    targetLangSelect.appendChild(optT);
  }
}

function populateModels(list: TranslationModel[], selectedId: string): void {
  models = list;
  modelSelect.textContent = '';
  for (const m of list) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.name} (${m.credits} cr)`;
    if (m.id === selectedId) opt.selected = true;
    modelSelect.appendChild(opt);
  }
  updateNsfwWarning(selectedId);
}

function updateNsfwWarning(selectedId: string): void {
  const model = models.find((m) => m.id === selectedId);
  const show = Boolean(model && requiresUpstreamNsfwWarning(model));
  nsfwWarning.classList.toggle('hidden', !show);
}

function updateAuthUi(auth: { uid: string; email: string | null; isAnonymous: boolean } | null): void {
  if (auth) {
    authSignedOutCard.classList.add('hidden');
    authSignedInCard.classList.remove('hidden');
    accountEmailText.textContent = auth.isAnonymous
      ? 'Guest account'
      : auth.email || `Account ${auth.uid.slice(0, 8)}`;
  } else {
    authSignedOutCard.classList.remove('hidden');
    authSignedInCard.classList.add('hidden');
    creditsText.textContent = 'Sign in';
  }
}

function updateProgressUi(progress: TranslationProgress | null): void {
  if (!progress) {
    progressWrap.classList.add('hidden');
    cancelBtn.classList.add('hidden');
    translateAllBtn.classList.remove('hidden');
    return;
  }
  const busy =
    progress.status === 'connecting' ||
    progress.status === 'fetching' ||
    progress.status === 'translating';
  progressWrap.classList.remove('hidden');
  progressBar.style.width = `${Math.round(Math.max(0, Math.min(1, progress.progress)) * 100)}%`;
  progressMessage.textContent = progress.message;
  cancelBtn.classList.toggle('hidden', !busy);
  translateAllBtn.classList.toggle('hidden', busy);
}

async function refreshCredits(): Promise<void> {
  creditsText.textContent = '…';
  try {
    const res = await sendRuntimeMessage<{ ok?: boolean; credits?: number | null; error?: string }>({
      type: 'HAYAI_FETCH_CREDITS',
    } satisfies ExtensionMessage);
    if (res?.ok && typeof res.credits === 'number') {
      const formatted = Number.isInteger(res.credits)
        ? String(res.credits)
        : res.credits.toFixed(1);
      creditsText.textContent = `${formatted} cr`;
    } else {
      creditsText.textContent = '—';
    }
  } catch {
    creditsText.textContent = '—';
  }
}

async function scanActiveTab(): Promise<void> {
  if (typeof currentTabId !== 'number') {
    pageCountTitle.textContent = 'Open a manga page to translate';
    return;
  }
  try {
    const res = await sendTabMessage<{
      ok?: boolean;
      count?: number;
      translatedCount?: number;
      seriesId?: string;
    }>(currentTabId, { type: 'HAYAI_CONTENT_SCAN' } satisfies ExtensionMessage);
    if (res?.ok) {
      const count = res.count ?? 0;
      const tl = res.translatedCount ?? 0;
      pageCountTitle.textContent =
        count > 0
          ? `${count} page${count === 1 ? '' : 's'} detected${tl > 0 ? ` · ${tl} translated` : ''}`
          : 'No manga pages detected';
      seriesHintText.textContent = `Series: ${res.seriesId ?? 'default'}`;
      translateAllBtn.disabled = count === 0;
      translateAllBtn.textContent =
        count > 0 ? `Translate ${count} page${count === 1 ? '' : 's'}` : 'No pages found';
    }
  } catch {
    pageCountTitle.textContent = 'Reload page to connect Hayai';
    translateAllBtn.disabled = true;
  }
}

async function saveSettingsPatch(patch: Partial<ExtensionSettings>): Promise<void> {
  const res = await sendRuntimeMessage<{ ok?: boolean; settings?: ExtensionSettings }>({
    type: 'HAYAI_SAVE_SETTINGS',
    patch,
  } satisfies ExtensionMessage);
  if (res?.settings) {
    currentSettings = res.settings;
  }
}

async function handleAuthAction(msg: ExtensionMessage): Promise<void> {
  clearBanner();
  try {
    const res = await sendRuntimeMessage<{
      ok?: boolean;
      error?: string;
      auth?: { uid: string; email: string | null; isAnonymous: boolean };
      credits?: number | null;
    }>(msg);
    if (!res?.ok) {
      showBanner(res?.error ?? 'Authentication failed.', true);
      return;
    }
    if (res.auth) {
      updateAuthUi(res.auth);
      passwordInput.value = '';
      if (typeof res.credits === 'number') {
        creditsText.textContent = `${Number.isInteger(res.credits) ? res.credits : res.credits.toFixed(1)} cr`;
      } else {
        void refreshCredits();
      }
      showBanner('Signed in successfully.');
    }
  } catch (err) {
    showBanner(err instanceof Error ? err.message : String(err), true);
  }
}

async function init(): Promise<void> {
  const tab = await getActiveTab();
  currentTabId = tab?.id;

  const state = await sendRuntimeMessage<{
    ok?: boolean;
    settings?: ExtensionSettings;
    auth?: { uid: string; email: string | null; isAnonymous: boolean } | null;
    models?: TranslationModel[];
    activeJob?: TranslationProgress | null;
  }>({
    type: 'HAYAI_GET_STATE',
    tabId: currentTabId,
    url: tab?.url,
  } satisfies ExtensionMessage);

  if (state?.settings) {
    currentSettings = state.settings;
    populateLanguages(state.settings.sourceLangCode, state.settings.targetLangCode);
    autoFabToggle.checked = state.settings.autoDetectFab;
  } else {
    populateLanguages('JPN', 'ENG');
  }

  populateModels(state?.models ?? [], currentSettings?.selectedModelId ?? 'deepseek-flash');
  updateAuthUi(state?.auth ?? null);
  updateProgressUi(state?.activeJob ?? null);

  if (state?.auth) {
    void refreshCredits();
  }
  await scanActiveTab();

  // Refresh models in background
  sendRuntimeMessage<{ ok?: boolean; models?: TranslationModel[] }>({
    type: 'HAYAI_GET_MODELS',
    force: true,
  } satisfies ExtensionMessage)
    .then((res) => {
      if (res?.ok && Array.isArray(res.models) && res.models.length > 0) {
        populateModels(res.models, currentSettings?.selectedModelId ?? 'deepseek-flash');
      }
    })
    .catch(() => {});

  creditsBadge.addEventListener('click', () => void refreshCredits());
  rescanBtn.addEventListener('click', () => void scanActiveTab());

  translateAllBtn.addEventListener('click', async () => {
    clearBanner();
    if (typeof currentTabId !== 'number') return;
    try {
      const res = await sendTabMessage<{ ok?: boolean; error?: string }>(currentTabId, {
        type: 'HAYAI_CONTENT_TRANSLATE_ALL',
      } satisfies ExtensionMessage);
      if (!res?.ok) {
        showBanner(res?.error ?? 'Could not start translation.', true);
      } else {
        showBanner('Translation started — pages will appear as they finish.');
      }
    } catch {
      showBanner('Reload this tab first so Hayai can attach to it.', true);
    }
  });

  cancelBtn.addEventListener('click', async () => {
    await sendRuntimeMessage({ type: 'HAYAI_CANCEL_JOB', tabId: currentTabId } satisfies ExtensionMessage);
    updateProgressUi(null);
  });

  toggleOriginalBtn.addEventListener('click', () => {
    if (typeof currentTabId === 'number') {
      void sendTabMessage(currentTabId, { type: 'HAYAI_CONTENT_TOGGLE_ORIGINAL' } satisfies ExtensionMessage);
    }
  });

  resetPageBtn.addEventListener('click', () => {
    if (typeof currentTabId === 'number') {
      void sendTabMessage(currentTabId, { type: 'HAYAI_CONTENT_RESET_PAGE' } satisfies ExtensionMessage);
    }
    updateProgressUi(null);
  });

  sourceLangSelect.addEventListener('change', () => {
    void saveSettingsPatch({ sourceLangCode: sourceLangSelect.value });
  });

  targetLangSelect.addEventListener('change', () => {
    void saveSettingsPatch({ targetLangCode: targetLangSelect.value });
  });

  modelSelect.addEventListener('change', () => {
    updateNsfwWarning(modelSelect.value);
    void saveSettingsPatch({ selectedModelId: modelSelect.value });
  });

  autoFabToggle.addEventListener('change', () => {
    void saveSettingsPatch({ autoDetectFab: autoFabToggle.checked });
  });

  signInBtn.addEventListener('click', () => {
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || !password) {
      showBanner('Enter email and password.', true);
      return;
    }
    void handleAuthAction({ type: 'HAYAI_AUTH_SIGN_IN', email, password });
  });

  signUpBtn.addEventListener('click', () => {
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    if (!email || password.length < 6) {
      showBanner('Enter a valid email and password (6+ chars).', true);
      return;
    }
    void handleAuthAction({ type: 'HAYAI_AUTH_SIGN_UP', email, password });
  });

  syncWebAuthBtn.addEventListener('click', () => {
    void handleAuthAction({ type: 'HAYAI_TRY_WEB_AUTO_SIGN_IN', force: true });
  });

  guestBtn.addEventListener('click', () => {
    void handleAuthAction({ type: 'HAYAI_AUTH_SIGN_IN_ANON' });
  });

  signOutBtn.addEventListener('click', async () => {
    await sendRuntimeMessage({ type: 'HAYAI_AUTH_SIGN_OUT' } satisfies ExtensionMessage);
    updateAuthUi(null);
    showBanner('Signed out.');
  });

  openOptionsBtn.addEventListener('click', () => {
    const api = getExtApi();
    if (api?.runtime?.openOptionsPage) {
      api.runtime.openOptionsPage();
    }
  });

  openWebAppBtn.addEventListener('click', () => {
    const api = getExtApi();
    if (api?.tabs?.create) {
      void api.tabs.create({ url: WEB_APP_URL });
    } else {
      window.open(WEB_APP_URL, '_blank', 'noopener');
    }
  });
}

void init();
