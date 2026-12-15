/* registro_produccion.js — Registro de producción, escritorio (≥1024 px)
 *
 * Plantilla: paros_app/registro_produccion.html
 *   Lee: #rpe[data-fecha|data-hoy|data-turno|data-area], .rpe-card[data-target],
 *        window.RP_TXT, TXT_*, URL_*, MOLDES_DATA, EQUIPOS_DATA (script en línea)
 *   Usa del script en línea: filtrarEquipoDropdown, validarEquipoTexto,
 *        equiposValidos, getEquipoDropdown, getMoldeDropdown
 *   Globales: showToast, avisarAlCargar (base_menu.html)
 *
 * 1. Configuración y utilidades
 * 2. Navegación: fecha, turno y área viajan en la URL (?fecha&turno&area)
 * 3. Selector de fecha: ‹ ›, Ir a hoy
 * 4. Calendario: popover con globo de registros por día (un request por mes)
 * 5. Filtro de turno y pestañas bloqueadas (aviso ámbar)
 * 6. Fila "Nuevo registro": turno segmentado, Enter para agregar, foco a Equipo
 * 7. Celdas editables con doble clic: equipo, turno, hora, molde + renderDt
 * 8. Agregar y eliminar registro
 * 9. Modal Exportar
 * 10. Menú ⋯ de fila
 * 11. Reordenar filas (arrastrar handle + teclado)
 */

// ── 1. Configuración y utilidades ────────────────────────────────────────────
const RP  = document.getElementById('rpe').dataset;     // fecha, hoy, turno, area
const TXT = window.RP_TXT || {};
const $   = id => document.getElementById(id);

const pad   = n => String(n).padStart(2, '0');
const aIso  = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const deIso = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const esc   = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num   = n => Number(n).toLocaleString(TXT.lang || 'es', { maximumFractionDigits: 1 });
const capitalizar = s => s.charAt(0).toUpperCase() + s.slice(1);

function sumarDias(iso, n) {
    const d = deIso(iso);
    d.setDate(d.getDate() + n);
    return aIso(d);
}

// ── 2. Navegación ────────────────────────────────────────────────────────────
// Recarga la página conservando fecha / turno / área y cambiando solo lo indicado.
function ir(cambios) {
    const p = { fecha: RP.fecha, turno: RP.turno, area: RP.area, ...cambios };
    if (p.fecha > RP.hoy) p.fecha = RP.hoy;
    window.location.href = '?' + new URLSearchParams(p).toString();
}

// ── 3. Selector de fecha ─────────────────────────────────────────────────────
$('rpe-dia-ant').addEventListener('click', () => ir({ fecha: sumarDias(RP.fecha, -1) }));
$('rpe-dia-sig').addEventListener('click', () => { if (RP.fecha < RP.hoy) ir({ fecha: sumarDias(RP.fecha, 1) }); });

// "Ir a hoy": el botón de la barra y el del pie del calendario
document.addEventListener('click', e => {
    if (e.target.closest('[data-ir-hoy]')) ir({ fecha: RP.hoy });
});

// ── 4. Calendario ────────────────────────────────────────────────────────────
const elCal    = $('rpe-cal');
const elFecha  = $('rpe-fecha');
const btnFecha = $('rpe-fecha-btn');
const cal      = { anio: 0, mes: 0, cache: {} };   // cache: { 'AAAA-MM': { 'AAAA-MM-DD': n } }

const SVG_IZQ = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const SVG_DER = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

const claveMes = () => `${cal.anio}-${pad(cal.mes + 1)}`;

function abrirCal() {
    const d = deIso(RP.fecha);
    cal.anio = d.getFullYear();
    cal.mes  = d.getMonth();
    elCal.hidden = false;
    elFecha.classList.add('abierto');
    btnFecha.setAttribute('aria-expanded', 'true');
    pintarCal();
    
    const sel = elCal.querySelector('.rpe-cal-dia.sel');
    if (sel) sel.focus();
    cargarMes();
}

function cerrarCal(devolverFoco) {
    if (elCal.hidden) return;
    elCal.hidden = true;
    elFecha.classList.remove('abierto');
    btnFecha.setAttribute('aria-expanded', 'false');
    if (devolverFoco) btnFecha.focus();
}

