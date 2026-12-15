/* hora_hora.js — Hora x hora, escritorio (≥1024 px).
 *
 *  1. Configuración, estado y utilidades
 *  2. Celdas: pintar y capturar (modal; Enter guarda y abre la hora siguiente)
 *  3. Guardar en el servidor (enviarValor)
 *  4. Totales, indicador del día, total de cada turno y resumen del mes
 *  5. Turnos: mostrar u ocultar la tabla (se recuerda por usuario en localStorage)
 *  6. Gráfica de eficiencia: rango, carga, barras HTML y su tabla
 *  7. Targets: modal y botón del encabezado
 *  8. Eventos y arranque
 *
 * hora_hora_movil.js (celular) lee de aquí: DATOS, targetSkid, targetEf, SKIDS_POR_HORA, vistaEf,
 * enviarValor(), setVistaEf(), cargarEficiencia(), abrirModalTarget() y el evento 'hxh:eficiencia'.
 * Por eso siguen siendo globales de script y conservan su nombre.
 */

// ── 1. Configuración, estado y utilidades ─────────────────────────────────────
const cfg  = window.HORA_HORA_CFG || {};
const IDIOMA = cfg.lang || document.documentElement.lang || 'es';
const LANG   = IDIOMA === 'es' ? 'es-MX' : IDIOMA;   // es-MX: punto decimal (83.2), como el resto del sistema
const TXT  = Object.assign({
    rangoAjustado:  'Rango ajustado',
    noSeGuardo:     'No se pudo guardar',
    noSeGuardoMeta: 'No se pudo guardar la meta',
    rangoMaxDias:   'El máximo es de {dias} días',
    sinCaptura:     'sin captura',
    nSkid:          '{n} skid',
    sinRegistro:    'sin registro',
    hoy:            'HOY',
    targetN:        'Target {n} / h',
    metaPct:        'meta {m} %',
    meta:           'Meta {x}%',
    totalTurno:     'Total del turno {n} skid · {d} de {t} días con registro',
    diasSub:        'de {n} · {m} en meta',
    mostrarTabla:   'Mostrar tabla del turno',
    ocultarTabla:   'Ocultar tabla del turno',
    turnoDia:       'Turno de día',
    turnoNoche:     'Turno de noche',
    porDia:         'Skid corridos vs planeados · por día',
    porMes:         'Skid corridos vs planeados · por mes',
    porAnio:        'Skid corridos vs planeados · por año',
}, cfg.i18n || {});

// CSRF desde cookie
const CSRF = document.cookie.split(';').find(s => s.trim().startsWith('csrftoken='))?.trim().split('=')[1] || '';

// Estado global — DATOS {area: {turno: {dia: {hora: valor}}}} se actualiza al guardar celdas
let DATOS            = cfg.datos || {};
const SKIDS_POR_HORA = 63;   // skids planeados por cada hora capturada — igual que SKIDS_POR_HORA en views/hora_hora.py
const META_DEFAULT   = 91;   // meta de eficiencia si el mes no tiene target (la misma que usa la vista de celular)

let celdaActual  = null;
let targetAreaId = null;
let targetSkid   = {};
let targetEf     = {};
let vistaEf      = 'dia';
let metaGrafica  = null;     // meta del periodo de la gráfica; no toca targetEf (el mes de la pantalla)

