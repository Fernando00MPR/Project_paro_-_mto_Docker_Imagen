import openpyxl

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db.models import Count
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods
from django.utils.translation import gettext as _, gettext_lazy
from menu_app.avisos import aviso

from ...models import Area, CatalogoMolde, ConfiguracionMoldes
from ...views.utils import _excel_response, _estilo_cabecera
from login_app.permisos import permiso_requerido, get_perfil
from openpyxl.styles import Alignment
from . import importar


def _area_moldes():
    config = ConfiguracionMoldes.objects.select_related('area').first()
    return config.area if config else None


# ── Importar (modal de 3 pasos, ver catalogos/importar.py) ──
def _validar_molde(v, errores, avisos, marcas):
    if not v['nombre']:
        errores.append(_("Falta el nombre del molde."))
        marcas['nombre'] = 'err'


IMPORTAR_MOLDES = {
    'modelo': CatalogoMolde, 'campo_codigo': 'numero_molde', 'hoja': 'Moldes',
    'url_catalogo': 'paros:catalogo_moldes',
    'columnas': [
        {'campo': 'codigo', 'requerida': True, 'plantilla': 'Número de molde', 'etiqueta': gettext_lazy('Número de molde'),
         'alias': ['numero de molde', 'numero_molde', 'número', 'numero'], 'max': 30, 'ancho_excel': 18},
        {'campo': 'nombre', 'requerida': True, 'plantilla': 'Nombre de molde', 'etiqueta': gettext_lazy('Nombre de molde'),
         'alias': ['nombre_molde', 'nombre'], 'max': 300, 'ancho_excel': 48},
    ],
    'simples': {'nombre': ('nombre_molde', False)},
    'validar': _validar_molde,
}


@login_required
@permiso_requerido('ver_catalogos')
def catalogo_moldes_general(request):
    perfil   = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    area     = _area_moldes()

    areas = Area.objects.none()
    if area:
        permitido = es_admin or not (perfil and perfil.areas_permitidas.exists()) or perfil.areas_permitidas.filter(id=area.id).exists()
        if permitido:
            areas = Area.objects.filter(id=area.id).prefetch_related('catalogo_moldes').annotate(num_moldes=Count('catalogo_moldes'))
    areas = list(areas)

    return render(request, 'paros_app/moldes/catalogo_moldes.html', {
        'areas':            areas,
        'area_configurada': area,
        'area_sel':         areas[0].id if areas else None,
        'total_moldes':     areas[0].num_moldes if areas else 0,
        'puede_gestionar':  es_admin or (perfil and perfil.gestionar_catalogos),
        'puede_agregar':    es_admin or (perfil and perfil.agregar_catalogo_molde),
        'puede_editar':     es_admin or (perfil and perfil.editar_catalogo_molde),
        'puede_eliminar':   es_admin or (perfil and perfil.eliminar_catalogo_molde),
    })


@login_required
@permiso_requerido('gestionar_catalogos')
@require_http_methods(["POST"])
def limpiar_moldes_area(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    CatalogoMolde.objects.filter(area=area).delete()
    messages.success(request, aviso(_("Catálogo eliminado"), _("Moldes de {area}").format(area=area.nombre)))
    return redirect('paros:catalogo_moldes')


@login_required
@permiso_requerido('gestionar_catalogos')
def importar_moldes(request):
    """Servidor del modal "Importar moldes" sobre el área configurada (paso=verificar / paso=importar)."""
    area = _area_moldes()
    if area is None:
        return redirect('paros:catalogo_moldes')
    return importar.atender(request, area, IMPORTAR_MOLDES)


@login_required
@permiso_requerido('gestionar_catalogos')
def descargar_plantilla_moldes(request):
    """Excel vacío con los 2 encabezados para importar moldes."""
    return importar.plantilla(IMPORTAR_MOLDES, 'Plantilla_Moldes.xlsx')


@login_required
@permiso_requerido('eliminar_catalogo_molde')
@require_http_methods(["POST"])
def eliminar_molde(request, molde_id):
    molde = get_object_or_404(CatalogoMolde, id=molde_id)
    molde.delete()
    return redirect('paros:catalogo_moldes')


@login_required
@permiso_requerido('ver_catalogos')
def exportar_moldes(request, area_id=None):
    area = get_object_or_404(Area, id=area_id) if area_id else _area_moldes()
    qs   = CatalogoMolde.objects.filter(area=area).order_by('numero_molde') if area else CatalogoMolde.objects.none()

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Moldes'
    fname = f'Moldes_{area.nombre_es or area.nombre}.xlsx'.replace(" ", "_") if area else 'Moldes.xlsx'
    _estilo_cabecera(ws, ['Número de molde', 'Nombre de molde'], [16, 40])
    for m in qs:
        ws.append([m.numero_molde, m.nombre_molde])
        for cell in ws[ws.max_row]:
            cell.alignment = Alignment(horizontal='center', vertical='center')

    response = _excel_response(fname)
    wb.save(response)
    return response


@login_required
@permiso_requerido('agregar_catalogo_molde')
def agregar_moldes(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    if request.method == 'POST':
        numero       = request.POST.get('numero_molde', '').strip()
        nombre_molde = request.POST.get('nombre_molde', '').strip()
        if not numero or not nombre_molde:
            messages.error(request, aviso(_("Faltan datos"), _("El número y el nombre del molde son obligatorios")))
        elif CatalogoMolde.objects.filter(area=area, numero_molde=numero).exists():
            messages.error(request, aviso(_("Número repetido"), _("Ya existe un molde con el número '{numero}' en esta área").format(numero=numero)))
        else:
            CatalogoMolde.objects.create(area=area, numero_molde=numero, nombre_molde=nombre_molde)
            messages.success(request, aviso(_("Molde agregado"), nombre_molde))
    return redirect('paros:catalogo_moldes')


@login_required
@permiso_requerido('editar_catalogo_molde')
def editar_molde(request, molde_id):
    molde = get_object_or_404(CatalogoMolde, id=molde_id)
    if request.method == 'POST':
        numero       = request.POST.get('numero_molde', '').strip()
        nombre_molde = request.POST.get('nombre_molde', '').strip()
        if not numero or not nombre_molde:
            messages.error(request, aviso(_("Faltan datos"), _("El número y el nombre del molde son obligatorios")))
        elif CatalogoMolde.objects.filter(area=molde.area, numero_molde=numero).exclude(id=molde.id).exists():
            messages.error(request, aviso(_("Número repetido"), _("Ya existe un molde con el número '{numero}'").format(numero=numero)))
        else:
            molde.numero_molde = numero
            molde.nombre_molde = nombre_molde
            molde.save()
            messages.success(request, aviso(_("Molde actualizado"), nombre_molde))
    return redirect('paros:catalogo_moldes')