// Dibuja el mes cal.anio/cal.mes. Si el foco estaba dentro, lo devuelve al
// mismo botón después de redibujar (al cambiar de mes o al llegar los conteos).
function pintarCal() {
    const activo = elCal.contains(document.activeElement) ? document.activeElement : null;
    let llave = null;
    if (activo && activo.dataset.fecha) llave = `[data-fecha="${activo.dataset.fecha}"]`;
    else if (activo && activo.dataset.mes) llave = `[data-mes="${activo.dataset.mes}"]`;
    else if (activo && activo.hasAttribute('data-ir-hoy')) llave = '[data-ir-hoy]';

    const clave    = claveMes();
    const conteos  = cal.cache[clave] || {};
    const hoy      = deIso(RP.hoy);
    const esMesHoy = cal.anio === hoy.getFullYear() && cal.mes === hoy.getMonth();
    const titulo   = new Intl.DateTimeFormat(TXT.lang || 'es', { month: 'long', year: 'numeric' }).format(new Date(cal.anio, cal.mes, 1));
    const primero  = (new Date(cal.anio, cal.mes, 1).getDay() + 6) % 7;   // lunes = 0
    const nDias    = new Date(cal.anio, cal.mes + 1, 0).getDate();

    let celdas = (TXT.dias || 'L M M J V S D').split(' ')
        .map(x => `<span class="rpe-cal-dow" aria-hidden="true">${esc(x)}</span>`).join('');
    for (let i = 0; i < primero; i++) celdas += '<span></span>';

    for (let dia = 1; dia <= nDias; dia++) {
        const f      = `${clave}-${pad(dia)}`;
        const n      = conteos[f] || 0;
        const clases = ['rpe-cal-dia', n ? '' : 'sin', f === RP.hoy ? 'hoy' : '', f === RP.fecha ? 'sel' : ''].filter(Boolean).join(' ');
        let etiqueta = deIso(f).toLocaleDateString(TXT.lang || 'es', { weekday: 'long', day: 'numeric', month: 'long' });
        if (n) etiqueta += ' · ' + (TXT.registrosDia || '{n}').replace('{n}', n);
        celdas += `<button type="button" class="${clases}" data-fecha="${f}" aria-label="${esc(etiqueta)}"`
                + `${f > RP.hoy ? ' disabled' : ''}${f === RP.fecha ? ' aria-current="date"' : ''}>`
                + `${dia}${n ? `<span class="rpe-cal-globo" aria-hidden="true">${n}</span>` : ''}</button>`;
    }

    elCal.innerHTML = `
        <div class="rpe-cal-head">
            <button type="button" data-mes="-1" aria-label="${esc(TXT.mesAnt || '')}">${SVG_IZQ}</button>
            <b>${esc(capitalizar(titulo))}</b>
            <button type="button" data-mes="1" aria-label="${esc(TXT.mesSig || '')}"${esMesHoy ? ' disabled' : ''}>${SVG_DER}</button>
        </div>
        <div class="rpe-cal-grid">${celdas}</div>
        <div class="rpe-cal-pie">
            <span class="rpe-cal-ley">
                <span><i class="rpe-ley-globo"></i>${esc(TXT.leyRegistros || '')}</span>
                <span><i class="rpe-ley-hoy"></i>${esc(TXT.leyHoy || '')}</span>
            </span>
            <button type="button" class="rpe-ir-hoy" data-ir-hoy>${esc(TXT.irHoy || '')}</button>
        </div>`;

    if (llave) {
        const el = elCal.querySelector(llave);
        if (el && !el.disabled) el.focus();
        else if (llave.startsWith('[data-mes')) elCal.querySelector('[data-mes="-1"]').focus();
    }
}

// Conteos del mes visible: un request por mes, se guardan en cal.cache.
async function cargarMes() {
    const clave = claveMes();
    if (cal.cache[clave]) return;
    try {
        const res  = await fetch(`${URL_CONTEO_MES}?mes=${clave}`);
        const data = await res.json();
        if (!data.ok) throw new Error('conteo');
        cal.cache[clave] = data.dias;
        if (!elCal.hidden && claveMes() === clave) pintarCal();
    } catch (err) {
        showToast(TXT.errorMes, 'error');
    }
}

btnFecha.addEventListener('click', () => (elCal.hidden ? abrirCal() : cerrarCal(true)));

elCal.addEventListener('click', e => {
    const mes = e.target.closest('[data-mes]');
    if (mes && !mes.disabled) {
        cal.mes += Number(mes.dataset.mes);
        if (cal.mes < 0)  { cal.mes = 11; cal.anio--; }
        if (cal.mes > 11) { cal.mes = 0;  cal.anio++; }
        pintarCal();
        cargarMes();
        return;
    }
    const dia = e.target.closest('.rpe-cal-dia');
    if (dia && !dia.disabled) {
        cerrarCal(false);
        if (dia.dataset.fecha !== RP.fecha) ir({ fecha: dia.dataset.fecha });
    }
});

