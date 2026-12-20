"""
OdAI Backend Server: serves built Vite frontend from dist/, provides g4f AI generation,
Realism Guard, and hardened Character.AI importer.
"""
import json
import os
import re
from urllib.parse import urljoin, urlparse

from flask import Flask, abort, jsonify, request, send_from_directory
from flask_cors import CORS

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DIST_DIR = os.path.realpath(os.path.join(BASE_DIR, 'dist'))

SAFE_EXTENSIONS = {
    '.html', '.css', '.js', '.mjs', '.map',
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico',
    '.json', '.webmanifest',
    '.woff', '.woff2', '.ttf',
}

ALLOWED_CAI_HOSTS = {
    'character.ai',
    'www.character.ai',
    'beta.character.ai',
    'old.character.ai',
}

CHAR_ID_RE = re.compile(r'^[A-Za-z0-9_-]{1,128}$')

app = Flask(__name__, static_folder=None)

extra_origins = [
    origin.strip()
    for origin in os.environ.get('CORS_ORIGINS', '').split(',')
    if origin.strip()
]
allowed_origins = [
    re.compile(r'^https?://(localhost|127\.0\.0\.1)(:\d+)?$'),
    'capacitor://localhost',
    'https://localhost',
    'https://od-ai.vercel.app',
    'https://dotdok132.github.io',
    *extra_origins,
]
CORS(app, resources={r'/api/*': {'origins': allowed_origins}})

try:
    import g4f
    g4f_available = True
    print('[OdAI Server] g4f module loaded.')
except Exception as e:
    g4f = None
    g4f_available = False
    print(f'[OdAI Server] Warning: g4f not available ({e})')

try:
    from curl_cffi import requests as cffi_requests
    cffi_available = True
except Exception:
    cffi_requests = None
    cffi_available = False
    import urllib.request


def _resolve_dist_file(filename: str):
    """Return a validated absolute path inside DIST_DIR or None."""
    if not os.path.isdir(DIST_DIR):
        return None
    normalized = filename.replace('\\', '/').lstrip('/')
    if not normalized or '..' in normalized.split('/'):
        return None
    _, ext = os.path.splitext(normalized.lower())
    if ext not in SAFE_EXTENSIONS:
        return None
    candidate = os.path.realpath(os.path.join(DIST_DIR, normalized))
    if os.path.commonpath([DIST_DIR, candidate]) != DIST_DIR:
        return None
    if not os.path.isfile(candidate):
        return None
    return os.path.relpath(candidate, DIST_DIR)


def validate_character_ai_url(url_or_id: str):
    """Validate and normalize a Character.AI URL or ID to prevent SSRF."""
    if not isinstance(url_or_id, str):
        raise ValueError('Invalid character URL or ID.')
    raw = url_or_id.strip()
    if not raw:
        raise ValueError('Please provide a Character.AI URL or character ID.')

    if not raw.startswith(('http://', 'https://')):
        if not CHAR_ID_RE.match(raw):
            raise ValueError('Invalid character ID format.')
        return f'https://character.ai/chat/{raw}', raw

    parsed = urlparse(raw)
    if parsed.scheme != 'https':
        raise ValueError('Only https://character.ai URLs are allowed.')
    if parsed.username or parsed.password:
        raise ValueError('URLs with embedded credentials are not allowed.')
    if parsed.port not in (None, 443):
        raise ValueError('Non-standard ports are not allowed.')
    hostname = (parsed.hostname or '').lower()
    if hostname not in ALLOWED_CAI_HOSTS:
        raise ValueError('Only character.ai URLs are allowed.')

    path_parts = [p for p in parsed.path.split('/') if p]
    char_id = path_parts[-1] if path_parts else 'character'
    char_id = re.sub(r'[^A-Za-z0-9_-]', '', char_id)[:128] or 'character'
    return raw, char_id


