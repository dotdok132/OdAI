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
            { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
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
    const isCreator = postData?.systemInstruction?.parts?.[0]?.text?.includes('Character.AI style');
    const text = isCreator
      ? JSON.stringify({
          tagline: 'Monster hunter from Rivia',
          greeting: '*Geralt looks up from his ale and nods slowly.* "Didn\'t expect company, {{user}}."',
          memory: 'Dry, terse witcher with golden eyes.',
          authorNote: 'Grounded, laconic voice.',
        })
      : `Reply #${geminiReplyCounter}: *She tilts her head with a smirk.* <img src=x onerror="window.__xss=1"> "Bold move."`;

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        candidates: [{ content: { parts: [{ text }] } }],
      }),
    });
  });

  // 1. Boot check: zero D&D / quest clutter, clean SVG icons
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('#view-chat-list.active');

  const removedCount = await page.locator('#dnd-hud-bar, #dropdown-dnd-toggle, #roll-d20-btn, #inventory-list, #dropdown-realism-toggle').count();
  assert.equal(removedCount, 0, 'No D&D, inventory, or realism guard elements should exist in DOM');

  const iconChecks = await page.evaluate(() => {
    return [...document.querySelectorAll('#view-chat-list svg.icon')].map((svg) => {
      const rect = svg.getBoundingClientRect();
      const cs = getComputedStyle(svg);
      return { w: rect.width, h: rect.height, stroke: cs.stroke };
    });
  });
  assert.ok(iconChecks.length >= 2, 'Expected visible SVG icons on chat list');
  for (const ic of iconChecks) {
    assert.ok(ic.w > 0 && ic.h > 0, `Icon collapsed: ${JSON.stringify(ic)}`);
    assert.notEqual(ic.stroke, 'none', `Icon missing stroke: ${JSON.stringify(ic)}`);
  }

  // 2. Starter character modal creates EXACTLY 1 new chat (and lower controls are not clipped)
  const initialChatCount = await page.locator('#main-chats-list .chat-card-item').count();
  await page.click('#fab-new-chat-btn');
  await page.waitForSelector('#scenario-modal.show');
  const creatorBtnBox = await page.locator('#ai-creator-submit-btn').boundingBox();
  const caiFileBtnBox = await page.locator('#cai-file-btn').boundingBox();
  assert.ok(creatorBtnBox && creatorBtnBox.height >= 34, `#ai-creator-submit-btn clipped: ${creatorBtnBox?.height}`);
  assert.ok(caiFileBtnBox && caiFileBtnBox.height >= 34, `#cai-file-btn clipped: ${caiFileBtnBox?.height}`);
  await page.click('.scenario-card[data-scenario="lyra"]');
  await page.waitForSelector('#view-chat.active');
  assert.equal((await page.locator('#header-character-name').textContent())?.trim(), 'Lyra');

  await page.click('#back-to-list-btn');
  await page.waitForSelector('#view-chat-list.active');
  const afterStarterCount = await page.locator('#main-chats-list .chat-card-item').count();
  assert.equal(afterStarterCount, initialChatCount + 1, 'Clicking starter character must create exactly 1 chat');

  // 3. Settings: accordions geometry, AQ. key test connection, language, theme, sliders
  await page.click('#main-settings-btn');
  await page.waitForSelector('#settings-modal.show');

  const firstAccordionContent = page.locator('.settings-accordion-item').first().locator('.settings-accordion-content');
  assert.equal(await firstAccordionContent.isVisible(), false, 'Settings accordion should start collapsed');
  await page.locator('.settings-accordion-header').first().click();
  assert.equal(await firstAccordionContent.isVisible(), true, 'Settings accordion should expand on click');
  await page.locator('.settings-accordion-header').nth(1).click();
  await page.locator('.settings-accordion-header').nth(2).click();

  const genAccHeights = await page.locator('.settings-accordion-item').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  for (const h of genAccHeights) assert.ok(h >= 44, `Settings accordion item crushed: ${h}`);
  const provAccHeights = await page.locator('.accordion-item').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  for (const h of provAccHeights) assert.ok(h >= 44, `Provider accordion item crushed: ${h}`);
  const activeAccBox = await page.locator('.accordion-item.active').boundingBox();
  const gemKeyBox = await page.locator('#gemini-key-input').boundingBox();
  assert.ok(activeAccBox && activeAccBox.height >= 180, `Active provider accordion too short: ${activeAccBox?.height}`);
  assert.ok(gemKeyBox && gemKeyBox.y + gemKeyBox.height <= activeAccBox.y + activeAccBox.height + 1, 'Gemini key input clipped inside accordion');
  const isScrollable = await page.locator('.settings-list-container').evaluate((el) => el.scrollHeight > el.clientHeight);
  assert.equal(isScrollable, true, 'Settings container must be scrollable when accordions are expanded');

  await page.locator('#gemini-key-input').scrollIntoViewIfNeeded();
  await page.fill('#gemini-key-input', 'AQ.AbTestKey123');
  await page.locator('#test-connection-btn').scrollIntoViewIfNeeded();
  await page.click('#test-connection-btn');
  await page.waitForFunction(() => document.getElementById('connection-status-badge')?.textContent?.includes('Gemini OK'));

  await page.fill('#temp-slider', '1.15');
  await page.dispatchEvent('#temp-slider', 'input');
  await page.fill('#context-slider', '16');
  await page.dispatchEvent('#context-slider', 'input');

  await page.locator('#theme-select').scrollIntoViewIfNeeded();
  await page.selectOption('#theme-select', 'light');
  const lightBg = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim());
  assert.equal(lightBg, '#f6f1e7', 'Light theme should update --bg-primary');

  await page.selectOption('#language-select', 'ru');
  const ruTitle = await page.locator('#settings-modal-title').textContent();
  assert.equal(ruTitle?.trim(), 'Настройки ИИ и Подключения', 'Russian i18n title must match exactly');

  await page.click('#save-settings-btn');
  await page.waitForSelector('#settings-modal', { state: 'hidden' });

  await page.reload({ waitUntil: 'networkidle' });
  await page.click('#main-settings-btn');
  await page.waitForSelector('#settings-modal.show');
  assert.equal(await page.inputValue('#temp-slider'), '1.15');
  assert.equal(await page.inputValue('#context-slider'), '16');
  assert.equal(await page.inputValue('#language-select'), 'ru');
  assert.equal(await page.inputValue('#theme-select'), 'light');
  await page.click('#close-settings-modal');
  await page.waitForSelector('#settings-modal', { state: 'hidden' });

  // 4. Open chat, check dropdown menu, configure User Persona, send *action* + XSS test
  await page.locator('#main-chats-list .chat-card-item').first().click();
  await page.waitForSelector('#view-chat.active');
  await page.click('#chat-menu-btn');
  await page.waitForSelector('#chat-dropdown-menu.show');
  const dropdownHeights = await page.locator('#chat-dropdown-menu .dropdown-item').evaluateAll((els) =>
    els.filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.getBoundingClientRect().height),
  );
  assert.ok(dropdownHeights.length >= 4, 'Expected visible dropdown items');
  for (const h of dropdownHeights) assert.ok(h >= 34, `Dropdown item clipped: ${h}`);

  // Open My Persona section in drawer and save persona
  await page.click('#dropdown-persona-btn');
  await page.waitForSelector('#sidebar-drawer:not(.collapsed)');
  await page.fill('#persona-name-input', 'Sam');
  await page.fill('#persona-bio-input', 'Quiet midnight traveler.');
  await page.click('#close-drawer-btn');

  // Pin the greeting message and send a user message with *italics* and XSS
  await page.locator('.chat-row').first().locator('.bubble-action-btn').nth(1).click();
  await page.fill('#prompt-input', '*Sits down.* <img src=x onerror="window.__xss=1"> "Hey!"');
  await page.click('#send-btn');

  await page.waitForFunction(() => document.querySelectorAll('.ai-bubble').length >= 2);
  await page.locator('.ai-bubble').last().click();
  await page.waitForFunction(() => [...document.querySelectorAll('.ai-bubble')].at(-1)?.querySelector('em'));

  const userHasItalic = await page.evaluate(() => Boolean(document.querySelector('.user-bubble em')));
  assert.equal(userHasItalic, true, 'User *actions* must render in italics');
  const xssTriggered = await page.evaluate(() => Boolean(window.__xss));
  assert.equal(xssTriggered, false, 'XSS payload must NEVER execute in user or AI bubbles');

  // Verify Gemini received AQ. key in header, userPersona, and pinned memory in systemInstruction
  const lastGemReq = geminiRequests.at(-1);
  assert.equal(lastGemReq.url.includes('AQ.AbTestKey123'), false, 'API key must not be in query string');
  assert.equal(lastGemReq.headers['x-goog-api-key'], 'AQ.AbTestKey123', 'API key must be in x-goog-api-key header');
  const sysText = lastGemReq.body?.systemInstruction?.parts?.[0]?.text || '';
  assert.ok(sysText.includes('Sam'), 'System prompt must include user persona name');
  assert.ok(sysText.includes('Quiet midnight traveler.'), 'System prompt must include user persona bio');
  assert.ok(sysText.includes('Лира') || sysText.includes('Lyra'), 'System prompt must name the character');

  // 5. Swipe regenerate excludes old AI message
  const countBeforeSwipe = geminiRequests.length;
  await page.locator('.chat-row').last().locator('.swipe-btn').nth(1).click();
  await page.waitForFunction(
    (prev) => [...document.querySelectorAll('.swipe-controls span')].at(-1)?.textContent === '2/2',
    countBeforeSwipe,
  );
  const swipeReqBody = JSON.stringify(geminiRequests.at(-1).body);
  assert.equal(swipeReqBody.includes('Reply #1'), false, 'Swipe regeneration must exclude the message being regenerated');

  // 6. Inline edit on swiped message persists across reload
  await page.locator('.chat-row').last().locator('.bubble-action-btn').first().click();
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

  // 8. Undo, Erase, Continue, and Reset Chat
  const countBeforeErase = await page.locator('.chat-row').count();
  await page.click('#erase-btn');
  assert.equal(await page.locator('.chat-row').count(), countBeforeErase - 1);

  await page.click('#undo-btn');
  assert.equal(await page.locator('.chat-row').count(), countBeforeErase - 2);

  const aiBeforeCont = await page.locator('.ai-bubble').count();
  const userBeforeCont = await page.locator('.user-bubble').count();
  await page.click('#continue-btn');
  await page.waitForFunction((prev) => document.querySelectorAll('.ai-bubble').length === prev + 1, aiBeforeCont);
  assert.equal(await page.locator('.user-bubble').count(), userBeforeCont, 'Continue must not add a visible user bubble');

  await page.click('#chat-menu-btn');
  await page.click('#dropdown-reset-btn');
  await page.waitForSelector('#confirm-dialog[open]');
  await page.click('#confirm-ok-btn');
  await page.waitForSelector('#confirm-dialog', { state: 'hidden' });
  await page.waitForFunction(() => document.querySelectorAll('.chat-row').length === 1);

  // 8c. Settings preview revert & no popstate race
  await page.click('#back-to-list-btn');
  await page.waitForSelector('#view-chat-list.active');
  await page.click('#main-settings-btn');
  await page.waitForSelector('#settings-modal.show');
  await page.locator('.settings-accordion-header').nth(0).click();
  await page.selectOption('#language-select', 'en');
  await page.locator('.settings-accordion-header').nth(1).click();
  await page.selectOption('#theme-select', 'crimson');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim()), '#110709');
  await page.click('#close-settings-modal');
  await page.waitForSelector('#settings-modal', { state: 'hidden' });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim()), '#f6f1e7');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'ru');

  await page.click('#fab-new-chat-btn');
  await page.waitForSelector('#scenario-modal.show');
  await page.waitForTimeout(250);
  assert.equal(await page.locator('#scenario-modal.show').count(), 1, 'Scenario modal must stay open (no popstate race)');

  // 9. AI Character Creator creates & opens character chat
  await page.fill('#ai-creator-title', 'The Witcher');
  await page.fill('#ai-creator-name', 'Geralt');
  await page.click('#ai-creator-submit-btn');
  await page.waitForSelector('#scenario-modal', { state: 'hidden' });
  await page.waitForSelector('#view-chat.active');
  assert.ok((await page.locator('#header-character-name').textContent())?.includes('Geralt'));
  assert.ok((await page.locator('.ai-bubble').first().textContent())?.includes('Geralt looks up'));

  // 10. Custom Character Creator + Backup import XSS sanitization + zero emojis
  await page.click('#back-to-list-btn');
  await page.click('#fab-new-chat-btn');
  await page.waitForSelector('#scenario-modal.show');
  await page.fill('#custom-char-name', 'Nora');
  await page.fill('#custom-char-tagline', 'Late-night barista');
  await page.fill('#custom-char-bio', 'Warm, observant, sarcastic.');
  await page.fill('#custom-char-greeting', '*Slides a mug toward {{user}}.* "Long night?"');
  await page.click('#start-custom-btn');
  await page.waitForSelector('#view-chat.active');
  assert.equal((await page.locator('#header-character-name').textContent())?.trim(), 'Nora');
  assert.equal((await page.locator('#header-character-sub').textContent())?.trim(), 'Late-night barista');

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
  assert.equal(await page.evaluate(() => Boolean(window.__xss)), false);
  await page.click('#close-settings-modal');

  // 10b. Native confirm dialog for deleting a chat
  const chatsBeforeDelete = await page.locator('#main-chats-list .chat-card-item').count();
  await page.locator('#main-chats-list .chat-card-item').first().locator('.chat-card-action-btn.delete').click();
  await page.waitForSelector('#confirm-dialog[open]');
  await page.click('#confirm-cancel-btn');
  await page.waitForSelector('#confirm-dialog', { state: 'hidden' });
  assert.equal(await page.locator('#main-chats-list .chat-card-item').count(), chatsBeforeDelete);

  await page.locator('#main-chats-list .chat-card-item').first().locator('.chat-card-action-btn.delete').click();
  await page.waitForSelector('#confirm-dialog[open]');
  await page.click('#confirm-ok-btn');
  await page.waitForSelector('#confirm-dialog', { state: 'hidden' });
  await page.waitForFunction(
    (expected) => document.querySelectorAll('#main-chats-list .chat-card-item').length === expected,
    chatsBeforeDelete - 1,
  );

  // 11. Mobile portrait & landscape layout checks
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
