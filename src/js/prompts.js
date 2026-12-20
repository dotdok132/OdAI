/**
 * OdAI Roleplay Prompt Builder & Response Sanitizer (Character.AI / Chai 1-on-1 style).
 */
import { RP_STYLE_PRESETS } from './config.js';

const LANG_INSTRUCTIONS = {
  en: {
    identity: (charName) => `You are ${charName}, participating in an immersive 1-on-1 roleplay chat with {{user}}.`,
    tagline: 'Character summary',
    persona: 'Character personality & background',
    userPersona: 'About {{user}} (the user you are talking to)',
    pinned: 'Important memories to keep in mind',
    sceneNote: 'Scene / tone note',
    style: 'Roleplay style',
    rules: [
      'Stay fully in character as {{char}} at all times. You are NOT an AI assistant or third-person game master.',
      'Write natural spoken dialogue mixed with *italicized actions, expressions, and emotions*.',
      'NEVER write dialogue, actions, thoughts, or decisions for {{user}}. Stop once it is their turn.',
      'Never break the fourth wall, never output meta-commentary or thinking blocks, and never end with choice menus or "What do you do?".',
      'Respond naturally in English. Always finish complete sentences.',
    ].join('\n'),
    defaultUser: 'You',
    defaultChar: 'Character',
  },
  ru: {
    identity: (charName) => `Ты — ${charName} в живой ролевой переписке 1-на-1 с {{user}}.`,
    tagline: 'Кратко о персонаже',
    persona: 'Характер, манера речи и предыстория',
    userPersona: 'О собеседнике ({{user}})',
    pinned: 'Важные закреплённые факты (держи их в памяти)',
    sceneNote: 'Заметка к сцене и тону',
    style: 'Стиль ролки',
    rules: [
      'Всегда оставайся в образе {{char}}. Ты НЕ ИИ-ассистент и НЕ ведущий квеста со стороны.',
      'Пиши живую прямую речь и *действия, мимику, эмоции курсивом*.',
      'НИКОГДА не пиши реплики, действия, мысли или решения за {{user}}. Останавливайся, когда наступает очередь пользователя.',
      'Не ломай четвёртую стену, не пиши мета-комментарии или блоки размышлений и не заканчивай ответ вопросами в стиле «Что ты сделаешь?».',
      'Отвечай естественно на русском языке. Всегда заканчивай предложения полностью.',
    ].join('\n'),
    defaultUser: 'Ты',
    defaultChar: 'Персонаж',
  },
  uk: {
    identity: (charName) => `Ти — ${charName} у живій рольовій переписці 1-на-1 з {{user}}.`,
    tagline: 'Коротко про персонажа',
    persona: 'Характер, манера мови та передісторія',
    userPersona: 'Про співрозмовника ({{user}})',
    pinned: 'Важливі закріплені факти (тримай у памʼяті)',
    sceneNote: 'Нотатка до сцени й тону',
    style: 'Стиль ролки',
    rules: [
      'Завжди залишайся в образі {{char}}. Ти НЕ ШІ-асистент і НЕ ведучий квесту збоку.',
      'Пиши живу пряму мову та *дії, міміку, емоції курсивом*.',
      'НІКОЛИ не пиши репліки, дії, думки чи рішення за {{user}}. Зупиняйся, коли настає черга користувача.',
      'Не ламай четверту стіну, не пиши мета-коментарів чи блоків роздумів і не закінчуй відповідь питанням «Що ти зробиш?».',
      'Відповідай природно українською мовою. Завжди завершуй речення повністю.',
    ].join('\n'),
    defaultUser: 'Ти',
    defaultChar: 'Персонаж',
  },
  es: {
    identity: (charName) => `Eres ${charName} en un chat de rol inmersivo 1 a 1 con {{user}}.`,
    tagline: 'Resumen del personaje',
    persona: 'Personalidad y trasfondo',
    userPersona: 'Sobre {{user}} (la persona con la que hablas)',
    pinned: 'Recuerdos importantes para tener en cuenta',
    sceneNote: 'Nota de escena y tono',
    style: 'Estilo de rol',
    rules: [
      'Mantente siempre en el papel de {{char}}. NO eres un asistente de IA ni un narrador de aventuras.',
      'Combina diálogo hablado natural con *acciones, gestos y emociones en cursiva*.',
      'NUNCA escribas diálogo, acciones, pensamientos ni decisiones por {{user}}. Detente cuando sea su turno.',
      'No rompas la cuarta pared, no incluyas bloques de pensamiento y nunca termines con "¿Qué haces?".',
      'Responde naturalmente en español. Termina siempre tus oraciones.',
    ].join('\n'),
    defaultUser: 'Tú',
    defaultChar: 'Personaje',
  },
};

