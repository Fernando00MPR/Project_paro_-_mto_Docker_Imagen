import calendar
from collections import defaultdict
from datetime import date, timedelta

from django.contrib.auth.decorators import login_required
from django.db.models import Count, Sum, Q
from django.shortcuts import render
from django.http import JsonResponse
from django.utils import timezone
from django.utils.translation import gettext as _

from ..models import Area, Paro, CatalogoResponsable
from login_app.permisos import permiso_requerido

_PARAMS_RANGO = ('rango', 
                 'semana_num',
                 'anio_semana',
                 'anio_semanas',
                 'mes_num',
                 'anio_mes',
                 'anio_meses',
                 'fecha_ini',
                 'fecha_fin')


def _nombres_meses():
    return [str(m) for m in (_('Enero'),
                             _('Febrero'),
                             _('Marzo'),
                             _('Abril'),
                             _('Mayo'),
                             _('Junio'),
                             _('Julio'),
                             _('Agosto'),
                             _('Septiembre'),
                             _('Octubre'),
                             _('Noviembre'),
                             _('Diciembre'),
                             )]


def _rango_fechas(get, hoy):
    """(rango, fecha_ini, fecha_fin) del Período. Lo usan la página y dashboard/json (antes estaba copiado en ambas).
    "Por número de semana" acepta anio_semana y "Por semana" acepta anio_semanas (los ‹ › de otro año)."""
    rango = get.get('rango', '7')

    def entero(nombre, defecto):
        try:
            return int(get.get(nombre, '') or defecto)
        except (TypeError, ValueError):
            return defecto

    try:
        if rango == 'custom':
            return rango, date.fromisoformat(get.get('fecha_ini', '')), date.fromisoformat(get.get('fecha_fin', str(hoy)))
        if rango == 'semana_num':
            anio, sem = entero('anio_semana', hoy.year), entero('semana_num', hoy.isocalendar()[1])
            return rango, date.fromisocalendar(anio, sem, 1), date.fromisocalendar(anio, sem, 7)
        if rango in ('semanas', 'meses'):
            anio = entero('anio_' + rango, hoy.year)
            return rango, date(anio, 1, 1), date(anio, 12, 31)
        if rango == 'mes':
            mes, anio = entero('mes_num', hoy.month), entero('anio_mes', hoy.year)
            return rango, date(anio, mes, 1), date(anio, mes, calendar.monthrange(anio, mes)[1])
    except (ValueError, OverflowError, calendar.IllegalMonthError):
        return rango, hoy - timedelta(days=7), hoy
    dias = int(rango) if rango.isdigit() else 7
    return rango, hoy - timedelta(days=dias - 1), hoy


def _paros(get, area_id, fecha_ini, fecha_fin):
    """Paros del Período con Área, Responsable y Estatus (sin el parámetro, Estatus = Aceptados)."""
    qs = Paro.objects.filter(fecha__gte=fecha_ini, fecha__lte=fecha_fin)
    if area_id:
        qs = qs.filter(area_id=area_id)
    responsable = get.get('responsable', '')
    if responsable:
        qs = qs.filter(responsable=responsable)
    estatus = get.get('estatus', 'verde')
    if estatus in ('rojo', 'amarillo', 'verde'):
        qs = qs.filter(estatus=estatus)
    return qs


