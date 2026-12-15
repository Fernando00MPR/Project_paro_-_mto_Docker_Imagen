/* indicadores_produccion.js — Indicadores de producción (solo escritorio; en celular la página muestra
   "no disponible"). Las dos gráficas son Chart.js 4; la tabla "Detalle por día" guarda cada fila por AJAX.
   Los filtros son el formulario GET #form-filtros (recargan); el resto se hace aquí sin recargar.
   Datos del <script> de la plantilla: LABELS, VALORES, TARGET, DATOS_DIAS, window.URLS, AREA_ID,
   INDICADOR_ACTUAL, TARGET_VALOR, RANGO_FILTROS, TXT_* e IPE_TXT (textos traducidos) y el JSON #ipe-ejes-mes
   (eje X de la gráfica por día).
   Endpoints: tendencia_indicadores · guardar_accion_dia · get_accion_dia · guardar_target.
   Depende de: Chart.js, SheetJS (Excel), html2canvas-pro (imagen), date_picker.js, showToast y
   abrirModalConAnimacion / cerrarModalConAnimacion (base_menu.html).
   Documentación: docs/flujos/09-indicadores-produccion.md.

   indicadores_produccion.js
   ├── 1. Textos y colores ─────────────── IPE_T (window.IPE_TXT; el español es respaldo) · colorIndigo
   ├── 2. Colapsar la tendencia ────────── toggleTendencia · localStorage 'tendencia-collapsed'
   ├── 3. Filtros ──────────────────────── togglePeriodo (Semana / Mes·Año / Desde·Hasta) · fs:cambio → formulario
   │                                         · fijarFilterSelect (Target recordado en el navegador)
   ├── 4. Conversión de fechas ─────────── fmtFecha (ISO → dd/mm/aa) · parseFecha (al revés)
   │
   ├── 5. Columna del indicador ────────── mostrarColumnaIndicador (Downtime / MTTR / MTBF)
   ├── 6. Valor y chip por día ─────────── poblarValoresTabla: ✓ dentro · ▲ fuera · tooltip · clase de la fila
   ├── 7. Indicador en gráfica ─────────── seleccionarIndicador → envía el formulario
   ├── 8. Gráfica por día ──────────────── fueraDeTarget · techoEjeMes · pluginTarget · crearGrafica · cambiarTipo
   │                                         descargarGrafica · descargarGraficaTendencia (PNG con fondo blanco)
   │
   ├── 9. Días sin registro y Target ───── toggleSinRegistros (interruptor) · aplicarFiltroTarget (Fuera/Dentro/Todos)
   ├── 10. Panel de columnas ───────────── toggleColPanel · toggleCol
   ├── 11. Estatus automático ──────────── ESTATUS_LABELS · deriveStatus (sin inicio p · sin cierre e · cerrada c)
   ├── 12. Responsable ─────────────────── autocompletado solo con usuarios existentes (popover, flechas, Enter, Esc)
   ├── 13-16. Guardar y cargar una fila ── datosDeFila · mostrarToast · guardarFila (POST) · cargarFila (GET)
   ├── 17. Chip de fechas ──────────────── renderCeldaRango: punto (menú) + "13/09–15/09" + "3d" (modal)
   ├── 18. Menú de estatus ─────────────── abrir / cerrar (clic fuera, Esc) · seleccionarEstatusMenu
   ├── 19. Modal de fechas ─────────────── abrir · validar · Duración · atajos · guardar (respeta el estatus a mano)
   ├── 20. ¿Descartar cambios? ─────────── modal en lugar de confirm()
   ├── 21. Modal Target ────────────────── abrir · guardarTarget → recarga
   ├── 22. Excel e imagen de la tabla ──── exportarExcel (encabezados traducidos) · descargarTablaImagen · autoGrowTextarea
   │
   ├── 23. Tendencia ───────────────────── Semana/Mes/Año · ‹ año › · cargarTendencia (JSON) · resalta el Período
   ├── 24. Estilo común de las gráficas ── estiloSerie · ejesIndicador · pluginColumnas · pluginValores · renderChartTendencia
   ├── 25. Inicio ──────────────────────── DOMContentLoaded: gráficas, tabla, eventos de cada fila y de los modales
   └── 26. Cambio de color o tema ──────── 'accentchange' → vuelve a crear las dos gráficas */


// ── 1. Textos y colores ─────────────────────────────────────────
// Textos traducidos: los manda la plantilla en window.IPE_TXT; el español de cada uso es solo respaldo
const IPE_T = window.IPE_TXT || {};
// Color de acento resuelto — Chart.js/canvas no entienden var(--indigo), necesitan el valor real
function colorIndigo() {
    return getComputedStyle(document.documentElement).getPropertyValue('--indigo').trim();
}

