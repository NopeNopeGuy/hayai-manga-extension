import { sendRuntimeMessage } from '../core/browser.ts';
import type { ExtensionMessage, ExtensionSettings } from '../core/models.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const statusBanner = $<HTMLDivElement>('statusBanner');
const minDimInput = $<HTMLInputElement>('minDimInput');
const maxDimInput = $<HTMLInputElement>('maxDimInput');
const seriesOverrideInput = $<HTMLInputElement>('seriesOverrideInput');
const saveSettingsBtn = $<HTMLButtonElement>('saveSettingsBtn');
const glossarySeriesInput = $<HTMLInputElement>('glossarySeriesInput');
const glossaryEntriesInput = $<HTMLTextAreaElement>('glossaryEntriesInput');
const saveGlossaryBtn = $<HTMLButtonElement>('saveGlossaryBtn');
const glossaryList = $<HTMLDivElement>('glossaryList');

function showStatus(msg: string, isError = false): void {
  statusBanner.textContent = msg;
  statusBanner.classList.toggle('error', isError);
  statusBanner.classList.remove('hidden');
}

function parseGlossaryText(raw: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('=')) continue;
    const eq = trimmed.indexOf('=');
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (k && v) entries[k] = v;
  }
  return entries;
}

function formatGlossaryText(entries: Record<string, string>): string {
  return Object.entries(entries)
    .map(([k, v]) => `${k} = ${v}`)
    .join('\n');
}

async function renderGlossaries(): Promise<void> {
  const res = await sendRuntimeMessage<{
    ok?: boolean;
    glossaries?: Record<string, Record<string, string>>;
  }>({ type: 'HAYAI_LIST_GLOSSARIES' } satisfies ExtensionMessage);
  const all = res?.glossaries ?? {};
  glossaryList.textContent = '';

  const keys = Object.keys(all).sort();
  if (keys.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted small';
    empty.textContent = 'No saved glossaries yet.';
    glossaryList.appendChild(empty);
    return;
  }

  for (const seriesId of keys) {
    const entries = all[seriesId] ?? {};
    const count = Object.keys(entries).length;
    const row = document.createElement('div');
    row.className = 'glossary-item';

    const meta = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = seriesId;
    const sub = document.createElement('div');
    sub.className = 'muted small';
    sub.textContent = `${count} term${count === 1 ? '' : 's'}`;
    meta.append(title, sub);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '6px';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn small-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => {
      glossarySeriesInput.value = seriesId;
      glossaryEntriesInput.value = formatGlossaryText(entries);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn danger small-btn';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', async () => {
      await sendRuntimeMessage({ type: 'HAYAI_DELETE_GLOSSARY', seriesId } satisfies ExtensionMessage);
      await renderGlossaries();
      showStatus(`Deleted glossary "${seriesId}".`);
    });

    actions.append(editBtn, delBtn);
    row.append(meta, actions);
    glossaryList.appendChild(row);
  }
}

async function init(): Promise<void> {
  const state = await sendRuntimeMessage<{
    ok?: boolean;
    settings?: ExtensionSettings;
  }>({ type: 'HAYAI_GET_STATE' } satisfies ExtensionMessage);

  if (state?.settings) {
    minDimInput.value = String(state.settings.minImageDimension);
    maxDimInput.value = String(state.settings.maxImageDimension);
    seriesOverrideInput.value = state.settings.activeSeriesOverride;
  }

  saveSettingsBtn.addEventListener('click', async () => {
    const minDim = Math.max(100, Math.min(1000, Number.parseInt(minDimInput.value, 10) || 260));
    const maxDim = Math.max(720, Math.min(4096, Number.parseInt(maxDimInput.value, 10) || 2048));
    await sendRuntimeMessage({
      type: 'HAYAI_SAVE_SETTINGS',
      patch: {
        minImageDimension: minDim,
        maxImageDimension: maxDim,
        activeSeriesOverride: seriesOverrideInput.value.trim(),
      },
    } satisfies ExtensionMessage);
    showStatus('Settings saved.');
  });

  saveGlossaryBtn.addEventListener('click', async () => {
    const seriesId = glossarySeriesInput.value.trim();
    if (!seriesId) {
      showStatus('Enter a series ID.', true);
      return;
    }
    const entries = parseGlossaryText(glossaryEntriesInput.value);
    await sendRuntimeMessage({
      type: 'HAYAI_SET_GLOSSARY',
      seriesId,
      entries,
    } satisfies ExtensionMessage);
    await renderGlossaries();
    showStatus(`Saved glossary "${seriesId}" (${Object.keys(entries).length} terms).`);
  });

  await renderGlossaries();
}

void init();
