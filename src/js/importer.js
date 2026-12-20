/**
 * OdAI Character Importer & AI Character Creator.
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
      scenarioKey: 'custom',
      greeting: ch.greeting || `You meet ${ch.name || 'a stranger'}.`,
      inventory: [],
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
      const description = String(data.description || data.char_persona || '').trim();
      const personality = String(data.personality || '').trim();
      const scenario = String(data.scenario || data.world_scenario || '').trim();
      const greeting = String(
        data.first_mes || data.char_greeting || data.greeting || `You meet ${name}.`,
      ).trim();
      const avatarUrl = sanitizeImageUrl(data.avatar || data.avatarUrl || '');

      const memoryParts = [`Character: ${name}.`];
      if (description) memoryParts.push(description);
      if (personality) memoryParts.push(`Personality: ${personality}`);
      if (scenario) memoryParts.push(`Scenario: ${scenario}`);

      const chat = createChatSession({
        title: name,
        scenarioKey: 'custom',
        greeting,
        inventory: [],
        memory: memoryParts.join('\n\n'),
        authorNote: String(data.system_prompt || data.post_history_instructions || `Roleplay faithfully as ${name}.`).trim(),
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
          greeting: String(parsed.greeting || '').trim(),
          memory: String(parsed.memory || '').trim(),
          authorNote: String(parsed.authorNote || '').trim(),
          inventory: Array.isArray(parsed.inventory)
            ? parsed.inventory.map((i) => String(i || '').trim()).filter(Boolean).slice(0, 6)
            : [],
        };
      }
    } catch {
      // Fall through to plain text fallback
    }
  }
  return {
    greeting: rawText || `You encounter ${charName} in the world of ${franchise}.`,
    memory: `Franchise: ${franchise}. Character: ${charName}.`,
    authorNote: `Stay faithful to ${charName}'s personality and the lore of ${franchise}.`,
    inventory: [],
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
      `You are a creative roleplay worldbuilder. Generate a character setup strictly in JSON with keys: ` +
      `"greeting" (vivid 2-4 sentence opening scene in ${targetLang}), ` +
      `"memory" (concise lore & character personality in ${targetLang}), ` +
      `"authorNote" (writing tone & voice tips in ${targetLang}), ` +
      `"inventory" (array of 2-4 short fitting starting items in ${targetLang}). ` +
      `Output ONLY valid JSON.`;

    const userPrompt =
      `Franchise / World: ${franchise}\nCharacter: ${charName}` +
      (situation ? `\nStarting situation: ${situation}` : '');

    const raw = await callDirectPrompt(systemPrompt, userPrompt);
    const data = parseGeneratedCharacterJSON(raw, charName, franchise);

    const chat = createChatSession({
      title: `${charName} (${franchise})`,
      scenarioKey: 'custom',
      greeting: data.greeting || `You meet ${charName} in ${franchise}.`,
      inventory: data.inventory,
      memory: data.memory || `World: ${franchise}\nCharacter: ${charName}`,
      authorNote: data.authorNote || `Roleplay faithfully as ${charName}.`,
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
