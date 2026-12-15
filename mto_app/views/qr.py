"""
QR de las tareas del Plan de mantenimiento. La etiqueta de cada tarea lleva una URL con área + código + rutina (la
llave única de una tarea, ver form_plan). Al escanearla con la cámara del celular se ve primero qué se escaneó y la
actividad que le toca (la de esta semana o la próxima); solo al confirmar ("Ir") lleva al Plan con su modal abierto.
Las etiquetas se imprimen desde Plan › Opciones › Imprimir etiquetas QR (qr_imprimir); la dirección que llevan sale
de settings.URL_SISTEMA (ver base_qr). En el celular también se pueden leer con el botón Escanear del Plan
(mto_app/js/qr/escaner_qr.js), que solo toma área + código + rutina y abre la tarea en este mismo servidor.
"""
import json
import re
from collections import Counter
from datetime import date, timedelta
from functools import lru_cache
from urllib.parse import urlencode

import segno
from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils.safestring import mark_safe
from django.utils.translation import gettext as _, gettext_lazy

from menu_app.avisos import aviso
from ..models import Area, PlanMantenimiento, RegistroEjecucion
from .backlog import _url_plan
from .utils import (
    INTERVALO, 
    lunes_de_semana, 
    numeros_ot_semana, 
    puede_ver_plan, 
    areas_visibles_mto, 
    area_del_plan
)

PLANTILLA_QR     = 'mto_app/qr/qr_tarea.html'
ESTADOS_CERRADOS = ('completada', 'cancelada', 'reagendada')   # esa semana ya no hay nada que hacer
HOSTS_LOCALES    = ('localhost', '127.0.0.1', '[::1]')
REDES_LOCALES    = ('192.168.', '10.', '172.')                   # la IP de la PC en la red de la planta

# Diseños de la etiqueta impresa (solo hoja carta): clave → (nombre en el selector, nombre corto para el resumen,
# tamaños en mm). El primer diseño y el primer tamaño de cada uno son los de inicio; las medidas internas están en
# qr_imprimir.css (.d-horizontal / .d-vertical / .d-compacta) para ese primer tamaño y escalan con los demás (--k).
# Cada tamaño dice la corrección de errores del QR: 'q' (más alta) en los chicos, donde el QR queda de menos de 30 mm.
DISENOS_ETIQUETA = {
    'horizontal': (gettext_lazy("A · Horizontal"), gettext_lazy("Horizontal"), ((100, 60, 'm'), (90, 54, 'm'), (75, 45, 'q'))),
    'vertical':   (gettext_lazy("B · Vertical"),   gettext_lazy("Vertical"),   ((60, 80, 'm'), (50, 66, 'm'), (75, 100, 'm'))),
    'compacta':   (gettext_lazy("C · Compacta"),   gettext_lazy("Compacta"),   ((100, 40, 'm'), (75, 30, 'q'))),
}
# Hoja carta menos los márgenes de 5 mm (@page de qr_imprimir.css) y los 5 mm entre etiquetas (gap de .qri-hoja)
HOJA_MM       = (215.9 - 2 * 5, 279.4 - 2 * 5)
SEPARACION_MM = 5