const HORAS_TURNO = {
    dia:   [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
    noche: [18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4, 5],
};

// Reemplaza {clave} por su valor
function txt(clave, vars) {
    let s = TXT[clave] || '';
    Object.keys(vars || {}).forEach(k => { s = s.split('{' + k + '}').join(vars[k]); });
    return s;
}

// Igual que txt(), pero escribe en el elemento con las claves de "negritas" en <b> (sin innerHTML)
function pintarFrase(el, plantilla, vars, negritas) {
    if (!el) return;

    const frag = document.createDocumentFragment();
    plantilla.split(/(\{\w+\})/).forEach(trozo => {
        const m = trozo.match(/^\{(\w+)\}$/);
        if (!m) { if (trozo) frag.appendChild(document.createTextNode(trozo)); return; }
        
        const valor = String(vars[m[1]] ?? '');
        if ((negritas || []).includes(m[1])) {
            const b = document.createElement('b');
            b.textContent = valor;
            frag.appendChild(b);
        } else {
            frag.appendChild(document.createTextNode(valor));
        }
    });
    el.replaceChildren(frag);
}

const pad2       = n => String(n).padStart(2, '0');
const sumar      = o => Object.values(o).reduce((s, v) => s + v, 0);
const redondear1 = x => Math.round(x * 10) / 10;
const fmtNum     = v => Number(v).toLocaleString(LANG);
const fmtPct     = v => Number(v).toLocaleString(LANG, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtMeta    = v => Number(v).toLocaleString(LANG, { maximumFractionDigits: 1 });

function datosDe(aid, turno, dia) { return DATOS[aid]?.[turno]?.[dia] || {}; }
function metaDe(aid) { return targetEf[aid] ?? META_DEFAULT; }

// "7 dic" / "Dec 7"
function fechaCorta(anio, mes, dia) {
    return new Date(anio, mes - 1, dia).toLocaleDateString(LANG, { day: 'numeric', month: 'short' }).replace('.', '');
}

// Número con separador de miles, o "–" tenue si no hay dato
function ponerNum(id, v) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = v === null ? '–' : fmtNum(v);
    el.classList.toggle('vacio', v === null);
}

// Chip de eficiencia (1 decimal, sin %): verde ≥ meta, rojo < meta; "–" sin dato
function ponerChipEf(el, ef, meta) {
    if (!el) return;
    el.classList.toggle('vacio', ef === null);
    if (ef === null) { el.textContent = '–'; return; }

    const chip = document.createElement('span');
    chip.className = 'hxe-chip-ef ' + (ef >= meta ? 'ok' : 'bajo');
    chip.textContent = fmtPct(ef);
    el.replaceChildren(chip);
}

// ── 2. Celdas: pintar y capturar ──────────────────────────────────────────────
function pintarCelda(td) {
    const aid  = td.dataset.area, turno = td.dataset.turno;
    const dia  = +td.dataset.dia, hora = +td.dataset.hora;
    const v    = datosDe(aid, turno, dia)[hora];
    const span = td.querySelector('.valor-celda');
    const tS   = targetSkid[aid];
    const base = fechaCorta(+td.dataset.anio, +td.dataset.mes, dia) + ' · ' + pad2(hora) + ':00 · ';

    span.className = 'valor-celda';
    if (v === undefined || v === null) {
        span.textContent = '';
        td.title = base + TXT.sinCaptura;
        return;
    }
    span.textContent = v;
    span.classList.add(tS === null || tS === undefined ? 'neutro' : (v >= tS ? 'ok' : 'bajo'));
    td.title = base + txt('nSkid', { n: v });
}

function aplicarColoresSkid(aid) {
    document.querySelectorAll(`.celda-hora[data-area="${aid}"]`).forEach(pintarCelda);
    pintarTarget(aid);
}

function cargarDatos() {
    document.querySelectorAll('.celda-hora').forEach(pintarCelda);
    recalcularTodos();
}

function editarCelda(td) {
    celdaActual = td;
    const dia  = +td.dataset.dia, hora = +td.dataset.hora;
    const v    = datosDe(td.dataset.area, td.dataset.turno, dia)[hora];
    const fecha = new Date(+td.dataset.anio, +td.dataset.mes - 1, dia)
        .toLocaleDateString(LANG, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    document.getElementById('modal-titulo').textContent    = pad2(hora) + ':00 · ' + fecha;
    document.getElementById('modal-subtitulo').textContent = td.dataset.turno === 'dia' ? TXT.turnoDia : TXT.turnoNoche;
    
    const input = document.getElementById('modal-input');
    input.value = v ?? '';
    document.getElementById('modal-hora').style.display = 'flex';
    setTimeout(() => { input.focus(); input.select(); }, 50);
}

// La celda de la hora siguiente del mismo día y turno (null en la última hora)
function celdaSiguiente(td) {
    const horas = HORAS_TURNO[td.dataset.turno] || [];
    const i = horas.indexOf(+td.dataset.hora);
    if (i < 0 || i === horas.length - 1) return null;
    return document.querySelector(
        `.celda-hora[data-area="${td.dataset.area}"][data-dia="${td.dataset.dia}"][data-turno="${td.dataset.turno}"][data-hora="${horas[i + 1]}"]`);
}

function modalHoraAbierto() {
    return document.getElementById('modal-hora').style.display === 'flex';
}

function cerrarModal() {
    document.getElementById('modal-hora').style.display = 'none';
    celdaActual = null;
}

function borrarModal() {
    if (!celdaActual) return;

    const td = celdaActual;
    cerrarModal();
    enviarValor(td, '');
}

// seguir = true (Enter): si se guardó, abre la hora siguiente para seguir capturando
function guardarModal(seguir) {
    if (!celdaActual) return;

    const td  = celdaActual;
    const val = document.getElementById('modal-input').value.trim();
    cerrarModal();
    enviarValor(td, val).then(ok => {
        if (!ok || !seguir) return;

        const sig = celdaSiguiente(td);
        if (sig) editarCelda(sig);
    });
}

// ── 3. Guardar en el servidor ─────────────────────────────────────────────────
// valor: texto del número, o '' para borrar. Devuelve una promesa con true/false
// (la hoja de captura del celular la usa para no avanzar de hora si falla).
function enviarValor(td, valor) {
    const area  = td.dataset.area, turno = td.dataset.turno;
    const hora  = +td.dataset.hora, dia = +td.dataset.dia;
    const fecha = `${td.dataset.anio}-${pad2(td.dataset.mes)}-${pad2(dia)}`;
    const falla = desc => {
        showToast({ title: TXT.noSeGuardo, description: desc || window.TXT_REVISA_CONEXION }, 'error');
        return false;
    };

    return fetch(cfg.urlGuardar, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
        body: JSON.stringify({ area_id: area, fecha, turno, hora, valor: valor === '' ? null : parseInt(valor, 10) }),
    })
    .then(r => r.json())
    .then(data => {
        if (!data.ok) return falla(data.error);
        DATOS[area] ??= {};
        DATOS[area][turno] ??= {};
        DATOS[area][turno][dia] ??= {};
        if (data.eliminado) {
            delete DATOS[area][turno][dia][hora];
        } else {
            DATOS[area][turno][dia][hora] = data.valor;
        }
        pintarCelda(td);
        recalcularArea(area);
        if (document.getElementById('ef-area')) cargarEficiencia();
        return true;
    })
    .catch(() => falla());
}

// ── 4. Totales, indicador del día, total de cada turno y resumen del mes ──────
function recalcularArea(aid) {
    aid = String(aid);
    const nDias = cfg.diasMes || 31;
    const meta  = metaDe(aid);

    // Por turno: Total y Hrs (minutos: horas capturadas × 60) de cada día + total del turno en su encabezado
    ['dia', 'noche'].forEach(turno => {
        let total = 0, conReg = 0;
        for (let d = 1; d <= nDias; d++) {
            const o = datosDe(aid, turno, d), hrs = Object.keys(o).length;
            ponerNum(`total-${turno}-dia-${aid}-${d}`, hrs ? sumar(o) : null);
            ponerNum(`hrs-${turno}-${aid}-${d}`, hrs ? hrs * 60 : null);
            if (hrs) { total += sumar(o); conReg++; }
        }
        pintarFrase(document.getElementById(`hxe-tot-${turno}-${aid}`), TXT.totalTurno,
                    { n: fmtNum(total), d: conReg, t: nDias }, ['n']);
    });

    // Indicador del día (suma de los dos turnos) y acumulado del mes
    let mCorr   = 0;
    let mPlan   = 0;
    let diasReg = 0;
    let diasOk  = 0;
    for (let d = 1; d <= nDias; d++) {
        const a = datosDe(aid, 'dia', d);
        const b = datosDe(aid, 'noche', d);
        const hrs  = Object.keys(a).length + Object.keys(b).length;
        const corr = sumar(a) + sumar(b);
        const plan = hrs * SKIDS_POR_HORA;
        const ef   = plan > 0 ? redondear1(corr / plan * 100) : null;
        ponerNum(`skid-corridos-${aid}-${d}`, hrs ? corr : null);
        ponerNum(`skid-planeados-${aid}-${d}`, hrs ? plan : null);
        ponerChipEf(document.getElementById(`skid-eficiencia-${aid}-${d}`), ef, meta);
        if (hrs) {
            mCorr += corr; mPlan += plan; diasReg++;
            if (ef >= meta) diasOk++;
        }
    }
    pintarResumen(aid, { mCorr, mPlan, diasReg, diasOk, nDias, meta });
}

function recalcularTodos() {
    (cfg.areasIds || []).forEach(recalcularArea);
}

// Tarjetas del resumen (solo hay un área configurada: la primera)
function pintarResumen(aid, r) {
    if (aid !== String((cfg.areasIds || [])[0])) return;

    const elEf = document.getElementById('hxe-kpi-ef');
    if (!elEf) return;

    const ef = r.mPlan > 0 ? redondear1(r.mCorr / r.mPlan * 100) : null;
    elEf.textContent = ef === null ? '–' : fmtPct(ef) + ' %';
    elEf.classList.toggle('vacio', ef === null);
    elEf.classList.toggle('ok',   ef !== null && ef >= r.meta);
    elEf.classList.toggle('bajo', ef !== null && ef < r.meta);
    document.getElementById('hxe-kpi-meta').textContent = txt('metaPct', { m: fmtMeta(r.meta) });
    ponerNum('hxe-kpi-corr', r.mPlan ? r.mCorr : null);
    ponerNum('hxe-kpi-plan', r.mPlan ? r.mPlan : null);
    ponerNum('hxe-kpi-dias', r.diasReg);
    document.getElementById('hxe-kpi-dias-sub').textContent = txt('diasSub', { n: r.nDias, m: r.diasOk });
}

// ── 5. Turnos: mostrar u ocultar la tabla ─────────────────────────────────────
// Por defecto día abierto y noche cerrada (así viene del servidor); lo que elija el
// usuario se guarda en este navegador con su id: {"dia": true, "noche": false}.
const CLAVE_TURNOS = 'hxh-turnos-' + (cfg.usuario || '');

function leerTurnos() {
    try { return JSON.parse(localStorage.getItem(CLAVE_TURNOS)) || {}; } catch (e) { return {}; }
}

function aplicarTurno(btn, abierto) {
    const tabla = document.getElementById(btn.getAttribute('aria-controls'));
    btn.setAttribute('aria-expanded', abierto ? 'true' : 'false');
    btn.title = abierto ? TXT.ocultarTabla : TXT.mostrarTabla;
    btn.closest('.hxe-turno').classList.toggle('cerrado', !abierto);
    if (!tabla) return;
    tabla.hidden = !abierto;
    
    // Al abrirse, queda en el mismo scroll horizontal que la tabla de Indicador
    const ref = tabla.closest('.hxe-area-card')?.querySelector('.hxe-ind-wrap');
    if (abierto && ref) tabla.scrollLeft = ref.scrollLeft;
}

function iniciarTurnos() {
    const guardado = leerTurnos();
    document.querySelectorAll('.hxe-turno-btn').forEach(btn => {
        const turno = btn.dataset.turno;
        aplicarTurno(btn, turno in guardado ? !!guardado[turno] : turno === 'dia');
        btn.addEventListener('click', () => {
            const abierto = btn.getAttribute('aria-expanded') !== 'true';
            aplicarTurno(btn, abierto);
            
            const g = leerTurnos();
            g[turno] = abierto;
            try { localStorage.setItem(CLAVE_TURNOS, JSON.stringify(g)); } catch (e) { /* modo privado: solo no se recuerda */ }
        });
    });
}

// Las tablas de un área se desplazan juntas en horizontal
function sincronizarScroll() {
    document.querySelectorAll('.hxe-area-card').forEach(card => {
        const wraps = card.querySelectorAll('.hxe-tabla-wrap');
        let moviendo = false;
        wraps.forEach(w => w.addEventListener('scroll', () => {
            if (moviendo) return;
            moviendo = true;
            wraps.forEach(o => { if (o !== w && !o.hidden) o.scrollLeft = w.scrollLeft; });
            moviendo = false;
        }));
    });
}

// ── 6. Gráfica de eficiencia ──────────────────────────────────────────────────
const Y_MAX = 115;   // escala de 0 a 115 %

// Límite de días entre "Desde" y "Hasta" (vista Día): un rango de varios años
// hace que la consulta día a día sea muy lenta. Si se excede, se recorta el
// campo que NO se acaba de tocar, avisando con un toast. Si quedan al revés
// (inicio después del final), el otro campo toma la misma fecha.
const EF_LIMITE_DIAS = 90;
let _efAjustandoRango = false;

function _efIsoLocal(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

function _efParseIsoLocal(s) {
    if (!s) return null;
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
}

// Devuelve true si tuvo que ajustar el rango (en ese caso ya disparó su propia
// carga vía el evento 'change' del campo corregido; el llamador no debe volver a cargar).
function limitarRangoEf(dpIdCambiado) {
    if (_efAjustandoRango) return false;

    const desdeEl = document.querySelector('#dp-ef-desde .dp-value');
    const hastaEl = document.querySelector('#dp-ef-hasta .dp-value');
    const desde = _efParseIsoLocal(desdeEl.value);
    const hasta = _efParseIsoLocal(hastaEl.value);
    if (!desde || !hasta) return false;

    const diffDias = Math.round((hasta - desde) / 86400000);
    if (diffDias >= 0 && diffDias <= EF_LIMITE_DIAS) return false;

    const alReves = diffDias < 0;
    _efAjustandoRango = true;
    if (dpIdCambiado === 'dp-ef-desde') {
        const nuevaHasta = new Date(desde);
        if (!alReves) nuevaHasta.setDate(nuevaHasta.getDate() + EF_LIMITE_DIAS);
        hastaEl.value = _efIsoLocal(nuevaHasta);
        hastaEl.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
        const nuevaDesde = new Date(hasta);
        if (!alReves) nuevaDesde.setDate(nuevaDesde.getDate() - EF_LIMITE_DIAS);
        desdeEl.value = _efIsoLocal(nuevaDesde);
        desdeEl.dispatchEvent(new Event('change', { bubbles: true }));
    }
    _efAjustandoRango = false;
    if (!alReves) {
        showToast({ title: TXT.rangoAjustado, description: txt('rangoMaxDias', { dias: EF_LIMITE_DIAS }) }, 'warning');
    }
    return true;
}

// Mes y Año: inicio ≤ final (si quedan al revés se intercambian)
function ordenarParEf(idDesde, idHasta) {
    const a = document.getElementById(idDesde), b = document.getElementById(idHasta);
    if (a && b && a.value !== '' && b.value !== '' && +a.value > +b.value) [a.value, b.value] = [b.value, a.value];
}

const anioValido = v => /^\d{4}$/.test(String(v));

// La llama el segmentado Día · Mes · Año (y la vista de celular, sin botón)
function setVistaEf(vista) {
    vistaEf = vista;
    document.querySelectorAll('#hxe-vista [role="radio"]').forEach(b => {
        const on = b.dataset.vista === vista;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
    });
    ['dia', 'mes', 'anio'].forEach(v => {
        const el = document.getElementById('ef-rango-' + v);
        if (el) el.hidden = v !== vista;
    });

    const sub = document.getElementById('hxe-ef-sub');
    if (sub) sub.textContent = vista === 'dia' ? TXT.porDia : (vista === 'mes' ? TXT.porMes : TXT.porAnio);
    cargarEficiencia();
}

let _efPeticion = 0;   // solo se pinta la respuesta de la última petición

function cargarEficiencia() {
    const areaEl = document.getElementById('ef-area');
    if (!areaEl || !areaEl.value) return;

    const aid = areaEl.value;
    const p   = new URLSearchParams({ area_id: aid, vista: vistaEf });
    const ctx = { vista: vistaEf };
    let tAnio = cfg.anio, tMes = cfg.mes;

    if (vistaEf === 'dia') {
        const desde = document.querySelector('#dp-ef-desde .dp-value').value;
        const hasta = document.querySelector('#dp-ef-hasta .dp-value').value;
        if (!desde || !hasta) return;
        p.set('desde', desde);
        p.set('hasta', hasta);
        [tAnio, tMes] = desde.split('-').map(Number);
    } else if (vistaEf === 'mes') {
        ordenarParEf('ef-mes-desde', 'ef-mes-hasta');
        
        const anio = document.getElementById('ef-mes-anio').value;
        if (!anioValido(anio)) return;
        ctx.anio     = +anio;
        ctx.mesDesde = +document.getElementById('ef-mes-desde').value;
        p.set('anio', anio);
        p.set('mes_desde', ctx.mesDesde);
        p.set('mes_hasta', document.getElementById('ef-mes-hasta').value);
        tAnio = ctx.anio;
        tMes  = ctx.mesDesde;
    } else {
        ordenarParEf('ef-anio-desde', 'ef-anio-hasta');
        const desde = document.getElementById('ef-anio-desde').value, hasta = document.getElementById('ef-anio-hasta').value;
        if (!anioValido(desde) || !anioValido(hasta)) return;
        p.set('anio_desde', desde);
        p.set('anio_hasta', hasta);
    }

    const n = ++_efPeticion;
    Promise.all([
        fetch(`${cfg.urlTargetGet}?area_id=${aid}&anio=${tAnio}&mes=${tMes}`).then(r => r.json()).catch(() => ({})),
        fetch(`${cfg.urlEficiencia}?${p}`).then(r => r.json()),
    ])
    .then(([tData, data]) => {
        if (n !== _efPeticion) return;
        metaGrafica = tData && tData.ok && tData.target_eficiencia != null ? tData.target_eficiencia : metaDe(aid);
        if (data.ok) renderizarEficiencia(data.datos, ctx);
    })
    .catch(() => {});
}

// Encabezado, tooltip y resaltado de cada columna según el modo
function columnaEf(d, i, ctx) {
    const hoy = cfg.hoy || '';
    if (ctx.vista === 'dia') {
        const [y, m, dd] = (d.fecha || '').split('-').map(Number);
        const dow   = (new Date(y, m - 1, dd).getDay() + 6) % 7;   // lunes = 0
        const esHoy = d.fecha === hoy;
        return {
            num: dd, sub: esHoy ? TXT.hoy : (cfg.iniciales || [])[dow] || '',
            clase: esHoy ? 'hoy' : (dow >= 5 ? 'finde' : ''), tip: fechaCorta(y, m, dd),
        };
    }
    if (ctx.vista === 'mes') {
        const mes = ctx.mesDesde + i;
        let nombre = new Date(ctx.anio, mes - 1, 1).toLocaleDateString(LANG, { month: 'short' }).replace('.', '');
        nombre = nombre.charAt(0).toUpperCase() + nombre.slice(1);
        return { num: nombre, sub: '', clase: hoy.slice(0, 7) === `${ctx.anio}-${pad2(mes)}` ? 'actual' : '', tip: nombre + ' ' + ctx.anio };
    }
    return { num: d.label, sub: '', clase: hoy.slice(0, 4) === String(d.label) ? 'actual' : '', tip: String(d.label) };
}

function pintarEjeEf() {
    const eje = document.getElementById('hxe-graf-y'), guias = document.getElementById('hxe-graf-guias');
    if (!eje || !guias) return;
    [0, 25, 50, 75, 100].forEach(v => {
        const abajo = v / Y_MAX * 100 + '%';
        const et = document.createElement('span');
        et.textContent = v + '%';
        et.style.bottom = abajo;
        eje.appendChild(et);

        const g = document.createElement('span');
        g.className = 'hxe-graf-guia';
        g.style.bottom = abajo;
        guias.appendChild(g);
    });
}

function renderizarEficiencia(datos, ctx) {
    ctx = ctx || { vista: vistaEf };
    const aid  = document.getElementById('ef-area').value;
    const meta = metaGrafica ?? metaDe(aid);
    // La tarjeta del celular (hora_hora_movil.js) pinta su lista con estos mismos datos.
    document.dispatchEvent(new CustomEvent('hxh:eficiencia', { detail: { datos, vista: ctx.vista, meta } }));

    const lienzo = document.getElementById('hxe-ef-lienzo');
    if (!lienzo) return;
    lienzo.style.setProperty('--n', Math.max(datos.length, 1));
    document.getElementById('hxe-ef-meta').textContent = txt('meta', { x: fmtMeta(meta) });
    document.getElementById('hxe-graf-meta').style.bottom = Math.min(meta, Y_MAX) / Y_MAX * 100 + '%';

    const tabla   = document.getElementById('ef-tabla');
    const filaCab = tabla.querySelector('thead tr');
    const filas   = tabla.querySelectorAll('tbody tr');
    [filaCab, ...filas].forEach(tr => { while (tr.children.length > 1) tr.lastElementChild.remove(); });

    const cols = document.createDocumentFragment();
    datos.forEach((d, i) => {
        const c      = columnaEf(d, i, ctx);
        const tiene  = d.planeados > 0 && d.eficiencia !== null;
        const metaD  = d.target_ef ?? meta;
        const estado = tiene && d.eficiencia >= metaD ? 'ok' : 'bajo';

        // Columna de la gráfica: valor arriba y barra
        const col = document.createElement('div');
        col.className = 'hxe-col' + (c.clase ? ' ' + c.clase : '');
        col.title = c.tip + ' · ' + (tiene ? fmtPct(d.eficiencia) + ' %' : TXT.sinRegistro);
        if (tiene) {
            const val = document.createElement('span');
            val.className = 'hxe-col-val ' + estado;
            val.textContent = fmtPct(d.eficiencia);   // sin "%": cabe en columnas de 30 px (el tooltip sí lo lleva)

            const barra = document.createElement('span');
            barra.className = 'hxe-barra ' + estado;
            barra.style.height = Math.min(d.eficiencia, Y_MAX) / Y_MAX * 100 + '%';
            col.append(val, barra);
        }
        cols.appendChild(col);

        // Encabezado de la tabla: número (o mes / año) y, en Día, la inicial o HOY
        const th = document.createElement('th');
        th.scope = 'col';
        if (c.clase) th.className = c.clase;

        const num = document.createElement('span');
        num.className = 'hxe-dn';
        num.textContent = c.num;
        th.appendChild(num);
        if (c.sub) {
            const sub = document.createElement('span');
            sub.className = 'hxe-di';
            sub.textContent = c.sub;
            th.appendChild(sub);
        }
        filaCab.appendChild(th);

        // Filas: corridos, planeados y eficiencia
        const celdas = [0, 1, 2].map(() => {
            const td = document.createElement('td');
            if (c.clase) td.className = c.clase;
            return td;
        });
        [d.corridos, d.planeados].forEach((v, k) => {
            celdas[k].textContent = d.planeados > 0 ? fmtNum(v) : '–';
            celdas[k].classList.toggle('vacio', !(d.planeados > 0));
        });
        ponerChipEf(celdas[2], tiene ? d.eficiencia : null, metaD);
        celdas.forEach((td, k) => filas[k].appendChild(td));
    });
    document.getElementById('hxe-graf-cols').replaceChildren(cols);
}

// ── 7. Targets ────────────────────────────────────────────────────────────────
// Botón del encabezado: "Target 65 / h · meta 90 %"
function pintarTarget(aid) {
    if (String(aid) !== String((cfg.areasIds || [])[0])) return;

    const n = document.getElementById('hxe-target-n'), m = document.getElementById('hxe-target-meta');
    if (!n || !m) return;
    pintarFrase(n, TXT.targetN, { n: targetSkid[aid] ?? '–' }, ['n']);
    m.textContent = '· ' + txt('metaPct', { m: fmtMeta(metaDe(aid)) });
}

function abrirModalTarget(event, areaId, areaNombre) {
    targetAreaId = areaId;
    document.getElementById('modal-target-subtitulo').textContent = `${areaNombre} — ${cfg.mesNombre} ${cfg.anio}`;

    const anioModal = document.getElementById('modal-target-anio').value || cfg.anio;
    const trigger = event ? { currentTarget: event.currentTarget } : null;

    Promise.all([
        fetch(`${cfg.urlTargetGet}?area_id=${areaId}&anio=${cfg.anio}&mes=${cfg.mes}`).then(r => r.json()),
        fetch(`${cfg.urlTargetAnualGet}?area_id=${areaId}&anio=${anioModal}`).then(r => r.json()),
    ]).then(([mensual, anual]) => {
        document.getElementById('modal-target-skid').value    = mensual.target_skid ?? '';
        document.getElementById('modal-target-ef').value      = mensual.target_eficiencia ?? '';
        document.getElementById('modal-target-ef-anio').value = anual.target_eficiencia ?? '';
        abrirModalConAnimacion('modal-target-hxh', trigger);
        document.getElementById('modal-target-skid').focus();
    });
}

function cerrarModalTarget() {
    cerrarModalConAnimacion('modal-target-hxh');
    targetAreaId = null;
}

function guardarTarget() {
    const skid   = document.getElementById('modal-target-skid').value.trim();
    const ef     = document.getElementById('modal-target-ef').value.trim();
    const anio   = document.getElementById('modal-target-anio').value.trim();
    const efAnio = document.getElementById('modal-target-ef-anio').value.trim();
    const aid    = String(targetAreaId);

    Promise.all([
        fetch(cfg.urlTargetGuardar, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({
                area_id:           targetAreaId,
                anio:              cfg.anio,
                mes:               cfg.mes,
                target_skid:       skid === '' ? null : parseInt(skid, 10),
                target_eficiencia: ef   === '' ? null : parseFloat(ef),
            }),
        }).then(r => r.json()),
        fetch(cfg.urlTargetAnualGuardar, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({
                area_id:           targetAreaId,
                anio:              parseInt(anio, 10),
                target_eficiencia: efAnio === '' ? null : parseFloat(efAnio),
            }),
        }).then(r => r.json()),
    ]).then(([mensual, anual]) => {
        if (mensual.ok && anual.ok) {
            targetSkid[aid] = mensual.target_skid;
            targetEf[aid]   = mensual.target_eficiencia;
            cerrarModalTarget();
            recalcularArea(aid);
            aplicarColoresSkid(aid);
            cargarEficiencia();
        } else {
            showToast({ title: TXT.noSeGuardoMeta, description: mensual.error || anual.error || window.TXT_REVISA_CONEXION }, 'error');
        }
    })
    .catch(() => showToast({ title: TXT.noSeGuardoMeta, description: window.TXT_REVISA_CONEXION }, 'error'));
}

