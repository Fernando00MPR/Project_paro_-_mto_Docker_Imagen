import calendar
from datetime import date, timedelta, datetime
from collections import defaultdict
from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import render, redirect
from django.views.decorators.http import require_POST
from django.contrib.auth.models import User
from django.utils.formats import date_format
from django.utils.translation import gettext as _
from django.utils.translation import gettext_lazy
import json

from ..models import Area, Paro, RegistroProduccion, TargetIndicador, CatalogoEquipo, RegistroHoraHora
from login_app.permisos import get_perfil
from .registro_produccion import (
    RESPONSABLES_MANT, 
    _area_hora_hora_id, 
    _catalogo_area, 
    _en_idioma, 
    _equipos_del_registro, 
    _paros_del_registro,
)
from .indicadores_formulas import formulas_indicadores


INDICADORES = [
    ('downtime',         gettext_lazy('Downtime %')),
    ('eficiencia_skids', gettext_lazy('Eficiencia de skids %')),
    ('disponibilidad',   gettext_lazy('Disponibilidad %')),
    ('mttr',             gettext_lazy('MTTR (min)')),
    ('mtbf',             gettext_lazy('MTBF (h)')),
    ('t_muerto_mant',    gettext_lazy('Tiempo perdido mantenimiento (min)')),
    ('planeado',         gettext_lazy('Tiempo de planificación (min)')),
    
]

# Segmented "Indicador en gráfica" (escritorio): nombre y unidad por separado.
INDICADORES_SEG = [
    ('downtime',         gettext_lazy('Downtime'),                     '%'),
    ('eficiencia_skids', gettext_lazy('Eficiencia de skids'),          '%'),
    ('disponibilidad',   gettext_lazy('Disponibilidad'),               '%'),
    ('mttr',             'MTTR',                                       '(min)'),
    ('mtbf',             'MTBF',                                       '(h)'),
    ('t_muerto_mant',    gettext_lazy('Tiempo perdido mantenimiento'), '(min)'),
    ('planeado',         gettext_lazy('Tiempo de planificación'),      '(min)'),
]

# "Indicador en gráfica" (escritorio): estos van en el botón «Más»; el resto queda a la vista en el segmentado.
# Para mover un indicador de un grupo a otro basta con cambiar este conjunto.
INDICADORES_MAS = {'t_muerto_mant', 'planeado'}

# Eficiencia de skids (solo el área de Hora x hora): skids corridos ÷ (horas corridas × 65) × 100.
# El 65 es solo de Indicadores: la pantalla de Hora x hora calcula su propia eficiencia con 63 (views/hora_hora.py).
SKIDS_POR_HORA_IND = 65
SOLO_HORA_HORA     = {'eficiencia_skids'}      # indicadores que solo existen en el área de Hora x hora


def _eficiencia_skids(skids, horas):
    """Skids corridos ÷ (horas corridas × 65) × 100; None si no hubo horas capturadas."""
    return round(skids / (horas * SKIDS_POR_HORA_IND) * 100, 1) if horas else None


def _fuera_de_target(indicador, valor, target):
    """Downtime, MTTR y T. perdido: fuera si ≥ target · Disponibilidad y MTBF: fuera si < target.
    None si no hay valor o no hay target (mismo criterio que escritorio)."""
    if valor is None or target is None:
        return None
    if indicador in ('downtime', 'mttr', 't_muerto_mant'):
        return valor >= target
    if indicador in ('disponibilidad', 'mtbf', 'eficiencia_skids'):
        return valor < target
    return None


def _ipm_fase(clave, nombre, texto, inicio, fin, estatus, hoy, estatus_txt):
    """Una acción (Contención / Correctiva / Preventiva) para la tarjeta del celular, solo lectura.
    Mismo criterio que renderCeldaRango de escritorio: sin inicio y sin estatus fijado a mano el punto va gris;
    duración (contando los dos días) solo en En proceso y Cerrada."""
    derivado = 'p' if not inicio else ('e' if not fin else 'c')
    punto = 'n' if (not inicio and estatus == derivado) else estatus
    fechas, dur = '', None
    if inicio:
        fechas = inicio.strftime('%d/%m') + '–' + (fin.strftime('%d/%m') if fin else '…')
        if estatus in ('e', 'c'):
            dur = ((fin or hoy) - inicio).days + 1
    return {'clave': clave, 'nombre': nombre, 'texto': texto or '', 'fechas': fechas, 'dur': dur,
            'punto': punto, 'estatus_txt': estatus_txt.get(estatus, '')}


def _muerto_y_kpis_mant(paros, equipos, turno, hora_inicio, hora_fin):
    """Tiempo muerto y paros de mantenimiento de un registro en una sola pasada, con la MISMA regla que
    Tiempo de producción (registro_produccion._paros_del_registro): paros aceptados, del mismo turno,
    dentro del horario y de los equipos del registro (equipos=None: toda el área)."""
    muerto = 0
    n_paros_mant = 0
    t_muerto_mant = 0
    for p in _paros_del_registro(paros, equipos, turno, hora_inicio, hora_fin):
        tiempo = p.tiempo_minutos or 0
        muerto += tiempo
        if p.responsable in RESPONSABLES_MANT:
            n_paros_mant += 1
            t_muerto_mant += tiempo
    return muerto, n_paros_mant, t_muerto_mant


