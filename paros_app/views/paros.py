import json
from collections import Counter, defaultdict
from datetime import datetime, date, time

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Sum, Q, Count
from django.http import JsonResponse, QueryDict
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods
from django.utils import timezone
from django.utils.http import url_has_allowed_host_and_scheme
from django.utils.translation import gettext as _, ngettext

from ..forms import ParoForm
from login_app.permisos import permiso_requerido, get_perfil
from .utils import (
    _aplicar_filtros, 
    _aplicar_orden, 
    _resumen_filtros_activos, 
    _conteo_mas_filtros,
    _nombre_bilingue, 
    ESTATUS_LABELS
)
from ..models import Area, Paro, BitacoraParo, CatalogoFalla, CatalogoEquipo, CatalogoResponsable, ImagenParo, imagen_subida_valida
from menu_app.avisos import aviso

# ── Helpers internos ──────────────────────────────────────────────────────────

def _registrar_bitacora(paro, usuario, campo, anterior, nuevo):
    """Guarda un registro en la bitácora solo si el valor cambió."""
    ant = str(anterior) if anterior is not None else ''
    nue = str(nuevo)    if nuevo    is not None else ''
    if ant != nue:
        BitacoraParo.objects.create(
            paro=paro, usuario=usuario,
            campo=campo, valor_anterior=ant, valor_nuevo=nue
        )


def _avisar_ignoradas(request, n):
    """Aviso de archivos que no eran fotos JPG o PNG (crear y editar paro)."""
    messages.warning(request, aviso(_("Archivos ignorados"),
                                    ngettext("{n} archivo no es una foto JPG o PNG", "{n} archivos no son fotos JPG o PNG", n).format(n=n)))


def _campos_paro_dict(paro):
    """Snapshot de campos auditables de un paro."""
    ESTATUS_L = {'rojo': 'Rechazado', 'amarillo': 'Pendiente', 'verde': 'Aceptado'}
    return {
        'area':           paro.area.nombre,
        'fecha':          paro.fecha.strftime('%d/%m/%Y'),
        'turno':          str(paro.turno),
        'hora':           paro.hora.strftime('%H:%M'),
        'falla':          paro.falla,
        'responsable':    paro.responsable,
        'equipo':         paro.equipo,
        'tiempo_minutos': str(paro.tiempo_minutos),
        'comentarios':    paro.comentarios or '',
        'estatus':        ESTATUS_L.get(paro.estatus, paro.estatus),
    }


# ── Lista de paros: helpers compartidos (escritorio, celular y conteo del modal) ──

def _areas_visibles(user, perfil):
    """Áreas cuyos paros puede ver el usuario. None = todas (superusuario, admin, ver_todos_paros o sin perfil)."""
    if user.is_superuser or not perfil or perfil.es_admin or perfil.ver_todos_paros:
        return None
    return perfil.areas_permitidas.all()


def _paros_visibles(user, perfil):
    """Paros de las áreas que el usuario puede ver (todos si puede ver todas). Las vistas de UN paro
    lo usan a través de _paro_visible; el de otra área se trata igual que si no existiera."""
    visibles = _areas_visibles(user, perfil)
    return Paro.objects.all() if visibles is None else Paro.objects.filter(area__in=visibles)


def _paro_visible(user, perfil, paro_id):
    """El paro si es de un área que el usuario puede ver; None si ya no existe o es de otra área
    (un solo caso para los dos: así no se revela qué números de paro existen en otras áreas)."""
    return _paros_visibles(user, perfil).filter(id=paro_id).first()


def _sin_acceso_paro():
    """(título, detalle) del aviso cuando _paro_visible no encuentra el paro."""
    return _("Sin acceso a este paro"), _("Ya no existe o es de un área a la que no tienes acceso")


def _next_seguro(request):
    """?next= (o el campo oculto next del formulario) solo si es una ruta de este sitio; si no, ''.
    Bloquea //otro-sitio, /\\otro-sitio, https://… y javascript:, que además se pintan en el botón Cancelar."""
    next_url = request.GET.get('next', '') or request.POST.get('next', '')
    if next_url.startswith('/') and url_has_allowed_host_and_scheme(next_url, allowed_hosts={request.get_host()}):
        return next_url
    return ''


# ── Editar paro (escritorio): valores guardados e historial ──────────────────

def _originales_paro(paro):
    """Valores guardados del paro, en el mismo formato que manda el formulario (fecha d/m/Y, hora HH:MM,
    estatus como código). La pantalla los usa para marcar los campos modificados y para «Deshacer»."""
    return {
        'area':        str(paro.area_id),
        'turno':       str(paro.turno),
        'fecha':       paro.fecha.strftime('%d/%m/%Y'),
        'hora':        paro.hora.strftime('%H:%M'),
        'falla':       paro.falla or '',
        'equipo':      paro.equipo or '',
        'responsable': paro.responsable or '',
        'tiempo':      str(paro.tiempo_minutos),
        'atendio':     paro.atendio or '',
        'comentarios': paro.comentarios or '',
        'estatus':     paro.estatus,
    }


_ESTATUS_CODIGO = {'Rechazado': 'rojo', 'Pendiente': 'amarillo', 'Aceptado': 'verde'}   # Editar guarda la etiqueta; la lista, el código
_COLORES_AVATAR = ('#5B5BD6', '#2E8B57', '#C9653A', '#2F7FC1', '#9B4DCA', '#B23A63', '#0E8A8A', '#7A6A2E')


def _autor(usuario):
    """Nombre, iniciales y color del avatar (fijo por usuario, según su id)."""
    if usuario is None:
        return {'nombre': _("Sistema"), 'iniciales': '·', 'color': '#9A9CAE'}
    nombre = usuario.get_full_name() or usuario.username
    return {'nombre':    nombre,
            'iniciales': ''.join(p[0] for p in nombre.split()[:2]).upper(),
            'color':     _COLORES_AVATAR[usuario.id % len(_COLORES_AVATAR)]}


