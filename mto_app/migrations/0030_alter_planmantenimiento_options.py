# Plan de mantenimiento ordenado por área, locación, N° de plan, actividad y código
# (solo cambia el orden por defecto; no toca la BD). El N° de plan es texto: los numéricos van primero
# y en orden numérico ('2' antes que '10'), los que no son número al final.

from django.db import migrations, models
from django.db.models.functions import Length

class Migration(migrations.Migration):

    dependencies = [
        ('mto_app', '0029_rutina_pasorutina_puntos_criticos'),
    ]

    operations = [
        migrations.AlterModelOptions(
            name='planmantenimiento',
             options={
                'ordering': [
                    'area', 'locacion',
                    models.OrderBy(models.Case(models.When(plan_trabajo__regex=r'^\d+$', then=models.Value(0)),
                                               default=models.Value(1), output_field=models.IntegerField())),
                    models.OrderBy(models.Case(models.When(plan_trabajo__regex=r'^\d+$', then=Length('plan_trabajo')),
                                               default=models.Value(0), output_field=models.IntegerField())),
                    'plan_trabajo', 'actividad', 'codigo',
                ],
                'verbose_name': 'Plan de mantenimiento',
                'verbose_name_plural': 'Planes de mantenimiento',
            },
        ),
    ]
