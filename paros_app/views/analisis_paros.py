import calendar
import json
from datetime import date as _date, timedelta

from django.contrib.auth.decorators import login_required
from django.db.models import Count, Sum
from django.db.models.functions import ExtractIsoYear, ExtractWeek
from django.http import JsonResponse
from django.shortcuts import render
from django.utils.translation import gettext as _

from ..models import Area, Paro, CatalogoEquipo, CatalogoFalla
from login_app.permisos import permiso_requerido, get_perfil


_CAMPOS_AGRUPAR = ('falla', 'equipo', 'responsable', 'atendio')


_PARAMS_PERIODO = ('periodo', 
                   'semana_num', 
                   'anio_semana', 
                   'anio_semanas', 
                   'mes_num', 
                   'anio_mes', 
                   'anio_meses',
                   'fecha_desde', 
                   'fecha_hasta')

def _datos_escritorio(qs_periodo, qs_todo, areas_disp):
    """Datos de la vista de escritorio. Ocultos, agrupación, medida, Pareto, KPIs y tendencia se calculan en el navegador.
    Cada fila agrupa los paros iguales en (falla, equipo, responsable, atendió); los nombres van una sola vez en
    `nombres` y la fila guarda su índice. Sin exclusiones: las tarjetas muestran también lo desmarcado.
        periodo:   [falla, equipo, resp, atendio, minutos, n_paros]              (dentro del Período)
        tendencia: [año ISO, semana ISO, falla, equipo, resp, atendio, min, n]   (todos los años, sin Período)
    3 consultas en total, sin importar cuántos paros haya."""
    indices = {c: {} for c in _CAMPOS_AGRUPAR}

    def fila(r):
        return [indices[c].setdefault(r[c], len(indices[c])) for c in _CAMPOS_AGRUPAR] + [r['m'] or 0, r['n']]

    periodo = [
        fila(r) for r in qs_periodo.values(*_CAMPOS_AGRUPAR)
        .annotate(m=Sum('tiempo_minutos'), n=Count('id')).order_by()
    ]
    tendencia = [
        [r['a'], r['s']] + fila(r) for r in qs_todo
        .annotate(a=ExtractIsoYear('fecha'), s=ExtractWeek('fecha'))
        .values('a', 's', *_CAMPOS_AGRUPAR)
        .annotate(m=Sum('tiempo_minutos'), n=Count('id')).order_by()
    ]

    # Tipo de cada falla: el paro guarda el nombre de la falla (en el idioma en que se capturó)
    tipo_de = {}
    for f in CatalogoFalla.objects.filter(area__in=areas_disp).exclude(tipo_falla=''):
        for nombre in (f.nombre_es, f.nombre_en):
            if nombre:
                tipo_de[nombre] = f.tipo_falla
    tipos = sorted(set(tipo_de.values()))
    idx_tipo = {t: i for i, t in enumerate(tipos)}
    nombres = {c: list(indices[c]) for c in _CAMPOS_AGRUPAR}

    return {
        'nombres':       nombres,
        'tipos':         tipos,
        'tipo_de_falla': [idx_tipo.get(tipo_de.get(f), -1) for f in nombres['falla']],
        'periodo':       periodo,
        'tendencia':     tendencia,
    }