class _Filtro:

    """Filtros de la pantalla según cómo captura el área (Area.modo_produccion). Se usa como función
    reg -> bool (¿pasa los filtros?) y además dice de qué equipos se cuentan los paros de cada registro.
    Cada registro se ve como "sus equipos" (_equipos_del_registro), así los registros viejos de otro nivel
    también caen en el filtro correcto:
    - Sub área: entra si ALGUNO de sus equipos es de esa sub área.
    - Línea (solo en áreas por línea): entra si TODOS sus equipos son de esa línea.
    - Equipo: entra si el equipo es parte del registro. El tiempo programado es el del registro y el tiempo
      muerto, solo los paros de ese equipo (por sub área / línea el registro es de todo el grupo).
    "Área completa" solo entra sin filtros (no se puede repartir entre sub áreas, equipos ni líneas)."""

    def __init__(self, modo, catalogo, sub_area_sel='', linea_sel='', equipo_sel=''):
        self.catalogo  = catalogo
        self.grupo_sub = _equipos_del_registro('sub_area', sub_area_sel, catalogo) if sub_area_sel else None
        self.grupo_lin = _equipos_del_registro('linea', linea_sel, catalogo) if linea_sel and modo == 'linea' else None
        self.grupo_eq  = _nombres_equipo(catalogo, equipo_sel) if equipo_sel else None   
        self.un_equipo = self.grupo_eq is not None

    def equipo_del(self, reg):
        return _equipos_del_registro(reg.nivel, reg.equipo or '', self.catalogo)

    def __call__(self, reg):
        if self.grupo_sub is None and self.grupo_lin is None and self.grupo_eq is None:
            return True
        eqs = self.equipo_del(reg)
        if eqs is None:
            return False
        if self.grupo_sub is not None and not (eqs & self.grupo_sub):
            return False
        if self.grupo_lin is not None and not (eqs <= self.grupo_lin):
            return False
        if self.grupo_eq is not None and not (eqs & self.grupo_eq):
            return False
        return True

    def equipos_a_contar(self, reg):
        """Equipos cuyos paros cuentan para el registro: con un equipo elegido, solo ese."""
        return self.grupo_eq if self.grupo_eq is not None else self.equipo_del(reg)


def _nombres_equipo(catalogo, nombre):
    """Nombre del equipo en es y en (minúsculas), buscado en el catálogo; si no está, el texto tal cual."""
    n = nombre.lower()
    for e in catalogo:
        nombres = {x.lower() for x in (e['equipo_es'], e['equipo_en']) if x}
        if n in nombres:
            return nombres
    return {n}


def _equipos_de(catalogo, sub_area_sel, linea_sel):
    s, l = (sub_area_sel or '').lower(), (linea_sel or '').lower()
    nombres = {}
    for e in catalogo:
        if s and s not in ((e['sub_area_es'] or '').lower(), (e['sub_area_en'] or '').lower()):
            continue
        if l and (e['linea'] or '').lower() != l:
            continue
        nom = _en_idioma(e['equipo_es'], e['equipo_en']) or e['equipo']
        if nom:
            nombres.setdefault(nom.lower(), nom)
    return sorted(nombres.values(), key=str.lower)


def _lineas_de(catalogo, sub_area_sel):
    """Líneas del catálogo del área (opciones del filtro "Línea"); con sub área elegida, solo las que tienen
    equipos en ella."""
    s = (sub_area_sel or '').lower()
    lineas = {}
    for e in catalogo:
        lin = (e['linea'] or '').strip()
        if lin and (not s or s in ((e['sub_area_es'] or '').lower(), (e['sub_area_en'] or '').lower())):
            lineas.setdefault(lin.lower(), lin)
    return sorted(lineas.values(), key=str.lower)


def _planeado_y_muerto_hora_hora(area_id, fecha_ini, fecha_fin):
    """
    Para el área configurada en Hora x Hora (sin RegistroProduccion propio):
    'planeado' (minutos) sale de las horas con registro capturado en
    RegistroHoraHora (día+noche) × 60 y 'skids' es la suma de lo capturado en esas horas; 'muerto' (minutos) es la suma directa
    de Paro.tiempo_minutos de esa área/día — sin ventana de equipo/hora, ya
    que hora x hora no maneja ese concepto. 't_muerto_mant'/'n_paros_mant'
    aplican el mismo criterio de RESPONSABLES_MANT que _muerto_y_kpis_mant,
    también sin ventana de equipo. Devuelve {fecha: (planeado, muerto, t_muerto_mant, n_paros_mant, skids)}.
    """
    horas_por_fecha = defaultdict(int)
    skids_por_fecha = defaultdict(int)
    for r in RegistroHoraHora.objects.filter(
        area_id=area_id, fecha__gte=fecha_ini, fecha__lte=fecha_fin
        ).values('fecha', 'valor'):
        horas_por_fecha[r['fecha']] += 1
        skids_por_fecha[r['fecha']] += r['valor'] or 0

    muerto_por_fecha        = defaultdict(int)
    t_muerto_mant_por_fecha = defaultdict(int)
    n_paros_mant_por_fecha  = defaultdict(int)
    for p in Paro.objects.filter(
        area_id=area_id, fecha__gte=fecha_ini, fecha__lte=fecha_fin, estatus='verde'
    ).values('fecha', 'tiempo_minutos', 'responsable'):
        tiempo = p['tiempo_minutos'] or 0
        muerto_por_fecha[p['fecha']] += tiempo
        if p['responsable'] in RESPONSABLES_MANT:
            t_muerto_mant_por_fecha[p['fecha']] += tiempo
            n_paros_mant_por_fecha[p['fecha']]  += 1
    
    resultado = {}
    d = fecha_ini
    while d <= fecha_fin:
        resultado[d] = (
            horas_por_fecha.get(d, 0)* 60, 
            muerto_por_fecha.get(d, 0),
            t_muerto_mant_por_fecha.get(d, 0),
            n_paros_mant_por_fecha.get(d, 0),
            skids_por_fecha.get(d, 0),
            )
        d += timedelta(days=1)

    return resultado