function colorIndigoRgba(alpha) {
    const hex = colorIndigo().replace('#', '');
    const r = parseInt(hex.substring(0, 2), 16);
    const g = parseInt(hex.substring(2, 4), 16);
    const b = parseInt(hex.substring(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
}

// ── 2. Colapsar la tendencia ─────────────────────────────────
function toggleTendencia() {
    const el   = document.getElementById('tendencia-content');
    const chev = document.getElementById('chev-tendencia');
    const collapsed = el.classList.toggle('collapsed');
    chev.style.transform = collapsed ? 'rotate(-90deg)' : 'rotate(0deg)';
    localStorage.setItem('tendencia-collapsed', collapsed ? '1' : '0');
    if (!collapsed) cargarTendencia();
}

if (localStorage.getItem('tendencia-collapsed') === '1') {
    document.addEventListener('DOMContentLoaded', () => {
        const el   = document.getElementById('tendencia-content');
        const chev = document.getElementById('chev-tendencia');
        if (el)   el.classList.add('collapsed');
        if (chev) chev.style.transform = 'rotate(-90deg)';
    });
}

// ── 3. Filtros de período ────────────────────────────────────
function togglePeriodo(v, autoSubmit) {
    document.getElementById('wrap-semana-num').style.display       = v === 'semana_num'  ? 'flex' : 'none';
    document.getElementById('wrap-mes-elegido').style.display      = v === 'mes_elegido' ? 'flex' : 'none';
    document.getElementById('wrap-anio-mes-elegido').style.display = v === 'mes_elegido' ? 'flex' : 'none';
    document.getElementById('wrap-desde').style.display            = v === 'custom'      ? 'flex' : 'none';
    document.getElementById('wrap-hasta').style.display            = v === 'custom'      ? 'flex' : 'none';

    if (autoSubmit && v === 'mes') {
        document.getElementById('form-filtros').submit();
    }
}


// Barra de filtros: los FilterSelect van sin name (no recargan solos). Al elegir, el valor va al input
// oculto de su data-ipe-input y se envía el formulario; Período primero muestra sus campos y Target
// solo filtra la tabla (localStorage).
document.addEventListener('fs:cambio', function (e) {
    const caja = e.target.closest('[data-ipe-param]');
    if (!caja) return;

    const param  = caja.dataset.ipeParam;
    const valor  = e.detail.value;
    const oculto = document.getElementById(caja.dataset.ipeInput);
    if (oculto) oculto.value = valor;

    // Otra área o sub área quita la línea y el equipo; otra línea quita el equipo (podrían no ser de ella)
    const dependientes = { area: ['ipe-in-sub_area', 'ipe-in-linea', 'ipe-in-equipo'],
                           sub_area: ['ipe-in-linea', 'ipe-in-equipo'], linea: ['ipe-in-equipo'] }[param] || [];
    dependientes.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    fijarFilterSelect(caja.querySelector('[data-fs]').id, valor);
    if (param === 'target')  { 
        aplicarFiltroTarget(); 
        return; 
    }
    if (param === 'periodo') { 
        togglePeriodo(valor, true); 
        return; 
    }
    document.getElementById('form-filtros').submit();
});

// Muestra en un FilterSelect un valor puesto desde el JS (el Target se recuerda en el navegador)
function fijarFilterSelect(id, valor) {
    const raiz = document.getElementById(id);
    const op   = raiz && raiz.querySelector(`.fs-op[data-value="${valor}"]`);
    if (!op) return;
    raiz.querySelector('input[type="hidden"]').value = valor;
    raiz.querySelectorAll('.fs-op').forEach(o => o.setAttribute('aria-selected', o === op ? 'true' : 'false'));
    
    const texto = op.querySelector('.fs-nombre').textContent;
    raiz.querySelector('.fs-valor').textContent = texto;
    raiz.querySelector('.fs-btn').setAttribute('aria-label', raiz.querySelector('.fs-label').textContent + ': ' + texto);
}


// ── 4. Conversión de fechas ──────────────────────────────────
function fmtFecha(val) {
    if (!val) return '';

    const [y, m, d] = val.split('-');
    if (!y || !m || !d) return '';
    return `${d}/${m}/${y.slice(2)}`;
}

function parseFecha(val) {
    if (!val) return '';

    const [d, m, y] = val.split('/');
    if (!d || !m || !y) return '';

    const year = y.length === 2 ? '20' + y : y;
    return `${year}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`;
}

// ── 5. Columna del indicador en la tabla ─────────────────────
function mostrarColumnaIndicador(ind) {
    const MAP = {
        'downtime':         'col-dt',
        'disponibilidad':   'col-dt',
        'mttr':             'col-mttr',
        'mtbf':             'col-mtbf',
        't_muerto_mant':    'col-mttr',
        'eficiencia_skids': 'col-dt',
    };
    ['col-dt', 'col-mttr', 'col-mtbf'].forEach(cls => {
        document.querySelectorAll('.' + cls).forEach(el => el.style.display = 'none');
    });

    const activa = MAP[ind] || 'col-dt';
    document.querySelectorAll('.' + activa).forEach(el => el.style.display = '');
}

// ── 6. Valor y chip del indicador por día (✓ dentro · ▲ fuera) ──
function poblarValoresTabla() {
    const ind = window.INDICADOR_ACTUAL;
    const UNIDADES = { 
        downtime:'%', 
        disponibilidad:   '%', 
        mttr:             ' min', 
        mtbf:             ' h', 
        t_muerto_mant:    ' min', 
        planeado:         ' min', 
        eficiencia_skids: '%'
    };
    const unidad = UNIDADES[ind] || '';
    const CLAVE = {
        downtime:         'dt', 
        disponibilidad:   'disp',
        mttr:             'mttr', 
        mtbf:             'mtbf', 
        t_muerto_mant:    'tmuerto',
        eficiencia_skids: 'ef'
    };
    const ID_MAP = {
        downtime:         'tdt', 
        disponibilidad:   'tdt',
        mttr:             'tmttr', 
        mtbf:             'tmtbf', 
        t_muerto_mant:    'tmttr',
        eficiencia_skids: 'tdt'
    };
    const clave  = CLAVE[ind]  || 'dt';
    const idPref = ID_MAP[ind] || 'tdt';

    DATOS_DIAS.forEach((d, i) => {
        const idx = i + 1;
        const td = document.getElementById(idPref + '-' + idx);
        if (!td) return;

        const tr = td.closest('tr');

        // Quitar clases previas
        tr.classList.remove('ind-sobre-target', 'ind-ok-target', 'ind-sin-datos');

        if (!d.tiene) {
            td.innerHTML = '<span class="val-na">—</span>';
            return;
        }
        if (d[clave] === null || d[clave] === undefined) {
            td.innerHTML = '<span class="val-na">—</span>';
            tr.classList.add('ind-sin-datos');
            return;
        }

        let esRed = false;
        if (window.TARGET_VALOR !== null) {
            if ((ind === 'downtime' || ind === 'mttr' || ind === 't_muerto_mant') && d[clave] >= window.TARGET_VALOR) esRed = true;
            if ((ind === 'disponibilidad' || ind === 'mtbf' || ind === 'eficiencia_skids') && d[clave] < window.TARGET_VALOR) esRed = true;
        }

        const valorMostrar = d[clave] === 0.01 ? 0 : d[clave];

        // Tooltip — solo si hay target configurado
        let tooltipHtml = '';
        if (window.TARGET_VALOR !== null) {
            const diff = Math.abs(valorMostrar - window.TARGET_VALOR).toFixed(1);
            if (esRed) {
                const esBajo = ind === 'disponibilidad' || ind === 'mtbf' || ind === 'eficiencia_skids';
                const titulo = esBajo ? (IPE_T.bajoTarget || 'Bajo el target de {t}') : (IPE_T.superaTarget || 'Supera el target de {t}');
                const limite = esBajo ? (IPE_T.bajoLimite || '{d} bajo el límite') : (IPE_T.sobreLimite || '{d} sobre el límite');
                tooltipHtml = `<div class="badge-tooltip">
                    <div style="color:#A32D2D;font-weight:500">${titulo.replace('{t}', window.TARGET_VALOR + unidad)}</div>
                    <div style="color:var(--text-3);margin-top:2px">${limite.replace('{d}', (esBajo ? '−' : '+') + diff + unidad)}</div>
                </div>`;
            } else {
                tooltipHtml = `<div class="badge-tooltip">
                    <div style="color:#3B6D11;font-weight:500">${(IPE_T.dentroTarget || 'Dentro del target de {t}').replace('{t}', window.TARGET_VALOR + unidad)}</div>
                    <div style="color:var(--text-3);margin-top:2px">${(IPE_T.bajoLimite || '{d} bajo el límite').replace('{d}', '−' + diff + unidad)}</div>
                </div>`;
            }
        }

        // Badge + tooltip dentro del wrapper
        if (esRed) {
            td.innerHTML = `<div class="badge-tooltip-wrap">
                <span class="badge-ind badge-ind-red">▲ ${valorMostrar}${unidad}</span>
                ${tooltipHtml}
            </div>`;
            tr.classList.add('ind-sobre-target');
        } else if (window.TARGET_VALOR !== null) {
            td.innerHTML = `<div class="badge-tooltip-wrap">
                <span class="badge-ind badge-ind-green">✓ ${valorMostrar}${unidad}</span>
                ${tooltipHtml}
            </div>`;
            tr.classList.add('ind-ok-target');
        } else {
            td.innerHTML = `<div class="badge-tooltip-wrap">
                <span class="badge-ind badge-ind-gray">${valorMostrar}${unidad}</span>
            </div>`;
            tr.classList.add('ind-sin-datos');
        }
    });
}

// ── 7. Indicador en gráfica (segmented) ──────────────────────
function seleccionarIndicador(val) {
    document.getElementById('input-indicador').value = val;
    document.getElementById('form-filtros').submit();
}

// «Más»: indicadores que no van a la vista. Abre con clic, Enter o Espacio (con teclado el foco entra al menú);
// ↑ ↓ recorren las opciones, Enter elige (recarga como los botones visibles); Esc, Tab o clic fuera lo cierran.
(function () {
    const btn  = document.getElementById('ipe-mas-btn');
    const menu = document.getElementById('ipe-mas-menu');
    if (!btn || !menu) return;

    const opciones = () => [...menu.querySelectorAll('[role="menuitemradio"]')];
    function abrir(conTeclado) {
        menu.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        if (conTeclado) {
            const lista = opciones();
            (lista.find(o => o.getAttribute('aria-checked') === 'true') || lista[0]).focus();
        }
    }
    function cerrar(devolverFoco) {
        if (menu.hidden) return;
        menu.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        if (devolverFoco) btn.focus();
    }

    // e.detail === 0: el "clic" vino de Enter / Espacio
    btn.addEventListener('click', e => (menu.hidden ? abrir(e.detail === 0) : cerrar(false)));
    btn.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { 
            e.preventDefault(); 
            abrir(true); 
        }
    });
    menu.addEventListener('keydown', e => {
        const lista = opciones();
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();

            const i = lista.indexOf(document.activeElement);
            lista[(i + (e.key === 'ArrowDown' ? 1 : -1) + lista.length) % lista.length].focus();
        } else if (e.key === 'Tab') {
            cerrar(false);
        }
    });
    document.addEventListener('keydown', e => { 
        if (e.key === 'Escape') cerrar(true); 
    });
    document.addEventListener('mousedown', e => {
        if (!btn.contains(e.target) && !menu.contains(e.target)) cerrar(false);
    });
})();

// ── 8. Gráfica por día (con target) ──────────────────────────
// Usa LABELS / VALORES / TARGET del <script> de la página y #ipe-ejes-mes (json_script: día,
// día de la semana, fin de semana, con registro). Mismo estilo que la Tendencia (estiloSerie,
// ejesIndicador, pluginValores, más abajo) y además la línea del target con su etiqueta.
// Barras / Línea / Área vuelven a crear la gráfica (window._chart).
let tipoGraficaMes = 'bar';

// ¿Fuera de target? downtime / mttr: ≥ target · disponibilidad / mtbf: < target
function fueraDeTarget(v) {
    if (v === null || v === undefined || TARGET === null) return false;
    const ind = window.INDICADOR_ACTUAL;

    if (ind === 'downtime' || ind === 'mttr') return v >= TARGET;
    if (ind === 'disponibilidad' || ind === 'mtbf' || ind === 'eficiencia_skids') return v < TARGET;
    return false;
}

// Techo del eje Y (igual que antes): disponibilidad 120 y MTBF 24 fijos;
// el resto, el mayor entre los datos y el target + 10 %.
function techoEjeMes(valores) {
    const ind = window.INDICADOR_ACTUAL;
    if (ind === 'eficiencia_skids') return Math.max(120, Math.ceil(Math.max(0, ...valores.filter(v => v !== null)) * 1.1));
    if (ind === 'mtbf') return 24;

    const maxReal = Math.max(0, ...valores.filter(v => v !== null));
    const base = TARGET !== null ? Math.max(maxReal, TARGET) : maxReal;
    return base > 0 ? Math.ceil(base * 1.1) : 1;
}

