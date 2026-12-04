"""
Respaldo de la base de datos con pg_dump.

Uso:
    python manage.py respaldar_bd                 # respaldo ahora + conserva solo los 2 más recientes
    python manage.py respaldar_bd --programado    # solo si ya es la hora (settings.RESPALDO_HORA) y hoy no se ha hecho
    python manage.py respaldar_bd --conservar 5   # otra cantidad (0 = no borrar nada)
    python manage.py respaldar_bd --dias 14       # retención anterior por antigüedad (compatibilidad)

Tarea programada de Coolify: cron "*/15 * * * *" con `python manage.py respaldar_bd --programado`. La hora vive
aquí (settings.RESPALDO_HORA); Coolify solo pregunta cada 15 min. Si el servidor estuvo apagado a esa hora, el
respaldo se hace en cuanto vuelve. No se usa un programador dentro del proceso web: con varios workers de
gunicorn correría una vez por worker.

Genera respaldos/respaldo_AAAA_MM_DD_HHMMSS.dump en formato custom de PostgreSQL (ya comprimido; se restaura
con pg_restore) y a su lado respaldo_….json con el origen (manual / automático), quién lo hizo, si se verificó
y cuánto tardó.

Pasos (los muestra la pantalla de Respaldos, que lee respaldos/.estado.json):
    1. conectar  — pg_dump se conecta y lee la estructura
    2. exportar  — una línea "dumping contents of table" por tabla (--verbose): n de total
    3. verificar — pg_restore --list sobre el archivo: si no lo puede leer, el respaldo se descarta
"""
import argparse
import json
import os
import shutil
import subprocess
import threading
import time
from collections import deque
from datetime import datetime, timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.utils import timezone

DIR_RESPALDOS  = settings.BASE_DIR / 'respaldos'
TIEMPO_MAX_SEG = 30 * 60
CONSERVAR      = 2      # respaldos que se guardan; los demás se borran
CANDADO        = DIR_RESPALDOS / '.en_curso'    # existe mientras se respalda (botón de la pantalla o tarea programada)
ESTADO         = DIR_RESPALDOS / '.estado.json' # avance y resultado del último respaldo (lo lee la pantalla)
CANCELAR       = DIR_RESPALDOS / '.cancelar'    # lo crea el botón Cancelar; el comando lo ve y detiene pg_dump
PASOS          = ('conectar', 'exportar', 'verificar')


def en_curso():
    """True si hay un respaldo corriendo. Un candado más viejo que el tiempo máximo quedó huérfano y no cuenta."""
    try:
        return timezone.now().timestamp() - CANDADO.stat().st_mtime < TIEMPO_MAX_SEG + 60
    except FileNotFoundError:
        return False


def leer_estado():
    """Último .estado.json ({} si no hay o está a medio escribir)."""
    try:
        return json.loads(ESTADO.read_text(encoding='utf-8'))
    except (FileNotFoundError, ValueError):
        return {}


def leer_meta(dump):
    """Datos de un respaldo (respaldo_….json junto al .dump); {} si es de antes de que existieran."""
    try:
        return json.loads(dump.with_suffix('.json').read_text(encoding='utf-8'))
    except (FileNotFoundError, ValueError):
        return {}


def hora_programada():
    """settings.RESPALDO_HORA ('23:00') como (hora, minuto); None si no hay respaldo automático configurado."""
    texto = (getattr(settings, 'RESPALDO_HORA', '') or '').strip()
    try:
        h, m = (int(x) for x in texto.split(':'))
        return (h, m) if 0 <= h < 24 and 0 <= m < 60 else None
    except ValueError:
        return None


def ultimo_automatico():
    """Fecha (aware) del respaldo automático más reciente, o None."""
    fechas = [datetime.fromtimestamp(d.stat().st_mtime, tz=timezone.get_current_timezone())
              for d in DIR_RESPALDOS.glob('respaldo_*.dump') if leer_meta(d).get('origen') == 'automatico']
    return max(fechas, default=None)