// Cierra con clic fuera. isConnected: el botón de mes ya se redibujó y quedó
// fuera del DOM, pero el clic sí fue dentro del calendario.
document.addEventListener('click', e => {
    if (elCal.hidden || !e.target.isConnected) return;
    if (!e.target.closest('.rpe-fecha-wrap')) cerrarCal(false);
});

document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !elCal.hidden) { 
        e.preventDefault(); 
        cerrarCal(true); 
    }
});

// ── 5. Filtro de turno y pestañas bloqueadas ─────────────────────────────────
$('rpe-turno').addEventListener('click', e => {
    const b = e.target.closest('[data-turno]');
    if (b && b.getAttribute('aria-checked') !== 'true') ir({ turno: b.dataset.turno });
});

const elAviso = $('rpe-aviso');
const elNota  = $('rpe-nota');

// Área sin permiso: no cambia de área; muestra el aviso en lugar de la nota.
document.querySelectorAll('.rpe-tab.bloq').forEach(b => b.addEventListener('click', () => {
    $('rpe-aviso-txt').innerHTML = (TXT.sinPermiso || '')
        .replace('{area}', esc(b.dataset.areaNombre))
        .replace('{n}', esc(b.dataset.n));
    elAviso.hidden = false;
    elNota.hidden  = true;
}));

if (elAviso) {
    $('rpe-aviso-x').addEventListener('click', () => {
        elAviso.hidden = true;
        elNota.hidden  = false;
    });
}

// ── 6. Fila "Nuevo registro" ─────────────────────────────────────────────────
// Turno segmentado → input oculto turno-{area} que lee agregarRegistro().
document.querySelectorAll('.rpe-seg-nuevo').forEach(seg => seg.addEventListener('click', e => {
    const b = e.target.closest('[data-turno]');
    if (!b) return;
    seg.querySelectorAll('[data-turno]').forEach(x => x.setAttribute('aria-checked', String(x === b)));
    $(seg.dataset.para).value = b.dataset.turno;
}));

// Enter en cualquier campo agrega. Primero se quita el foco para que corran las
// validaciones onblur de equipo y molde (la de molde espera 150 ms).
document.querySelectorAll('.rpe-nuevo').forEach(fila => fila.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || e.target.closest('button')) return;
    e.preventDefault();
    if (document.activeElement) document.activeElement.blur();
    setTimeout(() => agregarRegistro(fila.dataset.area), 170);
}));

// Después de agregar, la página se recarga y el foco regresa a Equipo.
try {
    const areaFoco = sessionStorage.getItem('rp-foco-equipo');
    if (areaFoco) {
        sessionStorage.removeItem('rp-foco-equipo');
        const eq = $('eq-' + areaFoco);
        if (eq && eq.type === 'text') eq.focus();
    }
} catch (err) { /* sin sessionStorage: no pasa nada */ }

// ── 7. Celdas editables con doble clic ───────────────────────────────────────
// Repinta Planeado, T. muerto y Downtime de una fila con lo que devuelve el servidor.
function renderDt(id, planeado, muerto, downtime) {
    const card   = document.querySelector('.rpe-card');
    const target = card ? parseFloat(card.dataset.target) : 10;
    const plan   = $('plan-' + id);
    const mu     = $('muerto-' + id);

    plan.innerHTML = `${planeado} <small>min</small>`;
    plan.classList.toggle('cero', !planeado);
    mu.innerHTML = `${muerto} <small>min</small>`;
    mu.classList.toggle('mal', muerto > 0);
    mu.classList.toggle('cero', !muerto);

    if (!planeado) { 
        $('dt-' + id).innerHTML = '<span class="cero">—</span>'; 
        return; 
    }

    const clase = downtime >= target ? ' fuera' : (!downtime ? ' cero' : '');
    $('dt-' + id).innerHTML = `
        <div class="rpe-dt${clase}">
            <span class="rpe-dt-barra"><i style="width:${Math.min(downtime, 100)}%"></i></span>
            <b>${num(downtime)}%</b>
        </div>`;
}

const ESTILO_EDITAR = 'height:28px;padding:0 6px;border:1.5px solid var(--indigo);border-radius:6px;font-size:12px;background:var(--white);color:var(--text);box-sizing:border-box;';

