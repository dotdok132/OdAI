/**
 * OdAI Application Entrypoint & Event Orchestrator.
 */
import { App as CapApp } from '@capacitor/app';
import { t } from './config.js';
import {
  handleAICharacterCreator,
  handleCAIUrlImport,
  handleCardFileImport,
} from './importer.js';
import { parseItemsFromAIText } from './prompts.js';
import {
  generateStoryReply,
  testAIConnection,
  validatePlayerAction,
} from './providers.js';
import { validateBackupPayload } from './security.js';
import {
  createChatSession,
  createScenarioChat,
  generateId,
  loadStateFromStorage,
  persistActiveChat,
  safeSetStorage,
  saveStateToStorage,
  state,
  syncActiveChatToState,
} from './state.js';
import {
  applyCustomThemeColors,
  applyI18n,
  applyTheme,
  closeDropdownMenu,
  closeModal,
  closeSidebarDrawer,
  closeTopModal,
  elements,
  handlePopState,
  hasOpenModal,
  openModal,
  openSidebarDrawer,
  populateGeminiModelOptions,
  renderChatsArchiveList,
  renderHeaderInfo,
  renderInventory,
  renderStoryFeed,
  setupTextareaFallbackResize,
  showToast,
  showView,
  syncSettingsFormFromState,
  updateContextSliderLabel,
  updateUIState,
} from './ui.js';

let deferredPwaPrompt = null;
let settingsSnapshot = null;

function restoreSettingsPreviewIfUnsaved() {
  if (!settingsSnapshot) return;
  state.language = settingsSnapshot.language;
  state.theme = settingsSnapshot.theme;
  state.customColors = { ...settingsSnapshot.customColors };
  settingsSnapshot = null;
  applyTheme(state.theme);
  applyI18n(state.language);
  refreshChatList();
}

function refreshFeed(animateLast = false) {
  renderStoryFeed({
    animateLast,
    onSwipeChange: (msgIndex, nextSwipeIndex) => {
      const msg = state.history[msgIndex];
      if (!msg || !Array.isArray(msg.swipes)) return;
      if (nextSwipeIndex < 0 || nextSwipeIndex >= msg.swipes.length) return;
      msg.swipeIndex = nextSwipeIndex;
      msg.text = msg.swipes[nextSwipeIndex];
      persistActiveChat();
      refreshFeed(false);
    },
    onSwipeRegenerate: (msgIndex) => handleSwipeRegenerate(msgIndex),
    onSaveEdit: (msgIndex, updatedText) => handleInlineMessageSave(msgIndex, updatedText),
  });
}

function refreshChatList() {
  renderChatsArchiveList({
    onSelectChat: (chatId) => switchChat(chatId),
  });
}

export function switchChat(chatId) {
  if (!state.chats.some((c) => c.id === chatId)) return;
  state.activeChatId = chatId;
  syncActiveChatToState();
  saveStateToStorage();
  renderHeaderInfo();
  renderInventory();
  refreshFeed(false);
  updateUIState();
  showView('view-chat');
}

function handleInlineMessageSave(msgIndex, updatedText) {
  const msg = state.history[msgIndex];
  if (!msg) return;
  const swipes = Array.isArray(msg.swipes) && msg.swipes.length ? msg.swipes : [msg.text];
  const swipeIndex = Math.max(0, Math.min(swipes.length - 1, Number(msg.swipeIndex) || 0));
  swipes[swipeIndex] = updatedText;
  msg.swipes = swipes;
  msg.swipeIndex = swipeIndex;
  msg.text = updatedText;
  persistActiveChat();
  refreshFeed(false);
}

