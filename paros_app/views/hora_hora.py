import json
from datetime import date
from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_POST
from django.utils.translation import gettext as _, pgettext
from django.utils.formats import date_format

from ..models import Area, RegistroHoraHora, ConfiguracionHoraHora
from login_app.permisos import get_perfil
from .utils import ANIO_MIN, ANIO_MAX, _entero_get
from django.shortcuts import redirect

from datetime import timedelta


HORAS_DIA      = list(range(6, 18))   # 6 a 17
HORAS_NOCHE    = list(range(18, 24)) + list(range(0, 6))  # 18 a 23 + 0 a 5
SKIDS_POR_HORA = 63  # skids planeados por cada hora con registro capturado

def _area_hora_hora():
    config = ConfiguracionHoraHora.objects.select_related('area').first()
    return config.area if config else None


@login_required
def hora_hora(request):
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)

    if not es_admin and not (perfil and perfil.ver_hora_hora):
        return redirect('paros:lista_paros')
    
    area_configurada = _area_hora_hora()
    if area_configurada and perfil and perfil.areas_hora_hora.filter(id=area_configurada.id).exists():
        areas = Area.objects.filter(id=area_configurada.id)
    else:
        areas = Area.objects.none()

    areas_con_tablas     = set(a.id for a in areas)
    areas_grafico        = areas
    
    hoy   = date.today()
    anio  = _entero_get(request.GET, 'anio', hoy.year,  ANIO_MIN, ANIO_MAX)
    mes   = _entero_get(request.GET, 'mes',  hoy.month, 1, 12)

    import calendar
    dias_mes = calendar.monthrange(anio, mes)[1]
    dias     = list(range(1, dias_mes + 1))

    # Columnas de día de las tablas de escritorio: inicial del día de la semana, fin de semana y hoy.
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
        dias_info.append({'n': d, 'ini': iniciales[f.weekday()], 'hoy': f == hoy, 'clase': clase})

    turnos = [
        {'clave': 'dia',   'nombre': _('Turno de día'),   'rango': '06:00 – 17:00', 'horas': HORAS_DIA},
        {'clave': 'noche', 'nombre': _('Turno de noche'), 'rango': '18:00 – 05:00', 'horas': HORAS_NOCHE},
    ]

    # Flechas ‹ › del mes en el encabezado
    anio_ant, mes_ant = (anio, mes - 1) if mes > 1 else (anio - 1, 12)
    anio_sig, mes_sig = (anio, mes + 1) if mes < 12 else (anio + 1, 1)

    registros_qs = RegistroHoraHora.objects.filter(
        area__in=areas,
        fecha__year=anio,
        fecha__month=mes,
    )

    # Organizar registros en dict {area_id: {turno: {dia: {hora: valor}}}}
    datos = {}
    for r in registros_qs:
        aid = r.area_id
        d   = r.fecha.day
        if aid not in datos:
            datos[aid] = {'dia': {}, 'noche': {}}
        if d not in datos[aid][r.turno]:
            datos[aid][r.turno][d] = {}
        datos[aid][r.turno][d][r.hora] = r.valor

    # Calcular totales por turno por día
    totales = {}
    for aid in datos:
        totales[aid] = {'dia': {}, 'noche': {}}
        for turno in ('dia', 'noche'):
            for d in dias:
                totales[aid][turno][d] = sum(
                    datos[aid][turno].get(d, {}).values()
                )

    meses = [
        (1,_('Enero')),(2,_('Febrero')),(3,_('Marzo')),(4,_('Abril')),
        (5,_('Mayo')),(6,_('Junio')),(7,_('Julio')),(8,_('Agosto')),
        (9,_('Septiembre')),(10,_('Octubre')),(11,_('Noviembre')),(12,_('Diciembre')),
    ]
    mes_nombre = dict(meses)[mes]

    return render(request, 'paros_app/hora_hora.html', {
        'areas':              areas,
        'dias':               dias,
        'dias_mes':           dias_mes,
        'anio':               anio,
        'mes':                mes,
        'meses':              meses,
        'horas_dia':          HORAS_DIA,
        'horas_noche':        HORAS_NOCHE,
        'datos_json':         json.dumps(datos),
        'totales_json':       json.dumps(totales),
        'areas_con_tablas':   areas_con_tablas,
        'areas_grafico':      areas_grafico,
        'dias_info':          dias_info,
        'iniciales_json':     json.dumps(iniciales),
        'turnos':             turnos,
        'mes_nombre':         mes_nombre,
        'anio_ant':           anio_ant,
        'mes_ant':            mes_ant,
        'anio_sig':           anio_sig,
        'mes_sig':            mes_sig,
        'hoy_iso':            hoy.isoformat(),
    })