// 7.1 Equipo (solo equipos del catálogo; vacío = Área completa)
function editarEquipo(td) {
    const tr     = td.closest('tr');
    const regId  = tr.dataset.id;
    const actual = td.textContent.trim();
    const areaId = tr.dataset.area;

    const equipos = equiposValidos(areaId);
    if (equipos.length === 0) return;

    const input = document.createElement('input');
    input.type  = 'text';
    input.id    = 'editar-equipo-' + regId;
    input.value = actual === 'Área completa' ? '' : actual;
    input.autocomplete = 'off';
    input.style.cssText = ESTILO_EDITAR + 'width:95%;';
    td.innerHTML = '';
    td.appendChild(input);
    input.focus();
    filtrarEquipoDropdown(input, areaId);
    input.addEventListener('input', () => filtrarEquipoDropdown(input, areaId));

    const save = async () => {
        validarEquipoTexto(input, areaId);
        const nuevo = input.value.trim();
        td.textContent    = nuevo || 'Área completa';
        tr.dataset.equipo = nuevo || 'Área completa';
        
        const res = await fetch(URL_UPD + regId + '/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({ equipo: nuevo })
        });
        const data = await res.json();
        if (data.ok) {
            // Cambiar el nombre pasa el registro al modo actual del área: ya no es de "otro modo"
            const etiquetaNivel = td.parentElement.querySelector('.rpe-nivel');
            if (etiquetaNivel) etiquetaNivel.remove();
            renderDt(regId, data.planeado, data.muerto, data.downtime);
            showToast(TXT_REGISTRO_ACTUALIZADO, 'success');
        } else {
            showToast({ title: TXT_ERROR_ACTUALIZAR, description: data.error || TXT_REVISA_CONEXION }, 'error');
            td.textContent    = actual;
            tr.dataset.equipo = actual;
        }
    };
    input.addEventListener('blur', save);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter')  input.blur();
        if (e.key === 'Escape') { 
            td.textContent = actual; 
            getEquipoDropdown().style.display = 'none'; 
        }
    });
}

// 7.2 Turno (chip Turno 1 / Turno 2)
const chipTurno = t => `<span class="rpe-turno-chip t${t}">${TXT_TURNO} ${t}</span>`;

function editarTurno(td) {
    const tr     = td.closest('tr');
    const regId  = tr.dataset.id;
    const actual = parseInt(tr.dataset.turno, 10);

    const sel = document.createElement('select');
    sel.style.cssText = ESTILO_EDITAR + 'width:100%;';
    sel.innerHTML = `<option value="1" ${actual === 1 ? 'selected' : ''}>${TXT_TURNO} 1</option>
                     <option value="2" ${actual === 2 ? 'selected' : ''}>${TXT_TURNO} 2</option>`;
    td.innerHTML = '';
    td.appendChild(sel);
    sel.focus();

    const save = async () => {
        const nuevo = parseInt(sel.value, 10);
        tr.dataset.turno = nuevo;
        td.innerHTML = chipTurno(nuevo);
        if (nuevo === actual) return;
        const res = await fetch(URL_UPD + regId + '/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({ turno: nuevo })
        });
        const data = await res.json();
        if (data.ok) {
            renderDt(regId, data.planeado, data.muerto, data.downtime);
            showToast(TXT_REGISTRO_ACTUALIZADO, 'success');
        } else {
            showToast({ title: TXT_ERROR_TURNO, description: data.error || TXT_REVISA_CONEXION }, 'error');
            tr.dataset.turno = actual;
            td.innerHTML = chipTurno(actual);
        }
    };
    sel.addEventListener('blur', save);
    sel.addEventListener('change', () => sel.blur());
}

// 7.3 Hora de inicio o fin (cada hora del Horario es su propio <span>)
function editarHora(td, tipo) {
    const tr     = td.closest('tr');
    const regId  = tr.dataset.id;
    const actual = td.textContent.trim().replace(/\s+/g, '');

    const input = document.createElement('input');
    input.type        = 'text';
    input.value       = actual;
    input.placeholder = 'HH:MM';
    input.maxLength   = 5;
    input.style.cssText = ESTILO_EDITAR + 'width:58px;text-align:center;font-family:"DM Mono",monospace;';
    td.innerHTML = '';
    td.appendChild(input);
    input.focus();
    input.select();

    const save = async () => {
        const val = input.value.trim();
        if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(val)) {
            showToast({ title: TXT_FORMATO_HORA_INVALIDO, description: TXT_HORA_AYUDA }, 'error');
            td.textContent = actual;
            return;
        }
        td.textContent = val;
        if (val === actual) return;
        if (tipo === 'inicio') tr.dataset.inicio = val;
        else                   tr.dataset.fin    = val;

        const ini = tr.dataset.inicio;
        const fin = tr.dataset.fin;
        if (!ini || !fin || fin === ini) return;
        const res = await fetch(URL_UPD + regId + '/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({ hora_inicio: ini, hora_fin: fin })
        });
        const data = await res.json();
        if (data.ok) {
            renderDt(regId, data.planeado, data.muerto, data.downtime);
            showToast(TXT_REGISTRO_ACTUALIZADO, 'success');
        } else {
            showToast({ title: TXT_ERROR_ACTUALIZAR, description: data.error || TXT_REVISA_CONEXION }, 'error');
            td.textContent = actual;
            if (tipo === 'inicio') tr.dataset.inicio = actual;
            else                   tr.dataset.fin    = actual;
        }
    };
    input.addEventListener('blur', save);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter')  input.blur();
        if (e.key === 'Escape') { input.value = actual; input.blur(); }
    });
}

