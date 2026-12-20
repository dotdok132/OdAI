/**
 * OdAI Security Utilities: XSS-safe Markdown rendering, HTML escaping, URL & backup validation.
 */
import DOMPurify from 'dompurify';
import { marked } from 'marked';

marked.setOptions({
  breaks: true,
  gfm: true,
});

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

export function sanitizeMarkdown(rawText) {
  const html = marked.parse(String(rawText ?? ''));
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'form', 'input', 'button'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover', 'onfocus'],
  });
}

const DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;

export function sanitizeImageUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/["'<>]/.test(trimmed)) return '';

  if (DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

function normalizeMessage(msg, fallbackIndex = 0) {
  if (!msg || typeof msg !== 'object') return null;
  const rawType = msg.type || (msg.sender === 'ai' ? 'ai' : msg.sender === 'system' ? 'system' : 'user');
  if (rawType === 'dice') return null;
  const type = rawType === 'ai' ? 'ai' : rawType === 'system' ? 'system' : 'user';
  const text = typeof msg.text === 'string' ? msg.text : String(msg.text ?? '');
  if (!text && type !== 'ai') return null;

  const swipes = Array.isArray(msg.swipes) && msg.swipes.length > 0
    ? msg.swipes.map((s) => String(s ?? ''))
    : [text];
  const rawIndex = Number.isInteger(msg.swipeIndex) ? msg.swipeIndex : 0;
  const swipeIndex = Math.max(0, Math.min(swipes.length - 1, rawIndex));

  return {
    id: typeof msg.id === 'string' && msg.id ? msg.id : `msg_${Date.now()}_${fallbackIndex}`,
    type,
    text: swipes[swipeIndex],
    swipes,
    swipeIndex,
    pinned: Boolean(msg.pinned),
    timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
  };
}

export function normalizeUserPersona(persona) {
  if (!persona || typeof persona !== 'object') {
    return { name: '', description: '' };
  }
  return {
    name: typeof persona.name === 'string' ? persona.name.trim().slice(0, 80) : '',
    description: typeof persona.description === 'string' ? persona.description.trim().slice(0, 2000) : '',
  };
}

export function normalizeChatSession(chat, idx = 0) {
  if (!chat || typeof chat !== 'object') return null;
  const history = Array.isArray(chat.history)
    ? chat.history.map((m, i) => normalizeMessage(m, i)).filter(Boolean)
    : [];
  const greeting = typeof chat.greeting === 'string'
    ? chat.greeting
    : (history[0]?.type === 'ai' ? history[0].text : '');
  return {
    id: typeof chat.id === 'string' && chat.id ? chat.id : `chat_${Date.now()}_${idx}`,
    title: typeof chat.title === 'string' && chat.title.trim() ? chat.title.trim().slice(0, 120) : 'Unnamed Character',
    tagline: typeof chat.tagline === 'string' ? chat.tagline.trim().slice(0, 160) : '',
    greeting,
    scenarioKey: typeof chat.scenarioKey === 'string' && chat.scenarioKey ? chat.scenarioKey : 'kira',
    avatarUrl: sanitizeImageUrl(chat.avatarUrl || ''),
    history,
    memory: typeof chat.memory === 'string' ? chat.memory : (typeof chat.systemPrompt === 'string' ? chat.systemPrompt : ''),
    authorNote: typeof chat.authorNote === 'string' ? chat.authorNote : '',
    updatedAt: typeof chat.updatedAt === 'number' ? chat.updatedAt : (typeof chat.created === 'number' ? chat.created : Date.now()),
  };
}

export function validateBackupPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return { valid: false, error: 'Payload is not an object.' };
  }

  let rawChats = null;
  if (Array.isArray(payload.chats)) {
    rawChats = payload.chats;
  } else if (Array.isArray(payload)) {
    rawChats = payload;
  }

  if (!rawChats) {
    return { valid: false, error: 'Backup is missing chats array.' };
  }

  const chats = rawChats.map((c, i) => normalizeChatSession(c, i)).filter(Boolean);
  return {
    valid: true,
    chats,
    activeChatId: typeof payload.activeChatId === 'string' ? payload.activeChatId : null,
    userPersona: payload.userPersona ? normalizeUserPersona(payload.userPersona) : null,
    language: typeof payload.language === 'string' && ['en', 'ru', 'uk', 'es'].includes(payload.language)
      ? payload.language
      : null,
    theme: typeof payload.theme === 'string' ? payload.theme : null,
  };
}
