/**
 * OdAI State & Persistence Layer (zero global window leaks, safe storage helpers).
 */
import { SCENARIOS } from './config.js';
import { normalizeChatSession } from './security.js';

const STORAGE_KEY = 'odai_state_v2';
const LEGACY_STORAGE_KEYS = ['odai_game_state', 'odai_state'];
const ALLOWED_PROVIDERS = new Set(['gemini', 'openrouter', 'g4f', 'openai', 'groq', 'anthropic']);

export function safeGetStorage(key, fallback = null) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

export function safeSetStorage(key, value) {
  try {
    localStorage.setItem(key, String(value));
    return true;
  } catch {
    return false;
  }
}

export function generateId(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function clampNumber(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export const DEFAULT_ENGINE_CONFIG = {
  mode: 'gemini',
  geminiKey: '',
  geminiModel: 'auto',
  openrouterKey: '',
  openrouterModel: 'openrouter/free',
  serverUrl: '',
  openaiBaseUrl: '',
  apiKey: '',
  openaiModel: 'gpt-4o',
  groqKey: '',
  groqModel: 'llama-3.3-70b-versatile',
  anthropicKey: '',
  anthropicModel: 'claude-3-5-sonnet-20241022',
  temperature: 0.8,
  contextLength: 10,
};

export const state = {
  chats: [],
  activeChatId: null,
  currentScenarioKey: 'fantasy',
  history: [],
  inventory: [],
  memory: '',
  authorNote: '',
  realismMode: true,
  casualMode: false,
  behaviorPreset: 'classic',
  language: 'en',
  theme: 'dark',
  customColors: {
    bgPrimary: '#09090b',
    bgSurface: '#121216',
    accentPrimary: '#10b981',
    textPrimary: '#f4f4f5',
  },
  isGenerating: false,
  engineConfig: { ...DEFAULT_ENGINE_CONFIG },
};

export function getActiveChat() {
  return state.chats.find((c) => c.id === state.activeChatId) || null;
}

export function syncActiveChatToState() {
  const chat = getActiveChat();
  if (!chat) {
    state.history = [];
    state.inventory = [];
    state.memory = '';
    state.authorNote = '';
    state.currentScenarioKey = 'fantasy';
    return;
  }
  state.currentScenarioKey = chat.scenarioKey || 'fantasy';
  state.history = Array.isArray(chat.history) ? chat.history : [];
  state.inventory = Array.isArray(chat.inventory) ? chat.inventory : [];
  state.memory = typeof chat.memory === 'string' ? chat.memory : '';
  state.authorNote = typeof chat.authorNote === 'string' ? chat.authorNote : '';
}

export function persistActiveChat() {
  const chat = getActiveChat();
  if (!chat) return;
  chat.scenarioKey = state.currentScenarioKey;
  chat.history = state.history;
  chat.inventory = state.inventory;
  chat.memory = state.memory;
  chat.authorNote = state.authorNote;
  chat.updatedAt = Date.now();
  saveStateToStorage();
}

export function createChatSession({
  title,
  scenarioKey = 'fantasy',
  greeting = '',
  inventory = [],
  memory = '',
  authorNote = '',
  avatarUrl = '',
}) {
  const id = generateId('chat');
  const history = greeting
    ? [{
        id: generateId('msg'),
        type: 'ai',
        text: greeting,
        swipes: [greeting],
        swipeIndex: 0,
        timestamp: Date.now(),
      }]
    : [];

  const session = normalizeChatSession({
    id,
    title: title || 'New Story',
    scenarioKey,
    avatarUrl,
    history,
    inventory,
    memory,
    authorNote,
    updatedAt: Date.now(),
  });

  state.chats.unshift(session);
  state.activeChatId = session.id;
  syncActiveChatToState();
  saveStateToStorage();
  return session;
}

export function createScenarioChat(scenarioKey, lang = state.language) {
  const scen = SCENARIOS[scenarioKey] || SCENARIOS.fantasy;
  const pick = (obj) => obj[lang] || obj.en;
  return createChatSession({
    title: pick(scen.title),
    scenarioKey,
    greeting: pick(scen.intro),
    inventory: [...pick(scen.inventory)],
    memory: pick(scen.memory),
    authorNote: pick(scen.authorNote),
  });
}

export function deleteChatSession(chatId) {
  state.chats = state.chats.filter((c) => c.id !== chatId);
  if (state.activeChatId === chatId) {
    state.activeChatId = state.chats[0]?.id || null;
    syncActiveChatToState();
  }
  saveStateToStorage();
}

export function renameChatSession(chatId, newTitle) {
  const chat = state.chats.find((c) => c.id === chatId);
  const clean = String(newTitle ?? '').trim().slice(0, 120);
  if (!chat || !clean) return false;
  chat.title = clean;
  chat.updatedAt = Date.now();
  saveStateToStorage();
  return true;
}

export function saveStateToStorage() {
  const payload = {
    chats: state.chats,
    activeChatId: state.activeChatId,
    realismMode: state.realismMode,
    casualMode: state.casualMode,
    behaviorPreset: state.behaviorPreset,
    language: state.language,
    theme: state.theme,
    customColors: state.customColors,
    engineConfig: state.engineConfig,
  };
  safeSetStorage(STORAGE_KEY, JSON.stringify(payload));
}

function hydrateFromObject(parsed) {
  if (!parsed || typeof parsed !== 'object') return;

  if (Array.isArray(parsed.chats)) {
    state.chats = parsed.chats.map((c, i) => normalizeChatSession(c, i)).filter(Boolean);
  }
  if (typeof parsed.activeChatId === 'string') {
    state.activeChatId = parsed.activeChatId;
  }
  if (!state.chats.some((c) => c.id === state.activeChatId)) {
    state.activeChatId = state.chats[0]?.id || null;
  }

  if (typeof parsed.realismMode === 'boolean') state.realismMode = parsed.realismMode;
  if (typeof parsed.casualMode === 'boolean') state.casualMode = parsed.casualMode;
  if (typeof parsed.behaviorPreset === 'string' && parsed.behaviorPreset) {
    state.behaviorPreset = parsed.behaviorPreset;
  }
  if (typeof parsed.language === 'string' && ['en', 'ru', 'uk', 'es'].includes(parsed.language)) {
    state.language = parsed.language;
  }
  if (typeof parsed.theme === 'string' && parsed.theme) {
    state.theme = parsed.theme;
  }
  if (parsed.customColors && typeof parsed.customColors === 'object') {
    state.customColors = { ...state.customColors, ...parsed.customColors };
  }

  if (parsed.engineConfig && typeof parsed.engineConfig === 'object') {
    const incoming = parsed.engineConfig;
    const mode = ALLOWED_PROVIDERS.has(incoming.mode) ? incoming.mode : 'gemini';
    state.engineConfig = {
      ...DEFAULT_ENGINE_CONFIG,
      ...incoming,
      mode,
      temperature: clampNumber(incoming.temperature, 0.1, 1.5, 0.8),
      contextLength: Math.round(clampNumber(incoming.contextLength, 4, 25, 10)),
    };
  }

  syncActiveChatToState();
}

export function loadStateFromStorage() {
  const modernRaw = safeGetStorage(STORAGE_KEY);
  const hasModernState = Boolean(modernRaw);
  let raw = modernRaw;
  if (!raw) {
    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      raw = safeGetStorage(legacyKey);
      if (raw) break;
    }
  }

  if (raw) {
    try {
      hydrateFromObject(JSON.parse(raw));
    } catch {
      // Ignore corrupt storage and initialize cleanly
    }
  }

  // Fallback legacy preference keys only when migrating from pre-v2 state
  if (!hasModernState) {
    const savedLang = safeGetStorage('odai_language');
    if (savedLang && ['en', 'ru', 'uk', 'es'].includes(savedLang)) {
      state.language = savedLang;
    }
    const savedPreset = safeGetStorage('odai_behavior_preset');
    if (savedPreset) {
      state.behaviorPreset = savedPreset;
    }
    const savedTheme = safeGetStorage('odai_theme');
    if (savedTheme) {
      state.theme = savedTheme;
    }
  }

  if (!state.chats.length) {
    createScenarioChat('fantasy', state.language);
  } else {
    syncActiveChatToState();
  }
}
