import os
from django.db import models
from django.utils.translation import gettext_lazy as _ 
from django.contrib.auth.models import User
from django.db.models.signals import post_delete
from django.dispatch import receiver
from django.core.files.base import ContentFile
from django.core.validators import FileExtensionValidator, RegexValidator
from django.core.exceptions import ValidationError
from django.db.models import Case, IntegerField, Value, When
from django.db.models.functions import Length
from paros_app.models import comprimir_imagen_pil


class Area(models.Model):
    nombre = models.CharField(max_length=100, unique=True, verbose_name=_("Area"))
    activa = models.BooleanField(default=True)

    prefijo_ot = models.CharField(
        max_length=3, blank=True, default='',
        validators=[RegexValidator(r'^[A-Za-z]{3}$', _("Escribe exactamente 3 letras (A–Z), o déjalo vacío."))],
        verbose_name=_("Prefijo del No. de OT"),
        help_text=_("3 letras que van al inicio del número de OT de esta área, con guion (p. ej. AWH → AWH-451126101). "
                    "Vacío: el número sale sin prefijo."))

    def __str__(self):
        return self.nombre


    def save(self, *args, **kwargs):
        self.prefijo_ot = (self.prefijo_ot or '').strip().upper()   # 'awh' se guarda como 'AWH'
        super().save(*args, **kwargs)


    def area_paros(self):
        """Área de Paros de Producción con el mismo nombre (en español o en inglés, sin importar mayúsculas).
        Las dos tablas de áreas no tienen llave entre sí: la Bitácora toma el catálogo de equipos de Paros
        por este empate de nombre. None si no hay pareja."""
        from django.db.models import Q
        from paros_app.models import Area as AreaParos
        
        nombre = self.nombre.strip()
        return AreaParos.objects.filter(Q(nombre_es__iexact=nombre) | Q(nombre_en__iexact=nombre)).first()

    class Meta:
        verbose_name = _("Area")
        verbose_name_plural = _("Areas")
        ordering = ['nombre']

class PlanMantenimiento(models.Model):

    FRECUENCIA_CHOICES = [
        ('semanal',       _('Semanal')),
        ('quincenal',     _('Quincenal')),
        ('mensual',       _('Mensual')),
        ('bimestral',     _('Bimestral')),
        ('trimestral',    _('Trimestral')),
        ('cuatrimestral', _('Cuatrimestral')),
        ('semestral',     _('Semestral')),
        ('anual',         _('Anual')),
    ]

    STATUS_CHOICES = [
        ('Abierta',   _('Abierta')),
        ('Cerrada',   _('Cerrada')),
        ('Cancelada', _('Cancelada')),
    ]

    PRIORIDAD_CHOICES = [
        ('Baja',  _('Baja')),
        ('Media', _('Media')),
        ('Alta',  _('Alta')),
    ]

    TIPO_MTO_CHOICES = [
        ('Preventivo', _('Preventivo')),
        ('Correctivo', _('Correctivo')),
        ('Predictivo', _('Predictivo')),
    ]

    area             = models.ForeignKey(Area, on_delete=models.PROTECT, verbose_name=_("Area"))
    codigo           = models.CharField(max_length=50, verbose_name=_("Codigo"))
    actividad        = models.CharField(max_length=255, null=True, blank=True)
    rutina           = models.CharField(max_length=200, verbose_name=_("Rutina"))
    plan_trabajo     = models.CharField(max_length=100, verbose_name=_("Plan de trabajo"))
    frecuencia       = models.CharField(max_length=20, choices=FRECUENCIA_CHOICES, verbose_name=_("Frecuencia"))
    duracion_minutos = models.PositiveIntegerField(default=60, verbose_name=_("Duracion en minutos"))
    semana_inicio    = models.PositiveIntegerField(null=True, blank=True, verbose_name=_("Semana de inicio"))
    anio_inicio      = models.PositiveIntegerField(null=True, blank=True, verbose_name=_("Anio de inicio"))

    # Campos nuevos
    nombre_equipo    = models.CharField(max_length=200, blank=True, verbose_name=_("Equipo"))
    locacion         = models.CharField(max_length=200, blank=True, verbose_name=_("Locacion"))
    tipo_mto         = models.CharField(max_length=20, choices=TIPO_MTO_CHOICES,
                                        default='Preventivo', verbose_name=_("Tipo de mantenimiento"))
    prioridad        = models.CharField(max_length=10, choices=PRIORIDAD_CHOICES,
                                        default='Baja', verbose_name=_("Prioridad"))
    estatus          = models.CharField(max_length=20, choices=STATUS_CHOICES,
                                        default='Abierta', verbose_name=_("Estatus"))

    activo           = models.BooleanField(default=True, verbose_name=_("Activo"))
    creado_en        = models.DateTimeField(auto_now_add=True)
    modificado       = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.codigo} - {self.nombre_equipo} ({self.get_frecuencia_display()})"

    class Meta:
        verbose_name = _("Plan de mantenimiento")
        verbose_name_plural = _("Planes de mantenimiento")
        # Área, locación, N° de plan, actividad y código. El N° de plan es texto ('1', '2', '10'):
        # los numéricos van primero y en orden numérico (por largo y luego texto: '2' antes que '10');
        # los que no son número van al final, en orden alfabético. Igual que _orden_por_plan_trabajo.
        ordering = [
            'area', 'locacion',
            Case(When(plan_trabajo__regex=r'^\d+$', then=Value(0)), default=Value(1), output_field=IntegerField()).asc(),
            Case(When(plan_trabajo__regex=r'^\d+$', then=Length('plan_trabajo')), default=Value(0), output_field=IntegerField()).asc(),
            'plan_trabajo', 'actividad', 'codigo',
        ]