def _historial_paro(bitacora):
    """Historial de la pantalla de escritorio; bitacora viene de la línea más reciente a la más vieja.
    Un guardado escribe una línea por campo, con milisegundos de diferencia: las del mismo usuario a 5 s
    o menos de la anterior forman un solo evento. El alta («creado») va aparte, al pie del historial."""
    etiquetas = {
        'area': _("Área"), 'fecha': _("Fecha"), 'turno': _("Turno"), 'hora': _("Hora de inicio"),
        'falla': _("Falla"), 'equipo': _("Equipo"), 'responsable': _("Responsable"),
        'tiempo_minutos': _("Tiempo perdido"), 'comentarios': _("Comentarios"), 'estatus': _("Estatus"),
    }
    estatus_txt = {'rojo': _("Rechazado"), 'amarillo': _("Pendiente"), 'verde': _("Aceptado")}

    def valor(campo, v):
        if campo == 'estatus':
            cod = _ESTATUS_CODIGO.get(v, v)
            return {'txt': estatus_txt.get(cod, v), 'cod': cod}
        if campo == 'turno' and v in ('1', '2'):
            v = _("Turno {n}").format(n=v)
        elif campo == 'hora':
            v = v[:5]
        elif campo == 'tiempo_minutos' and v:
            v = _("{n} min").format(n=v)
        return {'txt': v, 'cod': ''}
    
    hoy = timezone.localdate()
    eventos, creado = [], None
    for b in bitacora:
        if b.campo == 'creado':
            creado = b
            continue
        cambio = {'campo': b.campo, 'etiqueta': etiquetas.get(b.campo, b.campo),
                  'mono': b.campo in ('fecha', 'hora', 'tiempo_minutos'),
                  'antes': valor(b.campo, b.valor_anterior), 'despues': valor(b.campo, b.valor_nuevo)}
        ev = eventos[-1] if eventos else None
        if ev and ev['usuario_id'] == b.usuario_id and (ev['desde'] - b.fecha_hora).total_seconds() <= 5:
            ev['cambios'].insert(0, cambio)          # dentro del evento, en el orden en que se guardaron
            ev['desde'] = b.fecha_hora
            continue
        local = timezone.localtime(b.fecha_hora)
        dias  = (hoy - local.date()).days
        eventos.append({
            'usuario_id': b.usuario_id, 'desde': b.fecha_hora, 'local': local,
            'autor': _autor(b.usuario), 'hora': local.strftime('%H:%M'),
            'dia': _("Hoy") if dias == 0 else _("Ayer") if dias == 1 else local.strftime('%d/%m/%Y'),
            'cambios': [cambio],
        })

    for ev in eventos:
        campos = {c['campo'] for c in ev['cambios']}
        ev['tipos'] = ' '.join(t for t, si in (('estatus', 'estatus' in campos), ('datos', bool(campos - {'estatus'}))) if si)

    ultimo_cambio = None
    if eventos:
        local = eventos[0]['local']
        dias  = (hoy - local.date()).days
        hora  = local.strftime('%H:%M')
        ultimo_cambio = (_("hoy {hora}").format(hora=hora) if dias == 0 else
                         _("ayer {hora}").format(hora=hora) if dias == 1 else local.strftime('%d/%m/%Y %H:%M'))
    return {
        'eventos':       eventos,
        'n_estatus':     sum('estatus' in ev['tipos'] for ev in eventos),
        'n_datos':       sum('datos' in ev['tipos'] for ev in eventos),
        'creado':        {'autor': _autor(creado.usuario),
                          'cuando': timezone.localtime(creado.fecha_hora).strftime('%d/%m/%Y %H:%M')} if creado else None,
        'ultimo_cambio': ultimo_cambio,
    }


def _permisos_lista(user, perfil):
    """Permisos de la pantalla: las mismas reglas que tenían las dos vistas."""
    es_admin = user.is_superuser or bool(perfil and perfil.es_admin)

    def puede(*campos):
        return es_admin or bool(perfil and any(getattr(perfil, c) for c in campos))

    return {
        'puede_crear':              puede('crear_paro'),
        'puede_editar':             puede('editar_paro', 'editar_eliminar_paro'),
        'puede_editar_comentarios': puede('editar_comentarios', 'editar_paro', 'editar_eliminar_paro'),
        'puede_eliminar':           puede('editar_eliminar_paro'),
        'puede_estatus':            puede('cambiar_estatus_paro', 'editar_paro', 'editar_eliminar_paro'),
        'puede_exportar':           puede('exportar_paros'),
        'puede_importar':           puede('importar_paros'),
        # Botón "Seleccionar" (escritorio): solo si hay al menos una acción en grupo permitida
        'puede_seleccionar':        puede('cambiar_estatus_paro', 'editar_paro', 'editar_eliminar_paro', 'exportar_paros'),
    }

# Máximo de paros por acción en grupo (selección de varios paros en escritorio, también "todo el periodo")
LIMITE_GRUPO = 100

def _filtrar_paros(paros_qs, request):
    """Aplica los filtros de la URL (sin fechas = hoy). Devuelve (get_params, base, qs):
    base lleva todo menos el estatus (para contar los chips de estatus); qs lleva también el estatus."""
    return _filtrar_paros_params(paros_qs, request.GET)

def _filtrar_paros_params(paros_qs, params):
    """Lo mismo que _filtrar_paros, con los filtros en un QueryDict (las acciones en grupo los mandan en el body)."""
    hoy        = date.today().strftime('%Y-%m-%d')
    get_params = params.copy()
    if not get_params.get('fecha_desde'):
        get_params['fecha_desde'] = hoy
    if not get_params.get('fecha_hasta'):
        get_params['fecha_hasta'] = hoy
    sin_estatus = get_params.copy()
    sin_estatus.pop('estatus', None)
    base    = _aplicar_filtros(paros_qs, sin_estatus)
    estatus = [v for v in get_params.getlist('estatus') if v in ESTATUS_LABELS]
    return get_params, base, (base.filter(estatus__in=estatus) if estatus else base)


def _opciones_mas_filtros(area_ids):
    """Listas del modal "Más filtros" por área, en el idioma activo (4 consultas en total).
    Van al JS como JSON: al cambiar el Área del modal, el JS cambia las listas sin recargar."""
    por_area = defaultdict(lambda: defaultdict(set))
    for a, eq_es, eq_en, sa_es, sa_en in (CatalogoEquipo.objects.filter(area_id__in=area_ids)
            .values_list('area_id', 'equipo_es', 'equipo_en', 'sub_area_es', 'sub_area_en')):
        por_area[a]['equipos'].add(_nombre_bilingue(eq_es, eq_en))
        por_area[a]['subareas'].add(_nombre_bilingue(sa_es, sa_en))
    for a, n_es, n_en, t_es, t_en in (CatalogoFalla.objects.filter(area_id__in=area_ids)
            .values_list('area_id', 'nombre_es', 'nombre_en', 'tipo_falla_es', 'tipo_falla_en')):
        por_area[a]['fallas'].add(_nombre_bilingue(n_es, n_en))
        por_area[a]['tipos'].add(_nombre_bilingue(t_es, t_en))
    for a, r_es, r_en in (CatalogoResponsable.objects.filter(area_id__in=area_ids)
            .values_list('area_id', 'responsable_es', 'responsable_en')):
        por_area[a]['responsables'].add(_nombre_bilingue(r_es, r_en))
    for a, quien in (Paro.objects.filter(area_id__in=area_ids).exclude(atendio='')
            .order_by().values_list('area_id', 'atendio').distinct()):
        por_area[a]['atendio'].add(quien)
    return {str(a): {k: sorted((v for v in vals if v), key=str.casefold) for k, vals in listas.items()}
            for a, listas in por_area.items()}


