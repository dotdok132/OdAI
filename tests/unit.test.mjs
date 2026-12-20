import test from 'node:test';
import assert from 'node:assert/strict';
import { I18N, SCENARIOS } from '../src/js/config.js';
import { escapeHTML, sanitizeImageUrl, validateBackupPayload } from '../src/js/security.js';
import { constructAIPrompt, parseItemsFromAIText, sanitizeAIResponseText } from '../src/js/prompts.js';
import {
  buildGeminiEndpointUrl,
  clearGeminiEndpointCache,
  generateStoryReply,
  normalizeConversationMessages,
  rankGeminiModels,
  testAIConnection,
} from '../src/js/providers.js';
import { state } from '../src/js/state.js';

test('I18N: all 4 languages share identical key sets with no missing translations', () => {
  const langs = ['en', 'ru', 'uk', 'es'];
  const baseKeys = Object.keys(I18N.en).sort();
  for (const lang of langs) {
    assert.ok(I18N[lang], `Missing I18N.${lang}`);
    const keys = Object.keys(I18N[lang]).sort();
    assert.deepEqual(keys, baseKeys, `Key mismatch in I18N.${lang}`);
    for (const k of baseKeys) {
      assert.equal(typeof I18N[lang][k], 'string', `I18N.${lang}.${k} should be string`);
      assert.ok(I18N[lang][k].length > 0, `I18N.${lang}.${k} should not be empty`);
    }
  }
});

test('I18N & SCENARIOS: zero leftover D&D / d20 references and typos fixed', () => {
  const serialized = JSON.stringify({ I18N, SCENARIOS });
  assert.doesNotMatch(serialized, /dndMode|dndPlayerHp|dndAttackBtn|dndHealBtn|D&D 5e|roll-d20/i);
  assert.equal(SCENARIOS.zombie.intro.es.includes('силиaron'), false);
  assert.ok(SCENARIOS.zombie.intro.es.includes('silenciaron'));
  assert.equal(I18N.uk.importBackup, 'Імпорт Бекапу');
  assert.equal(I18N.uk.scenZombieTitle, 'Зомбі Апокаліпсис');
});

test('escapeHTML escapes dangerous characters', () => {
  assert.equal(
    escapeHTML('<img src="x" onerror=\'alert(1)\'> & more'),
    '&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt; &amp; more',
  );
});

