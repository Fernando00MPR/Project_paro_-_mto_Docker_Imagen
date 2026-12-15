import unicodedata
from collections import Counter
from copy import copy
from pathlib import Path
import openpyxl

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.paginator import Paginator
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods
from django.utils.translation import gettext as _, gettext_lazy, ngettext
from menu_app.avisos import aviso

from ...models import Area, CatalogoEquipo
from ...views.utils import _excel_response, _estilo_cabecera, _nombre_bilingue
from login_app.permisos import permiso_requerido, get_perfil
from openpyxl.styles import Alignment, Border, Side
from openpyxl.drawing.image import Image as ImagenExcel
from openpyxl.drawing.spreadsheet_drawing import AnchorMarker, OneCellAnchor
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.utils.units import pixels_to_EMU
from . import importar

# Formato "Equipo Crítico" (MTM-MX-005) que se llena al exportar con el botón del área
FORMATO_EQUIPO_CRITICO = Path(__file__).resolve().parents[2] / 'static' / 'paros_app' / 'MTM-MX-005.xlsx'
# Etiqueta "MTM-MX-005 / Versión: 00" que va en la esquina superior izquierda (A1)
ETIQUETA_VERSION = FORMATO_EQUIPO_CRITICO.with_name('Version.png')

def _leer_criticidad(valor):
    """Criticidad escrita en un Excel/CSV → 'critico' / 'no_critico'. Acepta español o inglés, con o sin acento
    ("Crítico", "No critico", "Critical", "Non-critical", "Sí", "No"). Vacío → '' (no se cambia la que ya tenga
    el equipo; uno nuevo queda "No crítico"). Lo que no se reconoce → None (error en esa fila)."""
    texto = unicodedata.normalize('NFKD', str(valor or ''))
    texto = ''.join(c for c in texto if not unicodedata.combining(c)).lower().replace('-', ' ').replace('_', ' ')
    texto = ' '.join(texto.split())
    if not texto:
        return ''
    if texto in ('critico', 'critical', 'si', 'yes'):
        return 'critico'
    if texto in ('no critico', 'non critical', 'not critical', 'no'):
        return 'no_critico'
    return None


# ── Importar (modal de 3 pasos, ver catalogos/importar.py) ──
def _validar_equipo(v, errores, avisos, marcas):
    if not v['equipo_es']:
        errores.append(_("Falta el nombre del equipo en español."))
        marcas['equipo_es'] = 'err'
    if v['equipo_es'] and 'equipo_en' in v and not v['equipo_en']:
        avisos.append(_("Equipment (inglés) vacío: en inglés se mostrará el texto en español."))
        marcas['equipo_en'] = 'warn'
    if v.get('sub_es') and 'sub_en' in v and not v['sub_en']:
        avisos.append(_("Sub area (inglés) vacía: en inglés se mostrará la sub área en español."))
        marcas['sub_en'] = 'warn'
    if 'criticidad' in v:
        clave = _leer_criticidad(v['criticidad'])
        if clave is None:
            errores.append(_("Criticidad «{valor}» no válida. Usa «Crítico» o «No crítico».").format(valor=v['criticidad']))
            marcas['criticidad'] = 'err'
        else:
            v['criticidad'] = clave          # critico / no_critico, o '' (vacía: no cambia la del equipo)


def _extra_equipos(filas):
    """Resumen del paso 1: cuántos críticos y cuántas sub áreas distintas trae el archivo."""
    validas = [f['valores'] for f in filas if f['estado'] != 'err']
    c = sum(1 for v in validas if v.get('criticidad') == 'critico')
    s = len({v['sub_es'].lower() for v in validas if v.get('sub_es')})
    l = len({v['linea'].lower() for v in validas if v.get('linea')})
    return (ngettext("{n} crítico", "{n} críticos", c).format(n=c) + ' · '
            + ngettext("{n} sub área", "{n} sub áreas", s).format(n=s) + ' · '
            + ngettext("{n} línea", "{n} líneas", l).format(n=l))



