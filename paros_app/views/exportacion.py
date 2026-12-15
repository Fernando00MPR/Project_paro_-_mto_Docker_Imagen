import csv
import json
import io
import unicodedata
import openpyxl
from collections import defaultdict
from datetime import date
from openpyxl.styles import Font, PatternFill, Alignment

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.http import HttpResponse, HttpResponseForbidden
from django.shortcuts import redirect, render
from django.utils import translation
from django.utils.translation import gettext as _, gettext_lazy, ngettext
from menu_app.avisos import aviso

from ..models import Area, Paro
from login_app.permisos import get_perfil
from .utils import _aplicar_filtros, _parse_fecha, _estilo_cabecera, _nombre_bilingue
from .paros import _areas_visibles, LIMITE_GRUPO
import logging

logger = logging.getLogger(__name__)

# ── Exportar paros (Excel y CSV comparten filtros, columnas y filas) ──────────
# El archivo sale en el idioma del selector: cabeceras, área, falla, responsable, equipo, turno y estatus.
# Las columnas se manejan por clave; la cabecera traducida se pone al escribir el archivo.
COLUMNAS_EXPORTAR = ['area', 'fecha', 'sem', 'turno', 'falla', 'responsable', 'equipo', 'hora', 'tiempo', 'estatus', 'comentarios']
CABECERAS_EXPORTAR = {
    'area':        gettext_lazy('Área'),
    'fecha':       gettext_lazy('Fecha'),
    'sem':         gettext_lazy('Sem.'),
    'turno':       gettext_lazy('Turno'),
    'falla':       gettext_lazy('Falla'),
    'responsable': gettext_lazy('Responsable'),
    'equipo':      gettext_lazy('Equipo'),
    'hora':        gettext_lazy('Hora'),
    'tiempo':      gettext_lazy('Tiempo (min)'),
    'estatus':     gettext_lazy('Estatus'),
    'comentarios': gettext_lazy('Comentarios'),
}

# Columna opcional de la tabla de escritorio → columnas del archivo que se quitan si está oculta
COLUMNAS_OCULTABLES = {
    'turno':       ('turno',),
    'equipo':      ('equipo', 'responsable'),      # la columna "Equipo · Área" muestra los dos
    'hora':        ('hora',),
    'comentarios': ('comentarios',),
}

# Mismas palabras que reconoce el importador (en español y en inglés), así el archivo se puede volver a importar
ESTATUS_EXPORTAR = {'rojo': gettext_lazy('Sin revisar'), 'amarillo': gettext_lazy('Pendiente'), 'verde': gettext_lazy('Revisado')}


def _cabeceras(columnas):
    """Cabeceras del archivo en el idioma activo."""
    return [str(CABECERAS_EXPORTAR[c]) for c in columnas]


def _datos_exportar(request):
    """Paros, columnas y nombre de archivo (sin extensión); None si no tiene permiso.
    Respeta los filtros de la URL y las áreas que el usuario puede ver. Desde la selección de varios
    paros (escritorio) llegan además ?ids=1,2,3 (solo los marcados) y ?ocultar=turno,hora (columnas ocultas)."""
    perfil = get_perfil(request.user)
    if not (request.user.is_superuser or (perfil and (perfil.es_admin or perfil.exportar_paros))):
        return None

    get_params = request.GET.copy()
    hoy = date.today().strftime('%Y-%m-%d')
    if not get_params.get('fecha_desde'):
        get_params['fecha_desde'] = hoy
    if not get_params.get('fecha_hasta'):
        get_params['fecha_hasta'] = hoy

    visibles = _areas_visibles(request.user, perfil)
    paros_qs = Paro.objects.select_related('area').all()
    if visibles is not None:
        paros_qs = paros_qs.filter(area__in=visibles)
    paros_qs = _aplicar_filtros(paros_qs, get_params)

    ids = [int(i) for i in request.GET.get('ids', '').split(',') if i.isdigit()]
    if ids:
        paros_qs = paros_qs.filter(id__in=ids[:LIMITE_GRUPO])

    nombre  = _('Paros_Todas_Las_Areas')
    area_id = request.GET.get('area_id', '')
    if area_id.isdigit():
        paros_qs = paros_qs.filter(area_id=area_id)
        area     = Area.objects.filter(id=area_id).first()
        if area:
            nombre_area = _nombre_bilingue(area.nombre_es, area.nombre_en) or area.nombre
            nombre = f"{_('Paros')}_{nombre_area.replace(' ', '_')}"
        else:
            nombre = _('Paros')

    quitar = set()
    for col in request.GET.get('ocultar', '').split(','):
        quitar.update(COLUMNAS_OCULTABLES.get(col, ()))
    return paros_qs, [c for c in COLUMNAS_EXPORTAR if c not in quitar], nombre