// 7.4 Molde (se busca por nombre; el número sale del catálogo)
function editarMolde(td) {
    const tr           = td.closest('tr');
    const regId        = tr.dataset.id;
    const numeroTd     = td.previousElementSibling;
    const actualNombre = td.textContent.trim() === '—' ? '' : td.textContent.trim();
    const actualNumero = numeroTd.textContent.trim() === '—' ? '' : numeroTd.textContent.trim();

    const input = document.createElement('input');
    input.type          = 'text';
    input.autocomplete  = 'off';
    input.value         = actualNombre;
    input.placeholder   = TXT.buscarMolde || '';
    input.style.cssText = ESTILO_EDITAR + 'width:100%;';
    td.innerHTML = '';
    td.appendChild(input);
    input.focus();

    let guardando = false;

    const mostrarLista = () => {
        const dropdown = getMoldeDropdown();
        const q = input.value.toLowerCase().trim();
        const matches = MOLDES_DATA.filter(m => !q || m.nombre_molde.toLowerCase().includes(q));
        dropdown.innerHTML = '';
        if (matches.length === 0) { 
            dropdown.style.display = 'none'; 
            return; 
        }
        
        const rect = input.getBoundingClientRect();
        dropdown.style.left  = rect.left + 'px';
        dropdown.style.top   = rect.bottom + 'px';
        dropdown.style.width = Math.max(rect.width, 220) + 'px';
        matches.slice(0, 30).forEach(m => {
            const opt = document.createElement('div');
            opt.style.cssText = 'padding:6px 10px; font-size:12px; cursor:pointer; border-bottom:0.5px solid var(--border);';
            opt.innerHTML = `<strong style="color:var(--indigo);">${esc(m.numero_molde)}</strong> — ${esc(m.nombre_molde)}`;
            opt.addEventListener('mouseover', () => { opt.style.background = 'var(--surface)'; });
            opt.addEventListener('mouseout',  () => { opt.style.background = ''; });
            opt.addEventListener('mousedown', () => { input.value = m.nombre_molde; dropdown.style.display = 'none'; });
            dropdown.appendChild(opt);
        });
        dropdown.style.display = 'block';
    };

    const guardar = async () => {
        getMoldeDropdown().style.display = 'none';
        if (guardando) return;

        const nombre = input.value.trim();
        if (nombre === actualNombre) { 
            td.textContent = actualNombre || '—'; 
            return; 
        }

        const molde = MOLDES_DATA.find(m => m.nombre_molde === nombre);
        if (!molde) {
            td.textContent = actualNombre || '—';
            if (nombre) showToast({ title: TXT_MOLDE_INVALIDO, description: TXT_MOLDE_AYUDA }, 'error');
            return;
        }

        guardando = true;
        td.textContent       = molde.nombre_molde;
        numeroTd.textContent = molde.numero_molde;

        const res = await fetch(URL_UPD + regId + '/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({ numero_molde: molde.numero_molde, nombre_molde: molde.nombre_molde })
        });
        const data = await res.json();
        if (data.ok) {
            renderDt(regId, data.planeado, data.muerto, data.downtime);
            showToast(TXT_REGISTRO_ACTUALIZADO, 'success');
        } else {
            showToast({ title: TXT_ERROR_MOLDE, description: data.error || TXT_REVISA_CONEXION }, 'error');
            td.textContent       = actualNombre || '—';
            numeroTd.textContent = actualNumero || '—';
        }
    };

    input.addEventListener('input', mostrarLista);
    input.addEventListener('focus', mostrarLista);
    input.addEventListener('blur', () => setTimeout(guardar, 150));
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter')  input.blur();
        if (e.key === 'Escape') { td.textContent = actualNombre || '—'; getMoldeDropdown().style.display = 'none'; }
    });
}

// ── 8. Agregar y eliminar registro ───────────────────────────────────────────
let agregando = false;   // evita doble alta (Enter + clic seguidos)