def _serie_tendencia(qs, rango, fecha_ini, fecha_fin, hoy):
    """Minutos perdidos en el tiempo. Devuelve las etiquetas y datos de siempre (vista móvil) y la serie de
    escritorio [{txt, p = nombre completo, v, actual}]. Hoy → por hora · Por semana → semanas del año ·
    Por meses → meses · el resto → por día. Una consulta agrupada (hora: una por paro del día)."""
    if rango == '1':
        por_hora = defaultdict(int)
        for hora, minutos in qs.values_list('hora', 'tiempo_minutos'):
            por_hora[hora.hour if hora else 0] += minutos or 0
        ahora = timezone.localtime().hour
        serie = [{'txt': f'{h:02d}:00', 'p': f'{h:02d}:00', 'v': por_hora[h], 'actual': fecha_fin == hoy and h == ahora}
                 for h in range(24)]
        return [s['txt'] for s in serie], [s['v'] for s in serie], serie, 'hora'

    por_dia = {f: m or 0 for f, m in qs.values_list('fecha').annotate(m=Sum('tiempo_minutos')).order_by()}
    if rango == 'semanas':
        anio, por_sem = fecha_ini.year, defaultdict(int)
        for f, m in por_dia.items():
            por_sem[f.isocalendar()[1]] += m
        semanas = range(1, date(anio, 12, 28).isocalendar()[1] + 1)
        serie = [{'txt': _('S{n}').format(n=s), 'p': _('Semana {n}').format(n=s), 'v': por_sem[s],
                  'actual': hoy.isocalendar()[:2] == (anio, s)} for s in semanas]
        return [_('Sem {n}').format(n=f'{s:02d}') for s in semanas], [s['v'] for s in serie], serie, 'semana'
    if rango == 'meses':
        anio, por_mes, nombres = fecha_ini.year, defaultdict(int), _nombres_meses()
        for f, m in por_dia.items():
            por_mes[f.month] += m
        serie = [{'txt': nombres[m - 1], 'p': f'{nombres[m - 1]} {anio}', 'v': por_mes[m],
                  'actual': (anio, m) == (hoy.year, hoy.month)} for m in range(1, 13)]
        return nombres, [s['v'] for s in serie], serie, 'mes'
    fechas = [fecha_ini + timedelta(days=i) for i in range(max((fecha_fin - fecha_ini).days + 1, 0))]
    serie = [{'txt': f'{d:%d/%m}', 'p': f'{d:%d/%m/%Y}', 'v': por_dia.get(d, 0), 'actual': d == hoy} for d in fechas]
    return [str(d)[5:] for d in fechas], [s['v'] for s in serie], serie, 'dia'


def _payload(qs, rango, fecha_ini, fecha_fin, orden_top):
    """Lo que devuelve dashboard/json (auto-refresh cada 60 s) y lo que la página trae al cargar.
    Las claves de siempre las usan dashboard.js y la vista móvil; 'escritorio' es para la vista de escritorio."""
    hoy = date.today()
    agg = qs.aggregate(
        total=Count('id'), minutos=Sum('tiempo_minutos'),
        rechazados=Count('id', filter=Q(estatus='rojo')),
        pendiente=Count('id', filter=Q(estatus='amarillo')),
        aceptados=Count('id', filter=Q(estatus='verde')),
        turno1=Count('id', filter=Q(turno=1)), turno2=Count('id', filter=Q(turno=2)),
        turno1_min=Sum('tiempo_minutos', filter=Q(turno=1)), turno2_min=Sum('tiempo_minutos', filter=Q(turno=2)),
        n_responsables=Count('responsable', distinct=True), n_fallas=Count('falla', distinct=True),
        n_equipos=Count('equipo', distinct=True),
    )
    total_paros, total_minutos = agg['total'], agg['minutos'] or 0
    campo = 'minutos' if orden_top == 'minutos' else 'total'

    def top(columna):
        filas = (qs.values(columna).annotate(total=Count('id'), minutos=Sum('tiempo_minutos'))
                 .order_by('-' + campo, columna)[:8])
        return [{'nombre': r[columna] or '', 'total': r['total'], 'minutos': r['minutos'] or 0} for r in filas]

    top_resp, top_fallas, top_equipos = top('responsable'), top('falla'), top('equipo')
    labels, datos, serie, tipo = _serie_tendencia(qs, rango, fecha_ini, fecha_fin, hoy)
    return {
        'total_paros':      total_paros,
        'total_minutos':    total_minutos,
        'promedio_min':     round(total_minutos / total_paros, 1) if total_paros else 0,
        'rechazados':       agg['rechazados'],
        'pendiente':        agg['pendiente'],
        'aceptados':        agg['aceptados'],
        'turno1':           agg['turno1'],
        'turno2':           agg['turno2'],
        'top_responsables': top_resp,
        'top_fallas':       top_fallas,
        'top_equipos':      top_equipos,
        'max_resp':         max((r[campo] for r in top_resp), default=1),
        'max_falla':        max((r[campo] for r in top_fallas), default=1),
        'max_equipo':       max((r[campo] for r in top_equipos), default=1),
        'chart_labels':     labels,
        'chart_data':       datos,
        'escritorio': {
            'tipo':           tipo,
            'serie':          serie,
            'turno1_min':     agg['turno1_min'] or 0,
            'turno2_min':     agg['turno2_min'] or 0,
            'n_responsables': agg['n_responsables'],
            'n_fallas':       agg['n_fallas'],
            'n_equipos':      agg['n_equipos'],
        },
    }