class RegistroEjecucion(models.Model):

    ESTADO_CHOICES = [
        ('completada',  _('Completada')),
        ('pendiente',   _('Pendiente')),
        ('reagendada',  _('Reagendada')),
        ('cancelada',   _('Cancelada')),
    ]

    plan            = models.ForeignKey(PlanMantenimiento, on_delete=models.CASCADE, related_name='registros', verbose_name=_("Plan"))
    semana_num      = models.PositiveIntegerField(verbose_name=_("Numero de semana"))
    anio            = models.PositiveIntegerField(verbose_name=_("Anio"))
    semana_inicio   = models.DateField(verbose_name=_("Lunes de la semana"))
    estado          = models.CharField(max_length=20, choices=ESTADO_CHOICES, default='pendiente', verbose_name=_("Estado"))
    responsable     = models.ForeignKey(
                        'Responsable',
                        on_delete=models.SET_NULL,
                        null=True, blank=True, verbose_name=_("Responsable"))
    fecha_ejecucion = models.DateField(null=True, blank=True, verbose_name=_("Fecha de ejecucion"))
    observaciones   = models.TextField(blank=True, verbose_name=_("Observaciones"))
    creado_en       = models.DateTimeField(auto_now_add=True)
    modificado      = models.DateTimeField(auto_now=True)
    modificado_por  = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                        related_name='+', verbose_name=_("Última edición por"))

    # ── Cancelada / Reagendada ──
    motivo_cancelacion = models.TextField(blank=True, verbose_name=_("Motivo de la cancelación"))
    reagendada_anio    = models.PositiveIntegerField(null=True, blank=True, verbose_name=_("Reagendada al año"))
    reagendada_semana  = models.PositiveIntegerField(null=True, blank=True, verbose_name=_("Reagendada a la semana"))

    # ── Atraso: semanas entre la semana programada y la de la fecha de ejecución (lo calcula el servidor) ──
    semanas_atraso     = models.PositiveIntegerField(default=0, verbose_name=_("Semanas de atraso"))

    # ── Validación ──
    VALIDACION_CHOICES = [
        ('por_validar', _('Por validar')),
        ('validado',    _('Validado')),
        ('rechazado',   _('Rechazado')),
    ]
    validacion         = models.CharField(max_length=12, choices=VALIDACION_CHOICES, default='por_validar',
                                          verbose_name=_("Validación"))
    validado_por       = models.ForeignKey('Responsable', on_delete=models.SET_NULL, null=True, blank=True,
                                           related_name='+', verbose_name=_("Validado por"))
    validado_usuario   = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True,
                                           related_name='+', verbose_name=_("Usuario que validó"))
    validado_en        = models.DateTimeField(null=True, blank=True, verbose_name=_("Fecha de validación"))
    motivo_rechazo     = models.TextField(blank=True, verbose_name=_("Motivo del rechazo"))
    # Nombre tal como estaba al asignar a la persona: editar la ficha del responsable no cambia registros anteriores
    responsable_nombre  = models.CharField(max_length=200, blank=True, default='', verbose_name=_("Nombre del responsable al asignarlo"))
    validado_por_nombre = models.CharField(max_length=200, blank=True, default='', verbose_name=_("Nombre de quien validó al asignarlo"))

    def __str__(self):
        return f"{self.plan.codigo} S{self.semana_num}/{self.anio} — {self.get_estado_display()}"

    def nombre_responsable(self):
        """Nombre congelado al asignar; si es un registro viejo sin copia, el de la ficha."""
        if self.responsable_nombre:
            return self.responsable_nombre
        return self.responsable.nombre_completo() if self.responsable_id else ''

    def nombre_validador(self):
        if self.validado_por_nombre:
            return self.validado_por_nombre
        return self.validado_por.nombre_completo() if self.validado_por_id else ''

    def iniciales_responsable(self):
        """Primera letra del nombre y del último apellido de la copia congelada."""
        partes = self.nombre_responsable().split()
        return (partes[0][0] + partes[-1][0]).upper() if len(partes) > 1 else (partes[0][:2].upper() if partes else '')
    
    def save(self, *args, **kwargs):
        # La copia del nombre se renueva solo cuando cambia la persona asignada, no cuando se edita su ficha
        previo = type(self).objects.filter(pk=self.pk).values(
            'responsable_id', 'responsable_nombre', 'validado_por_id', 'validado_por_nombre').first() if self.pk else None
        for fk, copia in (('responsable', 'responsable_nombre'), ('validado_por', 'validado_por_nombre')):
            persona = getattr(self, fk) if getattr(self, fk + '_id') else None
            if persona is None:
                setattr(self, copia, '')
            elif previo and previo[fk + '_id'] == getattr(self, fk + '_id') and previo[copia]:
                setattr(self, copia, previo[copia])
            else:
                setattr(self, copia, persona.nombre_completo())
        campos = kwargs.get('update_fields')
        if campos is not None:
            kwargs['update_fields'] = list(set(campos) | {'responsable_nombre', 'validado_por_nombre'})
        super().save(*args, **kwargs)


    class Meta:
        verbose_name = _("Registro de ejecucion")
        verbose_name_plural = _("Registros de ejecucion")
        ordering = ['-anio', '-semana_num']
        unique_together = [['plan', 'semana_inicio']]


