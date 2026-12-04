import json
from collections import defaultdict
from django.contrib.auth.decorators import login_required
from django.shortcuts import render, redirect, get_object_or_404
from django.contrib.auth.models import User
from django.contrib.auth import update_session_auth_hash
from django.contrib.auth.forms import PasswordChangeForm
from django.contrib import messages
from django.core.cache import cache
from django.http import JsonResponse
from django.views.decorators.http import require_http_methods
from .models import PerfilUsuario
from .permisos import solo_admin, get_perfil
from paros_app.models import Area, ConfiguracionHoraHora
from mto_app.models import AccesoMto
from mto_app.models import Area as AreaMto
from django.utils.translation import gettext as _, gettext_lazy
from menu_app.avisos import aviso
from django.core.paginator import Paginator
from django.db.models import Q

_CAMPOS_DASHBOARD = [
    ('ver_dashboard', 'Ver dashboard', 'Acceso al dashboard de indicadores'),
    ('ver_analisis',  'Ver análisis de paros', 'Acceso a la pestaña de análisis con gráficos'),
]
 
_CAMPOS_PAROS = [
    ('ver_todos_paros',      'Ver todos los paros',      'Ve paros de todas las áreas, ignorando restricción por área'),
    ('crear_paro',           'Crear paro',               'Puede registrar nuevos paros'),
    ('editar_comentarios',   'Editar solo comentarios',  'Solo puede editar el campo comentarios'),
    ('editar_paro',          'Editar paro',              'Puede editar todos los campos excepto eliminar'),
    ('editar_eliminar_paro', 'Editar y eliminar paro',   'Puede editar todos los campos y eliminar paros'),
    ('cambiar_estatus_paro', 'Cambiar estatus',          'Puede cambiar el estatus del paro'),
    ('exportar_paros',       'Exportar paros',           'Puede exportar paros en Excel y CSV'),
    ('importar_paros',       'Importar paros',           'Puede importar paros desde Excel o CSV'),
]
 
_CAMPOS_CATALOGOS = [
    ('ver_catalogos',            'Ver catálogos',                  'Puede consultar fallas, equipos y responsables'),
    ('gestionar_catalogos',      'Importar y limpiar catálogos',   'Puede importar y eliminar entradas de catálogos'),
    ('agregar_catalogo_falla',   'Agregar falla',                  'Puede agregar nuevas fallas al catálogo'),
    ('editar_catalogo_falla',    'Editar falla',                   'Puede editar fallas existentes en el catálogo'),
    ('eliminar_catalogo_falla',  'Eliminar falla',                 'Puede eliminar fallas del catálogo'),
    ('agregar_catalogo_equipo',  'Agregar equipo',                 'Puede agregar nuevos equipos al catálogo'),
    ('editar_catalogo_equipo',   'Editar equipo',                  'Puede editar equipos existentes en el catálogo'),
    ('eliminar_catalogo_equipo', 'Eliminar equipo',                'Puede eliminar equipos del catálogo'),
    ('agregar_catalogo_resp',    'Agregar responsable',            'Puede agregar nuevos responsables al catálogo'),
    ('editar_catalogo_resp',     'Editar responsable',             'Puede editar responsables existentes en el catálogo'),
    ('eliminar_catalogo_resp',   'Eliminar responsable',           'Puede eliminar responsables del catálogo'),
    ('agregar_catalogo_molde',   'Agregar molde',                  'Puede agregar nuevos moldes al catálogo'),
    ('editar_catalogo_molde',    'Editar molde',                   'Puede editar moldes existentes en el catálogo'),
    ('eliminar_catalogo_molde',  'Eliminar molde',                 'Puede eliminar moldes del catálogo'),
]
 

def _campos_mto(seccion):
    """Campos de AccesoMto de una sección (ver_/editar_/eliminar_/validar_/llenar_ + seccion), leídos del modelo."""
    acciones = ('ver', 'editar', 'eliminar', 'validar', 'llenar')
    return [f.name for f in AccesoMto._meta.concrete_fields
            if '_' in f.name and f.name.split('_', 1)[0] in acciones and f.name.split('_', 1)[1] == seccion]