def _poner_ultimo_cambio(paros):
    """Último cambio de estatus de cada paro de la página (o su alta, si nunca cambió),
    para el pie del menú de estatus. Una sola consulta para toda la página."""
    ultimo = {}
    for b in (BitacoraParo.objects.filter(paro_id__in=[p.id for p in paros], campo__in=('estatus', 'creado'))
              .select_related('usuario').order_by('paro_id', '-fecha_hora', '-id')):
        ultimo.setdefault(b.paro_id, b)
    for p in paros:
        b = ultimo.get(p.id)
        p.ultimo_usuario = (b.usuario.get_full_name() or b.usuario.username) if b and b.usuario else ''
        p.ultimo_fecha   = b.fecha_hora if b else None


def _a_fecha(texto):
    """'AAAA-MM-DD' → date; si no es una fecha válida, hoy (igual que el filtro, que sin fecha usa hoy)."""
    try:
        return date.fromisoformat(texto)
    except (TypeError, ValueError):
        return date.today()


def _render_lista(request, perfil, paros_qs, area=None):
    """Arma y pinta la lista. `paros_qs` ya viene limitado a lo que el usuario puede ver;
    escritorio y celular usan los mismos datos."""
    get_params, base, paros_qs = _filtrar_paros(paros_qs, request)
    paros_qs = _aplicar_orden(paros_qs, get_params, default=['-fecha', '-hora'])

    _agg = paros_qs.aggregate(
        total_minutos       = Sum('tiempo_minutos'),
        paros_aceptados     = Count('id', filter=Q(estatus='verde')),
        minutos_aceptados   = Sum('tiempo_minutos', filter=Q(estatus='verde')),
        paros_sin_aceptar   = Count('id', filter=Q(estatus='rojo')),
        minutos_sin_aceptar = Sum('tiempo_minutos', filter=Q(estatus='rojo')),
        paros_pendientes    = Count('id', filter=Q(estatus='amarillo')),
    )
    paros_aceptados   = _agg['paros_aceptados'] or 0
    minutos_aceptados = _agg['minutos_aceptados'] or 0
    paro_mayor        = (paros_qs.filter(estatus='verde').order_by('-tiempo_minutos')
                         .values('falla', 'tiempo_minutos').first())

    # Chips de estatus: cuentan con todos los filtros menos el propio estatus
    por_estatus = {r['estatus']: r['n'] for r in base.order_by().values('estatus').annotate(n=Count('id'))}
    elegidos    = [v for v in get_params.getlist('estatus') if v in ESTATUS_LABELS]
    chips_estatus = [{'valor': '', 'etiqueta': _('Todos'), 'n': sum(por_estatus.values()), 'activo': not elegidos}] + [
        {'valor': v, 'etiqueta': _(ESTATUS_LABELS[v]), 'n': por_estatus.get(v, 0), 'activo': elegidos == [v]}
        for v in ('amarillo', 'verde', 'rojo')
    ]

    por_pagina = get_params.get('por_pagina', '10')
    if por_pagina not in ('10', '25', '50'):
        por_pagina = '10'
    paginator = Paginator(paros_qs, int(por_pagina))
    page_obj  = paginator.get_page(get_params.get('page', 1))
    page_obj.object_list = list(page_obj.object_list)      # se recorre dos veces: último cambio + plantilla
    _poner_ultimo_cambio(page_obj.object_list)

    sin_page = request.GET.copy()
    sin_page.pop('page', None)

    visibles = _areas_visibles(request.user, perfil)
    areas_mf = list((Area.objects.all() if visibles is None else visibles).order_by('nombre'))

    # En "Todos los paros" con ?area= (elegida en Más filtros) el subtítulo lleva el nombre del área
    area_filtro = area
    if area is None and get_params.get('area', '').isdigit():
        area_filtro = next((a for a in areas_mf if a.id == int(get_params['area'])), None)

    return render(request, 'paros_app/paros/lista_paros.html', {
        'paros':                    page_obj,
        'page_obj':                 page_obj,
        'area_actual':              area,
        'areas':                    Area.objects.all(),
        'filtros':                  get_params,
        'filtros_activos':          _resumen_filtros_activos(request.GET),
        'estatus_choices':          Paro.ESTATUS_CHOICES,
        'filtros_estatus':          request.GET.getlist('estatus'),
        'total_minutos':            _agg['total_minutos'] or 0,
        'por_pagina':               por_pagina,
        'promedio_min_aceptados':   round(minutos_aceptados / paros_aceptados, 1) if paros_aceptados else 0,
        'paro_mayor_aceptados':     paro_mayor,
        'paros_aceptados':          paros_aceptados,
        'minutos_aceptados':        minutos_aceptados,
        'paros_sin_aceptar':        _agg['paros_sin_aceptar'] or 0,
        'minutos_sin_aceptar':      _agg['minutos_sin_aceptar'] or 0,
        **_permisos_lista(request.user, perfil),
        # Escritorio (rediseño 1D)
        'paros_pendientes':         _agg['paros_pendientes'] or 0,
        'horas_aceptadas':          round(minutos_aceptados / 60, 1),
        'chips_estatus':            chips_estatus,
        'n_mas_filtros':            _conteo_mas_filtros(request.GET),
        'paginas':                  paginator.get_elided_page_range(page_obj.number, on_each_side=2, on_ends=1),
        'elipsis':                  Paginator.ELLIPSIS,
        'qs_pagina':                sin_page.urlencode(),
        'area_titulo':              area_filtro.nombre if area_filtro else '',
        'paro_resaltado':           request.session.pop('paro_resaltado', None),   # copia recién duplicada
        # Estado vacío de la tabla: "Para el 7 de diciembre" / "Del 1 al 7 de diciembre"
        'vacio_desde':              _a_fecha(get_params.get('fecha_desde')),
        'vacio_hasta':              _a_fecha(get_params.get('fecha_hasta')),
        'mas_filtros': {
            'areas':     [{'id': a.id, 'nombre': a.nombre} for a in areas_mf],
            'todas':     visibles is None,
            'area':      str(area.id) if area else get_params.get('area', ''),
            'bloqueada': area is not None,       # dentro de un área el select Área no se puede cambiar
            'opciones':  _opciones_mas_filtros([a.id for a in areas_mf]),
        },
    })


# ── Vistas ────────────────────────────────────────────────────────────────────