def imagen_registro_upload_path(instance, filename):
    return f'registros_plan/{instance.registro_id}/{filename}'


class ImagenRegistro(models.Model):
    """Evidencia fotográfica (máx. 4) de un registro de ejecución del plan de mantenimiento."""
    ETIQUETA_CHOICES = [
        ('',        _('Sin etiqueta')),
        ('antes',   _('Antes')),
        ('despues', _('Después')),
    ]
    registro  = models.ForeignKey(RegistroEjecucion, on_delete=models.CASCADE, related_name='imagenes')
    imagen    = models.ImageField(upload_to=imagen_registro_upload_path, verbose_name='Imagen')
    etiqueta  = models.CharField(max_length=10, choices=ETIQUETA_CHOICES, blank=True, default='')
    orden     = models.PositiveSmallIntegerField(default=0)
    subida_en = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['orden', 'subida_en']

    def save(self, *args, **kwargs):
        if self.imagen and not self.imagen._committed:
            contenido_jpeg, _ = comprimir_imagen_pil(self.imagen)
            if contenido_jpeg is not None:
                nombre_base  = os.path.splitext(self.imagen.name)[0]
                self.imagen.save(f'{nombre_base}.jpg', ContentFile(contenido_jpeg), save=False)
        super().save(*args, **kwargs)


@receiver(post_delete, sender=ImagenRegistro)
def borrar_archivo_imagen_registro(sender, instance, **kwargs):
    if instance.imagen:
        instance.imagen.delete(save=False)


class PasoRutina(models.Model):
    area            = models.ForeignKey(Area, on_delete=models.CASCADE, verbose_name=_("Area"), null=True, blank=True)
    plan_trabajo    = models.CharField(max_length=100, verbose_name=_("N° Plan de trabajo"), db_index=True)
    nombre_plan     = models.CharField(max_length=255, blank=True, verbose_name=_("Nombre del plan"))
    codigo_plan     = models.CharField(max_length=50, blank=True, verbose_name=_("Codigo del plan"))  
    secuencia       = models.PositiveIntegerField(verbose_name=_("Seq #"))
    descripcion     = models.CharField(max_length=200, verbose_name=_("Descripcion"))
    puntos_criticos = models.JSONField(default=list, blank=True, verbose_name=_("Puntos críticos"))   # [0, 2]: 0 obligatoria, 1 secuencia, 2 seguridad
    detalles        = models.TextField(blank=True, verbose_name=_("Detalles"))

    def __str__(self):
        return f"PT-{self.plan_trabajo} Paso {self.secuencia}: {self.descripcion}"

    class Meta:
        verbose_name = _("Paso de rutina")
        verbose_name_plural = _("Pasos de rutina")
        ordering = ['plan_trabajo', 'secuencia']
        unique_together = [['area', 'plan_trabajo', 'secuencia']]