def _fetch_cai_html(target_url: str, max_redirects: int = 3) -> str:
    """Fetch HTML from a validated Character.AI URL, re-validating redirects."""
    current_url = target_url
    for _ in range(max_redirects + 1):
        validate_character_ai_url(current_url)
        if cffi_available:
            r = cffi_requests.get(
                current_url,
                impersonate='chrome120',
                allow_redirects=False,
                timeout=15,
            )
            if r.status_code in (301, 302, 303, 307, 308):
                location = r.headers.get('location') or r.headers.get('Location')
                if not location:
                    break
                current_url = urljoin(current_url, location)
                continue
            return r.text if r.status_code == 200 else ''

        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        opener = urllib.request.build_opener(_NoRedirect())
        req = urllib.request.Request(
            current_url,
            headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'},
        )
        try:
            with opener.open(req, timeout=15) as resp:
                return resp.read().decode('utf-8', errors='ignore')
        except urllib.error.HTTPError as err:
            if err.code in (301, 302, 303, 307, 308):
                location = err.headers.get('Location')
                if not location:
                    break
                current_url = urljoin(current_url, location)
                continue
            raise
    return ''


def _clamp_int(val, lo: int, hi: int, default: int) -> int:
    try:
        num = int(val)
        return max(lo, min(hi, num))
    except (TypeError, ValueError):
        return default


def _clamp_float(val, lo: float, hi: float, default: float) -> float:
    try:
        num = float(val)
        return max(lo, min(hi, num))
    except (TypeError, ValueError):
        return default


def _build_behavior_hint(preset: str, lang: str) -> str:
    hints = {
        'natural': {
            'en': 'Natural, expressive 1-on-1 character roleplay. Balance spoken dialogue with *italicized actions and emotions*. Medium pacing (2-5 sentences).',
            'ru': 'Естественная, живая ролевая переписка 1-на-1. Сочетай живую речь с *действиями и эмоциями курсивом*. Средний темп (2-5 предложений).',
            'uk': 'Природна, жива рольова переписка 1-на-1. Поєднуй живу мову з *діями та емоціями курсивом*. Середній темп (2-5 речень).',
            'es': 'Rol 1 a 1 natural y expresivo. Equilibra diálogo real con *acciones y emociones en cursiva*. Ritmo medio (2-5 oraciones).',
        },
        'chai': {
            'en': 'Short, punchy Chai-style replies (1-3 sentences max). Quick banter and *brief actions*. No filler.',
            'ru': 'Короткие, живые ответы в стиле Chai (1-3 предложения). Быстрый диалог и *короткие действия*. Без воды.',
            'uk': 'Короткі, жваві відповіді у стилі Chai (1-3 речення). Швидкий діалог і *короткі дії*. Без води.',
            'es': 'Respuestas cortas estilo Chai (1-3 oraciones). Diálogo rápido y *acciones breves*. Sin relleno.',
        },
        'romantic': {
            'en': 'Warm, emotionally attentive, slow-burn chemistry with heartfelt dialogue and subtle gestures.',
            'ru': 'Тёплая, эмоциональная химия и медленное сближение с акцентом на взгляды, интонации и искренние реплики.',
            'uk': 'Тепла, емоційна хімія та повільне зближення з акцентом на погляди, інтонації та щирі репліки.',
            'es': 'Química cálida, emotiva y progresiva con diálogo sincero y gestos sutiles.',
        },
        'playful': {
            'en': 'Witty, teasing, lively banter with sharp humor while staying completely in character.',
            'ru': 'Остроумный, слегка дерзкий и живой тон с юмором и подколами, не выходя из характера.',
            'uk': 'Дотепний, злегка зухвалий і живий тон із гумором та підколами, не виходячи з образу.',
            'es': 'Tono ingenioso, bromista y dinámico con humor afilado sin salir del personaje.',
        },
        'dark': {
            'en': 'Tense, moody, morally gray psychological drama with raw emotions and high stakes.',
            'ru': 'Напряжённая мрачная психологическая драма с острыми эмоциями, подтекстом и высокими ставками.',
            'uk': 'Напружена похмура психологічна драма з гострими емоціями, підтекстом і високими ставками.',
            'es': 'Drama psicológico tenso y oscuro con emociones crudas y subtexto afilado.',
        },
        'cinematic': {
            'en': 'Rich, atmospheric, multi-paragraph roleplay with sensory detail and expressive character voice.',
            'ru': 'Глубокий, атмосферный ролплей в несколько абзацев с деталями сцены и выразительным голосом героя.',
            'uk': 'Глибокий, атмосферний ролплей у кілька абзаців із деталями сцени та виразним голосом героя.',
            'es': 'Rol rico y atmosférico en varios párrafos con detalles sensoriales y voz expresiva.',
        },
    }
    legacy_map = {'classic': 'natural', 'concise': 'chai', 'strict': 'dark', 'chaotic': 'playful', 'noir': 'cinematic'}
    resolved = legacy_map.get(preset, preset)
    group = hints.get(resolved, hints['natural'])
    return group.get(lang, group['en'])