@login_required
def lista_paros(request):
    perfil   = get_perfil(request.user)
    visibles = _areas_visibles(request.user, perfil)
    if visibles is not None:                                   # usuario limitado a sus áreas: va a la primera
        primera = visibles.first()
        if primera:
            return redirect('paros:lista_paros_por_area', area_id=primera.id)

    paros_qs = Paro.objects.select_related('area').prefetch_related('imagenes')
    if visibles is not None:                                   # perfil sin áreas asignadas: no ve nada
        paros_qs = paros_qs.none()
    return _render_lista(request, perfil, paros_qs)


@login_required
def lista_paros_por_area(request, area_id):
    perfil = get_perfil(request.user)
    if not (request.user.is_superuser or (perfil and perfil.es_admin)):
        if perfil and not perfil.puede_ver_area(area_id):
            messages.error(request, aviso(_("Sin acceso a esta área"), _("No tienes permiso para ver sus paros")))
            return redirect('paros:lista_paros')

    area     = get_object_or_404(Area, id=area_id)
    paros_qs = Paro.objects.select_related('area').prefetch_related('imagenes').filter(area=area)
    return _render_lista(request, perfil, paros_qs, area)


@login_required
def conteo_paros(request):
    """GET: cuántos paros quedan con los filtros de la URL (botón "Ver {n} paros" del modal Más filtros).
    ?area_id= es el área elegida en el modal; vacío = todas las que el usuario puede ver."""
    perfil   = get_perfil(request.user)
    visibles = _areas_visibles(request.user, perfil)
    paros_qs = Paro.objects.all() if visibles is None else Paro.objects.filter(area__in=visibles)
    area_id  = request.GET.get('area_id', '')
    if area_id:
        if not area_id.isdigit():
            return JsonResponse({'ok': False}, status=400)
        if visibles is not None and not visibles.filter(id=area_id).exists():
            return JsonResponse({'ok': False, 'error': _('No tienes permiso para ver esta área.')}, status=403)
        paros_qs = paros_qs.filter(area_id=area_id)
    return JsonResponse({'ok': True, 'n': _filtrar_paros(paros_qs, request)[2].count()})


@login_required
@permiso_requerido('crear_paro')
def crear_paro(request):
    next_url = _next_seguro(request)
    areas_usuario = _areas_visibles(request.user, get_perfil(request.user))      # None = todas
    if request.method == 'POST':
        form = ParoForm(request.POST, areas=areas_usuario)
        if form.is_valid():
            paro = form.save(commit=False)

            # Resolver catálogos por pk (enviado por el autocomplete como campo oculto).
            # Esto es independiente del idioma activo al momento de crear el paro.
            texto_falla       = request.POST.get('falla', '').strip()
            texto_equipo      = request.POST.get('equipo', '').strip()
            texto_responsable = request.POST.get('responsable', '').strip()

            falla_pk       = request.POST.get('falla_pk', '').strip()
            equipo_pk      = request.POST.get('equipo_pk', '').strip()
            responsable_pk = request.POST.get('responsable_pk', '').strip()

            falla_obj = (
                CatalogoFalla.objects.filter(pk=falla_pk, area=paro.area).first()
                if falla_pk.isdigit() else
                CatalogoFalla.objects.filter(area=paro.area).filter(
                    Q(nombre_es=texto_falla) | Q(nombre_en=texto_falla)
                ).first()
            )
            equipo_obj = (
                CatalogoEquipo.objects.filter(pk=equipo_pk, area=paro.area).first()
                if equipo_pk.isdigit() else
                CatalogoEquipo.objects.filter(area=paro.area).filter(
                    Q(equipo_es=texto_equipo) | Q(equipo_en=texto_equipo)
                ).first()
            )
            responsable_obj = (
                CatalogoResponsable.objects.filter(pk=responsable_pk, area=paro.area).first()
                if responsable_pk.isdigit() else
                CatalogoResponsable.objects.filter(area=paro.area).filter(
                    Q(responsable_es=texto_responsable) | Q(responsable_en=texto_responsable)
                ).first()
            )

            # Llenar _es y _en directamente desde el catálogo.
            # Si el catálogo no tiene traducción en un idioma, usar el otro.
            # Si no hay match de catálogo (texto libre), ambas columnas guardan el texto enviado.
            if falla_obj:
                paro.falla_es = falla_obj.nombre_es or falla_obj.nombre_en or texto_falla
                paro.falla_en = falla_obj.nombre_en or falla_obj.nombre_es or texto_falla
            else:
                paro.falla_es = texto_falla
                paro.falla_en = texto_falla

            if equipo_obj:
                paro.equipo_es = equipo_obj.equipo_es or equipo_obj.equipo_en or texto_equipo
                paro.equipo_en = equipo_obj.equipo_en or equipo_obj.equipo_es or texto_equipo
            else:
                paro.equipo_es = texto_equipo
                paro.equipo_en = texto_equipo

            if responsable_obj:
                paro.responsable_es = responsable_obj.responsable_es or responsable_obj.responsable_en or texto_responsable
                paro.responsable_en = responsable_obj.responsable_en or responsable_obj.responsable_es or texto_responsable
            else:
                paro.responsable_es = texto_responsable
                paro.responsable_en = texto_responsable

            paro.save()

            # Guardar imágenes
            subidas = request.FILES.getlist('imagenes')
            # solo JPG o PNG reales
            imagenes = [f for f in subidas if imagen_subida_valida(f)]
            if len(imagenes) < len(subidas):
                _avisar_ignoradas(request, len(subidas) - len(imagenes))
            if len(imagenes) > 4:
                for imagen in imagenes[:4]:
                    ImagenParo.objects.create(paro=paro, imagen=imagen)
                messages.warning(request, aviso(_("Solo se guardaron 4 fotos"), _("Es el máximo por paro")))
            else:
                for imagen in imagenes:
                    ImagenParo.objects.create(paro=paro, imagen=imagen)

            BitacoraParo.objects.create(
                paro=paro, usuario=request.user,
                campo='creado', valor_anterior='', valor_nuevo=''
            )
            messages.success(request, aviso(_("Paro registrado"), _("Se guardó en {area} · {equipo} · {hora}").format(
                area=paro.area.nombre, equipo=paro.equipo, hora=paro.hora.strftime('%H:%M'))))
            if next_url:
                return redirect(next_url)
            return redirect('paros:lista_paros_por_area', area_id=paro.area.id)
    else:
        form = ParoForm(areas=areas_usuario)
    return render(request, 'paros_app/paros/crear_paro.html', {
        'form': form, 
        'next_url': next_url
    })


