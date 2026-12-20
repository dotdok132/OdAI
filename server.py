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
        'classic': {
            'en': 'Balanced, vivid, immersive storytelling with natural pacing.',
            'ru': 'Сбалансированное, живое, атмосферное повествование в естественном темпе.',
            'uk': 'Збалансована, жива, атмосферна розповідь у природному темпі.',
            'es': 'Narración equilibrada, vívida e inmersiva con ritmo natural.',
        },
        'concise': {
            'en': 'Concise, punchy 1-3 sentence replies without filler or recaps.',
            'ru': 'Краткие, ёмкие ответы в 1-3 предложения без воды и пересказов.',
            'uk': 'Короткі, змістовні відповіді у 1-3 речення без води та переказів.',
            'es': 'Respuestas concisas de 1-3 oraciones sin relleno ni resúmenes.',
        },
        'strict': {
            'en': 'Grounded, realistic, unforgiving consequences for reckless actions.',
            'ru': 'Приземлённые, реалистичные и жёсткие последствия необдуманных действий.',
            'uk': 'Приземлені, реалістичні та суворі наслідки необдуманих дій.',
            'es': 'Consecuencias realistas y exigentes para acciones imprudentes.',
        },
        'romantic': {
            'en': 'Emotionally resonant, expressive, sensory-rich character interactions.',
            'ru': 'Эмоционально насыщенные, выразительные и чувственные взаимодействия.',
            'uk': 'Емоційно насичені, виразні та чуттєві взаємодії.',
            'es': 'Interacciones emocionales, expresivas y sensoriales.',
        },
        'dark': {
            'en': 'Tense, atmospheric dark tone with moral ambiguity and high stakes.',
            'ru': 'Напряжённая мрачная атмосфера, моральная неоднозначность и высокие ставки.',
            'uk': 'Напружена похмура атмосфера, моральна неоднозначність і високі ставки.',
            'es': 'Tono oscuro y tenso con ambigüedad moral y mucho en juego.',
        },
        'chaotic': {
            'en': 'Unpredictable twists, sharp humor, and wild momentum while respecting lore.',
            'ru': 'Непредсказуемые повороты, острый юмор и безумная динамика в рамках лора.',
            'uk': 'Непередбачувані повороти, гострий гумор і шалена динаміка в межах лору.',
            'es': 'Giros impredecibles, humor agudo y ritmo frenético fiel al lore.',
        },
        'noir': {
            'en': 'Cynical, razor-sharp noir voice steeped in shadows and dry wit.',
            'ru': 'Циничный, острый нуарный стиль с тенями и сухим юмором.',
            'uk': 'Цинічний, гострий нуарний стиль із тінями та сухим гумором.',
            'es': 'Voz noir cínica y afilada, entre sombras e ironía seca.',
        },
    }
    group = hints.get(preset, hints['classic'])
    return group.get(lang, group['en'])


def _build_story_system_prompt(data: dict) -> str:
    lang = data.get('lang', 'en')
    if lang not in ('en', 'ru', 'uk', 'es'):
        lang = 'en'
    scenario = str(data.get('scenario', 'fantasy'))[:200]
    memory = str(data.get('memory', ''))[:4000]
    author_note = str(data.get('authorNote', ''))[:2000]
    inventory = data.get('inventory', [])
    if not isinstance(inventory, list):
        inventory = []
    inventory_clean = [str(item)[:100] for item in inventory[:50]]
    preset = str(data.get('behaviorPreset', 'classic'))
    casual_mode = bool(data.get('casualMode', False))
    realism_mode = bool(data.get('realismMode', True))
    style_hint = _build_behavior_hint(preset, lang)

    if lang == 'ru':
        mode_line = (
            'Режим свободы: игрок легко справляется со смелыми идеями в кинематографичном стиле.'
            if casual_mode
            else ('Режим реализма: соблюдай логику мира, физику, инвентарь и последствия решений.' if realism_mode else '')
        )
        lines = [
            'Ты — интерактивный рассказчик и мастер ролевой игры.',
            f'Сеттинг мира: {scenario}.',
            f'Инвентарь игрока: {json.dumps(inventory_clean, ensure_ascii=False)}.',
            f'Память мира: {memory}.',
            f'Заметка автора: {author_note}.',
            f'Стиль: {style_hint}',
        ]
        if mode_line:
            lines.append(mode_line)
        lines.append('Отвечай естественно на русском языке. Не пиши рассуждения о себе и не используй блоки размышлений. Заканчивай предложения полностью.')
        return '\n'.join(lines)
    if lang == 'uk':
        mode_line = (
            'Режим свободи: гравець легко справляється зі сміливими ідеями у кінематографічному стилі.'
            if casual_mode
            else ('Режим реалізму: дотримуйся логіки світу, фізики, інвентарю та наслідків рішень.' if realism_mode else '')
        )
        lines = [
            'Ти — інтерактивний оповідач і майстер рольової гри.',
            f'Сеттинг світу: {scenario}.',
            f'Інвентар гравця: {json.dumps(inventory_clean, ensure_ascii=False)}.',
            f"Пам'ять світу: {memory}.",
            f'Нотатка автора: {author_note}.',
            f'Стиль: {style_hint}',
        ]
        if mode_line:
            lines.append(mode_line)
        lines.append('Відповідай природно українською мовою. Не пиши службових коментарів і закінчуй речення повністю.')
        return '\n'.join(lines)
    if lang == 'es':
        mode_line = (
            'Modo casual: el jugador resuelve sus ideas con fluidez y estilo cinematográfico.'
            if casual_mode
            else ('Modo realismo: respeta la lógica del mundo, el inventario y las consecuencias reales.' if realism_mode else '')
        )
        lines = [
            'Eres un narrador interactivo para una aventura de rol.',
            f'Escenario: {scenario}.',
            f'Inventario del jugador: {json.dumps(inventory_clean, ensure_ascii=False)}.',
            f'Memoria del mundo: {memory}.',
            f'Nota del autor: {author_note}.',
            f'Estilo: {style_hint}',
        ]
        if mode_line:
            lines.append(mode_line)
        lines.append('Responde naturalmente en español. No incluyas metadatos ni pensamientos internos y termina siempre tus oraciones.')
        return '\n'.join(lines)
    mode_line = (
        'Casual mode: the player pulls off bold ideas smoothly with cinematic flair.'
        if casual_mode
        else ('Realism mode: respect world logic, physics, inventory limits, and real consequences.' if realism_mode else '')
    )
    lines = [
        'You are an interactive storyteller for a roleplay adventure.',
        f'World setting: {scenario}.',
        f'Player inventory: {json.dumps(inventory_clean, ensure_ascii=False)}.',
        f'World memory: {memory}.',
        f'Author note: {author_note}.',
        f'Style: {style_hint}',
    ]
    if mode_line:
        lines.append(mode_line)
    lines.append('Reply naturally in English. Do not include meta-commentary or thinking blocks, and always finish complete sentences.')
    return '\n'.join(lines)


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
