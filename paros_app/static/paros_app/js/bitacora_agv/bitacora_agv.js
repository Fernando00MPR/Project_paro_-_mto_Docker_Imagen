/* bitacora_agv.js — Bitácora de AGVs (Inyección / Pintura) */

const cfgAgv = window.AGV_CFG || {};

// CSRF desde cookie
const CSRF_AGV = document.cookie.split(';').find(s => s.trim().startsWith('csrftoken='))?.trim().split('=')[1] || '';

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

function esModoOscuro() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
}

// Estado global — DATOS_AGV es mutable (se actualiza al guardar celdas)
let DATOS_AGV     = cfgAgv.datos    || {};
const INTERNAS    = cfgAgv.internas || [];

let celdaAgvActual     = null;
let targetInternaId    = null;
let targetMensual      = Object.assign({}, cfgAgv.targets || {});   // viene de la vista; cargarTargets() lo refresca
let chartCumplimiento  = null;
let vistaEfAgv         = 'dia';

// ── Cargar datos iniciales ─────────────────────────────────────────────────────
function cargarDatosAgv() {
    document.querySelectorAll('.celda-agv').forEach(pintarCeldaAgv);
}

// ── Pintar una celda desde DATOS_AGV ──────────────────────────────────────────
// Chip verde ≥ target, rojo < target (incluido 0), neutro sin target; "–" sin
// captura y vacío en días futuros. Los colores están en bitacora_agv_escritorio.css.
function pintarCeldaAgv(td) {
    const reg  = DATOS_AGV[td.dataset.interna]?.[td.dataset.turno]?.[parseInt(td.dataset.dia)];
    const span = td.querySelector('.valor-celda');
    const t    = targetMensual[td.dataset.interna];
    if (!reg) {
        span.textContent = td.classList.contains('futuro') ? '' : '–';
        span.className   = 'valor-celda vacio';
    } else {
        span.textContent = reg.cantidad;
        span.className   = 'valor-celda ' + ((t === null || t === undefined) ? 'neutro' : (reg.cantidad >= t ? 'ok' : 'bajo'));
    }
    mostrarFlagComentario(td, reg?.comentario);
}

// ── Franja indicadora de comentario (esquina inferior derecha de la celda) ────
function mostrarFlagComentario(td, comentario) {
    const flag = td.querySelector('.flag-comentario');
    if (!flag) return;
    if (comentario) {
        flag.style.display = 'block';
        td.title = comentario;
    } else {
        flag.style.display = 'none';
        td.title = '';
    } 
}

// ── Modal edición de celda ─────────────────────────────────────────────────────
function editarCelda(td) {
    celdaAgvActual = td;
    const dia     = parseInt(td.dataset.dia);
    const anio    = parseInt(td.dataset.anio);
    const interna = td.dataset.interna;
    const turno   = td.dataset.turno;
    const valActual = DATOS_AGV[interna]?.[turno]?.[dia]?.cantidad ?? '';
    const comentarioActual = DATOS_AGV[interna]?.[turno]?.[dia]?.comentario || '';
    const i18n  = cfgAgv.i18n || {};

    document.getElementById('modal-agv-titulo').textContent    = `${i18n.dia || 'Día'} ${dia}`;
    document.getElementById('modal-agv-subtitulo').textContent = `${cfgAgv.mesNombre} ${anio} · ${i18n.turno || 'Turno'} ${turno === 'dia' ? (i18n.turnoDia || 'día') : (i18n.turnoNoche || 'noche')}`;
    document.getElementById('modal-agv-input').value = valActual;
    document.getElementById('modal-agv-comentario').value = comentarioActual;
    document.getElementById('modal-agv-comentario-count').textContent = comentarioActual.length;
    document.getElementById('modal-agv').style.display = 'flex';
    setTimeout(() => document.getElementById('modal-agv-input').focus(), 50);
}

function cerrarModalAgv() {
    document.getElementById('modal-agv').style.display = 'none';
    celdaAgvActual = null;
}