def _kpis_hora_hora_para_rango(area_id, fecha_ini, fecha_fin):
    """
    Mismo shape de salida que _kpis_para_rango, pero para el área de Hora
    x Hora: planeado/muerto/t_muerto_mant/n_paros_mant salen de
    _planeado_y_muerto_hora_hora. MTBF no divide por equipos_unicos (hora x
    hora no distingue equipos), equivalente a tratarla como 1 sola línea.
    """

    por_fecha      = _planeado_y_muerto_hora_hora(area_id, fecha_ini, fecha_fin)
    total_planeado = sum(v[0] for v in por_fecha.values())
    total_muerto   = sum(v[1] for v in por_fecha.values())
    t_muerto_mant  = sum(v[2] for v in por_fecha.values())
    n_paros_mant   = sum(v[3] for v in por_fecha.values())
    total_skids    = sum(v[4] for v in por_fecha.values())
    total_horas    = total_planeado // 60

    downtime = round(total_muerto / total_planeado * 100, 1) if total_planeado else None
    disp     = round(100 - downtime, 1) if downtime is not None else None

    mttr = round(t_muerto_mant / n_paros_mant, 1) if n_paros_mant else (0 if total_planeado else None)
    mtbf = round((total_planeado - t_muerto_mant) / n_paros_mant / 60 , 1) if n_paros_mant else round(total_planeado / 60, 1) if total_planeado else None

    return { 
        'downtime':        downtime,
        'disponibilidad':  disp,
        'mttr':            mttr,
        'mtbf':            mtbf,
        't_muerto_mant':   t_muerto_mant if total_planeado else None,
        'planeado':        total_planeado if total_planeado else None,
        # Parciales para el panel «Cómo se calcula» (indicadores_formulas.py)
        'muerto':          total_muerto if total_planeado else None,
        'n_paros_mant':    n_paros_mant,
        'equipos':         1,
        'eficiencia_skids': _eficiencia_skids(total_skids, total_horas),
        'skids':           total_skids if total_planeado else None,
        'horas':           total_horas if total_planeado else None,
        'skids_por_hora':  SKIDS_POR_HORA_IND,
    }


def _kpis_para_rango(fecha_ini, fecha_fin, registros_qs, paros_qs, pasa, catalogo):
    """Agrega downtime/disponibilidad/MTTR/MTBF para un rango de fechas,
    con la misma fórmula ponderada (sobre totales, no promedio de % diarios)
    que usa la vista de detalle por día.
    `pasa` es el filtro de la pantalla (_Filtro); `catalogo` el del área (_catalogo_area)."""

    regs = [r for r in registros_qs if fecha_ini <= r.fecha <= fecha_fin and pasa(r)]

    paros_por_fecha = defaultdict(list)
    for p in paros_qs:
        if fecha_ini <= p.fecha <= fecha_fin:
            paros_por_fecha[p.fecha].append(p)

    total_planeado = 0
    total_muerto   = 0
    t_muerto_mant  = 0
    n_paros_mant   = 0

    for reg in regs:
        paros_dia = paros_por_fecha[reg.fecha]
        # con un equipo elegido, solo sus paros
        equipos   = pasa.equipos_a_contar(reg)
        muerto, n_mant, t_mant = _muerto_y_kpis_mant(paros_dia, equipos, reg.turno, reg.hora_inicio, reg.hora_fin)
        planeado = reg.tiempo_planeado
        total_planeado += planeado
        total_muerto   += muerto

        t_muerto_mant  += t_mant
        n_paros_mant   += n_mant

    equipos_unicos = 1 if pasa.un_equipo else len(set(r.equipo for r in regs))
    downtime = round(total_muerto / total_planeado * 100, 1) if total_planeado else None
    disp     = round(100 - downtime, 1) if downtime is not None else None
    mttr     = round(t_muerto_mant / n_paros_mant, 1) if n_paros_mant else (0 if total_planeado else None)
    mtbf     = round((total_planeado - t_muerto_mant) / n_paros_mant / 60 / max(equipos_unicos, 1), 1) if n_paros_mant else round(total_planeado / 60 / max(equipos_unicos, 1), 1) if total_planeado else None

    return {
        'downtime':       downtime,
        'disponibilidad': disp,
        'mttr':           mttr,
        'mtbf':           mtbf,
        't_muerto_mant':  t_muerto_mant if total_planeado else None,
        'planeado':       total_planeado if total_planeado else None,
        # Parciales para el panel «Cómo se calcula» (indicadores_formulas.py)
        'muerto':         total_muerto if total_planeado else None,
        'n_paros_mant':   n_paros_mant,
        'equipos':        max(equipos_unicos, 1),
        'eficiencia_skids': None,       # solo existe en el área de Hora x hora
    }