def _periodo_escritorio(periodo, d_desde, d_hasta, hoy, nombres_meses):
    """Período de la barra de escritorio: opciones del menú con los parámetros GET que pone cada una, texto del
    botón y los saltos ‹ › (semana, mes o año anterior/siguiente; None si no hay). Sin opción = Últimos 30 días."""
    anio_iso, sem_iso = hoy.isocalendar()[:2]
    opciones = [
        ('hoy',     _('Hoy'),                      {'periodo': 'hoy'}),
        ('7',       _('Últimos 7 días'),           {'periodo': '7'}),
        ('semana',  _('Por número de semana'),     {'periodo': 'semana', 'semana_num': sem_iso, 'anio_semana': anio_iso}),
        ('semanas', _('Por semana (año actual)'),  {'periodo': 'semanas', 'anio_semanas': hoy.year}),
        ('mes',     _('Por mes'),                  {'periodo': 'mes', 'mes_num': hoy.month, 'anio_mes': hoy.year}),
        ('meses',   _('Por meses (año completo)'), {'periodo': 'meses', 'anio_meses': hoy.year}),
        ('custom',  _('Rango personalizado'),      {'periodo': 'custom', 'fecha_desde': d_desde.isoformat(),
                                                    'fecha_hasta': d_hasta.isoformat()}),
    ]
    ant = sig = None
    campos, fijos = [], {}           # números editables entre ‹ › y los parámetros que no cambian al editarlos
    if periodo == 'semana':
        anio, sem = d_desde.isocalendar()[:2]
        texto = _('Semana %(s)s · %(a)s') % {'s': sem, 'a': anio}
        fijos  = {'periodo': 'semana', 'anio_semana': anio}
        campos = [{'param': 'semana_num', 'label': _('Número de semana'), 'valor': sem, 'min': 1,
                   'max': _date(anio, 12, 28).isocalendar()[1], 'ancho': 36}]          # 52 o 53 semanas
        
        def semana(d):
            return {'periodo': 'semana', 'semana_num': d.isocalendar()[1], 'anio_semana': d.isocalendar()[0]}
        ant = semana(d_desde - timedelta(days=7))
        if d_desde + timedelta(days=7) <= hoy:
            sig = semana(d_desde + timedelta(days=7))
    elif periodo == 'mes':
        texto = f'{nombres_meses[d_desde.month - 1]} {d_desde.year}'
        fijos  = {'periodo': 'mes'}
        campos = [{'param': 'mes_num', 'label': _('Mes'), 'valor': f'{d_desde.month:02}', 'min': 1, 'max': 12, 'ancho': 30},
                  {'param': 'anio_mes', 'label': _('Año'), 'valor': d_desde.year, 'min': 2015, 'max': hoy.year, 'ancho': 50}]
        previo, siguiente = d_desde - timedelta(days=1), d_hasta + timedelta(days=1)
        ant = {'periodo': 'mes', 'mes_num': previo.month, 'anio_mes': previo.year}
        if siguiente <= hoy:
            sig = {'periodo': 'mes', 'mes_num': siguiente.month, 'anio_mes': siguiente.year}
    elif periodo in ('semanas', 'meses'):
        anio  = d_desde.year
        clave = 'anio_' + periodo                      # anio_semanas / anio_meses
        texto = (_('Por semana · %(a)s') if periodo == 'semanas' else _('Por mes · %(a)s')) % {'a': anio}
        fijos  = {'periodo': periodo}
        campos = [{'param': clave, 'label': _('Año'), 'valor': anio, 'min': 2015, 'max': hoy.year, 'ancho': 50}]
        ant = {'periodo': periodo, clave: anio - 1}
        if anio < hoy.year:
            sig = {'periodo': periodo, clave: anio + 1}
    elif periodo == 'custom':
        texto = f'{d_desde:%d/%m/%Y} – {d_hasta:%d/%m/%Y}'
    else:
        texto = next((str(etiqueta) for valor, etiqueta, params in opciones if valor == periodo), '')

    # Periodo que la Tendencia marca como elegido: [unidad, año, semana/mes/año]
    if periodo == 'semana':
        sel = ['sem'] + list(d_desde.isocalendar()[:2])
    elif periodo == 'mes':
        sel = ['mes', d_desde.year, d_desde.month]
    elif periodo in ('semanas', 'meses'):
        sel = ['anio', d_desde.year, d_desde.year]
    else:
        sel = None

    params = {valor: p for valor, etiqueta, p in opciones}
    params[''] = {}                                    # "Últimos 30 días": sin parámetros
    return {
        'valor':    periodo if periodo in params else '',
        'texto':    texto,
        'opciones': [{'value': valor, 'label': etiqueta} for valor, etiqueta, p in opciones],
        'desde':    d_desde.isoformat(),
        'hasta':    d_hasta.isoformat(),
        'campos':   campos,
        'ant':      ant,
        'sig':      sig,
        'js':       {'claves': _PARAMS_PERIODO, 
                     'params': params, 
                     'ant':    ant, 
                     'sig':    sig, 
                     'sel':    sel,
                     'fijos':  fijos,
                     'desde':  d_desde.isoformat(),
                     'hasta':  d_hasta.isoformat(),
                     'hoy': {'anio_iso': anio_iso, 'sem': sem_iso, 'anio': hoy.year, 'mes': hoy.month}},
    }


