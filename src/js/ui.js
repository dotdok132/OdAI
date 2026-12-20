/**
 * OdAI UI Layer: DOM cache, Theme Engine, i18n, Safe Rendering, Modals, Character/Persona Drawer, Typewriter.
 */
import { THEME_PRESETS, t } from './config.js';
import { interpolateRoleplayTemplate } from './prompts.js';
import { sanitizeImageUrl, sanitizeMarkdown } from './security.js';
import {
  deleteChatSession,
  getActiveChat,
  getEffectiveUserName,
  renameChatSession,
  state,
} from './state.js';

export const elements = {
  viewChatList: document.getElementById('view-chat-list'),
  viewChat: document.getElementById('view-chat'),
  mainSettingsBtn: document.getElementById('main-settings-btn'),
  mainChatsList: document.getElementById('main-chats-list'),
  fabNewChatBtn: document.getElementById('fab-new-chat-btn'),
  backToListBtn: document.getElementById('back-to-list-btn'),
  fullscreenToggleBtn: document.getElementById('fullscreen-toggle-btn'),
  chatMenuBtn: document.getElementById('chat-menu-btn'),
  chatDropdownMenu: document.getElementById('chat-dropdown-menu'),
  dropdownCharacterBtn: document.getElementById('dropdown-character-btn'),
  dropdownPersonaBtn: document.getElementById('dropdown-persona-btn'),
  dropdownScenariosBtn: document.getElementById('dropdown-scenarios-btn'),
  dropdownResetBtn: document.getElementById('dropdown-reset-btn'),
  dropdownBehaviorSelect: document.getElementById('dropdown-behavior-select'),
  pwaInstallBtn: document.getElementById('pwa-install-btn'),

  headerAvatarImg: document.getElementById('header-avatar-img'),
  headerCharacterName: document.getElementById('header-character-name'),
  headerCharacterSub: document.getElementById('header-character-sub'),

  sidebarBackdrop: document.getElementById('sidebar-backdrop'),
  sidebarDrawer: document.getElementById('sidebar-drawer'),
  closeDrawerBtn: document.getElementById('close-drawer-btn'),
  personaSection: document.getElementById('persona-section'),
  personaNameInput: document.getElementById('persona-name-input'),
  personaBioInput: document.getElementById('persona-bio-input'),
  characterSection: document.getElementById('character-section'),
  charTaglineInput: document.getElementById('char-tagline-input'),
  memoryInput: document.getElementById('memory-input'),
  authorNoteInput: document.getElementById('author-note-input'),
  pinnedList: document.getElementById('pinned-list'),

  storyFeed: document.getElementById('story-feed'),
  typingIndicator: document.getElementById('typing-indicator'),
  typingStatusText: document.getElementById('typing-status-text'),
  continueBtn: document.getElementById('continue-btn'),
  undoBtn: document.getElementById('undo-btn'),
  retryBtn: document.getElementById('retry-btn'),
  eraseBtn: document.getElementById('erase-btn'),
  chatInputForm: document.getElementById('chat-input-form'),
  promptInput: document.getElementById('prompt-input'),
  sendBtn: document.getElementById('send-btn'),

  scenarioModal: document.getElementById('scenario-modal'),
  closeScenarioModal: document.getElementById('close-scenario-modal'),
  customCharName: document.getElementById('custom-char-name'),
  customCharTagline: document.getElementById('custom-char-tagline'),
  customCharAvatar: document.getElementById('custom-char-avatar'),
  customCharAvatarFile: document.getElementById('custom-char-avatar-file'),
  customCharAvatarBtn: document.getElementById('custom-char-avatar-btn'),
  customCharBio: document.getElementById('custom-char-bio'),
  customCharGreeting: document.getElementById('custom-char-greeting'),
  startCustomBtn: document.getElementById('start-custom-btn'),
  aiCreatorTitle: document.getElementById('ai-creator-title'),
  aiCreatorName: document.getElementById('ai-creator-name'),
  aiCreatorSituation: document.getElementById('ai-creator-situation'),
  aiCreatorSubmitBtn: document.getElementById('ai-creator-submit-btn'),
  aiCreatorStatus: document.getElementById('ai-creator-status'),
  caiImportInput: document.getElementById('cai-import-input'),
  caiImportBtn: document.getElementById('cai-import-btn'),
  caiFileInput: document.getElementById('cai-file-input'),
  caiFileBtn: document.getElementById('cai-file-btn'),
  caiImportStatus: document.getElementById('cai-import-status'),

  settingsModal: document.getElementById('settings-modal'),
  closeSettingsModal: document.getElementById('close-settings-modal'),
  saveSettingsBtn: document.getElementById('save-settings-btn'),
  languageSelect: document.getElementById('language-select'),
  themeSelect: document.getElementById('theme-select'),
  customThemeBox: document.getElementById('custom-theme-box'),
  customColorBg: document.getElementById('custom-color-bg'),
  customColorSurface: document.getElementById('custom-color-surface'),
  customColorAccent: document.getElementById('custom-color-accent'),
  customColorText: document.getElementById('custom-color-text'),
  exportJsonBtn: document.getElementById('export-json-btn'),
  exportTxtBtn: document.getElementById('export-txt-btn'),
  importBackupFile: document.getElementById('import-backup-file'),
  importBackupBtn: document.getElementById('import-backup-btn'),

  geminiKeyInput: document.getElementById('gemini-key-input'),
  geminiModelSelect: document.getElementById('gemini-model-select'),
  openrouterKeyInput: document.getElementById('openrouter-key-input'),
  openrouterPresetSelect: document.getElementById('openrouter-preset-select'),
  openrouterModelInput: document.getElementById('openrouter-model-input'),
  serverUrlInput: document.getElementById('server-url-input'),
  openaiBaseUrlInput: document.getElementById('openai-baseurl-input'),
  apiKeyInput: document.getElementById('api-key-input'),
  openaiModelInput: document.getElementById('openai-model-input'),
  groqKeyInput: document.getElementById('groq-key-input'),
  groqModelSelect: document.getElementById('groq-model-select'),
  anthropicKeyInput: document.getElementById('anthropic-key-input'),
  anthropicModelSelect: document.getElementById('anthropic-model-select'),

  tempSlider: document.getElementById('temp-slider'),
  tempVal: document.getElementById('temp-val'),
  contextSlider: document.getElementById('context-slider'),
  contextVal: document.getElementById('context-val'),
  testConnectionBtn: document.getElementById('test-connection-btn'),
  connectionStatusBadge: document.getElementById('connection-status-badge'),

  confirmDialog: document.getElementById('confirm-dialog'),
  confirmDialogTitle: document.getElementById('confirm-dialog-title'),
  confirmDialogDesc: document.getElementById('confirm-dialog-desc'),
  confirmOkBtn: document.getElementById('confirm-ok-btn'),
  confirmCancelBtn: document.getElementById('confirm-cancel-btn'),
};

