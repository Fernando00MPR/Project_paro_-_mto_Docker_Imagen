/* bitacora_agv_escritorio.js — Bitácora de AGVs en escritorio (≥1024 px).
   Lee el mismo estado que bitacora_agv.js (DATOS_AGV, targetMensual, INTERNAS)
   y pinta lo que depende de él: celdas, "Total del día", "Cumplimiento %",
   el total del mes de cada área, el botón "Target N / turno" y los 4 KPIs.
   bitacora_agv.js llama a window.agveRecalcular() al guardar una celda o un
   target, así todo se actualiza sin recargar la página.
   También maneja: abrir/cerrar cada área (se recuerda en localStorage) y el
   popover de mes y año del encabezado. */

(function () {
    const raiz = document.getElementById('agve');
    if (!raiz) return;

    const C    = window.AGV_CFG || {};
    const T    = (window.AGVE || {}).i18n || {};
    const lang = document.documentElement.lang || 'es';
    const anio = C.anio, mes = C.mes;
    const diasMes = new Date(anio, mes, 0).getDate();
    const TURNOS  = ['dia', 'noche'];

    // "Hoy" del servidor (no del reloj del navegador), igual que dias_info de la vista.
    const hoyP = (C.hoy || '').split('-').map(Number);
    const hoyA = hoyP[0], hoyM = hoyP[1], hoyD = hoyP[2];
    const esMesActual = hoyA === anio && hoyM === mes;
    // Días del mes que ya pasaron, incluido hoy (0 si el mes es futuro).
    const transcurridos = esMesActual ? hoyD
        : ((anio < hoyA || (anio === hoyA && mes < hoyM)) ? diasMes : 0);
    const mesTxt = lang.startsWith('es') ? (C.mesNombre || '').toLowerCase() : (C.mesNombre || '');

    const $   = id => document.getElementById(id);
    const num = v => v.toLocaleString(lang);
    const pct = v => v.toLocaleString(lang, { maximumFractionDigits: 1 }) + ' %';
    function t(clave, vars) {
        let s = T[clave] || clave;
        Object.keys(vars || {}).forEach(k => { s = s.split('{' + k + '}').join(vars[k]); });
        return s;
    }
    function reg(interna, turno, d) {
        return (DATOS_AGV[interna] && DATOS_AGV[interna][turno] && DATOS_AGV[interna][turno][d]) || null;
    }
    function target(interna) {
        const v = targetMensual[interna];
        return (v === null || v === undefined) ? null : v;
    }
    function negrita(texto, clase) {
        const b = document.createElement('b');
        b.textContent = texto;
        if (clase) b.className = clase;
        return b;
    }
    const nombreTurno = tu => tu === 'dia' ? t('turnoDia') : t('turnoNoche');

    // ── Celdas: color + nombre accesible del botón ─────────────────────────
    function pintarCeldas() {
        raiz.querySelectorAll('.celda-agv').forEach(td => {
            pintarCeldaAgv(td);   // bitacora_agv.js
            const btn = td.querySelector('button.valor-celda');
            if (!btn) return;
            const r = reg(td.dataset.interna, td.dataset.turno, +td.dataset.dia);
            btn.setAttribute('aria-label', t('ariaCelda', {
                d: td.dataset.dia, mes: mesTxt, turno: nombreTurno(td.dataset.turno),
                v: r ? t('nAgvs', { c: r.cantidad }) : t('sinCaptura'),
            }) + (r && r.comentario ? ', ' + t('conNota') : ''));
        });
    }

    // ── Filas "Total del día" y "Cumplimiento %" de un día ─────────────────
    // Cumplimiento = AGVs del día / (target por turno × turnos capturados),
    // igual que cumplimiento_agv_data en el servidor.
    function pintarDia(interna, d, tg) {
        let suma = 0, n = 0;
        TURNOS.forEach(tu => { const r = reg(interna, tu, d); if (r) { suma += r.cantidad; n++; } });
        const vacio = n ? '' : (d > transcurridos ? '' : '–');   // futuro: en blanco

        const tdT = $('agve-td-' + interna + '-' + d);
        if (tdT) {
            tdT.textContent = n ? num(suma) : vacio;
            tdT.classList.toggle('vacio', !n);
        }
        const tdC = $('agve-cp-' + interna + '-' + d);
        const plan = (tg && n) ? tg * n : 0;
        if (tdC) {
            tdC.classList.toggle('vacio', !plan);
            if (plan) {
                const chip = document.createElement('span');
                chip.className = 'hxe-chip-ef ' + (suma >= plan ? 'ok' : 'bajo');
                chip.textContent = Math.round(suma / plan * 100);
                tdC.replaceChildren(chip);
            } else {
                tdC.textContent = d > transcurridos ? '' : '–';   // sin captura o sin target: «–»
            }
        }
        return { suma, n, plan };
    }

    // ── Todo: tablas, encabezados de área y KPIs ───────────────────────────
    function recalcular() {
        pintarCeldas();

        let total = 0;
        let capturados = 0;
        let conTarget = 0;
        let enMeta = 0;
        let reales = 0;
        let plan = 0;
        const diasCon = new Set();

        INTERNAS.forEach(interna => {
            const tg = target(interna);
            let totArea = 0, planArea = 0;
            for (let d = 1; d <= diasMes; d++) {
                const r = pintarDia(interna, d, tg);
                totArea  += r.suma;
                planArea += r.plan;
                if (r.n) { 
                    diasCon.add(d); 
                    capturados += r.n; 
                }
                if (tg !== null) {
                    TURNOS.forEach(tu => {
                        const x = reg(interna, tu, d);
                        if (!x) return;
                        conTarget++;
                        if (x.cantidad >= tg) enMeta++;
                    });
                }
            }
            total += totArea;
            if (planArea) { reales += totArea; plan += planArea; }

            // Encabezado del área: "Total del mes N AGVs · cumplimiento P %"
            const tot = $('agve-tot-' + interna);
            if (tot) {
                const partes = [t('totalMes') + ' ', negrita(t('nAgvs', { c: num(totArea) }))];
                if (planArea) {
                    const p = totArea / planArea * 100;
                    partes.push(' · ' + t('cumplimiento') + ' ', negrita(pct(p), p >= 100 ? 'ok' : 'bajo'));
                }
                tot.replaceChildren(...partes);
            }
            const btnT = $('agve-target-' + interna);
            if (btnT) btnT.textContent = tg === null ? t('sinTarget') : t('targetTurno', { n: tg });
        });

        // KPIs (las dos áreas; solo cuentan los turnos capturados)
        const kpi = (id, texto, clase) => {
            const el = $(id);
            el.textContent = texto;
            el.className = 'hxe-kpi-valor' + (clase ? ' ' + clase : '');
        };
        kpi('agve-k-total', num(total), capturados ? '' : 'vacio');
        $('agve-k-total-sub').textContent = capturados ? t('enTurnos', { n: capturados }) : '';

        if (plan) {
            const p = reales / plan * 100;
            kpi('agve-k-cump', pct(p), p >= 100 ? 'ok' : 'bajo');
            $('agve-k-cump-sub').textContent = t('deAgvs', { c: num(reales), p: num(plan) });
        } else {
            kpi('agve-k-cump', '–', 'vacio');
            $('agve-k-cump-sub').textContent = capturados ? t('sinTarget') : '';
        }

        if (conTarget) {
            kpi('agve-k-meta', t('kDeN', { k: enMeta, n: conTarget }));
            $('agve-k-meta-sub').textContent = t('deCapturados', { x: pct(enMeta / conTarget * 100) });
        } else {
            kpi('agve-k-meta', '–', 'vacio');
            $('agve-k-meta-sub').textContent = '';
        }

        kpi('agve-k-dias', num(diasCon.size), diasCon.size ? '' : 'vacio');
        const sub = $('agve-k-dias-sub');
        sub.replaceChildren(t('deN', { n: transcurridos }));
        if (esMesActual) {
            const falta = TURNOS.find(tu => INTERNAS.some(i => !reg(i, tu, hoyD)));
            if (falta) {
                const s = document.createElement('span');
                s.className = 'agve-falta';
                s.textContent = t('hoyFalta', { turno: nombreTurno(falta) });
                sub.append(' · ', s);
            }
        }
    }
    window.agveRecalcular = recalcular;

    // ── Abrir / cerrar cada área (se recuerda por navegador) ───────────────
    const CLAVE_LS = 'agve-areas-cerradas';
    let cerradas = [];
    try { cerradas = JSON.parse(localStorage.getItem(CLAVE_LS)) || []; } catch (e) { cerradas = []; }

    raiz.querySelectorAll('.agve-area').forEach(sec => {
        const interna = sec.dataset.interna;
        const btn = sec.querySelector('.agve-area-btn');
        const cuerpo = $(btn.getAttribute('aria-controls'));
        const fijar = abierta => {
            sec.classList.toggle('cerrado', !abierta);
            btn.setAttribute('aria-expanded', abierta ? 'true' : 'false');
            cuerpo.hidden = !abierta;
        };
        fijar(!cerradas.includes(interna));
        btn.addEventListener('click', () => {
            const abrir = btn.getAttribute('aria-expanded') !== 'true';
            fijar(abrir);
            cerradas = cerradas.filter(c => c !== interna);
            if (!abrir) cerradas.push(interna);
            try { localStorage.setItem(CLAVE_LS, JSON.stringify(cerradas)); } catch (e) { /* sin storage */ }
        });
    });

    // ── Popover de mes y año ───────────────────────────────────────────────
    const nav    = $('agve-mes');
    const mesBtn = $('agve-mes-btn');
    const pop    = $('agve-mes-pop');
    const ANIO_MIN = 2018;
    let popAnio = anio;

    function pintarPop() {
        $('agve-pop-anio').textContent = popAnio;
        $('agve-pop-prev').disabled = popAnio <= ANIO_MIN;
        $('agve-pop-next').disabled = popAnio >= hoyA;
        pop.querySelectorAll('.agve-pop-mes').forEach(b => {
            const m = +b.dataset.mes;
            const sel = popAnio === anio && m === mes;
            b.disabled = popAnio > hoyA || (popAnio === hoyA && m > hoyM);   // meses futuros
            b.classList.toggle('sel', sel);
            b.classList.toggle('act', popAnio === hoyA && m === hoyM);
            if (sel) b.setAttribute('aria-current', 'date'); else b.removeAttribute('aria-current');
        });
    }
    function abrirPop() {
        popAnio = anio;
        pintarPop();
        pop.hidden = false;
        mesBtn.setAttribute('aria-expanded', 'true');
        const foco = pop.querySelector('.agve-pop-mes.sel:not(:disabled)') || pop.querySelector('.agve-pop-mes:not(:disabled)');
        if (foco) foco.focus();
        document.addEventListener('mousedown', clicFuera);
    }
    function cerrarPop(devolverFoco) {
        if (pop.hidden) return;
        pop.hidden = true;
        mesBtn.setAttribute('aria-expanded', 'false');
        document.removeEventListener('mousedown', clicFuera);
        if (devolverFoco) mesBtn.focus();
    }
    function clicFuera(e) { if (!nav.contains(e.target)) cerrarPop(false); }

    if (mesBtn && pop) {
        mesBtn.addEventListener('click', () => { if (pop.hidden) abrirPop(); else cerrarPop(true); });
        $('agve-pop-prev').addEventListener('click', () => { popAnio--; pintarPop(); });
        $('agve-pop-next').addEventListener('click', () => { popAnio++; pintarPop(); });
        pop.querySelectorAll('.agve-pop-mes').forEach(b => {
            b.addEventListener('click', () => {
                const url = new URL(window.location.href);
                url.searchParams.set('anio', popAnio);
                url.searchParams.set('mes', b.dataset.mes);
                window.location.href = url.toString();
            });
        });
        pop.addEventListener('keydown', e => {
            if (e.key === 'Escape') { e.stopPropagation(); cerrarPop(true); }
        });
        // Al salir con Tab del popover se cierra (no es modal).
        nav.addEventListener('focusout', e => {
            if (!pop.hidden && e.relatedTarget && !nav.contains(e.relatedTarget)) cerrarPop(false);
        });
    }

    // ── Área de la gráfica: FilterSelect encima del <select id="ef-interna"> real ──
    // El <select> lo leen bitacora_agv.js y la vista de celular (que al cargar le pone
    // el área que recuerda), así que el botón se repinta desde él en cada carga de la gráfica.
    const selInterna = $('ef-interna');
    const fsInterna  = $('agve-fs-interna');
    function pintarFsInterna() {
        const op = selInterna.options[selInterna.selectedIndex];
        $('agve-fs-interna-valor').textContent = op ? op.text.trim() : '';
        fsInterna.querySelector('input[type="hidden"]').value = selInterna.value;
        fsInterna.querySelectorAll('.fs-op').forEach(li =>
            li.setAttribute('aria-selected', String(li.dataset.value === selInterna.value)));
    }
    if (selInterna && fsInterna) {
        fsInterna.addEventListener('fs:cambio', e => {
            selInterna.value = e.detail.value;
            pintarFsInterna();
            selInterna.dispatchEvent(new Event('change'));   // onchange del <select>: targets + cumplimiento
        });
        document.addEventListener('DOMContentLoaded', pintarFsInterna);
        document.addEventListener('agv:cumplimiento', pintarFsInterna);
    }

    // ── Segmentado Día · Mes · Año: ← y → cambian de opción (patrón radiogroup) ──
    const vista = $('agve-vista');
    if (vista) vista.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        const botones = [...vista.querySelectorAll('[role="radio"]')];
        const i = botones.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        const sig = botones[(i + (e.key === 'ArrowRight' ? 1 : botones.length - 1)) % botones.length];
        sig.focus();
        sig.click();
    });

    recalcular();
})();