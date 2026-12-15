"""
Panel «Cómo se calcula» de Indicadores de producción (escritorio · spec 38D-b).

Aquí vive la ÚNICA definición de las fórmulas que enseña el panel: qué variables lleva cada
indicador, si es fracción o sumatoria, su descripción y de dónde sale cada dato.
Los números NO se recalculan: salen del dict que ya arman _kpis_para_rango /
_kpis_hora_hora_para_rango (totales del periodo con los filtros actuales), así que el panel
y la gráfica no se pueden desalinear. Si cambia una fórmula en indicadores_produccion.py,
hay que cambiar su ficha aquí.
"""
from django.utils.formats import date_format
from django.utils.translation import gettext as _

# Sentido de la meta (igual que _fuera_de_target): Downtime y MTTR cumplen por debajo,
# Disponibilidad y MTBF cumplen igual o arriba. Los demás no tienen meta.
SENTIDO_META = {'downtime': '<', 'mttr': '<', 'disponibilidad': '≥', 'mtbf': '≥', 'eficiencia_skids': '≥'}
UNIDAD = {'downtime': '%', 'disponibilidad': '%', 'mttr': 'min', 'mtbf': 'h', 't_muerto_mant': 'min', 'planeado': 'min',
          'eficiencia_skids': '%'}


def _num(v):
    """20160 → '20,160' · 53.2 → '53.2' · None → '—'."""
    if v is None:
        return '—'
    v = float(v)
    return f'{v:,.0f}' if v == int(v) else f'{v:,.1f}'


def _con_unidad(v, unidad):
    return '—' if v is None else f'{_num(v)} {unidad}'