class Rutina(models.Model):
    """Datos del encabezado del Excel de una rutina. Los pasos son los PasoRutina con la misma área y nº de plan.
    Las rutinas importadas antes de este modelo no tienen registro (la vista muestra "—")."""
    area             = models.ForeignKey(Area, on_delete=models.CASCADE, null=True, blank=True, verbose_name=_("Área"))
    plan_trabajo     = models.CharField(max_length=100, db_index=True, verbose_name=_("N° Plan de trabajo"))
    prioridad        = models.CharField(max_length=30, blank=True, verbose_name=_("Prioridad"))
    area_documento   = models.CharField(max_length=150, blank=True, verbose_name=_("Área del documento"))
    locacion         = models.CharField(max_length=200, blank=True, verbose_name=_("Locación"))
    creador          = models.CharField(max_length=150, blank=True, verbose_name=_("Creador"))
    codigo_documento = models.CharField(max_length=50, blank=True, verbose_name=_("Código del documento"))
    archivo_origen   = models.CharField(max_length=255, blank=True, verbose_name=_("Archivo de origen"))
    filas_omitidas   = models.PositiveIntegerField(default=0, verbose_name=_("Filas omitidas"))
    rango_omitidas   = models.CharField(max_length=30, blank=True, verbose_name=_("Rango de filas omitidas"))   # "14–20"
    leyenda_puntos   = models.JSONField(default=dict, blank=True, verbose_name=_("Leyenda de puntos críticos"))   # {"0": "...", "1": "...", "2": "..."}

    def __str__(self):
        return f"PT-{self.plan_trabajo} ({self.area})"

    class Meta:
        verbose_name = _("Rutina")
        verbose_name_plural = _("Rutinas")
        unique_together = [['area', 'plan_trabajo']]


class Responsable(models.Model):
    area          = models.ForeignKey(Area, on_delete=models.CASCADE, verbose_name=_("Area"))
    numero_nomina = models.CharField(max_length=20, verbose_name=_("Numero de nomina"))
    nombre        = models.CharField(max_length=100, verbose_name=_("Nombre"))
    apellidos     = models.CharField(max_length=100, verbose_name=_("Apellidos"))
    posicion      = models.CharField(max_length=100, blank=True, verbose_name=_("Posicion"))
    activo        = models.BooleanField(default=True, verbose_name=_("Activo"))
    eliminado     = models.BooleanField(default=False, verbose_name=_("Eliminado"))
    creado_en     = models.DateTimeField(auto_now_add=True, verbose_name=_("Fecha de registro"))
    modificado_en = models.DateTimeField(auto_now=True, verbose_name=_("Ultima edicion"))

    def nombre_completo(self):
        return f"{self.nombre} {self.apellidos}"

    def nomina_visible(self):
        """Nómina sin la marca interna '~E<id>' que se le pone a una ficha archivada para liberar el número."""
        return self.numero_nomina.split('~E')[0]

    def __str__(self):
        return f"{self.numero_nomina} - {self.nombre} {self.apellidos}"

    class Meta:
        verbose_name        = _("Responsable")
        verbose_name_plural = _("Responsables")
        ordering            = ['area', 'apellidos', 'nombre']
        unique_together     = [['area', 'numero_nomina']]


