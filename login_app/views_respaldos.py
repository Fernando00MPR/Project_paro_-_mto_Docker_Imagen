"""Pantalla de respaldos de la base de datos (solo superusuario).

Lista, descarga, "Respaldar ahora" (en segundo plano), avance en vivo y Cancelar. Los respaldos los genera
`manage.py respaldar_bd`: la tarea programada de Coolify (--programado, a la hora de settings.RESPALDO_HORA)
o el botón de esta pantalla. El avance y el resultado del último se leen de respaldos/.estado.json.
"""
import os
import re
import subprocess
import sys
import threading
from datetime import datetime, timezone as dt_timezone
from functools import wraps

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.http import FileResponse, Http404, JsonResponse
from django.shortcuts import redirect, render
from django.utils import timezone
from django.utils.formats import date_format
from django.utils.translation import gettext as _
from django.views.decorators.http import require_POST

from menu_app.avisos import aviso
from paros_app.management.commands.respaldar_bd import (
    CANCELAR, CANDADO, CONSERVAR, DIR_RESPALDOS, PASOS, _escribir_estado, en_curso, leer_estado, leer_meta,
    proximo_automatico,
)

# Solo nombres que genera el comando (con o sin segundos): evita descargar cualquier otro archivo
# del servidor con un nombre manipulado (../, rutas absolutas, etc.).
_NOMBRE_VALIDO = re.compile(r'respaldo_\d{4}_\d{2}_\d{2}_\d{4}(\d{2})?\.dump')
LOG_MANUAL = DIR_RESPALDOS / 'respaldo_manual.log'   # salida del último respaldo lanzado con el botón


def _solo_superusuario(view_func):
    @wraps(view_func)
    def wrapper(request, *args, **kwargs):
        if request.user.is_superuser:
            return view_func(request, *args, **kwargs)
        messages.error(request, aviso(_("Sin permiso"), _("Solo el superusuario puede ver los respaldos")))
        return redirect('paros:lista_paros')
    return wrapper


def _respaldos():
    """Respaldos guardados, del más reciente al más viejo, con su origen y verificación (respaldo_….json)."""
    if not DIR_RESPALDOS.is_dir():
        return []
    lista = []
    for archivo in DIR_RESPALDOS.glob('respaldo_*.dump'):
        st   = archivo.stat()
        meta = leer_meta(archivo)
        lista.append({
            'nombre':     archivo.name,
            'fecha':      datetime.fromtimestamp(st.st_mtime, tz=dt_timezone.utc),
            'tamano':     st.st_size,
            'origen':     meta.get('origen', ''),          # 'manual' · 'automatico' · '' (respaldos de antes)
            'usuario':    meta.get('usuario', ''),
            'verificado': meta.get('verificado'),         # True · None (sin pg_restore o de antes)
        })
    lista.sort(key=lambda r: r['fecha'], reverse=True)
    return lista


def _hora(dt):
    return date_format(timezone.localtime(dt), 'H:i')


def _dia(dt):
    """'hoy' / 'ayer' o la fecha, para "Falló hoy a las 13:34"."""
    d = timezone.localtime(dt).date()
    hoy = timezone.localdate()
    if d == hoy:
        return 'hoy'
    if (hoy - d).days == 1:
        return 'ayer'
    return date_format(d, 'd/m/Y')