# Catálogo de permisos del detalle de la lista de usuarios: (origen, grupo, [(módulo, campos)]).
# origen 'perfil' = PerfilUsuario, 'mto' = AccesoMto. Un módulo tiene acceso si tiene cualquiera de sus campos.
_GRUPOS_PERMISOS = [
    ('perfil', gettext_lazy('Gestión de paros'), [
        (gettext_lazy('Dashboard'),                 ['ver_dashboard']),
        (gettext_lazy('Análisis'),                  ['ver_analisis']),
        (gettext_lazy('Paros'),                     [c[0] for c in _CAMPOS_PAROS]),
        (gettext_lazy('Catálogos'),                 [c[0] for c in _CAMPOS_CATALOGOS]),
        (gettext_lazy('Tiempo de producción'),      ['areas_produccion']),
        (gettext_lazy('Indicadores de producción'), ['ver_indicadores']),
        (gettext_lazy('Hora x hora'),               ['ver_hora_hora']),
        (gettext_lazy('Bitácora de AGVs'),          ['ver_bitacora_agv', 'editar_bitacora_agv']),
    ]),
    ('mto', gettext_lazy('Gestión de mantenimiento'), [
        (gettext_lazy('Dashboard'),     _campos_mto('dashboard')),
        (gettext_lazy('Backlog'),       _campos_mto('backlog')),
        (gettext_lazy('Plan'),          _campos_mto('plan_mantenimiento')),
        (gettext_lazy('Rutinas'),       _campos_mto('rutinas')),
        (gettext_lazy('Seguimiento'),   _campos_mto('seguimiento')),
        (gettext_lazy('Responsables'),  _campos_mto('responsables')),
        (gettext_lazy('Bitácora'),      _campos_mto('bitacora')),
        (gettext_lazy('Inventario'),    _campos_mto('inventario')),
        (gettext_lazy('Refacciones'),   _campos_mto('seguimiento_refaccion')),
        (gettext_lazy('Servicios'),     _campos_mto('seguimiento_servicio')),
        (gettext_lazy('Documentación'), _campos_mto('documentacion')),
    ]),
]


def _tiene(obj, campo):
    """BooleanField → su valor; ManyToMany (p. ej. areas_produccion) → tiene al menos una (usa el prefetch)."""
    valor = getattr(obj, campo)
    return bool(valor.all()) if hasattr(valor, 'all') else bool(valor)


def _build_permisos(campos, perfil, post):
    result = []
    for campo, label, desc in campos:
        if post:
            marcado = campo in post
        elif perfil:
            marcado = getattr(perfil, campo, False)
        else:
            marcado = False
        result.append((campo, label, desc, marcado))
    return result


def _resumen_permisos(usuario, total_areas, total_areas_mto):
    """Para el detalle de la lista de usuarios. Devuelve (permisos, cobertura):
      - permisos: {'areas':  [{nombre, chips}]  → una fila por sistema (paros / mantenimiento),
                   'grupos': [{nombre, modulos [{nombre, acceso}], con, total, faltan, pct, estado, abierto}]}
        Grupos y módulos salen de _GRUPOS_PERMISOS. estado ∈ {'full', 'scope', 'none'}.
        Se abre por defecto solo el primer grupo con acceso parcial.
      - cobertura: {texto, segmentos} → un segmento por módulo: 'full' (su grupo está completo),
        'scope' (tiene acceso, grupo parcial) o 'none'.
    Las áreas salen del prefetch de lista_usuarios: no hace consultas por usuario.
    """
    perfil = get_perfil(usuario)
    es_total = usuario.is_superuser or bool(perfil and perfil.es_admin)
    try:
        mto = usuario.acceso_mto if usuario.acceso_mto.activo else None
    except AccesoMto.DoesNotExist:
        mto = None
    origenes = {'perfil': perfil, 'mto': mto}

    def chips(areas, total):
        if es_total or (areas and len(areas) >= total):
            return [_('Todas las áreas')]
        return [a.nombre for a in areas]

    permisos = {
        'areas': [
            {'nombre': _('Áreas de paros'),         'chips': chips(list(perfil.areas_permitidas.all()) if perfil else [], total_areas)},
            {'nombre': _('Áreas de mantenimiento'), 'chips': chips(list(mto.areas.all()) if mto else [], total_areas_mto)},
        ],
        'grupos': [],
    }
    segmentos = []
    for origen, nombre, modulos in _GRUPOS_PERMISOS:
        obj = origenes[origen]
        lista = [{'nombre': modulo, 'acceso': es_total or bool(obj and any(_tiene(obj, c) for c in campos))}
                 for modulo, campos in modulos]
        con, total = sum(m['acceso'] for m in lista), len(lista)
        estado = 'full' if con == total else ('none' if con == 0 else 'scope')
        permisos['grupos'].append({
            'nombre': nombre, 'modulos': lista, 'con': con, 'total': total, 'faltan': total - con,
            'pct': round(100 * con / total), 'estado': estado, 'abierto': False,
        })
        segmentos += [estado if m['acceso'] else 'none' for m in lista]

    parcial = next((g for g in permisos['grupos'] if g['estado'] == 'scope'), None)
    if parcial:
        parcial['abierto'] = True

    con = len([s for s in segmentos if s != 'none'])
    if es_total or con == len(segmentos):
        texto = _('Acceso total')
    elif con == 0:
        texto = _('Sin accesos')
    else:
        texto = _('{n} de {t} módulos').format(n=con, t=len(segmentos))
    return permisos, {'texto': texto, 'segmentos': segmentos}