@login_required
@permiso_requerido('editar_paro', 'editar_eliminar_paro')     # los mismos que el lápiz de la lista
def editar_paro(request, paro_id):
    perfil        = get_perfil(request.user)
    areas_usuario = _areas_visibles(request.user, perfil)                        # None = todas
    paro          = _paro_visible(request.user, perfil, paro_id)
    if paro is None:                      # aviso en la lista en vez de la página 404
        messages.error(request, aviso(*_sin_acceso_paro()))
        return redirect('paros:lista_paros')
    next_url = _next_seguro(request)
    originales = _originales_paro(paro)       # antes del form: un POST con errores modifica el paro en memoria
    
    if request.method == 'POST':
        snapshot_antes = _campos_paro_dict(paro)
        form = ParoForm(request.POST, instance=paro, areas=areas_usuario)
        if form.is_valid():
            paro = form.save(commit=False)

            # Resolver catálogos por pk (enviado por el autocomplete como campo oculto).
            texto_falla       = request.POST.get('falla', '').strip()
            texto_equipo      = request.POST.get('equipo', '').strip()
            texto_responsable = request.POST.get('responsable', '').strip()

            falla_pk       = request.POST.get('falla_pk', '').strip()
            equipo_pk      = request.POST.get('equipo_pk', '').strip()
            responsable_pk = request.POST.get('responsable_pk', '').strip()

            falla_obj = (
                CatalogoFalla.objects.filter(pk=falla_pk, area=paro.area).first()
                if falla_pk.isdigit() else
                CatalogoFalla.objects.filter(area=paro.area).filter(
                    Q(nombre_es=texto_falla) | Q(nombre_en=texto_falla)
                ).first()
            )
            equipo_obj = (
                CatalogoEquipo.objects.filter(pk=equipo_pk, area=paro.area).first()
                if equipo_pk.isdigit() else
                CatalogoEquipo.objects.filter(area=paro.area).filter(
                    Q(equipo_es=texto_equipo) | Q(equipo_en=texto_equipo)
                ).first()
            )
            responsable_obj = (
                CatalogoResponsable.objects.filter(pk=responsable_pk, area=paro.area).first()
                if responsable_pk.isdigit() else
                CatalogoResponsable.objects.filter(area=paro.area).filter(
                    Q(responsable_es=texto_responsable) | Q(responsable_en=texto_responsable)
                ).first()
            )

            # Actualizar _es y _en directamente desde el catálogo.
            if falla_obj:
                paro.falla_es = falla_obj.nombre_es or falla_obj.nombre_en or texto_falla
                paro.falla_en = falla_obj.nombre_en or falla_obj.nombre_es or texto_falla
            else:
                paro.falla_es = texto_falla
                paro.falla_en = texto_falla

            if equipo_obj:
                paro.equipo_es = equipo_obj.equipo_es or equipo_obj.equipo_en or texto_equipo
                paro.equipo_en = equipo_obj.equipo_en or equipo_obj.equipo_es or texto_equipo
            else:
                paro.equipo_es = texto_equipo
                paro.equipo_en = texto_equipo

            if responsable_obj:
                paro.responsable_es = responsable_obj.responsable_es or responsable_obj.responsable_en or texto_responsable
                paro.responsable_en = responsable_obj.responsable_en or responsable_obj.responsable_es or texto_responsable
            else:
                paro.responsable_es = texto_responsable
                paro.responsable_en = texto_responsable

            estatus_anterior_lbl = snapshot_antes['estatus']  

            # Guardar nuevas imágenes
            subidas = request.FILES.getlist('imagenes')
            # solo JPG o PNG reales
            imagenes = [f for f in subidas if imagen_subida_valida(f)]
            if len(imagenes) < len(subidas):
                _avisar_ignoradas(request, len(subidas) - len(imagenes))
            existentes = paro.imagenes.count()
            disponibles = 4 - existentes
            if disponibles <= 0:
                messages.warning(request, aviso(_("No se agregaron fotos"), _("Este paro ya tiene 4, el máximo")))
            elif len(imagenes) > disponibles:
                for imagen in imagenes[:disponibles]:
                    ImagenParo.objects.create(paro=paro, imagen=imagen)
                messages.warning(request, aviso(
                    ngettext("Solo se guardó {n} foto", "Solo se guardaron {n} fotos", disponibles).format(n=disponibles),
                    _("Se alcanzó el máximo de 4 por paro")))
            else:
                for imagen in imagenes:
                    ImagenParo.objects.create(paro=paro, imagen=imagen)

            ESTATUS_L = {'rojo': 'Rechazado', 'amarillo': 'Pendiente', 'verde': 'Aceptado'}
            nuevo_estatus = request.POST.get('estatus', paro.estatus)
            if nuevo_estatus in ESTATUS_L:
                nuevo_estatus_lbl = ESTATUS_L[nuevo_estatus]
                if nuevo_estatus_lbl != estatus_anterior_lbl:
                    _registrar_bitacora(paro, request.user, 'estatus', estatus_anterior_lbl, nuevo_estatus_lbl)
                paro.estatus = nuevo_estatus
            paro.save()

            snapshot_despues = _campos_paro_dict(paro)
            for campo, ant in snapshot_antes.items():
                if campo == 'estatus':
                    continue
                nue = snapshot_despues.get(campo, '')
                _registrar_bitacora(paro, request.user, campo, ant, nue)

            messages.success(request, aviso(_("Paro actualizado"), _("{area} · {equipo} · {hora}").format(
                area=paro.area.nombre, equipo=paro.equipo, hora=paro.hora.strftime('%H:%M'))))
            if next_url:
                return redirect(next_url)
            return redirect('paros:lista_paros_por_area', area_id=paro.area.id)
    else:
        form = ParoForm(instance=paro, areas=areas_usuario, initial={
            'fecha': paro.fecha.strftime('%d/%m/%Y'),
            'hora':  paro.hora.strftime('%H:%M'),
        })
    bitacora = paro.bitacora.select_related('usuario').all()
    return render(request, 'paros_app/paros/editar_paro.html', {
        'form':       form, 
        'paro':       paro, 
        'bitacora':   bitacora,
        'next_url':   next_url,
        'originales': originales,
        'historial':  _historial_paro(bitacora),     # recorre la misma consulta que usa el celular (1 sola)
    })


@login_required
@require_http_methods(["POST"])
@permiso_requerido('editar_eliminar_paro')
def eliminar_paro(request, paro_id):
    paro    = _paro_visible(request.user, get_perfil(request.user), paro_id)
    if paro is None:
        messages.error(request, aviso(*_sin_acceso_paro()))
        return redirect('paros:lista_paros')
    area_id = paro.area.id
    next_url = _next_seguro(request)
    
    with transaction.atomic():
        BitacoraParo.objects.create(
            paro=paro, usuario=request.user,
            campo='eliminado', valor_anterior='', valor_nuevo=''
        )
        paro.delete()

    if next_url:
        return redirect(next_url)
    return redirect('paros:lista_paros_por_area', area_id=area_id)