async function handleSwipeRegenerate(msgIndex) {
  if (state.isGenerating) return;
  const msg = state.history[msgIndex];
  if (!msg || msg.type !== 'ai') return;

  state.isGenerating = true;
  updateUIState();
  refreshFeed(false);

  try {
    // Only pass context strictly BEFORE the message being regenerated
    const contextSlice = state.history.slice(0, msgIndex);
    const reply = await generateStoryReply(contextSlice);
    const swipes = Array.isArray(msg.swipes) && msg.swipes.length ? msg.swipes : [msg.text];
    swipes.push(reply);
    msg.swipes = swipes;
    msg.swipeIndex = swipes.length - 1;
    msg.text = reply;
    persistActiveChat();
  } catch (err) {
    showToast(`${t(state.language, 'apiErrorPrefix')}${err?.message || 'Error'}`, 'error');
  } finally {
    state.isGenerating = false;
    updateUIState();
    refreshFeed(false);
  }
}

async function handleSendAction(overrideText = null) {
  if (state.isGenerating) return;
  const rawInput = (overrideText !== null ? overrideText : (elements.promptInput?.value || '')).trim();
  if (!rawInput) return;

  state.isGenerating = true;
  updateUIState();

  try {
    if (overrideText === null) {
      const realism = await validatePlayerAction(rawInput);
      if (!realism.allowed) {
        showToast(`${t(state.language, 'realismBlockedPrefix')}${realism.reason || ''}`, 'error');
        state.isGenerating = false;
        updateUIState();
        return;
      }
      if (elements.promptInput) {
        elements.promptInput.value = '';
        elements.promptInput.style.height = '';
      }
    }

    const userMsg = {
      id: generateId('msg'),
      type: 'user',
      text: rawInput,
      swipes: [rawInput],
      swipeIndex: 0,
      timestamp: Date.now(),
    };
    state.history.push(userMsg);
    persistActiveChat();
    refreshFeed(false);

    const reply = await generateStoryReply();
    const aiMsg = {
      id: generateId('msg'),
      type: 'ai',
      text: reply,
      swipes: [reply],
      swipeIndex: 0,
      timestamp: Date.now(),
    };
    state.history.push(aiMsg);

    const loot = parseItemsFromAIText(reply, state.language);
    if (loot.length) {
      for (const item of loot) {
        if (!state.inventory.some((x) => x.toLowerCase() === item.toLowerCase())) {
          state.inventory.push(item);
          showToast(`${t(state.language, 'itemAddedPrefix')}${item}`, 'ok');
        }
      }
      renderInventory();
    }

    persistActiveChat();
    state.isGenerating = false;
    updateUIState();
    refreshFeed(true);
  } catch (err) {
    state.isGenerating = false;
    updateUIState();
    showToast(`${t(state.language, 'apiErrorPrefix')}${err?.message || 'Error'}`, 'error');
  }
}

function handleUndo() {
  if (state.isGenerating || !state.history.length) return;
  const last = state.history[state.history.length - 1];
  const prev = state.history.length >= 2 ? state.history[state.history.length - 2] : null;
  if (last.type === 'ai' && prev && prev.type === 'user') {
    state.history.pop();
  }
  const popped = state.history.pop();
  if (popped && popped.type === 'user' && elements.promptInput && !elements.promptInput.value.trim()) {
    elements.promptInput.value = popped.text;
  }
  persistActiveChat();
  refreshFeed(false);
  updateUIState();
}

async function handleContinue() {
  if (state.isGenerating) return;
  state.isGenerating = true;
  updateUIState();

  try {
    const contextWithCue = [
      ...state.history,
      { type: 'user', text: t(state.language, 'continuePrompt') },
    ];
    const reply = await generateStoryReply(contextWithCue);
    const aiMsg = {
      id: generateId('msg'),
      type: 'ai',
      text: reply,
      swipes: [reply],
      swipeIndex: 0,
      timestamp: Date.now(),
    };
    state.history.push(aiMsg);

    const loot = parseItemsFromAIText(reply, state.language);
    if (loot.length) {
      for (const item of loot) {
        if (!state.inventory.some((x) => x.toLowerCase() === item.toLowerCase())) {
          state.inventory.push(item);
          showToast(`${t(state.language, 'itemAddedPrefix')}${item}`, 'ok');
        }
      }
      renderInventory();
    }

    persistActiveChat();
    state.isGenerating = false;
    updateUIState();
    refreshFeed(true);
  } catch (err) {
    state.isGenerating = false;
    updateUIState();
    showToast(`${t(state.language, 'apiErrorPrefix')}${err?.message || 'Error'}`, 'error');
  }
}