function cargarTargets() {
    const promesas = (cfg.areasIds || []).map(aid =>
        fetch(`${cfg.urlTargetGet}?area_id=${aid}&anio=${cfg.anio}&mes=${cfg.mes}`)
        .then(r => r.json())
        .then(data => {
            if (data.ok) {
                targetSkid[aid] = data.target_skid;
                targetEf[aid]   = data.target_eficiencia;
            }
        })
        .catch(() => {})
    );
    return Promise.all(promesas);
}

function cargarTargetAnual() {
    if (!targetAreaId) return;

    const anio = document.getElementById('modal-target-anio').value;
    fetch(`${cfg.urlTargetAnualGet}?area_id=${targetAreaId}&anio=${anio}`)
    .then(r => r.json())
    .then(data => {
        document.getElementById('modal-target-ef-anio').value = data.target_eficiencia ?? '';
    });
}

// ── 8. Eventos y arranque ─────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (modalHoraAbierto()) cerrarModal();
    if (targetAreaId !== null) cerrarModalTarget();
});
document.getElementById('modal-hora').addEventListener('click', function (e) {
    if (e.target === this) cerrarModal();
});
document.getElementById('modal-target-hxh').addEventListener('click', function (e) {
    if (e.target === this) cerrarModalTarget();
});

