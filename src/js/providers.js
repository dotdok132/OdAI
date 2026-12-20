/**
 * OdAI Multi-Provider LLM Client: Gemini, OpenRouter, g4f, OpenAI/Local, Groq, Anthropic.
 */
import { GEMINI_FALLBACK_MODELS } from './config.js';
import { constructAIPrompt, sanitizeAIResponseText } from './prompts.js';
import { state } from './state.js';

function getG4FBaseUrl(config = state.engineConfig) {
  const custom = (config.serverUrl || '').trim().replace(/\/+$/, '');
  return custom || '';
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorMessage(response) {
  try {
    const data = await response.json();
    return data?.error?.message || data?.error || data?.message || `HTTP ${response.status}`;
  } catch {
    try {
      const text = await response.text();
      return text.slice(0, 200) || `HTTP ${response.status}`;
    } catch {
      return `HTTP ${response.status}`;
    }
  }
}

export function normalizeConversationMessages(
  messages,
  {
    assistantRole = 'assistant',
    requireFirstUser = false,
    requireLastUser = false,
    fallbackStartText = '(Start the story.)',
    continueCue = '(Continue.)',
  } = {},
) {
  const normalized = [];
  const list = Array.isArray(messages) ? messages : [];

  for (const m of list) {
    if (!m || typeof m.content !== 'string') continue;
    const rawContent = m.content.trim();
    if (!rawContent) continue;

    let role;
    let content = rawContent;
    if (m.role === 'assistant') {
      role = assistantRole;
    } else if (m.role === 'system') {
      role = 'user';
      content = `[System] ${rawContent}`;
    } else {
      role = 'user';
    }

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.content = `${prev.content}\n\n${content}`;
    } else {
      normalized.push({ role, content });
    }
  }

  if (normalized.length === 0) {
    return [{ role: 'user', content: fallbackStartText }];
  }
  if (requireFirstUser && normalized[0].role !== 'user') {
    normalized.unshift({ role: 'user', content: fallbackStartText });
  }
  if (requireLastUser && normalized[normalized.length - 1].role !== 'user') {
    normalized.push({ role: 'user', content: continueCue });
  }

  return normalized;
}

const GEMINI_NON_CHAT_RE = /(embedding|imagen|image|tts|audio|live|vision|aqa|robotics|computer-use|veo|lyria|learnlm)/i;
const GEMINI_MODELS_CACHE_TTL_MS = 10 * 60 * 1000;
const GEMINI_429_COOLDOWN_MS = 60 * 1000;

const geminiEndpointCache = new Map();
const geminiModelsCache = new Map();
const geminiWorkingModelCache = new Map();
const geminiRateLimitedUntil = new Map();

export function clearGeminiEndpointCache() {
  geminiEndpointCache.clear();
  geminiModelsCache.clear();
  geminiWorkingModelCache.clear();
  geminiRateLimitedUntil.clear();
}

function scoreGeminiModel(name) {
  const lower = String(name || '').toLowerCase();
  const verMatch = lower.match(/(?:gemini|gemma)-(\d+(?:\.\d+)?)/i);
  const version = verMatch ? parseFloat(verMatch[1]) : 0;

  let score;
  if (lower === 'gemini-flash-latest') {
    score = 400;
  } else if (lower === 'gemini-flash-lite-latest') {
    score = 360;
  } else if (lower.startsWith('gemma-')) {
    score = 180 + version * 20;
  } else if (lower.includes('hydrogen')) {
    score = version * 100 + 50;
  } else if (lower.includes('flash') && lower.includes('preview')) {
    score = version * 100 + 20;
  } else if (lower.includes('flash-lite') && !lower.includes('exp')) {
    score = version * 100 + 30;
  } else if (lower.includes('flash') && !lower.includes('lite') && !lower.includes('exp')) {
    score = version * 100 + 60;
  } else {
    // Pro / carbon / neon / other chat models (often paid-only or tighter free quota)
    score = 100 + version * 20;
  }

  if (lower.includes('-exp')) score -= 35;
  if (/-\d{3}$/.test(lower) || /-\d{2}-\d{4}$/.test(lower)) score -= 15;
  return score;
}