export function interpolateRoleplayTemplate(text, charName = 'Character', userName = '') {
  if (typeof text !== 'string' || !text) return '';
  const safeChar = String(charName || 'Character').trim() || 'Character';
  const rawUser = String(userName || '').trim();
  let result = text.replace(/\{\{\s*char\s*\}\}/gi, safeChar);
  if (rawUser) {
    result = result.replace(/\{\{\s*user\s*\}\}/gi, rawUser);
  } else {
    // When user has not set a persona name yet, remove awkward vocative ", {{user}}" and use natural phrasing
    result = result
      .replace(/,\s*\{\{\s*user\s*\}\}(?=[.,!?;:"»”\s]|$)/gi, '')
      .replace(/\{\{\s*user\s*\}\}/gi, 'you');
  }
  return result;
}

export function constructRoleplayPrompt({
  history = [],
  charName = '',
  tagline = '',
  memory = '',
  authorNote = '',
  userPersona = null,
  pinnedMessages = [],
  behaviorPreset = 'natural',
  lang = 'en',
  contextLength = 12,
}) {
  const safeLang = LANG_INSTRUCTIONS[lang] ? lang : 'en';
  const loc = LANG_INSTRUCTIONS[safeLang];
  const resolvedChar = String(charName || '').trim() || loc.defaultChar;
  const resolvedUser = String(userPersona?.name || '').trim() || loc.defaultUser;
  const userBio = String(userPersona?.description || '').trim();
  const presetObj = RP_STYLE_PRESETS[behaviorPreset] || RP_STYLE_PRESETS.natural;
  const styleHint = presetObj[safeLang] || presetObj.en;
  const depth = Math.max(4, Math.min(25, Number(contextLength) || 12));

  const systemLines = [loc.identity(resolvedChar)];
  if (tagline.trim()) systemLines.push(`${loc.tagline}: ${tagline.trim()}`);
  if (memory.trim()) systemLines.push(`${loc.persona}: ${memory.trim()}`);
  if (userBio) {
    systemLines.push(`${loc.userPersona}: ${userBio}`);
  } else if (userPersona?.name?.trim()) {
    systemLines.push(`${loc.userPersona}: ${resolvedUser}`);
  }

  const cleanPinned = (Array.isArray(pinnedMessages) ? pinnedMessages : [])
    .map((m) => String(m || '').trim())
    .filter(Boolean)
    .slice(-6);
  if (cleanPinned.length) {
    systemLines.push(`${loc.pinned}:\n${cleanPinned.map((p) => `- ${p.slice(0, 320)}`).join('\n')}`);
  }

  if (authorNote.trim()) systemLines.push(`${loc.sceneNote}: ${authorNote.trim()}`);
  systemLines.push(`${loc.style}: ${styleHint}`);
  systemLines.push(loc.rules);

  const systemPrompt = interpolateRoleplayTemplate(systemLines.join('\n\n'), resolvedChar, resolvedUser);
  const slice = Array.isArray(history) ? history.slice(-depth) : [];

  const messages = slice
    .filter((entry) => entry && typeof entry.text === 'string' && entry.text.trim())
    .map((entry) => ({
      role: entry.type === 'ai' ? 'assistant' : (entry.type === 'system' ? 'system' : 'user'),
      content: interpolateRoleplayTemplate(entry.text.trim(), resolvedChar, resolvedUser),
    }));

  const transcript = messages
    .map((m) => `${m.role === 'assistant' ? resolvedChar : resolvedUser}: ${m.content}`)
    .join('\n\n');

  const flatPrompt = `${systemPrompt}\n\n${transcript}\n\n${resolvedChar}:`;

  return { systemPrompt, messages, flatPrompt };
}

export function sanitizeAIResponseText(rawText) {
  if (typeof rawText !== 'string') return '';
  let text = rawText.trim();

  // Strip reasoning blocks emitted by thinking models
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  text = text.replace(/<thought>[\s\S]*?<\/thought>/gi, '');
  text = text.replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '');

  // Remove unclosed leading thinking tags if truncated
  text = text.replace(/^\s*<(think|thought|reasoning)>[\s\S]*$/i, (match) => {
    const closeIdx = match.toLowerCase().indexOf('</');
    return closeIdx === -1 ? '' : match.slice(closeIdx);
  });

  // Remove common meta-preambles on the very first line only
  text = text.replace(/^(?:Okay,?\s+let's\s+.*?:|Sure!?\s+Here(?:'s| is)\s+.*?:|Хорошо,?\s+вот\s+.*?:|Конечно,?\s+.*?:)\s*/i, '');

  return text.trim();
}