async function handleRetry() {
  if (state.isGenerating || !state.history.length) return;
  const last = state.history[state.history.length - 1];
  const backup = last.type === 'ai' ? last : null;
  const contextSlice = backup ? state.history.slice(0, -1) : [...state.history];

  state.isGenerating = true;
  updateUIState();

  try {
    const reply = await generateStoryReply(contextSlice);
    if (backup) {
      const swipes = Array.isArray(backup.swipes) && backup.swipes.length ? backup.swipes : [backup.text];
      swipes.push(reply);
      backup.swipes = swipes;
      backup.swipeIndex = swipes.length - 1;
      backup.text = reply;
    } else {
      state.history.push({
        id: generateId('msg'),
        type: 'ai',
        text: reply,
        swipes: [reply],
        swipeIndex: 0,
        timestamp: Date.now(),
      });
    }
    persistActiveChat();
    state.isGenerating = false;
    updateUIState();
    refreshFeed(true);
  } catch (err) {
    // Original message and swipes remain intact on failure
    state.isGenerating = false;
    updateUIState();
    showToast(`${t(state.language, 'apiErrorPrefix')}${err?.message || 'Error'}`, 'error');
  }
}

function handleErase() {
  if (state.isGenerating || !state.history.length) return;
  state.history.pop();
  persistActiveChat();
  refreshFeed(false);
  updateUIState();
}

