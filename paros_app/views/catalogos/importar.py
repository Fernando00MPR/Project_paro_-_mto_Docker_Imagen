"""importar.py — Importar catálogos desde Excel/CSV con el modal de 3 pasos (escritorio).

El modal (paros_app/catalogos/_importar.html + importar_catalogo.js) llama a la dirección de importar del área:
  · paso=verificar → lee el archivo y revisa fila por fila SIN guardar nada (paso 2 del modal).
  · paso=importar  → vuelve a leer el mismo archivo, lo revisa igual y guarda solo las filas sin errores.
Una visita normal (GET) a esa dirección regresa al catálogo con el modal abierto en el área (?area=…#importar).

Cada catálogo pasa su configuración (ver IMPORTAR_FALLAS en fallas.py):
  modelo, campo_codigo, hoja, url_catalogo,
  columnas   [{campo, plantilla, etiqueta, alias, requerida?, max?, ancho_excel?}]  → se ubican por encabezado, no por orden
  traducidos {campo_base: (columna_es, columna_en)}                          → p. ej. nombre ← nombre_es / nombre_en
  simples    {columna: (atributo, vacío_conserva)}                           → campos sin traducción
  validar(valores, errores, avisos, marcas)  y  extra(filas) → texto del resumen del paso 1
"""
import csv
import io
import logging

import openpyxl
from django.db import transaction
from django.http import JsonResponse
from django.shortcuts import redirect
from django.urls import reverse
from django.utils import timezone
from django.utils.translation import gettext as _

from ...views.utils import _estilo_cabecera, _excel_response

logger = logging.getLogger(__name__)

MAX_BYTES   = 5 * 1024 * 1024
EXTENSIONES = ('.xlsx', '.xls', '.csv')
ALIAS_AREA  = ['área', 'area']


def _texto(valor):
    """Celda → texto sin espacios. Los enteros que Excel guarda como 12.0 quedan como "12"."""
    if valor is None:
        return ''
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    return str(valor).strip()


def _leer_tabla(archivo):
    """(encabezados en minúsculas, [(número de fila en el archivo, celdas)]). La fila 1 son los encabezados."""
    if archivo.name.lower().endswith('.csv'):
        texto = archivo.read().decode('utf-8-sig')
        try:
            dialecto = csv.Sniffer().sniff(texto[:4096], delimiters=',;\t')   # Excel en español guarda con ";"
        except csv.Error:
            dialecto = csv.excel
        filas = list(csv.reader(io.StringIO(texto), dialecto))
    else:
        wb = openpyxl.load_workbook(archivo, read_only=True, data_only=True)
        filas = [list(f) for f in wb.active.iter_rows(values_only=True)]
        wb.close()
    if not filas:
        return [], []
    return [_texto(c).lower() for c in filas[0]], list(enumerate(filas[1:], start=2))


def _indice(encabezados, alias):
    return next((encabezados.index(a) for a in alias if a in encabezados), None)


def _revisar(cfg, area, crudas, indices, i_area):
    """Revisa cada fila sin guardar. Devuelve (filas, filas ignoradas por ser de otra área)."""
    nombres_area = {n.lower() for n in (area.nombre, area.nombre_es, area.nombre_en) if n}
    existentes = set(cfg['modelo'].objects.filter(area=area).values_list(cfg['campo_codigo'], flat=True))
    vistos, filas, ignoradas = {}, [], 0
    for n, celdas in crudas:
        valores = {campo: (_texto(celdas[i]) if i < len(celdas) else '') for campo, i in indices.items()}
        if not any(valores.values()):
            continue                                            # fila en blanco
        if i_area is not None and i_area < len(celdas):
            otra = _texto(celdas[i_area]).lower()
            if otra and otra not in nombres_area:               # la columna "Área" dice que es de otra área
                ignoradas += 1
                continue
        errores, avisos, marcas = [], [], {}
        codigo = valores['codigo']
        if not codigo:
            errores.append(_("Falta el código."))
            marcas['codigo'] = 'err'
        elif codigo in vistos:
            errores.append(_("Código {c} repetido en el archivo (también en la fila {n}).").format(c=codigo, n=vistos[codigo]))
            marcas['codigo'] = 'err'
        else:
            vistos[codigo] = n
        cfg['validar'](valores, errores, avisos, marcas)
        for c in cfg['columnas']:                               # más largo que el campo de la base → error en la fila
            texto = valores.get(c['campo'], '')
            if c.get('max') and len(texto) > c['max'] and c['campo'] not in marcas:
                errores.append(_("{col}: tiene {n} caracteres; el máximo es {m}.").format(col=c['etiqueta'], n=len(texto), m=c['max']))
                marcas[c['campo']] = 'err'
        filas.append({
            'fila': n, 'estado': 'err' if errores else ('warn' if avisos else 'ok'),
            'mensajes': errores + avisos, 'marcas': marcas, 'existe': codigo in existentes, 'valores': valores,
        })
    return filas, ignoradas