// Línea discontinua del target encima de las barras y su etiqueta en el extremo derecho
const pluginTarget = {
    id: 'ipeTarget',
    afterDatasetsDraw(chart, args, opts) {
        if (!opts || opts.valor === null || opts.valor === undefined) return;

        const area = chart.chartArea;
        const ctx  = chart.ctx;
        const y = chart.scales.y.getPixelForValue(opts.valor);
        if (y < area.top || y > area.bottom) return;
        ctx.save();
        ctx.strokeStyle = '#D9A23B';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(area.left, y);
        ctx.lineTo(area.right, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '600 11px ' + getComputedStyle(document.body).fontFamily;

        const ancho = ctx.measureText(opts.texto).width + 12;
        const x     = area.right - ancho;
        const yChip = (y - 20 < area.top) ? y + 2 : y - 20;      // pegado al techo: va debajo de la línea
        ctx.fillStyle = opts.fondo;
        ctx.beginPath();
        ctx.roundRect(x, yChip, ancho, 18, 6);
        ctx.fill();
        ctx.fillStyle = opts.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(opts.texto, x + 6, yChip + 9);
        ctx.restore();
    },
};

// Target en la Tendencia: un tramo por columna con el target de su mes (semanas: el mes de su jueves).
// Si el target cambia de un mes a otro la línea sube o baja en escalón; cada tramo tiene su punto.
const pluginTargetSerie = {
    id: 'ipeTargetSerie',
    afterDatasetsDraw(chart, args, opts) {
        const t = (opts && opts.valores) || [];
        const meta = chart.getDatasetMeta(0);
        if (!meta.data.length || !t.some(v => v !== null && v !== undefined)) return;

        const area = chart.chartArea;
        const ctx  = chart.ctx;
        const ys   = chart.scales.y;
        // Ancho de cada columna (sirve igual para barras y para línea/área)
        const paso = meta.data.length > 1 ? meta.data[1].x - meta.data[0].x : area.right - area.left;
        ctx.save();
        ctx.strokeStyle = '#D9A23B';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        let previo = null;
        t.forEach((v, i) => {
            if (v === null || v === undefined || !meta.data[i]) { previo = null; return; }
            const y  = ys.getPixelForValue(v);

            const x0 = Math.max(area.left,  meta.data[i].x - paso / 2);
            const x1 = Math.min(area.right, meta.data[i].x + paso / 2);
            if (previo === null) ctx.moveTo(x0, y); else ctx.lineTo(x0, y);    // escalón si cambió el target
            ctx.lineTo(x1, y);
            previo = v;
        });
        ctx.stroke();
        ctx.setLineDash([]);

        // Un punto al final de cada tramo (donde cambia el target y al final); la etiqueta "Target 90%" de
        // ese tramo solo aparece al pasar el mouse por su punto
        const puntos = [];
        t.forEach((v, i) => {
            if (v === null || v === undefined || !meta.data[i]) return;

            const sig = t[i + 1];
            if (sig === v) return;                                    // el tramo sigue en la siguiente columna
            puntos.push({
                x: Math.min(area.right - 5, meta.data[i].x + paso / 2 - 5),
                y: ys.getPixelForValue(v),
                valor: v,
            });
        });
        chart._ipePuntosTarget = puntos;

        puntos.forEach(p => {
            ctx.fillStyle = '#D9A23B';
            ctx.strokeStyle = opts.borde || '#fff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        });

        const activo = puntos[chart._ipeTargetHover];
        if (activo) {
            const texto = (window.TXT_TARGET || 'Target') + ' ' + activo.valor + (opts.unidad || '');
            ctx.font = '600 11px ' + getComputedStyle(document.body).fontFamily;
            
            const ancho = ctx.measureText(texto).width + 12;
            const x     = Math.max(area.left, activo.x - ancho - 8);          // a la izquierda del punto
            const yChip = (activo.y - 24 < area.top) ? activo.y + 6 : activo.y - 24;   // pegado al techo: debajo
            ctx.fillStyle = opts.fondo;
            ctx.beginPath();
            ctx.roundRect(x, yChip, ancho, 18, 6);
            ctx.fill();
            ctx.fillStyle = opts.color;
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(texto, x + 6, yChip + 9);
        }
        ctx.restore();
    },
    // Mouse sobre un punto (radio de 10 px) → muestra la etiqueta de ese tramo; al salir se oculta
    afterEvent(chart, args) {
        const e = args.event;
        const puntos = chart._ipePuntosTarget || [];
        const i = e.type === 'mouseout' ? -1 : puntos.findIndex(p => Math.hypot(e.x - p.x, e.y - p.y) <= 10);
        const nuevo = i >= 0 ? i : null;
        if (nuevo !== (chart._ipeTargetHover ?? null)) {
            chart._ipeTargetHover = nuevo;
            args.changed = true;                  // Chart.js vuelve a dibujar
        }
    },
};

function crearGrafica() {
    const canvas = document.getElementById('chartIndicador');
    if (!canvas) return;
    
    const valores  = VALORES.map(v => v === 0.01 ? 0 : v);   // el servidor manda 0.01 = con registro y valor 0
    const nodoEjes = document.getElementById('ipe-ejes-mes');
    const ejesDia  = nodoEjes ? JSON.parse(nodoEjes.textContent) : [];
    const unidad   = UNIDADES_IND[window.INDICADOR_ACTUAL] || '';
    const oscuro   = esTemaOscuro();
    const fuera    = valores.map(fueraDeTarget);
    const colores  = fuera.map(f => f ? '#D9534F' : colorIndigo());
    const coloresValor = fuera.map(f => f ? (oscuro ? '#F08A85' : '#A8322A') : null);

    // Eje X: día y día de la semana; con registro en negritas, sábado y domingo en gris claro
    const gris  = colorVar('--text-3', '#9A9CAE');
    const texto = colorVar('--text-2', '#5E6175');
    const finde = oscuro ? 'rgba(255,255,255,.28)' : '#C5C7D4';
    const ejes  = ejesIndicador(null);
    ejes.x.ticks.color = c => { 
        const e = ejesDia[c.index]; 
        return !e ? gris : e.f ? finde : e.r ? texto : gris; 
    };
    ejes.x.ticks.font   = c => ({ size: 11, weight: (ejesDia[c.index] && ejesDia[c.index].r) ? '700' : '400' });
    ejes.y.suggestedMax = techoEjeMes(valores);
    const labels = ejesDia.length === LABELS.length ? ejesDia.map(e => [e.d, e.s]) : LABELS;

    if (window._chart) window._chart.destroy();
    window._chart = new Chart(canvas.getContext('2d'), {
        type: tipoGraficaMes === 'bar' ? 'bar' : 'line',
        data: {
            labels,
            datasets: [Object.assign(
                { label: IND_LBL, data: valores },
                estiloSerie(tipoGraficaMes, colores),
                tipoGraficaMes === 'bar' ? { maxBarThickness: 30 } : {}
            )],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            // 'planeado' escribe los valores a 45°: necesitan espacio arriba y a la derecha
            layout: window.INDICADOR_ACTUAL === 'planeado'
                ? { padding: { top: 64, right: 44 } }
                : { padding: { top: 20 } },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        title: items => LABELS[items[0].dataIndex] || '',
                        label: c => ' ' + (c.parsed.y ?? '—') + unidad,
                    },
                },
                ipeValores: {
                    unidad, color: colorVar('--indigo-dk', colorIndigo()), colores: coloresValor, colorCero: gris,
                    diagonal: window.INDICADOR_ACTUAL === 'planeado',
                },
                ipeTarget: {
                    valor: TARGET,
                    texto: (window.TXT_TARGET || 'Target') + ' ' + TARGET + unidad,
                    fondo: oscuro ? 'rgba(217,162,59,.20)' : '#FCEFD6',
                    color: oscuro ? '#F2C46D' : '#8A5A08',
                },
            },
            scales: ejes,
        },
        plugins: [pluginValores, pluginTarget],
    });
}

function cambiarTipo(tipo) {
    tipoGraficaMes = tipo;
    marcarSegmentado(['btn-tipo-bar', 'btn-tipo-line', 'btn-tipo-area'], 'btn-tipo-' + tipo);
    crearGrafica();
}

// Descargas PNG de las dos gráficas (fondo blanco: el canvas es transparente)
function descargarGrafica() {
    const canvas = document.getElementById('chartIndicador');
    if (!canvas || !canvas.width || !canvas.height) return;
    
    const tmp    = document.createElement('canvas');
    tmp.width    = canvas.width;
    tmp.height   = canvas.height;
    
    const ctx    = tmp.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tmp.width, tmp.height);
    ctx.drawImage(canvas, 0, 0);
    
    const link    = document.createElement('a');
    link.download = `Indicador_${window.INDICADOR_ACTUAL}_${window.AREA_NOMBRE}.png`;
    link.href     = tmp.toDataURL('image/png');
    link.click();
}

function descargarGraficaTendencia() {
    const canvas = document.getElementById('chartTendencia');
    if (!canvas) return;

    // Contraída, la gráfica está oculta y su canvas mide 0 × 0 (drawImage truena): se expande y se descarga
    // cuando ya se volvió a pintar.
    const contenido = document.getElementById('tendencia-content');
    if (contenido && contenido.classList.contains('collapsed')) {
        toggleTendencia();
        setTimeout(descargarGraficaTendencia, 800);
        return;
    }
    if (!canvas.width || !canvas.height) return;

    const tmp    = document.createElement('canvas');
    tmp.width    = canvas.width;
    tmp.height   = canvas.height;

    const ctx    = tmp.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, tmp.width, tmp.height);
    ctx.drawImage(canvas, 0, 0);

    const link    = document.createElement('a');
    link.download = `Tendencia_${window.INDICADOR_ACTUAL}_${tendenciaGranularidad}_${window.AREA_NOMBRE}.png`;
    link.href     = tmp.toDataURL('image/png');
    link.click();
}

// ── 9. Días sin registro (interruptor) y filtro Target ───────
let ocultando = localStorage.getItem('ind-ocultar-sin-registro') === 'true';

function toggleSinRegistros() {
    ocultando = !ocultando;
    localStorage.setItem('ind-ocultar-sin-registro', ocultando);
    aplicarFiltroTabla();
}

function aplicarFiltroTabla() {
    document.querySelectorAll('tbody tr[data-fecha]').forEach(tr => {
        const ocultoPorSinRegistro = ocultando && tr.classList.contains('sin-registro');
        const ocultoPorTarget = tr.dataset.ocultoPorTarget === 'true';
        tr.style.display = (ocultoPorSinRegistro || ocultoPorTarget) ? 'none' : '';
    });

    const btn = document.getElementById('btn-filtrar');
    if (btn) btn.setAttribute('aria-checked', ocultando ? 'false' : 'true');   // interruptor "Mostrar días sin registro"
}

let filtroTarget = localStorage.getItem('ind-filtro-target') || 'fuera';

function aplicarFiltroTarget(valorForzado) {
    const sel = document.getElementById('sel-filtro-target');
    filtroTarget = valorForzado !== undefined ? valorForzado : (sel ? sel.value : 'todos');
    localStorage.setItem('ind-filtro-target', filtroTarget);

    document.querySelectorAll('tbody tr[data-fecha]').forEach(tr => {
        if (filtroTarget === 'todos') {
            tr.dataset.ocultoPorTarget = 'false';
        } else if (filtroTarget === 'dentro') {
            tr.dataset.ocultoPorTarget = tr.classList.contains('ind-ok-target') ? 'false' : 'true';
        } else if (filtroTarget === 'fuera') {
            tr.dataset.ocultoPorTarget = tr.classList.contains('ind-sobre-target') ? 'false' : 'true';
        }
    });
    aplicarFiltroTabla();
}

// ── 10. Panel de columnas ────────────────────────────────────
function toggleColPanel() {
    document.getElementById('col-panel').classList.toggle('open');
}

document.addEventListener('click', function (e) {
    const wrap = document.querySelector('.col-panel-wrap');
    if (wrap && !wrap.contains(e.target)) {
        const panel = document.getElementById('col-panel');
        if (panel) panel.classList.remove('open');
    }
});

function toggleCol(cls) {
    const els = document.querySelectorAll('.' + cls);
    if (!els.length) return;

    const hide = els[0].style.display !== 'none';
    els.forEach(el => { el.style.display = hide ? 'none' : ''; });
}

// ── 11. Estatus automático (por fechas; a mano desde el menú) ─
const ESTATUS_LABELS = IPE_T.estatus || { p: 'Pendiente', e: 'En proceso', c: 'Cerrada', n: 'No aplica' };

