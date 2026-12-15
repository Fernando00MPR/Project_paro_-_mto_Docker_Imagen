import json
import calendar
from datetime import date, timedelta
from collections import defaultdict

import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter

from django.contrib.auth.decorators import login_required
from django.http import JsonResponse, HttpResponse
from django.shortcuts import render, redirect
from django.views.decorators.http import require_POST
from django.db.models import Q
from django.utils.translation import gettext as _, pgettext
from django.utils.formats import date_format

from ..models import RegistroAgv, ConfiguracionAgv, TargetAgv
from login_app.permisos import get_perfil
from .utils import ANIO_MIN, ANIO_MAX, _entero_get


AREAS_INTERNAS_VALIDAS = {'inyeccion', 'pintura'}


def _area_agv():
    config = ConfiguracionAgv.objects.select_related('area').first()
    return config.area if config else None


def _puede_editar(request):
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    return es_admin or (perfil and perfil.editar_bitacora_agv)


def _puede_ver(request):
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    return es_admin or (perfil and perfil.ver_bitacora_agv)


def _meses():
    return [
        (1, _('Enero')), (2, _('Febrero')), (3, _('Marzo')), (4, _('Abril')),
        (5, _('Mayo')), (6, _('Junio')), (7, _('Julio')), (8, _('Agosto')),
        (9, _('Septiembre')), (10, _('Octubre')), (11, _('Noviembre')), (12, _('Diciembre')),
    ]


def _anio_mes(request, hoy):
    """anio/mes de la URL (mal formados → el mes actual; fuera de rango → el límite) y los días del mes."""
    anio = _entero_get(request.GET, 'anio', hoy.year,  ANIO_MIN, ANIO_MAX)
    mes  = _entero_get(request.GET, 'mes',  hoy.month, 1, 12)
    return anio, mes, calendar.monthrange(anio, mes)[1]


@login_required
def bitacora_agv(request):
    if not _puede_ver(request):
        return redirect('paros:lista_paros')

    area = _area_agv()

    hoy = date.today()
    anio, mes, dias_mes = _anio_mes(request, hoy)
    dias = list(range(1, dias_mes + 1))

    datos   = {}
    targets = {}
    if area:
        registros_qs = RegistroAgv.objects.filter(area=area, fecha__year=anio, fecha__month=mes)
        for r in registros_qs:
            d = r.fecha.day
            datos.setdefault(r.area_interna, {'dia': {}, 'noche': {}})
            datos[r.area_interna][r.turno][d] = {'cantidad': r.cantidad, 'comentario': r.comentario}
        # Target por turno de cada área interna (una sola consulta); el botón
        # "Target N / turno" y los colores de las celdas salen pintados desde el inicio.
        targets = {
            t.area_interna: t.target_cantidad
            for t in TargetAgv.objects.filter(area=area, anio=anio, mes=mes)
        }

    meses      = _meses()
    mes_nombre = dict(meses)[mes]

    # Columnas de día de las tablas de escritorio: inicial del día de la semana,
    # fin de semana, hoy y días futuros (no se capturan).
    # pgettext porque "M" es martes y miércoles en español, pero en inglés son "T" y "W".
    iniciales = [
        pgettext('inicial de lunes', 'L'),     pgettext('inicial de martes', 'M'),
        pgettext('inicial de miércoles', 'M'), pgettext('inicial de jueves', 'J'),
        pgettext('inicial de viernes', 'V'),   pgettext('inicial de sábado', 'S'),
        pgettext('inicial de domingo', 'D'),
    ]
    dias_info = []
    for d in dias:
        f = date(anio, mes, d)
        clase = 'hoy' if f == hoy else ('finde' if f.weekday() >= 5 else '')
        dias_info.append({'n': d, 'ini': iniciales[f.weekday()], 'hoy': f == hoy,
                          'futuro': f > hoy, 'clase': clase})

    # Flechas ‹ › del mes; la de "siguiente" se bloquea si lleva a un mes futuro.
    anio_ant, mes_ant = (anio, mes - 1) if mes > 1 else (anio - 1, 12)
    anio_sig, mes_sig = (anio, mes + 1) if mes < 12 else (anio + 1, 1)
    sig_futuro = (anio_sig, mes_sig) > (hoy.year, hoy.month)

    areas_agv = [
        {'clave': clave, 'nombre': nombre, 'target': targets.get(clave)}
        for clave, nombre in RegistroAgv.AREA_INTERNA_CHOICES
    ]
    turnos = [
        {'clave': 'dia',   'nombre': _('Turno de día')},
        {'clave': 'noche', 'nombre': _('Turno de noche')},
    ]

    return render(request, 'paros_app/bitacora_agv.html', {
        'area':           area,
        'dias':           dias,
        'dias_mes':       dias_mes,
        'dias_info':      dias_info,
        'anio':           anio,
        'mes':            mes,
        'meses':          meses,
        'mes_nombre':     mes_nombre,
        'anio_ant':       anio_ant,
        'mes_ant':        mes_ant,
        'anio_sig':       anio_sig,
        'mes_sig':        mes_sig,
        'sig_futuro':     sig_futuro,
        'hoy_iso':        hoy.isoformat(),
        'datos_json':     json.dumps(datos).replace('<', '\\u003c'),
        'targets_json':   json.dumps(targets),
        'areas_internas': RegistroAgv.AREA_INTERNA_CHOICES,
        'areas_agv':      areas_agv,
        'turnos':         turnos,
        'puede_editar':   _puede_editar(request),
    })