def _fallo(respaldos):
    """Datos del último respaldo si falló (o se interrumpió) y no hubo uno bueno después; None si no."""
    if en_curso():
        return None
    e = leer_estado()
    if e.get('estado') in ('lanzado', 'corriendo'):        # sin candado y sin terminar: se cayó a medias
        detalle = ''
        if LOG_MANUAL.is_file() and e.get('origen') == 'manual':
            lineas = [x.strip() for x in LOG_MANUAL.read_text(encoding='utf-8', errors='replace').splitlines() if x.strip()]
            detalle = lineas[-1] if lineas else ''
        e = {**e, 'estado': 'error', 'fin': e.get('inicio'), 'error': detalle or _("El respaldo se interrumpió antes de terminar.")}
    if e.get('estado') != 'error' or not e.get('fin'):
        return None
    fin = datetime.fromisoformat(e['fin'])
    if respaldos and respaldos[0]['fecha'] >= fin:
        return None                                          # después hubo un respaldo bueno
    paso = e.get('paso') if e.get('paso') in PASOS else PASOS[0]
    nombre_paso = {'conectar': _("conectar con la base"), 'exportar': _("exportar las tablas"),
                   'verificar': _("verificar el archivo")}[paso]
    dia, hora = _dia(fin), _hora(fin)
    return {
        'titulo':  (_("Falló hoy a las {h}") if dia == 'hoy' else _("Falló ayer a las {h}") if dia == 'ayer'
                    else _("Falló el {f} a las {h}")).format(h=hora, f=dia),
        'texto':   _("Falló al {paso} (paso {n} de {total}) a las {h}. Los respaldos anteriores no se tocaron.").format(
                       paso=nombre_paso, n=PASOS.index(paso) + 1, total=len(PASOS), h=hora),
        'error':   e.get('error', ''),
    }


def _ultimo_correcto_texto(r):
    """'El último correcto es de las 13:31' (hoy) o 'del 02/12/2026 a las 13:31'."""
    if _dia(r['fecha']) == 'hoy':
        return _("El último correcto es de las {h}").format(h=_hora(r['fecha']))
    fecha = date_format(timezone.localtime(r['fecha']).date(), 'd/m/Y')
    return _("El último correcto es del {f} a las {h}").format(f=fecha, h=_hora(r['fecha']))


def _proximo():
    """Tarjeta "Próximo automático": 'Hoy a las 23:00' / 'Mañana a las 23:00', o sin programar."""
    p = proximo_automatico()
    if not p:
        return {'valor': _("Sin programar"), 'detalle': _("Falta configurar RESPALDO_HORA en el servidor")}
    p = timezone.localtime(p)
    valor = _("Hoy a las {h}") if p.date() == timezone.localdate() else _("Mañana a las {h}")
    return {'valor': valor.format(h=date_format(p, 'H:i')), 'detalle': _("Tarea programada · todos los días")}


@login_required
@_solo_superusuario
def lista_respaldos(request):
    respaldos = _respaldos()
    corriendo = en_curso()
    # Mientras se respalda: los que se borrarán al terminar (todos desde el lugar CONSERVAR-1, porque llega uno nuevo)
    if corriendo and CONSERVAR:
        for r in respaldos[CONSERVAR - 1:]:
            r['borrar'] = True
    return render(request, 'login_app/respaldos.html', {
        'respaldos':  respaldos,
        'total':      sum(r['tamano'] for r in respaldos),
        'en_curso':   corriendo,
        'fallo':      _fallo(respaldos),
        'ultimo':     respaldos[0] if respaldos else None,
        'ultimo_ok':  _ultimo_correcto_texto(respaldos[0]) if respaldos else '',
        'proximo':    _proximo(),
        'conservar':  CONSERVAR,
        'a_borrar':   [r['nombre'] for r in respaldos if r.get('borrar')],
        'base':       settings.DATABASES['default']['NAME'],
    })


@login_required
@_solo_superusuario
def descargar_respaldo(request, nombre):
    if not _NOMBRE_VALIDO.fullmatch(nombre):
        raise Http404
    ruta = DIR_RESPALDOS / nombre
    if not ruta.is_file():
        raise Http404
    return FileResponse(ruta.open('rb'), as_attachment=True, filename=nombre,
                        content_type='application/octet-stream')


