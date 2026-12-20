export const API_BASE_URL = 'https://hayai-mtl.app';
export const WS_BASE_URL = 'wss://hayai-mtl.app';
export const WS_TRANSLATE_URL = `${WS_BASE_URL}/ws/translate`;
export const MODELS_URL = `${API_BASE_URL}/models`;
export const GET_TOKENS_URL = `${API_BASE_URL}/gettokens`;
export const WEB_APP_URL = `${API_BASE_URL}/app/`;
export const PRIVACY_URL = `${API_BASE_URL}/privacy`;

/**
 * Public Firebase web client configuration (matches
 * `hayai_manga_translator/lib/firebase_options.dart`).
 * Client-side Firebase API keys are not secrets.
 */
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDlnkl4vFZiYUoksyMs2vsFXIwRmjs4otY',
  projectId: 'hayai-manga',
  authDomain: 'hayai-manga.firebaseapp.com',
} as const;

export const FIREBASE_SIGN_IN_URL = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_CONFIG.apiKey}`;
export const FIREBASE_SIGN_UP_URL = `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FIREBASE_CONFIG.apiKey}`;
export const FIREBASE_SIGN_IN_ANON_URL = `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FIREBASE_CONFIG.apiKey}`;
export const FIREBASE_LOOKUP_URL = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_CONFIG.apiKey}`;
export const FIREBASE_TOKEN_URL = `https://securetoken.googleapis.com/v1/token?key=${FIREBASE_CONFIG.apiKey}`;

export const LANGUAGE_OPTIONS: Readonly<Record<string, string>> = {
  JPN: 'Japanese',
  ENG: 'English',
  CHS: 'Chinese (Simplified)',
  CHT: 'Chinese (Traditional)',
  KOR: 'Korean',
  FRA: 'French',
  DEU: 'German',
  ESP: 'Spanish',
  PTB: 'Portuguese (Brazil)',
  ITA: 'Italian',
  RUS: 'Russian',
  UKR: 'Ukrainian',
  PLK: 'Polish',
  CSY: 'Czech',
  NLD: 'Dutch',
  HUN: 'Hungarian',
  ROM: 'Romanian',
  TRK: 'Turkish',
  VIN: 'Vietnamese',
  ARA: 'Arabic',
  THA: 'Thai',
  IND: 'Indonesian',
  FIL: 'Filipino (Tagalog)',
  HIN: 'Hindi',
  BEN: 'Bengali',
  MAR: 'Marathi',
  TEL: 'Telugu',
  TAM: 'Tamil',
  GUJ: 'Gujarati',
  KAN: 'Kannada',
  MAL: 'Malayalam',
  PAN: 'Punjabi',
  ORI: 'Odia',
  ASM: 'Assamese',
  NEP: 'Nepali',
  SAN: 'Sanskrit',
  SIN: 'Sinhala',
  URD: 'Urdu',
  CNR: 'Montenegrin',
  SRP: 'Serbian',
  HRV: 'Croatian',
};

export const STORAGE_KEYS = {
  settings: 'hayai_settings_v1',
  auth: 'hayai_auth_v1',
  models: 'hayai_models_v1',
  glossaries: 'hayai_glossaries_v1',
  sitePrefs: 'hayai_site_prefs_v1',
  webSyncSuppressed: 'hayai_web_sync_suppressed_v1',
} as const;