class AccesoMto(models.Model):
    usuario = models.OneToOneField(User, on_delete=models.CASCADE, related_name='acceso_mto')
    activo  = models.BooleanField(default=True, verbose_name=_("Acceso a Gestión de Mantenimiento"))
    areas   = models.ManyToManyField(Area, blank=True, verbose_name=_("Áreas permitidas"))

    # ── General ──
    ver_dashboard = models.BooleanField(default=False, verbose_name=_("Ver dashboard"))
    ver_backlog   = models.BooleanField(default=False, verbose_name=_("Ver backlog"))

    # ── Plan de mantenimiento ──
    ver_plan_mantenimiento      = models.BooleanField(default=False, verbose_name=_("Ver plan de mantenimiento"))
    editar_plan_mantenimiento   = models.BooleanField(default=False, verbose_name=_("Editar plan de mantenimiento"))
    eliminar_plan_mantenimiento = models.BooleanField(default=False, verbose_name=_("Eliminar plan de mantenimiento"))
    validar_plan_mantenimiento  = models.BooleanField(default=False, verbose_name=_("Validar plan de mantenimiento"))
    llenar_plan_mantenimiento   = models.BooleanField(default=False, verbose_name=_("Llenar plan de mantenimiento"))

    # ── Rutinas ──
    ver_rutinas      = models.BooleanField(default=False, verbose_name=_("Ver rutinas"))
    editar_rutinas   = models.BooleanField(default=False, verbose_name=_("Editar rutinas"))
    eliminar_rutinas = models.BooleanField(default=False, verbose_name=_("Eliminar rutinas"))

    # ── Seguimiento ──
    ver_seguimiento      = models.BooleanField(default=False, verbose_name=_("Ver seguimiento"))
    editar_seguimiento   = models.BooleanField(default=False, verbose_name=_("Editar seguimiento"))
    eliminar_seguimiento = models.BooleanField(default=False, verbose_name=_("Eliminar seguimiento"))
    validar_seguimiento  = models.BooleanField(default=False, verbose_name=_("Validar seguimiento"))
    llenar_seguimiento   = models.BooleanField(default=False, verbose_name=_("Llenar seguimiento"))
    
    # ── Responsables ──
    ver_responsables      = models.BooleanField(default=False, verbose_name=_("Ver responsables"))
    editar_responsables   = models.BooleanField(default=False, verbose_name=_("Editar responsables"))
    eliminar_responsables = models.BooleanField(default=False, verbose_name=_("Eliminar responsables"))

    # ── Bitácora ──
    ver_bitacora      = models.BooleanField(default=False, verbose_name=_("Ver bitácora"))
    editar_bitacora   = models.BooleanField(default=False, verbose_name=_("Editar bitácora"))
    eliminar_bitacora = models.BooleanField(default=False, verbose_name=_("Eliminar bitácora"))

    # ── Inventario ──
    ver_inventario      = models.BooleanField(default=False, verbose_name=_("Ver inventario"))
    editar_inventario   = models.BooleanField(default=False, verbose_name=_("Editar inventario"))
    eliminar_inventario = models.BooleanField(default=False, verbose_name=_("Eliminar inventario"))

    # ── Seguimiento de refacciones ──
    ver_seguimiento_refaccion      = models.BooleanField(default=False, verbose_name=_("Ver seguimiento de refacciones"))
    editar_seguimiento_refaccion   = models.BooleanField(default=False, verbose_name=_("Editar seguimiento de refacciones"))
    eliminar_seguimiento_refaccion = models.BooleanField(default=False, verbose_name=_("Eliminar seguimiento de refacciones"))

    # ── Seguimiento de servicios ──
    ver_seguimiento_servicio      = models.BooleanField(default=False, verbose_name=_("Ver seguimiento de servicios"))
    editar_seguimiento_servicio   = models.BooleanField(default=False, verbose_name=_("Editar seguimiento de servicios"))
    eliminar_seguimiento_servicio = models.BooleanField(default=False, verbose_name=_("Eliminar seguimiento de servicios"))

    # ── Documentación general ──
    ver_documentacion      = models.BooleanField(default=False, verbose_name=_("Ver documentación"))
    editar_documentacion   = models.BooleanField(default=False, verbose_name=_("Editar documentación"))
    eliminar_documentacion = models.BooleanField(default=False, verbose_name=_("Eliminar documentación"))


    def __str__(self):
        return f"{self.usuario.username} — MTO"

    class Meta:
        verbose_name = _("Acceso MTO")


class HistorialRutina(models.Model):
    ACCION_CHOICES = [
        ('importar',  _('Importar')),
        ('eliminar',  _('Eliminar')),
    ]

    usuario         = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, verbose_name=_("Usuario"))
    accion          = models.CharField(max_length=20, choices=ACCION_CHOICES, verbose_name=_("Acción"))
    area            = models.ForeignKey(Area, on_delete=models.SET_NULL, null=True, blank=True, verbose_name=_("Área"))
    plan_trabajo    = models.CharField(max_length=100, blank=True, verbose_name=_("N° Plan de trabajo"))
    codigo_plan     = models.CharField(max_length=50, blank=True, verbose_name=_("Código del plan"))
    nombre_plan     = models.CharField(max_length=255, blank=True, verbose_name=_("Nombre del plan"))
    pasos_afectados = models.PositiveIntegerField(default=0, verbose_name=_("Pasos afectados"))
    motivo          = models.TextField(blank=True, verbose_name=_("Motivo"))
    fecha           = models.DateTimeField(auto_now_add=True, verbose_name=_("Fecha y hora"))

    def __str__(self):
        return f"{self.get_accion_display()} — Plan {self.plan_trabajo} por {self.usuario} ({self.fecha:%d/%m/%Y %H:%M})"

    class Meta:
        verbose_name = _("Historial de rutina")
        verbose_name_plural = _("Historial de rutinas")
        ordering = ['-fecha']