def toca_automatico(ahora=None):
    """¿Ya es la hora de hoy y todavía no hay un respaldo automático desde esa hora?"""
    hm = hora_programada()
    if not hm:
        return False
    ahora = timezone.localtime(ahora)
    hoy = ahora.replace(hour=hm[0], minute=hm[1], second=0, microsecond=0)
    if ahora < hoy:
        return False
    ultimo = ultimo_automatico()
    return not ultimo or ultimo < hoy


def proximo_automatico(ahora=None):
    """Fecha (aware) del siguiente respaldo automático, o None si no hay hora configurada."""
    hm = hora_programada()
    if not hm:
        return None
    ahora = timezone.localtime(ahora)
    hoy = ahora.replace(hour=hm[0], minute=hm[1], second=0, microsecond=0)
    if ahora < hoy or toca_automatico(ahora):   # aún no llega, o ya llegó y está pendiente (se hace en ≤ 15 min)
        return hoy
    return hoy + timedelta(days=1)


def _escribir_estado(datos):
    """Escribe .estado.json de forma atómica (la pantalla nunca lee un JSON a medias)."""
    tmp = ESTADO.with_suffix('.tmp')
    tmp.write_text(json.dumps(datos, ensure_ascii=False), encoding='utf-8')
    tmp.replace(ESTADO)


class Cancelado(Exception):
    pass