async function agregarRegistro(areaId) {
    if (agregando) return;
    const equipo  = $('eq-'    + areaId).value;
    const turno   = $('turno-' + areaId).value;
    const horaIni = $('ini-'   + areaId).value;
    const horaFin = $('fin-'   + areaId).value;

    const moldeSel     = $('molde-' + areaId);
    const moldeNombre  = $('molde-nombre-' + areaId);
    const numero_molde = moldeSel ? moldeSel.value : '';
    const nombre_molde = moldeNombre ? moldeNombre.value : '';

    if (!horaIni || !horaFin) { 
        showToast({ title: TXT_HORA_REQUERIDA, description: TXT_HORA_REQ_AYUDA }, 'error'); 
        return; 
    }
    if (moldeNombre && !numero_molde) { 
        showToast({ title: TXT_MOLDE_INVALIDO, description: TXT_MOLDE_AYUDA }, 'error'); 
        return; 
    }

    agregando = true;
    let data = { ok: false };
    try {
        const res = await fetch(URL_AGR, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({ area_id: areaId, equipo, turno, fecha: RP.fecha, hora_inicio: horaIni, hora_fin: horaFin, numero_molde, nombre_molde })
        });
        data = await res.json();
    } catch (err) { /* data.ok se queda en false */ }

    if (data.ok) {
        avisarAlCargar([[{ title: TXT_REGISTRO_GUARDADO }, 'success']]);   // se muestra después de recargar
        try { 
            sessionStorage.setItem('rp-foco-equipo', areaId); 
        } catch (err) { /* sin sessionStorage */ }
        ir({ area: areaId });
    } else {
        agregando = false;
        showToast({ title: TXT_ERROR_GUARDAR, description: data.error || TXT_REVISA_CONEXION }, 'error');
    }
}

let regIdPendiente       = null;
let modalEliminarTrigger = null;

function cerrarModalEliminar() {
    $('modal-eliminar').style.display = 'none';
    regIdPendiente = null;
    if (modalEliminarTrigger) { 
        modalEliminarTrigger.focus(); 
        modalEliminarTrigger = null; 
    }
}

$('btn-cancelar-modal').onclick = cerrarModalEliminar;

$('modal-eliminar').addEventListener('keydown', e => {
    if (e.key === 'Escape') cerrarModalEliminar();
});

$('btn-confirmar-eliminar').onclick = async () => {
    if (!regIdPendiente) return;
    const idBorrado = regIdPendiente;
    const trigger   = modalEliminarTrigger;
    $('modal-eliminar').style.display = 'none';
    regIdPendiente       = null;
    modalEliminarTrigger = null;
    
    const res  = await fetch(URL_ELIM + idBorrado + '/', { method: 'POST', headers: { 'X-CSRFToken': CSRF } });
    const data = await res.json();
    if (!data.ok) {
        showToast({ title: TXT_ERROR_ELIMINAR, description: data.error || TXT_REVISA_CONEXION }, 'error');
        if (trigger) trigger.focus();
        return;
    }
    const tr    = $('row-' + idBorrado);
    const tbody = tr.parentElement;
    tr.remove();
    // Era el último: recarga para mostrar el estado vacío y los contadores al día.
    if (!tbody.querySelector('tr[id^="row-"]')) {
        avisarAlCargar([[TXT_REGISTRO_ELIMINADO, 'success']]);
        ir({});
        return;
    }
    showToast(TXT_REGISTRO_ELIMINADO, 'success');
};

function eliminarRegistro(regId, trigger) {
    regIdPendiente       = regId;
    modalEliminarTrigger = trigger || document.activeElement;
    const tr      = $('row-' + regId);
    const detalle = $('modal-eliminar-detalle');
    if (tr && detalle) {
        detalle.textContent = `${tr.dataset.equipo} · ${TXT_TURNO} ${tr.dataset.turno} · ${tr.dataset.inicio}–${tr.dataset.fin}`;
    }
    $('modal-eliminar').style.display = 'flex';
    $('btn-cancelar-modal').focus();
}

// ── 9. Modal Exportar ────────────────────────────────────────────────────────
let modalExportarTrigger = null;

function abrirModalExportar(event) {
    modalExportarTrigger = document.activeElement;
    
    const modal = $('modal-exportar');
    const box   = modal.querySelector('.exp-modal');
    modal.removeAttribute('data-closing');
    box.removeAttribute('data-closing');
    modal.style.display = 'flex';

    // Origen de la animación: el centro del botón que abrió el modal. Fuerza
    // reflow (offsetHeight) para medir el modal ya visible en el mismo tick.
    box.offsetHeight;
    if (event && event.currentTarget) {
        const r  = event.currentTarget.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const b  = box.getBoundingClientRect();
        box.style.transformOrigin = `${((cx - b.left) / b.width) * 100}% ${((cy - b.top) / b.height) * 100}%`;
    } else {
        box.style.transformOrigin = '50% 50%';
    }

    const control = document.querySelector('#dpr-export .dpr-control');
    if (control) control.focus();
    if (typeof solicitarConteoExport === 'function') solicitarConteoExport();
}

