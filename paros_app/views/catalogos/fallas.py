from collections import Counter
import openpyxl

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods
from django.utils.translation import gettext as _, gettext_lazy, ngettext
from menu_app.avisos import aviso

from ...models import Area, CatalogoFalla
from ...views.utils import _excel_response, _estilo_cabecera, _nombre_bilingue
from login_app.permisos import permiso_requerido, get_perfil
from openpyxl.styles import Alignment
from . import importar


# ── Importar (modal de 3 pasos, ver catalogos/importar.py) ──
def _validar_falla(v, errores, avisos, marcas):
    if not v['nombre_es']:
        errores.append(_("Falta el nombre de la falla en español."))
        marcas['nombre_es'] = 'err'
    if v['nombre_es'] and 'nombre_en' in v and not v['nombre_en']:
        avisos.append(_("Fault (inglés) vacío: en inglés se mostrará el texto en español."))
        marcas['nombre_en'] = 'warn'
    if v.get('tipo_es') and 'tipo_en' in v and not v['tipo_en']:
        avisos.append(_("Failure type (inglés) vacío: en inglés se mostrará el tipo en español."))
        marcas['tipo_en'] = 'warn'


def _extra_fallas(filas):
    """Resumen del paso 1: cuántos tipos de falla y áreas de origen distintas trae el archivo."""
    validas = [f['valores'] for f in filas if f['estado'] != 'err']
    t = len({v['tipo_es'].lower() for v in validas if v.get('tipo_es')})
    a = len({v['origen'].lower() for v in validas if v.get('origen')})
    return (ngettext("{n} tipo de falla", "{n} tipos de falla", t).format(n=t) + ' · '
            + ngettext("{n} área de origen", "{n} áreas de origen", a).format(n=a))


IMPORTAR_FALLAS = {
    'modelo': CatalogoFalla, 'campo_codigo': 'codigo', 'hoja': 'Fallas',
    'url_catalogo': 'paros:catalogo_fallas_general',
    # "plantilla" es el encabezado del Excel de la plantilla; "alias" acepta también los del Excel de Exportar
    'columnas': [
        {'campo': 'codigo',    'requerida': True, 'plantilla': 'Código', 'etiqueta': gettext_lazy('Código'),
         'alias': ['codigo'], 'max': 30, 'ancho_excel': 14},
        {'campo': 'nombre_es', 'requerida': True, 'plantilla': 'Falla (español)', 'etiqueta': gettext_lazy('Falla (español)'),
         'alias': ['falla_es', 'falla (es)', 'falla'], 'max': 100, 'ancho_excel': 38},
        {'campo': 'nombre_en', 'plantilla': 'Fault (inglés)', 'etiqueta': gettext_lazy('Fault (inglés)'),
         'alias': ['fault (ingles)', 'falla_en', 'falla (en)', 'falla (english)', 'fault (english)'], 'max': 100, 'ancho_excel': 38},
        {'campo': 'tipo_es',   'plantilla': 'Tipo de falla (español)', 'etiqueta': gettext_lazy('Tipo de falla (español)'),
         'alias': ['tipo_falla_es', 'tipo de falla (es)', 'tipo falla (es)', 'tipo de falla', 'tipo falla', 'tipo_falla'], 'max': 50, 'ancho_excel': 26},
        {'campo': 'tipo_en',   'plantilla': 'Failure type (inglés)', 'etiqueta': gettext_lazy('Failure type (inglés)'),
         'alias': ['failure type (ingles)', 'tipo_falla_en', 'tipo de falla (en)', 'tipo falla (en)', 'fault type', 'tipo falla en'], 'max': 50, 'ancho_excel': 26},
        {'campo': 'origen',    'plantilla': 'Área origen', 'etiqueta': gettext_lazy('Área origen'),
         'alias': ['area origen', 'área de origen', 'area de origen', 'area_origen'], 'max': 100, 'ancho_excel': 22},
    ],
    'traducidos': {'nombre': ('nombre_es', 'nombre_en'), 'tipo_falla': ('tipo_es', 'tipo_en')},
    'simples':    {'origen': ('area_origen', False)},
    'validar':    _validar_falla,
    'extra':      _extra_fallas,
}