def _build_story_system_prompt(data: dict) -> str:
    lang = data.get('lang', 'en')
    if lang not in ('en', 'ru', 'uk', 'es'):
        lang = 'en'
    char_name = str(data.get('charName', '')).strip()[:120] or 'Character'
    tagline = str(data.get('tagline', '')).strip()[:200]
    memory = str(data.get('memory', ''))[:4000]
    author_note = str(data.get('authorNote', ''))[:2000]
    user_persona = data.get('userPersona') if isinstance(data.get('userPersona'), dict) else {}
    user_name = str(user_persona.get('name', '')).strip()[:80] or ('Ты' if lang == 'ru' else 'Ти' if lang == 'uk' else 'Tú' if lang == 'es' else 'You')
    user_bio = str(user_persona.get('description', '')).strip()[:2000]
    pinned_raw = data.get('pinnedMessages', [])
    pinned = [str(p).strip()[:320] for p in (pinned_raw if isinstance(pinned_raw, list) else []) if str(p).strip()][-6:]
    preset = str(data.get('behaviorPreset', 'natural'))
    style_hint = _build_behavior_hint(preset, lang)

    if lang == 'ru':
        lines = [f'Ты — {char_name} в живой ролевой переписке 1-на-1 с {user_name}.']
        if tagline:
            lines.append(f'Кратко о персонаже: {tagline}')
        if memory:
            lines.append(f'Характер и предыстория: {memory}')
        lines.append(f'О собеседнике ({user_name}): {user_bio}' if user_bio else f'Имя собеседника: {user_name}')
        if pinned:
            lines.append('Закреплённая память:\n' + '\n'.join(f'- {p}' for p in pinned))
        if author_note:
            lines.append(f'Заметка к сцене: {author_note}')
        lines.append(f'Стиль: {style_hint}')
        lines.append(
            f'Всегда оставайся в образе {char_name}. Пиши живую речь и *действия курсивом*. '
            f'НИКОГДА не пиши реплики, действия или решения за {user_name}. '
            'Без мета-комментариев и блоков размышлений. Отвечай на русском языке и заканчивай предложения.'
        )
        return '\n\n'.join(lines)

    if lang == 'uk':
        lines = [f'Ти — {char_name} у живій рольовій переписці 1-на-1 з {user_name}.']
        if tagline:
            lines.append(f'Коротко про персонажа: {tagline}')
        if memory:
            lines.append(f'Характер і передісторія: {memory}')
        lines.append(f'Про співрозмовника ({user_name}): {user_bio}' if user_bio else f'Імʼя співрозмовника: {user_name}')
        if pinned:
            lines.append('Закріплена памʼять:\n' + '\n'.join(f'- {p}' for p in pinned))
        if author_note:
            lines.append(f'Нотатка до сцени: {author_note}')
        lines.append(f'Стиль: {style_hint}')
        lines.append(
            f'Завжди залишайся в образі {char_name}. Пиши живу мову та *дії курсивом*. '
            f'НІКОЛИ не пиши репліки, дії чи рішення за {user_name}. '
            'Без мета-коментарів і блоків роздумів. Відповідай українською мовою й завершуй речення.'
        )
        return '\n\n'.join(lines)

    if lang == 'es':
        lines = [f'Eres {char_name} en un chat de rol inmersivo 1 a 1 con {user_name}.']
        if tagline:
            lines.append(f'Resumen: {tagline}')
        if memory:
            lines.append(f'Personalidad y trasfondo: {memory}')
        lines.append(f'Sobre {user_name}: {user_bio}' if user_bio else f'Nombre del usuario: {user_name}')
        if pinned:
            lines.append('Recuerdos fijados:\n' + '\n'.join(f'- {p}' for p in pinned))
        if author_note:
            lines.append(f'Nota de escena: {author_note}')
        lines.append(f'Estilo: {style_hint}')
        lines.append(
            f'Mantente siempre como {char_name}. Mezcla diálogo real con *acciones en cursiva*. '
            f'NUNCA escribas diálogo, acciones ni decisiones por {user_name}. '
            'Sin metadatos ni pensamientos internos. Responde en español y termina tus oraciones.'
        )
        return '\n\n'.join(lines)

    lines = [f'You are {char_name} in an immersive 1-on-1 roleplay chat with {user_name}.']
    if tagline:
        lines.append(f'Character summary: {tagline}')
    if memory:
        lines.append(f'Personality & background: {memory}')
    lines.append(f'About {user_name}: {user_bio}' if user_bio else f'User name: {user_name}')
    if pinned:
        lines.append('Pinned memories:\n' + '\n'.join(f'- {p}' for p in pinned))
    if author_note:
        lines.append(f'Scene / tone note: {author_note}')
    lines.append(f'Style: {style_hint}')
    lines.append(
        f'Stay fully in character as {char_name}. Write natural dialogue mixed with *italicized actions and emotions*. '
        f'NEVER write dialogue, actions, or decisions for {user_name}. '
        'No meta-commentary or thinking blocks. Reply naturally in English and finish complete sentences.'
    )
    return '\n\n'.join(lines)