@login_required
@_solo_superusuario
@require_POST
def crear_respaldo(request):
    """Botón "Respaldar ahora": lanza `respaldar_bd` en segundo plano (pg_dump puede pasar del timeout de gunicorn)."""
    if en_curso():
        messages.warning(request, aviso(_("Respaldo en curso"), _("Ya se está generando un respaldo; espera a que termine")))
        return redirect('lista_respaldos')
    DIR_RESPALDOS.mkdir(exist_ok=True)
    CANCELAR.unlink(missing_ok=True)
    CANDADO.touch()          # se toma aquí para que la página ya lo vea "en curso" al volver
    usuario = request.user.get_full_name() or request.user.get_username()
    # "lanzado": si el comando se cae antes de escribir su propio estado, la pantalla lo muestra como interrumpido
    _escribir_estado({'estado': 'lanzado', 'paso': 'conectar', 'inicio': timezone.localtime().isoformat(),
                      'origen': 'manual', 'usuario': usuario})
    try:
        with open(LOG_MANUAL, 'w', encoding='utf-8') as log:
            proc = subprocess.Popen(
                [sys.executable, str(settings.BASE_DIR / 'manage.py'), 'respaldar_bd', '--candado-tomado',
                 '--usuario', usuario],
                cwd=settings.BASE_DIR, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
                env={**os.environ, 'PYTHONIOENCODING': 'utf-8'})   # el log siempre en UTF-8 (en Windows saldría en cp1252)
    except Exception:          # cualquier fallo al lanzar (no solo OSError): suelta el candado y avisa
        CANDADO.unlink(missing_ok=True)
        messages.error(request, aviso(_("No se pudo iniciar"), _("No se pudo lanzar el respaldo en el servidor")))
        return redirect('lista_respaldos')
    threading.Thread(target=proc.wait, daemon=True).start()   # recoge el proceso al terminar (sin procesos zombi)
    return redirect('lista_respaldos')


@login_required
@_solo_superusuario
@require_POST
def cancelar_respaldo(request):
    """Botón Cancelar: deja la marca .cancelar; el comando la ve, detiene pg_dump y borra su archivo a medias.
    Los respaldos guardados no se tocan (la retención solo corre si el respaldo termina bien)."""
    if not en_curso():
        return JsonResponse({'ok': False, 'error': _("No hay un respaldo en curso")}, status=409)
    CANCELAR.touch()
    return JsonResponse({'ok': True})


@login_required
@_solo_superusuario
def estado_respaldo(request):
    """Avance del respaldo (la pantalla lo consulta cada 2 s).
    pct: conectar ≈ 3 %; exportar 5–90 % por bytes escritos contra el respaldo anterior (o por tablas si es el
    primero); verificar 92 %. Nunca 100 % hasta que termina de verdad."""
    activo = en_curso()
    e = leer_estado()
    escritos = 0
    if activo and e.get('parcial'):
        try:
            escritos = (DIR_RESPALDOS / e['parcial']).stat().st_size
        except FileNotFoundError:
            pass                      # aún no se crea, o ya se renombró: la siguiente consulta lo ve
    segundos = 0
    if e.get('inicio'):
        segundos = max(0, int((timezone.now() - datetime.fromisoformat(e['inicio'])).total_seconds()))
    paso = e.get('paso') if e.get('paso') in PASOS else PASOS[0]
    referencia, tablas, total = e.get('referencia') or 0, e.get('tablas') or 0, e.get('tablas_total') or 0
    if paso == 'conectar':
        pct = 3
    elif paso == 'verificar':
        pct = 92
    else:
        frac = escritos / referencia if referencia else (tablas / total if total else 0)
        pct = 5 + round(85 * min(frac, 1))
    return JsonResponse({
        'en_curso':     activo,
        'estado':       e.get('estado', ''),       # 'corriendo' · 'ok' · 'error' · 'cancelado'
        'paso':         paso,
        'tablas':       tablas,
        'tablas_total': total,
        'escritos':     escritos,
        'referencia':   referencia,
        'segundos':     segundos,
        'pct':          min(pct, 95),
        'tamano':       e.get('tamano', 0),        # del respaldo terminado (para el aviso "Respaldo generado")
    })
