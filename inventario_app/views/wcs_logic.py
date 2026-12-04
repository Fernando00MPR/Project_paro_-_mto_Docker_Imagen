"""
Lógica de negocio del Panel de Tareas WCS (Almacén Automático).
Funciones puras, sin dependencias de Django ni de pandas/openpyxl —
operan sobre tipos nativos de Python (str, datetime, listas).
"""

GRUPOS_STACKER = {
    "1Z01": "Stacker 1", "1Z02": "Stacker 1",
    "1Z03": "Stacker 2", "1Z04": "Stacker 2",
    "1Z05": "Stacker 3", "1Z06": "Stacker 3", "1Z07": "Stacker 3",
    "2Z08": "Stacker 4", "2Z09": "Stacker 4",
    "2Z10": "Stacker 5", "2Z11": "Stacker 5",
    "2Z12": "Stacker 6", "2Z13": "Stacker 6",
    "2Z14": "Stacker 7", "2Z15": "Stacker 7",
}

LISTA_STACKERS = [f"Stacker {i}" for i in range(1, 8)] + ["Traslado"]


def encontrar_columna(encabezados, nombre_objetivo):
    """
    encabezados: lista de strings (primera fila del Excel tal cual la
    devuelve openpyxl, con posibles espacios extra al final).
    Devuelve el ÍNDICE (0-based) de la columna que coincide, o None.
    """
    objetivo = nombre_objetivo.strip().lower()
    for i, col in enumerate(encabezados):
        if col and str(col).strip().lower() == objetivo:
            return i
    return None


def determinar_stacker(origen, destino):
    for ubicacion in (origen, destino):
        prefijo = str(ubicacion or '')[:4]
        if prefijo in GRUPOS_STACKER:
            return GRUPOS_STACKER[prefijo]
    return "Traslado"


def determinar_movimiento(origen, destino):
    o, d = str(origen or ''), str(destino or '')
    if o.startswith("1Z") or o.startswith("2Z"):
        return "Bajada"
    if d.startswith("1Z") or d.startswith("2Z"):
        return "Subida"
    return "Traslado"


def calcular_duracion_min(creado, finalizado):
    """
    creado/finalizado: datetime o None.
    Devuelve minutos (float, 1 decimal) o None si falta alguna fecha.
    """
    if not creado or not finalizado:
        return None
    return round((finalizado - creado).total_seconds() / 60, 1)