@login_required
@require_http_methods(["POST"])
def cambiar_estatus_paro(request, paro_id):
    perfil = get_perfil(request.user)
    puede  = (request.user.is_superuser or
              (perfil and (perfil.es_admin or perfil.cambiar_estatus_paro
                           or perfil.editar_paro or perfil.editar_eliminar_paro)))
    if not puede:
        return JsonResponse({'error': 'Sin permiso'}, status=403)

    # El detalle móvil manda un estatus exacto en el body ({"estatus": "rojo"|"amarillo"|"verde"})
    # para fijarlo directamente en vez de rotar. El botón de escritorio no manda body, así que
    # request.body queda vacío y cae en la rotación de siempre — comportamiento sin cambios.
    nuevo_estatus = []
    if request.body:
        try:
            candidato = json.loads(request.body).get('estatus')
            if candidato in ('rojo', 'amarillo', 'verde'):
                nuevo_estatus = candidato
        except (ValueError, TypeError, AttributeError):
            pass    

    CICLO = {'rojo': 'amarillo', 'amarillo': 'verde', 'verde': 'rojo'}
    paro             = _paro_visible(request.user, perfil, paro_id)
    if paro is None:
        return JsonResponse({'error': _sin_acceso_paro()[1]}, status=403)
    estatus_anterior = paro.estatus
    paro.estatus     = nuevo_estatus if nuevo_estatus else CICLO.get(paro.estatus, 'rojo')
    paro.save(update_fields=['estatus'])
    _registrar_bitacora(paro, request.user, 'estatus', estatus_anterior, paro.estatus)
    return JsonResponse({'estatus': paro.estatus})


def _paros_del_grupo(request, perfil, datos):
    """Paros a los que aplica una acción en grupo, siempre dentro de las áreas que el usuario puede ver.
    Con "todo el periodo" llegan los filtros de la URL (no ids). Devuelve (queryset, ids pedidos o None)."""
    visibles = _areas_visibles(request.user, perfil)
    paros_qs = Paro.objects.all() if visibles is None else Paro.objects.filter(area__in=visibles)
    area_id  = str(datos.get('area_id') or '')
    if area_id.isdigit():                                      # lista de un área: la URL no lleva ?area=
        paros_qs = paros_qs.filter(area_id=int(area_id))
    if datos.get('todo_periodo'):
        filtros = QueryDict(str(datos.get('filtros') or '').lstrip('?'))
        return _filtrar_paros_params(paros_qs, filtros)[2], None
    pedidos = {int(i) for i in (datos.get('ids') or []) if str(i).isdigit()}
    return paros_qs.filter(id__in=pedidos), pedidos




def _leer_json(request):
    """Body JSON de las acciones en grupo como dict, o None si no es un objeto JSON válido."""
    try:
        datos = json.loads(request.body or b'{}')
    except ValueError:
        return None
    return datos if isinstance(datos, dict) else None


# Campos que se editan en grupo: catálogo del área y nombre del campo con el texto
CATALOGOS_GRUPO = {
    'responsable': (CatalogoResponsable, 'responsable'),
    'falla':       (CatalogoFalla,       'nombre'),
    'equipo':      (CatalogoEquipo,      'equipo'),
}


def _editar_en_grupo(usuario, ids, campos):
    """Pone en los paros el responsable / falla / equipo elegidos del catálogo de su área (en los dos
    idiomas, igual que crear_paro) y deja bitácora de lo que cambió. El estatus no se toca.
    Todos los paros deben ser de la misma área. Devuelve un mensaje de error o None."""
    paros = list(Paro.objects.filter(id__in=ids))
    if not paros:
        return None
    areas = {p.area_id for p in paros}
    if len(areas) > 1:
        return _('Los paros marcados son de varias áreas')
    area_id = areas.pop()

    nuevos = {}                                                # campo → (texto_es, texto_en)
    for campo, pk in campos.items():
        modelo, nombre = CATALOGOS_GRUPO[campo]
        obj = modelo.objects.filter(pk=pk, area_id=area_id).first()
        if obj is None:
            return _('La opción elegida ya no está en el catálogo del área')
        es = getattr(obj, nombre + '_es') or getattr(obj, nombre + '_en') or ''
        en = getattr(obj, nombre + '_en') or es
        nuevos[campo] = (es, en)

    bitacora = []
    with transaction.atomic():
        for paro in paros:
            cambio = False
            for campo, (es, en) in nuevos.items():
                if (getattr(paro, campo + '_es'), getattr(paro, campo + '_en')) == (es, en):
                    continue
                antes = getattr(paro, campo)
                setattr(paro, campo + '_es', es)
                setattr(paro, campo + '_en', en)
                bitacora.append(BitacoraParo(paro=paro, usuario=usuario, campo=campo,
                                             valor_anterior=antes, valor_nuevo=getattr(paro, campo)))
                cambio = True
            if cambio:
                paro.save()                                    # como actualizar_campo_paro: guarda _es, _en y el original
        BitacoraParo.objects.bulk_create(bitacora)
    return None