function createSvgIcon(symbolId, size = 15) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${symbolId}`);
  svg.appendChild(use);
  return svg;
}

if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) dialog.close(); });
  }
}

export function showConfirmDialog({ title, description = '', confirmLabel = '' } = {}) {
  const dialog = elements.confirmDialog;
  if (!dialog || typeof dialog.showModal !== 'function') {
    return Promise.resolve(false);
  }
  if (elements.confirmDialogTitle) {
    elements.confirmDialogTitle.textContent = title || '';
  }
  if (elements.confirmDialogDesc) {
    elements.confirmDialogDesc.textContent = description || '';
    elements.confirmDialogDesc.style.display = description ? 'block' : 'none';
  }
  if (elements.confirmOkBtn) {
    elements.confirmOkBtn.textContent = confirmLabel || t(state.language, 'deleteBtn');
  }
  if (elements.confirmCancelBtn) {
    elements.confirmCancelBtn.textContent = t(state.language, 'cancelBtn');
  }

  return new Promise((resolve) => {
    const onClose = () => {
      const confirmed = dialog.returnValue === 'confirm';
      dialog.returnValue = '';
      resolve(confirmed);
    };
    dialog.addEventListener('close', onClose, { once: true });
    dialog.showModal();
  });
}

let activeTypewriterTimer = null;
let toastTimer = null;
let modalStackDepth = 0;
let suppressPopStateCount = 0;

export function showToast(message, kind = '') {
  const existing = document.querySelector('.toast-banner');
  if (existing) existing.remove();
  if (toastTimer) clearTimeout(toastTimer);

  const el = document.createElement('div');
  el.className = `toast-banner${kind ? ` ${kind}` : ''}`;
  el.setAttribute('role', 'status');
  el.textContent = message;
  document.body.appendChild(el);
  toastTimer = setTimeout(() => el.remove(), 3200);
}

export function lightenDarkenColor(hex, amount) {
  let clean = String(hex || '').replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean.split('').map((c) => c + c).join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#18181e';

  const r = Math.max(0, Math.min(255, parseInt(clean.slice(0, 2), 16) + amount));
  const g = Math.max(0, Math.min(255, parseInt(clean.slice(2, 4), 16) + amount));
  const b = Math.max(0, Math.min(255, parseInt(clean.slice(4, 6), 16) + amount));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function isLightColor(hex) {
  let clean = String(hex || '').replace('#', '').trim();
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 155;
}

export function applyTheme(themeName = state.theme) {
  const root = document.documentElement;
  if (themeName === 'custom') {
    applyCustomThemeColors();
    return;
  }
  const preset = THEME_PRESETS[themeName] || THEME_PRESETS.dark;
  root.style.setProperty('--bg-primary', preset.bgPrimary);
  root.style.setProperty('--bg-surface', preset.bgSurface);
  root.style.setProperty('--bg-card', preset.bgCard);
  root.style.setProperty('--bg-elevated', preset.bgElevated);
  root.style.setProperty('--bg-input', preset.bgInput);
  root.style.setProperty('--border-subtle', preset.borderSubtle);
  root.style.setProperty('--text-primary', preset.textPrimary);
  root.style.setProperty('--text-secondary', preset.textSecondary);
  root.style.setProperty('--text-muted', preset.textMuted);
  root.style.setProperty('--text-on-accent', preset.textOnAccent);
  root.style.setProperty('--accent-primary', preset.accentPrimary);
  root.style.setProperty('--accent-secondary', preset.accentSecondary);
  root.style.setProperty('--accent-glow', `${preset.accentPrimary}29`);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', preset.bgPrimary);
}

export function applyCustomThemeColors(colors = state.customColors) {
  const root = document.documentElement;
  const bg = colors.bgPrimary || '#111110';
  const surface = colors.bgSurface || '#181715';
  const accent = colors.accentPrimary || '#d48453';
  const text = colors.textPrimary || '#ece8df';
  const light = isLightColor(bg);

  root.style.setProperty('--bg-primary', bg);
  root.style.setProperty('--bg-surface', surface);
  root.style.setProperty('--bg-card', lightenDarkenColor(surface, light ? -8 : 8));
  root.style.setProperty('--bg-elevated', lightenDarkenColor(surface, light ? -16 : 16));
  root.style.setProperty('--bg-input', lightenDarkenColor(bg, light ? 8 : 6));
  root.style.setProperty('--border-subtle', light ? 'rgba(0, 0, 0, 0.14)' : 'rgba(255, 255, 255, 0.12)');
  root.style.setProperty('--text-primary', text);
  root.style.setProperty('--text-secondary', text);
  root.style.setProperty('--text-muted', light ? '#57534e' : '#a1a1aa');
  root.style.setProperty('--text-on-accent', isLightColor(accent) ? '#111827' : '#ffffff');
  root.style.setProperty('--accent-primary', accent);
  root.style.setProperty('--accent-secondary', lightenDarkenColor(accent, light ? -14 : 20));
  root.style.setProperty('--accent-glow', `${accent}29`);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
}

function resolveDisplayPlaceholders(rawText) {
  const active = getActiveChat();
  return interpolateRoleplayTemplate(
    rawText,
    active?.title || t(state.language, 'masterName'),
    state.userPersona.name.trim(),
  );
}

export function applyI18n(lang = state.language) {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(lang, key, el.textContent);
  });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
    const key = el.getAttribute('data-i18n-ph');
    if (key) {
      el.setAttribute('placeholder', resolveDisplayPlaceholders(t(lang, key, el.getAttribute('placeholder') || '')));
    }
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const key = el.getAttribute('data-i18n-title');
    if (key) el.setAttribute('title', t(lang, key, el.getAttribute('title') || ''));
  });
  updateContextSliderLabel();
  renderHeaderInfo();
}

export function updateContextSliderLabel() {
  if (elements.contextVal && elements.contextSlider) {
    elements.contextVal.textContent = `${elements.contextSlider.value} ${t(state.language, 'msgsSuffix')}`;
  }
}

export function closeSidebarDrawer() {
  elements.sidebarDrawer?.classList.add('collapsed');
  elements.sidebarBackdrop?.classList.remove('show');
}

export function openSidebarDrawer(focusTarget = null) {
  elements.sidebarDrawer?.classList.remove('collapsed');
  if (window.innerWidth <= 768) {
    elements.sidebarBackdrop?.classList.add('show');
  }
  if (focusTarget === 'persona' && elements.personaNameInput) {
    elements.personaSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => elements.personaNameInput?.focus(), 60);
  } else if (focusTarget === 'character' && elements.charTaglineInput) {
    elements.characterSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => elements.charTaglineInput?.focus(), 60);
  }
}

export function closeDropdownMenu() {
  elements.chatDropdownMenu?.classList.remove('show');
  elements.chatMenuBtn?.setAttribute('aria-expanded', 'false');
}

export function showView(viewId) {
  closeDropdownMenu();
  if (elements.viewChatList) {
    elements.viewChatList.classList.toggle('active', viewId === 'view-chat-list');
  }
  if (elements.viewChat) {
    elements.viewChat.classList.toggle('active', viewId === 'view-chat');
  }
  if (viewId === 'view-chat-list') {
    cancelActiveTypewriter();
    closeSidebarDrawer();
  }
}

export function openModal(modalEl) {
  if (!modalEl || modalEl.classList.contains('show')) return;
  modalEl.classList.add('show');
  modalStackDepth += 1;
  try {
    history.pushState({ odaiModal: modalEl.id }, '');
  } catch {
    // Ignore history API restrictions
  }
}

export function closeModal(modalEl, fromPopState = false) {
  if (!modalEl || !modalEl.classList.contains('show')) return;
  modalEl.classList.remove('show');
  if (modalStackDepth > 0) {
    modalStackDepth -= 1;
    if (!fromPopState) {
      suppressPopStateCount += 1;
      try {
        history.back();
      } catch {
        suppressPopStateCount = Math.max(0, suppressPopStateCount - 1);
      }
    }
  }
}

export function handlePopState() {
  if (suppressPopStateCount > 0) {
    suppressPopStateCount -= 1;
    return false;
  }
  return closeTopModal(true);
}

export function hasOpenModal() {
  return Boolean(
    elements.scenarioModal?.classList.contains('show') ||
    elements.settingsModal?.classList.contains('show'),
  );
}

export function closeTopModal(fromPopState = false) {
  if (elements.settingsModal?.classList.contains('show')) {
    closeModal(elements.settingsModal, fromPopState);
    return true;
  }
  if (elements.scenarioModal?.classList.contains('show')) {
    closeModal(elements.scenarioModal, fromPopState);
    return true;
  }
  return false;
}

export function renderHeaderInfo() {
  const active = getActiveChat();
  const name = active?.title || t(state.language, 'masterName');
  if (elements.headerCharacterName) {
    elements.headerCharacterName.textContent = name;
  }
  if (elements.headerCharacterSub) {
    elements.headerCharacterSub.textContent = active?.tagline || t(state.language, 'interactiveDM');
  }
  if (elements.promptInput) {
    elements.promptInput.setAttribute(
      'placeholder',
      interpolateRoleplayTemplate(t(state.language, 'inputPlaceholder'), name, getEffectiveUserName()),
    );
  }
  if (elements.headerAvatarImg) {
    elements.headerAvatarImg.textContent = '';
    const safeUrl = sanitizeImageUrl(active?.avatarUrl || '');
    if (safeUrl) {
      const img = document.createElement('img');
      img.src = safeUrl;
      img.alt = name;
      img.onerror = () => {
        elements.headerAvatarImg.textContent = getInitials(name);
      };
      elements.headerAvatarImg.appendChild(img);
    } else {
      elements.headerAvatarImg.textContent = getInitials(name);
    }
  }
}

function getInitials(title) {
  const clean = String(title || 'AI').trim();
  if (!clean) return 'AI';
  return clean.slice(0, 2).toUpperCase();
}

export function cancelActiveTypewriter() {
  if (activeTypewriterTimer !== null) {
    clearInterval(activeTypewriterTimer);
    activeTypewriterTimer = null;
  }
}

export function renderChatsArchiveList({ onSelectChat } = {}) {
  const container = elements.mainChatsList;
  if (!container) return;

  if (container.querySelector('.chat-card-rename-input')) return;

  container.textContent = '';
  const sorted = [...state.chats].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  if (!sorted.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-chats-state';
    const h2 = document.createElement('h2');
    h2.textContent = t(state.language, 'noChatsTitle');
    const p = document.createElement('p');
    p.textContent = t(state.language, 'noChatsSub');
    empty.append(h2, p);
    container.appendChild(empty);
    return;
  }

  for (const chat of sorted) {
    const card = document.createElement('div');
    card.className = `chat-card-item${chat.id === state.activeChatId ? ' active' : ''}`;
    card.dataset.chatId = chat.id;
    card.tabIndex = 0;

    const avatar = document.createElement('div');
    avatar.className = 'chat-card-avatar';
    const safeUrl = sanitizeImageUrl(chat.avatarUrl || '');
    if (safeUrl) {
      const img = document.createElement('img');
      img.src = safeUrl;
      img.alt = chat.title;
      img.onerror = () => {
        avatar.textContent = getInitials(chat.title);
      };
      avatar.appendChild(img);
    } else {
      avatar.textContent = getInitials(chat.title);
    }

    const body = document.createElement('div');
    body.className = 'chat-card-body';

    const titleRow = document.createElement('div');
    titleRow.className = 'chat-card-title-row';

    const titleEl = document.createElement('div');
    titleEl.className = 'chat-card-title';
    titleEl.textContent = chat.title;

    const metaEl = document.createElement('div');
    metaEl.className = 'chat-card-meta';
    metaEl.textContent = `${(chat.history || []).length} ${t(state.language, 'msgsSuffix')}`;
    titleRow.append(titleEl, metaEl);

    const preview = document.createElement('div');
    preview.className = 'chat-card-preview';
    const lastMsg = chat.history?.[chat.history.length - 1];
    preview.textContent = chat.tagline
      ? chat.tagline
      : (lastMsg ? lastMsg.text.replace(/\*/g, '').slice(0, 100) : '');

    body.append(titleRow, preview);

    const actions = document.createElement('div');
    actions.className = 'chat-card-actions';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'chat-card-action-btn';
    renameBtn.title = t(state.language, 'renameTitle');
    renameBtn.setAttribute('aria-label', t(state.language, 'renameTitle'));
    renameBtn.appendChild(createSvgIcon('icon-edit', 14));
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startInlineChatRename(titleEl, chat, onSelectChat);
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'chat-card-action-btn delete';
    deleteBtn.title = t(state.language, 'deleteTitle');
    deleteBtn.setAttribute('aria-label', t(state.language, 'deleteTitle'));
    deleteBtn.appendChild(createSvgIcon('icon-trash', 14));
    deleteBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const confirmed = await showConfirmDialog({
        title: t(state.language, 'confirmDeleteChat'),
        description: chat.title,
      });
      if (confirmed) {
        deleteChatSession(chat.id);
        renderChatsArchiveList({ onSelectChat });
        renderHeaderInfo();
      }
    });

    actions.append(renameBtn, deleteBtn);
    card.append(avatar, body, actions);

    const activate = () => {
      if (card.querySelector('.chat-card-rename-input')) return;
      if (onSelectChat) onSelectChat(chat.id);
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === card) {
        e.preventDefault();
        activate();
      }
    });

    container.appendChild(card);
  }
}

function startInlineChatRename(titleEl, chat, onSelectChat) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'chat-card-rename-input';
  input.value = chat.title;
  titleEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;
    if (save && input.value.trim()) {
      renameChatSession(chat.id, input.value.trim());
    }
    renderChatsArchiveList({ onSelectChat });
    renderHeaderInfo();
  };

  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return;
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
}

export function renderPinnedMemories(onUnpin) {
  const list = elements.pinnedList;
  if (!list) return;
  list.textContent = '';

  const pinnedEntries = state.history
    .map((msg, idx) => ({ msg, idx }))
    .filter(({ msg }) => msg && msg.pinned);

  if (!pinnedEntries.length) {
    const empty = document.createElement('li');
    empty.className = 'inventory-item-empty';
    empty.textContent = t(state.language, 'noPinnedMemories');
    list.appendChild(empty);
    return;
  }

  for (const { msg, idx } of pinnedEntries) {
    const li = document.createElement('li');
    li.className = 'inventory-item';

    const textSpan = document.createElement('span');
    textSpan.className = 'pinned-item-text';
    textSpan.textContent = msg.text.replace(/\*/g, '');

    const unpinBtn = document.createElement('button');
    unpinBtn.type = 'button';
    unpinBtn.className = 'inventory-remove-btn';
    unpinBtn.title = t(state.language, 'unpinBtn');
    unpinBtn.setAttribute('aria-label', t(state.language, 'unpinBtn'));
    unpinBtn.textContent = '×';
    unpinBtn.addEventListener('click', () => {
      if (onUnpin) onUnpin(idx);
    });

    li.append(textSpan, unpinBtn);
    list.appendChild(li);
  }
}

export function syncDrawerFromState(onUnpin) {
  if (elements.personaNameInput && document.activeElement !== elements.personaNameInput) {
    elements.personaNameInput.value = state.userPersona.name || '';
  }
  if (elements.personaBioInput && document.activeElement !== elements.personaBioInput) {
    elements.personaBioInput.value = state.userPersona.description || '';
  }
  if (elements.charTaglineInput && document.activeElement !== elements.charTaglineInput) {
    elements.charTaglineInput.value = state.tagline || '';
  }
  if (elements.memoryInput && document.activeElement !== elements.memoryInput) {
    elements.memoryInput.value = state.memory || '';
  }
  if (elements.authorNoteInput && document.activeElement !== elements.authorNoteInput) {
    elements.authorNoteInput.value = state.authorNote || '';
  }
  renderPinnedMemories(onUnpin);
}

export function renderStoryFeed({
  animateLast = false,
  onSwipeChange,
  onSwipeRegenerate,
  onSaveEdit,
  onTogglePin,
} = {}) {
  cancelActiveTypewriter();
  const feed = elements.storyFeed;
  if (!feed) return;
  feed.textContent = '';

  const activeChat = getActiveChat();
  const safeAvatarUrl = sanitizeImageUrl(activeChat?.avatarUrl || '');
  const charDisplayName = activeChat?.title || t(state.language, 'masterName');
  const userDisplayName = getEffectiveUserName();

  state.history.forEach((block, index) => {
    const isAI = block.type === 'ai';
    const isSystem = block.type === 'system';

    const row = document.createElement('div');
    row.className = `chat-row ${isAI ? 'ai-row' : isSystem ? 'system-row' : 'user-row'}`;

    if (!isSystem) {
      const avatar = document.createElement('div');
      avatar.className = `chat-avatar${isAI ? '' : ' user-avatar'}`;
      if (isAI && safeAvatarUrl) {
        const img = document.createElement('img');
        img.src = safeAvatarUrl;
        img.alt = charDisplayName;
        img.onerror = () => {
          avatar.textContent = getInitials(charDisplayName);
        };
        avatar.appendChild(img);
      } else {
        avatar.textContent = isAI ? getInitials(charDisplayName) : getInitials(userDisplayName);
      }
      row.appendChild(avatar);
    }

    const container = document.createElement('div');
    container.className = 'chat-bubble-container';

    if (!isSystem) {
      const sender = document.createElement('div');
      sender.className = 'chat-sender-name';
      sender.textContent = isAI ? charDisplayName : userDisplayName;
      container.appendChild(sender);
    }

    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${isAI ? 'ai-bubble' : isSystem ? 'system-bubble' : 'user-bubble'}${block.pinned ? ' pinned-msg' : ''}`;

    const swipes = Array.isArray(block.swipes) && block.swipes.length ? block.swipes : [block.text];
    const swipeIndex = Math.max(0, Math.min(swipes.length - 1, Number(block.swipeIndex) || 0));
    const currentText = swipes[swipeIndex] ?? block.text ?? '';

    const isLastAI = animateLast && isAI && index === state.history.length - 1;
    if (isLastAI) {
      bubble.textContent = '';
      animateTypewriter(bubble, currentText);
    } else if (isSystem) {
      bubble.textContent = currentText;
    } else {
      bubble.innerHTML = sanitizeMarkdown(currentText);
    }

    container.appendChild(bubble);

    if (!isSystem) {
      const footer = document.createElement('div');
      footer.className = 'bubble-footer';

      if (isAI) {
        const swipeWrap = document.createElement('div');
        swipeWrap.className = 'swipe-controls';

        const prevBtn = document.createElement('button');
        prevBtn.type = 'button';
        prevBtn.className = 'swipe-btn';
        prevBtn.textContent = '‹';
        prevBtn.setAttribute('aria-label', 'Previous variant');
        prevBtn.disabled = swipeIndex === 0 || state.isGenerating;
        prevBtn.addEventListener('click', () => {
          if (onSwipeChange) onSwipeChange(index, swipeIndex - 1);
        });

        const counter = document.createElement('span');
        counter.textContent = `${swipeIndex + 1}/${swipes.length}`;

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'swipe-btn';
        nextBtn.textContent = '›';
        nextBtn.setAttribute('aria-label', 'Next variant');
        nextBtn.disabled = state.isGenerating;
        nextBtn.addEventListener('click', () => {
          if (swipeIndex + 1 < swipes.length) {
            if (onSwipeChange) onSwipeChange(index, swipeIndex + 1);
          } else if (onSwipeRegenerate) {
            onSwipeRegenerate(index);
          }
        });

        swipeWrap.append(prevBtn, counter, nextBtn);
        footer.appendChild(swipeWrap);
      }

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'bubble-action-btn';
      editBtn.textContent = t(state.language, 'editBtn');
      editBtn.disabled = state.isGenerating;
      editBtn.addEventListener('click', () => {
        cancelActiveTypewriter();
        startInlineMessageEdit(bubble, currentText, (updatedText) => {
          if (onSaveEdit) onSaveEdit(index, updatedText);
        }, () => {
          bubble.innerHTML = sanitizeMarkdown(currentText);
        });
      });

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = `bubble-action-btn${block.pinned ? ' pinned' : ''}`;
      pinBtn.textContent = t(state.language, block.pinned ? 'pinnedBadge' : 'pinBtn');
      pinBtn.setAttribute('aria-pressed', String(Boolean(block.pinned)));
      pinBtn.disabled = state.isGenerating;
      pinBtn.addEventListener('click', () => {
        if (onTogglePin) onTogglePin(index);
      });

      footer.append(editBtn, pinBtn);
      container.appendChild(footer);
    }

    row.appendChild(container);
    feed.appendChild(row);
  });

  feed.scrollTop = feed.scrollHeight;
}