def _iniciales(usuario):
    nombre = (usuario.get_full_name() or usuario.username or '').strip()
    partes = [p for p in nombre.split() if p]
    if len(partes) >= 2:
        return (partes[0][0] + partes[1][0]).upper()
    return (nombre[:2] or '?').upper()


def _area_asignada(usuario):
    perfil = get_perfil(usuario)
    if usuario.is_superuser or (perfil and perfil.es_admin):
        return _('Todas las áreas')
    if perfil and perfil.areas_permitidas.exists():
        return ', '.join(a.nombre for a in perfil.areas_permitidas.all())
    return _('Sin área asignada')


def _contadores_filtros(q, area_id, rol_sel, areas):
    """Contador de cada opción de los filtros Área y Rol de la lista (como en catálogos).
    Cada filtro cuenta con la búsqueda y el OTRO filtro aplicados, con la misma regla que la lista:
    administradores y superusuarios entran en todas las áreas. 2 consultas en total."""
    base = User.objects.all()
    if q:
        base = base.filter(Q(username__icontains=q) | Q(first_name__icontains=q) | Q(last_name__icontains=q))
    usuarios = list(base.values_list('id', 'is_superuser', 'perfil__es_admin'))
    areas_de = defaultdict(set)
    for uid, aid in (PerfilUsuario.areas_permitidas.through.objects
                     .filter(perfilusuario__user__in=base)
                     .values_list('perfilusuario__user_id', 'area_id')):
        areas_de[uid].add(str(aid))

    todas = [str(a.id) for a in areas]
    por_area, por_rol = defaultdict(int), defaultdict(int)
    for uid, es_super, es_admin in usuarios:
        total = es_super or bool(es_admin)
        rol = 'super' if es_super else ('admin' if es_admin else 'especifico')
        if not rol_sel or rol == rol_sel:                       # Área: con el filtro de rol aplicado
            por_area[''] += 1
            if total:
                por_area['admin'] += 1
            for aid in (todas if total else areas_de[uid]):
                por_area[aid] += 1
        if not area_id or total or (area_id != 'admin' and area_id in areas_de[uid]):   # Rol: con el de área
            por_rol[''] += 1
            por_rol[rol] += 1
    return por_area, por_rol