def _barra_escritorio(areas_disp, area_id, subareas, sub_area_sel, turno, estatus, periodo_info, usuario):
    """Barra de filtros de escritorio (valor, texto y opciones de cada FilterSelect) y los textos del JS."""
    def filtro(valor, opciones):
        return {'valor': valor, 'opciones': opciones,
                'texto': next((o['label'] for o in opciones if o['value'] == valor), '')}
    area  = filtro(area_id, [{'value': str(a.id), 'label': a.nombre} for a in areas_disp])
    sub   = filtro(sub_area_sel, [{'value': s, 'label': s} for s in subareas])
    turn  = filtro(turno if turno in ('1', '2') else '',
                   [{'value': '1', 'label': _('Turno 1')}, {'value': '2', 'label': _('Turno 2')}])
    estat = filtro(estatus if estatus in ('verde', 'rojo', 'amarillo') else '', [
            {'value': 'verde',    'label': _('Aceptados'),  'color': '#22A06B'},
            {'value': 'rojo',     'label': _('Rechazados'), 'color': '#D9534F'},
            {'value': 'amarillo', 'label': _('Pendientes'), 'color': '#D9A23B'},
        ])
    resumen = [                                        # lo que dicen el reporte y la franja de filtros
        {'l': _('Área'),     'v': area['texto'] or _('Todas las áreas')},
        {'l': _('Período'),  'v': periodo_info['texto'] or _('Últimos 30 días')},
        {'l': _('Sub área'), 'v': sub['texto'] or _('Todas')},
        {'l': _('Turno'),    'v': turn['texto'] or _('Ambos turnos')},
        {'l': _('Estatus'),  'v': estat['texto'] or _('Todos')},
    ]
    return {
        'area':     area,
        'sub_area': sub,
        'turno':    turn,
        'estatus':  estat,
        'periodo':  periodo_info,
        'secciones': [('kpi', _('Indicadores')), 
                      ('par', _('Gráfica de Pareto')), 
                      ('tab', _('Tabla del Pareto')),
                      ('ten', _('Tendencia')), 
                      ('det', _('Detalle de paros'))],
        'textos': {
            'sinAtendio': _('Sin quien atendio'),      # mismo texto que usa excluir_atendio para el atendió vacío
            'oculto':     _('{n} elemento oculto'),
            'ocultos':    _('{n} elementos ocultos'),
            'horas':      _('{h} h {m} min'),
            'topSub':     _('{min} min · {pct}% del tiempo perdido'),
            'sinParos':   _('Sin paros en el periodo'),
            # Pareto
            'grupos': {
                'falla':   {'col': _('Falla'),         'plural': _('fallas'),       'titulo': _('Fallas')},
                'equipo':  {'col': _('Equipo'),        'plural': _('equipos'),      'titulo': _('Equipos')},
                'resp':    {'col': _('Responsable'),   'plural': _('responsables'), 'titulo': _('Responsables')},
                'tipo':    {'col': _('Tipo de falla'), 'plural': _('tipos'),        'titulo': _('Tipos')},
                'atendio': {'col': _('Atendió'),       'plural': _('personas'),     'titulo': _('Personas')},
            },
            'titMin':        _('Pareto de tiempo perdido'),
            'titParos':      _('Pareto de número de paros'),
            'sub80Min':      _('{k} de {n} {grupo} generan el 80% del tiempo perdido · {t} min'),
            'sub80Paros':    _('{k} de {n} {grupo} generan el 80% de los paros · {t} paros'),
            'ejeMin':        _('Minutos'),
            'ejeParos':      _('Paros'),
            'unidadParos':   _('paros'),
            'acumulado':     _('% acumulado'),
            'colMin':        _('Minutos perdidos'),
            'colParos':      _('Número de paros'),
            'corteMin':      _('Arriba de esta línea: 80% del tiempo perdido'),
            'corteParos':    _('Arriba de esta línea: 80% de los paros'),
            'cerca80':       _('el más cercano al 80%'),
            'leyIn':         _('Generan el 80%'),
            'leyResto':      _('Resto'),
            'leyCorte':      _('Corte 80%'),
            'tip':           _('{nombre} · {valor} · {pct}% acumulado'),
            'paro':          _('{n} paro'),
            'paros':         _('{n} paros'),
            'otros':         _('Otros ({n})'),
            'vacioOcultos':  _('Todo está oculto. Marca al menos un elemento en "Qué incluir en el análisis".'),
            'vacioTipos':    _('Las fallas de este periodo no tienen tipo asignado en el catálogo de fallas.'),
            'vacioMin':      _('Los paros visibles no tienen minutos registrados.'),
            'xlsNombre':     _('Nombre'),
            'xlsDentro':     _('Dentro del 80%'),
            'si':            _('Sí'),
            'no':            _('No'),
            'errorDescarga': _('No se pudo descargar. Revisa tu conexión e inténtalo de nuevo.'),
            # Tendencia
            'tendSub':          _('Minutos perdidos por {u} · clic en una barra para ver sus paros'),
            'unidad':           {'sem':  _('semana'), 
                                 'mes':  _('mes'), 
                                 'anio': _('año')},
            'sem':              _('S{n}'),
            'semana':           _('Semana {n}'),
            'anio':             _('Año {a}'),
            'prom':             {'sem': _('Prom. {v} min/sem'), 
                                 'mes': _('Prom. {v} min/mes'), 
                                 'anio': _('Prom. {v} min/año')},
            'leyMinPerdidos':   _('Minutos perdidos'),
            'leyProm':          {'sem': _('Promedio semanal'), 
                                 'mes': _('Promedio mensual'), 
                                 'anio': _('Promedio anual')},
            'actualSem':        _('Semana actual (S{n})'),
            'actualMes':        _('Mes actual ({m})'),
            'actualAnio':       _('Año actual ({a}, en curso)'),
            'selSem':           _('{s} · {d1} – {d2} · {v} min'),
            'selMes':           _('{m} {a} · {v} min'),
            'selAnio':          _('{a} · {v} min'),
            'selAnioCurso':     _('{a} · {v} min (en curso)'),
            'ariaBarra':        _('{p}: {v} min · ver sus paros'),
            # Qué incluir en el análisis
            'enPareto':         _('En el Pareto'),
            'verEnPareto':      _('Ver en Pareto'),
            'visibles':         _('{n} de {m} visibles'),
            'buscar':           {'falla':   _('Buscar falla…'), 
                                 'equipo':  _('Buscar equipo…'),
                                 'resp':    _('Buscar responsable…'), 
                                 'tipo':    _('Buscar tipo…'),
                                 'atendio': _('Buscar persona…')},
            'sinCoincidencias': _('Sin coincidencias'),
            'sinDatos':         _('Sin datos'),
            'todo':             _('Todo'),
            'ninguno':          _('Ninguno'),
            'sinMinutos':       _('Sin minutos registrados'),
            # Descargar reporte
            'usuario':      usuario,
            'resumen':      resumen,
            'secNombre':    {'kpi': _('Indicadores'), 'par': _('Gráfica de Pareto'), 'tab': _('Tabla del Pareto'),
                             'ten': _('Tendencia'), 'det': _('Detalle de paros')},
            'secDesc':      {'kpi': _('Total de paros, tiempo perdido, promedio y mayor impacto'),
                             'par': _('Por {g} · medido en {m} · con línea de % acumulado'),
                             'tab': _('{n} {g} con minutos, paros y % acumulado'),
                             'ten': _('Por {u} · {a}'),
                             'det': _('Lista completa de los {n} paros del periodo')},
            'todosAnios':   _('todos los años'),
            'medida':       {'min': _('minutos'), 'paros': _('paros')},
            'noImagen':     _('No disponible como imagen'),
            'secciones':    _('{n} de {m} secciones'),
            'pagina':       _('{n} página'),
            'paginas':      _('{n} páginas'),
            'hojas':        _('{n} hojas'),
            'imagen':       _('{n} imagen'),
            'imagenes':     _('{n} imágenes'),
            'notaFmt':      {'pdf': _('Página 1'),
                             'xlsx': _('Cada sección va en su propia hoja, más una hoja con los filtros'),
                             'png': _('Se descarga un .zip con una imagen por gráfica')},
            'pickOne':      _('Elige al menos una sección'),
            'descargarFmt': {'pdf': _('Descargar PDF'), 'xlsx': _('Descargar Excel'), 'png': _('Descargar imágenes')},
            'generando':    _('Generando…'),
            'reporteListo': _('Reporte descargado'),
            'aviso':        _('Se usan los filtros actuales: {f}. Pareto medido por {m}, agrupado por {g}. {o}'),
            'sinOcultos':   _('Sin elementos ocultos.'),
            'repTitulo':    _('Análisis de paros'),
            'repGenerado':  _('Generado el {f} por {u}'),
            'repPagina':    _('Página {i} de {n}'),
            'repSinDatos':  _('Sin datos con los filtros actuales.'),
            'kpi':          {'paros': _('Total de paros'), 'min': _('Tiempo perdido'),
                             'prom': _('Promedio por paro'), 'top': _('Mayor impacto')},
            'kpiSub':       {'paros': _('en el periodo seleccionado'), 'prom': _('por paro registrado')},
            'tendTitulo':   {'sem': _('Tendencia por semana · {a}'), 'mes': _('Tendencia por mes · {a}'),
                             'anio': _('Tendencia por año')},
            'xlsIndicador': _('Indicador'),
            'xlsValor':     _('Valor'),
            'xlsFiltro':    _('Filtro'),
            'xlsPeriodo':   _('Periodo'),
            'xlsMedido':    _('Pareto medido por'),
            'xlsAgrupado':  _('Pareto agrupado por'),
            'xlsOcultos':   _('Elementos ocultos'),
            'hojasNombre':  {'kpi': _('Indicadores'), 'par': _('Pareto'), 'ten': _('Tendencia'),
                             'det': _('Detalle'), 'fil': _('Filtros')},
            'detCols':      [_('Fecha'), _('Hora'), _('Turno'), _('Área'), _('Equipo'), _('Falla'), _('Responsable'),
                             _('Atendió'), _('Minutos'), _('Estatus'), _('Comentarios')],
            'estatusNom':   {'verde': _('Aceptado'), 'rojo': _('Rechazado'), 'amarillo': _('Pendiente')},
        },
    }