function deriveStatus(isoInicio, isoCierre) {
    if (!isoInicio) return 'p';
    if (!isoCierre) return 'e';
    return 'c';
}

// ── 12. Responsable: autocompletado solo con usuarios existentes ─
let RESPONSABLES_VALIDOS = null;

function nombresResponsablesValidos() {
    if (RESPONSABLES_VALIDOS) return RESPONSABLES_VALIDOS;

    const datalist = document.getElementById('datalist-responsables');
    RESPONSABLES_VALIDOS = new Set(datalist ? Array.from(datalist.options).map(o => o.value) : []);
    return RESPONSABLES_VALIDOS;
}

function validarResponsable(el) {
    const val = el.value.trim();
    if (val && !nombresResponsablesValidos().has(val)) {
        el.value = '';
    }
}

function filtrarResponsables(query) {
    const q = query.trim().toLowerCase();
    const nombres = Array.from(nombresResponsablesValidos());
    if (!q) return nombres;
    return nombres.filter(n => n.toLowerCase().includes(q));
}

let respAutocompleteState = null; // { tr, input, nombres, indice }

function mostrarAutocompleteResponsable(el) {
    const tr = el.closest('tr');
    if (!tr) return;

    const nombres = filtrarResponsables(el.value);
    respAutocompleteState = { 
        tr, 
        input:  el, 
        nombres, 
        indice: -1 
    };
    renderAutocompleteResponsable();
}

function renderAutocompleteResponsable() {
    const box = document.getElementById('resp-autocomplete');
    if (!box || !respAutocompleteState) return;

    const { input, nombres, indice } = respAutocompleteState;

    if (!nombres.length) {
        box.innerHTML = `<div class="resp-autocomplete-empty">${IPE_T.sinCoincidencias || 'Sin coincidencias'}</div>`;
    } else {
        box.innerHTML = nombres.map((n, i) =>
            `<button type="button" class="resp-autocomplete-item${i === indice ? ' highlighted' : ''}" ` +
            `onmousedown="event.preventDefault(); seleccionarResponsableAutocomplete(${i});">${n}</button>`
        ).join('');
    }
    box.style.display = 'block';

    const rect = input.getBoundingClientRect();
    const boxWidth = Math.max(box.offsetWidth || 0, rect.width);
    let left = rect.left;
    if (left + boxWidth > window.innerWidth - 8) left = window.innerWidth - boxWidth - 8;

    let top = rect.bottom + 4;
    const boxHeight = box.offsetHeight || 0;
    if (top + boxHeight > window.innerHeight - 8) top = rect.top - boxHeight - 4;
    box.style.minWidth = rect.width + 'px';
    box.style.left = Math.max(8, left) + 'px';
    box.style.top  = Math.max(8, top) + 'px';
}

function ocultarAutocompleteResponsable() {
    const box = document.getElementById('resp-autocomplete');
    if (box) box.style.display = 'none';
    respAutocompleteState = null;
}

function moverResaltadoResponsable(delta) {
    if (!respAutocompleteState || !respAutocompleteState.nombres.length) return;

    const n = respAutocompleteState.nombres.length;
    respAutocompleteState.indice = (respAutocompleteState.indice + delta + n) % n;
    renderAutocompleteResponsable();
}

// El atributo size ajusta el ancho por caracteres — funciona en todos los
// navegadores, a diferencia de field-sizing:content (sin soporte en Firefox).
function ajustarAnchoResponsable(el) {
    el.setAttribute('size', Math.max(el.value.length, 12));
}

function seleccionarResponsableAutocomplete(i) {
    if (!respAutocompleteState) return;

    const { tr, input, nombres } = respAutocompleteState;
    const nombre = nombres[i];
    if (nombre === undefined) return;
    input.value = nombre;
    ajustarAnchoResponsable(input);
    ocultarAutocompleteResponsable();
    guardarFila(tr);
    // ya guardado: el blur no lo repite
    input.dataset.valorInicial = nombre;                 
    input.focus();
}

// ── 13. Datos de una fila ────────────────────────────────────
function datosDeFila(tr) {
    const get  = cls => { 
        const el = tr.querySelector(cls); 
        return el ? el.value.trim() : ''; 
    };
    
    return {
        area_id:           window.AREA_ID,
        fecha:             tr.dataset.fecha,
        equipo:            window.EQUIPO_SEL,
        indicador:         window.INDICADOR_ACTUAL,
        problema:          get('.problema-input'),
        cont_accion:       get('.cont-accion'),
        cont_fecha_inicio: fmtFecha(get('.cont-fi')),
        cont_fecha_fin:    fmtFecha(get('.cont-ff')),
        cont_estatus:      get('.cont-status') || 'p',
        corr_accion:       get('.corr-accion'),
        corr_fecha_inicio: fmtFecha(get('.corr-fi')),
        corr_fecha_fin:    fmtFecha(get('.corr-ff')),
        corr_estatus:      get('.corr-status') || 'p',
        prev_accion:       get('.prev-accion'),
        prev_fecha_inicio: fmtFecha(get('.prev-fi')),
        prev_fecha_fin:    fmtFecha(get('.prev-ff')),
        prev_estatus:      get('.prev-status') || 'p',
        responsable:       get('.resp-input'),
    };
}

// ── 14. Avisos: el componente común (showToast, base_menu.html) ─
function mostrarToast(aviso, ok) {
    if (typeof window.showToast === 'function') window.showToast(aviso, ok ? 'success' : 'error');
}

// ── 15. Guardar la fila (POST guardar_accion_dia) ────────────
function guardarFila(tr) {
    const datos = datosDeFila(tr);
    if (!datos.fecha) return;
    fetch(window.URLS.guardarAccion, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': window.CSRF_TOKEN },
        body: JSON.stringify(datos),
    })
    .then(r => r.json())
    .then(d => {
        if (d.ok) mostrarToast(d.created ? window.TXT_ACCION_GUARDADA : window.TXT_ACCION_ACTUALIZADA, true);
        else      mostrarToast({ 
            title:       window.TXT_ERROR_ACCION, 
            description: d.error 
        }, false);
    })
    .catch(() => mostrarToast({ 
        title:       window.TXT_ERROR_ACCION, 
        description: window.TXT_REVISA_CONEXION 
    }, false));
}

// ── 16. Cargar lo guardado de la fila (GET get_accion_dia) ───
function cargarFila(tr) {
    const fecha = tr.dataset.fecha;
    if (!fecha) return;
    if (!DATOS_DIAS[parseInt(tr.dataset.idx) - 1]?.tiene) return;

    const url = `${window.URLS.obtenerAccion}?area_id=${window.AREA_ID}&fecha=${fecha}&equipo=${encodeURIComponent(window.EQUIPO_SEL)}&indicador=${window.INDICADOR_ACTUAL}`;
    fetch(url)
    .then(r => r.json())
    .then(d => {
        if (!d.ok) return;
        const data = d.data;
        const set  = (cls, val) => { 
            const el = tr.querySelector(cls); 
            if (el) el.value = val || ''; 
        };
        
        set('.problema-input', data.problema);
        set('.cont-accion',    data.cont_accion);
        set('.cont-fi',        parseFecha(data.cont_fecha_inicio));
        set('.cont-ff',        parseFecha(data.cont_fecha_fin));
        set('.cont-status',    data.cont_estatus || 'p');
        set('.corr-accion',    data.corr_accion);
        set('.corr-fi',        parseFecha(data.corr_fecha_inicio));
        set('.corr-ff',        parseFecha(data.corr_fecha_fin));
        set('.corr-status',    data.corr_estatus || 'p');
        set('.prev-accion',    data.prev_accion);
        set('.prev-fi',        parseFecha(data.prev_fecha_inicio));
        set('.prev-ff',        parseFecha(data.prev_fecha_fin));
        set('.prev-status',    data.prev_estatus || 'p');
        set('.resp-input',     data.responsable);

        const respEl = tr.querySelector('.resp-input');
        if (respEl) ajustarAnchoResponsable(respEl);

        // Inicializar contadores tras cargar datos
        tr.querySelectorAll('.problema-input, .cont-accion, .corr-accion, .prev-accion').forEach(el => {
            el.dispatchEvent(new Event('input'));
            autoGrowTextarea(el);
        });

        // Repintar las celdas de rango de fechas con los datos cargados
        ['cont', 'corr', 'prev'].forEach(fase => renderCeldaRango(tr, fase));

    })
    .catch(() => {
        console.warn(`cargarFila: fallo al cargar fila ${fecha}`);
    });
}

// ── 17. Chip de fechas (Contención / Correctiva / Preventiva) ─
function hoyISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function diasEntre(isoInicio, isoFin) {
    const d1 = new Date(isoInicio + 'T00:00:00');
    const d2 = new Date(isoFin + 'T00:00:00');
    return Math.round((d2 - d1) / 86400000);
}

function anioDeFila(tr) {
    const partes = (tr.dataset.fecha || '').split('/');
    if (partes.length !== 3) return null;

    const y = partes[2];
    return parseInt(y.length === 2 ? '20' + y : y, 10);
}

function fmtCorto(iso, anioFila) {
    if (!iso) return '';

    const [y, m, d] = iso.split('-');
    return (anioFila && parseInt(y, 10) !== anioFila) ? `${d}/${m}/${y.slice(2)}` : `${d}/${m}`;
}

const FASE_INFO = {
    cont: { label: 'contención',            clase: 'fase-cont' },
    corr: { label: 'la acción correctiva',  clase: 'fase-corr' },
    prev: { label: 'la acción preventiva',  clase: 'fase-prev' },
};

// aria-label del chip: "Editar fechas de contención" (traducido; FASE_INFO.label es el respaldo)
function textoEditarFechas(fase) {
    return (IPE_T.editarFechas || {})[fase] || ('Editar fechas de ' + FASE_INFO[fase].label);
}

