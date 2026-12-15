from django import template
from paros_app.models import Area

register = template.Library()

@register.simple_tag(takes_context=True)
def get_areas(context):
    request = context.get('request')
    if not request:
        return Area.objects.all()
    user = request.user
    if user.is_superuser:
        return Area.objects.all()
    try:
        perfil = user.perfil
        if perfil.es_admin:
            return Area.objects.all()
        areas_permitidas = perfil.areas_permitidas.all()
        if areas_permitidas.exists():
            return areas_permitidas
        return Area.objects.none()  # sin áreas = ninguna en menú
    except Exception:
        return Area.objects.all()


@register.filter
def semana_iso(fecha):
    """Devuelve el número de semana ISO 8601 de una fecha."""
    try:
        return fecha.isocalendar()[1]
    except Exception:
        return 


@register.simple_tag
def funciones_app():
    """Módulos del modal «Qué puedo hacer en la app» con su conteo n (número de funciones).
    El contenido se edita en menu_app/funciones_app.py."""
    from menu_app.funciones_app import MODULOS
    return [dict(m, n=len(m['funciones'])) for m in MODULOS]


@register.simple_tag(takes_context=True)
def area_unica_usuario(context):
    """Nombre del área del usuario para el encabezado del perfil: solo si tiene exactamente una
    en areas_permitidas; si tiene varias, ninguna o no tiene perfil, devuelve ''. Una sola consulta."""
    request = context.get('request')
    perfil = getattr(getattr(request, 'user', None), 'perfil', None) if request else None
    if perfil is None:
        return ''
    areas = list(perfil.areas_permitidas.all()[:2])
    return areas[0].nombre if len(areas) == 1 else ''