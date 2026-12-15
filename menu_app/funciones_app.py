"""Contenido del modal «Qué puedo hacer en la app» (perfil de usuario, spec 37-b).

Módulos → funciones → acciones. Es informativo e igual para todos (no depende de permisos).
Para agregar, quitar o cambiar una función solo se edita esta lista; el modal y el conteo
"{n} funciones" se arman solos (templatetag funciones_app en menu_app/templatetags/paros_extras.py).

Cada módulo:  clave, nombre, icono ('alerta' | 'llave' | 'engrane') y funciones.
Cada función: titulo, descripcion y acciones (lista; vacía si no tiene).
Los textos van con gettext_lazy para que makemessages los encuentre y se traduzcan al mostrarse.
"""
from django.utils.translation import gettext_lazy as _


MODULOS = [
    {
        'clave': 'paros',
        'nombre': _('Paros de producción'),
        'icono': 'alerta',
        'funciones': [
            {
                'titulo': _('Dashboard de paros'),
                'descripcion': _('Resumen de los paros del periodo.'),
                'acciones': [
                    _('Indicadores del periodo'),
                    _('Tendencia y comparación por turno'),
                    _('Top 5 de fallas y equipos'),
                ],
            },
            {
                'titulo': _('Analizar paros'),
                'descripcion': _('Encuentra qué detiene más la producción.'),
                'acciones': [
                    _('Pareto por minutos o por número de paros'),
                    _('Tendencia por semana, mes o año'),
                    _('Agrupar por equipo, falla o área'),
                    _('Descargar el reporte'),
                ],
            },
            {
                'titulo': _('Registrar paros'),
                'descripcion': _('Captura y da seguimiento a cada paro.'),
                'acciones': [
                    _('Capturar falla, equipo, hora y tiempo'),
                    _('Cambiar estatus: Pendiente, Aceptado o Rechazado'),
                    _('Agregar fotos y comentarios'),
                    _('Editar, corregir o eliminar un paro'),
                    _('Ver el historial de cambios de cada paro'),
                    _('Duplicar un paro para registrar otro igual'),
                    _('Cambiar o eliminar varios paros a la vez'),
                    _('Importar paros desde Excel'),
                ],
            },
            {
                'titulo': _('Catálogos'),
                'descripcion': _('Fallas, equipos, responsables y moldes de cada área.'),
                'acciones': [
                    _('Agregar, editar y eliminar'),
                    _('Importar desde Excel con plantilla'),
                    _('Exportar el catálogo'),
                    _('Exportar equipos en el formato MTM-MX-005'),
                    _('Vaciar el catálogo de un área'),
                ],
            },
            {
                'titulo': _('Registrar tiempo de producción'),
                'descripcion': _('Horario de producción de cada área por día y turno.'),
                'acciones': [
                    _('Agregar, editar y reordenar registros'),
                    _('Ver en el calendario los días con registro'),
                    _('Exportar los registros'),
                ],
            },
            {
                'titulo': _('Ver indicadores de producción'),
                'descripcion': _('Downtime, disponibilidad, MTTR y MTBF.'),
                'acciones': [
                    _('Tendencia y detalle por día'),
                    _('Filtrar por sub área, línea y equipo'),
                    _('Registrar acciones de contención, correctivas y preventivas'),
                    _('Asignar responsable y fechas'),
                    _('Configurar el target'),
                    _('Ver cómo se calcula cada indicador'),
                ],
            },
            {
                'titulo': _('Capturar hora x hora'),
                'descripcion': _('Producción por hora y turno contra el target.'),
                'acciones': [
                    _('Capturar skid por hora en cada turno'),
                    _('Ver eficiencia del día y del mes'),
                    _('Gráfica de eficiencia por día, mes o año'),
                    _('Configurar el target mensual y anual'),
                ],
            },
            {
                'titulo': _('Bitácora de AGVs'),
                'descripcion': _('Registro diario de los AGVs.'),
                'acciones': [
                    _('Capturar la bitácora del día'),
                    _('Ver el cumplimiento contra el target'),
                    _('Configurar el target'),
                    _('Exportar el mes a Excel'),
                ],
            },
            {
                'titulo': _('Exportar reportes'),
                'descripcion': _('Descarga la información para compartirla.'),
                'acciones': [
                    _('Paros en Excel o CSV'),
                ],
            },
        ],
    },
    {
        'clave': 'mantenimiento',
        'nombre': _('Gestión de mantenimiento'),
        'icono': 'llave',
        'funciones': [
            {
                'titulo': _('Dashboard de mantenimiento'),
                'descripcion': _('Resumen del avance del mantenimiento.'),
                'acciones': [],
            },
            {
                'titulo': _('Backlog'),
                'descripcion': _('Órdenes atrasadas de tus áreas.'),
                'acciones': [
                    _('Ver OTs y seguimientos manuales pendientes'),
                    _('Antigüedad del atraso por rangos'),
                    _('Carga de pendientes por responsable'),
                    _('Filtrar por área, semana, tipo y responsable'),
                    _('Ir al plan de cada orden'),
                    _('Exportar el backlog a Excel'),
                ],
            },
            {
                'titulo': _('Documentos'),
                'descripcion': _('Archivos del área organizados por carpeta.'),
                'acciones': [
                    _('Crear, renombrar y mover carpetas'),
                    _('Subir, renombrar, mover y eliminar archivos'),
                    _('Ver archivos sin descargarlos'),
                    _('Descargar e imprimir'),
                ],
            },
            {
                'titulo': _('Plan de mantenimiento'),
                'descripcion': _('Organiza las tareas preventivas del año.'),
                'acciones': [
                    _('Crear planes por equipo con su frecuencia'),
                    _('Ver el plan en lista o en cronograma'),
                    _('Ver la distribución de OTs por semana'),
                    _('Registrar la ejecución de cada semana y asignar responsable'),
                    _('Imprimir etiquetas QR de las tareas'),
                    _('Escanear el QR para registrar la tarea'),
                    _('Exportar el historial del año de cada plan'),
                    _('Importar y exportar el plan en Excel'),
                    _('Exportar la semana y el tiempo por persona'),
                ],
            },
            {
                'titulo': _('Rutinas'),
                'descripcion': _('Rutinas de mantenimiento de cada plan.'),
                'acciones': [
                    _('Importar rutinas desde Excel'),
                    _('Validar rutinas'),
                    _('Ver el historial de acciones'),
                ],
            },
            {
                'titulo': _('Bitácora'),
                'descripcion': _('Registro diario de trabajos de mantenimiento.'),
                'acciones': [
                    _('Registrar trabajo, equipo y tiempo'),
                    _('Consultar el historial por día'),
                    _('Agregar fotos'),
                    _('Exportar la bitácora'),
                ],
            },
            {
                'titulo': _('Seguimientos'),
                'descripcion': _('Da seguimiento a lo que queda pendiente.'),
                'acciones': [
                    _('OTs abiertas y su avance'),
                    _('Seguimientos manuales, sin OT'),
                    _('Validar y agregar fotos'),
                    _('Compras de refacciones'),
                    _('Servicios externos'),
                    _('Exportar los seguimientos'),
                ],
            },
            {
                'titulo': _('Responsables de mantenimiento'),
                'descripcion': _('Personal que ejecuta el mantenimiento.'),
                'acciones': [
                    _('Agregar y editar responsables'),
                    _('Activar o desactivar'),
                ],
            },
            {
                'titulo': _('Inventario de refacciones'),
                'descripcion': _('Control de existencias.'),
                'acciones': [
                    _('Consultar existencias por categoría'),
                    _('Crear y editar categorías'),
                    _('Ajustar stock'),
                    _('Editar refacciones y agregar fotos'),
                    _('Importar y exportar en Excel'),
                ],
            },
            {
                'titulo': _('Panel WCS'),
                'descripcion': _('Tareas del almacén automático.'),
                'acciones': [
                    _('Subir el Excel de tareas'),
                    _('Ver el resumen del panel'),
                ],
            },
        ],
    },
    {
        'clave': 'admin',
        'nombre': _('Administración'),
        'icono': 'engrane',
        'funciones': [
            {
                'titulo': _('Mi cuenta'),
                'descripcion': _('Tu sesión y tus preferencias.'),
                'acciones': [
                    _('Cambiar contraseña'),
                    _('Elegir color y modo oscuro'),
                    _('Cambiar idioma: español o inglés'),
                ],
            },
            {
                'titulo': _('Usuarios'),
                'descripcion': _('Altas y permisos de los usuarios.'),
                'acciones': [
                    _('Crear, editar y eliminar usuarios'),
                    _('Permisos por función y por área'),
                ],
            },
            {
                'titulo': _('Respaldos'),
                'descripcion': _('Copias de seguridad de la base de datos.'),
                'acciones': [
                    _('Crear un respaldo'),
                    _('Descargar un respaldo'),
                ],
            },
        ],
    },
]