function renderCeldaRango(tr, fase) {
    const wrap = tr.querySelector('.rango-' + fase);
    if (!wrap) return;
    const fi     = tr.querySelector('.' + fase + '-fi');
    const ff     = tr.querySelector('.' + fase + '-ff');
    const stEl   = tr.querySelector('.' + fase + '-status');
    const inicio = fi ? fi.value : '';
    const cierre = ff ? ff.value : '';
    const anioFila = anioDeFila(tr);

    const derivado = deriveStatus(inicio, cierre);
    const estatus  = (stEl && stEl.value) || derivado;
    const fijado   = estatus !== derivado;

    // Mientras no hay fecha de inicio ("Fijar fechas"), el punto se ve gris —
    // salvo que el estatus haya sido fijado manualmente a otra cosa.
    const dotColor = (!inicio && !fijado) ? 'n' : estatus;

    const dotHtml =
        `<button type="button" class="rango-dot-btn" aria-haspopup="menu" ` +
        `title="${ESTATUS_LABELS[estatus]}${fijado ? ' · ' + (IPE_T.fijadoMano || 'fijado a mano') : ''}" ` +
        `aria-label="${IPE_T.estatusTitulo || 'Estatus'}: ${ESTATUS_LABELS[estatus]}" ` +
        `onclick="event.stopPropagation(); abrirMenuEstatus(event, this, '${fase}');">` +
        `<span class="rango-dot rango-dot-${dotColor}${fijado ? ' rango-dot-fijado' : ''}"></span>` +
        `</button>`;

    wrap.classList.remove('rango-vacia', 'rango-abierta', 'rango-cerrada');
    wrap.dataset.estatus = inicio ? estatus : '';   
    if (!inicio) {
        wrap.classList.add('rango-vacia');
        wrap.innerHTML = dotHtml + `<span class="rango-placeholder">${IPE_T.fijarFechas || 'Fijar fechas'}</span>`;
        wrap.setAttribute('aria-label', textoEditarFechas(fase));
        return;
    }

    const dur     = diasEntre(inicio, cierre || hoyISO()) + 1;
    const abierta = !cierre;
    wrap.classList.add(abierta ? 'rango-abierta' : 'rango-cerrada');

    // Una línea: "13/09–15/09" (abierta: "13/09–…") + duración "3 días" solo en En proceso y Cerrada
    const finTxt    = abierta ? '…' : fmtCorto(cierre, anioFila);
    const chipClase = estatus === 'e' ? ' rango-chip-e' : estatus === 'c' ? ' rango-chip-c' : '';
    const durTxt    = dur === 1 ? (IPE_T.unDia || '1 día') : (IPE_T.nDias || '{n} días').replace('{n}', dur);
    const chipHtml  = (estatus === 'p' || estatus === 'n') ? '' : `<span class="rango-chip${chipClase}">${durTxt}</span>`;
    
    wrap.innerHTML =
        dotHtml +
        `<span class="rango-fecha">${fmtCorto(inicio, anioFila)}–${finTxt}</span>` +
        chipHtml;
    wrap.setAttribute('aria-label', textoEditarFechas(fase) + ', ' + (IPE_T.inicioDe || 'inicio {f}').replace('{f}', fmtCorto(inicio, anioFila)));
}

// ── 18. Menú de estatus (punto del chip) ─────────────────────
let menuEstatusState = null;

function abrirMenuEstatus(event, btnEl, fase) {
    const tr = btnEl.closest('tr');
    if (!tr) return;

    const stEl   = tr.querySelector('.' + fase + '-status');
    const actual = (stEl && stEl.value) || 'p';

    menuEstatusState = { tr, fase, btn: btnEl };
    ocultarAutocompleteResponsable(); 

    const menu = document.getElementById('menu-estatus');
    menu.querySelectorAll('.menu-estatus-item').forEach(item => {
        const esActual = item.dataset.val === actual;
        item.classList.toggle('actual', esActual);
        item.setAttribute('aria-checked', esActual ? 'true' : 'false');
    });

    menu.style.display = 'block';
    const rect = btnEl.getBoundingClientRect();
    const menuWidth  = menu.offsetWidth  || 246;
    const menuHeight = menu.offsetHeight || 220;
    
    let left = rect.left;
    if (left + menuWidth > window.innerWidth - 8) left = window.innerWidth - menuWidth - 8;
    
    let top = rect.bottom + 4;
    if (top + menuHeight > window.innerHeight - 8) top = rect.top - menuHeight - 4;
    menu.style.left = Math.max(8, left) + 'px';
    menu.style.top  = Math.max(8, top) + 'px';

    const primerItem = menu.querySelector('.menu-estatus-item');
    if (primerItem) primerItem.focus();
}

function cerrarMenuEstatus(devolverFoco = true) {
    const menu = document.getElementById('menu-estatus');
    menu.style.display = 'none';
    
    const btn = menuEstatusState ? menuEstatusState.btn : null;
    menuEstatusState = null;
    if (btn && devolverFoco) btn.focus();
}

// Se cierra con clic fuera (sin robar el foco) o con Esc (regresa el foco al punto)
document.addEventListener('mousedown', function (e) {
    if (!menuEstatusState) return;
    
    const menu = document.getElementById('menu-estatus');
    if (menu.contains(e.target) || menuEstatusState.btn.contains(e.target)) return;
    cerrarMenuEstatus(false);
});
document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && menuEstatusState) { 
        e.preventDefault(); 
        cerrarMenuEstatus();
    }
});

function seleccionarEstatusMenu(val) {
    if (!menuEstatusState) return;
    
    const { tr, fase } = menuEstatusState;
    const stEl = tr.querySelector('.' + fase + '-status');
    const fi   = tr.querySelector('.' + fase + '-fi');
    const ff   = tr.querySelector('.' + fase + '-ff');
    if (stEl) stEl.value = val === null ? deriveStatus(fi.value, ff.value) : val;
    renderCeldaRango(tr, fase);
    guardarFila(tr);
    cerrarMenuEstatus();
}

// ── 19. Modal "Fechas de {grupo}" ────────────────────────────
let modalFechasState = null;

// F. inicio / F. cierre son el selector de fecha único (_date_picker.html);
// su valor real vive en el <input hidden class="dp-value"> dentro de cada
// #dp-modal-inicio / #dp-modal-cierre. Para fijarlo desde fuera (atajos) hay
// que disparar 'change' para que el widget se resincronice y repinte.
function getModalFecha(dpId) {
    const hidden = document.querySelector('#' + dpId + ' .dp-value');
    return hidden ? hidden.value : '';
}
function setModalFecha(dpId, iso) {
    const hidden = document.querySelector('#' + dpId + ' .dp-value');
    if (!hidden) return;
    hidden.value = iso;
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
}

function abrirModalFechas(event, celdaEl, fase) {
    const tr = celdaEl.closest('tr');
    if (!tr) return;
    
    const fi = tr.querySelector('.' + fase + '-fi');
    const ff = tr.querySelector('.' + fase + '-ff');
    if (!fi || !ff) return;

    modalFechasState = {
        tr, fase, celda: celdaEl,
        inicioInicial: fi.value,
        cierreInicial: ff.value,
    };

    const info  = FASE_INFO[fase];
    const panel = document.querySelector('#modal-fechas .modal-fechas-panel');
    panel.classList.remove('fase-cont', 'fase-corr', 'fase-prev');
    panel.classList.add(info.clase);

    // "Fechas de contención" / "… acción correctiva" / "… acción preventiva" y "Registro del 05/11/26 · Jueves"
    const claveTitulo = 'titulo' + fase.charAt(0).toUpperCase() + fase.slice(1);
    document.getElementById('modal-fechas-titulo').textContent = panel.dataset[claveTitulo] || '';
    
    const dia = tr.querySelector('.fecha-dia-nombre');
    document.getElementById('modal-fechas-subtitulo').textContent = (panel.dataset.sub || '{fecha} · {dia}')
        .replace('{fecha}', tr.dataset.fecha).replace('{dia}', dia ? dia.textContent.trim() : '');

    setModalFecha('dp-modal-inicio', fi.value);
    setModalFecha('dp-modal-cierre', ff.value);
    actualizarResumenModalFechas();
    abrirModalConAnimacion('modal-fechas', event);

    const controlInicio = document.querySelector('#dp-modal-inicio .dp-control');
    if (controlInicio) controlInicio.focus();
}

// Valida las fechas del modal. Cierre < inicio no escribe bajo el campo: lo muestra la caja de
// Duración en rojo + el aviso de abajo (actualizarResumenModalFechas). Guardar se apaga si algo falla.
function validarModalFechas() {
    const T = window.IPE_TXT || {};
    const inicio = getModalFecha('dp-modal-inicio');
    const cierre = getModalFecha('dp-modal-cierre');
    const errInicio = document.getElementById('modal-fechas-error-inicio');
    const errCierre = document.getElementById('modal-fechas-error-cierre');
    errInicio.textContent = '';
    errCierre.textContent = '';
    let ok = true;

    if (cierre && !inicio) {
        errInicio.textContent = T.capturaInicio || 'Captura primero la fecha de inicio';
        ok = false;
    }
    
    const orden = !!(inicio && cierre && cierre < inicio);
    if (orden) ok = false;
    if (inicio && modalFechasState && modalFechasState.fase !== 'prev' && inicio > hoyISO()) {
        errInicio.textContent = T.inicioFuturo || 'El inicio no puede ser futuro';
        ok = false;
    }

    document.getElementById('modal-fechas-error-orden').hidden = !orden;
    document.getElementById('modal-fechas-guardar').disabled = !ok;
    return ok;
}

// Duración: "1 día" / "n días" (cuenta los dos extremos) · "En curso" sin cierre · "—" sin inicio
// · "Revisa las fechas" (caja roja) si el cierre es anterior. Cierre vacío se ve "Sin cierre".
function actualizarResumenModalFechas() {
    const T = window.IPE_TXT || {};
    const inicio = getModalFecha('dp-modal-inicio');
    const cierre = getModalFecha('dp-modal-cierre');
    const ok     = validarModalFechas();
    const el     = document.getElementById('modal-fechas-duracion');
    const orden  = !!(inicio && cierre && cierre < inicio);
    document.getElementById('modal-fechas-resumen').classList.toggle('error', orden);

    const textoCierre = document.querySelector('#dp-modal-cierre .dp-text');
    if (textoCierre && !cierre) textoCierre.textContent = T.sinCierre || 'Sin cierre';

    if (orden) { 
        el.textContent = T.revisaFechas || 'Revisa las fechas'; 
        return; 
    }
    if (!ok || !inicio) { 
        el.textContent = '—'; 
        return; 
    }
    if (!cierre) { 
        el.textContent = T.enCurso || 'En curso'; 
        return; 
    }
    const dur = diasEntre(inicio, cierre) + 1;
    el.textContent = dur === 1 ? (T.unDia || '1 día') : (T.nDias || '{n} días').replace('{n}', dur);
}