def _periodo_barra(rango, fecha_ini, fecha_fin, hoy):
    """Período de la barra de escritorio (como en Análisis): opciones con sus parámetros GET, texto del botón,
    saltos ‹ › y los números editables entre ellos. Sin opción elegida = "Últimos 7 días" (el valor por omisión)."""
    anio_iso, sem_iso = hoy.isocalendar()[:2]
    opciones = [
        ('1',          _('Hoy'),                      {'rango': '1'}),
        ('30',         _('Últimos 30 días'),          {'rango': '30'}),
        ('semana_num', _('Por número de semana'),     {'rango': 'semana_num', 'semana_num': sem_iso, 'anio_semana': anio_iso}),
        ('semanas',    _('Por semana (año actual)'),  {'rango': 'semanas', 'anio_semanas': hoy.year}),
        ('mes',        _('Por mes'),                  {'rango': 'mes', 'mes_num': hoy.month, 'anio_mes': hoy.year}),
        ('meses',      _('Por meses (año completo)'), {'rango': 'meses', 'anio_meses': hoy.year}),
        ('custom',     _('Rango personalizado'),      {'rango': 'custom', 'fecha_ini': fecha_ini.isoformat(),
                                                       'fecha_fin': fecha_fin.isoformat()}),
    ]
    ant = sig = None
    campos, fijos, texto = [], {}, ''
    if rango == 'semana_num':
        anio, sem = fecha_ini.isocalendar()[:2]
        texto  = _('Semana %(s)s · %(a)s') % {'s': sem, 'a': anio}
        fijos  = {'rango': 'semana_num', 'anio_semana': anio}
        campos = [{'param': 'semana_num', 'label': _('Número de semana'), 'valor': sem, 'min': 1,
                   'max': date(anio, 12, 28).isocalendar()[1], 'ancho': 36}]

        def semana(d):
            return {'rango': 'semana_num', 'semana_num': d.isocalendar()[1], 'anio_semana': d.isocalendar()[0]}
        ant = semana(fecha_ini - timedelta(days=7))
        if fecha_ini + timedelta(days=7) <= hoy:
            sig = semana(fecha_ini + timedelta(days=7))
    elif rango == 'mes':
        texto  = f'{_nombres_meses()[fecha_ini.month - 1]} {fecha_ini.year}'
        fijos  = {'rango': 'mes'}
        campos = [{'param': 'mes_num', 'label': _('Mes'), 'valor': f'{fecha_ini.month:02}', 'min': 1, 'max': 12, 'ancho': 30},
                  {'param': 'anio_mes', 'label': _('Año'), 'valor': fecha_ini.year, 'min': 2015, 'max': hoy.year, 'ancho': 50}]
        previo, siguiente = fecha_ini - timedelta(days=1), fecha_fin + timedelta(days=1)
        ant = {'rango': 'mes', 'mes_num': previo.month, 'anio_mes': previo.year}
        if siguiente <= hoy:
            sig = {'rango': 'mes', 'mes_num': siguiente.month, 'anio_mes': siguiente.year}
    elif rango in ('semanas', 'meses'):
        anio, clave = fecha_ini.year, 'anio_' + rango
        texto  = (_('Por semana · %(a)s') if rango == 'semanas' else _('Por mes · %(a)s')) % {'a': anio}
        fijos  = {'rango': rango}
        campos = [{'param': clave, 'label': _('Año'), 'valor': anio, 'min': 2015, 'max': hoy.year, 'ancho': 50}]
        ant = {'rango': rango, clave: anio - 1}
        if anio < hoy.year:
            sig = {'rango': rango, clave: anio + 1}
    elif rango == 'custom':
        texto = f'{fecha_ini:%d/%m/%Y} – {fecha_fin:%d/%m/%Y}'
    else:
        texto = next((str(etiqueta) for valor, etiqueta, p in opciones if valor == rango), '')

    params = {valor: p for valor, etiqueta, p in opciones}
    params[''] = {}                                    # "Últimos 7 días": sin parámetros
    return {
        'valor':    rango if rango in params else '',
        'texto':    texto,
        'opciones': [{'value': valor, 'label': etiqueta} for valor, etiqueta, p in opciones],
        'desde':    fecha_ini.isoformat(),
        'hasta':    fecha_fin.isoformat(),
        'ant':      ant,
        'sig':      sig,
        'campos':   campos,
        'js':       {'claves': _PARAMS_RANGO, 'params': params, 'ant': ant, 'sig': sig, 'fijos': fijos},
    }