test('sanitizeImageUrl blocks javascript/XSS payloads and allows safe URLs', () => {
  assert.equal(sanitizeImageUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeImageUrl('" onerror="alert(1)'), '');
  assert.equal(sanitizeImageUrl('https://evil.com/x" onclick="y'), '');
  assert.equal(sanitizeImageUrl('ftp://example.com/a.png'), '');
  assert.equal(sanitizeImageUrl('https://example.com/avatar.png'), 'https://example.com/avatar.png');
  assert.equal(sanitizeImageUrl('http://localhost:8080/a.png'), 'http://localhost:8080/a.png');
  assert.equal(
    sanitizeImageUrl('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo=',
  );
  assert.equal(sanitizeImageUrl('data:image/svg+xml;base64,PHN2Zz4='), '');
});

test('validateBackupPayload normalizes chats and strips unsafe avatarUrl & dice entries', () => {
  const result = validateBackupPayload({
    language: 'ru',
    chats: [
      {
        id: 'c1',
        title: 'Test',
        avatarUrl: 'x" onerror="window.__xss=1',
        history: [
          { type: 'dice', text: 'd20: 15' },
          { sender: 'ai', text: 'Hello traveler' },
          { type: 'user', text: 'Hi!' },
        ],
        systemPrompt: 'Legacy memory',
        created: 123456,
      },
    ],
  });
  assert.equal(result.valid, true);
  assert.equal(result.chats.length, 1);
  assert.equal(result.chats[0].avatarUrl, '');
  assert.equal(result.chats[0].memory, 'Legacy memory');
  assert.equal(result.chats[0].updatedAt, 123456);
  assert.equal(result.chats[0].history.length, 2);
  assert.equal(result.chats[0].history[0].type, 'ai');
  assert.deepEqual(result.chats[0].history[0].swipes, ['Hello traveler']);

  assert.equal(validateBackupPayload(null).valid, false);
  assert.equal(validateBackupPayload({ foo: 'bar' }).valid, false);
});

test('constructAIPrompt honors contextLength and contains zero D&D/d20 rules across languages', () => {
  const history = Array.from({ length: 20 }, (_, i) => ({
    type: i % 2 === 0 ? 'user' : 'ai',
    text: `Message ${i}`,
  }));
  for (const lang of ['en', 'ru', 'uk', 'es']) {
    const prompt = constructAIPrompt({
      history,
      scenarioKey: 'fantasy',
      memory: 'Hero is brave',
      authorNote: 'Keep it crisp',
      inventory: ['Lantern'],
      behaviorPreset: 'concise',
      casualMode: false,
      lang,
      contextLength: 6,
    });
    assert.equal(prompt.messages.length, 6);
    assert.equal(prompt.messages[0].content, 'Message 14');
    assert.doesNotMatch(prompt.systemPrompt, /d20|D&D|AC\b|HP\b/i);
  }
});

test('sanitizeAIResponseText strips thinking blocks without chopping trailing parentheses', () => {
  const raw = '<think>Internal reasoning here</think>\nThe door swings open (slowly creaking on rusted hinges)';
  assert.equal(
    sanitizeAIResponseText(raw),
    'The door swings open (slowly creaking on rusted hinges)',
  );
  assert.equal(
    sanitizeAIResponseText('<thought>hidden</thought>Sure! Here is the scene: Night falls.'),
    'Night falls.',
  );
});

test('parseItemsFromAIText extracts real items and ignores "вы находитесь" false positives', () => {
  assert.deepEqual(parseItemsFromAIText('Вы находитесь в старой таверне.', 'ru'), []);
  assert.deepEqual(parseItemsFromAIText('Вы нашли «Серебряный ключ» на столе.', 'ru'), ['Серебряный ключ']);
  assert.deepEqual(parseItemsFromAIText('You found a Brass Compass in the drawer.', 'en'), ['Brass Compass']);
  assert.deepEqual(parseItemsFromAIText('Ви знайшли «Старий амулет».', 'uk'), ['Старий амулет']);
  assert.deepEqual(parseItemsFromAIText('Has encontrado una Llave oxidada.', 'es'), ['Llave oxidada']);
});

test('normalizeConversationMessages enforces role alternation and handles assistant-first / empty history', () => {
  // Empty history fallback
  assert.deepEqual(normalizeConversationMessages([]), [
    { role: 'user', content: '(Start the story.)' },
  ]);

  // Assistant-first greeting with Gemini model role and requireFirstUser / requireLastUser
  assert.deepEqual(
    normalizeConversationMessages(
      [{ role: 'assistant', content: 'Welcome traveler.' }],
      { assistantRole: 'model', requireFirstUser: true, requireLastUser: true },
    ),
    [
      { role: 'user', content: '(Start the story.)' },
      { role: 'model', content: 'Welcome traveler.' },
      { role: 'user', content: '(Continue.)' },
    ],
  );

  // Merge consecutive user and consecutive assistant turns, prefix system messages
  assert.deepEqual(
    normalizeConversationMessages(
      [
        { role: 'user', content: 'First' },
        { role: 'system', content: 'Note' },
        { role: 'assistant', content: 'Reply A' },
        { role: 'assistant', content: 'Reply B' },
      ],
      { assistantRole: 'assistant', requireFirstUser: false, requireLastUser: false },
    ),
    [
      { role: 'user', content: 'First\n\n[System] Note' },
      { role: 'assistant', content: 'Reply A\n\nReply B' },
    ],
  );
});

test('constructAIPrompt omits both casual and realism lines when both flags are false', () => {
  const prompt = constructAIPrompt({
    history: [{ type: 'user', text: 'Hello' }],
    scenarioKey: 'fantasy',
    casualMode: false,
    realismMode: false,
    lang: 'en',
  });
  assert.doesNotMatch(prompt.systemPrompt, /Casual mode:/);
  assert.doesNotMatch(prompt.systemPrompt, /Realism mode:/);
});

test('buildGeminiEndpointUrl formats AI Studio and Vertex AI Express URLs', () => {
  assert.equal(
    buildGeminiEndpointUrl('gemini-2.5-flash', 'aistudio'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
  );
  assert.equal(
    buildGeminiEndpointUrl('gemini-2.5-flash', 'vertex'),
    'https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-2.5-flash:generateContent',
  );
});

test('testAIConnection falls back to Vertex AI Express for AQ. keys when AI Studio returns 403', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), headers: options?.headers || {} });
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify({ error: { message: 'Permission denied' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'pong' }] } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    const res = await testAIConnection({ mode: 'gemini', geminiKey: 'AQ.AbTestVertexKey', geminiModel: 'auto' });
    assert.deepEqual(res, { ok: true, message: 'Gemini OK (Vertex Express)' });
    assert.equal(calls.length, 2);
    assert.ok(calls[1].url.startsWith('https://aiplatform.googleapis.com/v1/publishers/google/models/'));
    assert.equal(calls[1].headers['x-goog-api-key'], 'AQ.AbTestVertexKey');
  } finally {
    globalThis.fetch = origFetch;
    clearGeminiEndpointCache();
  }
});