class SeguimientoOT(models.Model):
    TIPO_CHOICES = [
        ('correctiva', _('Correctiva')),
    ]
    ESTATUS_CHOICES = [
        ('pendiente',   _('Pendiente')),
        ('en_proceso',  _('En proceso')),
        ('completado',  _('Completado')),
    ]

    registro       = models.ForeignKey(
        'RegistroEjecucion', on_delete=models.CASCADE,
        related_name='seguimientos', verbose_name=_('Registro de ejecución')
    )
    tipo             = models.CharField(max_length=20, choices=TIPO_CHOICES, default='correctiva', verbose_name=_('Tipo'))
    problema         = models.TextField(verbose_name=_('Problema encontrado'))
    accion           = models.TextField(blank=True, default='', verbose_name=_('Acción realizada'))
    responsable      = models.CharField(max_length=100, blank=True, default='', verbose_name=_('Responsable'))
    fecha_compromiso = models.DateField(null=True, blank=True, verbose_name=_('Fecha compromiso'))
    estatus          = models.CharField(max_length=20, choices=ESTATUS_CHOICES, default='pendiente', verbose_name=_('Estatus'))
    notas            = models.TextField(blank=True, default='', verbose_name=_('Notas adicionales'))
    creado_por       = models.ForeignKey('auth.User', on_delete=models.SET_NULL, null=True, blank=True, verbose_name=_('Creado por'))
    fecha_creacion   = models.DateTimeField(auto_now_add=True, verbose_name=_('Fecha de creación'))
    modificado       = models.DateTimeField(auto_now=True, null=True, blank=True, verbose_name=_('Última edición'))
    validado         = models.BooleanField(default=False, verbose_name=_('Validado'))

    class Meta:
        ordering = ['-fecha_creacion']
        verbose_name = _('Seguimiento de OT')
        verbose_name_plural = _('Seguimientos de OT')

    def __str__(self):
        return f"Seguimiento {self.registro} — {self.get_tipo_display()} — {self.get_estatus_display()}"
    
class SeguimientoManual(models.Model):
    TIPO_CHOICES = [
        ('correctiva', _('Correctiva')),
    ]
    ESTATUS_CHOICES = [
        ('pendiente',  _('Pendiente')),
        ('en_proceso', _('En proceso')),
        ('completado', _('Completado')),
    ]

    consecutivo      = models.PositiveIntegerField(unique=True, verbose_name=_('Consecutivo'))
    area             = models.ForeignKey('Area', on_delete=models.PROTECT, null=True, blank=True, verbose_name=_('Área'))
    tipo             = models.CharField(max_length=20, choices=TIPO_CHOICES, default='correctiva')
    problema         = models.TextField(verbose_name=_('Problema encontrado'))
    accion           = models.TextField(blank=True, default='', verbose_name=_('Acción realizada'))
    responsable      = models.CharField(max_length=100, blank=True, default='', verbose_name=_('Responsable'))
    fecha_compromiso = models.DateField(null=True, blank=True, verbose_name=_('Fecha compromiso'))
    estatus          = models.CharField(max_length=20, choices=ESTATUS_CHOICES, default='pendiente')
    notas            = models.TextField(blank=True, default='', verbose_name=_('Notas adicionales'))
    creado_por       = models.ForeignKey('auth.User', on_delete=models.SET_NULL, null=True, blank=True)
    fecha_creacion   = models.DateTimeField(auto_now_add=True)
    validado         = models.BooleanField(default=False, verbose_name=_('Validado'))

    class Meta:
        ordering = ['-consecutivo']
        verbose_name = _('Seguimiento manual')
        verbose_name_plural = _('Seguimientos manuales')

    @property
    def no_orden(self):
        return f"M{self.consecutivo:08d}"

    def __str__(self):
        return f"{self.no_orden} — {self.get_estatus_display()}"
    

def imagen_seguimiento_upload_path(instance, filename):
    tipo = 'ot' if instance.seguimiento_ot_id else 'manual'
    obj_id = instance.seguimiento_ot_id or instance.seguimiento_manual_id
    return f'seguimientos/{tipo}/{obj_id}/{filename}'


class ImagenSeguimiento(models.Model):
    seguimiento_ot      = models.ForeignKey(SeguimientoOT, on_delete=models.CASCADE,
                                            related_name='imagenes', null=True, blank=True)
    seguimiento_manual  = models.ForeignKey(SeguimientoManual, on_delete=models.CASCADE,
                                             related_name='imagenes', null=True, blank=True)
    imagen      = models.ImageField(upload_to=imagen_seguimiento_upload_path, verbose_name='Imagen')
    subida_en   = models.DateTimeField(auto_now_add=True, verbose_name='Fecha de subida')

    class Meta:
        verbose_name = 'Imagen de seguimiento'
        verbose_name_plural = 'Imágenes de seguimiento'
        ordering = ['subida_en']

    def __str__(self):
        return f'Imagen seguimiento — {self.subida_en:%d/%m/%Y}'

    def save(self, *args, **kwargs):
        if self.imagen and not self.imagen._committed:
            contenido_jpeg, _ = comprimir_imagen_pil(self.imagen)
            if contenido_jpeg is not None:
                nombre_base  = os.path.splitext(self.imagen.name)[0]
                nuevo_nombre = f'{nombre_base}.jpg'
                self.imagen.save(nuevo_nombre, ContentFile(contenido_jpeg), save=False)
        super().save(*args, **kwargs)