@login_required
@solo_admin
def lista_usuarios(request):

    q       = request.GET.get('q', '').strip()
    area_id = request.GET.get('filtro_area', '').strip()
    rol_sel = request.GET.get('filtro_rol', '').strip()

    usuarios = (
        User.objects
        .select_related('perfil', 'acceso_mto')
        .prefetch_related(
            'perfil__areas_permitidas', 'perfil__areas_produccion', 'perfil__areas_hora_hora',
            'acceso_mto__areas',
        )
        .order_by('username')
    )

    if q:
        usuarios = usuarios.filter(
            username__icontains=q
        ) | usuarios.filter(
            first_name__icontains=q
        ) | usuarios.filter(
            last_name__icontains=q
        )
    if area_id == 'admin':
        usuarios = usuarios.filter(Q(perfil__es_admin=True) | Q(is_superuser=True))
    elif area_id:
        usuarios = usuarios.filter(
            Q(perfil__areas_permitidas__id=area_id) |
            Q(perfil__es_admin=True) |
            Q(is_superuser=True)
        ).distinct()

    if rol_sel == 'super':
        usuarios = usuarios.filter(is_superuser=True)
    elif rol_sel == 'admin':
        usuarios = usuarios.filter(is_superuser=False, perfil__es_admin=True)
    elif rol_sel == 'especifico':
        usuarios = usuarios.filter(is_superuser=False).exclude(perfil__es_admin=True)

    areas     = list(Area.objects.order_by('nombre'))
    paginator = Paginator(usuarios, 15)
    page_obj  = paginator.get_page(request.GET.get('page', 1))
    total_areas_mto = AreaMto.objects.filter(activa=True).count()   # AccesoMto.areas es mto_app.Area, no paros_app.Area

    # Texto del valor elegido en los filtros (FilterSelect); vacío = "Todas" / "Todos".
    if area_id == 'admin':
        area_label = _('Administradores')
    else:
        area_label = next((a.nombre for a in areas if str(a.id) == area_id), '')
    rol_label = {'admin':      _('Administrador'),
                 'especifico': _('Rol específico'),
                 'super':      _('Super usuario')}.get(rol_sel, '')
    n_area, n_rol = _contadores_filtros(q, area_id, rol_sel, areas)
    for a in areas:
        a.n_usuarios = n_area[str(a.id)]
    area_n = {'todas': n_area[''], 
              'admin': n_area['admin'], 
              'sel':   n_area[area_id]}
    rol_n  = {'todos':      n_rol[''], 
              'admin':      n_rol['admin'], 
              'especifico': n_rol['especifico'],
              'super':      n_rol['super'], 
              'sel':        n_rol[rol_sel]}

    for u in page_obj:
        u.permisos, u.cobertura = _resumen_permisos(u, len(areas), total_areas_mto)
        u.iniciales     = _iniciales(u)
        u.area_asignada = _area_asignada(u)
        u.avatar_color  = u.id % 6

    # KPIs — sobre TODOS los usuarios, sin importar los filtros activos.
    kpi_total   = User.objects.count()
    kpi_acceso  = User.objects.filter(Q(is_superuser=True) | Q(perfil__es_admin=True)).distinct().count()

    return render(request, 'login_app/lista_usuarios.html', {
        'usuarios':       page_obj,
        'page_obj':       page_obj,
        'busqueda':       q,
        'areas':          areas,
        'area_sel':       area_id,
        'rol_sel':        rol_sel,
        'area_label':     area_label,
        'rol_label':      rol_label,
        'area_n':         area_n,
        'rol_n':          rol_n,
        'kpi_total':      kpi_total,
        'kpi_acceso':     kpi_acceso,
        'kpi_especifico': kpi_total - kpi_acceso,
    })
 

def _build_permisos_mto(usuario):
    """Retorna dict con los permisos MTO actuales del usuario."""
    if not usuario:
        return {}
    try:
        am = usuario.acceso_mto
        return {campo: getattr(am, campo, False) for campo in [
            'ver_dashboard', 'ver_backlog',
            'ver_plan_mantenimiento', 'editar_plan_mantenimiento', 'eliminar_plan_mantenimiento', 'validar_plan_mantenimiento', 'llenar_plan_mantenimiento',
            'ver_rutinas', 'editar_rutinas', 'eliminar_rutinas',
            'ver_seguimiento', 'editar_seguimiento', 'eliminar_seguimiento', 'validar_seguimiento', 'llenar_seguimiento',
            'ver_responsables', 'editar_responsables', 'eliminar_responsables',
            'ver_bitacora', 'editar_bitacora', 'eliminar_bitacora',
            'ver_inventario', 'editar_inventario', 'eliminar_inventario',
            'ver_seguimiento_refaccion', 'editar_seguimiento_refaccion', 'eliminar_seguimiento_refaccion',
            'ver_seguimiento_servicio', 'editar_seguimiento_servicio', 'eliminar_seguimiento_servicio',
            'ver_documentacion', 'editar_documentacion', 'eliminar_documentacion',
        ]}
    except AccesoMto.DoesNotExist:
        return {}

    
def _ctx_form(perfil, post, areas, usuario=None):
    acceso_mto    = False
    areas_mto_ids = []
    if usuario:
        try:
            acceso_mto    = usuario.acceso_mto.activo
            areas_mto_ids = list(usuario.acceso_mto.areas.values_list('id', flat=True))
        except AccesoMto.DoesNotExist:
            pass
    permisos_catalogos = _build_permisos(_CAMPOS_CATALOGOS, perfil, post)
    config_hora_hora = ConfiguracionHoraHora.objects.select_related('area').first()
    return {
        'areas': areas,
        'permisos_dashboard':          _build_permisos(_CAMPOS_DASHBOARD, perfil, post),
        'permisos_paros':              _build_permisos(_CAMPOS_PAROS, perfil, post),
        'permisos_catalogos_dict':     {campo: marcado for campo, label, desc, marcado in permisos_catalogos},
        'areas_permitidas_ids':        list(perfil.areas_permitidas.values_list('id', flat=True)) if perfil else [],
        'areas_produccion_ids':        list(perfil.areas_produccion.values_list('id', flat=True)) if perfil else [],
        'areas_hora_hora_ids':         list(perfil.areas_hora_hora.values_list('id', flat=True)) if perfil else [],
        'area_hora_hora_configurada':  config_hora_hora.area if config_hora_hora else None,
        'perfil':                      perfil,
        'acceso_mto':                  acceso_mto,
        'areas_mto':                   AreaMto.objects.filter(activa=True),
        'areas_mto_ids':               areas_mto_ids,
        'permisos_mto':                _build_permisos_mto(usuario),

    }
 
 