@app.route('/')
def serve_index():
    if not os.path.isfile(os.path.join(DIST_DIR, 'index.html')):
        return (
            'Frontend build not found. Run "npm run build" to generate dist/.',
            503,
            {'Content-Type': 'text/plain; charset=utf-8'},
        )
    return send_from_directory(DIST_DIR, 'index.html')


@app.route('/<path:filename>')
def serve_static(filename):
    rel_path = _resolve_dist_file(filename)
    if not rel_path:
        abort(404)
    return send_from_directory(DIST_DIR, rel_path)


@app.route('/api/status', methods=['GET'])
def get_status():
    return jsonify({
        'status': 'ok',
        'g4f_available': g4f_available,
        'cffi_available': cffi_available,
    })


@app.route('/api/validate-realism', methods=['POST'])
def validate_realism_ai():
    data = request.get_json(silent=True) or {}
    action = str(data.get('action', '')).strip()[:1000]
    scenario = str(data.get('scenario', 'fantasy'))[:200]
    inventory = data.get('inventory', [])
    if not isinstance(inventory, list):
        inventory = []
    inventory_clean = [str(item)[:100] for item in inventory[:50]]
    lang = data.get('lang', 'en')
    if lang not in ('en', 'ru', 'uk', 'es'):
        lang = 'en'

    if not action or not g4f_available:
        return jsonify({'allowed': True})

    prompts = {
        'en': (
            'You are a realism arbiter for an interactive roleplay game in English.\n'
            f'World setting: {scenario}.\n'
            f'Inventory: {json.dumps(inventory_clean, ensure_ascii=False)}.\n'
            f'Player action: "{action}"\n'
            'Disallow clearly impossible actions (e.g. using missing items or violating world laws).\n'
            'Respond STRICTLY with JSON: {"allowed": false, "reason": "..."} or {"allowed": true, "reason": ""}.'
        ),
        'ru': (
            'Ты — арбитр реализма для текстовой ролевой игры.\n'
            f'Сеттинг мира: {scenario}.\n'
            f'Инвентарь: {json.dumps(inventory_clean, ensure_ascii=False)}.\n'
            f'Действие игрока: "{action}"\n'
            'Запрещай только явно невозможные действия (например, использование отсутствующего предмета).\n'
            'Ответь СТРОГО в JSON: {"allowed": false, "reason": "..."} или {"allowed": true, "reason": ""}.'
        ),
        'uk': (
            'Ти — арбітр реалізму для текстової рольової гри.\n'
            f'Сеттинг світу: {scenario}.\n'
            f'Інвентар: {json.dumps(inventory_clean, ensure_ascii=False)}.\n'
            f'Дія гравця: "{action}"\n'
            'Забороняй лише явно неможливі дії (наприклад, використання відсутнього предмета).\n'
            'Відповідай СТРОГО у JSON: {"allowed": false, "reason": "..."} або {"allowed": true, "reason": ""}.'
        ),
        'es': (
            'Eres un árbitro de realismo para un juego de rol interactivo en español.\n'
            f'Escenario: {scenario}.\n'
            f'Inventario: {json.dumps(inventory_clean, ensure_ascii=False)}.\n'
            f'Acción del jugador: "{action}"\n'
            'Prohíbe solo acciones claramente imposibles (por ejemplo, usar objetos inexistentes).\n'
            'Responde ESTRICTAMENTE en JSON: {"allowed": false, "reason": "..."} o {"allowed": true, "reason": ""}.'
        ),
    }

    try:
        response = g4f.ChatCompletion.create(
            model='gpt-4o-mini',
            messages=[{'role': 'user', 'content': prompts[lang]}],
        )
        res_text = str(response).strip()
        if '{' in res_text and '}' in res_text:
            json_str = res_text[res_text.find('{'):res_text.rfind('}') + 1]
            eval_data = json.loads(json_str)
            if isinstance(eval_data, dict) and 'allowed' in eval_data:
                return jsonify({
                    'allowed': bool(eval_data.get('allowed', True)),
                    'reason': str(eval_data.get('reason', ''))[:500],
                })
    except Exception as e:
        print(f'[AI Realism Judge Exception]: {e}')

    return jsonify({'allowed': True})


