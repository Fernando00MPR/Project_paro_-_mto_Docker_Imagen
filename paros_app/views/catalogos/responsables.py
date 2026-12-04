import openpyxl

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods
from django.utils.translation import gettext as _, gettext_lazy
from menu_app.avisos import aviso

from ...models import Area, CatalogoResponsable
from ...views.utils import _excel_response, _estilo_cabecera, _nombre_bilingue
from login_app.permisos import permiso_requerido, get_perfil
from . import importar



# ── Importar (modal de 3 pasos, ver catalogos/importar.py) ──
def _validar_responsable(v, errores, avisos, marcas):
    if not v['resp_es']:
        errores.append(_("Falta el nombre del responsable en español."))
        marcas['resp_es'] = 'err'
    if v['resp_es'] and 'resp_en' in v and not v['resp_en']:
        avisos.append(_("Responsable (inglés) vacío: en inglés se mostrará el texto en español."))
        marcas['resp_en'] = 'warn'


IMPORTAR_RESPONSABLES = {
    'modelo': CatalogoResponsable, 'campo_codigo': 'codigo', 'hoja': 'Responsables',
    'url_catalogo': 'paros:catalogo_responsables',
    'columnas': [
        {'campo': 'codigo',  'requerida': True, 'plantilla': 'Código', 'etiqueta': gettext_lazy('Código'),
         'alias': ['codigo'], 'max': 30, 'ancho_excel': 14},
        {'campo': 'resp_es', 'requerida': True, 'plantilla': 'Responsable (español)', 'etiqueta': gettext_lazy('Responsable (español)'),
         'alias': ['responsable_es', 'responsable (es)', 'responsable'], 'max': 100, 'ancho_excel': 34},
        {'campo': 'resp_en', 'plantilla': 'Responsable (inglés)', 'etiqueta': gettext_lazy('Responsable (inglés)'),
         'alias': ['responsable (ingles)', 'responsable_en', 'responsable (en)'], 'max': 100, 'ancho_excel': 34},
    ],
    'traducidos': {'responsable': ('resp_es', 'resp_en')},
    'validar':    _validar_responsable,
}


@login_required
@permiso_requerido('ver_catalogos')
def catalogo_responsables_general(request):
    perfil = get_perfil(request.user)
    q     = request.GET.get('q', '').strip()
    areas = Area.objects.prefetch_related('catalogo_responsables').annotate(num_responsables=Count('catalogo_responsables')).all()
    if not (request.user.is_superuser or (perfil and perfil.es_admin)):
        if perfil and perfil.areas_permitidas.exists():
            areas = areas.filter(id__in=perfil.areas_permitidas.all())
        else:
            areas = areas.none()

    # Escritorio: nombre corto en la lista de áreas y área abierta al cargar
    areas = list(areas)
    for a in areas:
        nombre = a.nombre or ''
        for prefijo in ('mantenimiento ', 'maintenance '):
            if nombre.lower().startswith(prefijo):
                nombre = nombre[len(prefijo):]
                break
        a.nombre_corto = nombre
    ids = [a.id for a in areas]
    try:
        area_sel = int(request.GET.get('area', ''))
    except ValueError:
        area_sel = None
    if area_sel not in ids:
        area_sel = next((a.id for a in areas if a.num_responsables), ids[0] if ids else None)

    page_obj = None
    if q:
        qs = CatalogoResponsable.objects.select_related('area').order_by('area__nombre', 'codigo')
        if not (request.user.is_superuser or (perfil and perfil.es_admin)):
            if perfil and perfil.areas_permitidas.exists():
                qs = qs.filter(area__in=perfil.areas_permitidas.all())
        qs = qs.filter(Q(responsable__icontains=q) | Q(codigo__icontains=q))
        paginator = Paginator(qs, 50)
        page_obj  = paginator.get_page(request.GET.get('page', 1))
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    return render(request, 'paros_app/responsables/catalogo_responsables.html', {
        'page_obj':           page_obj,
        'areas':              areas,
        'area_sel':           area_sel,
        'total_responsables': sum(a.num_responsables for a in areas),
        'q':                  q,
        'puede_gestionar':    es_admin or (perfil and perfil.gestionar_catalogos),
        'puede_agregar':      es_admin or (perfil and perfil.agregar_catalogo_resp),
        'puede_editar':       es_admin or (perfil and perfil.editar_catalogo_resp),
        'puede_eliminar':     es_admin or (perfil and perfil.eliminar_catalogo_resp),
    })