// ── Stepper +/− de la cantidad ─────────────────────────────────────────────────
function pasoCantidadAgv(delta) {
    const input = document.getElementById('modal-agv-input');
    const actual = parseInt(input.value) || 0;
    const nuevo  = Math.min(100, Math.max(0, actual + delta));
    input.value = nuevo;
}

function borrarModalAgv() {
    if (!celdaAgvActual) return;
    enviarValorAgv(celdaAgvActual, '');
    cerrarModalAgv();
}

function guardarModalAgv() {
    if (!celdaAgvActual) return;
    const val        = document.getElementById('modal-agv-input').value.trim();
    const comentario = document.getElementById('modal-agv-comentario').value.trim();
    enviarValorAgv(celdaAgvActual, val, comentario);
    cerrarModalAgv();
}

// ── Enviar valor al servidor ───────────────────────────────────────────────────
function enviarValorAgv(td, valor, comentario) {
    const interna = td.dataset.interna;
    const turno   = td.dataset.turno;
    const dia     = parseInt(td.dataset.dia);
    const mes     = parseInt(td.dataset.mes).toString().padStart(2, '0');
    const anio    = td.dataset.anio;
    const fecha   = `${anio}-${mes}-${dia.toString().padStart(2, '0')}`;

    // Devuelve una promesa con true/false (la usa la hoja de captura móvil
    // para no avanzar de día si falla); en escritorio se ignora.

    return fetch(cfgAgv.urlGuardar, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF_AGV },
        body: JSON.stringify({ area_interna: interna, fecha, turno, cantidad: valor === '' ? null : parseInt(valor), comentario: comentario || '' })
    })
    .then(r => r.json())
    .then(data => {
        if (data.ok) {
            if (!DATOS_AGV[interna]) DATOS_AGV[interna] = {};
            if (!DATOS_AGV[interna][turno]) DATOS_AGV[interna][turno] = {};
            if (data.eliminado || !valor) {
                delete DATOS_AGV[interna][turno][dia];
            } else {
                DATOS_AGV[interna][turno][dia] = { cantidad: data.cantidad, comentario: data.comentario };
            }
            pintarCeldaAgv(td);
            // Totales del día, encabezado del área y KPIs sin recargar (bitacora_agv_escritorio.js)
            if (window.agveRecalcular) window.agveRecalcular();
            if (document.getElementById('chartCumplimiento')) cargarCumplimiento();
            return true;
        } else {
            showToast({ title: (cfgAgv.i18n || {}).noSeGuardo || 'No se pudo guardar', description: data.error || window.TXT_REVISA_CONEXION }, 'error');
            return false;
        }
    })
    .catch(() => { showToast({ title: (cfgAgv.i18n || {}).noSeGuardo || 'No se pudo guardar', description: window.TXT_REVISA_CONEXION }, 'error'); return false; });
}

// ── Gráfico de cumplimiento ─────────────────────────────────────────────────────

// Límite de días entre "Desde" y "Hasta" (vista Día): un rango de varios años
// hace que la consulta día a día sea muy lenta. Si se excede, se recorta el
// campo que NO se acaba de tocar para mantener el límite, avisando con un toast.
const EF_LIMITE_DIAS = 90;
let _efAjustandoRango = false;

function _efPad(n) { return String(n).padStart(2, '0'); }
function _efIsoLocal(d) { return d.getFullYear() + '-' + _efPad(d.getMonth() + 1) + '-' + _efPad(d.getDate()); }
function _efParseIsoLocal(s) {
    if (!s) return null;
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
}