function exportBackupJson() {
  const payload = {
    version: '2.0.0',
    exportedAt: new Date().toISOString(),
    chats: state.chats,
    activeChatId: state.activeChatId,
    language: state.language,
    theme: state.theme,
  };
  downloadFile(
    `odai-backup-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(payload, null, 2),
    'application/json',
  );
}

function exportCurrentChatTxt() {
  const lines = state.history.map((m) => {
    const who = m.type === 'ai' ? t(state.language, 'masterName') : t(state.language, 'youName');
    return `[${who}]\n${m.text}\n`;
  });
  downloadFile(`odai-story-${new Date().toISOString().slice(0, 10)}.txt`, lines.join('\n'), 'text/plain;charset=utf-8');
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function saveSettingsFromForm() {
  const selectedProvider = document.querySelector('.accordion-item.active[data-provider]')?.dataset.provider || 'gemini';
  state.engineConfig = {
    ...state.engineConfig,
    mode: selectedProvider,
    geminiKey: (elements.geminiKeyInput?.value || '').trim(),
    geminiModel: elements.geminiModelSelect?.value || 'auto',
    openrouterKey: (elements.openrouterKeyInput?.value || '').trim(),
    openrouterModel: (elements.openrouterModelInput?.value || 'openrouter/free').trim(),
    serverUrl: (elements.serverUrlInput?.value || '').trim(),
    openaiBaseUrl: (elements.openaiBaseUrlInput?.value || '').trim(),
    apiKey: (elements.apiKeyInput?.value || '').trim(),
    openaiModel: (elements.openaiModelInput?.value || 'gpt-4o').trim(),
    groqKey: (elements.groqKeyInput?.value || '').trim(),
    groqModel: elements.groqModelSelect?.value || 'llama-3.3-70b-versatile',
    anthropicKey: (elements.anthropicKeyInput?.value || '').trim(),
    anthropicModel: elements.anthropicModelSelect?.value || 'claude-3-5-sonnet-20241022',
    temperature: Math.max(0.1, Math.min(1.5, Number(elements.tempSlider?.value) || 0.8)),
    contextLength: Math.max(4, Math.min(25, Math.round(Number(elements.contextSlider?.value) || 10))),
  };

  if (elements.languageSelect) {
    state.language = elements.languageSelect.value;
    safeSetStorage('odai_language', state.language);
  }
  if (elements.themeSelect) {
    state.theme = elements.themeSelect.value;
    safeSetStorage('odai_theme', state.theme);
  }
  state.customColors = {
    bgPrimary: elements.customColorBg?.value || state.customColors.bgPrimary,
    bgSurface: elements.customColorSurface?.value || state.customColors.bgSurface,
    accentPrimary: elements.customColorAccent?.value || state.customColors.accentPrimary,
    textPrimary: elements.customColorText?.value || state.customColors.textPrimary,
  };

  saveStateToStorage();
  applyTheme(state.theme);
  applyI18n(state.language);
  refreshChatList();
  refreshFeed(false);
  updateUIState();
  showToast(t(state.language, 'settingsSaved'), 'ok');
}

function getDraftConfigFromForm() {
  const selectedProvider = document.querySelector('.accordion-item.active[data-provider]')?.dataset.provider || state.engineConfig.mode;
  return {
    ...state.engineConfig,
    mode: selectedProvider,
    geminiKey: (elements.geminiKeyInput?.value || '').trim(),
    geminiModel: elements.geminiModelSelect?.value || 'auto',
    openrouterKey: (elements.openrouterKeyInput?.value || '').trim(),
    openrouterModel: (elements.openrouterModelInput?.value || 'openrouter/free').trim(),
    serverUrl: (elements.serverUrlInput?.value || '').trim(),
    openaiBaseUrl: (elements.openaiBaseUrlInput?.value || '').trim(),
    apiKey: (elements.apiKeyInput?.value || '').trim(),
    openaiModel: (elements.openaiModelInput?.value || 'gpt-4o').trim(),
    groqKey: (elements.groqKeyInput?.value || '').trim(),
    groqModel: elements.groqModelSelect?.value || 'llama-3.3-70b-versatile',
    anthropicKey: (elements.anthropicKeyInput?.value || '').trim(),
    anthropicModel: elements.anthropicModelSelect?.value || 'claude-3-5-sonnet-20241022',
  };
}

function setupEventListeners() {
  // Navigation & Settings open
  elements.mainSettingsBtn?.addEventListener('click', () => {
    settingsSnapshot = {
      language: state.language,
      theme: state.theme,
      customColors: { ...state.customColors },
    };
    syncSettingsFormFromState();
    openModal(elements.settingsModal);
  });

  elements.closeSettingsModal?.addEventListener('click', () => {
    restoreSettingsPreviewIfUnsaved();
    closeModal(elements.settingsModal);
  });

  elements.saveSettingsBtn?.addEventListener('click', () => {
    saveSettingsFromForm();
    settingsSnapshot = null;
    closeModal(elements.settingsModal);
  });

  elements.fabNewChatBtn?.addEventListener('click', () => openModal(elements.scenarioModal));
  elements.closeScenarioModal?.addEventListener('click', () => closeModal(elements.scenarioModal));

  elements.backToListBtn?.addEventListener('click', () => {
    refreshChatList();
    showView('view-chat-list');
  });

  // Close modal when clicking backdrop
  elements.scenarioModal?.addEventListener('click', (e) => {
    if (e.target === elements.scenarioModal) closeModal(elements.scenarioModal);
  });

  // Fullscreen toggle
  elements.fullscreenToggleBtn?.addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be unavailable in some webviews
    }
  });

  // Dropdown menu
  elements.chatMenuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = elements.chatDropdownMenu?.classList.toggle('show');
    elements.chatMenuBtn.setAttribute('aria-expanded', String(!!open));
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#chat-dropdown-menu') && !e.target.closest('#chat-menu-btn')) {
      closeDropdownMenu();
    }
  });

  elements.dropdownInventoryBtn?.addEventListener('click', () => {
    closeDropdownMenu();
    openSidebarDrawer();
  });

  const toggleCasual = () => {
    state.casualMode = !state.casualMode;
    saveStateToStorage();
    updateUIState();
  };
  elements.dropdownCasualToggle?.addEventListener('click', toggleCasual);
  elements.dropdownCasualToggle?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleCasual();
    }
  });

  const toggleRealism = () => {
    state.realismMode = !state.realismMode;
    saveStateToStorage();
    updateUIState();
  };
  elements.dropdownRealismToggle?.addEventListener('click', toggleRealism);
  elements.dropdownRealismToggle?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleRealism();
    }
  });

  elements.dropdownScenariosBtn?.addEventListener('click', () => {
    closeDropdownMenu();
    openModal(elements.scenarioModal);
  });

  elements.dropdownBehaviorSelect?.addEventListener('change', (e) => {
    state.behaviorPreset = e.target.value;
    safeSetStorage('odai_behavior_preset', state.behaviorPreset);
    saveStateToStorage();
  });

  // Sidebar Drawer
  elements.sidebarBackdrop?.addEventListener('click', closeSidebarDrawer);
  elements.closeDrawerBtn?.addEventListener('click', closeSidebarDrawer);

  // Inventory (delegated — zero inline onclick handlers)
  elements.inventoryList?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-index]');
    if (!btn) return;
    const idx = parseInt(btn.dataset.removeIndex, 10);
    if (!Number.isNaN(idx) && idx >= 0 && idx < state.inventory.length) {
      state.inventory.splice(idx, 1);
      persistActiveChat();
      renderInventory();
    }
  });

  const addInventoryItem = () => {
    const val = (elements.newItemInput?.value || '').trim();
    if (!val) return;
    state.inventory.push(val);
    if (elements.newItemInput) elements.newItemInput.value = '';
    persistActiveChat();
    renderInventory();
  };
  elements.addItemBtn?.addEventListener('click', addInventoryItem);
  elements.newItemInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return;
      addInventoryItem();
    }
  });

  // Memory & Author Note
  elements.memoryInput?.addEventListener('input', () => {
    state.memory = elements.memoryInput.value;
    persistActiveChat();
  });
  elements.authorNoteInput?.addEventListener('input', () => {
    state.authorNote = elements.authorNoteInput.value;
    persistActiveChat();
  });

  // Chat submit (IME-safe Enter)
  elements.chatInputForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleSendAction();
  });
  elements.promptInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return;
      elements.chatInputForm?.requestSubmit();
    }
  });

  // Story toolbar
  elements.continueBtn?.addEventListener('click', handleContinue);
  elements.undoBtn?.addEventListener('click', handleUndo);
  elements.retryBtn?.addEventListener('click', handleRetry);
  elements.eraseBtn?.addEventListener('click', handleErase);

  // Scenario cards (single listener via direct binding — no double chat creation!)
  document.querySelectorAll('.scenario-card[data-scenario]').forEach((card) => {
    card.addEventListener('click', () => {
      const key = card.dataset.scenario;
      const chat = createScenarioChat(key, state.language);
      closeModal(elements.scenarioModal);
      refreshChatList();
      switchChat(chat.id);
    });
  });

  // Custom starting prompt
  elements.startCustomBtn?.addEventListener('click', () => {
    const prompt = (elements.customPromptInput?.value || '').trim();
    if (!prompt) return;
    const chat = createChatSession({
      title: t(state.language, 'customWorldTitle'),
      scenarioKey: 'custom',
      greeting: prompt,
      inventory: [],
      memory: '',
      authorNote: '',
    });
    if (elements.customPromptInput) elements.customPromptInput.value = '';
    closeModal(elements.scenarioModal);
    refreshChatList();
    switchChat(chat.id);
  });

  // AI Character Creator
  elements.aiCreatorSubmitBtn?.addEventListener('click', () => {
    handleAICharacterCreator({
      titleInput: elements.aiCreatorTitle,
      nameInput: elements.aiCreatorName,
      situationInput: elements.aiCreatorSituation,
      statusEl: elements.aiCreatorStatus,
      submitBtn: elements.aiCreatorSubmitBtn,
      onCreated: (chat) => {
        closeModal(elements.scenarioModal);
        refreshChatList();
        switchChat(chat.id);
      },
    });
  });

  // Character.AI URL & Card import
  elements.caiImportBtn?.addEventListener('click', () => {
    handleCAIUrlImport(elements.caiImportInput?.value, elements.caiImportStatus, (chat) => {
      if (elements.caiImportInput) elements.caiImportInput.value = '';
      closeModal(elements.scenarioModal);
      refreshChatList();
      switchChat(chat.id);
    });
  });
  elements.caiFileBtn?.addEventListener('click', () => elements.caiFileInput?.click());
  elements.caiFileInput?.addEventListener('change', () => {
    handleCardFileImport(elements.caiFileInput, elements.caiImportStatus, (chat) => {
      closeModal(elements.scenarioModal);
      refreshChatList();
      switchChat(chat.id);
    });
  });

  // Settings general accordions (Language, Theme, Backup)
  document.querySelectorAll('.settings-accordion-header').forEach((header) => {
    header.addEventListener('click', () => {
      const item = header.closest('.settings-accordion-item');
      if (!item) return;
      const isOpen = item.classList.toggle('open');
      header.setAttribute('aria-expanded', String(isOpen));
    });
  });

  // Provider accordions
  document.querySelectorAll('.accordion-item[data-provider] .accordion-header').forEach((header) => {
    header.addEventListener('click', () => {
      const target = header.closest('.accordion-item');
      if (!target) return;
      document.querySelectorAll('.accordion-item[data-provider]').forEach((item) => {
        const active = item === target;
        item.classList.toggle('active', active);
        item.querySelector('.accordion-header')?.setAttribute('aria-expanded', String(active));
      });
    });
  });

  // Password visibility toggles
  document.querySelectorAll('.toggle-pass-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = btn.previousElementSibling;
      if (input && input.tagName === 'INPUT') {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-pressed', String(show));
        const useEl = btn.querySelector('use');
        if (useEl) useEl.setAttribute('href', show ? '#icon-eye-off' : '#icon-eye');
      }
    });
  });

  // Instant language & theme preview in settings
  elements.languageSelect?.addEventListener('change', (e) => {
    state.language = e.target.value;
    applyI18n(state.language);
    refreshChatList();
  });

  elements.themeSelect?.addEventListener('change', (e) => {
    const theme = e.target.value;
    state.theme = theme;
    if (elements.customThemeBox) {
      elements.customThemeBox.style.display = theme === 'custom' ? 'flex' : 'none';
    }
    applyTheme(theme);
  });

  const onCustomColorChange = () => {
    state.customColors = {
      bgPrimary: elements.customColorBg?.value || '#111110',
      bgSurface: elements.customColorSurface?.value || '#181715',
      accentPrimary: elements.customColorAccent?.value || '#d48453',
      textPrimary: elements.customColorText?.value || '#ece8df',
    };
    if (state.theme === 'custom') applyCustomThemeColors();
  };
  [elements.customColorBg, elements.customColorSurface, elements.customColorAccent, elements.customColorText]
    .filter(Boolean)
    .forEach((el) => el.addEventListener('input', onCustomColorChange));

  // OpenRouter preset selector sync
  elements.openrouterPresetSelect?.addEventListener('change', (e) => {
    if (e.target.value !== 'custom' && elements.openrouterModelInput) {
      elements.openrouterModelInput.value = e.target.value;
    }
  });
  elements.openrouterModelInput?.addEventListener('input', () => {
    if (!elements.openrouterPresetSelect) return;
    const val = elements.openrouterModelInput.value.trim();
    const hasMatch = [...elements.openrouterPresetSelect.options].some((o) => o.value === val && o.value !== 'custom');
    elements.openrouterPresetSelect.value = hasMatch ? val : 'custom';
  });

  // Sliders
  elements.tempSlider?.addEventListener('input', () => {
    if (elements.tempVal) elements.tempVal.textContent = elements.tempSlider.value;
  });
  elements.contextSlider?.addEventListener('input', updateContextSliderLabel);

  // Test Connection
  elements.testConnectionBtn?.addEventListener('click', async () => {
    const badge = elements.connectionStatusBadge;
    if (!badge) return;
    badge.className = 'connection-status-badge loading';
    badge.textContent = t(state.language, 'testingConnection');
    elements.testConnectionBtn.disabled = true;

    const result = await testAIConnection(getDraftConfigFromForm());
    elements.testConnectionBtn.disabled = false;
    badge.className = `connection-status-badge ${result.ok ? 'ok' : 'error'}`;
    badge.textContent = result.message || t(state.language, result.ok ? 'connectionOk' : 'connectionFailed');
    if (result.ok && Array.isArray(result.models) && result.models.length) {
      populateGeminiModelOptions(result.models);
    }
  });

  // Backup Export & Import
  elements.exportJsonBtn?.addEventListener('click', exportBackupJson);
  elements.exportTxtBtn?.addEventListener('click', exportCurrentChatTxt);
  elements.importBackupBtn?.addEventListener('click', () => elements.importBackupFile?.click());
  elements.importBackupFile?.addEventListener('change', () => {
    const file = elements.importBackupFile.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const validated = validateBackupPayload(parsed);
        if (!validated.valid) {
          throw new Error(validated.error);
        }
        state.chats = validated.chats;
        state.activeChatId =
          validated.chats.some((c) => c.id === validated.activeChatId)
            ? validated.activeChatId
            : validated.chats[0]?.id || null;
        if (validated.language) state.language = validated.language;
        if (validated.theme) state.theme = validated.theme;
        syncActiveChatToState();
        saveStateToStorage();
        applyTheme(state.theme);
        applyI18n(state.language);
        renderHeaderInfo();
        renderInventory();
        refreshChatList();
        refreshFeed(false);
        updateUIState();
        showToast(t(state.language, 'backupImported'), 'ok');
      } catch {
        showToast(t(state.language, 'backupInvalid'), 'error');
      } finally {
        elements.importBackupFile.value = '';
      }
    };
    reader.readAsText(file);
  });

  // Browser back / Escape key
  window.addEventListener('popstate', () => {
    const settingsWasOpen = Boolean(elements.settingsModal?.classList.contains('show'));
    const closed = handlePopState();
    if (closed && settingsWasOpen && !elements.settingsModal?.classList.contains('show')) {
      restoreSettingsPreviewIfUnsaved();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (elements.chatDropdownMenu?.classList.contains('show')) {
        closeDropdownMenu();
      } else if (hasOpenModal()) {
        const settingsWasOpen = Boolean(elements.settingsModal?.classList.contains('show'));
        const closed = closeTopModal(false);
        if (closed && settingsWasOpen && !elements.settingsModal?.classList.contains('show')) {
          restoreSettingsPreviewIfUnsaved();
        }
      } else if (!elements.sidebarDrawer?.classList.contains('collapsed')) {
        closeSidebarDrawer();
      }
    }
  });

  // PWA install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (elements.pwaInstallBtn) elements.pwaInstallBtn.style.display = 'flex';
  });
  elements.pwaInstallBtn?.addEventListener('click', async () => {
    if (!deferredPwaPrompt) return;
    closeDropdownMenu();
    deferredPwaPrompt.prompt();
    await deferredPwaPrompt.userChoice;
    deferredPwaPrompt = null;
    if (elements.pwaInstallBtn) elements.pwaInstallBtn.style.display = 'none';
  });

  // Capacitor hardware back button (Android)
  try {
    CapApp.addListener('backButton', () => {
      if (hasOpenModal()) {
        closeTopModal(false);
      } else if (!elements.sidebarDrawer?.classList.contains('collapsed')) {
        closeSidebarDrawer();
      } else if (elements.viewChat?.classList.contains('active')) {
        refreshChatList();
        showView('view-chat-list');
      } else {
        CapApp.exitApp();
      }
    });
  } catch {
    // Running in regular web browser
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function init() {
  loadStateFromStorage();
  applyTheme(state.theme);
  applyI18n(state.language);
  setupTextareaFallbackResize();
  setupEventListeners();
  renderHeaderInfo();
  renderInventory();
  refreshChatList();
  refreshFeed(false);
  updateUIState();
  showView('view-chat-list');
  registerServiceWorker();
}

init();