function cerrarModalExportar() {
    // El popover del rango vive en <body> (lo mueve date_range_picker.js para
    // escapar el overflow:hidden del modal): hay que cerrarlo a mano.
    const popover = document.querySelector('#dpr-export .dpr-popover');
    const control = document.querySelector('#dpr-export .dpr-control');
    if (popover) popover.classList.remove('dpr-abierto');
    if (control) control.classList.remove('dpr-abierto');

    const modal = $('modal-exportar');
    const box   = modal.querySelector('.exp-modal');
    modal.setAttribute('data-closing', '');
    box.setAttribute('data-closing', '');
    setTimeout(() => {
        modal.style.display = 'none';
        modal.removeAttribute('data-closing');
        box.removeAttribute('data-closing');
    }, 120);

    if (modalExportarTrigger) { 
        modalExportarTrigger.focus(); 
        modalExportarTrigger = null; 
    }
}

$('modal-exportar').addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        // Si el calendario del rango está abierto, date_range_picker.js ya lo
        // cierra con este mismo Escape; solo cerramos el modal si no.
        if (document.querySelector('#dpr-export .dpr-popover.dpr-abierto')) return;
        cerrarModalExportar();
        return;
    }
    if (e.key !== 'Tab') return;
    
    const focusables = [...$('modal-exportar').querySelectorAll(
        'button:not([disabled]), [href], input:not([type=hidden]), select, [tabindex]:not([tabindex="-1"])'
    )].filter(el => el.offsetParent !== null);
    if (!focusables.length) return;
    
    const first = focusables[0];
    const last  = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
    }
});

// ── 10. Menú ⋯ de fila ───────────────────────────────────────────────────────
let menuFilaState = null;   // { trigger }

function getMenuFilaPopover() {
    let popover = $('menu-fila-popover');
    if (!popover) {
        popover = document.createElement('div');
        popover.id = 'menu-fila-popover';
        popover.className = 'menu-fila-popover';
        popover.setAttribute('role', 'menu');
        document.body.appendChild(popover);
    }
    return popover;
}

function cerrarMenuFila() {
    getMenuFilaPopover().style.display = 'none';
    if (menuFilaState) {
        menuFilaState.trigger.setAttribute('aria-expanded', 'false');
        menuFilaState.trigger.classList.remove('open');
        menuFilaState.trigger.focus();
    }
    menuFilaState = null;
}

function toggleMenuFila(btn) {
    if (menuFilaState && menuFilaState.trigger === btn) { 
        cerrarMenuFila(); 
        return; 
    }
    cerrarMenuFila();
    const regId   = btn.dataset.registro;
    const popover = getMenuFilaPopover();
    popover.innerHTML = `
        <button type="button" class="menu-fila-item delete" role="menuitem"
                onmousedown="event.preventDefault();"
                onclick="onMenuFilaEliminar('${regId}')">${TXT_ELIMINAR}</button>`;

    const rect = btn.getBoundingClientRect();
    popover.style.display = 'block';
    popover.style.left = Math.max(8, rect.right - popover.offsetWidth) + 'px';
    popover.style.top  = (rect.bottom + 4) + 'px';
    btn.setAttribute('aria-expanded', 'true');
    btn.classList.add('open');
    menuFilaState = { trigger: btn };
    
    const first = popover.querySelector('.menu-fila-item');
    if (first) first.focus();
}

function onMenuFilaEliminar(regId) {
    const trigger = menuFilaState ? menuFilaState.trigger : null;
    cerrarMenuFila();
    eliminarRegistro(regId, trigger);
}

document.addEventListener('click', e => {
    if (!menuFilaState) return;
    if (getMenuFilaPopover().contains(e.target) || e.target === menuFilaState.trigger) return;
    cerrarMenuFila();
});

document.addEventListener('keydown', e => {
    if (!menuFilaState) return;
    
    const items = [...getMenuFilaPopover().querySelectorAll('.menu-fila-item:not(:disabled)')];
    const idx   = items.indexOf(document.activeElement);
    if (e.key === 'Escape') {
        e.preventDefault();
        cerrarMenuFila();
    } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (items.length) items[(idx + 1) % items.length].focus();
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (items.length) items[(idx - 1 + items.length) % items.length].focus();
    }
});

// ── 11. Reordenar filas (arrastrar handle + teclado) ─────────────────────────
let dragState      = null;   // { tr, tbody, ordenAntes }
let handleSnapshot = null;   // { tbody, orden } — para revertir con Escape

function ordenActual(tbody) {
    return [...tbody.querySelectorAll('tr[id^="row-"]')].map(r => r.id.replace('row-', ''));
}