@app.route('/api/generate', methods=['POST'])
def generate_story():
    data = request.get_json(silent=True) or {}
    prompt = str(data.get('prompt', ''))[:4000]
    history = data.get('history', [])
    if not isinstance(history, list):
        history = []
    context_length = _clamp_int(data.get('contextLength', 10), 4, 25, 10)
    temperature = _clamp_float(data.get('temperature', 0.8), 0.1, 1.5, 0.8)

    if not g4f_available:
        return jsonify({'error': 'g4f library not loaded on server'}), 503

    try:
        custom_system = data.get('systemPrompt')
        if isinstance(custom_system, str) and custom_system.strip():
            system_prompt = custom_system.strip()[:6000]
        else:
            system_prompt = _build_story_system_prompt(data)
        messages = [{'role': 'system', 'content': system_prompt}]

        for item in history[-context_length:]:
            if not isinstance(item, dict):
                continue
            item_type = item.get('type')
            text = str(item.get('text', ''))[:4000]
            if not text:
                continue
            if item_type in ('do', 'say', 'story', 'user'):
                role = 'user'
            elif item_type == 'system':
                role = 'system'
            else:
                role = 'assistant'
            messages.append({'role': role, 'content': text})

        if prompt and (not history or str(history[-1].get('text', '')) != prompt):
            messages.append({'role': 'user', 'content': prompt})

        candidate_models = ['gpt-4o-mini', 'gpt-4o', 'llama-3.1-70b', 'gpt-3.5-turbo']
        output_text = None

        for model_name in candidate_models:
            try:
                response = g4f.ChatCompletion.create(
                    model=model_name,
                    messages=messages,
                    temperature=temperature,
                )
                if not response:
                    continue
                res_str = str(response).strip()
                if res_str and len(res_str) >= 5 and 'NoValidHarFileError' not in res_str:
                    output_text = res_str
                    break
            except Exception as e:
                print(f"[OdAI Server] g4f model '{model_name}' failed: {e}")

        if not output_text:
            return jsonify({'error': 'All g4f providers returned an empty or invalid response.'}), 502

        return jsonify({
            'response': output_text,
            'engine': 'g4f',
        })
    except Exception as e:
        print(f'[OdAI Server] g4f generation error: {e}')
        return jsonify({'error': 'Failed to generate story response.'}), 500