@login_required
def indicadores_produccion(request):
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)

    if not es_admin and not (perfil and perfil.ver_indicadores):
        return redirect('paros:lista_paros')

    if es_admin:
        areas = Area.objects.all()
    else:
        areas = perfil.areas_produccion.all() if perfil else Area.objects.none()

    area_id      = request.GET.get('area', '')
    periodo      = request.GET.get('periodo', 'mes')
    semana_num   = request.GET.get('semana_num', '')
    fecha_desde  = request.GET.get('fecha_desde', '')
    fecha_hasta  = request.GET.get('fecha_hasta', '')
    indicador    = request.GET.get('indicador', 'downtime')
    equipo_sel   = request.GET.get('equipo', '')
    linea_sel    = request.GET.get('linea', '')
    sub_area_sel = request.GET.get('sub_area', '')
    mes_num      = request.GET.get('mes_num', '')
    anio_mes     = request.GET.get('anio_mes', '')

    hoy = date.today()

    if periodo == 'semana':
        d_desde = hoy - timedelta(days=hoy.weekday())
        d_hasta = d_desde + timedelta(days=6)
    elif periodo == 'mes':
        d_desde = hoy.replace(day=1)
        d_hasta = hoy
    elif periodo == 'semana_num' and semana_num:
        try:
            sn = int(semana_num)
            d_desde = date.fromisocalendar(hoy.year, sn, 1)
            d_hasta = date.fromisocalendar(hoy.year, sn, 7)
        except:
            d_desde = hoy - timedelta(days=7)
            d_hasta = hoy
    elif periodo == 'semanas':
        d_desde = date(hoy.year, 1, 1)
        d_hasta = hoy
    elif periodo == 'mes_elegido':
        try:
            mn = int(mes_num) if mes_num else hoy.month
            an = int(anio_mes) if anio_mes else hoy.year
        except (ValueError, TypeError):
            mn, an = hoy.month, hoy.year
        ultimo_dia = calendar.monthrange(an, mn)[1]
        d_desde    = date(an, mn, 1)
        d_hasta    = date(an, mn, ultimo_dia)
    elif periodo == 'custom' and fecha_desde and fecha_hasta:
        try:
            d_desde = date.fromisoformat(fecha_desde)
            d_hasta = date.fromisoformat(fecha_hasta)
        except:
            d_desde = hoy - timedelta(days=7)
            d_hasta = hoy
    else:
        d_desde = hoy.replace(day=1)
        d_hasta = hoy

    area_sel = None
    if area_id:
        try:
            area_sel = areas.get(id=area_id)
        except:
            pass
    if not area_sel:
        area_sel = next(iter(areas), None)

    datos_dias = []

    subareas_disponibles = list(
        CatalogoEquipo.objects.filter(area=area_sel).exclude(sub_area='')
        .values_list('sub_area', flat=True).distinct().order_by('sub_area')
        ) if area_sel else []

    # Cómo captura el área: los filtros y el cálculo siguen ese modo (ver _Filtro)
    modo     = area_sel.modo_produccion if area_sel else 'equipo'
    catalogo = _catalogo_area(area_sel.id) if area_sel else []

    if modo != 'linea':
        # el filtro "Línea" solo existe en las áreas por línea
        linea_sel = ''
    pasa     = _Filtro(modo, catalogo, sub_area_sel, linea_sel, equipo_sel)
    pasa_sub = _Filtro(modo, catalogo, sub_area_sel)
    # lo más específico elegido; vacío = "Indicador general"
    filtro_txt = equipo_sel or linea_sel

    equipos_periodo = []
    lineas_periodo  = []
    area_hh_id = _area_hora_hora_id()
    es_area_hh = False

    if area_sel:
        es_area_hh = area_hh_id is not None and area_sel.id == area_hh_id
        if indicador in SOLO_HORA_HORA and not es_area_hh:
            indicador = 'downtime'          # p. ej. al cambiar del área de Hora x hora a otra

        registros_list = list(RegistroProduccion.objects.filter(
            area=area_sel, fecha__gte=d_desde, fecha__lte=d_hasta
        ).order_by('fecha'))

        # Opciones: Línea, las del catálogo (de la sub área elegida). Equipo: por equipo, los que tienen registro
        # (dentro de la sub área); por sub área / línea, los del catálogo de la sub área y la línea elegidas
        if modo == 'linea':
            lineas_periodo = _lineas_de(catalogo, sub_area_sel)
        if modo == 'equipo':
            equipos_periodo = sorted({r.equipo for r in registros_list if r.equipo and r.nivel == 'equipo' and pasa_sub(r)})
        else:
            equipos_periodo = _equipos_de(catalogo, sub_area_sel, linea_sel)

        regs_por_fecha = defaultdict(list)
        for r in registros_list:
            regs_por_fecha[r.fecha].append(r)

        paros_rango = list(Paro.objects.filter(area=area_sel, fecha__gte=d_desde, fecha__lte=d_hasta))
        paros_por_fecha = defaultdict(list)
        for p in paros_rango:
            paros_por_fecha[p.fecha].append(p)

        hh_por_fecha = _planeado_y_muerto_hora_hora(area_sel.id, d_desde, d_hasta) if es_area_hh else {}

        fechas_rango = []
        d = d_desde
        while d <= d_hasta:
            fechas_rango.append(d)
            d += timedelta(days=1)

        for fecha in fechas_rango:

            if es_area_hh:
                # Área de Hora x Hora: no tiene RegistroProduccion propio, así
                # que "planeado" sale de las horas capturadas y "muerto"/
                # "t_muerto_mant" de los Paros del día directamente (ver
                # _planeado_y_muerto_hora_hora). equipos_unicos=0 hace que
                # max(equipos_unicos, 1) equivalga a tratarla como 1 sola línea.

                regs_dia = []
                equipos_unicos = 0
                total_planeado, total_muerto, t_muerto_mant, n_paros_mant, skids = hh_por_fecha.get(fecha, (0, 0, 0, 0, 0))
                ef_skids = _eficiencia_skids(skids, total_planeado // 60)
                mttr = round(t_muerto_mant / n_paros_mant, 1) if n_paros_mant else (0 if total_planeado else None)
                mtbf = round((total_planeado - t_muerto_mant) / n_paros_mant / 60 / max(equipos_unicos, 1), 1) if n_paros_mant else round(total_planeado / 60 / max(equipos_unicos, 1), 1) if total_planeado else None
                
            else:

                regs_dia  = [r for r in regs_por_fecha[fecha] if pasa(r)]
                skids, ef_skids = 0, None
                paros_dia = paros_por_fecha[fecha]

                total_planeado = 0
                total_muerto   = 0
                t_muerto_mant  = 0
                n_paros_mant   = 0

                for reg in regs_dia:
                    equipos       = pasa.equipos_a_contar(reg)
                    planeado      = reg.tiempo_planeado
                    total_planeado += planeado

                    muerto, n_mant, t_mant = _muerto_y_kpis_mant(paros_dia, equipos, reg.turno, reg.hora_inicio, reg.hora_fin)
                    total_muerto   += muerto
                    t_muerto_mant  += t_mant
                    n_paros_mant   += n_mant

                equipos_unicos = (1 if regs_dia else 0) if pasa.un_equipo else len(set(reg.equipo for reg in regs_dia))
                mttr     = round(t_muerto_mant / n_paros_mant, 1) if n_paros_mant else (0 if total_planeado else None)
                mtbf     = round((total_planeado - t_muerto_mant) / n_paros_mant / 60 / max(equipos_unicos, 1), 1) if n_paros_mant else round(total_planeado / 60 / max(equipos_unicos, 1), 1) if total_planeado else None
                
            downtime = round(total_muerto / total_planeado * 100, 1) if total_planeado else (0 if regs_dia else None)
            disp     = round(100 - downtime, 1) if downtime is not None else None

            datos_dias.append({
                'fecha':           fecha.strftime('%d/%m/%y'),
                'fecha_lbl':       fecha.strftime('%d/%m'),
                'dia_semana':      date_format(fecha, 'l'),
                'planeado':        total_planeado,
                'muerto':          total_muerto,
                'downtime':        downtime,
                'disponibilidad':  disp,
                't_muerto_mant':   t_muerto_mant,
                'mttr':            mttr,
                'mtbf':            mtbf,
                'n_paros_mant':    n_paros_mant,
                'eficiencia_skids': ef_skids,
                'skids':           skids,
                'tiene_registros': total_planeado > 0,
                'semana':          fecha.isocalendar()[1],
                'equipos_unicos':  equipos_unicos,
                'dia_num':         fecha.strftime('%d'),
                'dia_abr':         date_format(fecha, 'D'),
                'finde':           fecha.weekday() >= 5,
            })

    # Subtítulo de la gráfica por día: "Noviembre 2026 · por día"; si el Período cruza meses, las fechas
    if (d_desde.year, d_desde.month) == (d_hasta.year, d_hasta.month):
        sub_grafica = _('{mes} {anio} · por día').format(
            mes=date_format(d_desde, 'F').capitalize(), anio=d_desde.year)
    else:
        sub_grafica = _('{desde} a {hasta} · por día').format(
            desde=d_desde.strftime('%d/%m/%y'), hasta=d_hasta.strftime('%d/%m/%y'))
    # Eje X de la gráfica por día: número, día de la semana, fin de semana y si tiene registro
    ejes_mes = [{'d': d['dia_num'], 's': d['dia_abr'], 'f': d['finde'], 'r': d['tiene_registros']} for d in datos_dias]

    ind_lbl   = dict(INDICADORES).get(indicador, gettext_lazy('Downtime %'))
    labels    = [d['fecha_lbl'] for d in datos_dias]
    valores   = [d.get(indicador) if d.get('tiene_registros') else None for d in datos_dias]
    valores   = [0.01 if v == 0 and d.get('tiene_registros') else v for v, d in zip(valores, datos_dias)]
    min_width = max(600, len(datos_dias) * 50)

    target_valor       = None
    targets_all        = {}
    target_valor_input = ''

    if area_sel:
        for t in TargetIndicador.objects.filter(area=area_sel, anio=d_desde.year, mes=d_desde.month):
            targets_all[t.indicador] = t.valor
        target_valor = targets_all.get(indicador)
        if target_valor is not None:
            target_valor = float(target_valor)
        target_valor_input = str(target_valor) if target_valor is not None else ''

    from ..models import AccionDia
    acciones_map = {}
    acc_obj = {} 
    if area_sel:
        fechas_date = []
        for d in datos_dias:
            try:
                fechas_date.append(datetime.strptime(d['fecha'], '%d/%m/%y').date())
            except ValueError:
                pass
        for acc in AccionDia.objects.filter(area=area_sel, fecha__in=fechas_date, equipo=filtro_txt, indicador=indicador):
            key = acc.fecha.strftime('%d/%m/%y')
            acc_obj[key] = acc
            acciones_map[key] = {
                'indicador':         acc.indicador,
                'problema':          acc.problema,
                'cont_accion':       acc.cont_accion,
                'cont_fecha_inicio': acc.cont_fecha_inicio.strftime('%d/%m/%y') if acc.cont_fecha_inicio else '',
                'cont_fecha_fin':    acc.cont_fecha_fin.strftime('%d/%m/%y')    if acc.cont_fecha_fin    else '',
                'cont_estatus':      acc.cont_estatus,
                'corr_accion':       acc.corr_accion,
                'corr_fecha_inicio': acc.corr_fecha_inicio.strftime('%d/%m/%y') if acc.corr_fecha_inicio else '',
                'corr_fecha_fin':    acc.corr_fecha_fin.strftime('%d/%m/%y')    if acc.corr_fecha_fin    else '',
                'corr_estatus':      acc.corr_estatus,
                'prev_accion':       acc.prev_accion,
                'prev_fecha_inicio': acc.prev_fecha_inicio.strftime('%d/%m/%y') if acc.prev_fecha_inicio else '',
                'prev_fecha_fin':    acc.prev_fecha_fin.strftime('%d/%m/%y')    if acc.prev_fecha_fin    else '',
                'prev_estatus':      acc.prev_estatus,
                'responsable':       acc.responsable,
            }
    for d in datos_dias:
        d['accion'] = acciones_map.get(d['fecha'])

    # Celular (solo lectura): valor del día, dentro / fuera del target y las 3 acciones de cada tarjeta
    estatus_txt = {'p': _('Pendiente'), 'e': _('En proceso'), 'c': _('Cerrada'), 'n': _('No aplica')}
    fases = [('cont', _('Contención')), ('corr', _('Correctiva')), ('prev', _('Preventiva'))]
    for d in datos_dias:
        v = d.get(indicador) if d['tiene_registros'] else None
        d['ipm_v'] = v
        d['ipm_fuera'] = _fuera_de_target(indicador, v, target_valor)
        acc = acc_obj.get(d['fecha'])
        d['ipm_acc'] = [_ipm_fase(clave, nombre,
                                  getattr(acc, clave + '_accion', '') if acc else '',
                                  getattr(acc, clave + '_fecha_inicio', None) if acc else None,
                                  getattr(acc, clave + '_fecha_fin', None) if acc else None,
                                  getattr(acc, clave + '_estatus', 'p') if acc else 'p',
                                  hoy, estatus_txt)
                        for clave, nombre in fases]
        d['ipm_hay_texto'] = bool(acc and (acc.problema or acc.cont_accion or acc.corr_accion or acc.prev_accion))
        resp = (acc.responsable if acc else '') or ''
        d['ipm_resp_ini'] = ''.join(p[0] for p in resp.split()[:2]).upper()

    usuarios = User.objects.filter(
        is_active=True
    ).exclude(
        first_name='', last_name=''
    ).order_by('first_name', 'last_name')

    meses = [
        (1,  _('Enero')), 
        (2,  _('Febrero')), 
        (3,  _('Marzo')), 
        (4,  _('Abril')),
        (5,  _('Mayo')), 
        (6,  _('Junio')), 
        (7,  _('Julio')), 
        (8,  _('Agosto')),
        (9,  _('Septiembre')), 
        (10, _('Octubre')), 
        (11, _('Noviembre')), 
        (12, _('Diciembre')),
    ]

    # FilterSelect de la barra de filtros: valor elegido, su texto y las opciones de cada uno
    periodos_op = [
        {'value': 'mes',         'label': _('Este mes')},
        {'value': 'semana_num',  'label': _('Por número de semana')},
        {'value': 'mes_elegido', 'label': _('Por mes')},
        {'value': 'custom',      'label': _('Rango personalizado')},
    ]
    meses_op   = [{'value': str(n), 'label': nombre} for n, nombre in meses]
    targets_op = [
        {'value': 'fuera',  'label': _('Fuera de target')},
        {'value': 'dentro', 'label': _('Dentro de target')},
        {'value': 'todos',  'label': _('Todos')},
    ]
    mes_sel = str(mes_num or hoy.month)

    def _texto_de(opciones, valor):
        return next((o['label'] for o in opciones if o['value'] == valor), '')

    ipe_fs = {
        'area':     {'valor': str(area_sel.id) if area_sel else '', 'texto': area_sel.nombre if area_sel else '',
                     'opciones': [{'value': str(a.id), 'label': a.nombre} for a in areas]},
        'periodo':  {'valor': periodo, 'texto': _texto_de(periodos_op, periodo), 'opciones': periodos_op},
        'sub_area': {'valor': sub_area_sel, 'texto': sub_area_sel,
                     'opciones': [{'value': s, 'label': s} for s in subareas_disponibles]},
        'equipo':   {'valor': equipo_sel, 'texto': equipo_sel,
                     'opciones': [{'value': e, 'label': e} for e in equipos_periodo]},
        # "Línea" solo en las áreas que capturan por línea
        'linea':    {'valor': linea_sel, 'texto': linea_sel,
                     'opciones': [{'value': l, 'label': l} for l in lineas_periodo],
                     'visible': modo == 'linea'},
        'mes':      {'valor': mes_sel, 'texto': _texto_de(meses_op, mes_sel), 'opciones': meses_op},
        # Target vive en el navegador (localStorage): el JS ajusta el valor mostrado al cargar
        'target':   {'valor': 'fuera', 'texto': _texto_de(targets_op, 'fuera'), 'opciones': targets_op},
    }

        # ── Celular (≤1023px): resumen del período y textos del botón de filtros ──
    # El valor del período se calcula igual que la tendencia (totales ponderados, no promedio de días).
    UNIDAD_IND = {'downtime': '%', 'disponibilidad': '%', 'mttr': ' min', 'mtbf': ' h', 't_muerto_mant': ' min', 'planeado': ' min',
                  'eficiencia_skids': '%'}
    if (d_desde.year, d_desde.month) == (d_hasta.year, d_hasta.month):
        periodo_corto = date_format(d_desde, 'M Y').capitalize()      # "Nov 2026"
        periodo_mes   = date_format(d_desde, 'F')                     # "noviembre"
    else:
        periodo_corto = periodo_mes = f"{d_desde:%d/%m/%y} – {d_hasta:%d/%m/%y}"
    ipm_resumen = None

    fx = None       # fichas del panel «Cómo se calcula» (escritorio)
    
    if area_sel and datos_dias:
        if es_area_hh:
            kpis_periodo = _kpis_hora_hora_para_rango(area_sel.id, d_desde, d_hasta)
        else:
            kpis_periodo = _kpis_para_rango(d_desde, d_hasta, registros_list, paros_rango, pasa, catalogo)
            # «Cómo se calcula»: equipos, sub áreas o líneas
            kpis_periodo['unidad'] = 'equipo' if equipo_sel else modo

        fx = formulas_indicadores(kpis_periodo, datos_dias, targets_all, es_area_hh, d_desde, d_hasta, _fuera_de_target)
        valor_periodo = kpis_periodo.get(indicador)
        fuera = _fuera_de_target(indicador, valor_periodo, target_valor)
        tope  = max(valor_periodo or 0, target_valor or 0) * 1.15 or 1      # escala de la barra
        ipm_resumen = {
            'valor':      valor_periodo,
            'unidad':     UNIDAD_IND.get(indicador, ''),
            'dias':       sum(1 for d in datos_dias if d['tiene_registros']),
            'target':     target_valor,
            'fuera':      fuera,
            'tope':       tope,
            'pct_valor':  min(100, (valor_periodo or 0) * 100 / tope),
            'pct_target': min(100, (target_valor or 0) * 100 / tope),
        }
    ipm = {
        'periodo_corto': periodo_corto,
        'periodo_mes':   periodo_mes,
        'ind_nombre':    next((n for v, n, u in INDICADORES_SEG if v == indicador), ''),
        'resumen':       ipm_resumen,
    }

    # Datos para las gráficas del celular (indicadores_movil.js): días del período, target y textos.
    ipm['datos'] = {
        'indicador':  indicador,
        'indLabel':   str(ind_lbl),
        'areaNombre': area_sel.nombre if area_sel else '',
        'equipoTxt':  filtro_txt or _('Indicador General'),
        'unidad':     UNIDAD_IND.get(indicador, ''),
        'target':     target_valor,
        'area':       area_sel.id if area_sel else '',
        'equipo':     equipo_sel,
        'linea':      linea_sel,
        'subArea':    sub_area_sel,
        'desde':      d_desde.isoformat(),
        'hasta':      d_hasta.isoformat(),
        'anioInicio': 2022,                       # Tendencia por año: igual que escritorio
        'dias': [{'d': d['dia_num'], 's': d['dia_abr'], 'dn': d['dia_semana'], 'f': d['fecha'], 'r': d['tiene_registros'],
                  'v': d['ipm_v'], 'a': d['accion']} for d in datos_dias],
        'textos': {
            'porSemana':      _('Por semana · {anio}'),
            'porMes':         _('Por mes · {anio}'),
            'porAnio':        _('Por año'),
            'notaSemanas':    _('Últimas 12 semanas · desliza para ver más'),
            'cargando':       _('Cargando…'),
            'errorTendencia': _('No se pudo cargar la tendencia'),
            'sinRegistro':    _('Sin registro'),
            'dentro':         _('Dentro de target'),
            'fuera':          _('Fuera de target'),
        },
    }

    # Eficiencia de skids solo aparece en el área de Hora x hora; en escritorio, los de INDICADORES_MAS van en «Más»
    seg = [x for x in INDICADORES_SEG if es_area_hh or x[0] not in SOLO_HORA_HORA]

    return render(request, 'paros_app/indicadores/indicadores_produccion.html', {
        'usuarios':             usuarios,
        'areas':                areas,
        'area_sel':             area_sel,
        'area_id':              area_id,
        'periodo':              periodo,
        'semana_num':           semana_num,
        'fecha_desde':          fecha_desde,
        'fecha_hasta':          fecha_hasta,
        'indicador':            indicador,
        'indicadores':          INDICADORES,
        'indicadores_seg':      seg,                                    # celular: todos
        'ind_visibles':         [x for x in seg if x[0] not in INDICADORES_MAS],
        'ind_mas':              [x for x in seg if x[0] in INDICADORES_MAS],
        'ind_mas_sel':          next((x for x in seg if x[0] == indicador and x[0] in INDICADORES_MAS), None),
        'indicador_label':      ind_lbl,
        'sub_grafica':          sub_grafica,
        'ejes_mes':             ejes_mes,
        'ipe_fs':               ipe_fs,
        'ipm':                  ipm,
        'datos_dias':           datos_dias,
        'dias_con_registro':    sum(1 for d in datos_dias if d['tiene_registros']),
        'labels':               json.dumps(labels),
        'valores':              json.dumps(valores),
        'min_width':            min_width,
        'semana_actual':        hoy.isocalendar()[1],
        'equipo_sel':           equipo_sel,
        'linea_sel':            linea_sel,
        'filtro_txt':           filtro_txt,
        'equipos_periodo':      equipos_periodo,
        'sub_area_sel':         sub_area_sel,
        'subareas_disponibles': subareas_disponibles,
        'target_valor':         target_valor,
        'target_valor_input':   target_valor_input,
        'targets_json':         json.dumps(targets_all),
        'd_desde':              d_desde,
        'd_hasta':              d_hasta,
        'mes_num':              mes_num,
        'mes_actual':           hoy.month,
        'anio_mes':             anio_mes,
        'anio_actual':          hoy.year,
        'meses':                meses,
        'fx':                   fx,
    })


@login_required
@require_POST
def guardar_target(request):
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    if not es_admin:
        return JsonResponse({'ok': False, 'error': 'Sin permiso'}, status=403)
    try:
        data      = json.loads(request.body)
        area_id   = data.get('area_id')
        indicador = data.get('indicador')
        valor     = data.get('valor')
        anio      = int(data.get('anio'))
        mes       = int(data.get('mes'))

        INDICADORES_VALIDOS = ['downtime', 'disponibilidad', 'mttr', 'mtbf', 'eficiencia_skids']
        if indicador not in INDICADORES_VALIDOS:
            return JsonResponse({'ok': False, 'error': 'Indicador no válido'}, status=400)

        area = Area.objects.get(id=area_id)

        if valor is None or valor == '':
            TargetIndicador.objects.filter(area=area, indicador=indicador, anio=anio, mes=mes).delete()
            return JsonResponse({'ok': True, 'eliminado': True})

        valor = float(valor)
        obj, creado  = TargetIndicador.objects.update_or_create(
            area=area, indicador=indicador, anio=anio, mes=mes,
            defaults={'valor': valor}
        )
        return JsonResponse({'ok': True, 'valor': obj.valor})
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
@require_POST
def guardar_accion_dia(request):
    from ..models import AccionDia

    def parse_fecha(s):
        if not s or not s.strip():
            return None
        s = s.strip()
        for fmt in ('%d/%m/%y', '%d/%m/%Y'):
            try:
                return datetime.strptime(s, fmt).date()
            except ValueError:
                continue
        return None

    try:
        data      = json.loads(request.body)
        area_id   = data.get('area_id')
        fecha_str = data.get('fecha')
        area      = Area.objects.get(id=area_id)
        fecha     = datetime.strptime(fecha_str, '%d/%m/%y').date()

        def limitar(val, longitud=100):
            return (val or '').strip()[:longitud]

        ESTATUS_VALIDOS = {'p', 'e', 'c', 'n'}
        def validar_estatus(val):
            return val if val in ESTATUS_VALIDOS else 'p'

        campos = {
            'problema':          limitar(data.get('problema'), 200),
            'cont_accion':       limitar(data.get('cont_accion'), 200),
            'cont_fecha_inicio': parse_fecha(data.get('cont_fecha_inicio')),
            'cont_fecha_fin':    parse_fecha(data.get('cont_fecha_fin')),
            'cont_estatus':      validar_estatus(data.get('cont_estatus')),
            'corr_accion':       limitar(data.get('corr_accion'), 200),
            'corr_fecha_inicio': parse_fecha(data.get('corr_fecha_inicio')),
            'corr_fecha_fin':    parse_fecha(data.get('corr_fecha_fin')),
            'corr_estatus':      validar_estatus(data.get('corr_estatus')),
            'prev_accion':       limitar(data.get('prev_accion'), 200),
            'prev_fecha_inicio': parse_fecha(data.get('prev_fecha_inicio')),
            'prev_fecha_fin':    parse_fecha(data.get('prev_fecha_fin')),
            'prev_estatus':      validar_estatus(data.get('prev_estatus')),
            'responsable':       limitar(data.get('responsable')),
        }

        equipo_key    = (data.get('equipo') or '').strip()[:100]
        indicador_key = (data.get('indicador') or '').strip()[:20]

        obj, created = AccionDia.objects.update_or_create(
            area=area, fecha=fecha, equipo=equipo_key, indicador=indicador_key,
            defaults=campos
        )

        return JsonResponse({
            'ok':      True,
            'created': created,
            'msg':     'Guardado correctamente' if created else 'Actualizado correctamente',
        })
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
def get_accion_dia(request):
    from ..models import AccionDia

    area_id   = request.GET.get('area_id')
    fecha_str = request.GET.get('fecha')
    try:
        area      = Area.objects.get(id=area_id)
        fecha     = datetime.strptime(fecha_str, '%d/%m/%y').date()
        equipo    = request.GET.get('equipo', '')
        indicador = request.GET.get('indicador', '')
        obj = AccionDia.objects.get(area=area, fecha=fecha, equipo=equipo, indicador=indicador)

        def fmt(d):
            return d.strftime('%d/%m/%y') if d else ''

        return JsonResponse({'ok': True, 'data': {
            'indicador':         obj.indicador,
            'problema':          obj.problema,
            'cont_accion':       obj.cont_accion,
            'cont_fecha_inicio': fmt(obj.cont_fecha_inicio),
            'cont_fecha_fin':    fmt(obj.cont_fecha_fin),
            'cont_estatus':      obj.cont_estatus,
            'corr_accion':       obj.corr_accion,
            'corr_fecha_inicio': fmt(obj.corr_fecha_inicio),
            'corr_fecha_fin':    fmt(obj.corr_fecha_fin),
            'corr_estatus':      obj.corr_estatus,
            'prev_accion':       obj.prev_accion,
            'prev_fecha_inicio': fmt(obj.prev_fecha_inicio),
            'prev_fecha_fin':    fmt(obj.prev_fecha_fin),
            'prev_estatus':      obj.prev_estatus,
            'responsable':       obj.responsable,
        }})
    except AccionDia.DoesNotExist:
        return JsonResponse({'ok': False, 'error': 'No existe'})
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
def tendencia_indicadores(request):
    """Serie agregada por semana/mes/año para la gráfica de tendencia,
    reutilizando la misma lógica de cálculo que la vista de detalle por día."""
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    if not es_admin and not (perfil and perfil.ver_indicadores):
        return JsonResponse({'error': 'Sin permiso'}, status=403)

    if es_admin:
        areas = Area.objects.all()
    else:
        areas = perfil.areas_produccion.all() if perfil else Area.objects.none()

    try:
        area = areas.get(id=request.GET.get('area', ''))
    except Exception:
        return JsonResponse({'error': 'Área inválida'}, status=400)

    equipo_sel   = request.GET.get('equipo', '')
    linea_sel    = request.GET.get('linea', '')
    sub_area_sel = request.GET.get('sub_area', '')
    indicador    = request.GET.get('indicador', 'downtime')
    granularidad = request.GET.get('granularidad', 'semana')

    if indicador not in dict(INDICADORES):
        return JsonResponse({'error': 'Indicador inválido'}, status=400)

    modo     = area.modo_produccion
    catalogo = _catalogo_area(area.id)
    pasa = _Filtro(modo, catalogo, sub_area_sel, linea_sel, equipo_sel)

    hoy = date.today()
    buckets = []

    if granularidad == 'semana':
        
        iso_anio_actual = hoy.isocalendar()[0]
        try:
            anio_semana = int(request.GET.get('anio_semana', iso_anio_actual))
        except (TypeError, ValueError):
            anio_semana = iso_anio_actual

        lunes = date.fromisocalendar(anio_semana, 1, 1)

        if anio_semana < iso_anio_actual:
            # Año ya cerrado: recorrer hasta la última semana ISO de ese año
            # (28 de diciembre siempre cae en la última semana ISO del año).
            ultima_semana = date(anio_semana, 12, 28).isocalendar()[1]
            lunes_fin = date.fromisocalendar(anio_semana, ultima_semana, 1)
        elif anio_semana > iso_anio_actual:
            lunes_fin = lunes
        else:
            lunes_fin = hoy - timedelta(days=hoy.weekday())

        while lunes <= lunes_fin:
            
            domingo = lunes + timedelta(days=6)

            iso_semana = lunes.isocalendar()[1]
            buckets.append((_("S{n}").format(n=iso_semana), lunes, domingo))

            lunes += timedelta(weeks=1)
    elif granularidad == 'mes':
        try:
            anio = int(request.GET.get('anio_mes', hoy.year))
        except (TypeError, ValueError):
            anio = hoy.year
        for mes in range(1, 13):
            ini = date(anio, mes, 1)
            fin = date(anio, mes, calendar.monthrange(anio, mes)[1])
            buckets.append((date_format(ini, 'M'), ini, fin))
    elif granularidad == 'anio':
        try:
            anio_inicio = int(request.GET.get('anio_inicio', 2022))
        except (TypeError, ValueError):
            anio_inicio = 2022
        anio_inicio = min(anio_inicio, hoy.year)
        for anio in range(anio_inicio, hoy.year + 1):
            buckets.append((str(anio), date(anio, 1, 1), date(anio, 12, 31)))
    else:
        return JsonResponse({'error': 'Granularidad inválida'}, status=400)

    rango_ini = buckets[0][1]
    rango_fin = buckets[-1][2]

    if granularidad == 'semana':
        periodo_label = _('{anio} · semana {desde} a semana {hasta}').format(
            anio=anio_semana, desde=rango_ini.isocalendar()[1], hasta=buckets[-1][1].isocalendar()[1])
    elif granularidad == 'mes':
        periodo_label = _('{anio} · {desde} a {hasta}').format(
            anio=rango_ini.year, desde=date_format(rango_ini, 'F'), hasta=date_format(rango_fin, 'F'))
    else:
        periodo_label = _('{desde} a {hasta}').format(desde=buckets[0][0], hasta=buckets[-1][0])


    area_hh_id = _area_hora_hora_id()
    es_area_hh = area_hh_id is not None and area.id == area_hh_id

    if not es_area_hh:

        registros_qs = list(RegistroProduccion.objects.filter(area=area, fecha__gte=rango_ini, fecha__lte=rango_fin))
        paros_qs     = list(Paro.objects.filter(area=area, fecha__gte=rango_ini, fecha__lte=rango_fin))

    # Target de cada columna: el del mes (semana → el mes de su jueves, como las semanas ISO); por año no hay
    targets_mes = {(t.anio, t.mes): t.valor for t in TargetIndicador.objects.filter(
        area=area, indicador=indicador, anio__gte=rango_ini.year, anio__lte=rango_fin.year)}

    labels  = []
    valores = []
    rangos  = []
    targets = []
    for label, ini, fin in buckets:
        if es_area_hh:
            kpis = _kpis_hora_hora_para_rango(area.id, ini, fin)
        else:
            kpis = _kpis_para_rango(ini, fin, registros_qs, paros_qs, pasa, catalogo)
        labels.append(label)
        valores.append(kpis.get(indicador))
        rangos.append([ini.isoformat(), fin.isoformat()])
        if granularidad == 'anio':
            targets.append(None)
        else:
            ref = ini + timedelta(days=3) if granularidad == 'semana' else ini
            targets.append(targets_mes.get((ref.year, ref.month)))

    return JsonResponse({
        'labels':          labels,
        'valores':         valores,
        'rangos':          rangos,
        'targets':         targets,
        'indicador_label': dict(INDICADORES).get(indicador, ''),
        'periodo_label':   periodo_label,
    })