function animateTypewriter(el, fullText) {
  let cursor = 0;
  const step = Math.max(2, Math.ceil(fullText.length / 60));

  const finish = () => {
    cancelActiveTypewriter();
    el.innerHTML = sanitizeMarkdown(fullText);
    if (elements.storyFeed) {
      elements.storyFeed.scrollTop = elements.storyFeed.scrollHeight;
    }
  };

  el.addEventListener('click', finish, { once: true });

  activeTypewriterTimer = setInterval(() => {
    cursor += step;
    if (cursor >= fullText.length) {
      finish();
      return;
    }
    el.textContent = fullText.slice(0, cursor);
    if (elements.storyFeed) {
      elements.storyFeed.scrollTop = elements.storyFeed.scrollHeight;
    }
  }, 16);
}

function startInlineMessageEdit(bubbleEl, initialText, onSave, onCancel) {
  if (bubbleEl.querySelector('.inline-edit-textarea')) return;
  bubbleEl.textContent = '';

  const textarea = document.createElement('textarea');
  textarea.className = 'inline-edit-textarea';
  textarea.value = initialText;

  const actions = document.createElement('div');
  actions.className = 'inline-edit-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn-secondary';
  cancelBtn.textContent = t(state.language, 'cancelBtn');
  cancelBtn.addEventListener('click', () => onCancel());

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn-primary';
  saveBtn.textContent = t(state.language, 'saveBtn');
  saveBtn.addEventListener('click', () => {
    const val = textarea.value.trim();
    if (val) onSave(val);
    else onCancel();
  });

  actions.append(cancelBtn, saveBtn);
  bubbleEl.append(textarea, actions);
  textarea.focus();
}

