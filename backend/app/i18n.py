"""Minimal i18n string bundles for backend user-facing text.
No framework — just a flat dict lookup.  Keys match the 5 supported locales;
missing keys fall back to en."""

from __future__ import annotations

from typing import Literal, get_args

# Single source of truth for supported UI / email / LLM locales.
Lang = Literal["en", "zh", "fr", "es", "ru"]
SUPPORTED_LANGS: frozenset[str] = frozenset(get_args(Lang))

# ---------------------------------------------------------------------------
# Email template strings
# ---------------------------------------------------------------------------

_EMAIL = {
    "en": {
        "subject": "Confirm your new Sonae email",
        "notice_subject": "A Sonae email change was requested",
        "text": "Confirm your new Sonae email\n\nYou asked to change your Sonae sign-in email to {new_email}. Confirm to finish the change:\n{url}\n\nIf you didn't request this, you can ignore this email.",
        "html_button": "Confirm email",
        "html_intro": "You asked to change your Sonae sign-in email to <strong>{new_email}</strong>. Confirm to finish the change.",
        "html_validity": "This link is valid for {hours} hours.",
        "notice_text": "A change of your Sonae sign-in email was just requested (to {new_email}). If this was you, check your new inbox to confirm.",
        "notice_html_title": "Email change requested",
        "notice_footer": "If this wasn't you, your account is unchanged. We recommend changing your password.",
    },
    "zh": {
        "subject": "确认您的新 Sonae 邮箱",
        "notice_subject": "Sonae 邮箱变更请求",
        "text": "确认您的新 Sonae 邮箱\n\n您请求将 Sonae 登录邮箱更改为 {new_email}。请确认以完成更改：\n{url}\n\n如果您没有请求此操作，请忽略此邮件。",
        "html_button": "确认邮箱",
        "html_intro": "您请求将 Sonae 登录邮箱更改为 <strong>{new_email}</strong>。请确认以完成更改。",
        "html_validity": "此链接在 {hours} 小时内有效。",
        "notice_text": "刚刚有人请求更改您的 Sonae 登录邮箱（更改为 {new_email}）。如果是您操作的，请检查新邮箱以确认。",
        "notice_html_title": "邮箱变更请求",
        "notice_footer": "如果不是您本人操作，您的账户不会有任何变化。建议您修改密码。",
    },
    "fr": {
        "subject": "Confirmez votre nouvel email Sonae",
        "notice_subject": "Un changement d'email Sonae a été demandé",
        "text": "Confirmez votre nouvel email Sonae\n\nVous avez demandé de changer votre email de connexion Sonae pour {new_email}. Confirmez pour terminer :\n{url}\n\nSi vous n'avez pas fait cette demande, ignorez cet email.",
        "html_button": "Confirmer l'email",
        "html_intro": "Vous avez demandé de changer votre email de connexion Sonae pour <strong>{new_email}</strong>. Confirmez pour terminer.",
        "html_validity": "Ce lien est valable {hours} heures.",
        "notice_text": "Un changement de votre email de connexion Sonae vient d'être demandé (vers {new_email}). Si c'est vous, vérifiez votre nouvelle boîte de réception.",
        "notice_html_title": "Changement d'email demandé",
        "notice_footer": "Si ce n'était pas vous, votre compte reste inchangé. Nous vous recommandons de changer votre mot de passe.",
    },
    "es": {
        "subject": "Confirma tu nuevo email de Sonae",
        "notice_subject": "Se solicitó un cambio de email en Sonae",
        "text": "Confirma tu nuevo email de Sonae\n\nSolicitaste cambiar tu email de inicio de sesión de Sonae a {new_email}. Confirma para completar el cambio:\n{url}\n\nSi no solicitaste esto, puedes ignorar este mensaje.",
        "html_button": "Confirmar email",
        "html_intro": "Solicitaste cambiar tu email de inicio de sesión de Sonae a <strong>{new_email}</strong>. Confirma para completar el cambio.",
        "html_validity": "Este enlace es válido por {hours} horas.",
        "notice_text": "Se acaba de solicitar un cambio de tu email de inicio de sesión de Sonae (a {new_email}). Si fuiste tú, revisa tu nueva bandeja de entrada para confirmar.",
        "notice_html_title": "Cambio de email solicitado",
        "notice_footer": "Si no fuiste tú, tu cuenta no ha cambiado. Te recomendamos cambiar tu contraseña.",
    },
    "ru": {
        "subject": "Подтвердите ваш новый email Sonae",
        "notice_subject": "Запрошена смена email в Sonae",
        "text": "Подтвердите ваш новый email Sonae\n\nВы запросили смену email для входа в Sonae на {new_email}. Подтвердите для завершения:\n{url}\n\nЕсли вы не запрашивали это, проигнорируйте письмо.",
        "html_button": "Подтвердить email",
        "html_intro": "Вы запросили смену email для входа в Sonae на <strong>{new_email}</strong>. Подтвердите для завершения.",
        "html_validity": "Ссылка действительна {hours} ч.",
        "notice_text": "Только что была запрошена смена вашего email для входа в Sonae (на {new_email}). Если это были вы, проверьте новый ящик для подтверждения.",
        "notice_html_title": "Запрошена смена email",
        "notice_footer": "Если это были не вы, ваш аккаунт не изменился. Рекомендуем сменить пароль.",
    },
}