@login_required
@solo_admin
def crear_usuario(request):
    areas = Area.objects.all()
    if request.method == 'POST':
        username   = request.POST.get('username', '').strip()
        password   = request.POST.get('password', '').strip()
        password2  = request.POST.get('password2', '').strip()
        first_name = request.POST.get('first_name', '').strip()
        last_name  = request.POST.get('last_name', '').strip()
        email      = request.POST.get('email', '').strip()
 
        errores = []
        if not username:
            errores.append(_("El nombre de usuario es obligatorio."))
        if User.objects.filter(username=username).exists():
            errores.append(_("El usuario '{username}' ya existe.").format(username=username))
        if not first_name:
            errores.append(_("El nombre es obligatorio."))
        if not last_name:
            errores.append(_("El apellido es obligatorio."))
        if not password:
            errores.append(_("La contraseña es obligatoria."))
        if password != password2:
            errores.append(_("Las contraseñas no coinciden."))
 
        if errores:
            # un solo aviso con todos los errores (antes salía uno por cada campo)
            messages.error(request, aviso(_("Revisa el formulario"), " · ".join(str(e).rstrip(".") for e in errores)))
            ctx = _ctx_form(None, request.POST, areas)
            ctx.update({'accion': _('Crear'), 'post': request.POST})
            return render(request, 'login_app/form_usuario.html', ctx)
 
        user = User.objects.create_user(
            username=username, password=password,
            first_name=first_name, last_name=last_name, email=email
        )
        _guardar_perfil(request, user, areas)
        messages.success(request, aviso(_("Usuario creado"), username))
        return redirect('lista_usuarios')
 
    ctx = _ctx_form(None, None, areas)
    ctx.update({'accion': _('Crear'), 'post': {}})
    return render(request, 'login_app/form_usuario.html', ctx)
 
 
@login_required
@solo_admin
def editar_usuario(request, user_id):
    usuario = get_object_or_404(User, id=user_id)
    areas   = Area.objects.all()
    perfil  = get_perfil(usuario)
 
    if request.method == 'POST':
        usuario.first_name = request.POST.get('first_name', '').strip()
        usuario.last_name  = request.POST.get('last_name', '').strip()
        usuario.email      = request.POST.get('email', '').strip()
        password  = request.POST.get('password', '').strip()
        password2 = request.POST.get('password2', '').strip()
        if password:
            if password != password2:
                messages.error(request, aviso(_("No se guardó el usuario"), _("Las contraseñas no coinciden")))
                ctx = _ctx_form(perfil, request.POST, areas, usuario)
                ctx.update({'accion': _('Editar'), 'usuario': usuario, 'perfil': perfil, 'post': request.POST})
                return render(request, 'login_app/form_usuario.html', ctx)
            usuario.set_password(password)
        usuario.save()
        _guardar_perfil(request, usuario, areas)
        messages.success(request, aviso(_("Usuario actualizado"), usuario.username))
        return redirect('lista_usuarios')
 
    ctx = _ctx_form(perfil, None, areas, usuario)
    ctx.update({'accion': _('Editar'), 'usuario': usuario, 'perfil': perfil, 'post': {}})
    return render(request, 'login_app/form_usuario.html', ctx)
 
 
@login_required
@solo_admin
def eliminar_usuario(request, user_id):
    usuario = get_object_or_404(User, id=user_id)
    if usuario == request.user:
        messages.error(request, aviso(_("No se eliminó"), _("No puedes eliminar tu propio usuario")))
        return redirect('lista_usuarios')
    if request.method == 'POST':
        nombre = usuario.username
        usuario.delete()
        messages.success(request, aviso(_("Usuario eliminado"), nombre))
    return redirect('lista_usuarios')
 
 