@login_required
@permiso_requerido('ver_catalogos')
def catalogo_fallas_general(request):
    perfil = get_perfil(request.user)
    areas  = Area.objects.prefetch_related('catalogo_fallas').annotate(num_fallas=Count('catalogo_fallas')).all()
    
    if not (request.user.is_superuser or (perfil and perfil.es_admin)):
        if perfil and perfil.areas_permitidas.exists():
            areas = areas.filter(id__in=perfil.areas_permitidas.all())
        else:
            areas = areas.none()

    # Escritorio: nombre corto, filtros con conteo (tipo de falla y área de origen) y área abierta al cargar.
    # Todo sale de las fallas del prefetch: sin consultas extra.
    areas = list(areas)
    for a in areas:
        nombre = a.nombre or ''
        for prefijo in ('mantenimiento ', 'maintenance '):
            if nombre.lower().startswith(prefijo):
                nombre = nombre[len(prefijo):]
                break
        a.nombre_corto = nombre
        fallas = a.catalogo_fallas.all()
        a.tipos    = sorted(Counter(f.tipo_falla for f in fallas if f.tipo_falla).items(), key=lambda x: x[0].lower())
        a.origenes = sorted(Counter(f.area_origen for f in fallas if f.area_origen).items(), key=lambda x: x[0].lower())
    ids = [a.id for a in areas]
    try:
        area_sel = int(request.GET.get('area', ''))
    except ValueError:
        area_sel = None
    if area_sel not in ids:
        area_sel = next((a.id for a in areas if a.num_fallas), ids[0] if ids else None)

    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    return render(request, 'paros_app/fallas/catalogo_fallas_general.html', {
        'areas':            areas,
        'area_sel':         area_sel,
        'total_fallas':     sum(a.num_fallas for a in areas),
        'puede_gestionar':  es_admin or (perfil and perfil.gestionar_catalogos),
        'puede_agregar':    es_admin or (perfil and perfil.agregar_catalogo_falla),
        'puede_editar':     es_admin or (perfil and perfil.editar_catalogo_falla),
        'puede_eliminar':   es_admin or (perfil and perfil.eliminar_catalogo_falla),
    })


@login_required
@permiso_requerido('ver_catalogos')
def catalogo_fallas(request, area_id):
    perfil = get_perfil(request.user)
    if not (request.user.is_superuser or (perfil and perfil.es_admin)):
        if perfil and perfil.areas_permitidas.exists():
            if not perfil.areas_permitidas.filter(id=area_id).exists():
                messages.error(request, aviso(_("Sin acceso a esta área"), _("No tienes acceso a su catálogo")))
                return redirect('paros:catalogo_fallas_general')
    area = get_object_or_404(Area, id=area_id)
    qs   = CatalogoFalla.objects.filter(area=area).order_by('codigo')
    q    = request.GET.get('q', '').strip()
    if q:
        qs = qs.filter(Q(nombre__icontains=q) | Q(codigo__icontains=q))
    paginator = Paginator(qs, 50)
    fallas    = paginator.get_page(request.GET.get('page', 1))
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    return render(request, 'paros_app/fallas/catalogo_fallas.html', {
        'area':           area,
        'fallas':         fallas,
        'page_obj':       fallas,
        'areas':          Area.objects.all(),
        'q':              q,
        'puede_gestionar': es_admin or (perfil and perfil.gestionar_catalogos),
        'puede_agregar':   es_admin or (perfil and perfil.agregar_catalogo_falla),
        'puede_editar':    es_admin or (perfil and perfil.editar_catalogo_falla),
        'puede_eliminar':  es_admin or (perfil and perfil.eliminar_catalogo_falla),
    })


@login_required
@permiso_requerido('eliminar_catalogo_falla')
@require_http_methods(["POST"])
def eliminar_falla(request, falla_id):
    falla = get_object_or_404(CatalogoFalla, id=falla_id)
    falla.delete()
    return redirect('paros:catalogo_fallas_general')


