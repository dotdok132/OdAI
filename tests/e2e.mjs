import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PREVIEW_PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;

async function waitForServer(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Preview server did not start at ${url}`);
}

const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PREVIEW_PORT), '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

const consoleErrors = [];
const pageErrors = [];
let browser;

try {
  await waitForServer(BASE_URL);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  let shouldFailGemini = false;

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (shouldFailGemini && txt.includes('500 (Internal Server Error)')) return;
      consoleErrors.push(txt);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  // Track mocked Gemini API calls
  const geminiRequests = [];
  let geminiReplyCounter = 0;

  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.endsWith('/models')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          models: [
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
      });
      return;
    }

    const postData = req.postDataJSON();
    geminiRequests.push({ url, headers: req.headers(), body: postData });

    if (shouldFailGemini) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'Simulated outage' } }),
      });
      return;
    }

    geminiReplyCounter += 1;
    const isCreator = postData?.systemInstruction?.parts?.[0]?.text?.includes('worldbuilder');
    const text = isCreator
      ? JSON.stringify({
          greeting: 'Geralt looks up from his mug of ale and nods slowly.',
          memory: 'Witcher Geralt of Rivia in a snowy tavern.',
          authorNote: 'Dry, terse witcher voice.',
          inventory: ['Silver Sword', 'Swallow Potion'],
        })
      : `Reply #${geminiReplyCounter}: *A cold breeze sweeps past.* <img src=x onerror="window.__xss=1"> **Bold move.**`;

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        candidates: [{ content: { parts: [{ text }] } }],
      }),
    });
  });

  // 1. Boot check & zero D&D elements
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('#view-chat-list.active');

  const dndCount = await page.locator('#dnd-hud-bar, #dropdown-dnd-toggle, #roll-d20-btn, #dice-overlay-modal').count();
  assert.equal(dndCount, 0, 'No D&D or d20 elements should exist in DOM');

  const iconChecks = await page.evaluate(() => {
    return [...document.querySelectorAll('#view-chat-list svg.icon')].map((svg) => {
      const rect = svg.getBoundingClientRect();
      const cs = getComputedStyle(svg);
      return { w: rect.width, h: rect.height, stroke: cs.stroke, fill: cs.fill };
    });
  });
  assert.ok(iconChecks.length >= 2, 'Expected visible SVG icons on chat list');
  for (const ic of iconChecks) {
    assert.ok(ic.w > 0 && ic.h > 0, `Icon collapsed: ${JSON.stringify(ic)}`);
    assert.notEqual(ic.stroke, 'none', `Icon missing stroke: ${JSON.stringify(ic)}`);
  }

  // 2. Scenario modal creates EXACTLY 1 new chat (and lower controls are not crushed)
  const initialChatCount = await page.locator('#main-chats-list .chat-card-item').count();
  await page.click('#fab-new-chat-btn');
  await page.waitForSelector('#scenario-modal.show');
  const creatorBtnBox = await page.locator('#ai-creator-submit-btn').boundingBox();
  const caiFileBtnBox = await page.locator('#cai-file-btn').boundingBox();
  assert.ok(creatorBtnBox && creatorBtnBox.height >= 34, `#ai-creator-submit-btn clipped: ${creatorBtnBox?.height}`);
  assert.ok(caiFileBtnBox && caiFileBtnBox.height >= 34, `#cai-file-btn clipped: ${caiFileBtnBox?.height}`);
  await page.click('.scenario-card[data-scenario="cyberpunk"]');
  await page.waitForSelector('#view-chat.active');

  await page.click('#back-to-list-btn');
  await page.waitForSelector('#view-chat-list.active');
  const afterScenarioCount = await page.locator('#main-chats-list .chat-card-item').count();
  assert.equal(afterScenarioCount, initialChatCount + 1, 'Clicking scenario card must create exactly 1 chat');

  // 3. Settings: accordions, language, theme, sliders, test connection
  await page.click('#main-settings-btn');
  await page.waitForSelector('#settings-modal.show');

  // Accordions start collapsed and toggle cleanly
  const firstAccordionContent = page.locator('.settings-accordion-item').first().locator('.settings-accordion-content');
  assert.equal(await firstAccordionContent.isVisible(), false, 'Settings accordion should start collapsed');
  await page.locator('.settings-accordion-header').first().click();
  assert.equal(await firstAccordionContent.isVisible(), true, 'Settings accordion should expand on click');
  await page.locator('.settings-accordion-header').nth(1).click();
  await page.locator('.settings-accordion-header').nth(2).click();

  // Verify no flex-column crushing in settings accordions
  const genAccHeights = await page.locator('.settings-accordion-item').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  for (const h of genAccHeights) {
    assert.ok(h >= 44, `Settings accordion item crushed: ${h}`);
  }
  const provAccHeights = await page.locator('.accordion-item').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  for (const h of provAccHeights) {
    assert.ok(h >= 44, `Provider accordion item crushed: ${h}`);
  }
  const activeAccBox = await page.locator('.accordion-item.active').boundingBox();
  const gemKeyBox = await page.locator('#gemini-key-input').boundingBox();
  assert.ok(activeAccBox && activeAccBox.height >= 180, `Active provider accordion too short: ${activeAccBox?.height}`);
  assert.ok(gemKeyBox && gemKeyBox.y + gemKeyBox.height <= activeAccBox.y + activeAccBox.height + 1, 'Gemini key input clipped inside accordion');
  const isScrollable = await page.locator('.settings-list-container').evaluate((el) => el.scrollHeight > el.clientHeight);
  assert.equal(isScrollable, true, 'Settings container must be scrollable when accordions are expanded');
  await page.locator('#test-connection-btn').scrollIntoViewIfNeeded();

  // Fill Gemini key & test connection (using new AQ. key format)
  await page.locator('#gemini-key-input').scrollIntoViewIfNeeded();
  await page.fill('#gemini-key-input', 'AQ.AbTestKey123');
  await page.locator('#test-connection-btn').scrollIntoViewIfNeeded();
  await page.click('#test-connection-btn');
  await page.waitForFunction(() => document.getElementById('connection-status-badge')?.textContent?.includes('Gemini OK'));

  // Change temperature and context depth
  await page.fill('#temp-slider', '1.15');
  await page.dispatchEvent('#temp-slider', 'input');
  await page.fill('#context-slider', '16');
  await page.dispatchEvent('#context-slider', 'input');

  // Switch theme to light & verify variable updated (theme accordion is already expanded above)
  await page.locator('#theme-select').scrollIntoViewIfNeeded();
  await page.selectOption('#theme-select', 'light');
  const lightBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim());
  assert.equal(lightBg, '#f6f1e7', 'Light theme should update --bg-primary');

  // Switch language to Russian and verify real translation
  await page.selectOption('#language-select', 'ru');
  const ruTitle = await page.locator('#settings-modal-title').textContent();
  assert.equal(ruTitle?.trim(), 'Настройки ИИ и Подключения', 'Russian i18n title must match exactly');

  await page.click('#save-settings-btn');
  await page.waitForSelector('#settings-modal', { state: 'hidden' });

  // Reload & verify temperature, contextLength, language, and theme persisted
  await page.reload({ waitUntil: 'networkidle' });
  await page.click('#main-settings-btn');
  await page.waitForSelector('#settings-modal.show');
  assert.equal(await page.inputValue('#temp-slider'), '1.15');
  assert.equal(await page.inputValue('#context-slider'), '16');
  assert.equal(await page.inputValue('#language-select'), 'ru');
  assert.equal(await page.inputValue('#theme-select'), 'light');
  await page.click('#close-settings-modal');
  await page.waitForSelector('#settings-modal', { state: 'hidden' });

  // 4. Send message, verify Markdown & XSS safety (plus chat dropdown item heights)
  await page.locator('#main-chats-list .chat-card-item').first().click();
  await page.waitForSelector('#view-chat.active');
  await page.click('#chat-menu-btn');
  await page.waitForSelector('#chat-dropdown-menu.show');
  const dropdownHeights = await page.locator('#chat-dropdown-menu .dropdown-item').evaluateAll((els) =>
    els.filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.getBoundingClientRect().height),
  );
  assert.ok(dropdownHeights.length >= 4, 'Expected visible dropdown items');
  for (const h of dropdownHeights) {
    assert.ok(h >= 34, `Dropdown item clipped/too short: ${h}`);
  }
  await page.keyboard.press('Escape');
  await page.fill('#prompt-input', 'I look around the neon alley.');
  await page.click('#send-btn');

  await page.waitForFunction(() => document.querySelectorAll('.ai-bubble').length >= 2);
  // Click bubble to skip typewriter and finish markdown render
  await page.locator('.ai-bubble').last().click();
  await page.waitForFunction(() => document.querySelector('.ai-bubble:last-of-type strong') || [...document.querySelectorAll('.ai-bubble')].at(-1)?.querySelector('strong'));

  const xssTriggered = await page.evaluate(() => Boolean(window.__xss));
  assert.equal(xssTriggered, false, 'XSS payload inside AI reply must NEVER execute');

  // Verify Gemini API key was sent in header, NOT query string
  const lastGemReq = geminiRequests.at(-1);
  assert.equal(lastGemReq.url.includes('AQ.AbTestKey123'), false, 'API key must not be in query string');
  assert.equal(lastGemReq.headers['x-goog-api-key'], 'AQ.AbTestKey123', 'API key must be in x-goog-api-key header');

  // 5. Swipe regenerate must NOT include the old AI message being regenerated
  const countBeforeSwipe = geminiRequests.length;
  await page.locator('.chat-row').last().locator('.swipe-btn').nth(1).click();
  await page.waitForFunction((prev) => document.querySelectorAll('.swipe-controls span').length > 0 && [...document.querySelectorAll('.swipe-controls span')].at(-1)?.textContent === '2/2', countBeforeSwipe);
  const swipeReqBody = JSON.stringify(geminiRequests.at(-1).body);
  assert.equal(swipeReqBody.includes('Reply #1'), false, 'Swipe regeneration must exclude the message being regenerated');

  // 6. Inline edit on swiped message persists across reload
  await page.locator('.chat-row').last().locator('.bubble-action-btn').click();
  await page.fill('.inline-edit-textarea', 'Edited swiped reply persisted!');
  await page.locator('.inline-edit-actions .btn-primary').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.ai-bubble')].at(-1)?.textContent?.includes('Edited swiped reply persisted!'));

  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('#main-chats-list .chat-card-item').first().click();
  await page.waitForSelector('#view-chat.active');
  const persistedText = await page.locator('.ai-bubble').last().textContent();
  assert.ok(persistedText?.includes('Edited swiped reply persisted!'), 'Edited swiped message must persist after reload');

  // 7. Failed Retry preserves original message
  shouldFailGemini = true;
  await page.click('#retry-btn');
  await page.waitForSelector('.toast-banner.error');
  shouldFailGemini = false;
  const afterFailedRetry = await page.locator('.ai-bubble').last().textContent();
  assert.ok(afterFailedRetry?.includes('Edited swiped reply persisted!'), 'Failed retry must preserve original message');

  // 8. Undo & Erase work cleanly
  const countBeforeErase = await page.locator('.chat-row').count();
  await page.click('#erase-btn');
  assert.equal(await page.locator('.chat-row').count(), countBeforeErase - 1);

  await page.click('#undo-btn');
  assert.equal(await page.locator('.chat-row').count(), countBeforeErase - 2);

  // 8b. Continue appends an AI reply without adding a visible user bubble
  const aiCountBeforeContinue = await page.locator('.ai-bubble').count();
  const userCountBeforeContinue = await page.locator('.user-bubble').count();
  await page.click('#continue-btn');
  await page.waitForFunction(
    (prev) => document.querySelectorAll('.ai-bubble').length === prev + 1,
    aiCountBeforeContinue,
  );
  assert.equal(await page.locator('.user-bubble').count(), userCountBeforeContinue, 'Continue must not add a visible user bubble');

  // 8c. Settings preview reverts when closed with Back without saving, and no popstate race on next modal
  await page.click('#back-to-list-btn');
  await page.waitForSelector('#view-chat-list.active');
  await page.click('#main-settings-btn');
  await page.waitForSelector('#settings-modal.show');
  await page.locator('.settings-accordion-header').nth(0).click();
  await page.selectOption('#language-select', 'en');
  await page.locator('.settings-accordion-header').nth(1).click();
  await page.selectOption('#theme-select', 'crimson');
  const previewBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim());
  assert.equal(previewBg, '#110709', 'Crimson preview should apply immediately');
  await page.click('#close-settings-modal');
  await page.waitForSelector('#settings-modal', { state: 'hidden' });
  const revertedBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim());
  assert.equal(revertedBg, '#f6f1e7', 'Closing Settings without saving must revert theme preview');
  const revertedLang = await page.evaluate(() => document.documentElement.lang);
  assert.equal(revertedLang, 'ru', 'Closing Settings without saving must revert language preview');

  // Immediately open Scenario modal and verify async popstate from Settings close doesn't dismiss it
  await page.click('#fab-new-chat-btn');
  await page.waitForSelector('#scenario-modal.show');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#scenario-modal.show').count(), 1, 'Scenario modal must stay open (no popstate race)');
  await page.click('#close-scenario-modal');
  await page.waitForSelector('#scenario-modal', { state: 'hidden' });

  // 9. AI Character Creator creates & opens valid chat with zero errors
  await page.click('#fab-new-chat-btn');
  await page.waitForSelector('#scenario-modal.show');
  await page.fill('#ai-creator-title', 'The Witcher');
  await page.fill('#ai-creator-name', 'Geralt');
  await page.click('#ai-creator-submit-btn');
  await page.waitForSelector('#scenario-modal', { state: 'hidden' });
  await page.waitForSelector('#view-chat.active');
  const creatorHeader = await page.locator('#header-character-name').textContent();
  assert.ok(creatorHeader?.includes('Geralt'), 'AI Character Creator must switch to new chat');
  const creatorFirstBubble = await page.locator('.ai-bubble').first().textContent();
  assert.ok(creatorFirstBubble?.includes('Geralt looks up'), 'AI greeting must render as AI bubble');

  // 10. Backup import XSS sanitization check
  await page.click('#back-to-list-btn');
  await page.click('#main-settings-btn');
  await page.waitForSelector('#settings-modal.show');
  const settingsText = await page.locator('#settings-modal').textContent();
  assert.doesNotMatch(settingsText || '', /[⚡🌐📡🤖🚀🎭👁]/u, 'Settings modal must not use raw emojis');
  await page.locator('.settings-accordion-header').nth(2).click();
  await page.setInputFiles('#import-backup-file', {
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      chats: [{
        id: 'xss_chat',
        title: 'Safe Chat',
        avatarUrl: 'x" onerror="window.__xss=1',
        history: [{ type: 'ai', text: 'Welcome back.' }],
      }],
    })),
  });
  await page.waitForSelector('.toast-banner.ok');
  assert.equal(await page.evaluate(() => Boolean(window.__xss)), false, 'Imported malicious avatarUrl must be stripped');
  await page.click('#close-settings-modal');

  // 10b. Native confirm dialog for deleting a chat (Cancel keeps, Delete removes)
  const chatsBeforeDelete = await page.locator('#main-chats-list .chat-card-item').count();
  await page.locator('#main-chats-list .chat-card-item').first().locator('.chat-card-action-btn.delete').click();
  await page.waitForSelector('#confirm-dialog[open]');
  await page.click('#confirm-cancel-btn');
  await page.waitForSelector('#confirm-dialog', { state: 'hidden' });
  assert.equal(await page.locator('#main-chats-list .chat-card-item').count(), chatsBeforeDelete, 'Cancelling confirm dialog must keep chat');

  await page.locator('#main-chats-list .chat-card-item').first().locator('.chat-card-action-btn.delete').click();
  await page.waitForSelector('#confirm-dialog[open]');
  await page.click('#confirm-ok-btn');
  await page.waitForSelector('#confirm-dialog', { state: 'hidden' });
  await page.waitForFunction(
    (expected) => document.querySelectorAll('#main-chats-list .chat-card-item').length === expected,
    chatsBeforeDelete - 1,
  );
  assert.equal(await page.locator('#main-chats-list .chat-card-item').count(), chatsBeforeDelete - 1, 'Confirming delete dialog must remove chat');

  // 11. Mobile portrait (390x844) & landscape (844x390) layout checks
  for (const vp of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(vp);
    await page.click('#main-settings-btn');
    await page.waitForSelector('#settings-modal.show');
    const btnBox = await page.locator('#test-connection-btn').boundingBox();
    assert.ok(btnBox && btnBox.width > 100, `#test-connection-btn too narrow at ${vp.width}x${vp.height}: ${btnBox?.width}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(overflow, false, `Horizontal overflow detected at ${vp.width}x${vp.height}`);
    await page.click('#close-settings-modal');
    await page.waitForSelector('#settings-modal', { state: 'hidden' });
  }

  assert.deepEqual(consoleErrors, [], `Console errors found: ${consoleErrors.join(' | ')}`);
  assert.deepEqual(pageErrors, [], `Page errors found: ${pageErrors.join(' | ')}`);

  console.log('ALL E2E CHECKS PASSED CLEANLY!');
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
