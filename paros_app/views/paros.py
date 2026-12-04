import json
from collections import defaultdict
from datetime import datetime, date, time

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db import transaction
from django.db.models import Sum, Q, Count
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods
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
    }


def _filtrar_paros(paros_qs, request):
    """Aplica los filtros de la URL (sin fechas = hoy). Devuelve (get_params, base, qs):
    base lleva todo menos el estatus (para contar los chips de estatus); qs lleva también el estatus."""
    hoy        = date.today().strftime('%Y-%m-%d')
    get_params = request.GET.copy()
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
    next_url = request.GET.get('next', '') or request.POST.get('next', '')
    if request.method == 'POST':
        form = ParoForm(request.POST)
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
            if next_url and next_url.startswith('/'):
                return redirect(next_url)
            return redirect('paros:lista_paros_por_area', area_id=paro.area.id)
    else:
        form = ParoForm()
    return render(request, 'paros_app/paros/crear_paro.html', {
        'form': form, 
        'areas': Area.objects.all(),
        'next_url': next_url
    })


@login_required
@permiso_requerido('editar_paro')
def editar_paro(request, paro_id):
    paro = get_object_or_404(Paro, id=paro_id)
    next_url = request.GET.get('next', '') or request.POST.get('next', '')

    if request.method == 'POST':
        snapshot_antes = _campos_paro_dict(paro)
        form = ParoForm(request.POST, instance=paro)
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
            if next_url and next_url.startswith('/'):
                return redirect(next_url)
            return redirect('paros:lista_paros_por_area', area_id=paro.area.id)
    else:
        form = ParoForm(instance=paro, initial={
            'fecha': paro.fecha.strftime('%d/%m/%Y'),
            'hora':  paro.hora.strftime('%H:%M'),
        })
    bitacora = paro.bitacora.select_related('usuario').all()
    return render(request, 'paros_app/paros/editar_paro.html', {
        'form': form, 
        'paro': paro, 
        'bitacora': bitacora,
        'next_url': next_url
    })


@login_required
@require_http_methods(["POST"])
@permiso_requerido('editar_eliminar_paro')
def eliminar_paro(request, paro_id):
    paro    = get_object_or_404(Paro, id=paro_id)
    area_id = paro.area.id
    next_url = request.GET.get('next', '')
    
    with transaction.atomic():
        BitacoraParo.objects.create(
            paro=paro, usuario=request.user,
            campo='eliminado', valor_anterior='', valor_nuevo=''
        )
        paro.delete()

    if next_url and next_url.startswith('/'):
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
    paro             = get_object_or_404(Paro, id=paro_id)
    estatus_anterior = paro.estatus
    paro.estatus     = nuevo_estatus if nuevo_estatus else CICLO.get(paro.estatus, 'rojo')
    paro.save(update_fields=['estatus'])
    _registrar_bitacora(paro, request.user, 'estatus', estatus_anterior, paro.estatus)
    return JsonResponse({'estatus': paro.estatus})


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

    try:
        paro  = get_object_or_404(Paro, id=paro_id)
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
    paro = get_object_or_404(Paro.objects.select_related('area'), id=paro_id)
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
    from ..models import ImagenParo
    imagen = get_object_or_404(ImagenParo, id=imagen_id)
    imagen.imagen.delete()
    imagen.delete()
    return JsonResponse({'ok': True})