IMPORTAR_EQUIPOS = {
    'modelo': CatalogoEquipo, 'campo_codigo': 'codigo', 'hoja': 'Equipos',
    'url_catalogo': 'paros:catalogo_equipos',
    # "plantilla" es el encabezado del Excel de la plantilla; "alias" acepta también los del Excel de Exportar
    'columnas': [
        {'campo': 'codigo',     'requerida': True, 'plantilla': 'Código', 'etiqueta': gettext_lazy('Código'),
         'alias': ['codigo'], 'max': 30, 'ancho_excel': 14},
        {'campo': 'equipo_es',  'requerida': True, 'plantilla': 'Equipo (español)', 'etiqueta': gettext_lazy('Equipo (español)'),
         'alias': ['equipo_es', 'equipo (es)', 'equipo'], 'max': 100, 'ancho_excel': 38},
        {'campo': 'equipo_en',  'plantilla': 'Equipment (inglés)', 'etiqueta': gettext_lazy('Equipment (inglés)'),
         'alias': ['equipment (ingles)', 'equipo_en', 'equipo (en)', 'equipment (en)'], 'max': 100, 'ancho_excel': 38},
        {'campo': 'sub_es',     'plantilla': 'Sub área (español)', 'etiqueta': gettext_lazy('Sub área (español)'),
         'alias': ['sub_area_es', 'sub área (es)', 'sub area (es)', 'sub area es', 'sub_area', 'sub área'], 'max': 50, 'ancho_excel': 24},
        {'campo': 'sub_en',     'plantilla': 'Sub area (inglés)', 'etiqueta': gettext_lazy('Sub area (inglés)'),
         'alias': ['sub area (ingles)', 'sub_area_en', 'sub área (en)', 'sub area (en)', 'sub area en'], 'max': 50, 'ancho_excel': 24},
        {'campo': 'linea',      'plantilla': 'Línea',             'etiqueta': gettext_lazy('Línea'),
         'alias': ['linea', 'line'], 'max': 50, 'ancho_excel': 18},
        {'campo': 'criticidad', 'plantilla': 'Criticidad', 'etiqueta': gettext_lazy('Criticidad'),
         'alias': ['criticality'], 'ancho_excel': 16},
    ],
    'traducidos': {'equipo': ('equipo_es', 'equipo_en'), 'sub_area': ('sub_es', 'sub_en')},
    'simples':    {'criticidad': ('criticidad', True),     # vacía: no cambia la del equipo (uno nuevo queda "No crítico")
                   'linea':      ('linea', False)},        # vacía: el equipo queda sin línea (como en el archivo)
    'validar':    _validar_equipo,
    'extra':      _extra_equipos,
}


@login_required
@permiso_requerido('ver_catalogos')
def catalogo_equipos_general(request):
    perfil = get_perfil(request.user)
    q     = request.GET.get('q', '').strip()
    areas = Area.objects.prefetch_related('catalogo_equipos').annotate(
        num_equipos=Count('catalogo_equipos'),
        num_criticos=Count('catalogo_equipos', 
        filter=Q(catalogo_equipos__criticidad='critico')),
    )
    if not (request.user.is_superuser or (perfil and perfil.es_admin)):
        if perfil and perfil.areas_permitidas.exists():
            areas = areas.filter(id__in=perfil.areas_permitidas.all())
        else:
            areas = areas.none()

    # Escritorio: nombre corto en la lista de áreas ("Mantenimiento AWH" → "AWH") y área abierta al cargar
    areas = list(areas)
    for a in areas:
        nombre = a.nombre or ''
        for prefijo in ('mantenimiento ', 'maintenance '):
            if nombre.lower().startswith(prefijo):
                nombre = nombre[len(prefijo):]
                break
        a.nombre_corto = nombre
        # Sub áreas del área con su número de equipos, para el filtro (usa los equipos del prefetch: sin consultas extra)
        conteo = Counter(eq.sub_area for eq in a.catalogo_equipos.all() if eq.sub_area)
        a.sub_areas = sorted(conteo.items(), key=lambda x: x[0].lower())
        
        # Líneas del área con su número de equipos (filtro "Línea"; también del prefetch)
        conteo_l = Counter(eq.linea for eq in a.catalogo_equipos.all() if eq.linea)
        a.lineas = sorted(conteo_l.items(), key=lambda x: x[0].lower())
    ids = [a.id for a in areas]
    try:
        area_sel = int(request.GET.get('area', ''))
    except ValueError:
        area_sel = None
    if area_sel not in ids:
        area_sel = next((a.id for a in areas if a.num_equipos), ids[0] if ids else None)

    page_obj = None

    if q:
        qs = CatalogoEquipo.objects.select_related('area').order_by('area__nombre', 'codigo')
        if not (request.user.is_superuser or (perfil and perfil.es_admin)):
            if perfil and perfil.areas_permitidas.exists():
                qs = qs.filter(area__in=perfil.areas_permitidas.all())
        qs = qs.filter(Q(equipo__icontains=q) | Q(codigo__icontains=q))
        paginator = Paginator(qs, 50)
        page_obj  = paginator.get_page(request.GET.get('page', 1))
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)
    return render(request, 'paros_app/equipos/catalogo_equipos.html', {
        'page_obj':        page_obj,
        'areas':           areas,
        'q':               q,
        'area_sel':        area_sel,
        'total_equipos':   sum(a.num_equipos for a in areas),
        'puede_gestionar': es_admin or (perfil and perfil.gestionar_catalogos),
        'puede_agregar':   es_admin or (perfil and perfil.agregar_catalogo_equipo),
        'puede_editar':    es_admin or (perfil and perfil.editar_catalogo_equipo),
        'puede_eliminar':  es_admin or (perfil and perfil.eliminar_catalogo_equipo),
    })