def etiquetas_por_hoja(ancho, alto):
    """Cuántas etiquetas de ancho × alto mm caben en la hoja: las mismas columnas que arma el grid (auto-fill) y las
    filas que entran en cada página."""
    columnas = int((HOJA_MM[0] + SEPARACION_MM) // (ancho + SEPARACION_MM))
    filas    = int((HOJA_MM[1] + SEPARACION_MM) // (alto + SEPARACION_MM))
    return columnas * filas


def _proxima_semana(plan, desde):
    """Lunes de la primera semana, a partir de `desde` (incluida), en que le toca la tarea según su frecuencia.
    None si la tarea no tiene semana y año de inicio. Mismo criterio que _planes_que_tocan."""
    if not plan.semana_inicio or not plan.anio_inicio:
        return None
    try:
        inicio = lunes_de_semana(plan.anio_inicio, plan.semana_inicio)
    except ValueError:
        return None
    if desde <= inicio:
        return inicio
    paso    = INTERVALO.get(plan.frecuencia, 1)
    semanas = (desde - inicio).days // 7
    return inicio + timedelta(weeks=-(-semanas // paso) * paso)   # redondea hacia arriba al siguiente múltiplo


def _semana(plan, lunes, registro, numeros, lunes_actual):
    """Una semana de la tarea para la pantalla: etiqueta, fechas, No. de OT, estatus, responsable y enlace al Plan.
    Estatus como en el Cronograma: el del registro si ya se cerró (completada, cancelada o reagendada); si no,
    Programada en semanas futuras, No realizada en pasadas sin registro y Pendiente en lo demás."""
    iso = lunes.isocalendar()
    if registro and registro.estado in ESTADOS_CERRADOS:
        estado, estado_txt = registro.estado, registro.get_estado_display()
    elif lunes > lunes_actual:
        estado, estado_txt = 'programada', _('Programada')
    elif lunes < lunes_actual and not registro:
        estado, estado_txt = 'no_realizada', _('No realizada')
    else:
        estado, estado_txt = 'pendiente', _('Pendiente')
    reagendada = ''
    if registro and registro.reagendada_semana and registro.reagendada_anio:
        reagendada = _('S%(num)s/%(anio)s') % {'num': registro.reagendada_semana, 'anio': registro.reagendada_anio}
    return {
        'lunes':       lunes,
        'domingo':     lunes + timedelta(days=6),
        'etiqueta':    _('S%(num)s/%(anio)s') % {'num': iso[1], 'anio': iso[0]},
        'ot':          numeros[lunes].get(plan.id, '—'),
        'estado':      estado,
        'estado_txt':  estado_txt,
        'responsable': registro.nombre_responsable() if registro else '',
        'fecha':       registro.fecha_ejecucion if registro else None,   # cuándo se hizo (completada)
        'reagendada':  reagendada,                                        # a qué semana se movió (reagendada)
        'cerrada':     estado in ESTADOS_CERRADOS,
        'url':         _url_plan(plan, iso[1], iso[0]),
    }


@login_required
def qr_tarea(request):
    """Pantalla al escanear la etiqueta de una tarea (?area=&codigo=&rutina=). Casos de la plantilla:
    no_existe · sin_permiso · sin_programa · esta_semana (le toca) · proxima (no le toca: cuántas semanas faltan) ·
    atrasada (no le toca, pero la última semana que le tocaba quedó sin hacer: lleva a esa) · cerrada (la de esta
    semana ya se completó, canceló o reagendó: ofrece la siguiente)."""
    area_id = request.GET.get('area', '').strip()
    codigo  = request.GET.get('codigo', '').strip()
    rutina  = request.GET.get('rutina', '').strip()
    area    = Area.objects.filter(pk=area_id).first() if area_id.isdigit() else None
    # Cancelar / ✕: al Plan de esa área, donde está el botón Escanear
    url_salir = reverse('mto:lista_plan') + (f'?area={area.id}' if area else '')
    ctx     = {'codigo': codigo, 'rutina': rutina, 'area': area, 'url_salir': url_salir}

    if area is None or not codigo:
        return render(request, PLANTILLA_QR, {**ctx, 'caso': 'no_existe'}, status=404)
    # Primero el permiso: a quien no ve esa área no se le dice si la tarea existe
    if not puede_ver_plan(request) or not areas_visibles_mto(request).filter(pk=area.pk).exists():
        return render(request, PLANTILLA_QR, {**ctx, 'caso': 'sin_permiso'}, status=403)

    plan = (PlanMantenimiento.objects.select_related('area')
            .filter(area=area, codigo=codigo, rutina=rutina, activo=True).first())
    if plan is None:
        return render(request, PLANTILLA_QR, {**ctx, 'caso': 'no_existe'}, status=404)

    ctx['intervalo'] = INTERVALO.get(plan.frecuencia, 1)                 # "Trimestral · cada 13 semanas"
    hoy          = date.today()
    lunes_actual = hoy - timedelta(days=hoy.weekday())
    toca         = _proxima_semana(plan, lunes_actual)
    if toca is None:
        return render(request, PLANTILLA_QR, {**ctx, 'plan': plan, 'caso': 'sin_programa'})

    # La semana que toca, la siguiente (por si la de esta semana ya está cerrada) y, si esta semana no le toca, la
    # última que sí le tocaba (para "Atrasada"; solo si la tarea ya había empezado): registros y No. de OT de todas
    paso            = ctx['intervalo']
    siguiente_lunes = _proxima_semana(plan, toca + timedelta(weeks=1))
    anterior        = toca - timedelta(weeks=paso)
    if toca == lunes_actual or anterior < lunes_de_semana(plan.anio_inicio, plan.semana_inicio):
        anterior = None
    lunes_lista = [x for x in (toca, siguiente_lunes, anterior) if x]
    registros   = {r.semana_inicio: r for r in RegistroEjecucion.objects.filter(plan=plan, semana_inicio__in=lunes_lista)}
    planes_area = list(PlanMantenimiento.objects.select_related('area').filter(activo=True, area=area))
    numeros     = {lunes: numeros_ot_semana(planes_area, lunes) for lunes in lunes_lista}

    def semana_de(lunes):
        return _semana(plan, lunes, registros.get(lunes), numeros, lunes_actual)
    
    semana, siguiente, faltan = semana_de(toca), None, 0
    if toca == lunes_actual:
        caso = 'esta_semana'
        if semana['cerrada']:
            caso, siguiente = 'cerrada', semana_de(siguiente_lunes)
    else:
        caso, faltan = 'proxima', (toca - lunes_actual).days // 7
        if anterior and not semana_de(anterior)['cerrada']:
            # La que no se hizo va primero ("Iniciar actividad" lleva a esa); la que viene queda como siguiente
            caso, semana, siguiente = 'atrasada', semana_de(anterior), semana

    return render(request, PLANTILLA_QR, {**ctx, 'plan': plan, 'caso': caso, 'semana': semana,
                                          'siguiente': siguiente, 'semanas_faltan': faltan})

def base_qr(request):
    """(dirección con la que empiezan los QR, si es la de respaldo). Primero settings.URL_SISTEMA; si falta, el primer
    origen https de CSRF_TRUSTED_ORIGINS (el dominio de producción); si tampoco hay, la dirección desde la que se
    imprime, que puede ser localhost o una IP que los celulares no abren (la hoja avisa)."""
    
    if settings.URL_SISTEMA:
        return settings.URL_SISTEMA, False
    for origen in settings.CSRF_TRUSTED_ORIGINS:
        if origen.startswith('https://') and '*' not in origen:
            return origen.rstrip('/'), False
    return request.build_absolute_uri('/').rstrip('/'), True


def url_qr(base, plan):
    """URL absoluta que lleva el QR de una tarea (la pantalla qr_tarea)."""
    consulta = urlencode({'area': plan.area_id, 'codigo': plan.codigo, 'rutina': plan.rutina})
    return f"{base}{reverse('mto:qr_tarea')}?{consulta}"


@lru_cache(maxsize=2048)
def _svg_qr(url, error):
     """SVG del QR de una URL con la corrección de errores dada ('m' o 'q'). Lo genera segno a partir de nuestra URL:
     no lleva texto del usuario sin escapar. Sin borde: la zona blanca de la etiqueta impresa se la agrega
     qr_imprimir.js (4 módulos alrededor). Se guarda en la memoria del proceso porque segno tarda de 5 a 8 ms por QR
     (casi todo en probar las 8 máscaras y quedarse con la mejor) y la hoja de etiquetas pide dos por tarea; la URL
     solo cambia si cambian el área, el código o la rutina, y entonces es otra llave."""
     return mark_safe(segno.make(url, error=error).svg_inline(scale=1, border=0, omitsize=True))


@login_required
def qr_imprimir(request):
    """Pantalla para elegir e imprimir las etiquetas QR de las tareas activas del área elegida en el Plan
    (area_del_plan). En pantalla van en tarjetas agrupadas por locación, con buscador y filtros de locación y tipo
    (el prefijo del código: PEH, EEE, IWC…). Cada etiqueta lleva el QR (SVG de segno; corrección de errores media,
    aguanta algo de suciedad o rayones, y otro con corrección alta para los tamaños chicos). La hoja que se imprime la
    arma qr_imprimir.js con las seleccionadas, en el diseño y tamaño elegidos, y sale con el diálogo del navegador."""
    if not puede_ver_plan(request):
        messages.error(request, aviso(_("Sin permiso"), _("No tienes permiso para ver esta sección")))
        return redirect('mto:dashboard')

    area_id = area_del_plan(request)
    area    = Area.objects.filter(pk=area_id).first() if area_id else None
    planes  = list(PlanMantenimiento.objects.filter(activo=True, area=area)) if area else []

    base, respaldo = base_qr(request)
    por_locacion = {}                                   # locación → etiquetas, en el orden del Plan
    for plan in planes:
        url = url_qr(base, plan)
        por_locacion.setdefault((plan.locacion or '').strip(), []).append({
            'plan':   plan,
            'svg':    _svg_qr(url, 'm'),
            'svg_q':  _svg_qr(url, 'q'),   # para los tamaños chicos (DISENOS_ETIQUETA con 'q')
            'tipo':   _tipo(plan.codigo),
            'buscar': ' '.join(filter(None, (plan.rutina, plan.codigo, plan.nombre_equipo, plan.locacion))).lower(),
        })
    # Locaciones en orden alfabético; las tareas sin locación, al final
    grupos = [{'locacion': loc, 'etiquetas': lista}
              for loc, lista in sorted(por_locacion.items(), key=lambda g: (not g[0], g[0].lower()))]

    # Opciones de los filtros (FilterSelect, mto_app/_filter_select.html); a la derecha, cuántas etiquetas tiene cada una.
    # El valor de la locación es el número de su grupo (data-grupo de la plantilla), así "Sin locación" no choca con "Todas".
    por_tipo = Counter(e['tipo'] for g in grupos for e in g['etiquetas'] if e['tipo'])
    opciones_loc  = [{'value': str(i), 'label': g['locacion'] or _("Sin locación"), 'meta': len(g['etiquetas'])}
                     for i, g in enumerate(grupos, 1)]
    opciones_tipo = [{'value': t, 'label': t, 'meta': n} for t, n in sorted(por_tipo.items())]
    
    # Diseño y tamaño: un FilterSelect de diseño y uno de tamaño por diseño (la plantilla solo muestra el del diseño
    # elegido). Para qr_imprimir.js, por diseño: su nombre corto y, por tamaño, medidas, escala (--k, respecto al
    # primer tamaño del diseño), etiquetas por hoja y si el QR va con corrección alta.
    opciones_diseno, disenos, config = [], [], {}
    for i, (clave, (nombre, corto, tamanos)) in enumerate(DISENOS_ETIQUETA.items()):
        opciones_diseno.append({'value': clave, 'label': str(nombre), 'meta': _("Recomendada") if i == 0 else ''})
        ancho_base = tamanos[0][0]
        config[clave] = {'nombre': str(corto), 'tamanos': {}}
        opciones = []
        for ancho, alto, error in tamanos:
            valor, texto, n = f'{ancho}x{alto}', f'{ancho} × {alto} mm', etiquetas_por_hoja(ancho, alto)
            opciones.append({'value': valor, 'label': texto, 'meta': _("%(n)s por hoja") % {'n': n}})
            config[clave]['tamanos'][valor] = {'w': ancho, 'h': alto, 'k': round(ancho / ancho_base, 4),
                                               'n': n, 'q': error == 'q', 'texto': texto}
        disenos.append({'clave': clave, 'fs_id': f'qri-fs-tam-{clave}', 'opciones': opciones,
                        'inicial': opciones[0]['value'], 'inicial_label': opciones[0]['label']})

    host = request.get_host().split(':')[0]
    return render(request, 'mto_app/qr/qr_imprimir.html', {
        'area':            area,
        'grupos':          grupos,
        'total':           len(planes),
        'opciones_loc':    opciones_loc,
        'opciones_tipo':   opciones_tipo,
        'opciones_diseno': opciones_diseno,
        'diseno_inicial':  opciones_diseno[0]['value'],
        'diseno_label':    opciones_diseno[0]['label'],
        'disenos':         disenos,
        'disenos_json':    json.dumps(config),
        'host':            request.get_host(),
        'host_local':      respaldo and (host in HOSTS_LOCALES or host.startswith(REDES_LOCALES)),
        'url_plan':        reverse('mto:lista_plan') + (f'?area={area.id}' if area else ''),
    })


def _tipo(codigo):
    """Tipo de la tarea para el filtro de la hoja de etiquetas: las letras con que empieza el código (PEH-001 → PEH)."""
    m = re.match(r'[A-Za-z]+', codigo or '')
    return m.group(0).upper() if m else ''