test('testAIConnection rejects pasted Google Project ID (gen-lang-client-...) without fetching', async () => {
  const origFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error('Should not fetch for Project ID');
  };
  try {
    const res = await testAIConnection({ mode: 'gemini', geminiKey: 'gen-lang-client-0759334910' });
    assert.equal(res.ok, false);
    assert.match(res.message, /Project ID/i);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('rankGeminiModels orders newest free-tier flash models first and excludes non-chat models', () => {
  const ranked = rankGeminiModels([
    'text-embedding-004',
    'gemini-3.1-flash-image',
    'gemini-4-live',
    'gemini-2.5-pro',
    'gemma-4-27b-it',
    'gemini-2.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
  ]);
  assert.deepEqual(ranked, [
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash',
    'gemma-4-27b-it',
    'gemini-2.5-pro',
  ]);
});

test('generateStoryReply in Gemini auto mode falls back on 429, caches working model, and strips systemInstruction for gemma', async () => {
  const origFetch = globalThis.fetch;
  const origConfig = { ...state.engineConfig };
  const calls = [];
  clearGeminiEndpointCache();
  state.engineConfig = {
    ...state.engineConfig,
    mode: 'gemini',
    geminiKey: 'AQ.AbTestAutoKey',
    geminiModel: 'auto',
  };

  globalThis.fetch = async (url, options) => {
    const u = String(url);
    calls.push({ url: u, body: options?.body ? JSON.parse(options.body) : null });
    if (u.endsWith('/models')) {
      return new Response(
        JSON.stringify({
          models: [
            { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemma-4-27b-it', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('gemini-3.8-flash')) {
      return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hello from Gemma!' }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const history = [{ type: 'user', text: 'Knock knock' }];
    const first = await generateStoryReply(history);
    assert.equal(first, 'Hello from Gemma!');

    const gemmaCall = calls.find((c) => c.url.includes('gemma-4-27b-it'));
    assert.ok(gemmaCall, 'Should fall back to gemma-4-27b-it after 429');
    assert.equal('systemInstruction' in gemmaCall.body, false, 'Gemma requests must omit systemInstruction');
    assert.ok(gemmaCall.body.contents[0].parts[0].text.includes('[System Instructions]'));

    // Second call should go directly to cached working model without refetching /models or retrying 429 model
    calls.length = 0;
    const second = await generateStoryReply(history);
    assert.equal(second, 'Hello from Gemma!');
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes('gemma-4-27b-it'));
  } finally {
    globalThis.fetch = origFetch;
    state.engineConfig = origConfig;
    clearGeminiEndpointCache();
  }
});