function modalAtajoInicioHoy() {
    setModalFecha('dp-modal-inicio', hoyISO());
    actualizarResumenModalFechas();
}

function modalAtajoCierreHoy() {
    setModalFecha('dp-modal-cierre', hoyISO());
    actualizarResumenModalFechas();
}

function modalAtajoMismoDia() {
    const inicio = getModalFecha('dp-modal-inicio');
    if (!inicio) return;
    setModalFecha('dp-modal-cierre', inicio);
    actualizarResumenModalFechas();
}

function modalAtajoSinCierre() {
    setModalFecha('dp-modal-cierre', '');
    actualizarResumenModalFechas();
}

function guardarModalFechas() {
    if (!modalFechasState || !validarModalFechas()) return;
    const { tr, fase } = modalFechasState;
    const fi   = tr.querySelector('.' + fase + '-fi');
    const ff   = tr.querySelector('.' + fase + '-ff');
    const stEl = tr.querySelector('.' + fase + '-status');

    // Un estatus fijado a mano no se sobrescribe al guardar fechas
    const fijadoAntes = stEl && stEl.value && stEl.value !== deriveStatus(fi.value, ff.value);

    fi.value = getModalFecha('dp-modal-inicio');
    ff.value = getModalFecha('dp-modal-cierre');

    if (stEl && !fijadoAntes) {
        stEl.value = deriveStatus(fi.value, ff.value);
    }

    renderCeldaRango(tr, fase);
    guardarFila(tr);
    cerrarModalFechas(true);
}

function cerrarModalFechas(skipConfirm) {
    if (!skipConfirm && modalFechasState) {
        const inicio = getModalFecha('dp-modal-inicio');
        const cierre = getModalFecha('dp-modal-cierre');
        const cambio = inicio !== modalFechasState.inicioInicial || cierre !== modalFechasState.cierreInicial;
        if (cambio) { 
            abrirModalDescartarCambios(); 
            return;
        }
    }
    cerrarModalConAnimacion('modal-fechas');

    const celda = modalFechasState ? modalFechasState.celda : null;
    modalFechasState = null;
    if (celda) celda.focus();
}

// ── 20. ¿Descartar cambios? (en lugar del confirm() nativo) ──
function abrirModalDescartarCambios() {
    abrirModalConAnimacion('modal-descartar-fechas', null);
}
function cerrarModalDescartarCambios() {
    cerrarModalConAnimacion('modal-descartar-fechas');
}
function confirmarDescartarCambios() {
    cerrarModalDescartarCambios();
    cerrarModalFechas(true); // ya se confirmó: cierra sin volver a preguntar
}

// ── 21. Modal Target ─────────────────────────────────────────
function abrirModalTarget(event) {
    const modal = document.getElementById('modal-target');
    if (modal) {
        abrirModalConAnimacion(modal, event);
        const input = document.getElementById('input-target');
        if (input) input.focus();
        
        const err = document.getElementById('target-error');
        if (err) err.style.display = 'none';
    }
}

function cerrarModalTarget() {
    cerrarModalConAnimacion('modal-target');
}

function guardarTarget() {
    const valor = document.getElementById('input-target').value.trim();
    const errEl = document.getElementById('target-error');
    if (errEl) errEl.style.display = 'none';
    fetch(window.URLS.guardarTarget, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': window.CSRF_TOKEN },
        body: JSON.stringify({
            area_id:   window.AREA_ID,
            indicador: window.INDICADOR_ACTUAL,
            valor:     valor === '' ? '' : parseFloat(valor),
            anio:      window.TARGET_ANIO,    
            mes:       window.TARGET_MES,   
        })
    })
    .then(r => r.json())
    .then(data => {
        if (!data.ok) {
            if (errEl) { 
                errEl.textContent = data.error || IPE_T.errorGuardar || 'Error al guardar';
                errEl.style.display = 'block'; 
            }
            return;
        }
        cerrarModalTarget();
        window.location.reload();
    })
    .catch(() => {
        if (errEl) { 
            errEl.textContent = IPE_T.errorConexion || 'Error de conexión';
            errEl.style.display = 'block'; 
        }
    });
}

// ── 22. Excel e imagen de la tabla ──────────────────────────────
// Excel: SheetJS con los encabezados de IPE_T.excel (la columna del indicador va en la 4.ª).
// Imagen: html2canvas-pro; quita el sticky de Fecha mientras captura y lo regresa al terminar.
function exportarExcel() {
    const ind   = window.INDICADOR_LABEL;
    const area  = window.AREA_NOMBRE;
    const filas = [];

    // Encabezado traducido (IPE_T.excel, sin la columna del indicador: va en la 4.ª posición)
    const cabecera = (IPE_T.excel || [
        'Fecha', 'Día', 'Equipo', 'Problema',
        'Cont. Acción', 'Cont. F. Inicio', 'Cont. F. Cierre', 'Cont. Estatus',
        'Corr. Acción', 'Corr. F. Inicio', 'Corr. F. Cierre', 'Corr. Estatus',
        'Prev. Acción', 'Prev. F. Inicio', 'Prev. F. Cierre', 'Prev. Estatus',
        'Responsable',
    ]).slice();
    cabecera.splice(3, 0, ind);
    filas.push(cabecera);

    // Filas de datos
    document.querySelectorAll('tbody tr[data-fecha]').forEach((tr, i) => {
        const d = DATOS_DIAS[i];
        if (!d) return;

        const get = cls => { 
            const el = tr.querySelector(cls); 
            return el ? el.value.trim() : ''; 
        };
        const getB = cls => {
            const el = tr.querySelector(cls);
            return el ? (ESTATUS_LABELS[el.value] || '') : '';
        };

        const CLAVE = { 
            downtime:         'dt', 
            disponibilidad:   'disp', 
            mttr:             'mttr', 
            mtbf:             'mtbf', 
            t_muerto_mant:    'tmuerto',
            eficiencia_skids: 'ef' 
        };
        const clave = CLAVE[window.INDICADOR_ACTUAL] || 'dt';
        const valor = d[clave] !== null && d[clave] !== undefined ? (d[clave] === 0.01 ? 0 : d[clave]) : '—';

        const diaNombre = tr.querySelector('.fecha-dia-nombre');
        const dia = diaNombre ? diaNombre.textContent.trim() : '';

        filas.push([
            tr.dataset.fecha,
            dia,
            tr.querySelector('.col-equipo') ? tr.querySelector('.col-equipo').textContent.trim() : '',
            valor,
            get('.problema-input'),
            get('.cont-accion'),  fmtFecha(get('.cont-fi')),  fmtFecha(get('.cont-ff')),  getB('.cont-status'),
            get('.corr-accion'),  fmtFecha(get('.corr-fi')),  fmtFecha(get('.corr-ff')),  getB('.corr-status'),
            get('.prev-accion'),  fmtFecha(get('.prev-fi')),  fmtFecha(get('.prev-ff')),  getB('.prev-status'),
            get('.resp-input'),
        ]);
    });

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(filas);
    ws['!cols'] = [
        {wch:10},{wch:12},{wch:18},{wch:12},{wch:30},
        {wch:30},{wch:12},{wch:12},{wch:12},
        {wch:30},{wch:12},{wch:12},{wch:12},
        {wch:30},{wch:12},{wch:12},{wch:12},
        {wch:20}
    ];

    XLSX.utils.book_append_sheet(wb, ws, ind);
    XLSX.writeFile(wb, `Indicadores_${area}_${window.INDICADOR_ACTUAL.toUpperCase()}.xlsx`);
}

function descargarTablaImagen() {
    const tabla = document.querySelector('.table-wrapper table');
    if (!tabla) {
        console.error('descargarTablaImagen: no se encontró la tabla (.table-wrapper table)');
        return;
    }
    if (typeof html2canvas === 'undefined') {
        console.error('descargarTablaImagen: html2canvas no está cargado (revisa la pestaña Network — ¿se cargó el <script> del CDN?)');
        return;
    }

    const btn = document.getElementById('btn-imagen');
    const textoOriginal = btn ? btn.innerHTML : '';    
    if (btn) {
        btn.disabled = true;
        btn.textContent = window.TXT_GENERANDO_IMAGEN || '…';
    }

    // La primera columna usa position:sticky para quedar fija al hacer scroll
    // horizontal — html2canvas no la respeta bien, se neutraliza para la
    // captura y se restaura después, pase lo que pase.
    const stickyEls = tabla.querySelectorAll('.cell-sticky');
    const prevPosiciones = Array.from(stickyEls).map(el => el.style.position);
    stickyEls.forEach(el => { el.style.position = 'static'; });

    const bgColor = getComputedStyle(document.body).backgroundColor || '#ffffff';

    html2canvas(tabla, { backgroundColor: bgColor, scale: 2 })
        .then(canvas => {
            canvas.toBlob(blob => {
                if (!blob) return;
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `Indicadores_${window.AREA_NOMBRE}_${window.INDICADOR_ACTUAL.toUpperCase()}.png`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
            });
        })
        .catch(err => {
            console.error('descargarTablaImagen: fallo al generar la imagen', err);
        })
        .finally(() => {
            stickyEls.forEach((el, i) => { el.style.position = prevPosiciones[i]; });
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = textoOriginal;
            }
        });
}

// Ajustar alto del textarea al contenido (la celda/fila crece con el texto)
function autoGrowTextarea(el) {
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
}