@login_required
@permiso_requerido('gestionar_catalogos')
@require_http_methods(["POST"])
def limpiar_fallas_area(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    CatalogoFalla.objects.filter(area=area).delete()
    messages.success(request, aviso(_("Catálogo eliminado"), _("Fallas de {area}").format(area=area.nombre)))
    return redirect('paros:catalogo_fallas_general')


@login_required
@permiso_requerido('gestionar_catalogos')
def importar_fallas_por_area(request, area_id):
    """Servidor del modal "Importar fallas" (paso=verificar / paso=importar). Ver catalogos/importar.py."""
    return importar.atender(request, get_object_or_404(Area, id=area_id), IMPORTAR_FALLAS)


@login_required
@permiso_requerido('gestionar_catalogos')
def plantilla_fallas(request):
    """Excel vacío con los 6 encabezados para importar fallas."""
    return importar.plantilla(IMPORTAR_FALLAS, 'Plantilla_Fallas.xlsx')

@login_required
@permiso_requerido('ver_catalogos')
def exportar_fallas(request, area_id):
    area  = get_object_or_404(Area, id=area_id)
    qs    = CatalogoFalla.objects.filter(area=area).order_by('codigo')
    fname = f'Fallas_{area.nombre.replace(" ", "_")}.xlsx'
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Fallas'
    _estilo_cabecera(ws, ['Código', 'Falla (ES)', 'Falla (EN)', 'Tipo de falla (ES)', 'Tipo de falla (EN)', 'Área de origen'], [14, 38, 38, 22, 22, 20])
    for f in qs:
        ws.append([f.codigo, f.nombre_es or f.nombre, f.nombre_en or '', f.tipo_falla_es or f.tipo_falla or '', f.tipo_falla_en or '', f.area_origen or ''])
        for cell in ws[ws.max_row]:
            cell.alignment = Alignment(horizontal='center', vertical='center')
    response = _excel_response(fname)
    wb.save(response)
    return response


@login_required
@permiso_requerido('agregar_catalogo_falla')
def agregar_falla(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    if request.method == 'POST':
        codigo        = request.POST.get('codigo', '').strip()
        nombre_es     = request.POST.get('nombre_es', '').strip()
        nombre_en     = request.POST.get('nombre_en', '').strip()
        tipo_falla_es = request.POST.get('tipo_falla_es', '').strip()
        tipo_falla_en = request.POST.get('tipo_falla_en', '').strip()
        area_origen   = request.POST.get('area_origen', '').strip()

        if not codigo or not nombre_es:
            messages.error(request, aviso(_("Faltan datos"), _("El código y el nombre en español son obligatorios")))
        elif CatalogoFalla.objects.filter(area=area, codigo=codigo).exists():
            messages.error(request, aviso(_("Código repetido"), _("Ya existe una falla con el código '{codigo}' en esta área").format(codigo=codigo)))
        else:
            CatalogoFalla.objects.create(
                area=area,
                codigo=codigo,
                nombre=nombre_es,
                nombre_es=nombre_es,
                nombre_en=nombre_en,
                tipo_falla=tipo_falla_es,
                tipo_falla_es=tipo_falla_es,
                tipo_falla_en=tipo_falla_en,
                area_origen=area_origen,
            )
            messages.success(request, aviso(_("Falla agregada"), _nombre_bilingue(nombre_es, nombre_en)))

    return redirect('paros:catalogo_fallas_general')


@login_required
@permiso_requerido('editar_catalogo_falla')
def editar_falla(request, falla_id):
    falla = get_object_or_404(CatalogoFalla, id=falla_id)
    if request.method == 'POST':
        codigo        = request.POST.get('codigo', '').strip()
        nombre_es     = request.POST.get('nombre_es', '').strip()
        nombre_en     = request.POST.get('nombre_en', '').strip()
        tipo_falla_es = request.POST.get('tipo_falla_es', '').strip()
        tipo_falla_en = request.POST.get('tipo_falla_en', '').strip()
        area_origen   = request.POST.get('area_origen', '').strip()
        if not codigo or not nombre_es:
            messages.error(request, aviso(_("Faltan datos"), _("El código y el nombre en español son obligatorios")))
        elif CatalogoFalla.objects.filter(area=falla.area, codigo=codigo).exclude(id=falla.id).exists():
            messages.error(request, aviso(_("Código repetido"), _("Ya existe una falla con el código '{codigo}'").format(codigo=codigo)))
        else:
            falla.codigo        = codigo
            falla.nombre        = nombre_es
            falla.nombre_es     = nombre_es
            falla.nombre_en     = nombre_en
            falla.tipo_falla    = tipo_falla_es
            falla.tipo_falla_es = tipo_falla_es
            falla.tipo_falla_en = tipo_falla_en
            falla.area_origen   = area_origen
            falla.save()
            messages.success(request, aviso(_("Falla actualizada"), _nombre_bilingue(nombre_es, nombre_en)))
    return redirect('paros:catalogo_fallas_general')