@receiver(post_delete, sender=ImagenSeguimiento)
def borrar_archivo_imagen_seguimiento(sender, instance, **kwargs):
    if instance.imagen:
        instance.imagen.delete(save=False)

# ── Documentación general ──

EXTENSIONES_IMAGEN_DOCUMENTO = ['jpg', 'jpeg', 'png', 'webp']
EXTENSIONES_DOCUMENTO_PERMITIDAS = ['pdf', 'xlsx', 'xls', 'docx', 'doc', 'pptx', 'ppt'] + EXTENSIONES_IMAGEN_DOCUMENTO
DOCUMENTO_TAMANO_MAX = 25 * 1024 * 1024         # 25 MB — documentos (PDF/Excel/Word/PowerPoint)
DOCUMENTO_IMAGEN_TAMANO_MAX = 10 * 1024 * 1024  # 10 MB — imágenes; se comprimen al guardar


def validar_tamano_documento(archivo):
    if archivo.size > DOCUMENTO_TAMANO_MAX:
        raise ValidationError(_("El archivo no puede superar 25 MB."))


def documento_upload_path(instance, filename):
    return f'documentacion/{instance.carpeta_id}/{filename}'


MAX_PROFUNDIDAD_CARPETAS = 8  # niveles 0..3 (raíz=0). Cambiar solo esta constante para permitir más/menos.


class Carpeta(models.Model):
    parent = models.ForeignKey('self', null=True, blank=True, on_delete=models.CASCADE,
                                related_name='subcarpetas', verbose_name=_("Carpeta padre"))
    codigo = models.CharField(max_length=30, blank=True, default='', verbose_name=_("Código"))
    nombre = models.CharField(max_length=100, verbose_name=_("Nombre"))
    creado_por = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, verbose_name=_("Creado por"))
    creado_en = models.DateTimeField(auto_now_add=True, verbose_name=_("Creado en"))

    class Meta:
        verbose_name = _("Carpeta de documentos")
        verbose_name_plural = _("Carpetas de documentos")
        ordering = ['nombre']
        unique_together = [('parent', 'nombre')]

    def __str__(self):
        return self.nombre

    def ruta_ancestros(self):
        """Ancestros desde la raíz hasta el padre directo (sin incluirse a sí misma)."""
        ancestros = []
        p = self.parent
        while p:
            ancestros.append(p)
            p = p.parent
        ancestros.reverse()
        return ancestros

    @property
    def nivel(self):
        return len(self.ruta_ancestros())