export function rankGeminiModels(models) {
  const unique = [...new Set(
    (Array.isArray(models) ? models : [])
      .map((m) => String(m || '').replace(/^models\//, '').trim())
      .filter((name) => name && /^(gemini|gemma)-/i.test(name) && !GEMINI_NON_CHAT_RE.test(name)),
  )];
  return unique.sort((a, b) => scoreGeminiModel(b) - scoreGeminiModel(a));
}

export async function getValidGeminiModelsFromAPI(apiKey, { forceRefresh = false } = {}) {
  if (!apiKey) return [];
  const cached = geminiModelsCache.get(apiKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < GEMINI_MODELS_CACHE_TTL_MS) {
    return cached.models;
  }
  try {
    const res = await fetchWithTimeout(
      'https://generativelanguage.googleapis.com/v1beta/models',
      {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
      },
      8000,
    );
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data.models)) return [];
    const rawNames = data.models
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''));
    const ranked = rankGeminiModels(rawNames);
    geminiModelsCache.set(apiKey, { models: ranked, fetchedAt: Date.now() });
    return ranked;
  } catch {
    return [];
  }
}

export function buildGeminiEndpointUrl(model, endpoint = 'aistudio') {
  const encoded = encodeURIComponent(model);
  if (endpoint === 'vertex') {
    return `https://aiplatform.googleapis.com/v1/publishers/google/models/${encoded}:generateContent`;
  }
  return `https://generativelanguage.googleapis.com/v1beta/models/${encoded}:generateContent`;
}

function validateGeminiKeyInput(key) {
  if (!key) return 'Missing Gemini API key';
  if (/^gen-lang-client-/i.test(key)) {
    return 'This is a Google Project ID (gen-lang-client-...), not an API key. Open API keys (click "1 key") in Google AI Studio and copy the actual key.';
  }
  return '';
}

async function callGemini(promptData, config) {
  const apiKey = (config.geminiKey || '').trim();
  const keyError = validateGeminiKeyInput(apiKey);
  if (keyError) throw new Error(keyError);

  const isAQKey = apiKey.startsWith('AQ.');
  const cachedEndpoint = geminiEndpointCache.get(apiKey);
  const endpoints = cachedEndpoint === 'vertex'
    ? ['vertex', 'aistudio']
    : isAQKey
      ? ['aistudio', 'vertex']
      : ['aistudio'];

  const selected = (config.geminiModel || 'auto').trim();
  const isAuto = !selected || selected === 'auto';
  const normalized = normalizeConversationMessages(promptData.messages, {
    assistantRole: 'model',
    requireFirstUser: true,
    requireLastUser: true,
  });
  const baseContents = normalized.map((m) => ({
    role: m.role,
    parts: [{ text: m.content }],
  }));

  let lastErr = null;
  for (let ei = 0; ei < endpoints.length; ei++) {
    const endpoint = endpoints[ei];
    const hasFallbackEndpoint = ei + 1 < endpoints.length;

    let uniqueModels;
    if (!isAuto) {
      uniqueModels = [selected];
    } else if (endpoint === 'aistudio') {
      const discovered = await getValidGeminiModelsFromAPI(apiKey);
      const workingModel = geminiWorkingModelCache.get(apiKey);
      const combined = [...new Set([
        ...(workingModel ? [workingModel] : []),
        ...discovered,
        ...GEMINI_FALLBACK_MODELS,
      ])];
      const now = Date.now();
      const ready = combined.filter((m) => (geminiRateLimitedUntil.get(`${apiKey}:${m}`) || 0) <= now);
      const cooled = combined.filter((m) => (geminiRateLimitedUntil.get(`${apiKey}:${m}`) || 0) > now);
      uniqueModels = [...ready, ...cooled].slice(0, 6);
    } else {
      uniqueModels = [...new Set(GEMINI_FALLBACK_MODELS.filter((m) => !m.endsWith('-latest')))].slice(0, 6);
    }

    let endpointRejected = false;
    for (const model of uniqueModels) {
      const isGemma = model.toLowerCase().startsWith('gemma');
      let body;
      if (isGemma) {
        const gemmaContents = baseContents.map((c, idx) =>
          idx === 0 && promptData.systemPrompt
            ? { role: c.role, parts: [{ text: `[System Instructions]\n${promptData.systemPrompt}\n\n${c.parts[0].text}` }] }
            : c,
        );
        body = {
          contents: gemmaContents,
          generationConfig: {
            temperature: Number(config.temperature) || 0.8,
            maxOutputTokens: 2048,
          },
        };
      } else {
        body = {
          systemInstruction: { parts: [{ text: promptData.systemPrompt }] },
          contents: baseContents,
          generationConfig: {
            temperature: Number(config.temperature) || 0.8,
            maxOutputTokens: 2048,
          },
        };
      }

      const url = buildGeminiEndpointUrl(model, endpoint);
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
        },
        25000,
      );

      if (res.ok) {
        const data = await res.json();
        const parts = data?.candidates?.[0]?.content?.parts;
        const text = Array.isArray(parts)
          ? parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim()
          : '';
        if (text) {
          geminiEndpointCache.set(apiKey, endpoint);
          geminiWorkingModelCache.set(apiKey, model);
          geminiRateLimitedUntil.delete(`${apiKey}:${model}`);
          return text;
        }
        lastErr = new Error(`Model ${model} returned empty content.`);
        continue;
      }

      const msg = await readErrorMessage(res);
      lastErr = new Error(msg);

      if (res.status === 429) {
        geminiRateLimitedUntil.set(`${apiKey}:${model}`, Date.now() + GEMINI_429_COOLDOWN_MS);
        if (isAuto) continue;
        throw lastErr;
      }
      if (res.status === 401 || res.status === 403) {
        endpointRejected = true;
        if (hasFallbackEndpoint) break;
        if (isAQKey && res.status === 401) {
          throw new Error(`${msg} (Newly created AQ. keys may take up to 1 minute to activate.)`);
        }
        throw lastErr;
      }
      if (res.status === 400 || res.status === 404) {
        endpointRejected = true;
      }
    }
    if (!endpointRejected) break;
  }
  throw lastErr || new Error('Gemini API request failed.');
}

