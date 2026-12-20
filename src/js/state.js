/**
 * OdAI State & Persistence Layer (Character.AI / Chai roleplay state).
 */
import { STARTER_CHARACTERS, RP_STYLE_PRESETS } from './config.js';
import { interpolateRoleplayTemplate } from './prompts.js';
import { normalizeChatSession, normalizeUserPersona } from './security.js';

const STORAGE_KEY = 'odai_state_v2';
const LEGACY_STORAGE_KEYS = ['odai_game_state', 'odai_state'];
const ALLOWED_PROVIDERS = new Set(['gemini', 'openrouter', 'g4f', 'openai', 'groq', 'anthropic']);

const LEGACY_PRESET_MAP = {
  classic: 'natural',
  concise: 'chai',
  strict: 'dark',
  chaotic: 'playful',
  noir: 'cinematic',
};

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

function mapLegacyPreset(preset) {
  if (!preset || typeof preset !== 'string') return 'natural';
  if (Object.prototype.hasOwnProperty.call(RP_STYLE_PRESETS, preset)) return preset;
  return LEGACY_PRESET_MAP[preset] || 'natural';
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
  temperature: 0.85,
  contextLength: 12,
};

export const state = {
  chats: [],
  activeChatId: null,
  currentScenarioKey: 'kira',
  tagline: '',
  greeting: '',
  history: [],
  memory: '',
  authorNote: '',
  userPersona: {
    name: '',
    description: '',
  },
  behaviorPreset: 'natural',
  language: 'en',
  theme: 'dark',
  customColors: {
    bgPrimary: '#111110',
    bgSurface: '#181715',
    accentPrimary: '#d48453',
    textPrimary: '#ece8df',
  },
  isGenerating: false,
  engineConfig: { ...DEFAULT_ENGINE_CONFIG },
};

export function getActiveChat() {
  return state.chats.find((c) => c.id === state.activeChatId) || null;
}

export function getEffectiveUserName() {
  return state.userPersona.name.trim() || (state.language === 'ru' ? 'Ты' : state.language === 'uk' ? 'Ти' : state.language === 'es' ? 'Tú' : 'You');
}

export function syncActiveChatToState() {
  const chat = getActiveChat();
  if (!chat) {
    state.history = [];
    state.memory = '';
    state.authorNote = '';
    state.tagline = '';
    state.greeting = '';
    state.currentScenarioKey = 'kira';
    return;
  }
  state.currentScenarioKey = chat.scenarioKey || 'kira';
  state.tagline = typeof chat.tagline === 'string' ? chat.tagline : '';
  state.greeting = typeof chat.greeting === 'string' ? chat.greeting : '';
  state.history = Array.isArray(chat.history) ? chat.history : [];
  state.memory = typeof chat.memory === 'string' ? chat.memory : '';
  state.authorNote = typeof chat.authorNote === 'string' ? chat.authorNote : '';
}

export function persistActiveChat() {
  const chat = getActiveChat();
  if (!chat) return;
  chat.scenarioKey = state.currentScenarioKey;
  chat.tagline = state.tagline;
  chat.greeting = state.greeting;
  chat.history = state.history;
  chat.memory = state.memory;
  chat.authorNote = state.authorNote;
  chat.updatedAt = Date.now();
  saveStateToStorage();
}

export function createChatSession({
  title,
  tagline = '',
  scenarioKey = 'custom',
  greeting = '',
  memory = '',
  authorNote = '',
  avatarUrl = '',
}) {
  const id = generateId('chat');
  const charName = title || 'Character';
  const renderedGreeting = greeting
    ? interpolateRoleplayTemplate(greeting, charName, state.userPersona.name.trim())
    : '';
  const history = renderedGreeting
    ? [{
        id: generateId('msg'),
        type: 'ai',
        text: renderedGreeting,
        swipes: [renderedGreeting],
        swipeIndex: 0,
        pinned: false,
        timestamp: Date.now(),
      }]
    : [];

  const session = normalizeChatSession({
    id,
    title: charName,
    tagline,
    greeting: greeting || renderedGreeting,
    scenarioKey,
    avatarUrl,
    history,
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

export function createStarterCharacterChat(charKey, lang = state.language) {
  const char = STARTER_CHARACTERS[charKey] || STARTER_CHARACTERS.kira;
  const pick = (obj) => obj[lang] || obj.en;
  return createChatSession({
    title: pick(char.name),
    tagline: pick(char.tagline),
    scenarioKey: charKey,
    greeting: pick(char.greeting),
    memory: pick(char.persona),
    authorNote: pick(char.styleNote),
  });
}

export function resetActiveChat() {
  const chat = getActiveChat();
  if (!chat) return;
  const rawGreeting = state.greeting || chat.greeting || '';
  const rendered = rawGreeting
    ? interpolateRoleplayTemplate(rawGreeting, chat.title, state.userPersona.name.trim())
    : '';
  state.history = rendered
    ? [{
        id: generateId('msg'),
        type: 'ai',
        text: rendered,
        swipes: [rendered],
        swipeIndex: 0,
        pinned: false,
        timestamp: Date.now(),
      }]
    : [];
  persistActiveChat();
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
    userPersona: state.userPersona,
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

  if (parsed.userPersona) {
    state.userPersona = normalizeUserPersona(parsed.userPersona);
  }

  if (typeof parsed.behaviorPreset === 'string' && parsed.behaviorPreset) {
    state.behaviorPreset = mapLegacyPreset(parsed.behaviorPreset);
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
      temperature: clampNumber(incoming.temperature, 0.1, 1.5, 0.85),
      contextLength: Math.round(clampNumber(incoming.contextLength, 4, 25, 12)),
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

  if (!hasModernState) {
    const savedLang = safeGetStorage('odai_language');
    if (savedLang && ['en', 'ru', 'uk', 'es'].includes(savedLang)) {
      state.language = savedLang;
    }
    const savedPreset = safeGetStorage('odai_behavior_preset');
    if (savedPreset) {
      state.behaviorPreset = mapLegacyPreset(savedPreset);
    }
    const savedTheme = safeGetStorage('odai_theme');
    if (savedTheme) {
      state.theme = savedTheme;
    }
  }

  if (!state.chats.length) {
    createStarterCharacterChat('kira', state.language);
  } else {
    syncActiveChatToState();
  }
}