class Documento(models.Model):
    carpeta     = models.ForeignKey(Carpeta,
                                    on_delete=models.CASCADE,
                                    related_name='documentos',
                                    verbose_name=_("Carpeta"))
    nombre      = models.CharField(max_length=200, verbose_name=_("Nombre"))
    descripcion = models.CharField(max_length=300, blank=True, verbose_name=_("Descripción"))
    archivo     = models.FileField(
        upload_to=documento_upload_path,
        validators=[
            FileExtensionValidator(allowed_extensions=EXTENSIONES_DOCUMENTO_PERMITIDAS),
            validar_tamano_documento,
        ],
        verbose_name=_("Archivo"),
    )
    subido_por = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, verbose_name=_("Subido por"))
    subido_en  = models.DateTimeField(auto_now_add=True, verbose_name=_("Subido en"))

    class Meta:
        verbose_name = _("Documento")
        verbose_name_plural = _("Documentos")
        ordering = ['-subido_en']

    def __str__(self):
        return f'{self.nombre} ({self.carpeta.nombre})'

    def save(self, *args, **kwargs):
        if self.archivo and not self.archivo._committed:
            ext = os.path.splitext(self.archivo.name)[1].lstrip('.').lower()
            if ext in EXTENSIONES_IMAGEN_DOCUMENTO:
                contenido_jpeg, _nombre = comprimir_imagen_pil(self.archivo)
                if contenido_jpeg is not None:
                    nombre_base  = os.path.splitext(self.archivo.name)[0]
                    nuevo_nombre = f'{nombre_base}.jpg'
                    self.archivo.save(nuevo_nombre, ContentFile(contenido_jpeg), save=False)
        super().save(*args, **kwargs)

    @property
    def es_pdf(self):
        return self.archivo.name.lower().endswith('.pdf')

    @property
    def es_imagen(self):
        return self.extension.lower() in EXTENSIONES_IMAGEN_DOCUMENTO

    @property
    def extension(self):
        return os.path.splitext(self.archivo.name)[1].lstrip('.').upper()

    @property
    def tamano_legible(self):
        try:
            tamano = self.archivo.size
        except (OSError, ValueError):
            return '—'
        if tamano < 1024:
            return f'{tamano} B'
        if tamano < 1024 * 1024:
            return f'{tamano / 1024:.1f} KB'
        return f'{tamano / (1024 * 1024):.1f} MB'

    @property
    def color_extension(self):
        ext = self.extension.lower()
        if ext == 'pdf':
            return {'bg': '#FEE2E2', 'color': '#DC2626'}
        if ext in ('xlsx', 'xls'):
            return {'bg': '#D1FAE5', 'color': '#059669'}
        if ext in ('docx', 'doc'):
            return {'bg': '#DBEAFE', 'color': '#1D4ED8'}
        if ext in ('pptx', 'ppt'):
            return {'bg': '#FEF3C7', 'color': '#D97706'}
        if ext in EXTENSIONES_IMAGEN_DOCUMENTO:
            return {'bg': '#F3E8FF', 'color': '#7C3AED'}
        return {'bg': 'var(--surface)', 'color': 'var(--text-3)'}

    @property
    def tipo_icono(self):
        ext = self.extension.lower()
        if ext == 'pdf':
            return 'pdf'
        if ext in ('xlsx', 'xls'):
            return 'excel'
        if ext in ('docx', 'doc'):
            return 'word'
        if ext in ('pptx', 'ppt'):
            return 'powerpoint'
        if ext in EXTENSIONES_IMAGEN_DOCUMENTO:
            return 'imagen'
        return 'otro'


@receiver(post_delete, sender=Documento)
def borrar_archivo_documento(sender, instance, **kwargs):
    if instance.archivo:
        instance.archivo.delete(save=False)


class Bitacora(models.Model):
    area                = models.ForeignKey(Area, on_delete=models.CASCADE, verbose_name=_("Área"))
    fecha               = models.DateField(verbose_name=_("Fecha"))
    equipo              = models.CharField(max_length=100, blank=True, verbose_name=_("Equipo"))
    actividad_realizada = models.CharField(max_length=300, verbose_name=_("Actividad realizada"))
    pendiente           = models.CharField(max_length=200, blank=True, verbose_name=_("Pendiente"))
    responsable         = models.CharField(max_length=200, blank=True, verbose_name=_("Responsable"))
    responsable2        = models.CharField(max_length=200, blank=True, default='', verbose_name=_("Segundo responsable"))
    creado_en           = models.DateTimeField(auto_now_add=True)
    modificado_en       = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.fecha} — {self.actividad_realizada[:50]}"

    class Meta:
        verbose_name        = _("Bitácora")
        verbose_name_plural = _("Bitácoras")
        ordering            = ['-fecha', '-creado_en']


def imagen_bitacora_upload_path(instance, filename):
    return f'bitacora/{instance.bitacora_id}/{filename}'


class ImagenBitacora(models.Model):
    bitacora  = models.ForeignKey(Bitacora, on_delete=models.CASCADE, related_name='imagenes', verbose_name=_("Bitácora"))
    imagen    = models.ImageField(upload_to=imagen_bitacora_upload_path, verbose_name=_("Imagen"))
    subida_en = models.DateTimeField(auto_now_add=True, verbose_name=_("Fecha de subida"))

    class Meta:
        verbose_name = _("Imagen de bitácora")
        verbose_name_plural = _("Imágenes de bitácora")
        ordering = ['subida_en']

    def __str__(self):
        return f'Imagen bitácora #{self.bitacora_id} — {self.subida_en:%d/%m/%Y}'

    def save(self, *args, **kwargs):
        if self.imagen and not self.imagen._committed:
            contenido_jpeg, _ = comprimir_imagen_pil(self.imagen)
            if contenido_jpeg is not None:
                nombre_base  = os.path.splitext(self.imagen.name)[0]
                nuevo_nombre = f'{nombre_base}.jpg'
                self.imagen.save(nuevo_nombre, ContentFile(contenido_jpeg), save=False)
        super().save(*args, **kwargs)


@receiver(post_delete, sender=ImagenBitacora)
def borrar_archivo_imagen_bitacora(sender, instance, **kwargs):
    if instance.imagen:
        instance.imagen.delete(save=False)