def _fila_exportar(p, columnas):
    """Valores de un paro en el idioma activo; si falta la traducción al inglés, sale el texto en español."""
    valores = {
        'area':        _nombre_bilingue(p.area.nombre_es, p.area.nombre_en) or p.area.nombre,
        'fecha':       p.fecha.strftime('%d/%m/%Y'),
        'sem':         p.fecha.isocalendar()[1],
        'turno':       p.get_turno_display(),
        'falla':       _nombre_bilingue(p.falla_es, p.falla_en) or p.falla,
        'responsable': _nombre_bilingue(p.responsable_es, p.responsable_en) or p.responsable,
        'equipo':      _nombre_bilingue(p.equipo_es, p.equipo_en) or p.equipo,
        'hora':        p.hora.strftime('%H:%M'),
        'tiempo':      p.tiempo_minutos,
        'estatus':     str(ESTATUS_EXPORTAR.get(p.estatus, p.estatus)),
        'comentarios': p.comentarios or '',
    }
    return [valores[c] for c in columnas]


@login_required
def exportar_csv(request):
    datos = _datos_exportar(request)
    if datos is None:
        return HttpResponseForbidden(_('Sin permiso para exportar.'))
    paros_qs, columnas, nombre = datos

    response = HttpResponse(content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = f'attachment; filename="{nombre}.csv"'
    response.write('\ufeff')
    writer = csv.writer(response)
    writer.writerow(_cabeceras(columnas))
    for p in paros_qs:
        writer.writerow(_fila_exportar(p, columnas))
    return response


@login_required
def exportar_excel(request):
    datos = _datos_exportar(request)
    if datos is None:
        return HttpResponseForbidden(_('Sin permiso para exportar.'))
    paros_qs, columnas, nombre = datos
    cabeceras = _cabeceras(columnas)
    filename = f'{nombre}.xlsx'

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = _('Paros')
    ws.append(cabeceras)

    header_fill = PatternFill('solid', fgColor='4F46E5')
    header_font = Font(bold=True, color='FFFFFF')
    center = Alignment(horizontal='center', vertical='center')
    for col in range(1, len(cabeceras) + 1):
        cell = ws.cell(row=1, column=col)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center

    for p in paros_qs:
        ws.append(_fila_exportar(p, columnas))

    col_fecha = columnas.index('fecha') + 1
    for row in ws.iter_rows(min_row=2, max_row=ws.max_row):
        for cell in row:
            cell.alignment = center
            if cell.column == col_fecha:
                cell.number_format = '@'

    for col in ws.columns:
        max_len = 0
        col_letter = openpyxl.utils.get_column_letter(col[0].column)
        for cell in col:
            try:
                val = str(cell.value) if cell.value is not None else ''
                if len(val) > max_len:
                    max_len = len(val)
            except Exception:
                pass
        ws.column_dimensions[col_letter].width = min(max_len + 4, 60)

    response = HttpResponse(content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    wb.save(response)
    return response


@login_required
def descargar_plantilla_paros(request):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Paros'
    _estilo_cabecera(
        ws,
        ['Área', 'Fecha', 'Sem.', 'Turno', 'Falla', 'Responsable', 'Equipo', 'Hora', 'Tiempo (min)', 'Estatus', 'Comentarios'],
        [22, 14, 6, 10, 22, 18, 18, 8, 13, 12, 30],
    )
    filas = [
        ['Mantenimiento AWH', '06/04/2026', 15, 'Turno 1', 'Falla eléctrica', 'Mantenimiento', 'Compresor 1', '20:48', 4, 'Revisado', ''],
        ['Mantenimiento AWH', '07/04/2026', 15, 'Turno 2', 'Falla mecánica',  'Mantenimiento', 'Compresor 2', '08:15', 12, 'Sin revisar', 'Requiere seguimiento'],
    ]
    for fila in filas:
        ws.append(fila)
        for cell in ws[ws.max_row]:
            cell.alignment = Alignment(horizontal='center', vertical='center')

    # Columna "Fecha" (B) forzada a formato Texto: así Excel nunca la
    # reinterpreta ni la reescribe como mm/dd/aaaa, aunque el usuario
    # agregue más filas después de las de ejemplo.
    for row in range(2, 500):
        ws.cell(row=row, column=2).number_format = '@'

    response = HttpResponse(content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    response['Content-Disposition'] = 'attachment; filename="Plantilla_Paros.xlsx"'
    wb.save(response)
    return response


@login_required
def importar_paros(request):
    from datetime import datetime as dt
    perfil = get_perfil(request.user)
    es_admin = request.user.is_superuser or (perfil and perfil.es_admin)

    if not (es_admin or (perfil and perfil.importar_paros)):
        messages.error(request, aviso(_("Sin permiso"), _("No tienes permiso para importar paros")))
        return redirect('paros:lista_paros')

    COLUMNAS = ['Área', 'Fecha', 'Sem.', 'Turno', 'Falla', 'Responsable', 'Equipo', 'Hora', 'Tiempo (min)', 'Estatus', 'Comentarios']

    # Archivo exportado con el selector en English: sus cabeceras ("Date", "Fault"…) se leen como las de la plantilla.
    with translation.override('en'):
        ALIAS_EN = {_(c): c for c in COLUMNAS}

    ESTATUS_MAP = {
        'sin revisar': 'rojo', 'pendiente': 'amarillo', 'revisado': 'verde',
        'not reviewed': 'rojo', 'pending': 'amarillo', 'reviewed': 'verde',
    }

    TURNO_MAP = {'turno 1': 1, 'turno 2': 2, 'shift 1': 1, 'shift 2': 2, '1': 1, '2': 2}

    errores = []
    resumen = None
    filas_permitidas = []
    filas_rechazadas = []
    pendiente_confirmacion = False
    datos_sesion = None

    area_id_param = request.GET.get('area_id') or request.POST.get('area_id_param')
    try:
        area_id_param = int(area_id_param) if area_id_param else None
    except (ValueError, TypeError):
        area_id_param = None

    if es_admin:
        if area_id_param:
            areas_permitidas_ids = {area_id_param}
        else:
            areas_permitidas_ids = None
    else:
        user_areas = set(perfil.areas_permitidas.values_list('id', flat=True))
        if area_id_param:
            if area_id_param in user_areas:
                areas_permitidas_ids = {area_id_param}
            else:
                areas_permitidas_ids = set()
        else:
            areas_permitidas_ids = user_areas if user_areas else set()
    def _sin_acentos(s):
        return ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn')

    _areas_map = {}
    for _a in Area.objects.all():
        for _n in filter(None, [_a.nombre, getattr(_a, 'nombre_es', None), getattr(_a, 'nombre_en', None)]):
            _areas_map[_n.lower()] = _a
            _areas_map[_sin_acentos(_n).lower()] = _a


    def _crear_paros(filas_list):
        from ..models import CatalogoFalla, CatalogoEquipo, CatalogoResponsable

        def _por_nombre(objetos, campo):
            """{área: {nombre en minúsculas: registro}} con el nombre en español y en inglés, porque el archivo puede
            venir exportado en cualquiera de los dos idiomas. Si un nombre choca, gana el español."""
            mapa = defaultdict(dict)
            for sufijo in ('es', 'en'):
                for obj in objetos:
                    nombre = getattr(obj, f'{campo}_{sufijo}')
                    if nombre:
                        mapa[obj.area_id].setdefault(nombre.lower(), obj)
            return mapa

        fallas_map       = _por_nombre(list(CatalogoFalla.objects.all()), 'nombre')
        equipos_map      = _por_nombre(list(CatalogoEquipo.objects.all()), 'equipo')
        responsables_map = _por_nombre(list(CatalogoResponsable.objects.all()), 'responsable')
        
        importados = 0
        fallidos = 0
        detalles = []
        for i, f in enumerate(filas_list, start=2):
            try:
                area_obj = _areas_map.get((f['area'] or '').lower()) or \
                           _areas_map.get(_sin_acentos(f['area'] or '').lower())
                if area_obj is None:
                    logger.error("Fila %d: área '%s' no encontrada", i, f['area'])
                    fallidos += 1
                    detalles.append(f"Fila {i}: área '{f['area']}' no encontrada")
                    continue

                if areas_permitidas_ids is not None and area_obj.id not in areas_permitidas_ids:
                    continue

                falla_obj       = fallas_map[area_obj.id].get((f['falla'] or '').lower())
                equipo_obj      = equipos_map[area_obj.id].get((f['equipo'] or '').lower())
                responsable_obj = responsables_map[area_obj.id].get((f['responsable'] or '').lower())

                Paro.objects.create(
                    area=            area_obj,
                    fecha=           _parse_fecha(f['fecha']),
                    turno=           f['turno'],
                    falla=           f['falla'],
                    falla_es=        falla_obj.nombre_es  if falla_obj else f['falla'],
                    falla_en=        falla_obj.nombre_en  if falla_obj else f['falla'],
                    responsable=     f['responsable'],
                    responsable_es=  responsable_obj.responsable_es if responsable_obj else f['responsable'],
                    responsable_en=  responsable_obj.responsable_en if responsable_obj else f['responsable'],
                    equipo=          f['equipo'],
                    equipo_es=       equipo_obj.equipo_es if equipo_obj else f['equipo'],
                    equipo_en=       equipo_obj.equipo_en if equipo_obj else f['equipo'],
                    hora=            dt.strptime(f['hora'], '%H:%M').time(),
                    tiempo_minutos=  int(f['tiempo']),
                    estatus=         f['estatus'],
                    comentarios=     f.get('comentarios', ''),
                )
                importados += 1
            except Exception as e:
                logger.error("Fila %d no importada: %s | datos: %s", i, e, f)
                fallidos += 1        # ← contar el fallo
                detalles.append(f"Fila {i}: {e}")
        return importados, fallidos, detalles  # ← devolver tupla

    if request.method == 'POST':
        accion = request.POST.get('accion', '')

        if accion == 'importar_permitidas':
            filas_json = request.POST.get('filas_permitidas', '[]')
            filas = json.loads(filas_json)
            importados, fallidos, detalles = _crear_paros(filas)
            if fallidos:
                detalle_txt = ' '.join(detalles[:5]) + (f' (+{len(detalles) - 5} más)' if len(detalles) > 5 else '')
                messages.warning(request, aviso(_("Importación incompleta"), _("{importados} importados · {fallidos} con error · {detalle}").format(importados=importados, fallidos=fallidos, detalle=detalle_txt)))
            else:
                messages.success(request, aviso(_("Paros importados"), ngettext("{n} paro importado", "{n} paros importados", importados).format(n=importados)))
            if area_id_param:
                return redirect('paros:lista_paros_por_area', area_id=area_id_param)
            return redirect('paros:lista_paros')

        archivo = request.FILES.get('archivo')
        if not archivo:
            errores.append("Selecciona un archivo Excel o CSV.")
        else:
            nombre = archivo.name.lower()
            filas_raw = []
            try:
                if nombre.endswith(('.xlsx', '.xls')):
                    wb = openpyxl.load_workbook(archivo, read_only=True, data_only=True)
                    ws = wb.active
                    rows = list(ws.iter_rows(values_only=True))
                    if not rows:
                        errores.append("El archivo está vacío.")
                    else:
                        headers = [str(c).strip() if c else '' for c in rows[0]]
                        headers = [ALIAS_EN.get(h, h) for h in headers]   # cabeceras en inglés → español
                        faltantes = [c for c in COLUMNAS if c not in headers]
                        if faltantes:
                            errores.append(f"Columnas faltantes: {', '.join(faltantes)}")
                        else:
                            for i, row in enumerate(rows[1:], 2):
                                if not any(row):
                                    continue
                                def _cell_val(val):
                                    from datetime import datetime as _dt, date as _date
                                    if isinstance(val, (_dt, _date)):
                                        if isinstance(val, _dt):
                                            return val.date().strftime('%d/%m/%Y')
                                        return val.strftime('%d/%m/%Y')
                                    return str(val or '').strip()
                                d = {headers[j]: _cell_val(row[j]) for j in range(len(headers))}
                                filas_raw.append((i, d))

                elif nombre.endswith('.csv'):
                    
                    try:
                        contenido = archivo.read().decode('utf-8-sig')
                    except UnicodeDecodeError:
                        archivo.seek(0)
                        contenido = archivo.read().decode('latin-1')
                    reader = csv.DictReader(io.StringIO(contenido))
                    raw_headers = reader.fieldnames or []

                    def _norm_h(s):
                        s = ''.join(c for c in unicodedata.normalize('NFD', str(s)) if unicodedata.category(c) != 'Mn')
                        return s.strip().lower()

                    col_norm = {_norm_h(c): c for c in COLUMNAS}
                    col_norm.update({_norm_h(en): es for en, es in ALIAS_EN.items()})   # cabeceras en inglés
                    header_map = {rh: col_norm[_norm_h(rh)] for rh in raw_headers if _norm_h(rh) in col_norm}
                    faltantes = [c for c in COLUMNAS if c not in header_map.values()]
                    if faltantes:
                        errores.append(f"Columnas faltantes: {', '.join(faltantes)}")
                    else:
                        for i, row in enumerate(reader, 2):
                            row_norm = {header_map.get(k, k): v for k, v in row.items()}
                            filas_raw.append((i, row_norm))
                else:
                    errores.append("Formato no soportado. Usa Excel (.xlsx) o CSV.")
            except Exception as ex:
                errores.append(f"Error al leer el archivo: {ex}")

            if not errores and filas_raw:
                for i, d in filas_raw:
                    area_nombre = (d.get('Área') or d.get('Area') or d.get('ÁREA') or d.get('AREA') or '').strip()
                    
                    area = _areas_map.get(area_nombre.lower()) or _areas_map.get(_sin_acentos(area_nombre).lower())
                    
                    if area is None:
                        errores.append(f"Fila {i}: área '{area_nombre}' no existe en el sistema.")
                        continue

                    permitida = es_admin or (areas_permitidas_ids is None) or (area.id in areas_permitidas_ids)
                    fila_data = {
                        'area':        area_nombre,
                        'fecha':       d.get('Fecha', ''),
                        'turno':       TURNO_MAP.get(d.get('Turno', '').lower(), 1),
                        'falla':       d.get('Falla', ''),
                        'responsable': d.get('Responsable', ''),
                        'equipo':      d.get('Equipo', ''),
                        'hora':        d.get('Hora', '00:00'),
                        'tiempo':      (d.get('Tiempo (min)') or d.get('Tiempo (Min)') or d.get('tiempo_minutos') or '0') or '0',
                        'estatus':     ESTATUS_MAP.get(d.get('Estatus', '').lower(), 'rojo'),
                        'comentarios': d.get('Comentarios', ''),
                    }
                    if permitida:
                        filas_permitidas.append(fila_data)
                    else:
                        filas_rechazadas.append(fila_data)

                if not errores:
                    if filas_rechazadas and not es_admin:
                        pendiente_confirmacion = True
                        datos_sesion = json.dumps(filas_permitidas)
                    else:
                        importados, fallidos, detalles = _crear_paros(filas_permitidas)
                        if fallidos:
                            detalle_txt = ' '.join(detalles[:5]) + (f' (+{len(detalles) - 5} más)' if len(detalles) > 5 else '')
                            messages.warning(request, aviso(_("Importación incompleta"), _("{importados} importados · {fallidos} con error · {detalle}").format(importados=importados, fallidos=fallidos, detalle=detalle_txt)))
                        else:
                            messages.success(request, aviso(_("Paros importados"), ngettext("{n} paro importado", "{n} paros importados", importados).format(n=importados)))
                        if area_id_param:
                            return redirect('paros:lista_paros_por_area', area_id=area_id_param)
                        return redirect('paros:lista_paros')

    return render(request, 'paros_app/paros/importar_paros.html', {
        'errores':                  errores,
        'resumen':                  resumen,
        'pendiente_confirmacion':   pendiente_confirmacion,
        'datos_sesion':             datos_sesion,
        'filas_permitidas':         filas_permitidas,
        'filas_rechazadas':         filas_rechazadas,
        'columnas':                 COLUMNAS,
        'area_id_param':            area_id_param or '',
    })