// ── 23. Tendencia (semana / mes / año) ───────────────────────
// Usa el indicador de "Indicador en gráfica" (window.INDICADOR_ACTUAL); no tiene selector propio.
// El servidor manda labels, valores (null = sin registro · 0 = con registro y valor 0),
// rangos [inicio, fin] de cada barra y el subtítulo ya traducido. Al cambiar el tipo
// (Barras / Línea / Área) se vuelve a crear la gráfica con los datos guardados, sin pedirlos.
let tendenciaGranularidad = 'semana';
let tendenciaTipo         = 'bar';
let tendenciaDatos        = null;
let chartTendencia        = null;

const UNIDADES_IND    = { downtime: '%', disponibilidad: '%', mttr: ' min', mtbf: ' h', t_muerto_mant: ' min', planeado: ' min', eficiencia_skids: '%' };
const TEND_WRAP_ANIO  = { semana: 'wrap-anio-semana', mes: 'wrap-anio-mes', anio: 'wrap-anio-inicio' };
const TEND_INPUT_ANIO = { semana: 'tendencia-anio-semana', mes: 'tendencia-anio-mes', anio: 'tendencia-anio-inicio' };
const TEND_PARAM_ANIO = { semana: 'anio_semana', mes: 'anio_mes', anio: 'anio_inicio' };

function colorVar(nombre, respaldo) {
    return getComputedStyle(document.documentElement).getPropertyValue(nombre).trim() || respaldo;
}
function esTemaOscuro() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
}

// Marca la opción activa de un segmented (.ae-seg)
function marcarSegmentado(ids, activo) {
    ids.forEach(id => {
        const btn = document.getElementById(id);
        if (btn) btn.setAttribute('aria-checked', id === activo ? 'true' : 'false');
    });
}

// ‹ año ›: se apagan en el mínimo y en el máximo (el año actual)
function actualizarPasoAnio() {
    Object.values(TEND_WRAP_ANIO).forEach(wrapId => {
        const wrap = document.getElementById(wrapId);
        if (!wrap) return;
        
        const input = wrap.querySelector('input');
        const [ant, sig] = wrap.querySelectorAll('button');
        const val = parseInt(input.value, 10);
        if (ant) ant.disabled = val <= parseInt(input.min, 10);
        if (sig) sig.disabled = val >= parseInt(input.max, 10);
    });
}

// delta 0 = número escrito a mano: solo se ajusta al mínimo / máximo
function cambiarAnio(inputId, delta) {
    const el = document.getElementById(inputId);
    if (!el) return;
    
    const min = parseInt(el.min, 10);
    const max = parseInt(el.max, 10);
    let val = (parseInt(el.value, 10) || new Date().getFullYear()) + delta;
    if (!isNaN(min)) val = Math.max(min, val);
    if (!isNaN(max)) val = Math.min(max, val);
    el.value = val;
    cargarTendencia();
}

// ‹ semana › del filtro "Por número de semana": se apagan en la semana 1 y en la actual (el max del input)
function actualizarPasoSemana() {
    const el = document.getElementById('ipe-semana-num');
    if (!el) return;

    const [ant, sig] = el.parentElement.querySelectorAll('.ipe-sem-btn');
    const val = parseInt(el.value, 10);
    if (ant) ant.disabled = val <= parseInt(el.min, 10);
    if (sig) sig.disabled = val >= parseInt(el.max, 10);
}

// delta 0 = número escrito a mano: solo se ajusta entre 1 y la semana actual. Luego recarga con esa semana
function cambiarSemana(delta) {
    const el = document.getElementById('ipe-semana-num');
    if (!el) return;

    const min = parseInt(el.min, 10) || 1;
    const max = parseInt(el.max, 10) || 53;
    const val = Math.min(max, Math.max(min, (parseInt(el.value, 10) || max) + delta));
    el.value = val;
    actualizarPasoSemana();
    el.form.submit();
}

function cambiarTipoTendencia(tipo) {
    tendenciaTipo = tipo;
    marcarSegmentado(['btn-tipo-tend-bar', 'btn-tipo-tend-line', 'btn-tipo-tend-area'], 'btn-tipo-tend-' + tipo);
    if (tendenciaDatos) renderChartTendencia(tendenciaDatos);
}

function cambiarGranularidadTendencia(g) {
    tendenciaGranularidad = g;
    marcarSegmentado(['btn-gran-semana', 'btn-gran-mes', 'btn-gran-anio'], 'btn-gran-' + g);
    Object.entries(TEND_WRAP_ANIO).forEach(([clave, id]) => {
        const wrap = document.getElementById(id);
        if (wrap) wrap.style.display = clave === g ? 'flex' : 'none';
    });
    cargarTendencia();
}

function cargarTendencia() {
    if (!window.AREA_ID) return;
    actualizarPasoAnio();
    
    const equipoEl  = document.querySelector('#form-filtros [name="equipo"]');
    const lineaEl   = document.querySelector('#form-filtros [name="linea"]');
    const subAreaEl = document.querySelector('#form-filtros [name="sub_area"]');
    const params    = new URLSearchParams({
        area:         window.AREA_ID,
        equipo:       equipoEl ? equipoEl.value : '',
        linea:        lineaEl ? lineaEl.value : '',
        sub_area:     subAreaEl ? subAreaEl.value : '',
        indicador:    window.INDICADOR_ACTUAL,
        granularidad: tendenciaGranularidad,
    });
    const anioEl = document.getElementById(TEND_INPUT_ANIO[tendenciaGranularidad]);
    if (anioEl && anioEl.value) params.set(TEND_PARAM_ANIO[tendenciaGranularidad], anioEl.value);

    fetch(`${window.URLS.tendencia}?${params.toString()}`)
        .then(r => r.json())
        .then(data => {
            if (data.error) return;
            tendenciaDatos = data;
            const lbl = document.getElementById('tendencia-ind-label');
            if (lbl) lbl.textContent = data.indicador_label || '';
            
            const ley = document.getElementById('tendencia-ley-ind');
            if (ley) ley.textContent = data.indicador_label || '';
            
            const sub = document.getElementById('tendencia-periodo-label');
            if (sub) sub.textContent = data.periodo_label || '';
            renderChartTendencia(data);
        })
        .catch(() => {});
}

// ── 24. Estilo común de las gráficas (Tendencia y gráfica por día) ──
// coloresBarra (opcional): un color por barra, p. ej. rojo arriba del target.
function estiloSerie(tipo, coloresBarra) {
    const pri = colorIndigo();
    if (tipo === 'bar') {
        return {
            type: 'bar', backgroundColor: coloresBarra || pri, borderWidth: 0,
            borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'start', maxBarThickness: 28,
        };
    }
    return {
        type: 'line', 
        borderColor: pri, 
        borderWidth: 2.5, 
        tension: 0,
        spanGaps: false,     // sin registro (null): la línea se corta, solo une días/periodos seguidos con datos
        pointRadius: 4.5, 
        pointHoverRadius: 5.5, 
        pointBorderWidth: 2,
        pointBackgroundColor: colorVar('--white', '#FFFFFF'), 
        pointBorderColor: coloresBarra || pri,
        fill: tipo === 'area' ? 'origin' : false,
        backgroundColor: tipo === 'area' ? colorIndigoRgba(0.14) : 'transparent',
    };
}

// Ejes: 4-5 marcas en Y con rejilla suave; X sin rejilla. `resaltadas[i]` pone la etiqueta en negritas primario.
function ejesIndicador(resaltadas) {
    const gris    = colorVar('--text-3', '#9A9CAE');
    const pri     = colorIndigo();
    const rejilla = esTemaOscuro() ? 'rgba(255,255,255,.08)' : '#F0F1F7';
    return {
        x: {
            grid: { display: false }, border: { display: false },
            ticks: {
                maxRotation: 0, autoSkip: true,
                color: c => (resaltadas && resaltadas[c.index]) ? pri : gris,
                font:  c => ({ size: 11, weight: (resaltadas && resaltadas[c.index]) ? '700' : '400' }),
            },
        },
        y: {
            beginAtZero: true, border: { display: false }, grid: { color: rejilla },
            ticks: {
                maxTicksLimit: 5, color: gris, font: { size: 11 },
                 callback: v => ['downtime', 'disponibilidad', 'eficiencia_skids'].includes(window.INDICADOR_ACTUAL) ? v + '%': v,
            },
        },
    };
}

// Fondo de las columnas resaltadas, detrás de las barras
const pluginColumnas = {
    id: 'ipeColumnas',
    beforeDatasetsDraw(chart, args, opts) {
        const indices = (opts && opts.indices) || [];
        if (!indices.length) return;
        
        const x    = chart.scales.x;
        const area = chart.chartArea;
        const ctx  = chart.ctx;
        const n    = chart.data.labels.length;
        const paso = n > 1 ? Math.abs(x.getPixelForValue(1) - x.getPixelForValue(0)) : area.right - area.left;
        ctx.save();
        ctx.fillStyle = opts.color;
        indices.forEach(i => {
            const cx  = x.getPixelForValue(i);
            const ini = Math.max(area.left, cx - paso / 2);
            const fin = Math.min(area.right, cx + paso / 2);
            ctx.fillRect(ini, area.top, fin - ini, area.bottom - area.top);
        });
        ctx.restore();
    },
};

// Valor encima de cada barra / punto. Con registro y valor 0 → "0" en gris sobre el eje.
// Si las columnas son muy angostas (< 16 px) no se escribe: queda en el tooltip.
const pluginValores = {
    id: 'ipeValores',
    afterDatasetsDraw(chart, args, opts) {
        const meta  = chart.getDatasetMeta(0);
        const datos = chart.data.datasets[0].data;
        const area  = chart.chartArea;
        const anchoCol = (area.right - area.left) / datos.length;
        if (!meta.data.length || anchoCol < 16) return;
        
        const ctx  = chart.ctx;
        const base = chart.scales.y.getPixelForValue(0);
        ctx.save();
        ctx.font = '700 10px ' + getComputedStyle(document.body).fontFamily;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        datos.forEach((val, i) => {
            if (val === null || val === undefined) return;
            
            const el     = meta.data[i];
            const esCero = Number(val) === 0;

            // Columnas angostas: sin unidad, salvo "%", que siempre se escribe (es un solo carácter)
            const conUnidad = anchoCol >= 30 || opts.unidad === '%';
            const texto  = val + (conUnidad ? opts.unidad : '');
            ctx.font = (anchoCol < 30 ? '700 9px ' : '700 10px ') + getComputedStyle(document.body).fontFamily;
            ctx.fillStyle = esCero ? opts.colorCero : ((opts.colores && opts.colores[i]) || opts.color);
            if (esCero) {
                ctx.fillText(texto, el.x, base - 3);
            } else if (opts.diagonal) {
                ctx.save();
                ctx.translate(el.x, el.y - 6);
                ctx.rotate(-Math.PI / 4);
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText(texto, 4, 0);
                ctx.restore();
            } else {
                ctx.fillText(texto, el.x, el.y - (meta.type === 'bar' ? 4 : 9));
            }
        });
        ctx.restore();
    },
};

