/**
 * OdAI Prompt Construction, Response Sanitization, and Multilingual Item Extraction.
 */
import { BEHAVIOR_PRESETS } from './config.js';

const LANG_INSTRUCTIONS = {
  en: {
    role: 'You are an interactive roleplay storyteller.',
    world: 'World setting',
    inventory: 'Player inventory',
    memory: 'World memory',
    note: 'Author note',
    style: 'Style',
    casual: 'Casual mode: the player pulls off bold actions smoothly with cinematic flair.',
    realism: 'Realism mode: respect world logic, physics, inventory limits, and real consequences.',
    rules: 'Respond naturally in English. Stay in character/scene. Never output meta-reasoning, thinking blocks, or analysis. Always finish complete sentences.',
    speakerAI: 'Storyteller',
    speakerUser: 'Player',
  },
  ru: {
    role: 'Ты — интерактивный рассказчик для ролевой истории.',
    world: 'Сеттинг мира',
    inventory: 'Инвентарь игрока',
    memory: 'Память мира',
    note: 'Заметка автора',
    style: 'Стиль',
    casual: 'Казуальный режим: игрок легко справляется со смелыми идеями в кинематографичном стиле.',
    realism: 'Режим реализма: соблюдай логику мира, физику, инвентарь и последствия решений.',
    rules: 'Отвечай естественно на русском языке. Оставайся в сцене. Не пиши рассуждения о себе и не используй блоки размышлений. Заканчивай предложения полностью.',
    speakerAI: 'Рассказчик',
    speakerUser: 'Игрок',
  },
  uk: {
    role: 'Ти — інтерактивний оповідач для рольової історії.',
    world: 'Сеттинг світу',
    inventory: 'Інвентар гравця',
    memory: "Пам'ять світу",
    note: 'Нотатка автора',
    style: 'Стиль',
    casual: 'Казуальний режим: гравець легко справляється зі сміливими ідеями у кінематографічному стилі.',
    realism: 'Режим реалізму: дотримуйся логіки світу, фізики, інвентарю та наслідків рішень.',
    rules: 'Відповідай природно українською мовою. Залишайся у сцені. Не пиши службових коментарів чи блоків роздумів. Завершуй речення повністю.',
    speakerAI: 'Оповідач',
    speakerUser: 'Гравець',
  },
  es: {
    role: 'Eres un narrador interactivo para una historia de rol.',
    world: 'Escenario',
    inventory: 'Inventario del jugador',
    memory: 'Memoria del mundo',
    note: 'Nota del autor',
    style: 'Estilo',
    casual: 'Modo casual: el jugador resuelve ideas audaces con fluidez y estilo cinematográfico.',
    realism: 'Modo realismo: respeta la lógica del mundo, el inventario y las consecuencias reales.',
    rules: 'Responde naturalmente en español. Mantente en la escena. No incluyas bloques de pensamiento ni comentarios meta. Termina siempre tus oraciones.',
    speakerAI: 'Narrador',
    speakerUser: 'Jugador',
  },
};

export function constructAIPrompt({
  history = [],
  scenarioKey = 'fantasy',
  memory = '',
  authorNote = '',
  inventory = [],
  behaviorPreset = 'classic',
  casualMode = false,
  realismMode = true,
  lang = 'en',
  contextLength = 10,
}) {
  const safeLang = LANG_INSTRUCTIONS[lang] ? lang : 'en';
  const loc = LANG_INSTRUCTIONS[safeLang];
  const presetObj = BEHAVIOR_PRESETS[behaviorPreset] || BEHAVIOR_PRESETS.classic;
  const styleHint = presetObj[safeLang] || presetObj.en;
  const depth = Math.max(4, Math.min(25, Number(contextLength) || 10));

  const systemLines = [
    loc.role,
    `${loc.world}: ${scenarioKey}`,
    `${loc.inventory}: ${inventory.length ? inventory.join(', ') : '[]'}`,
  ];
  if (memory.trim()) systemLines.push(`${loc.memory}: ${memory.trim()}`);
  if (authorNote.trim()) systemLines.push(`${loc.note}: ${authorNote.trim()}`);
  systemLines.push(`${loc.style}: ${styleHint}`);
  if (casualMode) {
    systemLines.push(loc.casual);
  } else if (realismMode) {
    systemLines.push(loc.realism);
  }
  systemLines.push(loc.rules);

  const systemPrompt = systemLines.join('\n');
  const slice = Array.isArray(history) ? history.slice(-depth) : [];

  const messages = slice
    .filter((entry) => entry && typeof entry.text === 'string' && entry.text.trim())
    .map((entry) => ({
      role: entry.type === 'ai' ? 'assistant' : (entry.type === 'system' ? 'system' : 'user'),
      content: entry.text.trim(),
    }));

  const transcript = messages
    .map((m) => `${m.role === 'assistant' ? loc.speakerAI : loc.speakerUser}: ${m.content}`)
    .join('\n\n');

  const flatPrompt = `${systemPrompt}\n\n${transcript}\n\n${loc.speakerAI}:`;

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

const ITEM_PATTERNS = {
  ru: [
    /(?:вы\s+)?(?:получили|нашли|подобрали|взяли|забрали|вытащили)\s+(?:предмет\s*:?\s*)?«?([^».,!?\n;]+?)(?:»|\s+(?:в|на|под|из|у|возле|рядом|за)\s|[.,!?\n;]|$)/gi,
  ],
  uk: [
    /(?:ви\s+)?(?:отримали|знайшли|підібрали|взяли|забрали)\s+(?:предмет\s*:?\s*)?«?([^».,!?\n;]+?)(?:»|\s+(?:у|в|на|під|із|з|біля|поруч)\s|[.,!?\n;]|$)/gi,
  ],
  en: [
    /(?:you\s+)?(?:received|obtained|found|picked up|acquired)\s+(?:(?:an|a|the)\s+)?["']?([A-Za-z0-9' -]+?)(?:["']|\s+(?:in|on|inside|under|from|near|by|at|with|on the|in the)\s|[.,!?\n;]|$)/gi,
  ],
  es: [
    /(?:has\s+)?(?:recibido|obtenido|encontrado|recogido)\s+(?:(?:una|un|el|la)\s+)?["«]?([^"».,!?\n;]+?)(?:["»]|\s+(?:en|sobre|bajo|de|del|junto|dentro)\s|[.,!?\n;]|$)/gi,
  ],
};

const STOP_WORDS = new Set([
  'вы', 'себя', 'себе', 'там', 'тут', 'здесь', 'всё', 'все', 'это', 'ничего', 'ответ',
  'it', 'that', 'this', 'nothing', 'out', 'way', 'time', 'truth', 'your', 'yourself',
  'nada', 'esto', 'eso', 'tiempo', 'нічого', 'це', 'відповідь',
]);

export function parseItemsFromAIText(text, lang = 'en') {
  if (typeof text !== 'string' || !text.trim()) return [];
  const patterns = ITEM_PATTERNS[lang] || ITEM_PATTERNS.en;
  const found = [];

  for (const regex of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const candidate = (match[1] || '').trim().replace(/^["'«]|["'»]$/g, '');
      const words = candidate.split(/\s+/);
      if (candidate.length < 3 || candidate.length > 36 || words.length > 4) continue;
      const lower = candidate.toLowerCase();
      if (STOP_WORDS.has(lower) || STOP_WORDS.has(words[0].toLowerCase())) continue;
      if (!found.some((x) => x.toLowerCase() === lower)) {
        found.push(candidate);
      }
    }
  }
  return found.slice(0, 3);
}