def formulas_indicadores(kpis, datos_dias, targets, es_area_hh, d_desde, d_hasta, fuera_de_target):
    """Fichas del panel para el periodo. `kpis` es el dict de _kpis_para_rango (con 'muerto',
    'n_paros_mant' y 'equipos'); `targets` el {indicador: valor} del mes; `fuera_de_target`
    es _fuera_de_target (se pasa para no importar en círculo)."""

    # ── Variables: nombre, de dónde sale y su valor en el periodo ──
    nombre = {
        'muerto':  _('Tiempo de paro del área') if es_area_hh else _('Tiempo de paro'),
        'plan':    _('Tiempo registrado') if es_area_hh else _('Tiempo programado'),
        'mant':    _('Minutos de paro de mantenimiento'),
        'mant':    _('Minutos de paro de mantenimiento'),
        'n_mant':  _('Número de paros de mantenimiento'),
        'equipos': _('Equipos'),
        'skids':   _('Skids corridos'),
        'horas':   _('Horas corridas'),
    }
    origen = {
        'muerto':  (_('minutos de todos los paros aceptados del área en cada día, sin filtrar por equipo ni horario') if es_area_hh else
                    _('minutos de los paros aceptados de cada equipo que empezaron dentro de su horario')),
        'plan':    (_('horas con producción capturada en Hora x hora (turnos día y noche) × 60') if es_area_hh else
                    _('suma de (hora fin − hora inicio) de cada registro de producción')),
        'mant':    _('minutos de los paros aceptados con responsable Mantenimiento o Robótica'),
        'n_mant':  _('cuántos paros aceptados tuvieron responsable Mantenimiento o Robótica'),
        'equipos': _('equipos distintos con registro en el periodo'),
        'skids':   _('suma de los skids capturados en Hora x hora (turnos día y noche)'),
        'horas':   _('horas con producción capturada en Hora x hora (turnos día y noche)'),
    }
    valor = {
        'muerto':  kpis.get('muerto'),
        'plan':    kpis.get('planeado'),
        'mant':    kpis.get('t_muerto_mant'),
        'n_mant':  kpis.get('n_paros_mant'),
        'equipos': kpis.get('equipos'),
        'skids':   kpis.get('skids'),
        'horas':   kpis.get('horas'),
    }
    sufijo = {'muerto': ' min', 'plan': ' min', 'mant': ' min', 'n_mant': '', 'equipos': '', 'skids': '', 'horas': ' h'}

    # Áreas que capturan por sub área o por línea: se cuentan sub áreas / líneas en lugar de equipos
    unidad = kpis.get('unidad', 'equipo')
    if unidad in ('sub_area', 'linea') and not es_area_hh:
        nombre['equipos'] = _('Sub áreas') if unidad == 'sub_area' else _('Líneas')
        origen['equipos'] = (_('sub áreas distintas con registro en el periodo') if unidad == 'sub_area'
                             else _('líneas distintas con registro en el periodo'))
        origen['muerto']  = _('minutos de los paros aceptados de los equipos de cada registro, del mismo turno y que empezaron dentro de su horario')

    hay_datos = valor['plan'] is not None
    n_mant = valor['n_mant'] or 0

    def var(clave, suma=False):
        # suma=True: la variable es un total del periodo y lleva Σ delante
        return {'v': clave, 'l': nombre[clave], 's': suma}

    def op(simbolo):
        return {'op': simbolo}

    def k(texto):
        return {'k': texto}

    def fila_var(clave):
        v = valor[clave]
        return {'v': clave, 'l': nombre[clave], 'origen': origen[clave],
                'valor': '—' if v is None else f'{_num(v)}{sufijo[clave]}'}

    # Sumatorias: los primeros días con registro, y "+ …" si hay más (es parte de la fórmula)
    dias = [d for d in datos_dias if d.get('tiene_registros')]

    def sumandos(campo):
        if not dias:
            return ''
        txt = ' + '.join(_num(d.get(campo) or 0) for d in dias[:3])
        return txt + (' + …' if len(dias) > 3 else '')

    # Texto para lector de pantalla: "Downtime igual a tiempo de paro entre tiempo programado por 100"
    palabras_op = {'−': _('menos'), '×': _('por')}

    def leer(tokens):
        partes = []
        for t in tokens:
            if 'v' in t:
                 partes.append((_('la suma de') + ' ' if t.get('s') else '') + t['l'].lower())
            elif 'op' in t:
                partes.append(palabras_op.get(t['op'], t['op']))
            else:
                partes.append(t['k'])
        return ' '.join(partes)

    def ficha(clave, nombre_ind, nombre_seg, corto, desc, tipo, num, den=(), x100=False,
              num_txt='', den_txt='', variables=(), nota=''):
        res = kpis.get(clave)
        u = UNIDAD[clave]
        meta = targets.get(clave) if clave in SENTIDO_META else None
        if res is None:
            estado, meta_txt = 'sin', _('Sin registros en el periodo')
        elif meta is None:
            estado, meta_txt = 'sin', _('Sin meta definida')
        else:
            meta = float(meta)
            fuera = fuera_de_target(clave, res, meta)
            estado = 'mal' if fuera else 'ok'
            meta_fmt = f'{SENTIDO_META[clave]} {_num(meta)} {u}'
            meta_txt = (_('Meta {meta} · no cumple') if fuera else _('Meta {meta} · cumple')).format(meta=meta_fmt)

        if tipo == 'frac':
            aria = _('{a} igual a {b} entre {c}').format(a=corto, b=leer(num), c=leer(den))
        else:
            aria = _('{a} igual a la suma de {b} de cada día').format(a=corto, b=leer(num))
        if x100:
            aria += ' ' + _('por 100')

        return {
            'clave': clave, 'nombre': nombre_ind, 'nombre_seg': nombre_seg,
            'unidad_seg': '%' if u == '%' else f'({u})',
            'corto': corto, 'desc': desc, 'tipo': tipo, 'num': list(num), 'den': list(den), 'x100': x100,
            # Sin datos (o MTTR sin paros de mantenimiento) no hay cuenta que enseñar: solo el resultado
            'num_txt': num_txt if (hay_datos and res is not None) else '',
            'den_txt': den_txt,
            'resultado': _con_unidad(res, u), 'estado': estado, 'meta_txt': meta_txt,
            'vars': [fila_var(c) for c in variables], 'nota': nota, 'aria': aria,
        }

    p, m, mt = _num(valor['plan']), _num(valor['muerto']), _num(valor['mant'])
    
    # Textos que cambian en el área de Hora x hora (sin registros de producción ni equipos)
    if es_area_hh:
        desc_dt   = _('Qué porcentaje del tiempo registrado en Hora x hora estuvo detenido por paros.')
        desc_disp = _('Qué porcentaje del tiempo registrado en Hora x hora el área estuvo disponible para producir.')
        desc_mtbf = _('Tiempo medio entre fallas: cuántas horas opera en promedio el área entre un paro de mantenimiento y otro.')
        desc_plan = _('Total de minutos con producción registrada en Hora x hora en el periodo.')
        nota_plan = _('Es el mismo tiempo registrado que usan Downtime y Disponibilidad.')
        nota_sin  = _('No hubo paros de mantenimiento en el periodo, así que se usa todo el tiempo registrado.')
    else:
        desc_dt   = _('Qué porcentaje del tiempo programado estuvo detenido por paros.')
        desc_disp = _('Qué porcentaje del tiempo programado el equipo estuvo disponible para producir.')
        desc_mtbf = _('Tiempo medio entre fallas: cuántas horas opera en promedio cada equipo entre un paro de mantenimiento y otro.')
        desc_plan = _('Total de minutos programados para producir en el periodo.')
        nota_plan = _('Es el mismo tiempo programado que usan Downtime y Disponibilidad.')
        nota_sin  = _('No hubo paros de mantenimiento en el periodo, así que se usa todo el tiempo programado.')
    
    fichas = [
        ficha('downtime', _('Downtime %'), _('Downtime'), _('Downtime'),
            desc_dt, 
            'frac', [var('muerto', True)], [var('plan', True)], x100=True,
            num_txt=m, den_txt=p, variables=('muerto', 'plan')),

        ficha('disponibilidad', _('Disponibilidad %'), _('Disponibilidad'), _('Disponibilidad'),
            desc_disp,
            'frac', [var('plan', True), op('−'), var('muerto', True)], [var('plan', True)], x100=True,
            num_txt=f'{p} − {m}', den_txt=p, variables=('plan', 'muerto')),
    ]

    # MTTR: sin paros de mantenimiento se toma como 0 (no hay cuenta que mostrar)
    fichas.append(ficha(
        'mttr', _('MTTR (min)'), 'MTTR', 'MTTR',
        _('Tiempo medio de reparación: cuánto dura en promedio un paro de mantenimiento.'),
        'frac', [var('mant', True)], [var('n_mant', True)],
        num_txt=mt if n_mant else '', den_txt=_num(n_mant), variables=('mant', 'n_mant'),
        nota='' if n_mant or not hay_datos else
             _('No hubo paros de mantenimiento en el periodo, así que el MTTR se toma como 0.')))

    # MTBF: × 60 pasa los minutos a horas; fuera de Hora x hora se divide entre los equipos
    if es_area_hh:
        den_eq, den_eq_txt = [], ''
        nota_eq = _('El área de Hora x hora se cuenta como una sola línea, sin dividir entre equipos.')
    else:
        den_eq, den_eq_txt = [var('equipos'), op('×')], f"{_num(valor['equipos'])} × "
        nota_eq = {'sub_area': _('Se divide entre el número de sub áreas para que sea el promedio por sub área.'),
                   'linea':    _('Se divide entre el número de líneas para que sea el promedio por línea.')}.get(
                       unidad, _('Se divide entre el número de equipos para que sea el promedio por equipo.'))
    nota_60 = _('El 60 pasa los minutos a horas.')
    
    # Siempre la fórmula completa; sin paros de mantenimiento no se enseña la cuenta (sería ÷ 0),
    # solo el resultado (todo el tiempo ÷ 60) y la nota que lo explica, igual que el MTTR
    fichas.append(ficha(
        'mtbf', _('MTBF (h)'), 'MTBF', 'MTBF',
        desc_mtbf,
        'frac', [var('plan', True), op('−'), var('mant', True)], [var('n_mant', True), op('×')] + den_eq + [k('60')],
        num_txt=f'{p} − {mt}' if n_mant else '', den_txt=f'{_num(n_mant)} × {den_eq_txt}60',
        variables=('plan', 'mant', 'n_mant') + (() if es_area_hh else ('equipos',)),
        nota=' '.join(x for x in (
            nota_sin if (hay_datos and not n_mant) else '',
            nota_60, nota_eq) if x)))
    

    fichas += [
        ficha('t_muerto_mant', _('Tiempo perdido mantenimiento (min)'), _('Tiempo perdido mantenimiento'), _('T. perdido'),
            _('Total de minutos de paro atribuidos a Mantenimiento o Robótica en el periodo.'),
            'suma', [var('mant')], num_txt=sumandos('t_muerto_mant'), variables=('mant',)),

        ficha('planeado', _('Tiempo de planificación (min)'), _('Tiempo de planificación'), _('T. planificación'),
            desc_plan,
            'suma', [var('plan')], num_txt=sumandos('planeado'), variables=('plan',),
            nota=nota_plan),
    ]

    # Eficiencia de skids: solo en el área de Hora x hora (skids corridos ÷ (horas corridas × 65) × 100)
    if es_area_hh:
        sph = str(kpis.get('skids_por_hora', 65))
        fichas.append(ficha(
            'eficiencia_skids', _('Eficiencia de skids %'), _('Eficiencia de skids'), _('Eficiencia'),
            _('Qué porcentaje de los skids esperados se corrió: {n} skids por cada hora con producción capturada.').format(n=sph),
            'frac', [var('skids', True)], [var('horas', True), op('×'), k(sph)], x100=True,
            num_txt=_num(valor['skids']), den_txt=f"{_num(valor['horas'])} × {sph}",
            variables=('skids', 'horas'),
            nota=_('Se esperan {n} skids por hora corrida. La pantalla de Hora x hora calcula su propia eficiencia con su meta de skids.').format(n=sph)))

    if (d_desde.year, d_desde.month) == (d_hasta.year, d_hasta.month):
        periodo = date_format(d_desde, 'F Y')
    else:
        periodo = f'{d_desde:%d/%m/%y} – {d_hasta:%d/%m/%y}'

    return {'periodo': periodo, 'fichas': fichas}
