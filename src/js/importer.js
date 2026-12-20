/**
 * OdAI Character Importer & AI Character Creator (Character.AI / Chai compatible).
 */
import { t } from './config.js';
import { callDirectPrompt } from './providers.js';
import { sanitizeImageUrl } from './security.js';
import { createChatSession, state } from './state.js';

function setStatus(el, message, kind = '') {
  if (!el) return;
  el.textContent = message;
  el.className = el.id === 'ai-creator-status'
    ? `ai-creator-status${kind ? ` ${kind}` : ''}`
    : `cai-import-status${kind ? ` ${kind}` : ''}`;
  el.style.display = message ? 'block' : 'none';
}

export async function handleCAIUrlImport(rawInput, statusEl, onCreated) {
  const input = String(rawInput || '').trim();
  if (!input) {
    setStatus(statusEl, t(state.language, 'caiEmptyUrl'), 'error');
    return;
  }

  setStatus(statusEl, t(state.language, 'caiLoading'));
  const baseUrl = (state.engineConfig.serverUrl || '').trim().replace(/\/+$/, '');

  try {
    const res = await fetch(`${baseUrl}/api/import-character`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: input }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.character) {
      if (!baseUrl && (res.status === 404 || res.status === 405)) {
        throw new Error(
          'Character.AI URL import requires a Python backend Server URL configured in Settings (or load a .json card file instead).',
        );
      }
      throw new Error(data?.error || `HTTP ${res.status}`);
    }

    const ch = data.character;
    const chat = createChatSession({
      title: ch.name || 'Imported Character',
      tagline: ch.title && ch.title !== ch.name ? ch.title : '',
      scenarioKey: 'custom',
      greeting: ch.greeting || `*Looks over at {{user}}.* "Hey."`,
      memory: ch.memory || '',
      authorNote: ch.authorNote || '',
      avatarUrl: sanitizeImageUrl(ch.avatarUrl || ''),
    });

    setStatus(statusEl, t(state.language, 'caiSuccess'), 'ok');
    if (onCreated) onCreated(chat);
  } catch (err) {
    setStatus(statusEl, `${t(state.language, 'caiFailed')}${err?.message || 'Unknown error'}`, 'error');
  }
}

export function handleCardFileImport(fileInput, statusEl, onCreated) {
  const file = fileInput?.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || '{}'));
      const data = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
      const name = String(data.name || data.char_name || 'Imported Character').trim().slice(0, 120);
      const tagline = String(data.tagline || data.title || data.creator_notes || '').trim().split('\n')[0].slice(0, 140);
      const description = String(data.description || data.char_persona || '').trim();
      const personality = String(data.personality || '').trim();
      const scenario = String(data.scenario || data.world_scenario || '').trim();
      const greeting = String(
        data.first_mes || data.char_greeting || data.greeting || `*Turns toward {{user}}.* "So, you finally made it."`,
      ).trim();
      const avatarUrl = sanitizeImageUrl(data.avatar || data.avatarUrl || '');

      const memoryParts = [`Name: ${name}.`];
      if (description) memoryParts.push(description);
      if (personality) memoryParts.push(`Personality: ${personality}`);
      if (scenario) memoryParts.push(`Scenario: ${scenario}`);

      const chat = createChatSession({
        title: name,
        tagline,
        scenarioKey: 'custom',
        greeting,
        memory: memoryParts.join('\n\n'),
        authorNote: String(data.system_prompt || data.post_history_instructions || `Stay fully in character as ${name}.`).trim(),
        avatarUrl,
      });

      setStatus(statusEl, t(state.language, 'caiSuccess'), 'ok');
      if (onCreated) onCreated(chat);
    } catch (err) {
      setStatus(statusEl, `${t(state.language, 'caiFailed')}${err?.message || 'Invalid JSON'}`, 'error');
    } finally {
      fileInput.value = '';
    }
  };
  reader.readAsText(file);
}

function parseGeneratedCharacterJSON(rawText, charName, franchise) {
  if (typeof rawText === 'string' && rawText.includes('{') && rawText.includes('}')) {
    const start = rawText.indexOf('{');
    const end = rawText.lastIndexOf('}');
    try {
      const parsed = JSON.parse(rawText.slice(start, end + 1));
      if (parsed && typeof parsed === 'object') {
        return {
          tagline: String(parsed.tagline || '').trim().slice(0, 140),
          greeting: String(parsed.greeting || '').trim(),
          memory: String(parsed.memory || '').trim(),
          authorNote: String(parsed.authorNote || '').trim(),
        };
      }
    } catch {
      // Fall through to plain text fallback
    }
  }
  return {
    tagline: franchise,
    greeting: rawText || `*Looks up at {{user}}.* "Didn't expect to see you here."`,
    memory: `Franchise: ${franchise}. Character: ${charName}.`,
    authorNote: `Stay fully in character as ${charName} from ${franchise}.`,
  };
}

export async function handleAICharacterCreator({ titleInput, nameInput, situationInput, statusEl, submitBtn, onCreated }) {
  const franchise = String(titleInput?.value || '').trim();
  const charName = String(nameInput?.value || '').trim();
  const situation = String(situationInput?.value || '').trim();

  if (!franchise || !charName) {
    setStatus(statusEl, t(state.language, 'aiCreatorNeedInput'), 'error');
    return;
  }

  const langNames = { en: 'English', ru: 'Russian', uk: 'Ukrainian', es: 'Spanish' };
  const targetLang = langNames[state.language] || 'English';

  if (submitBtn) submitBtn.disabled = true;
  setStatus(statusEl, t(state.language, 'aiCreatorLoading'));

  try {
    const systemPrompt =
      `You are creating a Character.AI style roleplay bot. Output ONLY valid JSON with keys: ` +
      `"tagline" (short 4-7 word subtitle in ${targetLang}), ` +
      `"greeting" (in-character opening message in ${targetLang} mixing *italicized actions* and spoken dialogue directly addressing {{user}}; never write actions for {{user}}), ` +
      `"memory" (concise character personality, speech habits, background, and relationship hook with {{user}} in ${targetLang}), ` +
      `"authorNote" (brief voice & RP tone guide in ${targetLang}).`;

    const userPrompt =
      `Franchise / World: ${franchise}\nCharacter: ${charName}` +
      (situation ? `\nOpening situation: ${situation}` : '');

    const raw = await callDirectPrompt(systemPrompt, userPrompt);
    const data = parseGeneratedCharacterJSON(raw, charName, franchise);

    const chat = createChatSession({
      title: charName,
      tagline: data.tagline || franchise,
      scenarioKey: 'custom',
      greeting: data.greeting || `*Looks up at {{user}}.*`,
      memory: data.memory || `World: ${franchise}\nCharacter: ${charName}`,
      authorNote: data.authorNote || `Stay fully in character as ${charName}.`,
    });

    setStatus(statusEl, t(state.language, 'aiCreatorSuccess'), 'ok');
    if (titleInput) titleInput.value = '';
    if (nameInput) nameInput.value = '';
    if (situationInput) situationInput.value = '';
    if (onCreated) onCreated(chat);
  } catch (err) {
    setStatus(statusEl, `${t(state.language, 'aiCreatorFailed')}${err?.message || 'Unknown error'}`, 'error');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}