function aplicarOrden(tbody, ordenIds) {
    ordenIds.forEach(id => {
        const tr = $('row-' + id);
        if (tr) tbody.appendChild(tr);
    });
}

function limpiarIndicadoresDrop() {
    document.querySelectorAll('tr.drop-above, tr.drop-below').forEach(r => r.classList.remove('drop-above', 'drop-below'));
}

async function persistirOrden(tbody, ordenPrevio) {
    let data = { ok: false };
    try {
        const res = await fetch(URL_ORD, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRFToken': CSRF },
            body: JSON.stringify({ orden: ordenActual(tbody) })
        });
        data = await res.json();
    } catch (err) { /* data.ok se queda en false */ }
    if (!data.ok) {
        aplicarOrden(tbody, ordenPrevio);
        showToast({ title: TXT_ERROR_ORDEN, description: TXT_REVISA_CONEXION }, 'error');
    }
}

function anunciarOrden(tr, tbody) {
    const filas   = ordenActual(tbody);
    const pos     = filas.indexOf(tr.id.replace('row-', '')) + 1;
    const anuncio = $('orden-anuncio');
    if (anuncio) anuncio.textContent = (TXT.filaMovida || '').replace('{pos}', pos).replace('{total}', filas.length);
}

function moverFilaPos(tr, dir) {
    const tbody      = tr.parentElement;
    const ordenAntes = ordenActual(tbody);
    const filas      = [...tbody.querySelectorAll('tr[id^="row-"]')];
    const idx        = filas.indexOf(tr);
    if (dir === -1 && idx > 0)                     tbody.insertBefore(tr, filas[idx - 1]);
    else if (dir === 1 && idx < filas.length - 1)  tbody.insertBefore(filas[idx + 1], tr);
    else return;
    anunciarOrden(tr, tbody);
    persistirOrden(tbody, ordenAntes);
}

function initDragHandle(handle) {
    handle.addEventListener('dragstart', e => {
        const tr = handle.closest('tr');
        dragState = { tr, tbody: tr.parentElement, ordenAntes: ordenActual(tr.parentElement) };
        tr.classList.add('dragging-row');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', tr.dataset.id);
    });
    handle.addEventListener('dragend', () => {
        if (dragState) dragState.tr.classList.remove('dragging-row');
        limpiarIndicadoresDrop();
        dragState = null;
    });
    handle.addEventListener('focus', () => {
        const tr = handle.closest('tr');
        handleSnapshot = { tbody: tr.parentElement, orden: ordenActual(tr.parentElement) };
    });
    handle.addEventListener('blur', () => { handleSnapshot = null; });
    handle.addEventListener('keydown', e => {
        const tr = handle.closest('tr');
        if (e.key === 'ArrowUp') {
            e.preventDefault(); moverFilaPos(tr, -1); handle.focus();
        } else if (e.key === 'ArrowDown') {
            e.preventDefault(); moverFilaPos(tr, 1); handle.focus();
        } else if (e.key === 'Escape' && handleSnapshot) {
            e.preventDefault();
            
            const tbody = handleSnapshot.tbody;
            const ordenAntesDeRevertir = ordenActual(tbody);
            aplicarOrden(tbody, handleSnapshot.orden);
            anunciarOrden(tr, tbody);
            persistirOrden(tbody, ordenAntesDeRevertir);
            handle.focus();
        }
    });
}

function initTbodyDragTarget(tbody) {
    tbody.addEventListener('dragover', e => {
        if (!dragState) return;
        
        const tr = e.target.closest('tr[id^="row-"]');
        if (!tr || tr.dataset.area !== dragState.tr.dataset.area) return;
        e.preventDefault();
        limpiarIndicadoresDrop();
        
        const rect = tr.getBoundingClientRect();
        tr.classList.add((e.clientY - rect.top) < rect.height / 2 ? 'drop-above' : 'drop-below');
    });
    tbody.addEventListener('drop', e => {
        if (!dragState) return;
        
        const tr = e.target.closest('tr[id^="row-"]');
        if (!tr || tr === dragState.tr || tr.dataset.area !== dragState.tr.dataset.area) return;
        e.preventDefault();
        
        const rect   = tr.getBoundingClientRect();
        const before = (e.clientY - rect.top) < rect.height / 2;
        tbody.insertBefore(dragState.tr, before ? tr : tr.nextSibling);
        limpiarIndicadoresDrop();
        anunciarOrden(dragState.tr, tbody);
        persistirOrden(tbody, dragState.ordenAntes);
    });
}

document.querySelectorAll('.drag-handle').forEach(initDragHandle);
document.querySelectorAll('tbody[id^="tbody-"]').forEach(initTbodyDragTarget);