def _guardar_perfil(request, user, areas):
    perfil, _ = PerfilUsuario.objects.get_or_create(user=user)
    campos_bool = [
        'es_admin', 'ver_dashboard', 'ver_analisis',
        'ver_todos_paros', 'crear_paro', 'editar_comentarios',
        'editar_paro', 'editar_eliminar_paro', 'cambiar_estatus_paro', 'exportar_paros', 'importar_paros',
        'ver_catalogos', 'gestionar_catalogos',
        'agregar_catalogo_falla', 'editar_catalogo_falla', 'eliminar_catalogo_falla',
        'agregar_catalogo_equipo', 'editar_catalogo_equipo', 'eliminar_catalogo_equipo',
        'agregar_catalogo_resp', 'editar_catalogo_resp', 'eliminar_catalogo_resp',
        'agregar_catalogo_molde', 'editar_catalogo_molde', 'eliminar_catalogo_molde',
        'ver_indicadores', 'ver_hora_hora', 
        'ver_bitacora_agv', 'editar_bitacora_agv',
    ]
    for campo in campos_bool:
        setattr(perfil, campo, campo in request.POST)
    perfil.save()
    areas_ids = request.POST.getlist('areas_permitidas')
    perfil.areas_permitidas.set(areas_ids)
    areas_prod_ids = request.POST.getlist('areas_produccion')
    perfil.areas_produccion.set(areas_prod_ids)
    areas_hora_hora_ids = request.POST.getlist('areas_hora_hora')
    perfil.areas_hora_hora.set(areas_hora_hora_ids)

    # Guardar acceso MTO

    acceso_mto, _ = AccesoMto.objects.get_or_create(usuario=user)
    acceso_mto.activo = 'acceso_mto' in request.POST
    campos_mto = [
        'ver_dashboard', 'ver_backlog',
        'ver_plan_mantenimiento', 'editar_plan_mantenimiento', 'eliminar_plan_mantenimiento', 'validar_plan_mantenimiento', 'llenar_plan_mantenimiento',
        'ver_rutinas', 'editar_rutinas', 'eliminar_rutinas',
        'ver_seguimiento', 'editar_seguimiento', 'eliminar_seguimiento', 'validar_seguimiento', 'llenar_seguimiento',
        'ver_bitacora', 'editar_bitacora', 'eliminar_bitacora',
        'ver_inventario', 'editar_inventario', 'eliminar_inventario',
        'ver_seguimiento_refaccion', 'editar_seguimiento_refaccion', 'eliminar_seguimiento_refaccion',
        'ver_seguimiento_servicio', 'editar_seguimiento_servicio', 'eliminar_seguimiento_servicio',
        'ver_responsables', 'editar_responsables', 'eliminar_responsables',
        'ver_documentacion', 'editar_documentacion', 'eliminar_documentacion',
    ]
    for campo in campos_mto:
        # ver_dashboard existe en los dos perfiles; la casilla de MTO usa otro nombre para no pisar la de Paros
        clave = 'mto_ver_dashboard' if campo == 'ver_dashboard' else campo
        setattr(acceso_mto, campo, clave in request.POST)
    acceso_mto.save()
    areas_mto_ids = request.POST.getlist('areas_mto')
    acceso_mto.areas.set(areas_mto_ids)
    cache.delete(f'areas_menu_{user.id}')

    return perfil


@login_required
@require_http_methods(["POST"])
def cambiar_mi_password(request):
    """
    Permite a cualquier usuario autenticado cambiar su propia contraseña.

    A diferencia de editar_usuario() (que es @solo_admin y opera sobre un
    user_id recibido en la URL), esta vista siempre opera sobre request.user
    y valida la contraseña actual — no hay forma de que alguien cambie la
    contraseña de otro usuario por aquí.
    """
    try:
        datos = json.loads(request.body)
    except (json.JSONDecodeError, TypeError):
        return JsonResponse(
            {'success': False, 'errors': {'__all__': ['Solicitud inválida.']}},
            status=400,
        )

    form = PasswordChangeForm(user=request.user, data=datos)
    if form.is_valid():
        form.save()
        update_session_auth_hash(request, form.user)  # no cierra la sesión activa
        return JsonResponse({
            'success': True,
            'message': 'Contraseña actualizada correctamente.',
        })

    errores = {campo: [str(e) for e in errs] for campo, errs in form.errors.items()}
    return JsonResponse({'success': False, 'errors': errores}, status=400)