@login_required
@require_http_methods(["POST"])
def paros_grupo_resumen(request):
    """Datos del modal «Editar responsable, falla, equipo» (mismo body que paros_en_grupo, sin accion):
    cuántos paros, sus valores actuales y las opciones del catálogo de su área. Si los paros son de
    varias áreas responde varias_areas=true y no manda opciones (no se pueden editar juntos)."""
    perfil = get_perfil(request.user)
    if not _permisos_lista(request.user, perfil)['puede_editar']:
        return JsonResponse({'ok': False, 'error': _('No tienes permiso para esta acción')}, status=403)
    datos = _leer_json(request)
    if datos is None:
        return JsonResponse({'ok': False, 'error': _('Petición no válida')}, status=400)

    paros_qs, pedidos = _paros_del_grupo(request, perfil, datos)
    filas = list(paros_qs.order_by().values_list('area_id', 'responsable_es', 'responsable_en', 'falla_es', 'falla_en',
                                                  'equipo_es', 'equipo_en')[:LIMITE_GRUPO + 1])
    if len(filas) > LIMITE_GRUPO:
        return JsonResponse({'ok': False, 'error': _('Máximo {n} paros por acción en grupo').format(n=LIMITE_GRUPO)}, status=400)
    if not filas:
        return JsonResponse({'ok': False, 'error': _('No hay paros para editar')}, status=400)
    areas = {f[0] for f in filas}
    if len(areas) > 1:
        return JsonResponse({'ok': True, 'n': len(filas), 'varias_areas': True})
    area_id = areas.pop()

    # Valores actuales en el idioma activo, del más repetido al menos
    actual = {campo: [[v, n] for v, n in Counter(_nombre_bilingue(f[i], f[i + 1]) for f in filas).most_common()]
              for campo, i in (('responsable', 1), ('falla', 3), ('equipo', 5))}

    def ordenadas(opciones):
        return sorted((o for o in opciones if o['nombre']), key=lambda o: o['nombre'].casefold())

    opciones = {
        'responsable': ordenadas({'id': i, 'nombre': _nombre_bilingue(es, en)} for i, es, en in
                                 CatalogoResponsable.objects.filter(area_id=area_id).values_list('id', 'responsable_es', 'responsable_en')),
        'falla':       ordenadas({'id': i, 'nombre': _nombre_bilingue(es, en)} for i, es, en in
                                 CatalogoFalla.objects.filter(area_id=area_id).values_list('id', 'nombre_es', 'nombre_en')),
        'equipo':      ordenadas({'id': i, 'nombre': _nombre_bilingue(es, en), 'sub': _nombre_bilingue(s_es, s_en) or ''}
                                 for i, es, en, s_es, s_en in CatalogoEquipo.objects.filter(area_id=area_id)
                                 .values_list('id', 'equipo_es', 'equipo_en', 'sub_area_es', 'sub_area_en')),
    }
    return JsonResponse({'ok': True, 'n': len(filas), 'varias_areas': False, 'actual': actual, 'opciones': opciones})


@login_required
@require_http_methods(["POST"])
def paros_en_grupo(request):
    """Acciones en grupo de la lista de escritorio, en una sola transacción. Body JSON:
    {"accion": "estatus" | "eliminar" | "editar", "estatus": "rojo" | "amarillo" | "verde",
    "campos": {"responsable": id, "falla": id, "equipo": id} (solo los que cambian; ids del catálogo),
    "ids": [...]  o  "todo_periodo": true + "filtros": "?fecha_desde=…",  "area_id": n}.
    Responde {"ok": true, "n": paros hechos, "fallidos": [ids que ya no existen o que no puede tocar]}."""
    perfil   = get_perfil(request.user)
    permisos = _permisos_lista(request.user, perfil)
    datos    = _leer_json(request)
    if datos is None:
        return JsonResponse({'ok': False, 'error': _('Petición no válida')}, status=400)

    accion = datos.get('accion')
    nuevo  = datos.get('estatus')
    PERMISO = {'estatus': 'puede_estatus', 'eliminar': 'puede_eliminar', 'editar': 'puede_editar'}
    if accion not in PERMISO or (accion == 'estatus' and nuevo not in ESTATUS_LABELS):
        return JsonResponse({'ok': False, 'error': _('Petición no válida')}, status=400)
    campos = {}
    if accion == 'editar':
        crudos = datos.get('campos')
        if isinstance(crudos, dict):
            campos = {c: int(v) for c, v in crudos.items() if c in CATALOGOS_GRUPO and str(v).isdigit()}
        if not campos or len(campos) != len(crudos):
            return JsonResponse({'ok': False, 'error': _('Petición no válida')}, status=400)
    if not permisos[PERMISO[accion]]:
        return JsonResponse({'ok': False, 'error': _('No tienes permiso para esta acción')}, status=403)

    paros_qs, pedidos = _paros_del_grupo(request, perfil, datos)
    ids = list(paros_qs.order_by().values_list('id', flat=True)[:LIMITE_GRUPO + 1])
    if len(ids) > LIMITE_GRUPO:
        return JsonResponse({'ok': False, 'error': _('Máximo {n} paros por acción en grupo').format(n=LIMITE_GRUPO)}, status=400)
    fallidos = sorted(pedidos - set(ids)) if pedidos is not None else []

    if accion == 'editar':
        error = _editar_en_grupo(request.user, ids, campos)
        if error:
            return JsonResponse({'ok': False, 'error': error}, status=400)
        return JsonResponse({'ok': True, 'n': len(ids), 'fallidos': fallidos})

    with transaction.atomic():
        if accion == 'estatus':
            # Solo los que cambian de verdad: a esos se les escribe el estatus y su línea de bitácora
            cambian = list(Paro.objects.filter(id__in=ids).exclude(estatus=nuevo).values_list('id', 'estatus'))
            Paro.objects.filter(id__in=[i for i, antes in cambian]).update(estatus=nuevo)
            BitacoraParo.objects.bulk_create([
                BitacoraParo(paro_id=i, usuario=request.user, campo='estatus', valor_anterior=antes, valor_nuevo=nuevo)
                for i, antes in cambian
            ])
        else:
            # Igual que eliminar_paro: bitácora y borrado (las fotos se borran con la señal post_delete de ImagenParo)
            BitacoraParo.objects.bulk_create([
                BitacoraParo(paro_id=i, usuario=request.user, campo='eliminado', valor_anterior='', valor_nuevo='')
                for i in ids
            ])
            Paro.objects.filter(id__in=ids).delete()

    return JsonResponse({'ok': True, 'n': len(ids), 'fallidos': fallidos})


def _turno_de_hora(hora):
    """Turno de planta según la hora del paro: Turno 1 de 06:00 a 17:59, Turno 2 de 18:00 a 05:59
    (los mismos horarios que muestra el menú de turno de la lista)."""
    return 1 if time(6) <= hora < time(18) else 2


