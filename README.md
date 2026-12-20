<p align="center">
  <img src="public/logo.png" width="128" height="128" alt="OdAI Emblem Logo" style="border-radius: 50%;">
  <h1 align="center">OdAI — Interactive AI Roleplay & Story Adventure</h1>
</p>

<p align="center">
  <a href="https://dotdok132.github.io/OdAI/"><img src="https://img.shields.io/badge/GitHub%20Pages-Live-10b981?style=for-the-badge&logo=github&logoColor=white" alt="GitHub Pages"></a>
  <a href="https://od-ai.vercel.app/"><img src="https://img.shields.io/badge/Web%20App-od--ai.vercel.app-10b981?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Demo"></a>
  <a href="https://github.com/dotdok132/OdAI/releases/latest"><img src="https://img.shields.io/badge/Android%20APK-Download-059669?style=for-the-badge&logo=android&logoColor=white" alt="Android APK"></a>
</p>

**OdAI** is a fast, lightweight interactive AI roleplay and text adventure app for Web (PWA) and Android (Capacitor).

## Features

- **Multi-Provider AI Engine**: Google Gemini, OpenRouter, Groq, Anthropic Claude, OpenAI-compatible local APIs (Ollama / LM Studio), and optional `g4f` Python backend.
- **Roleplay Tools**: World Memory, Author Notes, Inventory tracking (with multilingual item detection), Behavior Presets, Casual / Realism modes, message swipes, inline editing, Undo / Retry / Erase.
- **AI Character Creator & Importer**: Generate character profiles from any franchise + character name, import `.json` character cards (V1/V2), or import via Character.AI (through the Python backend).
- **4 Languages**: English, Español, Українська, Русский.
- **6 Built-in Themes + Custom Theme Picker**: Onyx Dark, Emerald, Purple, Crimson, Amber, Light Parchment, and Custom colors.
- **Offline-Ready PWA**: Bundled `marked` + `DOMPurify` (zero external runtime CDN dependencies), service worker caching, and safe Markdown sanitization.

## Architecture

- `src/js/config.js` — scenarios, behavior presets, themes, model fallbacks, and complete i18n dictionaries.
- `src/js/security.js` — XSS-safe Markdown rendering, URL validation, and backup normalization.
- `src/js/state.js` — state management and safe `localStorage` persistence.
- `src/js/prompts.js` — unified prompt builder, reasoning-tag sanitizer, and item extractor.
- `src/js/providers.js` — LLM provider adapters and connection tester.
- `src/js/importer.js` — AI Character Creator, Character.AI URL importer, and JSON card importer.
- `src/js/ui.js` — theme engine, i18n binder, accessible modals/drawer, and safe DOM rendering.
- `src/js/app.js` — application entrypoint and event orchestrator.
- `server.py` — optional Flask backend serving built `dist/` assets, `g4f` endpoints, and SSRF-hardened Character.AI import.

## Development & Testing

```bash
npm install
npm run dev          # Vite dev server (proxies /api -> http://localhost:8080)
npm run build        # Production build to dist/
npm run test:unit    # Node unit tests
npm run test:e2e     # Playwright browser E2E tests
```

## Optional Python Backend (Docker)

```bash
docker build -t odai .
docker run -p 8080:8080 odai
```

## Android Build (Capacitor)

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleRelease
```

Provide signing credentials via environment variables (`ODAI_KEYSTORE_PATH`, `ODAI_KEYSTORE_PASSWORD`, `ODAI_KEY_ALIAS`, `ODAI_KEY_PASSWORD`) or an untracked `android/app/keystore.properties` file.

## License

MIT License.