@login_required
@permiso_requerido('gestionar_catalogos')
@require_http_methods(["POST"])
def limpiar_responsables_area(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    CatalogoResponsable.objects.filter(area=area).delete()
    messages.success(request, aviso(_("Catálogo eliminado"), _("Responsables de {area}").format(area=area.nombre)))
    return redirect('paros:catalogo_responsables')


@login_required
@permiso_requerido('gestionar_catalogos')
def importar_responsables_por_area(request, area_id):
    """Servidor del modal "Importar responsables" (paso=verificar / paso=importar). Ver catalogos/importar.py."""
    return importar.atender(request, get_object_or_404(Area, id=area_id), IMPORTAR_RESPONSABLES)


@login_required
@permiso_requerido('gestionar_catalogos')
def plantilla_responsables(request):
    """Excel vacío con los 3 encabezados para importar responsables."""
    return importar.plantilla(IMPORTAR_RESPONSABLES, 'Plantilla_Responsables.xlsx')


@login_required
@permiso_requerido('eliminar_catalogo_resp')
@require_http_methods(["POST"])
def eliminar_responsable(request, responsable_id):
    resp = get_object_or_404(CatalogoResponsable, id=responsable_id)
    resp.delete()
    return redirect('paros:catalogo_responsables')


@login_required
@permiso_requerido('ver_catalogos')
def exportar_responsables(request, area_id):
    from openpyxl.styles import Alignment
    area  = get_object_or_404(Area, id=area_id)
    qs    = CatalogoResponsable.objects.filter(area=area).order_by('codigo')
    fname = f'Responsables_{area.nombre_es or area.nombre}.xlsx'.replace(" ", "_")
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Responsables'

    _estilo_cabecera(ws, ['Código', 'Responsable (ES)', 'Responsable (EN)'], [12, 28, 28])
    for r in qs:
        ws.append([r.codigo, r.responsable_es or r.responsable, r.responsable_en or ''])
        for cell in ws[ws.max_row]:
            cell.alignment = Alignment(horizontal='center', vertical='center')

    response = _excel_response(fname)
    wb.save(response)
    return response


@login_required
@permiso_requerido('agregar_catalogo_resp')
def agregar_responsables(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    if request.method == 'POST':
        codigo      = request.POST.get('codigo', '').strip()
        resp_es     = request.POST.get('responsable_es', '').strip()
        resp_en     = request.POST.get('responsable_en', '').strip()
        if not codigo or not resp_es:
            messages.error(request, aviso(_("Faltan datos"), _("El código y el responsable en español son obligatorios")))
        elif CatalogoResponsable.objects.filter(area=area, codigo=codigo).exists():
            messages.error(request, aviso(_("Código repetido"), _("Ya existe un responsable con el código '{codigo}' en esta área").format(codigo=codigo)))
        else:
            CatalogoResponsable.objects.create(
                area=area, codigo=codigo,
                responsable=resp_es,
                responsable_es=resp_es,
                responsable_en=resp_en,
            )
            messages.success(request, aviso(_("Responsable agregado"), _nombre_bilingue(resp_es, resp_en)))
    return redirect('paros:catalogo_responsables')

@login_required
@permiso_requerido('editar_catalogo_resp')
def editar_responsable(request, responsable_id):
    resp = get_object_or_404(CatalogoResponsable, id=responsable_id)
    if request.method == 'POST':
        codigo  = request.POST.get('codigo', '').strip()
        resp_es = request.POST.get('responsable_es', '').strip()
        resp_en = request.POST.get('responsable_en', '').strip()
        if not codigo or not resp_es:
            messages.error(request, aviso(_("Faltan datos"), _("El código y el responsable en español son obligatorios")))
        elif CatalogoResponsable.objects.filter(area=resp.area, codigo=codigo).exclude(id=resp.id).exists():
            messages.error(request, aviso(_("Código repetido"), _("Ya existe un responsable con el código '{codigo}'").format(codigo=codigo)))
        else:
            resp.codigo          = codigo
            resp.responsable     = resp_es
            resp.responsable_es  = resp_es
            resp.responsable_en  = resp_en
            resp.save()
            messages.success(request, aviso(_("Responsable actualizado"), _nombre_bilingue(resp_es, resp_en)))
    return redirect('paros:catalogo_responsables')