@login_required
@require_http_methods(["POST"])
def actualizar_campo_paro(request, paro_id):
    perfil = get_perfil(request.user)
    es_admin             = request.user.is_superuser or (perfil and perfil.es_admin)
    puede_editar_todo    = es_admin or (perfil and (perfil.editar_paro or perfil.editar_eliminar_paro))
    puede_editar_coment  = es_admin or (perfil and perfil.editar_comentarios)

    if not puede_editar_todo and not puede_editar_coment:
        return JsonResponse({'error': 'No tienes permiso para editar paros.'}, status=403)

    paro = _paro_visible(request.user, perfil, paro_id)
    if paro is None:
        return JsonResponse({'error': _sin_acceso_paro()[1]}, status=403)
    try:
        data  = json.loads(request.body)
        campo = data.get('campo')
        valor = data.get('valor')

        if not puede_editar_todo and puede_editar_coment:
            if campo != 'comentarios':
                return JsonResponse({'error': 'Solo tienes permiso para editar comentarios.'}, status=403)

        campos_permitidos = ['falla', 'responsable', 'equipo', 'comentarios',
                             'tiempo_minutos', 'fecha', 'hora', 'turno']
        if campo not in campos_permitidos:
            return JsonResponse({'error': 'Campo no permitido'}, status=400)

        if campo == 'fecha':
            try:
                valor = datetime.strptime(valor, '%d/%m/%Y').date()
            except ValueError:
                return JsonResponse({'error': 'Formato de fecha inválido. Use dd/mm/yyyy'}, status=400)
        elif campo == 'hora':
            try:
                valor = datetime.strptime(valor, '%H:%M').time()
            except ValueError:
                return JsonResponse({'error': 'Formato de hora inválido. Use HH:MM'}, status=400)
        elif campo == 'turno':
            try:
                valor = int(valor)
                if valor not in [1, 2]:
                    return JsonResponse({'error': 'Turno debe ser 1 o 2'}, status=400)
            except ValueError:
                return JsonResponse({'error': 'Turno debe ser 1 o 2'}, status=400)
        elif campo == 'tiempo_minutos':
            try:
                valor = int(valor)
                if valor < 0:
                    return JsonResponse({'error': 'El tiempo no puede ser negativo'}, status=400)
            except ValueError:
                return JsonResponse({'error': 'Debe ser un número entero'}, status=400)
        elif campo in ('falla', 'comentarios', 'equipo', 'responsable') and len(valor or '') > 100:
            return JsonResponse({'error': 'Máximo 100 caracteres'}, status=400)

        valor_anterior = getattr(paro, campo)
        if hasattr(valor_anterior, 'strftime'):
            valor_anterior = valor_anterior.strftime('%d/%m/%Y') if campo == 'fecha' else valor_anterior.strftime('%H:%M')

        if campo == 'falla':
            falla_obj = CatalogoFalla.objects.filter(area=paro.area).filter(
                Q(nombre_es=valor) | Q(nombre_en=valor)
            ).first()
            paro.falla_es = falla_obj.nombre_es or valor if falla_obj else valor
            paro.falla_en = falla_obj.nombre_en or valor if falla_obj else valor

        elif campo == 'equipo':
            equipo_obj = CatalogoEquipo.objects.filter(area=paro.area).filter(
                Q(equipo_es=valor) | Q(equipo_en=valor)
            ).first()
            paro.equipo_es = equipo_obj.equipo_es or valor if equipo_obj else valor
            paro.equipo_en = equipo_obj.equipo_en or valor if equipo_obj else valor

        elif campo == 'responsable':
            resp_obj = CatalogoResponsable.objects.filter(area=paro.area).filter(
                Q(responsable_es=valor) | Q(responsable_en=valor)
            ).first()
            paro.responsable_es = resp_obj.responsable_es or valor if resp_obj else valor
            paro.responsable_en = resp_obj.responsable_en or valor if resp_obj else valor

        else:
            setattr(paro, campo, valor)  # fecha, hora, turno, tiempo, comentarios — sin traducción

        turno_anterior = paro.turno
        if campo == 'hora':                      # el turno se actualiza solo con la hora
            paro.turno = _turno_de_hora(valor)

        paro.save()

        _registrar_bitacora(paro, request.user, campo, str(valor_anterior), str(valor))
        if campo == 'hora':
            _registrar_bitacora(paro, request.user, 'turno', turno_anterior, paro.turno)   # solo si cambió

        if campo == 'fecha':
            valor_mostrar = valor.strftime('%d/%m/%Y')
        elif campo == 'hora':
            valor_mostrar = valor.strftime('%H:%M')
        elif campo == 'turno':
            valor_mostrar = 'Turno 1' if valor == 1 else 'Turno 2'
        else:
            valor_mostrar = valor

        return JsonResponse({'success': True, 'valor': valor_mostrar, 'turno': paro.turno})

    except Exception as e:
        return JsonResponse({'error': str(e)}, status=500)
    

@login_required
def imagenes_paro(request, paro_id):
    paro = _paro_visible(request.user, get_perfil(request.user), paro_id)
    if paro is None:
        return JsonResponse({'error': _sin_acceso_paro()[1]}, status=403)
    imagenes = [{'url': img.imagen.url} for img in paro.imagenes.all()]
    return JsonResponse({
        'imagenes': imagenes,
        'area':     paro.area.nombre,
        'fecha':    paro.fecha.strftime('%d/%m/%Y'),
        'estatus':  paro.estatus,
    })


@login_required
@require_http_methods(["POST"])
def eliminar_imagen_paro(request, imagen_id):
    """Botón ✕ de una foto en Editar paro. Pide el mismo permiso que el lápiz de la lista
    (editar_paro o editar_eliminar_paro) y solo encuentra fotos de paros de las áreas del usuario."""
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or bool(perfil and perfil.es_admin)
    if not (es_admin or (perfil and (perfil.editar_paro or perfil.editar_eliminar_paro))):
        return JsonResponse({'ok': False, 'error': _('No tienes permiso para esta acción')}, status=403)

    visibles = _areas_visibles(request.user, perfil)
    imagenes = ImagenParo.objects.all() if visibles is None else ImagenParo.objects.filter(paro__area__in=visibles)
    imagen   = get_object_or_404(imagenes, id=imagen_id)
    imagen.delete()          # la señal borrar_archivo_imagen (models.py) borra también el archivo
    return JsonResponse({'ok': True})


@login_required
@require_http_methods(["POST"])
@permiso_requerido('crear_paro')
def duplicar_paro(request, paro_id):
    """Menú ⋯ de la lista (escritorio): copia el paro como Pendiente para registrar otro igual.
    Copia todos los campos (también los _es/_en de falla, equipo y responsable) menos el estatus y
    "atendió"; las fotos y la bitácora no se copian. Regresa a la lista con la copia resaltada."""
    perfil   = get_perfil(request.user)
    visibles = _areas_visibles(request.user, perfil)
    paros    = Paro.objects.all() if visibles is None else Paro.objects.filter(area__in=visibles)
    copia    = get_object_or_404(paros, id=paro_id)

    copia.pk = None                      # al guardar, Django lo inserta como paro nuevo
    copia._state.adding = True
    copia.estatus = 'amarillo'
    copia.atendio = ''
    with transaction.atomic():
        copia.save()
        BitacoraParo.objects.create(paro=copia, usuario=request.user,
                                    campo='creado', valor_anterior='', valor_nuevo='')

    request.session['paro_resaltado'] = copia.id      # la lista lo marca una vez y lo olvida
    messages.success(request, aviso(_("Paro duplicado como Pendiente"),
                                    _("La copia está resaltada en la tabla; edítala con el lápiz")))
    next_url = _next_seguro(request)
    if next_url:
        return redirect(next_url)
    return redirect('paros:lista_paros_por_area', area_id=copia.area_id)