@login_required
@require_POST
def guardar_hora_hora(request):
    try:
        data   = json.loads(request.body)
        area_id = data.get('area_id')
        fecha_str = data.get('fecha')   # YYYY-MM-DD
        turno  = data.get('turno')
        hora   = int(data.get('hora'))
        valor  = data.get('valor')

        perfil   = get_perfil(request.user)
        es_admin = request.user.is_superuser or (perfil and perfil.es_admin)

        area = Area.objects.get(id=area_id)

        if not es_admin:
            if not perfil or not perfil.areas_permitidas.filter(id=area_id).exists():
                return JsonResponse({'ok': False, 'error': 'Sin permiso'}, status=403)

        fecha = date.fromisoformat(fecha_str)

        if valor is None or valor == '':
            RegistroHoraHora.objects.filter(
                area=area, fecha=fecha, turno=turno, hora=hora
            ).delete()
            return JsonResponse({'ok': True, 'eliminado': True})

        valor = int(valor)
        if valor < 0 or valor > 99:
            return JsonResponse({'ok': False, 'error': 'El valor debe estar entre 0 y 99'}, status=400)
        obj, created = RegistroHoraHora.objects.update_or_create(
            area=area, fecha=fecha, turno=turno, hora=hora,
            defaults={'valor': valor}
        )
        return JsonResponse({'ok': True, 'created': created, 'valor': obj.valor})

    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)
    

@login_required
def eficiencia_data(request):
    from collections import defaultdict
    from django.db.models import Q

    area_id = request.GET.get('area_id')
    vista   = request.GET.get('vista', 'dia')  # dia | mes | anio
    desde   = request.GET.get('desde', '')
    hasta   = request.GET.get('hasta', '')

    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)

    if not area_id or not area_id.isdigit():
        return JsonResponse({'ok': False, 'error': 'Área requerida'}, status=400)

    try:
        area = Area.objects.get(id=area_id)
    except Area.DoesNotExist:
        return JsonResponse({'ok': False, 'error': 'Área no encontrada'}, status=404)
    if not es_admin:
        if not perfil or not perfil.areas_permitidas.filter(id=area_id).exists():
            return JsonResponse({'ok': False, 'error': 'Sin permiso'}, status=403)

    resultado = []
    from ..models import TargetHoraHora

    if vista == 'dia':
        try:
            f_desde = date.fromisoformat(desde)
            f_hasta = date.fromisoformat(hasta)
        except ValueError:
            hoy     = date.today()
            f_desde = hoy.replace(day=1)
            f_hasta = hoy

        # 1 query: todos los registros del rango
        regs_vals = RegistroHoraHora.objects.filter(
            area=area, fecha__gte=f_desde, fecha__lte=f_hasta
        ).values('fecha', 'turno', 'valor')

        dia_sum   = defaultdict(int)
        dia_hrs   = defaultdict(int)
        noche_sum = defaultdict(int)
        noche_hrs = defaultdict(int)
        for r in regs_vals:
            v = r['valor'] or 0
            if r['turno'] == 'dia':
                dia_sum[r['fecha']] += v
                dia_hrs[r['fecha']] += 1
            else:
                noche_sum[r['fecha']] += v
                noche_hrs[r['fecha']] += 1

        # 1 query: todos los targets de los meses en el rango
        anios_meses = set()

        d = f_desde
        while d <= f_hasta:
            anios_meses.add((d.year, d.month))
            d += timedelta(days=1)

        q_targets = Q()
        for (y, m) in anios_meses:
            q_targets |= Q(anio=y, mes=m)
        targets_map = {
            (t.anio, t.mes): t.target_eficiencia
            for t in TargetHoraHora.objects.filter(area=area).filter(q_targets)
        } if anios_meses else {}

        d = f_desde
        while d <= f_hasta:
            corridos  = dia_sum[d] + noche_sum[d]
            planeados = (dia_hrs[d] + noche_hrs[d]) * SKIDS_POR_HORA
            eficiencia = round(corridos / planeados * 100, 1) if planeados > 0 else None
            
            resultado.append({
                'fecha':      d.isoformat(),
                'label':      d.strftime('%d/%m'),
                'corridos':   corridos,
                'planeados':  planeados,
                'eficiencia': eficiencia,
                'target_ef':  targets_map.get((d.year, d.month)),
            })
            d += timedelta(days=1)

    elif vista == 'mes':
        anio      = _entero_get(request.GET, 'anio', date.today().year, ANIO_MIN, ANIO_MAX)
        mes_desde = _entero_get(request.GET, 'mes_desde', 1, 1, 12)
        mes_hasta = _entero_get(request.GET, 'mes_hasta', 12, mes_desde, 12)

        # 1 query: todos los registros del año/meses
        regs_vals = RegistroHoraHora.objects.filter(
            area=area, fecha__year=anio,
            fecha__month__gte=mes_desde, fecha__month__lte=mes_hasta
        ).values('fecha', 'turno', 'valor')

        mes_sum = defaultdict(int)
        mes_hrs = defaultdict(int)
        for r in regs_vals:
            v = r['valor'] or 0
            mes_sum[r['fecha'].month] += v
            mes_hrs[r['fecha'].month] += 1

        # 1 query: todos los targets del año/meses
        targets_map = {
            t.mes: t.target_eficiencia
            for t in TargetHoraHora.objects.filter(
                area=area, anio=anio,
                mes__gte=mes_desde, mes__lte=mes_hasta
            )
        }

        for mes in range(mes_desde, mes_hasta + 1):
            corridos  = mes_sum[mes]
            planeados = mes_hrs[mes] * SKIDS_POR_HORA
            eficiencia = round(corridos / planeados * 100, 1) if planeados > 0 else None
            resultado.append({
                'label':      date_format(date(anio, mes, 1), 'M'),     # "Ene" / "Jan" según el idioma
                'corridos':   corridos,
                'planeados':  planeados,
                'eficiencia': eficiencia,
                'target_ef':  targets_map.get(mes),
            })

    elif vista == 'anio':
        from ..models import TargetAnualHoraHora
        anio_desde = _entero_get(request.GET, 'anio_desde', date.today().year - 4, ANIO_MIN, ANIO_MAX)
        anio_hasta = _entero_get(request.GET, 'anio_hasta', date.today().year, anio_desde, ANIO_MAX)
        # 1 query: todos los registros del rango de años
        regs_vals = RegistroHoraHora.objects.filter(
            area=area,
            fecha__year__gte=anio_desde,
            fecha__year__lte=anio_hasta
        ).values('fecha', 'turno', 'valor')

        anio_sum = defaultdict(int)
        anio_hrs = defaultdict(int)
        for r in regs_vals:
            v = r['valor'] or 0
            anio_sum[r['fecha'].year] += v
            anio_hrs[r['fecha'].year] += 1

        # 1 query: todos los targets del rango de años
        targets_map = {
            t.anio: t.target_eficiencia
            for t in TargetAnualHoraHora.objects.filter(
                area=area, anio__gte=anio_desde, anio__lte=anio_hasta
            )
        }

        for anio in range(anio_desde, anio_hasta + 1):
            
            corridos  = anio_sum[anio]
            planeados = anio_hrs[anio] * SKIDS_POR_HORA
            eficiencia = round(corridos / planeados * 100, 1) if planeados > 0 else None
            
            resultado.append({
                'label':      str(anio),
                'corridos':   corridos,
                'planeados':  planeados,
                'eficiencia': eficiencia,
                'target_ef':  targets_map.get(anio),
            })

    return JsonResponse({'ok': True, 'datos': resultado})