class Command(BaseCommand):
    help = 'Respalda la base de datos con pg_dump y borra los respaldos viejos.'

    def add_arguments(self, parser):
        parser.add_argument('--conservar', type=int, default=CONSERVAR,
                            help=f'Cuántos respaldos recientes se guardan; los demás se borran (0 = no borrar). Default: {CONSERVAR}.')
        parser.add_argument('--dias', type=int, default=None,
                            help='En lugar de --conservar: borra los respaldos con más de N días (0 = no borrar).')
        parser.add_argument('--programado', action='store_true',
                            help='Tarea programada: solo respalda si ya es la hora (RESPALDO_HORA) y hoy no se ha hecho.')
        # Los pasa el botón de la pantalla: ya tomó el candado y dice quién lo pidió.
        parser.add_argument('--candado-tomado', action='store_true', help=argparse.SUPPRESS)
        parser.add_argument('--usuario', default='', help=argparse.SUPPRESS)

    def handle(self, *args, conservar, dias, programado, candado_tomado, usuario, **kwargs):
        if conservar < 0 or (dias is not None and dias < 0):
            if candado_tomado:
                CANDADO.unlink(missing_ok=True)
            raise CommandError('--conservar y --dias no pueden ser negativos.')
        DIR_RESPALDOS.mkdir(exist_ok=True)

        if programado:
            if not hora_programada():
                self.stdout.write('RESPALDO_HORA no está configurada: no hay respaldo automático.')
                return
            if not toca_automatico():
                self.stdout.write('Todavía no toca el respaldo automático.')
                return
            if en_curso():                       # uno manual a esa hora: se intenta en la siguiente vuelta (15 min)
                self.stdout.write('Hay un respaldo en curso; se intenta en la próxima ejecución.')
                return

        mio = candado_tomado              # solo se quita el candado propio, nunca el de otro respaldo en curso
        try:
            if not candado_tomado:
                if en_curso():
                    raise CommandError('Ya hay un respaldo en curso.')
                CANDADO.touch()
                mio = True
                CANCELAR.unlink(missing_ok=True)  # un Cancelar viejo no debe detener este respaldo (el botón ya lo limpió)
            origen = 'manual' if (usuario or candado_tomado) else 'automatico'
            self._respaldar_y_limpiar(conservar, dias, origen, usuario)
        finally:
            if mio:
                CANDADO.unlink(missing_ok=True)
            CANCELAR.unlink(missing_ok=True)

    # ── Respaldo completo: pg_dump → verificar → renombrar → metadatos → retención ──
    def _respaldar_y_limpiar(self, conservar, dias, origen, usuario):
        ahora   = timezone.localtime()
        destino = DIR_RESPALDOS / ahora.strftime('respaldo_%Y_%m_%d_%H%M%S.dump')
        parcial = destino.with_suffix('.parcial')
        anterior = max(DIR_RESPALDOS.glob('respaldo_*.dump'), key=lambda a: a.stat().st_mtime, default=None)
        estado = {
            'estado': 'corriendo', 'paso': 'conectar', 'tablas': 0, 'tablas_total': self._total_tablas(),
            'inicio': ahora.isoformat(), 'fin': None, 'archivo': destino.name, 'parcial': parcial.name,
            'referencia': anterior.stat().st_size if anterior else 0,
            'origen': origen, 'usuario': usuario, 'error': '',
        }
        _escribir_estado(estado)
        inicio = time.monotonic()
        try:
            self._pg_dump(parcial, estado)
            estado['paso'] = 'verificar'
            _escribir_estado(estado)
            verificado = self._verificar(parcial)
        except Cancelado:
            parcial.unlink(missing_ok=True)
            estado.update(estado='cancelado', fin=timezone.localtime().isoformat())
            _escribir_estado(estado)
            raise CommandError('Respaldo cancelado.')
        except CommandError as e:
            parcial.unlink(missing_ok=True)
            estado.update(estado='error', fin=timezone.localtime().isoformat(), error=str(e))
            _escribir_estado(estado)
            raise

        parcial.replace(destino)
        destino.with_suffix('.json').write_text(json.dumps({
            'origen': origen, 'usuario': usuario, 'verificado': verificado,
            'duracion_seg': round(time.monotonic() - inicio), 'tablas': estado['tablas'],
        }, ensure_ascii=False), encoding='utf-8')
        estado.update(estado='ok', fin=timezone.localtime().isoformat(), tamano=destino.stat().st_size)
        _escribir_estado(estado)

        mb = destino.stat().st_size / 1_048_576
        self.stdout.write(self.style.SUCCESS(f'Respaldo creado: {destino.name} ({mb:.1f} MB)'))

        # Solo se borra después de un respaldo exitoso: si pg_dump falla varios
        # días seguidos, los respaldos viejos se conservan.
        if dias is not None:                       # modo anterior, por antigüedad
            if dias:
                borrados = self._borrar_viejos(dias)
                self.stdout.write(f'Respaldos con más de {dias} días borrados: {borrados}')
        elif conservar:
            borrados = self._conservar_recientes(conservar)
            self.stdout.write(f'Se conservan los {conservar} más recientes; borrados: {borrados}')

    def _total_tablas(self):
        """Tablas con datos que exporta pg_dump (para "Exportando tablas · n de total"); None si no se puede saber."""
        try:
            with connection.cursor() as c:
                c.execute("""
                    SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema')
                      AND n.nspname NOT LIKE %s
                """, ['pg_toast%'])
                return c.fetchone()[0]
        except Exception:
            return None

    def _pg_dump(self, parcial, estado):
        db  = settings.DATABASES['default']
        cmd = [
            os.environ.get('PGDUMP_PATH', 'pg_dump'),
            '--format=custom', '--no-owner', '--no-privileges', '--verbose',
            '--host', str(db['HOST']), '--port', str(db['PORT']),
            '--username', db['USER'], '--file', str(parcial), db['NAME'],
        ]
        # La contraseña va por variable de entorno, no en la línea de comandos.
        entorno = {**os.environ, 'PGPASSWORD': db['PASSWORD']}
        try:
            proc = subprocess.Popen(cmd, env=entorno, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                                    text=True, encoding='utf-8', errors='replace')
        except FileNotFoundError:
            raise CommandError(f'No se encontró pg_dump en "{cmd[0]}". Revisa PGDUMP_PATH.')

        # Vigía: detiene pg_dump si se pide Cancelar o si pasa del tiempo máximo.
        motivo = {}
        def vigia():
            limite = time.monotonic() + TIEMPO_MAX_SEG
            while proc.poll() is None:
                if CANCELAR.exists():
                    motivo['cancelado'] = True
                    proc.terminate()
                    return
                if time.monotonic() > limite:
                    motivo['tiempo'] = True
                    proc.kill()
                    return
                time.sleep(0.5)
        threading.Thread(target=vigia, daemon=True).start()

        ultimas = deque(maxlen=5)      # últimas líneas que no son de avance: el mensaje de error si falla
        escrito = 0.0
        for linea in proc.stderr:
            linea = linea.strip()
            if 'dumping contents of table' in linea:
                estado['paso'] = 'exportar'
                estado['tablas'] += 1
            elif linea and ('error' in linea.lower() or 'fatal' in linea.lower() or 'warning' in linea.lower()):
                ultimas.append(linea)
            if time.monotonic() - escrito > 0.5:          # sin escribir el JSON en cada línea
                _escribir_estado(estado)
                escrito = time.monotonic()
        proc.wait()
        _escribir_estado(estado)

        if motivo.get('cancelado'):
            raise Cancelado()
        if motivo.get('tiempo'):
            raise CommandError(f'pg_dump tardó más de {TIEMPO_MAX_SEG // 60} minutos y se canceló.')
        if proc.returncode != 0:
            detalle = ultimas[-1] if ultimas else f'código {proc.returncode}'
            raise CommandError(detalle if detalle.startswith('pg_dump') else f'pg_dump falló: {detalle}')

    def _verificar(self, parcial):
        """pg_restore --list sobre el archivo: True si lo lee completo; None si no hay pg_restore (sin verificar).
        Si pg_restore existe pero no puede leer el archivo, el respaldo está dañado y se descarta."""
        pg_restore = os.environ.get('PGRESTORE_PATH') or self._junto_a_pg_dump('pg_restore')
        try:
            r = subprocess.run([pg_restore, '--list', str(parcial)], capture_output=True, text=True,
                               encoding='utf-8', errors='replace', timeout=TIEMPO_MAX_SEG)
        except (FileNotFoundError, OSError):
            return None
        except subprocess.TimeoutExpired:
            return None
        if CANCELAR.exists():
            raise Cancelado()
        if r.returncode != 0:
            detalle = (r.stderr.strip().splitlines() or [f'código {r.returncode}'])[-1]
            raise CommandError(f'La verificación falló: {detalle}')
        return True

    @staticmethod
    def _junto_a_pg_dump(programa):
        """pg_restore en la misma carpeta que PGDUMP_PATH (si se configuró), o el del PATH."""
        pg_dump = os.environ.get('PGDUMP_PATH')
        if pg_dump and os.path.dirname(pg_dump):
            ext = os.path.splitext(pg_dump)[1]
            return os.path.join(os.path.dirname(pg_dump), programa + ext)
        return shutil.which(programa) or programa

    def _borrar_viejos(self, dias):
        limite   = timezone.now().timestamp() - dias * 86400
        borrados = 0
        for patron in ('respaldo_*.dump', 'respaldo_*.parcial'):
            for archivo in DIR_RESPALDOS.glob(patron):
                if archivo.stat().st_mtime < limite:
                    archivo.unlink()
                    archivo.with_suffix('.json').unlink(missing_ok=True)
                    borrados += 1
        return borrados

    def _conservar_recientes(self, n):
        """Deja los `n` respaldos más recientes y borra el resto (con sus .json y cualquier .parcial que haya quedado)."""
        respaldos = sorted(DIR_RESPALDOS.glob('respaldo_*.dump'),
                           key=lambda a: (a.stat().st_mtime, a.name), reverse=True)
        borrados = 0
        for archivo in respaldos[n:] + list(DIR_RESPALDOS.glob('respaldo_*.parcial')):
            archivo.unlink(missing_ok=True)
            archivo.with_suffix('.json').unlink(missing_ok=True)
            borrados += 1
        return borrados