def _barra_dashboard(areas, area_id, responsables, responsable, estatus, periodo_info):
    """Barra de filtros de escritorio: valor, texto y opciones de cada FilterSelect."""
    def filtro(valor, opciones):
        return {'valor': valor, 'opciones': opciones,
                'texto': next((o['label'] for o in opciones if o['value'] == valor), '')}
    return {
        'area':        filtro(area_id, [{'value': str(a.id), 'label': a.nombre} for a in areas]),
        'responsable': filtro(responsable, [{'value': r, 'label': r} for r in responsables]),
        'estatus':     filtro(estatus if estatus in ('verde', 'rojo', 'amarillo') else '', [
            {'value': 'verde',    'label': _('Aceptados'),  'color': '#22A06B'},
            {'value': 'rojo',     'label': _('Rechazados'), 'color': '#D9534F'},
            {'value': 'amarillo', 'label': _('Pendientes'), 'color': '#D9A23B'},
        ]),
        'periodo':     periodo_info,
        'textos': {
            'aLas':       _('Actualizado a las {h}'),
            'haceMin':    _('hace {n} min'),
            'horas':      _('{h} h {m} min'),
            'aceptSub':   _('{p}% de los paros'),
            'paros':      [_('{n} paro'), _('{n} paros')],
            'turno1':     _('Turno 1'),
            'turno2':     _('Turno 2'),
            'chip':       _('{p} · {v} min'),
            'ariaTendencia': _('Minutos perdidos en el periodo'),
            'ordenMin':   _('ordenado por minutos perdidos'),
            'ordenCant':  _('ordenado por número de paros'),
            'cuenta': {
                'top_responsables': [_('{n} responsable'), _('{n} responsables')],
                'top_fallas':       [_('{n} falla'), _('{n} fallas')],
                'top_equipos':      [_('{n} equipo'), _('{n} equipos')],
            },
            'sinNombre': {'top_responsables': _('Sin asignar'), 'top_fallas': _('Sin falla'),
                          'top_equipos': _('Sin equipo')},
            'sinDatos':   _('Sin datos'),
        },
    }