def email_strings(lang: str) -> dict[str, str]:
    key = lang if lang in SUPPORTED_LANGS else "en"
    return _EMAIL[key]


# ---------------------------------------------------------------------------
# LLM system prompt locale prefixes
# ---------------------------------------------------------------------------

LLM_LANG_PREFIX: dict[str, str] = {
    "zh": "请用中文回复。使用当地的山区和徒步术语。与用户进行自然对话。",
    "fr": "Répondez en français. Utilisez la terminologie locale des montagnes et de la randonnée. Soyez naturel et conversationnel.",
    "es": "Responde en español. Use la terminología local de montaña y senderismo. Sea natural y conversacional.",
    "ru": "Отвечайте на русском языке. Используйте местную горную и походную терминологию. Будьте естественны и общительны.",
}


def get_llm_prefix(lang: str) -> str:
    """Return a language-directive prefix for the LLM system prompt, or '' for en."""
    return LLM_LANG_PREFIX.get(lang, "")


# ---------------------------------------------------------------------------
# Fallback narrative strings (LLM output when model returns empty)
# ---------------------------------------------------------------------------

_FALLBACK = {
    "en": {
        "approach": "From {town}, here are drive-in trailheads on the map — tap a choice (or name the parking) and I'll propose the loop next.",
        "candidates_overview": "Here are trail routes I found near there — tell me which fits:",
        "candidate_line": "{name} — ~{km} km{plus_gain_m}, starting around {elev} m. Taxi to the trailhead and wild-camp midway; I've drawn it on the map.",
        "no_routes": "I couldn't lock a modest {shape} onto the map yet. Try one of these (or drop pins yourself):\n{options}",
        "name_parking": "Name a nearby col, forest track, or parking above {place}, or drop a couple of pins yourself — I'll route from there.",
        "mapped_routes": "Mapped hiking routes nearby:",
        "trail_access": "Trail access / drop-offs:",
        "close_loop": "(I've closed the route back to the start parking. If the line still hugs one ridge, ask me to add a lower valley return via.)",
        "landing_error": "I'm having trouble right now. Try again in a moment.",
        "wild_pitch": "(wild pitch on ~{slope}° ground near the route, off the crest)",
    },
    "zh": {
        "approach": "从 {town} 出发，以下是可驾车到达的登山口——选择一个（或指定停车场），我将为您规划环路。",
        "candidates_overview": "以下是附近找到的徒步路线——告诉我哪条合适：",
        "candidate_line": "{name} — 约 {km} 公里{plus_gain_m}，起点约 {elev} 米。乘出租车到登山口，中途野营；已在地图上绘制。",
        "no_routes": "我暂时无法在地图上绘制合适的{shape}。请尝试以下选项（或自行放置路点）：\n{options}",
        "name_parking": "请指出 {place} 附近的山口、林道或停车场，或自行放置几个路点——我会从那里开始规划。",
        "mapped_routes": "附近的徒步路线：",
        "trail_access": "路线入口 / 下车点：",
        "close_loop": "（我已将路线闭合回起点停车场。如果路线仍沿着同一条山脊，可以让我添加一条经由较低山谷的返程路线。）",
        "landing_error": "我现在遇到了一些问题，请稍后再试。",
        "wild_pitch": "（在路线附近约 {slope}° 的斜坡上野营，远离山脊）",
    },
    "fr": {
        "approach": "Depuis {town}, voici les points de départ accessibles en voiture — choisissez-en un (ou nommez le parking) et je vous propose la boucle ensuite.",
        "candidates_overview": "Voici les itinéraires de randonnée que j'ai trouvés près de là — dites-moi lequel convient :",
        "candidate_line": "{name} — ~{km} km{plus_gain_m}, départ vers {elev} m. Taxi jusqu'au départ et bivouac à mi-parcours ; je l'ai tracé sur la carte.",
        "no_routes": "Je n'ai pas encore réussi à tracer une {shape} correcte sur la carte. Essayez l'une de ces options (ou placez vos propres points) :\n{options}",
        "name_parking": "Nommez un col, une piste forestière ou un parking au-dessus de {place}, ou placez quelques points vous-même — je tracerai à partir de là.",
        "mapped_routes": "Itinéraires de randonnée à proximité :",
        "trail_access": "Accès aux sentiers / déposes :",
        "close_loop": "(J'ai refermé l'itinéraire jusqu'au parking de départ. Si la ligne suit encore une seule crête, demandez-moi d'ajouter un retour par la vallée.)",
        "landing_error": "Je rencontre des difficultés. Réessayez dans un instant.",
        "wild_pitch": "(bivouac sur un terrain d'environ {slope}° près du sentier, à l'écart de la crête)",
    },
    "es": {
        "approach": "Desde {town}, aquí hay puntos de inicio accesibles en coche — elija uno (o nombre el aparcamiento) y le propongo la ruta circular a continuación.",
        "candidates_overview": "Aquí hay rutas de senderismo que encontré cerca — dígame cuál le conviene:",
        "candidate_line": "{name} — ~{km} km{plus_gain_m}, inicio a ~{elev} m. Taxi hasta el inicio y vivac a mitad de camino; lo he trazado en el mapa.",
        "no_routes": "No pude trazar una {shape} adecuada todavía. Pruebe una de estas (o coloque sus propios puntos):\n{options}",
        "name_parking": "Nombre un collado, pista forestal o aparcamiento por encima de {place}, o coloque un par de puntos usted mismo — trazaré desde allí.",
        "mapped_routes": "Rutas de senderismo cercanas:",
        "trail_access": "Acceso a senderos / puntos de bajada:",
        "close_loop": "(He cerrado la ruta de vuelta al aparcamiento de inicio. Si la línea aún sigue una sola cresta, pídeme que añada un retorno por el valle.)",
        "landing_error": "Estoy teniendo problemas ahora mismo. Inténtalo de nuevo en un momento.",
        "wild_pitch": "(vivac en terreno de ~{slope}° cerca de la ruta, alejado de la cresta)",
    },
    "ru": {
        "approach": "Из {town} вот доступные на машине точки старта — выберите одну (или назовите парковку), и я предложу кольцевой маршрут.",
        "candidates_overview": "Вот пешие маршруты, которые я нашёл поблизости — скажите, какой подходит:",
        "candidate_line": "{name} — ~{km} км{plus_gain_m}, старт около {elev} м. Такси до начала тропы и ночёвка в палатке на полпути; маршрут нанесён на карту.",
        "no_routes": "Пока не удалось нанести подходящий {shape} на карту. Попробуйте один из этих вариантов (или поставьте точки сами):\n{options}",
        "name_parking": "Назовите перевал, лесную дорогу или парковку выше {place}, или поставьте пару точек сами — я проложу маршрут оттуда.",
        "mapped_routes": "Пешие маршруты поблизости:",
        "trail_access": "Доступ к тропам / точки высадки:",
        "close_loop": "(Я замкнул маршрут обратно к стартовой парковке. Если линия всё ещё идёт по одному хребту, попросите меня добавить возврат через долину.)",
        "landing_error": "У меня сейчас трудности. Попробуйте через минуту.",
        "wild_pitch": "(ночёвка в палатке на участке ~{slope}° рядом с маршрутом, в стороне от гребня)",
    },
}


def fallback_string(lang: str, key: str) -> str:
    bundle = _FALLBACK.get(lang, _FALLBACK["en"])
    return bundle.get(key, _FALLBACK["en"].get(key, key))