def _guardar(cfg, area, filas, modo, presentes):
    """Crea o actualiza por código las filas sin errores. Una columna que no viene en el archivo no cambia ese dato."""
    modelo, campo_codigo = cfg['modelo'], cfg['campo_codigo']
    if modo == 'reemplazar':
        modelo.objects.filter(area=area).delete()
    codigos = [f['valores']['codigo'] for f in filas]
    actuales = {getattr(o, campo_codigo): o for o in modelo.objects.filter(area=area, **{f'{campo_codigo}__in': codigos})}
    creadas = actualizadas = 0
    for f in filas:
        v = f['valores']
        obj = actuales.get(v['codigo'])
        if obj is None:
            obj = modelo(area=area, **{campo_codigo: v['codigo']})
            creadas += 1
        else:
            actualizadas += 1
        for base, (col_es, col_en) in cfg.get('traducidos', {}).items():
            es = v[col_es] if col_es in presentes else (getattr(obj, f'{base}_es') or '')
            en = v[col_en] if col_en in presentes else (getattr(obj, f'{base}_en') or '')
            # El campo base primero (modeltranslation lo pasa al idioma activo); después _es y _en explícitos.
            setattr(obj, base, es)
            setattr(obj, f'{base}_es', es)
            setattr(obj, f'{base}_en', en)
        for col, (atributo, vacio_conserva) in cfg.get('simples', {}).items():
            if col in presentes and (v[col] or not vacio_conserva):
                setattr(obj, atributo, v[col])
        obj.save()
    return creadas, actualizadas


def _error(mensaje):
    return JsonResponse({'ok': False, 'error': mensaje}, status=400)


def atender(request, area, cfg):
    """Servidor del modal de importar de un catálogo (paso=verificar / paso=importar)."""
    if not (request.method == 'POST' and request.headers.get('x-requested-with') == 'XMLHttpRequest'):
        return redirect(f"{reverse(cfg['url_catalogo'])}?area={area.id}#importar")
    archivo = request.FILES.get('archivo')
    if not archivo or not archivo.name.lower().endswith(EXTENSIONES):
        return _error(_("Sube un archivo .xlsx, .xls o .csv."))
    if archivo.size > MAX_BYTES:
        return _error(_("El archivo pesa más de 5 MB."))
    try:
        encabezados, crudas = _leer_tabla(archivo)
    except Exception:
        logger.exception('Importar %s: no se pudo leer %s', cfg['modelo'].__name__, archivo.name)
        return _error(_("No se pudo leer el archivo. Guárdalo como .xlsx o .csv con la plantilla y vuelve a subirlo."))

    indices = {c['campo']: _indice(encabezados, [c['plantilla'].lower(), *c['alias']]) for c in cfg['columnas']}
    for c in cfg['columnas']:
        if c.get('requerida') and indices[c['campo']] is None:
            return _error(_("Al archivo le falta la columna «{col}». Descarga la plantilla para ver el formato.").format(col=c['etiqueta']))
    indices = {campo: i for campo, i in indices.items() if i is not None}
    presentes = set(indices)
    filas, ignoradas = _revisar(cfg, area, crudas, indices, _indice(encabezados, ALIAS_AREA))

    if request.POST.get('paso') == 'importar':
        modo = 'reemplazar' if request.POST.get('modo') == 'reemplazar' else 'agregar'
        with transaction.atomic():
            creadas, actualizadas = _guardar(cfg, area, [f for f in filas if f['estado'] != 'err'], modo, presentes)
        return JsonResponse({
            'ok': True, 'creadas': creadas, 'actualizadas': actualizadas,
            'omitidas': [f['fila'] for f in filas if f['estado'] == 'err'],
            'hora': timezone.localtime().strftime('%H:%M'),
            'usuario': request.user.get_full_name() or request.user.get_username(),
        })
    return JsonResponse({
        'ok': True, 'filas': filas, 'ignoradas': ignoradas,
        'faltan': [str(c['etiqueta']) for c in cfg['columnas'] if c['campo'] not in presentes],
        'total_columnas': len(cfg['columnas']),
        'extra': cfg['extra'](filas) if cfg.get('extra') else '',
    })


def plantilla(cfg, nombre_archivo):
    """Excel vacío con los encabezados del catálogo (botón "Descargar plantilla" del modal)."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = cfg['hoja']
    _estilo_cabecera(ws, [c['plantilla'] for c in cfg['columnas']], [c.get('ancho_excel', 24) for c in cfg['columnas']])
    respuesta = _excel_response(nombre_archivo)
    wb.save(respuesta)
    return respuesta