async function callOpenAICompatible({ url, apiKey, model, promptData, temperature, extraHeaders = {} }) {
  const headers = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const normalized = normalizeConversationMessages(promptData.messages, {
    assistantRole: 'assistant',
    requireFirstUser: false,
    requireLastUser: false,
  });
  const messages = [{ role: 'system', content: promptData.systemPrompt }, ...normalized];
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        temperature: Number(temperature) || 0.8,
        max_tokens: 2048,
      }),
    },
    30000,
  );

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content || typeof content !== 'string') {
    throw new Error('Model returned an empty response.');
  }
  return content.trim();
}

async function callAnthropic(promptData, config) {
  const apiKey = (config.anthropicKey || '').trim();
  if (!apiKey) throw new Error('Anthropic API key is not configured.');

  const messages = normalizeConversationMessages(promptData.messages, {
    assistantRole: 'assistant',
    requireFirstUser: true,
    requireLastUser: true,
  });

  const res = await fetchWithTimeout(
    'https://api.anthropic.com/v1/messages',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: config.anthropicModel || 'claude-3-5-sonnet-20241022',
        max_tokens: 2048,
        temperature: Math.min(1, Number(config.temperature) || 0.8),
        system: promptData.systemPrompt,
        messages,
      }),
    },
    30000,
  );

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }
  const data = await res.json();
  const text = Array.isArray(data?.content)
    ? data.content.map((c) => c.text || '').join('').trim()
    : '';
  if (!text) throw new Error('Anthropic returned an empty response.');
  return text;
}