@login_required
@require_POST
def guardar_agv(request):
    try:
        if not _puede_editar(request):
            return JsonResponse({'ok': False, 'error': 'Sin permiso'}, status=403)

        data         = json.loads(request.body)
        area_interna = data.get('area_interna')
        fecha_str    = data.get('fecha')
        turno        = data.get('turno')
        cantidad     = data.get('cantidad')
        comentario   = (data.get('comentario') or '').strip()[:200]

        if area_interna not in AREAS_INTERNAS_VALIDAS:
            return JsonResponse({'ok': False, 'error': 'Área interna inválida'}, status=400)

        area = _area_agv()
        if not area:
            return JsonResponse({'ok': False, 'error': 'Área no configurada'}, status=400)

        fecha = date.fromisoformat(fecha_str)

        if cantidad is None or cantidad == '':
            RegistroAgv.objects.filter(area=area, area_interna=area_interna, fecha=fecha, turno=turno).delete()
            return JsonResponse({'ok': True, 'eliminado': True})

        cantidad = int(cantidad)
        if cantidad < 0 or cantidad > 100:
            return JsonResponse({'ok': False, 'error': 'La cantidad debe estar entre 0 y 100'}, status=400)

        obj, created = RegistroAgv.objects.update_or_create(
            area=area, area_interna=area_interna, fecha=fecha, turno=turno,
            defaults={'cantidad': cantidad, 'comentario': comentario}
        )
        return JsonResponse({'ok': True, 'created': created, 'cantidad': obj.cantidad, 'comentario': obj.comentario})
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
def exportar_agv_excel(request):
    """Excel del mes: una hoja por área interna con Turno de día, Turno de noche,
    Total del día y Cumplimiento % por día, el target por turno y las notas."""
    if not _puede_ver(request):
        return redirect('paros:lista_paros')

    area = _area_agv()
    if not area:
        return redirect('paros:bitacora_agv')

    hoy = date.today()
    anio, mes, dias_mes = _anio_mes(request, hoy)
    mes_nombre = dict(_meses())[mes]

    # 2 consultas en total; se agrupa en memoria por (área interna, turno) → {día: registro}
    registros = defaultdict(dict)
    for r in RegistroAgv.objects.filter(area=area, fecha__year=anio, fecha__month=mes):
        registros[(r.area_interna, r.turno)][r.fecha.day] = r
    targets = {
        t.area_interna: t.target_cantidad
        for t in TargetAgv.objects.filter(area=area, anio=anio, mes=mes)
    }

    nombres_turno = {'dia': _('Turno de día'), 'noche': _('Turno de noche')}
    titulo_font = Font(bold=True, size=13)
    negrita     = Font(bold=True)
    head_fill   = PatternFill('solid', fgColor='4F46E5')
    head_font   = Font(bold=True, color='FFFFFF')
    total_fill  = PatternFill('solid', fgColor='F3F4F8')
    ok_fill     = PatternFill('solid', fgColor='E3F3E9')
    ok_font     = Font(bold=True, color='22663F')
    mal_fill    = PatternFill('solid', fgColor='FBE4E2')
    mal_font    = Font(bold=True, color='A8322A')
    centro      = Alignment(horizontal='center', vertical='center')

    wb = openpyxl.Workbook()
    wb.remove(wb.active)

    for clave, nombre in RegistroAgv.AREA_INTERNA_CHOICES:
        ws = wb.create_sheet(title=str(nombre)[:31])
        target = targets.get(clave)

        ws.cell(1, 1, _('AGVs en %(area)s — %(mes)s %(anio)s') % {
            'area': nombre, 'mes': mes_nombre, 'anio': anio}).font = titulo_font
        ws.cell(2, 1, _('Target por turno')).font = negrita
        ws.cell(2, 2, target if target is not None else _('Sin target'))

        # Encabezado: Día | 1 … N
        ws.cell(4, 1, _('Día'))
        for d in range(1, dias_mes + 1):
            ws.cell(4, d + 1, d)
        for c in range(1, dias_mes + 2):
            celda = ws.cell(4, c)
            celda.fill, celda.font, celda.alignment = head_fill, head_font, centro

        ws.cell(5, 1, nombres_turno['dia'])
        ws.cell(6, 1, nombres_turno['noche'])
        ws.cell(7, 1, _('Total del día')).font = negrita
        ws.cell(7, 1).fill = total_fill
        ws.cell(8, 1, _('Cumplimiento %')).font = negrita

        notas = []
        for d in range(1, dias_mes + 1):
            col = d + 1
            suma, n = 0, 0
            for fila, turno in ((5, 'dia'), (6, 'noche')):
                r = registros[(clave, turno)].get(d)
                if r is None:
                    continue
                ws.cell(fila, col, r.cantidad).alignment = centro
                suma += r.cantidad
                n += 1
                if r.comentario:
                    notas.append((r.fecha, turno, r.cantidad, r.comentario))

            total = ws.cell(7, col, suma if n else None)
            total.font, total.fill, total.alignment = negrita, total_fill, centro

            # Igual que la pantalla: target por turno × turnos capturados ese día
            planeado = target * n if (target and n) else None
            if planeado:
                cumple = suma >= planeado
                celda = ws.cell(8, col, round(suma / planeado, 3))
                celda.number_format = '0%'
                celda.alignment = centro
                celda.fill = ok_fill if cumple else mal_fill
                celda.font = ok_font if cumple else mal_font

        # Notas: Fecha · turno | Cantidad | Nota (la nota se extiende a la derecha)
        ws.cell(10, 1, _('Notas')).font = titulo_font
        fila = 11
        if notas:
            for c, texto in enumerate((_('Fecha y turno'), _('Cantidad'), _('Nota')), start=1):
                celda = ws.cell(fila, c, texto)
                celda.fill, celda.font = head_fill, head_font
            for fecha, turno, cantidad, nota in notas:
                fila += 1
                ws.cell(fila, 1, f"{fecha.strftime('%d/%m/%Y')} · {nombres_turno[turno]}")
                ws.cell(fila, 2, cantidad).alignment = centro
                ws.cell(fila, 3, nota)
        else:
            ws.cell(fila, 1, _('Sin notas en este mes'))

        ws.column_dimensions['A'].width = 28
        for d in range(1, dias_mes + 1):
            ws.column_dimensions[get_column_letter(d + 1)].width = 6
        ws.freeze_panes = 'B5'

    response = HttpResponse(content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    response['Content-Disposition'] = f'attachment; filename="Bitacora_AGVs_{anio}_{mes:02d}.xlsx"'
    wb.save(response)
    return response


@login_required
@require_POST
def guardar_target_agv(request):
    try:
        if not _puede_editar(request):
            return JsonResponse({'ok': False, 'error': 'Sin permiso'}, status=403)

        data            = json.loads(request.body)
        area_interna    = data.get('area_interna')
        anio            = int(data.get('anio'))
        mes             = int(data.get('mes'))
        target_cantidad = data.get('target_cantidad')

        if area_interna not in AREAS_INTERNAS_VALIDAS:
            return JsonResponse({'ok': False, 'error': 'Área interna inválida'}, status=400)

        area = _area_agv()
        if not area:
            return JsonResponse({'ok': False, 'error': 'Área no configurada'}, status=400)

        obj, creado = TargetAgv.objects.update_or_create(
            area=area, area_interna=area_interna, anio=anio, mes=mes,
            defaults={'target_cantidad': int(target_cantidad) if target_cantidad not in (None, '') else None}
        )
        return JsonResponse({'ok': True, 'target_cantidad': obj.target_cantidad})
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
def get_target_agv(request):
    try:
        area_interna = request.GET.get('area_interna')
        anio = int(request.GET.get('anio'))
        mes  = int(request.GET.get('mes'))
        area = _area_agv()
        obj  = TargetAgv.objects.filter(area=area, area_interna=area_interna, anio=anio, mes=mes).first() if area else None
        return JsonResponse({'ok': True, 'target_cantidad': obj.target_cantidad if obj else None})
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
def cumplimiento_agv_data(request):
    area_interna = request.GET.get('area_interna')
    vista        = request.GET.get('vista', 'dia')
    desde        = request.GET.get('desde', '')
    hasta        = request.GET.get('hasta', '')

    if area_interna not in AREAS_INTERNAS_VALIDAS:
        return JsonResponse({'ok': False, 'error': 'Área interna inválida'}, status=400)

    area = _area_agv()
    if not area:
        return JsonResponse({'ok': False, 'error': 'Área no configurada'}, status=400)

    resultado = []

    if vista == 'dia':
        try:
            f_desde = date.fromisoformat(desde)
            f_hasta = date.fromisoformat(hasta)
        except ValueError:
            hoy     = date.today()
            f_desde = hoy.replace(day=1)
            f_hasta = hoy

        regs_vals = RegistroAgv.objects.filter(
            area=area, area_interna=area_interna, fecha__gte=f_desde, fecha__lte=f_hasta
        ).values('fecha', 'cantidad')

        cant_sum   = defaultdict(int)
        turnos_sum = defaultdict(int)
        for r in regs_vals:
            cant_sum[r['fecha']]   += r['cantidad'] or 0
            turnos_sum[r['fecha']] += 1

        anios_meses = set()
        d = f_desde
        while d <= f_hasta:
            anios_meses.add((d.year, d.month))
            d += timedelta(days=1)

        q_targets = Q()
        for (y, m) in anios_meses:
            q_targets |= Q(anio=y, mes=m)
        targets_map = {
            (t.anio, t.mes): t.target_cantidad
            for t in TargetAgv.objects.filter(area=area, area_interna=area_interna).filter(q_targets)
        } if anios_meses else {}

        d = f_desde
        while d <= f_hasta:
            cantidad     = cant_sum[d]
            target       = targets_map.get((d.year, d.month))
            planeado     = (target * turnos_sum[d]) if (target and turnos_sum[d]) else None
            cumplimiento = round(cantidad / planeado * 100, 1) if planeado else None
            resultado.append({
                'label':        d.strftime('%d/%m'),
                'cantidad':     cantidad,
                'target':       planeado,
                'cumplimiento': cumplimiento,
            })
            d += timedelta(days=1)

    elif vista == 'mes':
        anio      = _entero_get(request.GET, 'anio', date.today().year, ANIO_MIN, ANIO_MAX)
        mes_desde = _entero_get(request.GET, 'mes_desde', 1, 1, 12)
        mes_hasta = _entero_get(request.GET, 'mes_hasta', 12, mes_desde, 12)

        regs_vals = RegistroAgv.objects.filter(
            area=area, area_interna=area_interna, fecha__year=anio,
            fecha__month__gte=mes_desde, fecha__month__lte=mes_hasta
        ).values('fecha', 'cantidad')

        mes_sum    = defaultdict(int)
        turnos_mes = defaultdict(int)
        for r in regs_vals:
            mes_sum[r['fecha'].month]    += r['cantidad'] or 0
            turnos_mes[r['fecha'].month] += 1

        targets_map = {
            t.mes: t.target_cantidad
            for t in TargetAgv.objects.filter(
                area=area, area_interna=area_interna, anio=anio,
                mes__gte=mes_desde, mes__lte=mes_hasta
            )
        }

        for mes in range(mes_desde, mes_hasta + 1):
            cantidad     = mes_sum[mes]
            target       = targets_map.get(mes)
            planeado     = (target * turnos_mes[mes]) if (target and turnos_mes[mes]) else None
            cumplimiento = round(cantidad / planeado * 100, 1) if planeado else None
            resultado.append({
                'label':        date_format(date(anio, mes, 1), 'M'),   # "Ene" / "Jan" según el idioma
                'cantidad':     cantidad,
                'target':       planeado,
                'cumplimiento': cumplimiento,
            })

    elif vista == 'anio':
        anio_desde = _entero_get(request.GET, 'anio_desde', date.today().year - 4, ANIO_MIN, ANIO_MAX)
        anio_hasta = _entero_get(request.GET, 'anio_hasta', date.today().year, anio_desde, ANIO_MAX)

        regs_vals = RegistroAgv.objects.filter(
            area=area, area_interna=area_interna,
            fecha__year__gte=anio_desde, fecha__year__lte=anio_hasta
        ).values('fecha', 'cantidad')

        anio_sum         = defaultdict(int)
        turnos_anio_mes  = defaultdict(int)  # clave (anio, mes)
        for r in regs_vals:
            y, m = r['fecha'].year, r['fecha'].month
            anio_sum[y]              += r['cantidad'] or 0
            turnos_anio_mes[(y, m)]  += 1

        targets_map = {
            (t.anio, t.mes): t.target_cantidad
            for t in TargetAgv.objects.filter(
                area=area, area_interna=area_interna, anio__gte=anio_desde, anio__lte=anio_hasta
            )
        }

        for anio in range(anio_desde, anio_hasta + 1):
            cantidad = anio_sum[anio]
            planeado = 0
            for mes in range(1, 13):
                target_mes = targets_map.get((anio, mes))
                if target_mes:
                    planeado += target_mes * turnos_anio_mes.get((anio, mes), 0)
            planeado     = planeado or None
            cumplimiento = round(cantidad / planeado * 100, 1) if planeado else None
            resultado.append({
                'label':        str(anio),
                'cantidad':     cantidad,
                'target':       planeado,
                'cumplimiento': cumplimiento,
            })

    return JsonResponse({'ok': True, 'datos': resultado})