@login_required
@permiso_requerido('ver_dashboard')
def dashboard(request):
    # ── Filtros ───────────────────────────────────────────────────────────────
    areas         = Area.objects.all()
    primera_area  = areas.first()
    area_id       = request.GET.get('area', str(primera_area.id) if primera_area else '')
    hoy           = date.today()
    rango, fecha_ini, fecha_fin = _rango_fechas(request.GET, hoy)
    año_actual    = hoy.year
    semana_num    = request.GET.get('semana_num', '')
    semana_actual = hoy.isocalendar()[1]
    mes_num       = request.GET.get('mes_num', '')
    anio_mes      = request.GET.get('anio_mes', '')
    anio_meses    = request.GET.get('anio_meses', '')

    responsable_filtro = request.GET.get('responsable', '')
    estatus_filtro = request.GET.get('estatus', 'verde')
    qs = _paros(request.GET, area_id, fecha_ini, fecha_fin).select_related('area')

    area_actual = None
    if area_id:
        try:
            area_actual = Area.objects.get(id=area_id)
        except Area.DoesNotExist:
            pass

    # ── KPIs ──────────────────────────────────────────────────────────────────
    _agg = qs.aggregate(
    total_paros   = Count('id'),
    total_minutos = Sum('tiempo_minutos'),
    rechazados    = Count('id', filter=Q(estatus='rojo')),
    pendiente     = Count('id', filter=Q(estatus='amarillo')),
    aceptados     = Count('id', filter=Q(estatus='verde')),
    turno1        = Count('id', filter=Q(turno=1)),
    turno2        = Count('id', filter=Q(turno=2)),
    )
    total_paros   = _agg['total_paros']
    total_minutos = _agg['total_minutos'] or 0
    total_horas   = round(total_minutos / 60, 1)
    promedio_min  = round(total_minutos / total_paros, 1) if total_paros else 0
    
    # ── Estatus counts ────────────────────────────────────────────────────────
    Rechazados    = _agg['rechazados']
    Pendiente     = _agg['pendiente']
    Aceptados     = _agg['aceptados']

    # ── Orden en los rankings: por minutos (defailt) o por cantidad de  paros ─
    orden_top = request.GET.get('orden_top', 'minutos')
    orden_top = orden_top if orden_top in ('minutos', 'cantidad') else 'minutos'
    campo_orden = '-minutos' if orden_top == 'minutos' else '-total'

    # ── Top responsables ──────────────────────────────────────────────────────
    top_responsables = (
        qs.values('responsable')
        .annotate(total=Count('id'), minutos=Sum('tiempo_minutos'))
        .order_by(campo_orden)[:8]
    )

    # ── Top fallas ────────────────────────────────────────────────────────────
    top_fallas = (
        qs.values('falla')
        .annotate(total=Count('id'), minutos=Sum('tiempo_minutos'))
        .order_by(campo_orden)[:8]
    )

    # ── Top equipos ───────────────────────────────────────────────────────────
    top_equipos = (
        qs.values('equipo')
        .annotate(total=Count('id'), minutos=Sum('tiempo_minutos'))
        .order_by(campo_orden)[:8]
    )

    # ── Paros por turno ───────────────────────────────────────────────────────
    turno1 = _agg['turno1']
    turno2 = _agg['turno2']

    # ── Tendencia diaria ──────────────────────────────────────────────────────
    tendencia_dict = defaultdict(lambda: {'paros': 0, 'minutos': 0})
    for p in qs.values('fecha', 'tiempo_minutos'):
        key = str(p['fecha'])
        tendencia_dict[key]['paros']   += 1
        tendencia_dict[key]['minutos'] += p['tiempo_minutos']

    tendencia = []
    delta = (fecha_fin - fecha_ini).days + 1
    for i in range(delta):
        d = str(fecha_ini + timedelta(days=i))
        tendencia.append({
            'fecha':   d,
            'paros':   tendencia_dict[d]['paros'],
            'minutos': tendencia_dict[d]['minutos'],
        })

    meses = [
        (1, _('Enero')), (2, _('Febrero')), (3, _('Marzo')), (4, _('Abril')),
        (5, _('Mayo')), (6, _('Junio')), (7, _('Julio')), (8, _('Agosto')),
        (9, _('Septiembre')), (10, _('Octubre')), (11, _('Noviembre')), (12, _('Diciembre')),
    ]

    # ── Por hora (solo si es "Hoy") ───────────────────────────────────────────
    es_hoy     = (rango == '1')
    es_semanas = (rango == 'semanas')
    es_meses   = (rango == 'meses')
    horas_dict = {str(i).zfill(2): {'paros': 0, 'minutos': 0} for i in range(24)}
    if es_hoy:
        for p in qs:
            h = str(p.hora.hour).zfill(2)
            horas_dict[h]['paros']   += 1
            horas_dict[h]['minutos'] += p.tiempo_minutos or 0
    paros_por_hora = [
        {'hora': f'{k}:00', 'total': horas_dict[k]['paros'], 'minutos': horas_dict[k]['minutos']}
        for k in sorted(horas_dict)
    ]
    max_hora = max((x['minutos'] for x in paros_por_hora), default=1)

    # ── Por semana ISO ────────────────────────────────────────────────────────
    semanas_dict = {str(s).zfill(2): {'paros': 0, 'minutos': 0} for s in range(1, 54)}
    if es_semanas:
        for p in qs:
            s = str(p.fecha.isocalendar()[1]).zfill(2)
            semanas_dict[s]['paros']   += 1
            semanas_dict[s]['minutos'] += p.tiempo_minutos or 0
    ultima_semana = date(año_actual, 12, 28).isocalendar()[1]
    paros_por_semana = [
        {'semana': k, 'paros': semanas_dict[k]['paros'], 'minutos': semanas_dict[k]['minutos']}
        for k in sorted(semanas_dict)
        if int(k) <= ultima_semana
    ]

    # ── Por mes (año completo) ─────────────────────────────────────────────────
    meses_dict = {m: {'paros': 0, 'minutos': 0} for m in range(1, 13)}
    if es_meses:
        for p in qs.values('fecha', 'tiempo_minutos'):
            m = p['fecha'].month
            meses_dict[m]['paros']   += 1
            meses_dict[m]['minutos'] += p['tiempo_minutos'] or 0
    meses_map = dict(meses)
    paros_por_mes = [
        {'mes': m, 'mes_label': str(meses_map[m]), 'paros': meses_dict[m]['paros'], 'minutos': meses_dict[m]['minutos']}
        for m in range(1, 13)
    ]

    # ── Máximos para escalar barras ───────────────────────────────────────────

    # Debe ser el mismo campo por el que se ordenó (orden_top), si no la barra
    # más ancha no coincidiría con el primer lugar de la lista.
    campo_valor = 'minutos' if orden_top == 'minutos' else 'total' 
    max_resp   = max((r[campo_valor] for r in top_responsables), default=1)
    max_falla  = max((f[campo_valor] for f in top_fallas),       default=1)
    max_equipo = max((e[campo_valor] for e in top_equipos),      default=1)
    max_tend   = max((d['paros'] for d in tendencia),        default=1)

    # ── Responsables disponibles para el filtro ───────────────────────────────
    if area_id:
        responsables_disponibles = list(
            CatalogoResponsable.objects.filter(area_id=area_id)
            .values_list('responsable', flat=True).order_by('responsable')
        )
    else:
        responsables_disponibles = list(
            CatalogoResponsable.objects.all()
            .values_list('responsable', flat=True).distinct().order_by('responsable')
        )

    return render(request, 'paros_app/dashboard/dashboard.html', {
        'areas':                    areas,
        'area_actual':              area_actual,
        'area_id':                  area_id,
        'rango':                    rango,
        'semana_num':               semana_num,
        'semana_actual':            semana_actual,
        'mes_num':                  mes_num,
        'mes_actual':               date.today().month,
        'anio_mes':                 anio_mes,
        'anio_meses':               anio_meses,
        'meses':                    meses,
        'es_hoy':                   es_hoy,
        'es_semanas':               es_semanas,
        'es_meses':                 es_meses,
        'paros_por_hora':           paros_por_hora,
        'paros_por_semana':         paros_por_semana,
        'paros_por_mes':            paros_por_mes,
        'año_actual':               año_actual,
        'max_hora':                 max_hora,
        'fecha_ini':                fecha_ini,
        'fecha_fin':                fecha_fin,
        'total_paros':              total_paros,
        'total_minutos':            total_minutos,
        'total_horas':              total_horas,
        'promedio_min':             promedio_min,
        'Rechazados':               Rechazados,
        'Pendiente':                Pendiente,
        'Aceptados':                Aceptados,
        'responsable_filtro':       responsable_filtro,
        'responsables_disponibles': responsables_disponibles,
        'top_responsables':         top_responsables,
        'top_fallas':               top_fallas,
        'top_equipos':              top_equipos,
        'turno1':                   turno1,
        'turno2':                   turno2,
        'tendencia':                tendencia,
        'max_resp':                 max_resp,
        'max_falla':                max_falla,
        'max_equipo':               max_equipo,
        'max_tend':                 max_tend,
        'estatus_filtro':           estatus_filtro,
        'orden_top':                orden_top,
        # Escritorio: barra de filtros y los mismos datos que devuelve dashboard/json
        'dsh':                      _barra_dashboard(areas, area_id, responsables_disponibles, responsable_filtro, estatus_filtro,
                                    _periodo_barra(rango, fecha_ini, fecha_fin, hoy)),
        'dsh_datos':                _payload(qs, rango, fecha_ini, fecha_fin, orden_top),
    })


@login_required
@permiso_requerido('ver_dashboard')
def dashboard_json(request):
    primera_area = Area.objects.first()
    area_id      = request.GET.get('area', str(primera_area.id) if primera_area else '')
    rango, fecha_ini, fecha_fin = _rango_fechas(request.GET, date.today())
    orden_top    = request.GET.get('orden_top', 'minutos')
    orden_top    = orden_top if orden_top in ('minutos', 'cantidad') else 'minutos'
    qs = _paros(request.GET, area_id, fecha_ini, fecha_fin)
    return JsonResponse(_payload(qs, rango, fecha_ini, fecha_fin, orden_top))
    