@login_required
@permiso_requerido('gestionar_catalogos')
@require_http_methods(["POST"])
def limpiar_equipos_area(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    CatalogoEquipo.objects.filter(area=area).delete()
    messages.success(request, aviso(_("Catálogo eliminado"), _("Equipos de {area}").format(area=area.nombre)))
    return redirect('paros:catalogo_equipos')


@login_required
@permiso_requerido('gestionar_catalogos')
def importar_equipos_por_area(request, area_id):
    """Servidor del modal "Importar equipos" (paso=verificar / paso=importar). Ver catalogos/importar.py."""
    return importar.atender(request, get_object_or_404(Area, id=area_id), IMPORTAR_EQUIPOS)


@login_required
@permiso_requerido('gestionar_catalogos')
def plantilla_equipos(request):
    """Excel vacío con los 7 encabezados para importar equipos."""
    return importar.plantilla(IMPORTAR_EQUIPOS, 'Plantilla_Equipos.xlsx')


@login_required
@permiso_requerido('eliminar_catalogo_equipo')
@require_http_methods(["POST"])
def eliminar_equipo(request, equipo_id):
    equipo = get_object_or_404(CatalogoEquipo, id=equipo_id)
    equipo.delete()
    return redirect('paros:catalogo_equipos')


@login_required
@permiso_requerido('ver_catalogos')
def exportar_equipos(request, area_id):
    area  = get_object_or_404(Area, id=area_id)
    qs    = CatalogoEquipo.objects.filter(area=area).order_by('codigo')
    fname = f'Equipos_{area.nombre_es or area.nombre}.xlsx'.replace(" ", "_")
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Equipos'

    _estilo_cabecera(ws, ['Código', 'Equipo (ES)', 'Equipo (EN)', 'Sub área (ES)', 'Sub área (EN)', 'Línea', 'Criticidad'], [14, 38, 38, 20, 20, 16, 14])
    for eq in qs:
        ws.append([eq.codigo, eq.equipo_es or eq.equipo, eq.equipo_en or '', eq.sub_area_es or '', eq.sub_area_en or '', eq.linea, eq.get_criticidad_display()])
        for cell in ws[ws.max_row]:
            cell.alignment = Alignment(horizontal='center', vertical='center')

    response = _excel_response(fname)
    wb.save(response)
    return response


@login_required
@permiso_requerido('ver_catalogos')
def exportar_equipos_formato(request, area_id):
    """Equipos del área en el formato MTM-MX-005: el área en B3 y una fila por equipo desde la 5.
    Crítico → 2 en Crítico (E) y No crítico vacía; No crítico → 0 en No crítico (F) y Crítico vacía.
    El formato muestra los números como íconos: 0 ✗, 1 !, 2 ✓."""
    area    = get_object_or_404(Area, id=area_id)
    equipos = CatalogoEquipo.objects.filter(area=area).order_by('codigo')
    wb = openpyxl.load_workbook(FORMATO_EQUIPO_CRITICO)
    ws = wb.worksheets[0]
    ws['B3'] = area.nombre_es or area.nombre

    # Borde superior en la fila 3 (A–F): separa el título del renglón del área.
    # Se conservan los otros lados que ya tenga cada celda.
    for celda in ws[3][:6]:
        b = celda.border
        celda.border = Border(left=b.left, right=b.right, bottom=b.bottom, top=Side(style='thick', color='000000'))

    # Etiqueta de código y versión en la esquina superior izquierda
    etiqueta = ImagenExcel(ETIQUETA_VERSION)
    # Anclada a la esquina superior izquierda de A1 (col 0, fila 0), reducida con "escala".
    # despl_x / despl_y: separación del borde en píxeles (derecha / abajo).
    despl_x, despl_y = 15, 0
    escala = 0.6
    etiqueta.width  = round(etiqueta.width  * escala)
    etiqueta.height = round(etiqueta.height * escala)
    etiqueta.anchor = OneCellAnchor(
        _from=AnchorMarker(col=0, colOff=pixels_to_EMU(despl_x), row=0, rowOff=pixels_to_EMU(despl_y)),
        ext=XDRPositiveSize2D(pixels_to_EMU(etiqueta.width), pixels_to_EMU(etiqueta.height)),
    )
    ws.add_image(etiqueta)

    # El formato trae las filas con estilo hasta la 499; si hay más equipos se copia el estilo de la fila 5
    estilo_fila = [copy(c._style) for c in ws[5]]
    for n, eq in enumerate(equipos, start=1):
        fila = 4 + n
        valores = [n, eq.codigo, eq.equipo_es or eq.equipo, eq.sub_area_es or '',
                2 if eq.criticidad == 'critico' else None,
                0 if eq.criticidad == 'no_critico' else None]
        for col, valor in enumerate(valores, start=1):
            celda = ws.cell(row=fila, column=col, value=valor)
            if fila > 499:
                celda._style = copy(estilo_fila[col - 1])

            # Crítico (E) y No crítico (F): ícono centrado en la celda
            if col >= 5:
                celda.alignment = Alignment(horizontal='center', vertical='center')

    response = _excel_response(f'MTM-MX-005_{area.nombre_es or area.nombre}.xlsx'.replace(' ', '_'))
    wb.save(response)
    return response


@login_required
@permiso_requerido('agregar_catalogo_equipo')
def agregar_equipos(request, area_id):
    area = get_object_or_404(Area, id=area_id)
    if request.method == 'POST':
        codigo      = request.POST.get('codigo', '').strip()
        equipo_es   = request.POST.get('equipo_es', '').strip()
        equipo_en   = request.POST.get('equipo_en', '').strip()
        sub_area_es = request.POST.get('sub_area_es', '').strip()
        sub_area_en = request.POST.get('sub_area_en', '').strip()
        linea       = request.POST.get('linea', '').strip()[:50]

        criticidad  = request.POST.get('criticidad', '')
        if criticidad not in ('critico', 'no_critico'):
            criticidad = 'no_critico'

        if not codigo or not equipo_es:
            messages.error(request, aviso(_("Faltan datos"), _("El código y el equipo en español son obligatorios")))
        elif CatalogoEquipo.objects.filter(area=area, codigo=codigo).exists():
            messages.error(request, aviso(_("Código repetido"), _("Ya existe un equipo con el código '{codigo}' en esta área").format(codigo=codigo)))
        else:
            CatalogoEquipo.objects.create(
                area=area, 
                codigo=codigo,
                equipo=equipo_es, 
                equipo_es=equipo_es, 
                equipo_en=equipo_en,
                sub_area=sub_area_es, 
                sub_area_es=sub_area_es, 
                sub_area_en=sub_area_en,
                linea=linea,
                criticidad=criticidad,
            )
            messages.success(request, aviso(_("Equipo agregado"), _nombre_bilingue(equipo_es, equipo_en)))
    return redirect('paros:catalogo_equipos')


@login_required
@permiso_requerido('editar_catalogo_equipo')
def editar_equipo(request, equipo_id):
    equipo = get_object_or_404(CatalogoEquipo, id=equipo_id)
    if request.method == 'POST':
        codigo      = request.POST.get('codigo', '').strip()
        equipo_es   = request.POST.get('equipo_es', '').strip()
        equipo_en   = request.POST.get('equipo_en', '').strip()
        sub_area_es = request.POST.get('sub_area_es', '').strip()
        sub_area_en = request.POST.get('sub_area_en', '').strip()
        linea       = request.POST.get('linea', '').strip()[:50]

        criticidad  = request.POST.get('criticidad', '')
        if criticidad not in ('critico', 'no_critico'):
            criticidad = equipo.criticidad

        if not codigo or not equipo_es:
            messages.error(request, aviso(_("Faltan datos"), _("El código y el equipo en español son obligatorios")))
        elif CatalogoEquipo.objects.filter(area=equipo.area, codigo=codigo).exclude(id=equipo.id).exists():
            messages.error(request, aviso(_("Código repetido"), _("Ya existe un equipo con el código '{codigo}'").format(codigo=codigo)))
        else:
            equipo.codigo      = codigo
            equipo.equipo      = equipo_es
            equipo.equipo_es   = equipo_es
            equipo.equipo_en   = equipo_en
            equipo.sub_area    = sub_area_es
            equipo.sub_area_es = sub_area_es
            equipo.sub_area_en = sub_area_en
            equipo.linea       = linea
            equipo.criticidad  = criticidad
            equipo.save()
            messages.success(request, aviso(_("Equipo actualizado"), _nombre_bilingue(equipo_es, equipo_en)))
    return redirect('paros:catalogo_equipos')