@login_required
@require_POST
def guardar_target_hora_hora(request):
    try:
        from ..models import TargetHoraHora
        data              = json.loads(request.body)
        area_id           = data.get('area_id')
        anio              = int(data.get('anio'))
        mes               = int(data.get('mes'))
        target_skid       = data.get('target_skid')
        target_eficiencia = data.get('target_eficiencia')

        perfil   = get_perfil(request.user)
        es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
        if not es_admin:
            return JsonResponse({'ok': False, 'error': 'Sin permiso'}, status=403)

        area = Area.objects.get(id=area_id)

        obj, _ = TargetHoraHora.objects.update_or_create(
            area=area, anio=anio, mes=mes,
            defaults={
                'target_skid':       int(target_skid)       if target_skid       not in (None, '') else None,
                'target_eficiencia': float(target_eficiencia) if target_eficiencia not in (None, '') else None,
            }
        )
        return JsonResponse({
            'ok':                True,
            'target_skid':       obj.target_skid,
            'target_eficiencia': obj.target_eficiencia,
        })
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
def get_target_hora_hora(request):
    try:
        from ..models import TargetHoraHora
        area_id = request.GET.get('area_id')
        anio    = int(request.GET.get('anio'))
        mes     = int(request.GET.get('mes'))
        area    = Area.objects.get(id=area_id)
        obj     = TargetHoraHora.objects.filter(area=area, anio=anio, mes=mes).first()
        return JsonResponse({
            'ok':                True,
            'target_skid':       obj.target_skid       if obj else None,
            'target_eficiencia': obj.target_eficiencia if obj else None,
        })
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)
    

@login_required
@require_POST
def guardar_target_anual_hora_hora(request):
    try:
        from ..models import TargetAnualHoraHora
        data              = json.loads(request.body)
        area_id           = data.get('area_id')
        anio              = int(data.get('anio'))
        target_eficiencia = data.get('target_eficiencia')

        perfil   = get_perfil(request.user)
        es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
        if not es_admin:
            return JsonResponse({'ok': False, 'error': 'Sin permiso'}, status=403)

        area = Area.objects.get(id=area_id)

        obj, _ = TargetAnualHoraHora.objects.update_or_create(
            area=area, anio=anio,
            defaults={
                'target_eficiencia': float(target_eficiencia) if target_eficiencia not in (None, '') else None,
            }
        )
        return JsonResponse({
            'ok':                True,
            'target_eficiencia': obj.target_eficiencia,
        })
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)


@login_required
def get_target_anual_hora_hora(request):
    try:
        from ..models import TargetAnualHoraHora
        area_id = request.GET.get('area_id')
        anio    = int(request.GET.get('anio'))
        area    = Area.objects.get(id=area_id)
        obj     = TargetAnualHoraHora.objects.filter(area=area, anio=anio).first()
        return JsonResponse({
            'ok':                True,
            'target_eficiencia': obj.target_eficiencia if obj else None,
        })
    except Exception as e:
        return JsonResponse({'ok': False, 'error': str(e)}, status=400)