// Devuelve true si tuvo que ajustar el rango (en ese caso ya disparó su propia
// carga vía el evento 'change' del campo corregido; el llamador no debe volver
// a cargar).
function limitarRangoEf(dpIdCambiado) {
    if (_efAjustandoRango) return false;
    const desdeEl = document.querySelector('#dp-ef-desde .dp-value');
    const hastaEl = document.querySelector('#dp-ef-hasta .dp-value');
    const desde = _efParseIsoLocal(desdeEl.value);
    const hasta = _efParseIsoLocal(hastaEl.value);
    if (!desde || !hasta) return false;

    const diffDias = Math.round((hasta - desde) / 86400000);
    if (diffDias <= EF_LIMITE_DIAS) return false;

    _efAjustandoRango = true;
    if (dpIdCambiado === 'dp-ef-desde') {
        const nuevaHasta = new Date(desde);
        nuevaHasta.setDate(nuevaHasta.getDate() + EF_LIMITE_DIAS);
        hastaEl.value = _efIsoLocal(nuevaHasta);
        hastaEl.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
        const nuevaDesde = new Date(hasta);
        nuevaDesde.setDate(nuevaDesde.getDate() - EF_LIMITE_DIAS);
        desdeEl.value = _efIsoLocal(nuevaDesde);
        desdeEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    _efAjustandoRango = false;
    const tx  = cfgAgv.i18n || {};
    showToast({ title: tx.rangoAjustado || 'Rango ajustado',
                description: (tx.rangoMaxDias || 'El máximo es de {dias} días').replace('{dias}', EF_LIMITE_DIAS) }, 'warning');
    return true;
}

// La llama el segmentado Día · Mes · Año (y la vista de celular, sin botón)
function setVistaEf(vista) {
    vistaEfAgv = vista;
    document.querySelectorAll('#agve-vista [role="radio"]').forEach(b => {
        const on = b.dataset.vista === vista;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
    });
    ['dia', 'mes', 'anio'].forEach(v => {
        const el = document.getElementById('ef-rango-' + v);
        if (el) el.hidden = v !== vista;
    });
    const sub = document.getElementById('agve-ef-sub');
    const tx  = cfgAgv.i18n || {};
    if (sub) sub.textContent = vista === 'dia' ? (tx.porDia || 'AGVs reales vs target · por día')
                             : vista === 'mes' ? (tx.porMes || 'AGVs reales vs target · por mes')
                             : (tx.porAnio || 'AGVs reales vs target · por año');
    cargarCumplimiento();
}

function cargarCumplimiento() {
    const interna = document.getElementById('ef-interna').value;
    if (!interna) return;
    let url = `${cfgAgv.urlCumplimiento}?area_interna=${interna}&vista=${vistaEfAgv}`;

    if (vistaEfAgv === 'dia') {
        url += `&desde=${document.querySelector('#dp-ef-desde .dp-value').value}&hasta=${document.querySelector('#dp-ef-hasta .dp-value').value}`;
    } else if (vistaEfAgv === 'mes') {
        url += `&anio=${document.getElementById('ef-mes-anio').value}&mes_desde=${document.getElementById('ef-mes-desde').value}&mes_hasta=${document.getElementById('ef-mes-hasta').value}`;
    } else if (vistaEfAgv === 'anio') {
        url += `&anio_desde=${document.getElementById('ef-anio-desde').value}&anio_hasta=${document.getElementById('ef-anio-hasta').value}`;
    }
    fetch(url).then(r => r.json()).then(data => { if (data.ok) renderizarCumplimiento(data.datos); }).catch(() => {});
}

function renderizarCumplimiento(datos) {
    // La tarjeta móvil (bitacora_agv_movil.js) pinta su lista con estos mismos datos.
    document.dispatchEvent(new CustomEvent('agv:cumplimiento', {
        detail: { datos, vista: vistaEfAgv, interna: document.getElementById('ef-interna').value }
    }));
    const labels       = datos.map(d => d.label);
    const cantidades   = datos.map(d => d.cantidad);
    const targets      = datos.map(d => d.target);
    const cumplimiento = datos.map(d => d.cumplimiento);
    const indigoSolid  = colorIndigo();
    const indigoAlpha  = colorIndigoRgba(0.75);
    const colorValores = esModoOscuro() ? '#FFFFFF' : indigoSolid;
    const bgColors     = cumplimiento.map((v, i) => v === null ? 'rgba(136,135,128,0.3)' : v >= 100 ? indigoAlpha : 'rgba(226,75,74,0.75)');
    const bdColors     = cumplimiento.map((v, i) => v === null ? '#888780'               : v >= 100 ? indigoSolid : '#E24B4A');

    if (chartCumplimiento) chartCumplimiento.destroy();

    chartCumplimiento = new Chart(document.getElementById('chartCumplimiento'), {
        type: 'bar',
        data: {
            labels,
            datasets: [
                { label: 'AGVs', data: cantidades, backgroundColor: bgColors, borderColor: bdColors, borderWidth: 1, borderRadius: 4, order: 2 },
                { type: 'line', label: 'Target', data: targets, borderColor: '#F59E0B', borderWidth: 2, borderDash: [6, 4], pointRadius: 3, fill: false, order: 1 }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            layout: { padding: { top: 26 } },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: ctx => ctx.dataset.type === 'line'
                            ? ` Target: ${ctx.parsed.y ?? '—'}`
                            : ` ${ctx.parsed.y} AGVs`
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { font: { size: 11 }, color: '#888780', maxRotation: 45, autoSkip: true } },
                y: { min: 0, suggestedMax: Math.max(...cantidades, ...targets.filter(t => t !== null && t !== undefined), 1) * 1.15, grid: { color: 'rgba(136,135,128,0.15)' }, ticks: { font: { size: 11 }, color: '#888780' } }
            },
            animation: {
                onComplete: function() {
                    const chart = this;
                    const meta  = chart.getDatasetMeta(0);
                    const ctx2  = chart.ctx;
                    ctx2.save();
                    ctx2.font      = 'bold 11px sans-serif';
                    ctx2.textAlign = 'center';
                    chart.data.datasets[0].data.forEach((val, i) => {
                        if (!val) return;
                        const bar = meta.data[i];
                        const cum = cumplimiento[i];
                        ctx2.fillStyle = cum !== null && cum >= 100 ? colorValores : '#E24B4A';
                        ctx2.fillText(String(val), bar.x, bar.y - 6);
                    });
                    ctx2.restore();
                }
            }
        }
    });

    const tabla = document.getElementById('ef-tabla');
    const thead = tabla.querySelector('thead tr');
    const filas = tabla.querySelectorAll('tbody tr');
    while (thead.children.length > 1) thead.removeChild(thead.lastChild);
    filas.forEach(tr => { while (tr.children.length > 1) tr.removeChild(tr.lastChild); });

    const thStyle = 'padding:6px 8px; text-align:center; border:0.5px solid var(--border); min-width:60px; font-weight:500; font-size:11px; color:var(--text-3);';
    const tdStyle = 'padding:6px 8px; border:0.5px solid var(--border); text-align:center; font-family:"DM Mono",monospace; font-size:11px;';

    datos.forEach(d => {
        const th = document.createElement('th');
        th.style.cssText = thStyle;
        th.textContent = d.label;
        thead.appendChild(th);

        const td0 = document.createElement('td');
        td0.style.cssText = tdStyle;
        td0.textContent = d.cantidad > 0 ? d.cantidad : '—';
        filas[0].appendChild(td0);

        const td1 = document.createElement('td');
        td1.style.cssText = tdStyle;
        td1.textContent = d.target ?? '—';
        filas[1].appendChild(td1);

        const td2 = document.createElement('td');
        td2.style.cssText = tdStyle;
        if (d.cumplimiento !== null) {
            const color = d.cumplimiento >= 100 ? '#3B6D11' : '#A32D2D';
            const bg    = d.cumplimiento >= 100 ? '#EAF3DE' : '#FCEBEB';
            td2.innerHTML = `<span style="display:inline-block;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:600;background:${bg};color:${color};">${d.cumplimiento}%</span>`;
        } else {
            td2.textContent = '—';
        }
        filas[2].appendChild(td2);
    });
}