export function updateUIState() {
  if (elements.dropdownBehaviorSelect) elements.dropdownBehaviorSelect.value = state.behaviorPreset;

  const busy = state.isGenerating;
  if (elements.typingIndicator) elements.typingIndicator.style.display = busy ? 'block' : 'none';
  if (elements.sendBtn) elements.sendBtn.disabled = busy;
  if (elements.continueBtn) elements.continueBtn.disabled = busy;
  if (elements.undoBtn) elements.undoBtn.disabled = busy || state.history.length === 0;
  if (elements.retryBtn) elements.retryBtn.disabled = busy || state.history.length === 0;
  if (elements.eraseBtn) elements.eraseBtn.disabled = busy || state.history.length === 0;
}

export function populateGeminiModelOptions(models = []) {
  const select = elements.geminiModelSelect;
  if (!select || !Array.isArray(models) || !models.length) return;
  const previous = select.value || state.engineConfig.geminiModel || 'auto';
  select.textContent = '';

  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = t(state.language, 'geminiAutoOption');
  select.appendChild(autoOpt);

  const unique = [...new Set(models.map((m) => String(m || '').trim()).filter(Boolean))];
  if (previous !== 'auto' && !unique.includes(previous)) {
    unique.unshift(previous);
  }
  for (const name of unique) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    select.appendChild(opt);
  }
  select.value = previous;
}