// Segmentado Día · Mes · Año: ← y → cambian de opción (patrón radiogroup)
document.getElementById('hxe-vista')?.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    
    const botones = [...e.currentTarget.querySelectorAll('[role="radio"]')];
    const i = botones.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    
    const sig = botones[(i + (e.key === 'ArrowRight' ? 1 : botones.length - 1)) % botones.length];
    sig.focus();
    sig.click();
});

document.addEventListener('DOMContentLoaded', () => {
    iniciarTurnos();
    sincronizarScroll();
    pintarEjeEf();
    cargarDatos();
    cargarTargets().then(() => {
        (cfg.areasIds || []).forEach(aid => { 
            aplicarColoresSkid(aid); 
            recalcularArea(aid); 
        });
        if (document.getElementById('ef-area')) cargarEficiencia();
    });

    // Desde/Hasta (vista Día) son el selector de fecha único: su valor vive en .dp-value
    // y avisa con 'change'. limitarRangoEf() corrige el rango y, si lo hizo, ya disparó
    // su propia carga: aquí no se vuelve a cargar.
    ['dp-ef-desde', 'dp-ef-hasta'].forEach(id => {
        const campo = document.querySelector('#' + id + ' .dp-value');
        if (!campo) return;
        campo.addEventListener('change', () => {
            if (limitarRangoEf(id)) return;
            cargarEficiencia();
        });
    });
});