@login_required
@permiso_requerido('ver_analisis')
def analisis_paros(request):
    from datetime import date as _date, timedelta as _td

    perfil      = get_perfil(request.user)
    es_admin    = request.user.is_superuser or (perfil and perfil.es_admin)
    areas_todas = Area.objects.all()

    # ── Áreas según permisos ──────────────────────────────────────────────────
    if es_admin:
        areas_disp = areas_todas
    else:
        areas_disp = perfil.areas_permitidas.all() if perfil else Area.objects.none()

    # ── Parámetros ────────────────────────────────────────────────────────────
    area_id       = request.GET.get('area', '')
    periodo       = request.GET.get('periodo', '30')
    fecha_desde   = request.GET.get('fecha_desde', '')
    fecha_hasta   = request.GET.get('fecha_hasta', '')
    semana_num    = request.GET.get('semana_num', '')
    anio_semana   = request.GET.get('anio_semana', '')
    mes_num       = request.GET.get('mes_num', '')
    anio_mes      = request.GET.get('anio_mes', '')
    anio_meses    = request.GET.get('anio_meses', '')
    anio_semanas  = request.GET.get('anio_semanas', '')
    turno         = request.GET.get('turno', '')
    sub_area_sel  = request.GET.get('sub_area', '')
    hoy           = _date.today()

    # ── Rango de fechas ───────────────────────────────────────────────────────
    if periodo == 'hoy':
        d_desde = hoy
        d_hasta = hoy
    elif periodo == 'semana' and semana_num:
        try:
            anio     = int(anio_semana) if anio_semana else hoy.year   # clic en una barra de la tendencia de otro año
            semana_n = int(semana_num)
            d_desde  = _date.fromisocalendar(anio, semana_n, 1)
            d_hasta  = _date.fromisocalendar(anio, semana_n, 7)
        except (ValueError, TypeError):
            d_desde = hoy - _td(days=7)
            d_hasta = hoy
    elif periodo == 'semanas':
        try:
            an = int(anio_semanas) if anio_semanas else hoy.year
        except (ValueError, TypeError):
            an = hoy.year
        d_desde = _date(an, 1, 1)
        d_hasta = _date(an, 12, 31)
    elif periodo == 'custom' and fecha_desde and fecha_hasta:
        try:
            d_desde = _date.fromisoformat(fecha_desde)
            d_hasta = _date.fromisoformat(fecha_hasta)
        except ValueError:
            d_desde = hoy - _td(days=30)
            d_hasta = hoy
    elif periodo == 'mes':
        try:
            mn = int(mes_num) if mes_num else hoy.month
            an = int(anio_mes) if anio_mes else hoy.year
        except (ValueError, TypeError):
            mn, an = hoy.month, hoy.year
        ultimo_dia = calendar.monthrange(an, mn)[1]
        d_desde    = _date(an, mn, 1)
        d_hasta    = _date(an, mn, ultimo_dia)
    elif periodo == 'meses':
        try:
            an = int(anio_meses) if anio_meses else hoy.year
        except (ValueError, TypeError):
            an = hoy.year
        d_desde = _date(an, 1, 1)
        d_hasta = _date(an, 12, 31)
    else:
        dias    = int(periodo) if periodo.isdigit() else 30
        d_desde = hoy - _td(days=dias - 1)
        d_hasta = hoy

    semana_actual = hoy.isocalendar()[1]

    # ── Queryset base ─────────────────────────────────────────────────────────
    qs = Paro.objects.select_related('area')          # las fechas se aplican tras Sub área (qs_todo = sin Período)
    if area_id:
        qs = qs.filter(area_id=area_id)
    else:
        qs = qs.filter(area__in=areas_disp)
    if turno in ('1', '2'):
        qs = qs.filter(turno=int(turno))
    estatus_filtro = request.GET.get('estatus', 'verde')
    if estatus_filtro in ('rojo', 'amarillo', 'verde'):
        qs = qs.filter(estatus=estatus_filtro)

     # ── Sub área (Catálogo de Equipos) ────────────────────────────────────────
    area_scope = Area.objects.filter(id=area_id) if area_id else areas_disp
    subareas_disponibles = list(
        CatalogoEquipo.objects.filter(area__in=area_scope).exclude(sub_area='')
        .values_list('sub_area', flat=True).distinct().order_by('sub_area')
    )
    if sub_area_sel:
        equipos_en_subarea = set(
            CatalogoEquipo.objects.filter(area__in=area_scope, sub_area=sub_area_sel)
            .values_list('equipo', flat=True)
        )
        qs = qs.filter(equipo__in=equipos_en_subarea)
    qs_todo = qs                                       # tendencia de escritorio: todos los años
    qs      = qs.filter(fecha__gte=d_desde, fecha__lte=d_hasta)

    # ── Exclusiones por checkbox ──────────────────────────────────────────────
    fallas_excluidas   = request.GET.getlist('excluir_falla')
    resp_excluidas     = request.GET.getlist('excluir_resp')
    modo_pareto        = request.GET.get('modo_pareto', 'falla')
    modo_barras        = request.GET.get('modo_barras', 'falla')
    orden_barras       = request.GET.get('orden_barras', 'minutos')
    orden_barras       = orden_barras if orden_barras in ('minutos', 'cantidad') else 'minutos'
    campo_orden_barras = 'minutos' if orden_barras == 'minutos' else 'n_paros'
    tipos_excluidos    = request.GET.getlist('excluir_tipo')
    atendio_excluidos  = request.GET.getlist('excluir_atendio')
    equipos_excluidos  = request.GET.getlist('excluir_equipo')

    # ── Listas para los paneles (antes de exclusión) ──────────────────────────
    lista_fallas = (
        qs.values('falla')
        .annotate(minutos=Sum('tiempo_minutos'))
        .order_by('-minutos')
    )
    lista_responsables = (
        qs.values('responsable')
        .annotate(minutos=Sum('tiempo_minutos'))
        .order_by('-minutos')
    )
    # Obtener tipos de falla del catálogo

    if area_id:
        lista_tipos = (
            CatalogoFalla.objects
            .filter(area_id=area_id)
            .exclude(tipo_falla='')
            .values_list('tipo_falla', flat=True)
            .distinct()
            .order_by('tipo_falla')
        )
    else:
        lista_tipos = (
            CatalogoFalla.objects
            .filter(area__in=areas_disp)
            .exclude(tipo_falla='')
            .values_list('tipo_falla', flat=True)
            .distinct()
            .order_by('tipo_falla')
        )
    lista_atendio = (
        qs.values('atendio')
        .annotate(minutos=Sum('tiempo_minutos'))
        .order_by('-minutos')
    )
    lista_atendio = [
        {**r, 'atendio': r['atendio'] or _('Sin quien atendio')}
        for r in lista_atendio
    ]
    lista_equipos = (
        qs.values('equipo')
        .annotate(minutos=Sum('tiempo_minutos'))
        .order_by('-minutos')
    )

    # ── Aplicar exclusiones ───────────────────────────────────────────────────
    qs_graf = qs
    if fallas_excluidas:
        qs_graf = qs_graf.exclude(falla__in=fallas_excluidas)
    if resp_excluidas:
        qs_graf = qs_graf.exclude(responsable__in=resp_excluidas)
    if tipos_excluidos:
        nombres = CatalogoFalla.objects.filter(tipo_falla__in=tipos_excluidos).values_list('nombre_es', 'nombre_en')
        fallas_de_tipos = [n for par in nombres for n in par if n]
        qs_graf = qs_graf.exclude(falla__in=fallas_de_tipos)
    if atendio_excluidos:
        excluir_vacios = _('Sin quien atendio') in atendio_excluidos
        atendio_excluidos_db = [v for v in atendio_excluidos if v != _('Sin quien atendio')]
        if atendio_excluidos_db:
            qs_graf = qs_graf.exclude(atendio__in=atendio_excluidos_db)
        if excluir_vacios:
            qs_graf = qs_graf.exclude(atendio='')
    if equipos_excluidos:
        qs_graf = qs_graf.exclude(equipo__in=equipos_excluidos)

     # ── Detalle de paros (reporte de escritorio): misma URL con ?detalle=1 ─────
    if request.GET.get('detalle') == '1':
        nombre_area = {a.id: a.nombre for a in areas_todas}
        filas = qs_graf.order_by('fecha', 'hora').values_list(
            'fecha', 'hora', 'turno', 'area_id', 'equipo', 'falla', 'responsable',
            'atendio', 'tiempo_minutos', 'estatus', 'comentarios')
        return JsonResponse({'paros': [
            [f.isoformat(), h.strftime('%H:%M') if h else '', t, nombre_area.get(a, ''), e, fa, r, at, m, es, c]
            for f, h, t, a, e, fa, r, at, m, es, c in filas
        ]})

    # ── KPIs ──────────────────────────────────────────────────────────────────
    _totales      = qs_graf.aggregate(n=Count('id'), t=Sum('tiempo_minutos'))
    total_paros   = _totales['n']
    total_minutos = _totales['t'] or 0
    promedio_min  = round(total_minutos / total_paros, 1) if total_paros else 0

    # ── Grafico de tendecia ───────────────────────────────────────────────────

    from collections import defaultdict
    from datetime import timedelta

    fi = d_desde
    ff = d_hasta

    if periodo == 'hoy':
        # Agrupar por hora
        from collections import defaultdict
        horas_dict = defaultdict(int)
        for p in qs_graf.values('hora', 'tiempo_minutos'):
            hora = p['hora'].hour if p['hora'] else 0
            horas_dict[hora] += p['tiempo_minutos']
        labels_t  = [f"{h:02d}:00" for h in range(24)]
        minutos_t = [horas_dict[h] for h in range(24)]
        nparos_t  = [0] * 24
    elif periodo == 'semanas':
        from collections import defaultdict
        semanas_dict = defaultdict(lambda: {'paros': 0, 'minutos': 0})
        for p in qs_graf.values('fecha', 'tiempo_minutos'):
            sem = p['fecha'].isocalendar()[1]
            semanas_dict[sem]['minutos'] += p['tiempo_minutos']
            semanas_dict[sem]['paros']   += 1
        ultima_semana = _date(d_desde.year, 12, 28).isocalendar()[1]

        sem_prefix = str(_('S'))
        labels_t  = [f"{sem_prefix}{s}" for s in range(1, ultima_semana + 1)]

        minutos_t = [semanas_dict[s]['minutos'] for s in range(1, ultima_semana + 1)]
        nparos_t  = [semanas_dict[s]['paros']   for s in range(1, ultima_semana + 1)]
    elif periodo == 'meses':
        from collections import defaultdict
        meses_dict_t = defaultdict(lambda: {'paros': 0, 'minutos': 0})
        for p in qs_graf.values('fecha', 'tiempo_minutos'):
            meses_dict_t[p['fecha'].month]['minutos'] += p['tiempo_minutos']
            meses_dict_t[p['fecha'].month]['paros']   += 1
        nombres_meses_t = [
            str(_('Enero')), str(_('Febrero')), str(_('Marzo')), str(_('Abril')),
            str(_('Mayo')), str(_('Junio')), str(_('Julio')), str(_('Agosto')),
            str(_('Septiembre')), str(_('Octubre')), str(_('Noviembre')), str(_('Diciembre')),
        ]
        labels_t  = nombres_meses_t
        minutos_t = [meses_dict_t[m]['minutos'] for m in range(1, 13)]
        nparos_t  = [meses_dict_t[m]['paros']   for m in range(1, 13)]
    else:
        # Agrupar por día
        tendencia_dict = defaultdict(lambda: {'paros': 0, 'minutos': 0})
        for p in qs_graf.values('fecha', 'tiempo_minutos'):
            key = p['fecha'].strftime('%Y-%m-%d')
            tendencia_dict[key]['paros']   += 1
            tendencia_dict[key]['minutos'] += p['tiempo_minutos']

        labels_t  = []
        minutos_t = []
        nparos_t  = []
        d = fi
        while d <= ff:
            key = d.strftime('%Y-%m-%d')
            labels_t.append(d.strftime('%d/%m'))
            minutos_t.append(tendencia_dict[key]['minutos'])
            nparos_t.append(tendencia_dict[key]['paros'])
            d += timedelta(days=1)

    # ── Catálogo falla→tipo, calculado una sola vez si Pareto y/o Barras lo usan ──
    fallas_con_tipo = None
    if modo_pareto == 'tipo_falla' or modo_barras == 'tipo_falla':

        fallas_con_tipo = {}
        for f in CatalogoFalla.objects.filter(area__in=areas_disp).exclude(tipo_falla=''):
            if f.nombre_es:
                fallas_con_tipo[f.nombre_es] = f.tipo_falla
            if f.nombre_en:
                fallas_con_tipo[f.nombre_en] = f.tipo_falla

    # ── Pareto ────────────────────────────────────────────────────────────────
    if modo_pareto == 'tipo_falla':
        tipo_dict = defaultdict(lambda: {'n_paros': 0, 'minutos': 0})
        for p in qs_graf.values('falla', 'tiempo_minutos'):
            tipo = fallas_con_tipo.get(p['falla'])
            if tipo:  # solo si tiene tipo asignado
                tipo_dict[tipo]['n_paros'] += 1
                tipo_dict[tipo]['minutos'] += p['tiempo_minutos'] or 0
        sorted_tipos = sorted(tipo_dict.items(), key=lambda x: x[1]['minutos'], reverse=True)
        labels_p  = [t[0] for t in sorted_tipos]
        minutos_p = [t[1]['minutos'] for t in sorted_tipos]
        nparos_p  = [t[1]['n_paros'] for t in sorted_tipos]
    elif modo_pareto == 'atendio':
        grupos_pareto = (
            qs_graf
            .values('atendio')
            .annotate(n_paros=Count('id'), minutos=Sum('tiempo_minutos'))
            .order_by('-minutos')
        )
        labels_p  = [g['atendio'] or _('Sin quien atendio') for g in grupos_pareto]
        minutos_p = [g['minutos'] or 0 for g in grupos_pareto]
        nparos_p  = [g['n_paros'] for g in grupos_pareto]
    elif modo_pareto == 'equipo':
        grupos_pareto = (
            qs_graf
            .values('equipo')
            .annotate(n_paros=Count('id'), minutos=Sum('tiempo_minutos'))
            .order_by('-' + campo_orden_barras)
        )
        labels_p  = [g['equipo'] for g in grupos_pareto]
        minutos_p = [g['minutos'] or 0 for g in grupos_pareto]
        nparos_p  = [g['n_paros'] for g in grupos_pareto]
    else:
        campo_pareto  = 'falla' if modo_pareto == 'falla' else 'responsable'
        grupos_pareto = (
            qs_graf.values(campo_pareto)
                .annotate(n_paros=Count('id'), minutos=Sum('tiempo_minutos'))
                .order_by('-minutos')
        )
        labels_p  = [g[campo_pareto] for g in grupos_pareto]
        minutos_p = [g['minutos'] or 0 for g in grupos_pareto]
        nparos_p  = [g['n_paros'] for g in grupos_pareto]

    total_p   = sum(minutos_p) or 1
    acum_p, acumulado = [], 0
    for m in minutos_p:
        acumulado += m
        acum_p.append(round(acumulado / total_p * 100))

    # ── Barras ────────────────────────────────────────────────────────────────
    if modo_barras == 'tipo_falla':

        tipo_dict_b = defaultdict(lambda: {'n_paros': 0, 'minutos': 0})
        for p in qs_graf.values('falla', 'tiempo_minutos'):
            tipo = fallas_con_tipo.get(p['falla'])
            if tipo:
                tipo_dict_b[tipo]['n_paros'] += 1
                tipo_dict_b[tipo]['minutos'] += p['tiempo_minutos'] or 0
        sorted_tipos_b = sorted(tipo_dict_b.items(), key=lambda x: x[1][campo_orden_barras], reverse=True)
        labels_b  = [t[0] for t in sorted_tipos_b]
        minutos_b = [t[1]['minutos'] for t in sorted_tipos_b]
        nparos_b  = [t[1]['n_paros'] for t in sorted_tipos_b]
    elif modo_barras == 'atendio':
        grupos_barras = (
            qs_graf
            .values('atendio')
            .annotate(n_paros=Count('id'), minutos=Sum('tiempo_minutos'))
            .order_by('-' + campo_orden_barras)
        )
        labels_b  = [g['atendio'] or _('Sin quien atendio') for g in grupos_barras]
        minutos_b = [g['minutos'] or 0 for g in grupos_barras]
        nparos_b  = [g['n_paros'] for g in grupos_barras]
    elif modo_barras == 'equipo':
        grupos_barras = (
            qs_graf
            .values('equipo')
            .annotate(n_paros=Count('id'), minutos=Sum('tiempo_minutos'))
            .order_by('-' + campo_orden_barras)
        )
        labels_b  = [g['equipo'] for g in grupos_barras]
        minutos_b = [g['minutos'] or 0 for g in grupos_barras]
        nparos_b  = [g['n_paros'] for g in grupos_barras]
    else:
        campo_barras  = 'falla' if modo_barras == 'falla' else 'responsable'
        grupos_barras = (
            qs_graf.values(campo_barras)
                .annotate(n_paros=Count('id'), minutos=Sum('tiempo_minutos'))
                .order_by('-' + campo_orden_barras)
        )
        labels_b  = [g[campo_barras] for g in grupos_barras]
        minutos_b = [g['minutos'] or 0 for g in grupos_barras]
        nparos_b  = [g['n_paros'] for g in grupos_barras]

    meses = [
        (1, _('Enero')), (2, _('Febrero')), (3, _('Marzo')), (4, _('Abril')),
        (5, _('Mayo')), (6, _('Junio')), (7, _('Julio')), (8, _('Agosto')),
        (9, _('Septiembre')), (10, _('Octubre')), (11, _('Noviembre')), (12, _('Diciembre')),
    ]

    return render(request, 'paros_app/analisis_paros.html', {
        'areas':                areas_disp,
        'area_id':              area_id,
        'periodo':              periodo,
        'fecha_desde':          fecha_desde,
        'fecha_hasta':          fecha_hasta,
        'semana_num':           semana_num,
        'anio_semana':          anio_semana,
        'mes_num':              mes_num,
        'mes_actual':           hoy.month,
        'anio_mes':             anio_mes,
        'anio_meses':           anio_meses,
        'anio_semanas':         anio_semanas,
        'meses':                meses,
        'anio_actual':          hoy.year,
        'turno':                turno,
        'sub_area_sel':         sub_area_sel,
        'subareas_disponibles': subareas_disponibles,
        'semana_actual':        semana_actual,
        'modo_pareto':          modo_pareto,
        'modo_barras':          modo_barras,
        'orden_barras':         orden_barras,
        'total_paros':          total_paros,
        'total_minutos':        total_minutos,
        'promedio_min':         promedio_min,
        'labels_p':             json.dumps(labels_p).replace('<', '\\u003c'),
        'minutos_p':            json.dumps(minutos_p),
        'nparos_p':             json.dumps(nparos_p),
        'acum_p':               json.dumps(acum_p),
        'labels_b':             json.dumps(labels_b).replace('<', '\\u003c'),
        'minutos_b':            json.dumps(minutos_b),
        'nparos_b':             json.dumps(nparos_b),
        'labels_t':             json.dumps(labels_t),
        'minutos_t':            json.dumps(minutos_t),
        'nparos_t':             json.dumps(nparos_t),
        'lista_fallas':         lista_fallas,
        'lista_responsables':   lista_responsables,
        'fallas_excluidas':     fallas_excluidas,
        'resp_excluidas':       resp_excluidas,
        'lista_tipos':          list(lista_tipos),
        'tipos_excluidos':      tipos_excluidos,
        'estatus_filtro':       estatus_filtro,
        'lista_atendio':        lista_atendio,
        'atendio_excluidos':    atendio_excluidos,
        'lista_equipos':        lista_equipos,
        'equipos_excluidos':    equipos_excluidos,
        'datos_escritorio':     _datos_escritorio(qs, qs_todo, areas_disp),
        'ae':                   _barra_escritorio(
                                areas_disp, area_id, subareas_disponibles, sub_area_sel, turno, estatus_filtro,
                                _periodo_escritorio(periodo, d_desde, d_hasta, hoy, [m[1] for m in meses]),
                                request.user.get_full_name() or request.user.username),
    })