export function syncSettingsFormFromState() {
  const cfg = state.engineConfig;
  if (elements.languageSelect) elements.languageSelect.value = state.language;
  if (elements.themeSelect) elements.themeSelect.value = state.theme;
  if (elements.customThemeBox) {
    elements.customThemeBox.style.display = state.theme === 'custom' ? 'flex' : 'none';
  }
  if (elements.customColorBg) elements.customColorBg.value = state.customColors.bgPrimary;
  if (elements.customColorSurface) elements.customColorSurface.value = state.customColors.bgSurface;
  if (elements.customColorAccent) elements.customColorAccent.value = state.customColors.accentPrimary;
  if (elements.customColorText) elements.customColorText.value = state.customColors.textPrimary;

  if (elements.geminiKeyInput) elements.geminiKeyInput.value = cfg.geminiKey || '';
  if (elements.geminiModelSelect) elements.geminiModelSelect.value = cfg.geminiModel || 'auto';
  if (elements.openrouterKeyInput) elements.openrouterKeyInput.value = cfg.openrouterKey || '';
  if (elements.openrouterModelInput) elements.openrouterModelInput.value = cfg.openrouterModel || 'openrouter/free';
  if (elements.openrouterPresetSelect) {
    const hasPreset = [...elements.openrouterPresetSelect.options].some((o) => o.value === cfg.openrouterModel);
    elements.openrouterPresetSelect.value = hasPreset ? cfg.openrouterModel : 'custom';
  }
  if (elements.serverUrlInput) elements.serverUrlInput.value = cfg.serverUrl || '';
  if (elements.openaiBaseUrlInput) elements.openaiBaseUrlInput.value = cfg.openaiBaseUrl || '';
  if (elements.apiKeyInput) elements.apiKeyInput.value = cfg.apiKey || '';
  if (elements.openaiModelInput) elements.openaiModelInput.value = cfg.openaiModel || 'gpt-4o';
  if (elements.groqKeyInput) elements.groqKeyInput.value = cfg.groqKey || '';
  if (elements.groqModelSelect) elements.groqModelSelect.value = cfg.groqModel || 'llama-3.3-70b-versatile';
  if (elements.anthropicKeyInput) elements.anthropicKeyInput.value = cfg.anthropicKey || '';
  if (elements.anthropicModelSelect) elements.anthropicModelSelect.value = cfg.anthropicModel || 'claude-3-5-sonnet-20241022';

  if (elements.tempSlider) elements.tempSlider.value = String(cfg.temperature ?? 0.85);
  if (elements.tempVal) elements.tempVal.textContent = String(cfg.temperature ?? 0.85);
  if (elements.contextSlider) elements.contextSlider.value = String(cfg.contextLength ?? 12);
  updateContextSliderLabel();

  document.querySelectorAll('.accordion-item[data-provider]').forEach((item) => {
    const active = item.dataset.provider === cfg.mode;
    item.classList.toggle('active', active);
    const hdr = item.querySelector('.accordion-header');
    if (hdr) hdr.setAttribute('aria-expanded', String(active));
  });
}

export function setupTextareaFallbackResize() {
  if (typeof CSS !== 'undefined' && CSS.supports && CSS.supports('field-sizing', 'content')) {
    return;
  }
  const fields = [elements.promptInput, elements.personaBioInput, elements.memoryInput, elements.authorNoteInput].filter(Boolean);
  fields.forEach((field) => {
    field.addEventListener('input', () => {
      field.style.height = 'auto';
      const maxH = field === elements.promptInput ? 140 : 260;
      field.style.height = `${Math.min(field.scrollHeight, maxH)}px`;
    });
  });
}