async function callG4F(historySlice, config, systemPromptOverride = '') {
  const baseUrl = getG4FBaseUrl(config);
  const lastUserMsg = [...historySlice].reverse().find((m) => m.type !== 'ai' && m.type !== 'system');
  const payload = {
    prompt: lastUserMsg?.text || '',
    scenario: state.currentScenarioKey,
    memory: state.memory,
    authorNote: state.authorNote,
    inventory: state.inventory,
    behaviorPreset: state.behaviorPreset,
    casualMode: state.casualMode,
    realismMode: state.realismMode,
    history: historySlice,
    lang: state.language,
    temperature: config.temperature,
    contextLength: config.contextLength,
  };
  if (systemPromptOverride) {
    payload.systemPrompt = systemPromptOverride;
  }
  const res = await fetchWithTimeout(
    `${baseUrl}/api/generate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    45000,
  );
  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }
  const data = await res.json();
  if (!data?.response) throw new Error(data?.error || 'g4f returned an empty response.');
  return String(data.response).trim();
}

async function dispatchPrompt(promptData, historySlice, config = state.engineConfig, { useDirectSystemPrompt = false } = {}) {
  switch (config.mode) {
    case 'gemini':
      return callGemini(promptData, config);
    case 'openrouter': {
      const apiKey = (config.openrouterKey || '').trim();
      if (!apiKey) throw new Error('OpenRouter API key is not configured.');
      return callOpenAICompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey,
        model: (config.openrouterModel || 'openrouter/free').trim(),
        promptData,
        temperature: config.temperature,
        extraHeaders: {
          'HTTP-Referer': typeof location !== 'undefined' ? location.origin : 'https://od-ai.vercel.app',
          'X-Title': 'OdAI',
        },
      });
    }
    case 'openai': {
      const base = (config.openaiBaseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
      return callOpenAICompatible({
        url: `${base}/chat/completions`,
        apiKey: (config.apiKey || '').trim(),
        model: (config.openaiModel || 'gpt-4o').trim(),
        promptData,
        temperature: config.temperature,
      });
    }
    case 'groq': {
      const apiKey = (config.groqKey || '').trim();
      if (!apiKey) throw new Error('Groq API key is not configured.');
      return callOpenAICompatible({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey,
        model: config.groqModel || 'llama-3.3-70b-versatile',
        promptData,
        temperature: config.temperature,
      });
    }
    case 'anthropic':
      return callAnthropic(promptData, config);
    case 'g4f':
      return callG4F(historySlice, config, useDirectSystemPrompt ? promptData.systemPrompt : '');
    default:
      return callGemini(promptData, config);
  }
}

export async function generateStoryReply(historyOverride = null) {
  const historySlice = Array.isArray(historyOverride) ? historyOverride : state.history;
  const promptData = constructAIPrompt({
    history: historySlice,
    scenarioKey: state.currentScenarioKey,
    memory: state.memory,
    authorNote: state.authorNote,
    inventory: state.inventory,
    behaviorPreset: state.behaviorPreset,
    casualMode: state.casualMode,
    realismMode: state.realismMode,
    lang: state.language,
    contextLength: state.engineConfig.contextLength,
  });

  const rawReply = await dispatchPrompt(promptData, historySlice, state.engineConfig);
  const cleaned = sanitizeAIResponseText(rawReply);
  if (!cleaned) throw new Error('AI returned an empty response after cleanup.');
  return cleaned;
}

export async function callDirectPrompt(systemPrompt, userPrompt) {
  const promptData = {
    systemPrompt: String(systemPrompt || 'You are a helpful creative assistant.'),
    messages: [{ role: 'user', content: String(userPrompt || '') }],
    flatPrompt: `${systemPrompt || ''}\n\n${userPrompt || ''}`,
  };
  const syntheticHistory = [{ type: 'user', text: String(userPrompt || '') }];
  const raw = await dispatchPrompt(promptData, syntheticHistory, state.engineConfig, { useDirectSystemPrompt: true });
  return sanitizeAIResponseText(raw);
}

export async function validatePlayerAction(actionText) {
  if (state.casualMode || !state.realismMode) return { allowed: true };
  if (state.engineConfig.mode !== 'g4f') return { allowed: true };

  try {
    const baseUrl = getG4FBaseUrl(state.engineConfig);
    const res = await fetchWithTimeout(
      `${baseUrl}/api/validate-realism`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: actionText,
          scenario: state.currentScenarioKey,
          inventory: state.inventory,
          lang: state.language,
        }),
      },
      12000,
    );
    if (!res.ok) return { allowed: true };
    const data = await res.json();
    if (data && data.allowed === false) {
      return { allowed: false, reason: String(data.reason || '') };
    }
  } catch {
    // Do not block gameplay if realism server is unreachable
  }
  return { allowed: true };
}

export async function testAIConnection(config = state.engineConfig) {
  try {
    switch (config.mode) {
      case 'gemini': {
        const key = (config.geminiKey || '').trim();
        const keyError = validateGeminiKeyInput(key);
        if (keyError) return { ok: false, message: keyError };
        const res = await fetchWithTimeout(
          'https://generativelanguage.googleapis.com/v1beta/models',
          { headers: { 'x-goog-api-key': key } },
          10000,
        );
        if (res.ok) {
          geminiEndpointCache.set(key, 'aistudio');
          const data = await res.json();
          const rawModels = Array.isArray(data.models) ? data.models : [];
          const ranked = rankGeminiModels(
            rawModels
              .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
              .map((m) => String(m.name || '').replace(/^models\//, '')),
          );
          if (ranked.length) {
            geminiModelsCache.set(key, { models: ranked, fetchedAt: Date.now() });
          }
          const count = rawModels.length;
          return {
            ok: true,
            message: ranked.length ? `Gemini OK (${ranked.length} models · ${ranked[0]})` : `Gemini OK (${count} models)`,
            models: ranked,
          };
        }
        const aiStudioErr = await readErrorMessage(res);
        if (key.startsWith('AQ.')) {
          const probeModel =
            config.geminiModel && config.geminiModel !== 'auto' && !config.geminiModel.endsWith('-latest')
              ? config.geminiModel
              : 'gemini-2.5-flash';
          const vRes = await fetchWithTimeout(
            buildGeminiEndpointUrl(probeModel, 'vertex'),
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': key,
              },
              body: JSON.stringify({
                contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
                generationConfig: { maxOutputTokens: 8 },
              }),
            },
            12000,
          );
          if (vRes.ok) {
            geminiEndpointCache.set(key, 'vertex');
            return { ok: true, message: 'Gemini OK (Vertex Express)' };
          }
          if (res.status === 401 || vRes.status === 401) {
            return { ok: false, message: `${aiStudioErr} (Newly created AQ. keys may take up to 1 min to activate)` };
          }
        }
        return { ok: false, message: aiStudioErr };
      }
      case 'openrouter': {
        const key = (config.openrouterKey || '').trim();
        if (!key) return { ok: false, message: 'Missing OpenRouter API key' };
        const res = await fetchWithTimeout(
          'https://openrouter.ai/api/v1/auth/key',
          { headers: { Authorization: `Bearer ${key}` } },
          10000,
        );
        if (!res.ok) return { ok: false, message: await readErrorMessage(res) };
        return { ok: true, message: 'OpenRouter OK' };
      }
      case 'groq': {
        const key = (config.groqKey || '').trim();
        if (!key) return { ok: false, message: 'Missing Groq API key' };
        const res = await fetchWithTimeout(
          'https://api.groq.com/openai/v1/models',
          { headers: { Authorization: `Bearer ${key}` } },
          10000,
        );
        if (!res.ok) return { ok: false, message: await readErrorMessage(res) };
        return { ok: true, message: 'Groq OK' };
      }
      case 'openai': {
        const base = (config.openaiBaseUrl || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
        const headers = {};
        if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey.trim()}`;
        const res = await fetchWithTimeout(`${base}/models`, { headers }, 10000);
        if (!res.ok) return { ok: false, message: await readErrorMessage(res) };
        return { ok: true, message: 'API endpoint OK' };
      }
      case 'anthropic': {
        const key = (config.anthropicKey || '').trim();
        if (!key) return { ok: false, message: 'Missing Anthropic API key' };
        const res = await fetchWithTimeout(
          'https://api.anthropic.com/v1/messages',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': key,
              'anthropic-version': '2023-06-01',
              'anthropic-dangerous-direct-browser-access': 'true',
            },
            body: JSON.stringify({
              model: config.anthropicModel || 'claude-3-5-haiku-20241022',
              max_tokens: 8,
              messages: [{ role: 'user', content: 'ping' }],
            }),
          },
          12000,
        );
        if (!res.ok) return { ok: false, message: await readErrorMessage(res) };
        return { ok: true, message: 'Anthropic OK' };
      }
      case 'g4f': {
        const baseUrl = getG4FBaseUrl(config);
        const res = await fetchWithTimeout(`${baseUrl}/api/status`, {}, 8000);
        if (!res.ok) return { ok: false, message: await readErrorMessage(res) };
        const data = await res.json();
        return {
          ok: true,
          message: data.g4f_available ? 'g4f server OK' : 'Server reachable (g4f unavailable)',
        };
      }
      default:
        return { ok: false, message: 'Unknown provider' };
    }
  } catch (err) {
    return { ok: false, message: err?.message || 'Connection failed' };
  }
}
