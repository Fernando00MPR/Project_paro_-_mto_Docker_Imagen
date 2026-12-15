from pathlib import Path
import os

BASE_DIR = Path(__file__).resolve().parent.parent

# ── Seguridad ──────────────────────────────────────────────────────────────────
SECRET_KEY = os.environ['DJANGO_SECRET_KEY']

# En producción: DEBUG=False y agrega tu dominio a ALLOWED_HOSTS
DEBUG = os.environ.get('DJANGO_DEBUG', 'False') == 'True'
ENABLE_REQUEST_TIMING = os.environ.get('ENABLE_REQUEST_TIMING', 'False') == 'True'

ALLOWED_HOSTS = os.environ.get('DJANGO_ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',')
CSRF_TRUSTED_ORIGINS = [origin for origin in os.environ.get('CSRF_TRUSTED_ORIGINS', '').split(',') if origin]

# Dirección pública del sistema (p. ej. https://paros.tuplanta.com). La llevan los QR de las etiquetas del Plan para que
# abran en los celulares aunque se impriman desde localhost o la IP de la PC. Si falta se usa el primer origen https de
# CSRF_TRUSTED_ORIGINS y, si tampoco hay, la dirección desde la que se imprime (con aviso). Ver mto_app/views/qr.py.
URL_SISTEMA = os.environ.get('URL_SISTEMA', '').strip().rstrip('/')

LOGIN_REDIRECT_URL = '/paros/'
LOGIN_URL = '/login/'

# Nombre de marca mostrado en la pantalla de login
APP_NAME = os.environ.get('APP_NAME', 'STOPLINE')

# ── Sesión — cierre automático ──────────────────────────────────────────────
SESSION_COOKIE_AGE = 1800               # 30 minutos en segundos
SESSION_SAVE_EVERY_REQUEST = False      # Reinicia el contador con cada acción
SESSION_EXPIRE_AT_BROWSER_CLOSE = True  # También cierra al cerrar el navegador

INSTALLED_APPS = [
    'modeltranslation', 
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'django.contrib.humanize',
    'login_app',
    'paros_app',
    'menu_app',
    'mto_app',
    'inventario_app',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.locale.LocaleMiddleware', 
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

if DEBUG or ENABLE_REQUEST_TIMING:
     MIDDLEWARE.append('paros_project.middleware.TimingMiddleware')

STORAGES = {
    "default": {
        "BACKEND": "django.core.files.storage.FileSystemStorage",
    },
    "staticfiles": {
        "BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage",
    },
}

SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
USE_X_FORWARDED_HOST = True

# nginx ya fuerza SAMEORIGIN en /media//static/ y en todo lo demás vía server{} en producción;
# esto solo iguala el comportamiento en local (runserver), donde /media/ sí pasa por Django
# y el default DENY del middleware bloqueaba el visor de PDF embebido (iframe).
X_FRAME_OPTIONS = 'SAMEORIGIN'

ROOT_URLCONF = 'paros_project.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
                'django.template.context_processors.i18n', 
                'mto_app.context_processors.areas_menu',
            ],
        },
    },
]

WSGI_APPLICATION = 'paros_project.wsgi.application'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME':     os.environ['DB_NAME'],
        'USER':     os.environ['DB_USER'],
        'PASSWORD': os.environ['DB_PASSWORD'],
        'HOST':     os.environ['DB_HOST'],
        'PORT':     os.environ['DB_PORT'],
        'CONN_MAX_AGE': 60,
        'CONN_HEALTH_CHECKS': True,
        'OPTIONS': {
            'connect_timeout': 5,
            'keepalives': 1,
            'keepalives_idle': 30,
            'keepalives_interval': 10,
            'keepalives_count': 3,
        },
    }
}

CACHES = {
    'default': {
        'BACKEND': 'django.core.cache.backends.locmem.LocMemCache',
        'LOCATION': 'paros-cache',
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

# ── Internacionalización ───────────────────────────────────────────────────────

from django.utils.translation import gettext_lazy as _

LANGUAGE_CODE = 'es'   # idioma por defecto
LANGUAGE_COOKIE_NAME = 'django_language'
LANGUAGE_COOKIE_AGE = 60 * 60 * 24 * 365  # 1 año

LANGUAGES = [
    ('es', _('Español')),
    ('en', _('English')),
]

LOCALE_PATHS = [
    BASE_DIR / 'locale',
]

TIME_ZONE     = 'America/Monterrey'
# Hora del respaldo automático (hora de Monterrey). Coolify llama cada 15 min a `respaldar_bd --programado`
# y el comando decide si ya toca. Vacío = sin respaldo automático.
RESPALDO_HORA = os.environ.get('RESPALDO_HORA', '23:00')
USE_I18N      = True
USE_L10N      = True
USE_TZ        = True

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# ── Mensajes ───────────────────────────────────────────────────────────────────
MESSAGE_STORAGE = 'django.contrib.messages.storage.session.SessionStorage'

# ── Archivos de medios ─────────────────────────────────────────────────────────
MEDIA_URL  = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'

# ── Logging ───────────────────────────────────────────────────────────────────
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        # Hora y proceso: con gunicorn --workers 3 permite ver qué proceso atendió cada petición
        'detalle': {'format': '%(asctime)s [pid %(process)d] %(levelname)s %(name)s: %(message)s'},
    },
    'handlers': {
        'console': {
            'class':     'logging.StreamHandler',
            'formatter': 'detalle',
        },
    },
    'root': {
        'handlers': ['console'],
        'level': 'ERROR',
    },
    'loggers': {
        'django': {
            'handlers': ['console'],
            'level': 'ERROR',
            'propagate': True,
        },
        'timing': {
            'handlers': ['console'],
            'level': 'WARNING',
            'propagate': False,
        },
    },
}