// ── Targets ────────────────────────────────────────────────────────────────────
function abrirModalTarget(event, claveInterna, nombreInterna) {
    targetInternaId = claveInterna;
    document.getElementById('modal-target-agv-subtitulo').textContent =
        `${nombreInterna} — ${cfgAgv.mesNombre} ${cfgAgv.anio}`;

    const trigger = event ? { currentTarget: event.currentTarget } : null;

    fetch(`${cfgAgv.urlTargetGet}?area_interna=${claveInterna}&anio=${cfgAgv.anio}&mes=${cfgAgv.mes}`)
        .then(r => r.json())
        .then(mensual => {
        document.getElementById('modal-target-agv-mensual').value = mensual.target_cantidad ?? '';
        abrirModalConAnimacion('modal-target-agv', trigger);
        document.getElementById('modal-target-agv-mensual').focus();
    });
}

function cerrarModalTarget() {
    cerrarModalConAnimacion('modal-target-agv');
    targetInternaId = null;
}

function guardarTargetAgv() {
    const mensual = document.getElementById('modal-target-agv-mensual').value.trim();

    fetch(cfgAgv.urlTargetGuardar, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF_AGV },
        body: JSON.stringify({
            area_interna:    targetInternaId,
            anio:            cfgAgv.anio,
            mes:             cfgAgv.mes,
            target_cantidad: mensual === '' ? null : parseInt(mensual),
            })
        }).then(r => r.json()).then(res => {
        if (res.ok) {
            targetMensual[targetInternaId] = res.target_cantidad;
            actualizarBadgeTarget(targetInternaId);
            cerrarModalTarget();
            aplicarColoresCeldas(targetInternaId);
            cargarCumplimiento();
        } else {
            showToast({ title: (cfgAgv.i18n || {}).noSeGuardoMeta || 'No se pudo guardar la meta', description: res.error || window.TXT_REVISA_CONEXION }, 'error');
        }
    });
}