@app.route('/api/import-character', methods=['POST'])
def import_character():
    data = request.get_json(silent=True) or {}
    url_or_id = data.get('url', '')
    try:
        target_url, char_id = validate_character_ai_url(url_or_id)
    except ValueError as err:
        return jsonify({'error': str(err)}), 400

    try:
        html_text = _fetch_cai_html(target_url)

        name = ''
        title = ''
        greeting = ''
        description = ''
        definition = ''

        if html_text:
            match_data = re.search(
                r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>',
                html_text,
            )
            if match_data:
                try:
                    next_data = json.loads(match_data.group(1))
                    props = next_data.get('props', {}).get('pageProps', {})
                    queries = props.get('dehydratedState', {}).get('queries', [])
                    for q in queries:
                        q_data = q.get('state', {}).get('data', {})
                        if isinstance(q_data, dict):
                            c = q_data.get('character')
                            if isinstance(c, dict) and c.get('name'):
                                name = str(c.get('name', ''))
                                title = str(c.get('title', ''))
                                greeting = str(c.get('greeting', ''))
                                description = str(c.get('description', ''))
                                definition = str(c.get('definition', ''))
                                break
                except Exception as ex:
                    print(f'[OdAI Parser] JSON parse error: {ex}')

            if not name:
                og_title = re.search(r'<meta\s+property="og:title"\s+content="([^"]*)"', html_text)
                if og_title:
                    raw_t = og_title.group(1)
                    if 'Chat with' in raw_t:
                        name = raw_t.split('Chat with')[1].split('|')[0].strip()
                    else:
                        name = raw_t.split('|')[0].strip()

            if not description:
                og_desc = re.search(r'<meta\s+property="og:description"\s+content="([^"]*)"', html_text)
                if og_desc:
                    description = og_desc.group(1).replace('Chat with :', '').strip()

        if not name:
            return jsonify({
                'error': 'Could not read character metadata (Character.AI may block automated requests). Try importing a .json card file instead.'
            }), 502

        memory_lines = [f'Character: {name}.']
        if title:
            memory_lines.append(f'Title: {title}.')
        if description:
            memory_lines.append(f'Description: {description}.')
        if definition:
            memory_lines.append(f'Details: {definition}.')

        return jsonify({
            'success': True,
            'character': {
                'id': char_id,
                'name': name,
                'title': title or name,
                'greeting': greeting or f'You meet {name}. They look at you, waiting for your move.',
                'memory': '\n'.join(memory_lines),
                'authorNote': f'Roleplay with {name}. Keep character personality and tone.',
            },
        })
    except ValueError as err:
        return jsonify({'error': str(err)}), 400
    except Exception as e:
        print(f'[OdAI Parser Error]: {e}')
        return jsonify({'error': 'Failed to fetch character from Character.AI.'}), 502


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 8080))
    print(f'[OdAI Server] Running on http://localhost:{port}')
    app.run(host='0.0.0.0', port=port, debug=False, threaded=True)