function renderChartTendencia(data) {
    const canvas = document.getElementById('chartTendencia');
    if (!canvas) return;
    
    const valores = data.valores || [];
    const rangos  = data.rangos  || [];
    const unidad  = UNIDADES_IND[window.INDICADOR_ACTUAL] || '';

    // Columnas que caen dentro del Período de los filtros (fechas ISO: se comparan como texto)
    const r = window.RANGO_FILTROS || {};
    const resaltadas = rangos.map(([ini, fin]) => !!(r.desde && ini <= r.hasta && fin >= r.desde));
    const indices    = resaltadas.map((si, i) => si ? i : -1).filter(i => i >= 0);

    if (chartTendencia) chartTendencia.destroy();
    // Eje: que el target más alto también quepa
    const targets = data.targets || [];
    const ejes    = ejesIndicador(resaltadas);
    const maxT    = Math.max(0, ...targets.filter(v => v !== null && v !== undefined));
    
    if (maxT) ejes.y.suggestedMax = Math.max(ejes.y.suggestedMax || 0, Math.ceil(maxT * 1.1));
    const oscuro  = esTemaOscuro();
    chartTendencia = new Chart(canvas.getContext('2d'), {
        type: tendenciaTipo === 'bar' ? 'bar' : 'line',
        data: {
            labels: data.labels || [],
            datasets: [Object.assign({ data: valores }, estiloSerie(tendenciaTipo))],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            // 'planeado' escribe los valores a 45°: necesitan espacio arriba y a la derecha
            layout: window.INDICADOR_ACTUAL === 'planeado'
                ? { padding: { top: 64, right: 44 } }
                : { padding: { top: 18 } },
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: c => ' ' + (c.parsed.y ?? '—') + unidad } },
                ipeColumnas: { indices, color: colorIndigoRgba(esTemaOscuro() ? 0.16 : 0.07) },
                ipeValores: {
                    unidad, color: colorVar('--indigo-dk', colorIndigo()), colorCero: colorVar('--text-3', '#9A9CAE'),
                    diagonal: window.INDICADOR_ACTUAL === 'planeado',
                },
                ipeTargetSerie: {
                    valores: targets, unidad,
                    fondo: oscuro ? 'rgba(217,162,59,.20)' : '#FCEFD6',
                    color: oscuro ? '#F2C46D' : '#8A5A08',
                    borde: oscuro ? '#1A1A2E' : '#fff',
                },
            },
            scales: ejes,
        },
        plugins: [pluginColumnas, pluginValores, pluginTargetSerie],
    });
}

// ── 25. Inicio ───────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', function () {
    if (window.matchMedia('(max-width: 1023px)').matches) return; 
    
    const selPeriodo = document.getElementById('sel-periodo');
    if (selPeriodo) togglePeriodo(selPeriodo.value);
    actualizarPasoSemana();

    if (typeof LABELS !== 'undefined' && LABELS.length && document.getElementById('chartIndicador')) {
        crearGrafica();
    }
    if (document.getElementById('chartTendencia')) {
        cargarTendencia();
    }

    mostrarColumnaIndicador(window.INDICADOR_ACTUAL);
    poblarValoresTabla();
    
    const selFiltro = document.getElementById('sel-filtro-target');
    if (selFiltro) selFiltro.value = filtroTarget;
    fijarFilterSelect('ipe-fs-target', filtroTarget); 
    aplicarFiltroTarget(filtroTarget);

    document.querySelectorAll('tbody tr[data-fecha]').forEach(tr => {

        // Responsable — autocompletado; solo nombres existentes, texto libre se limpia al guardar
        tr.querySelectorAll('.resp-input').forEach(el => {
            ajustarAnchoResponsable(el);
            el.addEventListener('input', () => {
                ajustarAnchoResponsable(el);
                mostrarAutocompleteResponsable(el);
            });
            el.addEventListener('focus', () => {
                el.dataset.valorInicial = el.value;          // para guardar al salir solo si cambió
                mostrarAutocompleteResponsable(el);
            });
            el.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (!respAutocompleteState) {
                        mostrarAutocompleteResponsable(el);
                    } else {
                        moverResaltadoResponsable(1);
                    }
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (respAutocompleteState) {
                        moverResaltadoResponsable(-1);
                    }
                } else if (e.key === 'Enter') {
                    if (respAutocompleteState && respAutocompleteState.indice >= 0) {
                        e.preventDefault();
                        seleccionarResponsableAutocomplete(respAutocompleteState.indice);
                    } else {
                        ocultarAutocompleteResponsable();
                    }
                } else if (e.key === 'Escape') {
                    ocultarAutocompleteResponsable();
                }
            });
            el.addEventListener('blur', () => {
                setTimeout(() => {
                    ocultarAutocompleteResponsable();
                    validarResponsable(el);
                    if (el.value !== el.dataset.valorInicial) {   // sin cambios (o nombre inválido borrado
                        guardarFila(tr);                          // que ya estaba vacío) → no guarda
                        el.dataset.valorInicial = el.value;
                    }
                }, 150);
            });
        });

        // Campos de texto — guardar + contador visible solo en focus
        tr.querySelectorAll('.problema-input, .cont-accion, .corr-accion, .prev-accion').forEach(el => {
            el.addEventListener('focus', () => {
                // para guardar al salir solo si cambió
                el.dataset.valorInicial = el.value;
                
                const counter = el.parentElement.querySelector('.char-counter');
                if (counter) counter.classList.add('visible');
            });
            el.addEventListener('blur', () => {
                if (el.value !== el.dataset.valorInicial) {
                    guardarFila(tr);
                    el.dataset.valorInicial = el.value;
                }
                // Pequeño delay para evitar que desaparezca al hacer clic dentro
                setTimeout(() => {
                    if (document.activeElement !== el) {
                        
                        const counter = el.parentElement.querySelector('.char-counter');
                        if (counter) counter.classList.remove('visible');
                    }
                }, 150);
            });
            el.addEventListener('input', function () {
                const max = parseInt(this.getAttribute('maxlength') || '100');
                if (this.value.length > max) this.value = this.value.slice(0, max);
                
                const counter = this.parentElement.querySelector('.char-counter');
                if (counter) {
                    const n = this.value.length;
                    counter.textContent = n + '/' + max;
                    counter.className = 'char-counter visible' + (n >= max ? ' full' : n >= max * 0.8 ? ' warn' : '');
                }
                autoGrowTextarea(this);
            });
            el.addEventListener('keydown', function (e) {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    this.blur();
                }
            });
            el.dispatchEvent(new Event('input'));
            autoGrowTextarea(el);
        });

        // Cargar datos guardados para este indicador
        cargarFila(tr);
    });

    const modalTarget = document.getElementById('modal-target');
    if (modalTarget) {
        modalTarget.addEventListener('click', function (e) {
            if (e.target === this) cerrarModalTarget();
        });
    }

    // Modal de fechas (contención / correctiva / preventiva)
    const overlayFechas = document.getElementById('modal-fechas');
    if (overlayFechas) {
        overlayFechas.addEventListener('click', function (e) {
            if (e.target === this) cerrarModalFechas();
        });
        overlayFechas.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                e.preventDefault();
                cerrarModalFechas();
            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                guardarModalFechas();
            } else if (e.key === 'Tab') {
                // input:not([type="hidden"]) — F. inicio/F. cierre ahora guardan
                // su valor real en un <input type="hidden">, que "input" solo
                // matchearía sin ser realmente enfocable (rompería el ciclo).
                const focusables = overlayFechas.querySelectorAll('button, input:not([type="hidden"]), [tabindex]:not([tabindex="-1"])');
                if (!focusables.length) return;
                
                const first = focusables[0];
                const last  = focusables[focusables.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        });
    }

    // Confirmar descartar cambios (reemplaza el confirm() nativo)
    const overlayDescartar = document.getElementById('modal-descartar-fechas');
    if (overlayDescartar) {
        overlayDescartar.addEventListener('click', function (e) {
            if (e.target === this) cerrarModalDescartarCambios();
        });
        overlayDescartar.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') { e.preventDefault(); cerrarModalDescartarCambios(); }
        });
    }
    
    // F. inicio / F. cierre son el selector de fecha único: su valor real
    // vive en el hidden .dp-value y avisa con 'change' (no 'input'). El Enter
    // ya no guarda desde aquí porque en el widget Enter abre/cierra el
    // calendario (ver date_picker.js); para guardar sigue disponible Ctrl/⌘+Enter
    // sobre el modal (listener de overlayFechas más arriba).
    const inputFechaInicio = document.querySelector('#dp-modal-inicio .dp-value');
    const inputFechaCierre = document.querySelector('#dp-modal-cierre .dp-value');
    if (inputFechaInicio) inputFechaInicio.addEventListener('change', actualizarResumenModalFechas);
    if (inputFechaCierre) inputFechaCierre.addEventListener('change', actualizarResumenModalFechas);

});

// ── 26. Cambio de color de acento o de tema ──────────────────
// Chart.js pinta colores resueltos en píxeles al crear el chart; no reaccionan
// solos a un cambio de var(--indigo), así que hay que volver a crearlos.
document.addEventListener('accentchange', function () {
    if (typeof LABELS !== 'undefined' && LABELS.length && document.getElementById('chartIndicador')) {
        crearGrafica();
    }
    if (document.getElementById('chartTendencia')) {
        cargarTendencia();
    }
});