function aplicarColoresCeldas(interna) {
    document.querySelectorAll(`.celda-agv[data-interna="${interna}"]`).forEach(pintarCeldaAgv);
    actualizarBadgeTarget(interna);
}

function cargarTargets() {
    const promesas = INTERNAS.map(interna =>
        fetch(`${cfgAgv.urlTargetGet}?area_interna=${interna}&anio=${cfgAgv.anio}&mes=${cfgAgv.mes}`)
        .then(r => r.json())
        .then(data => {
            if (data.ok) {
                targetMensual[interna] = data.target_cantidad;
                actualizarBadgeTarget(interna);
            }
        })
    );
    return Promise.all(promesas);
}

function cargarTargetsGrafico() {
    return cargarTargets();
}

// El texto "Target N / turno" del botón, los totales y los KPIs los pinta
// bitacora_agv_escritorio.js con el targetMensual ya actualizado.
function actualizarBadgeTarget(interna) {
    if (window.agveRecalcular) window.agveRecalcular();
}

// ── Eventos y arranque ─────────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { cerrarModalAgv(); cerrarModalTarget(); }
});

document.addEventListener('DOMContentLoaded', () => {
    const modalAgv = document.getElementById('modal-agv');
    if (modalAgv) modalAgv.addEventListener('click', function(e) { if (e.target === this) cerrarModalAgv(); });

    const modalTarget = document.getElementById('modal-target-agv');
    if (modalTarget) modalTarget.addEventListener('click', function(e) { if (e.target === this) cerrarModalTarget(); });

    cargarDatosAgv();
    cargarTargets().then(() => {
        INTERNAS.forEach(interna => aplicarColoresCeldas(interna));
        if (document.getElementById('chartCumplimiento')) cargarCumplimiento();
    });

    // Desde/Hasta son el selector de fecha único; no soporta onchange="" inline
    // como el <input type="date"> nativo que reemplazó, se engancha aquí.
    // limitarRangoEf() recorta el rango si excede EF_LIMITE_DIAS; si lo hizo,
    // ya disparó su propia carga (vía el 'change' del campo que corrigió) y
    // no hay que llamar cargarCumplimiento() de nuevo aquí.
    // Sin áreas con gráfico no existen los campos del rango: no hay nada que enganchar.
    ['dp-ef-desde', 'dp-ef-hasta'].forEach(id => {
        const campo = document.querySelector('#' + id + ' .dp-value');
        if (!campo) return;
        campo.addEventListener('change', function () {
            if (limitarRangoEf(id)) return;
            cargarCumplimiento();
        });
    });
});

// ── Redibujar la gráfica al cambiar el color de acento o el tema ──────────
// Chart.js pinta colores resueltos en píxeles al crear el chart; no reaccionan
// solos a un cambio de var(--indigo), así que hay que volver a cargarla.
document.addEventListener('accentchange', () => {
    if (document.getElementById('ef-interna')) cargarCumplimiento();
});
