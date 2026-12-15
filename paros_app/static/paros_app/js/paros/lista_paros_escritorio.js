/* lista_paros_escritorio.js — Paros en escritorio (≥1024 px): rediseño 1D y modal "Más filtros" (1D-a).
 *
 * Usa de lista_paros.js (que también usa celular): CSRF, verImagenes, i18n.
 * Usa de base_menu.html: showToast, abrirModalConAnimacion.
 * Todos los filtros viven en la URL: cada cambio recarga la página con los parámetros nuevos.
 *
 *  1. Arranque y helpers
 *  2. Menús del encabezado (Importar / Exportar, ⋯)
 *  3. Barra de filtros: búsqueda, rango de fechas, turno y chips de estatus
 *  4. Orden, filas por página y "Por revisar"
 *  5. Columnas visibles (popover, recordado por usuario)
 *  6. Menú de estatus por fila
 *  7. Acciones de fila: fotos y ⋯ (duplicar · eliminar)
 *  8. Modal "Más filtros": estado, opciones y pintado
 *  9. Modal "Más filtros": multiselect con búsqueda y tags
 * 10. Modal "Más filtros": conteo en vivo, aplicar, abrir y cerrar
 * 11. Teclado y clics fuera (cierra lo que esté abierto)
 * 12. Selección de varios paros: modo selección, casillas y barra de acciones
 * 12b. Acciones en grupo: cambiar estatus, exportar y eliminar (con confirmación)
 * 12c. Modal «Editar responsable, falla, equipo» (con confirmación)
 */
(function () {
    'use strict';

    // ── 1. Arranque y helpers ─────────────────────────────────────────────────
    const PE = document.getElementById('pe');
    if (!PE) return;
    const T   = typeof i18n !== 'undefined' ? i18n : {};   // const de la plantilla: no vive en window
    const $   = (sel, raiz) => (raiz || document).querySelector(sel);
    const $$  = (sel, raiz) => Array.from((raiz || document).querySelectorAll(sel));
    const pad = n => String(n).padStart(2, '0');
    const fmt = (txt, vals) => String(txt || '').replace(/\{(\w+)\}/g, (m, k) => (k in vals ? vals[k] : m));
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const normal = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const MF_CLAVES = ['subarea', 'eq', 'fa', 'tipo', 'rs', 'atendio', 'dmin', 'dmax', 'foto', 'com'];

    // Navega a la misma página con parámetros cambiados (null = quitar, array = repetido); siempre a la página 1.
    function ir(cambios) {
        const url = new URL(window.location.href);
        Object.entries(cambios).forEach(([k, v]) => {
            url.searchParams.delete(k);
            if (Array.isArray(v)) v.forEach(x => url.searchParams.append(k, x));
            else if (v !== null && v !== undefined && v !== '') url.searchParams.set(k, v);
        });
        url.searchParams.delete('page');
        window.location.href = url.pathname + (url.search || '');
    }

    // ── 2. Menús del encabezado ───────────────────────────────────────────────
    // Un solo menú/popover abierto a la vez en toda la pantalla.
    let abierto = null;             // { cerrar(volverFoco) }
    function cerrarAbierto(volverFoco) {
        if (abierto) { 
            const a = abierto; 
            abierto = null; 
            a.cerrar(volverFoco); 
        }
    }

    function menuDesplegable(btn, menu) {
        if (!btn || !menu) return;
        const cerrar = (volverFoco) => {
            menu.hidden = true;
            btn.setAttribute('aria-expanded', 'false');
            if (volverFoco) btn.focus();
        };
        btn.addEventListener('click', () => {
            const estaba = !menu.hidden;
            cerrarAbierto();
            if (estaba) return;
            menu.hidden = false;
            btn.setAttribute('aria-expanded', 'true');
            abierto = { cerrar, raiz: [btn, menu] };
            
            const primero = menu.querySelector('a, button');
            if (primero) primero.focus();
        });
        menu.addEventListener('keydown', e => moverEnLista(e, $$('a, button', menu)));
        menu.addEventListener('click', e => { 
            if (e.target.closest('a, button')) cerrarAbierto(); 
        });
    }
    menuDesplegable($('#pe-ie-btn'),  $('#pe-ie-menu'));
    menuDesplegable($('#pe-mas-btn'), $('#pe-mas-menu'));

    // Flechas arriba/abajo entre las opciones de un menú
    function moverEnLista(e, items) {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        
        const i   = items.indexOf(document.activeElement);
        const sig = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
        if (items[sig]) items[sig].focus();
    }

    // ── 3. Barra de filtros ───────────────────────────────────────────────────
    // Búsqueda: recarga 500 ms después de dejar de escribir y regresa el foco al campo.
    const buscar = $('#pe-buscar');
    if (buscar) {
        let t;
        buscar.addEventListener('input', () => {
            clearTimeout(t);
            t = setTimeout(() => {
                try { 
                    sessionStorage.setItem('pe-foco-buscar', '1'); 
                } catch (e) { /* sin almacenamiento: no pasa nada */ }
                ir({ buscar: buscar.value.trim() || null });
            }, 500);
        });
        let volver = false;
        try { 
            volver = sessionStorage.getItem('pe-foco-buscar') === '1'; 
            sessionStorage.removeItem('pe-foco-buscar'); 
        } catch (e) { /* idem */ }
        if (volver) { 
            buscar.focus(); 
            buscar.setSelectionRange(buscar.value.length, buscar.value.length); 
        }
    }

    // Rango de fechas: el selector compartido con texto compacto "01/07 – 23/10/2026".
    // Recarga al cerrar el calendario (no en el primer clic, que solo marca el inicio).
    const rango = $('#pe-rango');
    if (rango) {
        const desde   = $('.dpr-desde-value', rango);
        const hasta   = $('.dpr-hasta-value', rango);
        const control = $('.dpr-control', rango);
        const txt     = document.createElement('span');
        txt.className = 'pe-rango-txt';
        control.appendChild(txt);
        control.insertAdjacentHTML('beforeend',
            '<svg class="pe-rango-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>');
        const corta = iso => { 
            const [a, m, d] = iso.split('-'); 
            return { d, m, a }; 
        };
        const pintarRango = () => {
            if (!desde.value || !hasta.value) { 
                txt.textContent = ''; 
                return; 
            }

            const i = corta(desde.value);
            const f = corta(hasta.value);
            if (desde.value === hasta.value) txt.textContent = `${i.d}/${i.m}/${i.a}`;
            else if (i.a === f.a) txt.textContent = `${i.d}/${i.m} – ${f.d}/${f.m}/${f.a}`;
            else txt.textContent = `${i.d}/${i.m}/${i.a} – ${f.d}/${f.m}/${f.a}`;
        };
        pintarRango();
        desde.addEventListener('change', pintarRango);
        hasta.addEventListener('change', pintarRango);
        
        const antes = desde.value + hasta.value;
        new MutationObserver(() => {
            if (!control.classList.contains('dpr-abierto') && desde.value && hasta.value && desde.value + hasta.value !== antes)
                ir({ fecha_desde: desde.value, fecha_hasta: hasta.value, semana: null });
        }).observe(control, { attributes: true, attributeFilter: ['class'] });
    }

    // Turno y chips de estatus
    $$('#pe-turno button').forEach(b => b.addEventListener('click', () => {
        if (b.getAttribute('aria-checked') !== 'true') ir({ turno: b.dataset.turno || null });
    }));
    $$('.pe-chip[data-estatus]').forEach(b => b.addEventListener('click', () => {
        if (b.getAttribute('aria-pressed') !== 'true') ir({ estatus: b.dataset.estatus || null });
    }));

    // ── 4. Orden, filas por página y "Por revisar" ────────────────────────────
    // Sin ?orden= la tabla va por fecha descendente; el primer clic en otra columna ordena ascendente.
    $$('.pe-orden').forEach(b => b.addEventListener('click', () => {
        const campo  = b.dataset.orden;
        const actual = new URLSearchParams(window.location.search).get('orden') || '-fecha';
        ir({ orden: actual === campo ? '-' + campo : campo });
    }));
    
    $$('#pe-filas button').forEach(b => b.addEventListener('click', () => {
        if (b.getAttribute('aria-checked') !== 'true') ir({ por_pagina: b.dataset.filas });
    }));
    const revisar = $('#pe-revisar');
    if (revisar) revisar.addEventListener('click', () => ir({ estatus: 'amarillo' }));

    // ── 5. Columnas visibles ──────────────────────────────────────────────────
    const tabla      = $('#pe-tabla');
    const colsBtn    = $('#pe-cols-btn'), colsPop = $('#pe-cols'), colsN = $('#pe-cols-n');
    const OPCIONALES = ['turno', 'equipo', 'hora', 'comentarios'];
    const N_COLS     = $$('.pe-col-op').length;            // 8: las 4 fijas + las 4 opcionales
    const CLAVE_COLS = PE.dataset.colsClave || 'paros-columnas';
    let ocultas      = [];
    try { 
        ocultas = (JSON.parse(localStorage.getItem(CLAVE_COLS)) || []).filter(c => OPCIONALES.includes(c)); 
    } catch (e) { 
        ocultas = []; 
    }

    function pintarColumnas() {
        OPCIONALES.forEach(c => $$(`[data-col="${c}"]`, tabla).forEach(el => el.classList.toggle('pe-oculta-col', ocultas.includes(c))));
        $$('.pe-col-op').forEach(op => op.setAttribute('aria-checked', ocultas.includes(op.dataset.col) ? 'false' : 'true'));
        if (colsN) colsN.textContent = fmt(T.colsN || '{a} de {b}', { a: N_COLS - ocultas.length, b: N_COLS });
        try { localStorage.setItem(CLAVE_COLS, JSON.stringify(ocultas)); } catch (e) { /* sin almacenamiento: dura hasta recargar */ }
    }

    function restablecerColumnas() { 
        ocultas = []; 
        pintarColumnas(); 
    }
    pintarColumnas();

    $$('.pe-col-op').forEach(op => op.addEventListener('click', () => {
        if (op.getAttribute('aria-disabled') === 'true') return;
        const c = op.dataset.col;
        ocultas = ocultas.includes(c) ? ocultas.filter(x => x !== c) : ocultas.concat(c);
        pintarColumnas();
    }));
    
    const colsReset = $('#pe-cols-reset');
    if (colsReset) colsReset.addEventListener('click', restablecerColumnas);
    
    const masColumnas = $('#pe-mas-columnas');
    if (masColumnas) masColumnas.addEventListener('click', restablecerColumnas);

    if (colsBtn && colsPop) {
        const cerrar = (volverFoco) => {
            colsPop.hidden = true;
            colsBtn.setAttribute('aria-expanded', 'false');
            if (volverFoco) colsBtn.focus();
        };
        colsBtn.addEventListener('click', () => {
            const estaba = !colsPop.hidden;
            cerrarAbierto();
            if (estaba) return;
            colsPop.hidden = false;
            colsBtn.setAttribute('aria-expanded', 'true');
            abierto = { cerrar, raiz: [colsBtn, colsPop] };
            
            const primera = colsPop.querySelector('.pe-col-op:not([aria-disabled="true"])');
            if (primera) primera.focus();
        });
        colsPop.addEventListener('keydown', e => moverEnLista(e, $$('button', colsPop)));
    }

    // ── 6. Menú de estatus por fila ───────────────────────────────────────────
    // Un solo menú para toda la tabla; se coloca (position: fixed) debajo del chip, a la derecha,
    // o arriba si no cabe abajo. Se cierra al hacer scroll para no quedar flotando lejos del chip.
    const stMenu = $('#pe-st-menu');
    const stPie  = $('#pe-st-pie');
    const stOps  = $$('.pe-st-op', stMenu || document);
    const ETQ    = { 
        amarillo: T.Pendiente || 'Pendiente', 
        verde:    T.Aceptado  || 'Aceptado', 
        rojo:     T.Rechazado || 'Rechazado' 
    };
    let stChip   = null;

    function colocar(menu, ancla, aLaIzquierda) {
        menu.style.visibility = 'hidden';
        menu.hidden = false;
        
        const r     = ancla.getBoundingClientRect();
        const alto  = menu.offsetHeight;
        const ancho = menu.offsetWidth;
        let top = r.bottom + 6;
        if (top + alto > window.innerHeight - 8 && r.top - alto - 6 > 8) top = r.top - alto - 6;   // abre hacia arriba
        menu.style.top  = Math.max(8, top) + 'px';
        
        const x = aLaIzquierda ? r.left : r.right - ancho;
        menu.style.left = Math.max(8, Math.min(x, window.innerWidth - ancho - 8)) + 'px';
        menu.style.visibility = '';
    }

    function abrirEstatus(chip) {
        cerrarAbierto();
        stChip = chip;
        
        const actual = chip.dataset.estatus;
        stOps.forEach(op => { 
            op.setAttribute('aria-checked', op.dataset.estatus === actual ? 'true' : 'false'); 
            op.disabled = false; 
        });
        if (chip.dataset.usuario) {
            stPie.innerHTML = fmt(esc(T.ultimoCambio || 'Último cambio: {usuario} · {fecha}'),
                                  { usuario: '<b>' + esc(chip.dataset.usuario) + '</b>', fecha: esc(chip.dataset.fecha) });
            stPie.hidden = false;
        } else {
            stPie.hidden = true;
        }
        colocar(stMenu, chip);
        chip.setAttribute('aria-expanded', 'true');
        abierto = {
            raiz: [chip, stMenu],
            cerrar: (volverFoco) => {
                stMenu.hidden = true;
                chip.setAttribute('aria-expanded', 'false');
                if (volverFoco) chip.focus();
                stChip = null;
            },
        };
        (stOps.find(op => op.dataset.estatus === actual) || stOps[0]).focus();
    }

    function pintarChip(chip, estatus) {
        chip.classList.remove('pe-st-rojo', 'pe-st-amarillo', 'pe-st-verde');
        chip.classList.add('pe-st-' + estatus);
        chip.dataset.estatus = estatus;
        
        const t = chip.querySelector('.pe-st-txt');
        if (t) t.textContent = ETQ[estatus];

        // Franja de la fila: mismo color que el chip
        const fila  = chip.closest('tr');
        const barra = fila && fila.querySelector('.pe-td-barra');
        if (barra) {
            barra.classList.remove('pe-barra-rojo', 'pe-barra-amarillo', 'pe-barra-verde');
            barra.classList.add('pe-barra-' + estatus);
            barra.title = ETQ[estatus];
        }
    }

    function elegirEstatus(op) {
        const chip = stChip;
        if (!chip) return;
        
        const nuevo = op.dataset.estatus;
        if (nuevo === chip.dataset.estatus) { 
            cerrarAbierto(true); 
            return; 
        }
        
        const id = chip.closest('tr').dataset.id;
        stOps.forEach(o => { o.disabled = true; });
        fetch(`/paros/estatus/${id}/`, {
            method: 'POST',
            headers: { 'X-CSRFToken': CSRF, 'Content-Type': 'application/json' },
            body: JSON.stringify({ estatus: nuevo }),
        })
            .then(r => r.ok ? r.json() : Promise.reject(r))
            .then(data => {
                if (!data.estatus) throw new Error('sin estatus');
                pintarChip(chip, data.estatus);
                
                const ahora = new Date();
                chip.dataset.usuario = PE.dataset.usuario || '';
                chip.dataset.fecha   = `${pad(ahora.getDate())}/${pad(ahora.getMonth() + 1)}/${String(ahora.getFullYear()).slice(2)} ${pad(ahora.getHours())}:${pad(ahora.getMinutes())}`;
                cerrarAbierto(true);
                showToast(T.estatusActualizado);
            })
            .catch(() => {
                stOps.forEach(o => { o.disabled = false; });
                showToast({ title: T.errorEstatus, description: T.revisaConexion }, 'error');
            });
    }

    
    // ── 6b. Menú de turno por fila (mismo patrón que el de estatus, alineado a la izquierda) ──
    const tuMenu = $('#pe-turno-menu');
    const tuOps  = $$('.pe-st-op', tuMenu || document);
    let tuChip   = null;

    function abrirTurno(chip) {
        cerrarAbierto();
        tuChip = chip;
        
        const actual = chip.dataset.turno;
        tuOps.forEach(op => {
            op.setAttribute('aria-checked', op.dataset.turno === actual ? 'true' : 'false');
            op.disabled = false;
        });
        colocar(tuMenu, chip, true);
        chip.setAttribute('aria-expanded', 'true');
        abierto = {
            raiz: [chip, tuMenu],
            cerrar: (volverFoco) => {
                tuMenu.hidden = true;
                chip.setAttribute('aria-expanded', 'false');
                if (volverFoco) chip.focus();
                tuChip = null;
            },
        };
        (tuOps.find(op => op.dataset.turno === actual) || tuOps[0]).focus();
    }

    function elegirTurno(op) {
        const chip = tuChip;
        if (!chip) return;
        
        const nuevo = op.dataset.turno, antes = chip.dataset.turno;
        if (nuevo === antes) { 
            cerrarAbierto(true); 
            return; 
        }

        const id = chip.closest('tr').dataset.id;
        tuOps.forEach(o => { o.disabled = true; });
        fetch(`/paros/actualizar/${id}/`, {
            method: 'POST',
            headers: { 'X-CSRFToken': CSRF, 'Content-Type': 'application/json' },
            body: JSON.stringify({ campo: 'turno', valor: nuevo }),
        })
            .then(r => r.json())                                     // el servidor responde JSON también en 403/400
            .then(data => {
                if (!data.success) {
                    tuOps.forEach(o => { o.disabled = false; });
                    showToast({ title: T.errorTurno, description: data.error || T.revisaConexion }, 'error');
                    return;
                }
                chip.classList.replace('pe-turno-' + antes, 'pe-turno-' + nuevo);
                chip.dataset.turno = nuevo;
                chip.closest('td').dataset.valor = nuevo;
                chip.querySelector('.pe-turno-txt').textContent = nuevo === '1' ? T.turno1 : T.turno2;
                cerrarAbierto(true);
                showToast(T.turnoActualizado);
            })
            .catch(() => {
                tuOps.forEach(o => { o.disabled = false; });
                showToast({ title: T.errorTurno, description: T.revisaConexion }, 'error');
            });
    }
    tuOps.forEach(op => op.addEventListener('click', () => elegirTurno(op)));
    if (tuMenu) tuMenu.addEventListener('keydown', e => moverEnLista(e, tuOps));

    
    // ── 6c. Duración: popover con − / + (clic en el tiempo de la fila) ──
    const tiPop     = $('#pe-tiempo-pop');
    const tiInput   = $('#pe-tiempo-min');
    const tiRango   = $('#pe-tiempo-rango');
    const tiGuardar = $('#pe-tiempo-guardar');
    let tiBtn = null;
    const leerMin = () => (/^\d+$/.test(tiInput.value) ? Number(tiInput.value) : null);

    // − deshabilitado en 0, Guardar sin número válido, y "De hh:mm a hh:mm" (hora del paro + duración, da la vuelta a medianoche)
    function pintarTiempo() {
        const n = leerMin();
        $('#pe-tiempo-pop [data-paso="-1"]').disabled = !n;
        tiGuardar.disabled = n === null;
        
        const celdaHora = tiBtn && tiBtn.closest('tr').querySelector('[data-campo="hora"]');
        const h = celdaHora && /^(\d\d):(\d\d)$/.exec(celdaHora.textContent.trim());
        tiRango.hidden = !(h && n !== null);
        if (tiRango.hidden) return;
        
        const fin = (Number(h[1]) * 60 + Number(h[2]) + n) % 1440;
        tiRango.textContent = fmt(T.deA || 'De {a} a {b}', { a: `${h[1]}:${h[2]}`, b: `${pad(Math.floor(fin / 60))}:${pad(fin % 60)}` });
    }
    function abrirTiempo(btn) {
        cerrarAbierto();
        tiBtn = btn;
        tiInput.value = btn.dataset.min;
        pintarTiempo();
        colocar(tiPop, btn);
        btn.setAttribute('aria-expanded', 'true');
        abierto = {
            raiz: [btn, tiPop],
            dialogo: true,                                   // Tab se mueve dentro del popover (no lo cierra)
            cerrar: (volverFoco) => {
                tiPop.hidden = true;
                btn.setAttribute('aria-expanded', 'false');
                if (volverFoco) btn.focus();
                tiBtn = null;
            },
        };
        tiInput.focus();
        tiInput.select();
    }
    function sumar(paso) {
        tiInput.value = String(Math.max(0, (leerMin() || 0) + paso));
        pintarTiempo();
    }
    function guardarTiempo() {
        const btn = tiBtn, n = leerMin();
        if (!btn || n === null) return;
        if (String(n) === btn.dataset.min) { 
            cerrarAbierto(true); 
            return; 
        }
        tiGuardar.disabled = true;
        fetch(`/paros/actualizar/${btn.closest('tr').dataset.id}/`, {
            method: 'POST',
            headers: { 'X-CSRFToken': CSRF, 'Content-Type': 'application/json' },
            body: JSON.stringify({ campo: 'tiempo_minutos', valor: String(n) }),
        })
            .then(r => r.json())
            .then(data => {
                if (!data.success) {
                    tiGuardar.disabled = false;
                    showToast({ title: T.errorGuardar, description: data.error || T.revisaConexion }, 'error');
                    return;
                }
                btn.dataset.min = String(n);
                btn.querySelector('.pe-min').textContent = n;
                cerrarAbierto(true);
                showToast(T.campoActualizado);
            })
            .catch(() => {
                tiGuardar.disabled = false;
                showToast({ title: T.errorRed, description: T.revisaConexion }, 'error');
            });
    }
    if (tiPop) {
        tiInput.addEventListener('input', () => {
            const limpio = tiInput.value.replace(/\D/g, '');
            if (limpio !== tiInput.value) tiInput.value = limpio;
            pintarTiempo();
        });
        tiInput.addEventListener('keydown', e => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { 
                e.preventDefault(); 
                sumar(e.key === 'ArrowUp' ? 1 : -1); 
            }
            if (e.key === 'Enter') { 
                e.preventDefault(); 
                guardarTiempo(); 
            }
        });
        $$('#pe-tiempo-pop [data-paso]').forEach(b => b.addEventListener('click', () => { sumar(Number(b.dataset.paso)); tiInput.focus(); }));
        tiGuardar.addEventListener('click', guardarTiempo);
        $('#pe-tiempo-cancelar').addEventListener('click', () => cerrarAbierto(true));
        tiPop.addEventListener('focusout', e => {             // si el foco sale del popover (Tab al final), se cierra
            if (tiBtn && e.relatedTarget && !tiPop.contains(e.relatedTarget) && e.relatedTarget !== tiBtn) cerrarAbierto();
        });
    }
    
    // ── 6d. Comentario: popover con textarea (clic en el comentario de la fila) ──
    const coPop     = $('#pe-com-pop');
    const coArea    = $('#pe-com-texto');
    const coCuenta  = $('#pe-com-cuenta');
    const coGuardar = $('#pe-com-guardar');
    let coBtn       = null;
    const pintarCuenta = () => {
        coCuenta.textContent = fmt(T.cuentaCom || '{n} / {max} · Ctrl + Enter guarda', { n: coArea.value.length, max: coArea.maxLength });
    };
    function abrirComentario(btn) {
        cerrarAbierto();
        coBtn = btn;
        coArea.value = btn.dataset.com;
        coGuardar.disabled = false;
        pintarCuenta();
        colocar(coPop, btn, true);
        btn.setAttribute('aria-expanded', 'true');
        abierto = {
            raiz: [btn, coPop],
            dialogo: true,
            cerrar: (volverFoco) => {
                coPop.hidden = true;
                btn.setAttribute('aria-expanded', 'false');
                if (volverFoco) btn.focus();
                coBtn = null;
            },
        };
        coArea.focus();
        coArea.setSelectionRange(coArea.value.length, coArea.value.length);   // cursor al final
    }
    function guardarComentario() {
        const btn = coBtn;
        if (!btn) return;
        
        const valor = coArea.value.replace(/\s*\n\s*/g, ' ').trim();           // una sola línea, como se ve en la tabla
        if (valor === btn.dataset.com) { 
            cerrarAbierto(true); 
            return; 
        }
        coGuardar.disabled = true;
        fetch(`/paros/actualizar/${btn.closest('tr').dataset.id}/`, {
            method: 'POST',
            headers: { 'X-CSRFToken': CSRF, 'Content-Type': 'application/json' },
            body: JSON.stringify({ campo: 'comentarios', valor }),
        })
            .then(r => r.json())
            .then(data => {
                if (!data.success) {
                    coGuardar.disabled = false;
                    showToast({ title: T.errorGuardar, description: data.error || T.revisaConexion }, 'error');
                    return;
                }
                btn.dataset.com = valor;
                btn.querySelector('.pe-com-txt').textContent = valor || '—';
                btn.classList.toggle('pe-vacio', !valor);
                cerrarAbierto(true);
                showToast(T.campoActualizado);
            })
            .catch(() => {
                coGuardar.disabled = false;
                showToast({ title: T.errorRed, description: T.revisaConexion }, 'error');
            });
    }

    if (coPop) {
        coArea.addEventListener('input', pintarCuenta);
        coArea.addEventListener('keydown', e => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { 
                e.preventDefault(); 
                guardarComentario(); 
            }
        });
        coGuardar.addEventListener('click', guardarComentario);
        $('#pe-com-cancelar').addEventListener('click', () => cerrarAbierto(true));
        coPop.addEventListener('focusout', e => {
            if (coBtn && e.relatedTarget && !coPop.contains(e.relatedTarget) && e.relatedTarget !== coBtn) cerrarAbierto();
        });
    }

    
    // ── 6e. Hora: popover HH:MM; el turno se calcula solo (06:00–17:59 → Turno 1, como el servidor) ──
    const hoPop     = $('#pe-hora-pop');
    const hoInput   = $('#pe-hora-input');
    const hoNota    = $('#pe-hora-nota');
    const hoGuardar = $('#pe-hora-guardar');
    let hoBtn  = null;
    const horaValida = () => /^([01]\d|2[0-3]):[0-5]\d$/.test(hoInput.value);
    const turnoDeHora = hhmm => { 
        const h = Number(hhmm.slice(0, 2)); 
        return h >= 6 && h < 18 ? '1' : '2'; 
    };

    function pintarHora() {
        const valida = horaValida();
        hoGuardar.disabled = !valida;
        hoNota.classList.toggle('mal', !valida);
        if (valida) {
            const t = turnoDeHora(hoInput.value) === '1' ? T.turno1 : T.turno2;
            hoNota.innerHTML = fmt(esc(T.caeEn || 'Cae en {t} · el turno se actualiza solo'), { t: '<b>' + esc(t) + '</b>' });
        } else {
            hoNota.textContent = T.horaAyuda || 'Usa HH:MM (ej. 14:30)';
        }
    }
    // Chip de turno de la fila con el turno que devolvió el servidor
    function pintarTurnoFila(tr, turno) {
        const td = tr.querySelector('td[data-campo="turno"]');
        if (!td || td.dataset.valor === turno) return;
        
        const chip = td.querySelector('.pe-turno');
        chip.classList.replace('pe-turno-' + td.dataset.valor, 'pe-turno-' + turno);
        chip.dataset.turno = turno;
        
        const txt = chip.querySelector('.pe-turno-txt');
        if (txt) txt.textContent = turno === '1' ? T.turno1 : T.turno2;
        td.dataset.valor = turno;
    }
    function abrirHora(btn) {
        cerrarAbierto();
        hoBtn = btn;
        hoInput.value = btn.dataset.hora;
        pintarHora();
        colocar(hoPop, btn, true);
        btn.setAttribute('aria-expanded', 'true');
        abierto = {
            raiz: [btn, hoPop],
            dialogo: true,
            cerrar: (volverFoco) => {
                hoPop.hidden = true;
                btn.setAttribute('aria-expanded', 'false');
                if (volverFoco) btn.focus();
                hoBtn = null;
            },
        };
        hoInput.focus();
        hoInput.select();
    }
    function guardarHora() {
        const btn = hoBtn;
        if (!btn || !horaValida()) return;
        
        const nueva = hoInput.value;
        if (nueva === btn.dataset.hora) { 
            cerrarAbierto(true); 
            return; 
        }
        hoGuardar.disabled = true;
        fetch(`/paros/actualizar/${btn.closest('tr').dataset.id}/`, {
            method: 'POST',
            headers: { 'X-CSRFToken': CSRF, 'Content-Type': 'application/json' },
            body: JSON.stringify({ campo: 'hora', valor: nueva }),
        })
            .then(r => r.json())
            .then(data => {
                if (!data.success) {
                    hoGuardar.disabled = false;
                    showToast({ title: T.errorGuardar, description: data.error || T.revisaConexion }, 'error');
                    return;
                }
                btn.dataset.hora = nueva;
                btn.querySelector('[data-campo="hora"]').textContent = nueva;
                
                if (data.turno) pintarTurnoFila(btn.closest('tr'), String(data.turno));
                cerrarAbierto(true);
                showToast(T.campoActualizado);
            })
            .catch(() => {
                hoGuardar.disabled = false;
                showToast({ title: T.errorRed, description: T.revisaConexion }, 'error');
            });
    }
    if (hoPop) {
        hoInput.addEventListener('input', () => {           // solo dígitos; los ":" se ponen solos (1429 → 14:29)
            const d = hoInput.value.replace(/\D/g, '').slice(0, 4);
            const f = d.length > 2 ? d.slice(0, 2) + ':' + d.slice(2) : d;
            if (f !== hoInput.value) hoInput.value = f;
            pintarHora();
        });
        hoInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') { 
                e.preventDefault(); 
                guardarHora(); 
            }
        });
        hoGuardar.addEventListener('click', guardarHora);
        $('#pe-hora-cancelar').addEventListener('click', () => cerrarAbierto(true));
        hoPop.addEventListener('focusout', e => {
            if (hoBtn && e.relatedTarget && !hoPop.contains(e.relatedTarget) && e.relatedTarget !== hoBtn) cerrarAbierto();
        });
    }

    if (tabla) {
        tabla.addEventListener('click', e => {
            const ho = e.target.closest('button.pe-hora-btn');
            if (ho) { 
                ho.getAttribute('aria-expanded') === 'true' ? cerrarAbierto() : abrirHora(ho); 
                return; 
            }

            const co = e.target.closest('button.pe-com-btn');
            if (co) { 
                co.getAttribute('aria-expanded') === 'true' ? cerrarAbierto() : abrirComentario(co); 
                return; 
            }
        
            const ti = e.target.closest('button.pe-min-btn');
            if (ti) { 
                ti.getAttribute('aria-expanded') === 'true' ? cerrarAbierto() : abrirTiempo(ti); 
                return;
            }

            const tu = e.target.closest('button.pe-turno-btn');
            if (tu) { 
                tu.getAttribute('aria-expanded') === 'true' ? cerrarAbierto() : abrirTurno(tu); 
                return; 
            }

            const chip = e.target.closest('button.pe-st');
            if (chip) { 
                chip.getAttribute('aria-expanded') === 'true' ? cerrarAbierto() : abrirEstatus(chip); 
                return; 
            }
            
            // el visor se anima desde el botón
            const fotos = e.target.closest('.pe-acc-fotos[data-fotos]');
            if (fotos) { 
                verImagenes({ currentTarget: fotos }, fotos.dataset.fotos); 
                return; 
            }   
            
            const mas = e.target.closest('.pe-acc-mas');
            if (mas) { 
                mas.getAttribute('aria-expanded') === 'true' ? cerrarAbierto() : abrirMenuFila(mas); 
            }
        });
    }
    stOps.forEach(op => op.addEventListener('click', () => elegirEstatus(op)));
    if (stMenu) stMenu.addEventListener('keydown', e => moverEnLista(e, stOps));
    window.addEventListener('resize', () => cerrarAbierto());
    window.addEventListener('scroll', () => { 
        if (stChip || tuChip || tiBtn || coBtn || hoBtn || filaBtn) cerrarAbierto(); 
    }, true);

    // ── 7. Acciones de fila: ⋯ (duplicar · eliminar) ──────────────────────────
    // Un solo menú para toda la tabla. Al abrirlo se llena el encabezado con la fecha, hora y falla
    // del paro; las opciones ya vienen filtradas por permiso desde la plantilla.
    const filaMenu     = $('#pe-fila-menu');
    const filaDuplicar = $('#pe-fila-duplicar');
    const filaEliminar = $('#pe-fila-eliminar');
    const formDuplicar = $('#pe-form-duplicar');
    const elim         = $('#pe-elim');
    let filaBtn        = null;
    let elimBtn        = null;                       // ⋯ que abrió la confirmación (recibe el foco al cancelar)

    function abrirMenuFila(btn) {
        cerrarAbierto();
        filaBtn = btn;
        const d = btn.dataset;
        $('#pe-fila-cuando').textContent = fmt(T.paroDel || 'Paro del {fecha} · {hora}', { fecha: d.fecha, hora: d.hora });
        $('#pe-fila-falla').textContent  = d.falla || '';
        colocar(filaMenu, btn);                      // bajo el botón y a su derecha; hacia arriba si no cabe
        btn.setAttribute('aria-expanded', 'true');
        abierto = {
            raiz: [btn, filaMenu],
            cerrar: (volverFoco) => {
                filaMenu.hidden = true;
                btn.setAttribute('aria-expanded', 'false');
                if (volverFoco) btn.focus();
                filaBtn = null;
            },
        };
        const primera = $('.pe-fm-op', filaMenu);
        if (primera) primera.focus();
    }
    if (filaMenu) filaMenu.addEventListener('keydown', e => moverEnLista(e, $$('.pe-fm-op', filaMenu)));

    // Duplicar: el servidor crea la copia en Pendiente y regresa a esta lista con la copia resaltada y su aviso
    if (filaDuplicar && formDuplicar) filaDuplicar.addEventListener('click', () => {
        const url = filaBtn && filaBtn.dataset.urlDuplicar;
        cerrarAbierto();
        if (!url) return;
        formDuplicar.action = url;
        formDuplicar.submit();
    });

    // Eliminar: confirmación con el resumen del paro; el foco empieza en Cancelar para que Enter no borre
    function abrirEliminar(btn) {
        const d = btn.dataset;
        $('#pe-elim-falla').textContent = d.falla || '';
        $('#pe-elim-det').textContent   = [d.fecha, d.hora, d.turno, d.equipo, d.min + ' min'].filter(Boolean).join(' · ');
        $('#pe-elim-form').action       = d.urlEliminar;
        $('#pe-elim-ok').disabled       = false;
        elimBtn = btn;
        elim.hidden = false;
        document.body.style.overflow = 'hidden';
        $('#pe-elim-cancelar').focus();
    }
    function cerrarEliminar() {
        if (elim.hidden) return;
        elim.hidden = true;
        document.body.style.overflow = '';
        if (elimBtn) elimBtn.focus();
        elimBtn = null;
    }
    if (filaEliminar && elim) {
        filaEliminar.addEventListener('click', () => {
            const btn = filaBtn;
            cerrarAbierto();
            if (btn && btn.dataset.urlEliminar) abrirEliminar(btn);
        });
        $('#pe-elim-cancelar').addEventListener('click', cerrarEliminar);
        elim.addEventListener('mousedown', e => {
            if (e.target === elim) cerrarEliminar();
        });
        // Esc cancela (y no llega a §12, que saldría del modo selección); Tab se queda dentro
        elim.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                cerrarEliminar();
                return;
            }
            if (e.key !== 'Tab') return;
            const els = $$('button:not(:disabled)', elim);
            const i   = els.indexOf(document.activeElement);
            if (e.shiftKey && i <= 0) {
                e.preventDefault();
                els[els.length - 1].focus();
            } else if (!e.shiftKey && i === els.length - 1) {
                e.preventDefault();
                els[0].focus();
            }
        });
        // El servidor borra y regresa a la lista (conteo, KPIs y paginación al día); el aviso sale al cargar
        $('#pe-elim-form').addEventListener('submit', e => {
            const ok = $('#pe-elim-ok');
            if (ok.disabled) {
                e.preventDefault();
                return;
            }
            ok.disabled = true;
            if (window.avisarAlCargar) window.avisarAlCargar([[T.paroEliminado || 'Paro eliminado', 'success']]);
        });
    }

    // La copia recién duplicada: a la vista (el fondo se desvanece solo, ver .pe-fila-nueva)
    const filaNueva = $('.pe-tabla tr.pe-fila-nueva');
    if (filaNueva) filaNueva.scrollIntoView({ block: 'center' });


    // ── 8. Modal "Más filtros": estado, opciones y pintado ────────────────────
    const fondo = $('#pe-mf');
    let MF = { 
        areas:    [], 
        todas:    false, 
        area:     '', 
        opciones: {} 
    };
    try { 
        MF = JSON.parse($('#pe-mf-datos').textContent); 
    } catch (e) { /* sin datos: el modal queda vacío */ }
    let st = null;                                   // estado del modal mientras está abierto

    function leerURL() {
        const p      = new URLSearchParams(window.location.search);
        const lista  = k => p.getAll(k).map(v => v.trim()).filter(Boolean);
        const desde  = $('#pe-rango .dpr-desde-value').value;
        const hasta  = $('#pe-rango .dpr-hasta-value').value;
        const semUrl = /^\d+$/.test(p.get('semana') || '') ? { sem: Number(p.get('semana')), anio: Number(desde.slice(0, 4)) } : null;
        const sem    = semUrl || semanaExacta(desde, hasta);
        const mes    = sem ? null : mesExacto(desde, hasta);
        return {
            area:    String(MF.area || ''), 
            modo:    sem ? 'semana' : (mes ? 'mes' : 'rango'),
            desde, 
            hasta,
            sem:     sem ? String(sem.sem) : '',
            mes:     String(mes ? mes.mes : (Number(desde.slice(5, 7)) || new Date().getMonth() + 1)),
            anio:    String(sem ? sem.anio : (Number(desde.slice(0, 4)) || new Date().getFullYear())),
            subarea: p.get('subarea') || '', 
            eq:      lista('eq'), 
            fa:      lista('fa'),
            tipo:    p.get('tipo') || '', 
            rs:      lista('rs'), 
            atendio: p.get('atendio') || '',
            dmin:    /^\d+$/.test(p.get('dmin') || '') ? p.get('dmin') : '', 
            dmax:    /^\d+$/.test(p.get('dmax') || '') ? p.get('dmax') : '',
            foto:    p.get('foto') === '1', com: p.get('com') === '1',
        };
    }
    const vacio = area => ({ 
        area, 
        subarea: '', 
        eq:      [], 
        fa:      [], 
        tipo:    '', 
        rs:      [], 
        atendio: '', 
        dmin:    '', 
        dmax:    '', 
        foto:    false, 
        com:     false 
    });

    // Opciones del área elegida; "Todas" junta las de todas las áreas visibles.
    function opciones(area) {
        const bloques = area ? [MF.opciones[area] || {}] : Object.values(MF.opciones);
        const juntar  = k => Array.from(new Set(bloques.flatMap(b => b[k] || []))).sort((a, b) => a.localeCompare(b));
        return { 
            subareas:     juntar('subareas'), 
            equipos:      juntar('equipos'), 
            fallas:       juntar('fallas'), 
            tipos:        juntar('tipos'),
            responsables: juntar('responsables'), 
            atendio:      juntar('atendio') 
        };
    }
    const conElegidos = (lista, elegidos) => lista.concat(elegidos.filter(v => v && !lista.includes(v)));

    // Periodo: semana ISO (lunes–domingo) y fechas a aplicar
    const aIso    = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const deIso   = s => { 
        const [a, m, d] = s.split('-').map(Number); 
        return new Date(a, m - 1, d); 
    };
    const corto   = s => { 
        const [a, m, d] = s.split('-'); 
        return `${d}/${m}/${a}`; 
    };
    const masDias = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    function lunesDeSemana(anio, sem) {              // lunes de la semana ISO; null si no existe en ese año
        const ene4  = new Date(anio, 0, 4);
        const lunes = new Date(anio, 0, 4 - ((ene4.getDay() + 6) % 7) + (sem - 1) * 7);
        return sem >= 1 && masDias(lunes, 3).getFullYear() === anio ? lunes : null;
    }
    function semanaIso(iso) {                        // { sem, anio } de una fecha
        const d      = deIso(iso);
        const jueves = masDias(d, 3 - ((d.getDay() + 6) % 7));
        const anio   = jueves.getFullYear();
        return { 
            sem: 1 + Math.floor(Math.round((jueves - lunesDeSemana(anio, 1)) / 864e5) / 7), 
            anio 
        };
    }
    function semanaExacta(desde, hasta) {            // si el rango es justo lunes–domingo, esa semana
        if (!desde || !hasta || deIso(desde).getDay() !== 1 || aIso(masDias(deIso(desde), 6)) !== hasta) return null;
        return semanaIso(desde);
    }
    function mesExacto(desde, hasta) {               // si el rango es justo del día 1 al último día de un mes, ese mes
        if (!desde || !hasta || deIso(desde).getDate() !== 1) return null;
        
        const d = deIso(desde);
        return aIso(new Date(d.getFullYear(), d.getMonth() + 1, 0)) === hasta ? { mes: d.getMonth() + 1, anio: d.getFullYear() } : null;
    }
    function periodo() {                             // { desde, hasta } a aplicar, o null si no es válido
        if (st.modo === 'semana') {
            const lunes = /^\d{1,2}$/.test(st.sem) && /^\d{4}$/.test(st.anio) ? lunesDeSemana(Number(st.anio), Number(st.sem)) : null;
            return lunes ? { 
                desde: aIso(lunes), 
                hasta: aIso(masDias(lunes, 6)) 
            } : null;
        }
         if (st.modo === 'mes') {
            if (!/^\d{4}$/.test(st.anio) || !st.mes) return null;
            
            const a = Number(st.anio);
            const m = Number(st.mes);
            return { 
                desde: aIso(new Date(a, m - 1, 1)), 
                hasta: aIso(new Date(a, m, 0)) 
            };
        }
        return st.desde && st.hasta && st.desde <= st.hasta ? { desde: st.desde, hasta: st.hasta } : null;
    }
    const invalido = () => rangoInvalido() || !periodo();
    // Limpiar o cambiar de área deja el periodo como estaba (no es un filtro "activo")
    const reiniciar = area => Object.assign(vacio(area), { 
        modo:  st.modo, 
        desde: st.desde, 
        hasta: st.hasta, 
        sem:   st.sem, 
        mes:   st.mes, 
        anio:  st.anio 
    });

    function rangoInvalido() {
        return st.dmin !== '' && st.dmax !== '' && Number(st.dmin) > Number(st.dmax);
    }

    function nActivos() {
        return [
            st.subarea, 
            st.eq.length, 
            st.fa.length, 
            st.tipo, 
            st.rs.length,
            st.atendio,
            st.dmin !== '' || st.dmax !== '', 
            st.foto, 
            st.com].filter(Boolean).length;
    }

    function llenarSelect(sel, primera, lista, valor) {
        sel.innerHTML = `<option value="">${esc(primera)}</option>` +
            conElegidos(lista, [valor]).map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
        sel.value = valor;
    }

    function pintarModal() {
        const op = opciones(st.area);
        $('#mf-area-sel').value = st.area;
        pintarPeriodo();
        llenarSelect($('#mf-subarea'), T.todas      || 'Todas', op.subareas, st.subarea);
        llenarSelect($('#mf-atendio'), T.cualquiera || 'Cualquiera', op.atendio, st.atendio);
        MS.eq.pintar(op.equipos);
        MS.fa.pintar(op.fallas);
        MC.pintar(op.responsables);

        const tipos = conElegidos(op.tipos, [st.tipo]);
        $('#mf-tipo-campo').hidden = !tipos.length;
        $('#mf-tipo').innerHTML = [''].concat(tipos).map(t =>
            `<button type="button" role="radio" data-tipo="${esc(t)}" aria-checked="${t === st.tipo ? 'true' : 'false'}">${esc(t || T.todas || 'Todas')}</button>`).join('');

        pintarDuracion();
        $('#mf-foto').setAttribute('aria-checked', st.foto ? 'true' : 'false');
        $('#mf-com').setAttribute('aria-checked', st.com ? 'true' : 'false');
        pintarPie();
    }

    // Duración: valores de mín./máx. y aviso si mín. > máx.
    function pintarDuracion() {
        const dmin = $('#mf-dmin'), dmax = $('#mf-dmax');
        if (dmin.value !== st.dmin) dmin.value = st.dmin;
        if (dmax.value !== st.dmax) dmax.value = st.dmax;
        
        const mal = rangoInvalido();
        $('#mf-dur-error').hidden = !mal;
        dmin.closest('.pe-mf-num').classList.toggle('mal', mal);
        dmax.closest('.pe-mf-num').classList.toggle('mal', mal);
    }

    function pintarPeriodo() {
        $$('#mf-modo button').forEach(b => b.setAttribute('aria-checked', b.dataset.modo === st.modo ? 'true' : 'false'));
        $('#mf-rango').hidden  = st.modo !== 'rango';
        $('#mf-semana-campos').hidden = st.modo !== 'semana';
        $('#mf-mes-campos').hidden    = st.modo !== 'mes';
        
        const sem  = $('#mf-sem');
        const anio = $('#mf-anio');
        if (sem.value !== st.sem) sem.value = st.sem;
        if (anio.value !== st.anio) anio.value = st.anio;
        if ($('#mf-anio-mes').value !== st.anio) $('#mf-anio-mes').value = st.anio;
        $('#mf-mes').value = st.mes;
        
        const per   = periodo();
        const nota  = $('#mf-periodo-nota');
        const error = $('#mf-periodo-error');
        nota.hidden = !(per && st.modo !== 'rango');
        if (!nota.hidden) nota.textContent = fmt(T.delAl || 'Del {a} al {b}', { a: corto(per.desde), b: corto(per.hasta) });
        error.hidden = !!per;
        if (!per) error.textContent = st.modo === 'semana' ? (T.semanaInvalida || 'Esa semana no existe en ese año')
                                    : st.modo === 'mes'    ? (T.anioInvalido || 'Escribe el año con 4 dígitos')
                                                           : (T.periodoInvertido || 'Desde no puede ser posterior a Hasta');
    }

    // Pone Desde/Hasta en los dos selectores del modal (el selector se resincroniza con "change")
    function ponerFechas() {
        [['#mf-desde', st.desde], ['#mf-hasta', st.hasta]].forEach(([sel, v]) => {
            const h = $(sel + ' .dp-value');
            h.value = v;
            h.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }

    function pintarPie() {
        const n = nActivos();
        $('#mf-activos').textContent = '· ' + (n === 1 ? (T.unFiltroActivo || '1 filtro activo')
                                                    : fmt(T.nFiltrosActivos || '{n} filtros activos', { n }));
        $('#mf-aplicar').disabled = invalido();
        contar();
    }

    // Eventos de los controles del modal (los que se repintan usan delegación)
    if (fondo) {
        $('#mf-area-sel').addEventListener('change', e => { st = reiniciar(e.target.value); pintarModal(); });   // otra área: sus propias listas
        $('#mf-subarea').addEventListener('change',  e => { st.subarea = e.target.value; pintarPie(); });
        $('#mf-atendio').addEventListener('change',  e => { st.atendio = e.target.value; pintarPie(); });
        $('#mf-tipo').addEventListener('click', e => {
            const b = e.target.closest('button[data-tipo]');
            if (!b) return;
            st.tipo = b.dataset.tipo;
            $$('#mf-tipo button').forEach(x => x.setAttribute('aria-checked', x === b ? 'true' : 'false'));
            pintarPie();
        });
        // Periodo: modo, fechas, semana y año. Al cambiar de modo se conserva el mismo periodo.
        $('#mf-modo').addEventListener('click', e => {
            const b = e.target.closest('button[data-modo]');
            if (!b || b.dataset.modo === st.modo) return;
            
            const per = periodo();
            st.modo = b.dataset.modo;
            if (per && st.modo === 'semana') { 
                const s = semanaIso(per.desde); 
                st.sem = String(s.sem); 
                st.anio = String(s.anio); }
            if (per && st.modo === 'mes') { 
                st.mes  = String(Number(per.desde.slice(5, 7))); 
                st.anio = per.desde.slice(0, 4); 
            }
            if (per && st.modo === 'rango') { 
                st.desde = per.desde; 
                st.hasta = per.hasta; 
                ponerFechas(); 
            }
            pintarPeriodo(); 
            pintarPie();
        });
        [['#mf-desde', 'desde'], ['#mf-hasta', 'hasta']].forEach(([sel, k]) => $(sel + ' .dp-value').addEventListener('change', e => {
            if (!st) return;
            st[k] = e.target.value;
            pintarPeriodo(); 
            pintarPie();
        }));
        [['#mf-sem', 'sem'], ['#mf-anio', 'anio'], ['#mf-anio-mes', 'anio']].forEach(([sel, k]) => $(sel).addEventListener('input', e => {
            const limpio = e.target.value.replace(/\D/g, '');
            if (limpio !== e.target.value) e.target.value = limpio;
            st[k] = limpio;
            pintarPeriodo(); 
            pintarPie();
        }));
        $('#mf-mes').addEventListener('change', e => { 
            st.mes = e.target.value; 
            pintarPeriodo(); 
            pintarPie(); 
        });
        ['dmin', 'dmax'].forEach(k => $('#mf-' + k).addEventListener('input', e => {
            const limpio = e.target.value.replace(/\D/g, '');           // solo enteros ≥ 0
            if (limpio !== e.target.value) e.target.value = limpio;
            st[k] = limpio;
            pintarDuracion(); 
            pintarPie();
        }));
        ['foto', 'com'].forEach(k => $('#mf-' + k).addEventListener('click', e => {
            st[k] = !st[k];
            e.currentTarget.setAttribute('aria-checked', st[k] ? 'true' : 'false');
            pintarPie();
        }));
        $('#mf-limpiar').addEventListener('click', () => { 
            st = reiniciar(st.area); 
            pintarModal(); 
        });
    }

    // ── 9. Multiselect con búsqueda y tags (Equipo y Falla) ───────────────────
    function crearMultiselect(raiz) {
        const campo = raiz.dataset.campo;                // 'eq' | 'fa'
        const input = $('.pe-ms-input', raiz);
        const lista = $('.pe-ms-lista', raiz);
        const tags  = $('.pe-ms-tags', raiz);
        let todas    = [];
        let visibles = [];
        let activa   = -1;

        const abrirLista = () => { 
            lista.hidden = false; 
            input.setAttribute('aria-expanded', 'true'); 
        };
        const cerrarLista = () => { 
            lista.hidden = true; 
            input.setAttribute('aria-expanded', 'false'); 
            input.removeAttribute('aria-activedescendant'); 
            activa = -1; 
        };

        function pintarTags() {
            tags.innerHTML = st[campo].map((v, i) =>
                `<span class="pe-ms-tag"><span class="pe-ms-tag-txt">${esc(v)}</span>` +
                `<button type="button" data-quitar="${i}" aria-label="${esc(fmt(T.quitar || 'Quitar {x}', { x: v }))}">✕</button></span>`).join('');
        }
        function pintarLista() {
            const q  = normal(input.value.trim());
            visibles = conElegidos(todas, st[campo]).filter(v => !q || normal(v).includes(q));
            if (activa >= visibles.length) activa = visibles.length - 1;
            lista.innerHTML = visibles.length
                ? visibles.map((v, i) => `<li class="pe-ms-op${i === activa ? ' activa' : ''}" id="${raiz.id}-op-${i}" role="option" data-i="${i}" aria-selected="${st[campo].includes(v) ? 'true' : 'false'}">${esc(v)}</li>`).join('')
                : `<li class="pe-ms-vacio" role="presentation">${esc(T.sinCoincidencias || 'Sin coincidencias')}</li>`;
            if (activa >= 0) input.setAttribute('aria-activedescendant', `${raiz.id}-op-${activa}`);
            else input.removeAttribute('aria-activedescendant');
            
            const act = lista.querySelector('.activa');
            if (act) act.scrollIntoView({ block: 'nearest' });
        }
        function alternar(v) {
            st[campo] = st[campo].includes(v) ? st[campo].filter(x => x !== v) : st[campo].concat(v);
            pintarTags(); 
            pintarLista(); 
            pintarPie();
        }

        input.addEventListener('focus', () => { 
            pintarLista(); 
            abrirLista(); 
        });
        input.addEventListener('input', () => { 
            activa = 0; 
            pintarLista(); 
            abrirLista(); });   // pintarLista deja -1 si no hay coincidencias
        input.addEventListener('blur', () => setTimeout(() => { if (!raiz.contains(document.activeElement)) cerrarLista(); }, 0));
        input.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (lista.hidden) abrirLista();
                if (!visibles.length) return;
                activa = e.key === 'ArrowDown' ? (activa + 1) % visibles.length : (activa - 1 + visibles.length) % visibles.length;
                pintarLista();
            } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                if (!lista.hidden && activa >= 0 && visibles[activa]) { 
                    e.preventDefault(); 
                    alternar(visibles[activa]); 
                    input.value = ''; 
                    pintarLista(); 
                }
            } else if (e.key === 'Escape' && !lista.hidden) {
                e.stopPropagation();                     // Esc cierra la lista, no el modal
                cerrarLista();
            } else if (e.key === 'Backspace' && !input.value && st[campo].length) {
                st[campo] = st[campo].slice(0, -1);
                pintarTags(); 
                pintarLista(); 
                pintarPie();
            }
        });
        lista.addEventListener('mousedown', e => e.preventDefault());   // no quita el foco del input
        lista.addEventListener('click', e => {
            const li = e.target.closest('.pe-ms-op');
            if (li) { activa = Number(li.dataset.i); alternar(visibles[activa]); }
        });
        tags.addEventListener('click', e => {
            const b = e.target.closest('button[data-quitar]');
            if (!b) return;
            st[campo] = st[campo].filter((x, i) => i !== Number(b.dataset.quitar));
            pintarTags(); 
            pintarPie();
            input.focus();
        });
        $('.pe-ms-ctl', raiz).addEventListener('click', e => { 
            if (!e.target.closest('button')) input.focus(); 
        });

        return {
            pintar(lista_) { 
                todas = lista_; 
                input.value = ''; 
                cerrarLista(); 
                pintarTags(); 
            },
            cerrar: cerrarLista,
            abierta: () => !lista.hidden,
        };
    }

    const MS = fondo ? {
        eq: crearMultiselect($('#mf-eq')),
        fa: crearMultiselect($('#mf-fa'))
    } : {};

    // ── 9b. Combo de selección múltiple con casillas («Área responsable del paro», st.rs) ──
    // Campo con etiquetas (✕ quita sin abrir) + panel: buscador, Seleccionar todas / Limpiar, conteo y casillas.
    // Marcar no cierra el panel; se cierra con clic fuera, Esc (sin cerrar el modal) o al salir con Tab.
    // Si no cabe hacia abajo en la ventana, se abre hacia arriba.
    function crearMultiCheck(raiz) {
        const btn    = $('.pe-mc-btn', raiz);
        const panel  = $('.pe-mc-panel', raiz);
        const q      = $('#mf-rs-q', raiz);
        const lista  = $('.pe-mc-lista', raiz);
        const tags   = $('.pe-mc-tags', raiz);
        const todasT = $('.pe-mc-todas', raiz);
        const nTxt   = $('.pe-mc-n', raiz);
        const lbl    = $('#mf-rs-lbl').firstChild.textContent.trim();
        let todas    = [];
        let visibles = [];
        let activa   = -1;
        const casilla = '<span class="pe-mc-casilla" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5L20 7"/></svg></span>';

        const estaAbierto = () => !panel.hidden;
        function abrir() {
            if (estaAbierto()) return;
            panel.hidden = false;
            raiz.classList.add('abierto');
            btn.setAttribute('aria-expanded', 'true');
            q.value = '';
            activa = -1;
            pintarLista();
            // Hacia arriba si abajo no cabe y arriba hay más espacio
            panel.classList.remove('arriba');
            const r = raiz.getBoundingClientRect(), alto = panel.offsetHeight + 6;
            if (window.innerHeight - r.bottom < alto && r.top > window.innerHeight - r.bottom) panel.classList.add('arriba');
            q.focus();
        }
        function cerrar(enfocar) {
            if (!estaAbierto()) return;
            panel.hidden = true;
            raiz.classList.remove('abierto');
            btn.setAttribute('aria-expanded', 'false');
            q.removeAttribute('aria-activedescendant');
            activa = -1;
            if (enfocar) btn.focus();
        }

        function pintarCampo() {
            tags.innerHTML = st.rs.map((v, i) =>
                `<span class="pe-mc-tag"><span class="pe-mc-tag-txt">${esc(v)}</span>` +
                `<button type="button" data-quitar="${i}" aria-label="${esc(fmt(T.quitar || 'Quitar {x}', { x: v }))}">✕</button></span>`).join('');
            todasT.hidden = st.rs.length > 0;
            btn.setAttribute('aria-label', lbl + ': ' + (st.rs.length ? st.rs.join(', ') : todasT.textContent.trim()));
            const n = st.rs.length;
            nTxt.textContent = n === 0 ? (T.rsNinguna || 'Ninguna seleccionada')
                             : n === 1 ? (T.rsUna || '1 seleccionada') : fmt(T.rsN || '{n} seleccionadas', { n });
        }
        function pintarLista() {
            const txt = normal(q.value.trim());
            visibles = todas.filter(v => !txt || normal(v).includes(txt));
            if (activa >= visibles.length) activa = visibles.length - 1;
            lista.innerHTML = visibles.length
                ? visibles.map((v, i) => `<li class="pe-mc-op${i === activa ? ' activa' : ''}" id="mf-rs-op-${i}" role="option" data-i="${i}" aria-selected="${st.rs.includes(v) ? 'true' : 'false'}">${casilla}<span>${esc(v)}</span></li>`).join('')
                : `<li class="pe-mc-vacio" role="presentation">${esc(T.sinCoincidencias || 'Sin coincidencias')}</li>`;
            if (activa >= 0) {
                q.setAttribute('aria-activedescendant', `mf-rs-op-${activa}`);
                lista.querySelector('.activa').scrollIntoView({ block: 'nearest' });
            } else q.removeAttribute('aria-activedescendant');
        }
        function cambio() { pintarCampo(); pintarLista(); pintarPie(); }
        function alternar(v) {
            st.rs = st.rs.includes(v) ? st.rs.filter(x => x !== v) : st.rs.concat(v);
            cambio();
        }

        // Abrir / cerrar: clic en el campo (fuera de las ✕) o en el botón
        $('.pe-mc-ctl', raiz).addEventListener('click', e => {
            if (e.target.closest('button[data-quitar]')) return;
            if (estaAbierto()) cerrar(true); else abrir();
        });
        tags.addEventListener('click', e => {            // ✕ de una etiqueta: quita sin abrir la lista
            const b = e.target.closest('button[data-quitar]');
            if (!b) return;
            st.rs = st.rs.filter((x, i) => i !== Number(b.dataset.quitar));
            cambio();
            btn.focus();
        });
        panel.addEventListener('click', e => {
            const li = e.target.closest('.pe-mc-op');
            if (li) { activa = Number(li.dataset.i); alternar(visibles[activa]); q.focus(); return; }
            const acc = e.target.closest('button[data-mc]');
            if (!acc) return;
            st.rs = acc.dataset.mc === 'todas' ? st.rs.concat(visibles.filter(v => !st.rs.includes(v))) : [];
            cambio();
            q.focus();
        });
        // El foco no sale del campo al hacer clic dentro (si no, focusout cerraría el panel)
        panel.addEventListener('mousedown', e => { if (!e.target.closest('input')) e.preventDefault(); });
        $('.pe-mc-ctl', raiz).addEventListener('mousedown', e => { if (!e.target.closest('button')) e.preventDefault(); });
        q.addEventListener('input', () => { activa = -1; pintarLista(); });
        q.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!visibles.length) return;
                activa = e.key === 'ArrowDown' ? (activa + 1) % visibles.length : (activa <= 0 ? visibles.length - 1 : activa - 1);
                pintarLista();
            } else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || (e.key === ' ' && activa >= 0)) {
                if (activa >= 0 && visibles[activa]) { e.preventDefault(); alternar(visibles[activa]); }
                else if (e.key === 'Enter') e.preventDefault();
            }
        });
        raiz.addEventListener('keydown', e => {
            if (e.key === 'Escape' && estaAbierto()) { e.stopPropagation(); cerrar(true); }   // Esc cierra la lista, no el modal
            else if (e.key === 'ArrowDown' && e.target === btn && !estaAbierto()) { e.preventDefault(); abrir(); }
        });
        raiz.addEventListener('focusout', e => { if (!raiz.contains(e.relatedTarget)) cerrar(false); });   // Tab fuera del campo
        document.addEventListener('mousedown', e => { if (estaAbierto() && !raiz.contains(e.target)) cerrar(false); });

        return {
            pintar(lista_) {
                todas = conElegidos(lista_, st.rs).slice().sort((a, b) => a.localeCompare(b));
                cerrar(false);
                pintarCampo();
            },
            cerrar: () => cerrar(false),
        };
    }
    const MC = fondo ? crearMultiCheck($('#mf-rs')) : null;

    // Meses del select "Mes" en el idioma de la página (<html lang>): no hace falta traducirlos
    if (fondo) {
        const nombreMes = new Intl.DateTimeFormat(document.documentElement.lang || 'es', { month: 'long' });
        $('#mf-mes').innerHTML = Array.from({ length: 12 }, (x, i) => {
            const t = nombreMes.format(new Date(2026, i, 1));
            return `<option value="${i + 1}">${esc(t.charAt(0).toUpperCase() + t.slice(1))}</option>`;
        }).join('');
    }

    // ── 10. Conteo en vivo, aplicar, abrir y cerrar ───────────────────────────
    // Parámetros de la URL actual sin los del modal, la página ni el área (el área va aparte).
    function paramsBase() {
        const p = new URLSearchParams(window.location.search);
        MF_CLAVES.concat(['page', 'area', 'fecha_desde', 'fecha_hasta', 'semana']).forEach(k => p.delete(k));
        return p;
    }
    function paramsModal(p) {
        const per = periodo();
        if (per) { 
            p.set('fecha_desde', per.desde); 
            p.set('fecha_hasta', per.hasta); 
        }
        if (st.subarea) p.set('subarea', st.subarea);
        st.eq.forEach(v => p.append('eq', v));
        st.fa.forEach(v => p.append('fa', v));
        
        if (st.tipo) p.set('tipo', st.tipo);
        st.rs.forEach(v => p.append('rs', v));
        
        if (st.atendio) p.set('atendio', st.atendio);
        if (st.dmin !== '') p.set('dmin', st.dmin);
        if (st.dmax !== '') p.set('dmax', st.dmax);
        if (st.foto) p.set('foto', '1');
        if (st.com) p.set('com', '1');
        return p;
    }

    let tConteo = null;
    let nConteo = 0;
    function contar() {
        const btn = $('#mf-aplicar');
        clearTimeout(tConteo);
        if (invalido()) { 
            btn.textContent = T.verParos || 'Ver paros'; 
            return; 
        }
        tConteo = setTimeout(() => {
            const p = paramsModal(paramsBase());
            if (st.area) p.set('area_id', st.area);
            
            const yo = ++nConteo;
            fetch(PE.dataset.urlConteo + '?' + p.toString(), { headers: { 'X-Requested-With': 'fetch' } })
                .then(r => r.ok ? r.json() : Promise.reject(r))
                .then(d => {
                    if (yo !== nConteo) return;                  // llegó una respuesta vieja
                    btn.textContent = d.n === 1 ? (T.verUnParo || 'Ver 1 paro') : fmt(T.verNParos || 'Ver {n} paros', { n: d.n });
                })
                .catch(() => { if (yo === nConteo) btn.textContent = T.verParos || 'Ver paros'; });
        }, 250);
    }

    function aplicar() {
        if (!st || invalido()) return;
        
        const p  = paramsModal(paramsBase());
        let ruta = PE.dataset.urlLista;
        if (MF.bloqueada) ruta = PE.dataset.urlArea.replace(/\/0\/$/, `/${st.area}/`);   // dentro de un área: se queda en ella
        else if (st.area) p.set('area', st.area);                                         // Todos los paros: filtra sin salir
        window.location.href = ruta + (p.toString() ? '?' + p.toString() : '');
    }

    // Foco atrapado dentro del modal
    const enfocables = () => $$('button:not([disabled]), select, input, a[href], [tabindex]:not([tabindex="-1"])', fondo)
        .filter(el => el.offsetParent !== null);
    let abridor = null;

    function abrirModal() {
        cerrarAbierto();
        abridor = document.activeElement;
        st = leerURL();
        $('#mf-aplicar').textContent = T.verParos || 'Ver paros';
        fondo.hidden = false;
        document.body.style.overflow = 'hidden';
        pintarModal();
        ponerFechas();
        $('#mf-modo [aria-checked="true"]').focus();
    }
    function cerrarModal() {
        if (fondo.hidden) return;
        clearTimeout(tConteo); 
        nConteo++;
        fondo.hidden = true;
        document.body.style.overflow = '';
        st = null;
        if (abridor && abridor.focus) abridor.focus();
    }

    if (fondo) {
        $('#pe-mf-btn').addEventListener('click',   abrirModal);
        $('#pe-mf-x').addEventListener('click',     cerrarModal);
        $('#mf-cancelar').addEventListener('click', cerrarModal);
        $('#mf-aplicar').addEventListener('click',  aplicar);
        // clic en el fondo oscuro
        fondo.addEventListener('mousedown', e => { 
            if (e.target === fondo) cerrarModal(); 
        });   
        // date_picker.js cierra su calendario en su propio keydown, antes de que el Esc llegue aquí:
        // se anota en fase de captura si había uno abierto, para no cerrar también el modal.
        let calAbiertoAlEsc = false;
        fondo.addEventListener('keydown', e => {
            if (e.key === 'Escape') calAbiertoAlEsc = !!$('.pe-mf .dp-popover.dp-abierto');
        }, true);
        fondo.addEventListener('keydown', e => {
            if (e.key === 'Escape') { 
                if (calAbiertoAlEsc) return;                           // ese Esc era para el calendario
                e.preventDefault(); 
                cerrarModal(); 
                return; 
            }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { 
                e.preventDefault(); 
                aplicar(); 
                return; 
            }
            if (e.key !== 'Tab') return;
            
            const els = enfocables();
            if (!els.length) return;
            
            const i = els.indexOf(document.activeElement);
            if (e.shiftKey && i <= 0) { 
                e.preventDefault(); 
                els[els.length - 1].focus(); 
            }
            else if (!e.shiftKey && i === els.length - 1) { 
                e.preventDefault(); 
                els[0].focus(); 
            }
        });
    }

    // ── 11. Teclado y clics fuera ─────────────────────────────────────────────
    document.addEventListener('keydown', e => {
        if (!abierto) return;
        if (e.key === 'Escape') { 
            e.preventDefault(); 
            cerrarAbierto(true); 
        }
        else if (e.key === 'Tab' && !abierto.dialogo) cerrarAbierto();
    });
    document.addEventListener('click', e => {
        if (abierto && !abierto.raiz.some(el => el.contains(e.target))) cerrarAbierto();
    });

    
    // ── 12. Selección de varios paros ─────────────────────────────────────────
    // "Seleccionar" pone la tabla en modo selección: casilla por fila y la barra de acciones en lugar
    // de "Registro de paros". La selección vive solo en memoria: cambiar de página, filtro o búsqueda
    // recarga la página y se pierde. Con "todo el periodo" (≤ 100 paros) no se juntan ids: las
    // acciones mandarán los filtros de la URL.
    const selBtn    = $('#pe-sel-btn');
    const selBarra  = $('#pe-sel-barra');
    const tablaHead = $('.pe-tabla-head');
    const selTodos  = $('#pe-sel-todos');
    const selTxt    = $('#pe-sel-txt');
    const selLink   = $('#pe-sel-todo');
    const selAcc    = $$('#pe-sel-acciones button');
    const TOTAL     = selBarra ? Number(selBarra.dataset.total) || 0 : 0;
    const sel       = { ids: new Set(), todoPeriodo: false, ultimo: null };   // ultimo: índice del último clic (Shift)
    const filasSel  = () => $$('tbody tr[data-id]', tabla);

    function pintarSeleccion() {
        const filas = filasSel();
        let marcadas = 0;
        filas.forEach(tr => {
            const si = sel.todoPeriodo || sel.ids.has(tr.dataset.id);
            if (si) marcadas++;
            tr.classList.toggle('pe-fila-sel', si);

            const caja = $('.pe-sel-caja', tr);
            if (caja) caja.setAttribute('aria-checked', si ? 'true' : 'false');
        });
        if (selTodos) selTodos.setAttribute('aria-checked', !marcadas ? 'false' : marcadas === filas.length ? 'true' : 'mixed');

        const n = sel.todoPeriodo ? TOTAL : sel.ids.size;
        if (sel.todoPeriodo)  selTxt.textContent = fmt(T.selTodoPeriodo || 'Los {n} paros del periodo seleccionados', { n });
        else if (n === 0)     selTxt.textContent = T.selNinguno || 'Marca los paros que quieras cambiar';
        else if (n === 1)     selTxt.textContent = T.selUno || '1 paro seleccionado';
        else                  selTxt.textContent = fmt(T.selN || '{n} paros seleccionados', { n });

        // "Seleccionar los N del periodo" aparece cuando toda la página está marcada
        if (selLink) {
            selLink.hidden = !(sel.todoPeriodo || (filas.length && marcadas === filas.length));
            selLink.textContent = sel.todoPeriodo ? (T.selSoloPagina || 'Seleccionar solo esta página')
                                                  : fmt(T.selTodosPeriodo || 'Seleccionar los {n} del periodo', { n: TOTAL });
        }
        selAcc.forEach(b => { b.disabled = n === 0; });          // con 0 marcados las acciones quedan atenuadas
    }

    function entrarSeleccion() {
        cerrarAbierto();
        PE.classList.add('pe-modo-sel');
        tablaHead.hidden = true;
        selBarra.hidden  = false;
        pintarSeleccion();
        (selTodos || $('#pe-sel-salir')).focus();
    }

    function salirSeleccion() {
        cerrarAbierto();
        sel.ids.clear();
        sel.todoPeriodo = false;
        sel.ultimo      = null;
        PE.classList.remove('pe-modo-sel');
        filasSel().forEach(tr => tr.classList.remove('pe-fila-sel'));
        selBarra.hidden  = true;
        tablaHead.hidden = false;
        selBtn.focus();
    }

    // Marca o desmarca una fila; con Shift, todo el rango desde el último clic queda igual que esta fila.
    function marcarFila(tr, conShift) {
        const filas = filasSel();
        const i     = filas.indexOf(tr);
        if (sel.todoPeriodo) {                          // quitar una fila de "todo el periodo" deja la página sin esa fila
            sel.todoPeriodo = false;
            filas.forEach(f => sel.ids.add(f.dataset.id));
        }
        const marcar = !sel.ids.has(tr.dataset.id);
        const rango  = conShift && sel.ultimo !== null
            ? filas.slice(Math.min(sel.ultimo, i), Math.max(sel.ultimo, i) + 1)
            : [tr];
        rango.forEach(f => { 
            if (marcar) sel.ids.add(f.dataset.id); 
            else sel.ids.delete(f.dataset.id); 
        });
        sel.ultimo = i;
        pintarSeleccion();
    }

    if (selBtn && selBarra && tablaHead) {
        selBtn.addEventListener('click', entrarSeleccion);
        $('#pe-sel-salir').addEventListener('click', salirSeleccion);

        // Casilla del encabezado: si toda la página está marcada la desmarca; si no, la marca entera
        if (selTodos) selTodos.addEventListener('click', () => {
            const filas = filasSel();
            const todas = sel.todoPeriodo || filas.every(f => sel.ids.has(f.dataset.id));
            sel.todoPeriodo = false;
            sel.ultimo      = null;
            filas.forEach(f => { 
                if (todas) sel.ids.delete(f.dataset.id); 
                else sel.ids.add(f.dataset.id); 
            });
            pintarSeleccion();
        });

        // "Seleccionar los N del periodo" ↔ "Seleccionar solo esta página"
        if (selLink) selLink.addEventListener('click', () => {
            sel.todoPeriodo = !sel.todoPeriodo;
            if (!sel.todoPeriodo) {
                sel.ids.clear();
                filasSel().forEach(f => sel.ids.add(f.dataset.id));
            }
            pintarSeleccion();
        });

        // La celda entera de la casilla responde al clic (blanco más grande que la caja de 18 px)
        tabla.addEventListener('click', e => {
            const celda = PE.classList.contains('pe-modo-sel') && e.target.closest('.pe-td-sel');
            if (celda) marcarFila(celda.closest('tr'), e.shiftKey);
        });
        // Shift + clic no debe dejar texto de la tabla seleccionado
        tabla.addEventListener('mousedown', e => {
            if (e.shiftKey && e.target.closest('.pe-td-sel')) e.preventDefault();
        });

        // Esc sin menú ni modal abierto sale del modo selección (si hay uno abierto, §11 o el modal lo cierran)
        document.addEventListener('keydown', e => {
            if (e.key !== 'Escape' || abierto || selBarra.hidden || e.defaultPrevented) return;
            
            const mf    = $('#pe-mf');
            const modal = (mf && !mf.hidden) || $$('.modal-backdrop').some(m => getComputedStyle(m).display !== 'none');
            if (modal) return;
            e.preventDefault();
            salirSeleccion();
        });
    }
    
    // ── 12b. Acciones en grupo: cambiar estatus, exportar y eliminar ──────────
    // Cambiar estatus y eliminar piden confirmación y van en una sola petición (paros_en_grupo).
    // Después se recarga la página para que tabla, KPIs, chips y paginación queden al día; el aviso
    // y los paros que no se pudieron cambiar pasan por sessionStorage y se muestran al cargar.
    const conf      = $('#pe-conf');
    const confOk    = $('#pe-conf-ok');
    const selStBtn  = $('#pe-sel-estatus');
    const selStMenu = $('#pe-sel-st-menu');
    const selStOps  = $$('.pe-sel-st-op', selStMenu || document);
    const AVISO     = 'pe-sel-aviso';
    const nSel      = () => (sel.todoPeriodo ? TOTAL : sel.ids.size);
    const cuenta    = (uno, varios, vals) => fmt(vals.n === 1 ? uno : varios, vals);

    // Lo que recibe el servidor: los ids marcados o, con "todo el periodo", los filtros de la URL
    function destino() {
        const d = { area_id: selBarra.dataset.areaId || '' };
        if (sel.todoPeriodo) {
            d.todo_periodo = true;
            d.filtros      = window.location.search;
        } else {
            d.ids = Array.from(sel.ids).map(Number);
        }
        return d;
    }

    // Confirmación (alertdialog): al borrar el foco empieza en Cancelar; si no, en el botón de aceptar
    let confAccion = null, confAbridor = null;
    function confirmar(op) {
        cerrarAbierto();
        confAccion  = op.alAceptar;
        confAbridor = op.abridor;
        $('#pe-conf-titulo').textContent = op.titulo;
        $('#pe-conf-texto').textContent  = op.texto;
        confOk.textContent = op.ok;
        confOk.disabled    = false;
        confOk.classList.toggle('pe-conf-peligro', !!op.peligro);
        conf.hidden = false;
        document.body.style.overflow = 'hidden';
        (op.peligro ? $('#pe-conf-cancelar') : confOk).focus();
    }
    function cerrarConf() {
        if (conf.hidden) return;
        conf.hidden = true;
        
        const edicion = $('#pe-ed');
        if (!edicion || edicion.hidden) document.body.style.overflow = '';   // si se confirmaba desde el modal de edición, sigue abierto
        confAccion = null;
        if (confAbridor) confAbridor.focus();
    }

    function guardarAviso(aviso) {
        try { 
            sessionStorage.setItem(AVISO, JSON.stringify(aviso)); 
        } catch (e) { /* sin almacenamiento: no hay aviso después de recargar */ }
    }

    // Manda la acción; textoOk(n) arma el aviso de éxito con los paros hechos
    function enviarGrupo(cuerpo, textoOk) {
        confOk.disabled = true;
        fetch(selBarra.dataset.urlGrupo, {
            method: 'POST',
            headers: { 'X-CSRFToken': CSRF, 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.assign(destino(), cuerpo)),
        })
            .then(r => r.json().then(data => ({ r, data })))      // el servidor responde JSON también en 400/403
            .then(({ r, data }) => {
                if (!r.ok || !data.ok) throw new Error(data.error || '');
                guardarAviso({ ok: data.n ? textoOk(data.n) : '', fallidos: data.fallidos || [] });
                window.location.reload();
            })
            .catch(err => {
                confOk.disabled = false;
                showToast({ title: T.errorGrupo || 'No se pudo aplicar el cambio', description: (err && err.message) || T.revisaConexion }, 'error');
            });
    }

    // Menú "Cambiar estatus": se abre solo con al menos un paro marcado; elegir pide confirmación
    function abrirSelEstatus() {
        const estaba = !selStMenu.hidden;
        cerrarAbierto();
        if (estaba || !nSel()) return;
        $('#pe-sel-st-titulo').textContent = cuenta(T.selStTituloUno || 'Cambiar 1 paro a', T.selStTituloN || 'Cambiar {n} paros a', { n: nSel() });
        colocar(selStMenu, selStBtn);
        selStBtn.setAttribute('aria-expanded', 'true');
        abierto = {
            raiz: [selStBtn, selStMenu],
            cerrar: (volverFoco) => {
                selStMenu.hidden = true;
                selStBtn.setAttribute('aria-expanded', 'false');
                if (volverFoco) selStBtn.focus();
            },
        };
        selStOps[0].focus();
    }

    function elegirSelEstatus(op) {
        const nuevo = op.dataset.estatus;
        const vals  = { n: nSel(), estatus: ETQ[nuevo] };
        confirmar({
            abridor:   selStBtn,
            titulo:    cuenta(T.confEstatusUno || '¿Cambiar 1 paro a {estatus}?', T.confEstatusN || '¿Cambiar {n} paros a {estatus}?', vals),
            texto:     T.confEstatusTexto || 'Cada cambio queda registrado en la bitácora del paro.',
            ok:        fmt(T.confEstatusOk || 'Cambiar a {estatus}', vals),
            alAceptar: () => enviarGrupo({ accion: 'estatus', estatus: nuevo },
                n => cuenta(T.toastEstatusUno || '1 paro cambiado a {estatus}', T.toastEstatusN || '{n} paros cambiados a {estatus}', { n, estatus: ETQ[nuevo] })),
        });
    }

    // Exportar: el Excel de siempre, solo con los marcados (o todo el periodo) y sin las columnas ocultas
    function exportarSel() {
        const n = nSel();
        if (!n) return;
        const url = new URL(selBarra.dataset.urlExportar, window.location.origin);
        url.searchParams.delete('page');
        if (!sel.todoPeriodo) url.searchParams.set('ids', Array.from(sel.ids).join(','));
        if (ocultas.length) url.searchParams.set('ocultar', ocultas.join(','));
        window.location.href = url.pathname + url.search;
        showToast(cuenta(T.toastExportUno || 'Descargando 1 paro en Excel', T.toastExportN || 'Descargando {n} paros en Excel', { n }));
    }

    function eliminarSel() {
        const n = nSel();
        if (!n) return;
        confirmar({
            abridor:   $('#pe-sel-eliminar'),
            peligro:   true,
            titulo:    cuenta(T.confElimUno || '¿Eliminar 1 paro?', T.confElimN || '¿Eliminar {n} paros?', { n }),
            texto:     T.confElimTexto || 'Se borran junto con sus fotos y comentarios, y dejan de contar en los indicadores. Esta acción no se puede deshacer.',
            ok:        cuenta(T.confElimOkUno || 'Eliminar 1 paro', T.confElimOkN || 'Eliminar {n} paros', { n }),
            alAceptar: () => enviarGrupo({ accion: 'eliminar' },
                k => cuenta(T.toastElimUno || '1 paro eliminado', T.toastElimN || '{n} paros eliminados', { n: k })),
        });
    }

    if (selBarra && conf) {
        if (selStBtn && selStMenu) {
            selStBtn.addEventListener('click', abrirSelEstatus);
            selStOps.forEach(op => op.addEventListener('click', () => elegirSelEstatus(op)));
            selStMenu.addEventListener('keydown', e => moverEnLista(e, selStOps));
        }
        const btnExp = $('#pe-sel-exportar');
        if (btnExp) btnExp.addEventListener('click', exportarSel);
        const btnElim = $('#pe-sel-eliminar');
        if (btnElim) btnElim.addEventListener('click', eliminarSel);

        $('#pe-conf-cancelar').addEventListener('click', cerrarConf);
        confOk.addEventListener('click', () => { 
            if (confAccion && !confOk.disabled) confAccion(); 
        });
        conf.addEventListener('mousedown', e => { 
            if (e.target === conf) cerrarConf(); 
        });
        // Esc cancela (y no llega a §12, que saldría del modo selección); Tab se queda dentro
        conf.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                cerrarConf();
                return;
            }
            if (e.key !== 'Tab') return;
            const els = $$('button:not(:disabled)', conf);
            const i   = els.indexOf(document.activeElement);
            if (e.shiftKey && i <= 0) {
                e.preventDefault();
                els[els.length - 1].focus();
            } else if (!e.shiftKey && i === els.length - 1) {
                e.preventDefault();
                els[0].focus();
            }
        });

        // Al cargar: aviso de la última acción en grupo; los paros que fallaron y siguen en la página quedan marcados
        let aviso = null;
        try {
            aviso = JSON.parse(sessionStorage.getItem(AVISO));
            sessionStorage.removeItem(AVISO);
        } catch (e) { 
            aviso = null; 
        }
        if (aviso) {
            if (aviso.ok) showToast(aviso.ok);
            const fallidos = Array.isArray(aviso.fallidos) ? aviso.fallidos.map(String) : [];
            if (fallidos.length) {
                showToast({ title: cuenta(T.toastFallidosUno || '1 paro no se pudo actualizar', T.toastFallidosN || '{n} paros no se pudieron actualizar', { n: fallidos.length }),
                            description: T.toastFallidosTexto || '' }, 'error');
                const enPagina = filasSel().filter(tr => fallidos.includes(tr.dataset.id));
                if (enPagina.length) {
                    entrarSeleccion();
                    enPagina.forEach(tr => sel.ids.add(tr.dataset.id));
                    pintarSeleccion();
                }
            }
        }
    }

    
    // ── 12c. Editar responsable, falla y equipo en grupo ──────────────────────
    // Una tarjeta por campo con interruptor (todos apagados al abrir). Al abrir se piden al servidor
    // los valores actuales y el catálogo del área (paros_grupo_resumen); solo se puede si todos los
    // paros son de una misma área. Aplicar pide confirmación y manda solo los campos encendidos.
    const ed        = $('#pe-ed');
    const edAplicar = $('#pe-ed-aplicar');
    const ED_CAMPOS = ['responsable', 'falla', 'equipo'];
    const ED        = {};                // campo → { tarjeta, sw, control, actual, estado, nombre, combo }
    let edAbridor   = null;
    let edPedido    = 0;                 // descarta respuestas de una apertura anterior

    // Combo de una sola opción con buscador (mismas clases que los de "Más filtros").
    // Solo vale lo elegido de la lista: si el texto ya no coincide, el campo queda sin valor.
    function crearCombo(raiz, alCambiar) {
        const input = $('.pe-ms-input', raiz);
        const lista = $('.pe-ms-lista', raiz);
        let opciones = [], visibles = [], activa = -1, elegido = null;

        const abrirLista = () => { 
            lista.hidden = false; 
            input.setAttribute('aria-expanded', 'true'); 
        };
        const cerrarLista = () => {
            lista.hidden = true;
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
            activa = -1;
        };
        function pintarLista() {
            const q = elegido && input.value === elegido.nombre ? '' : normal(input.value.trim());
            visibles = opciones.filter(o => !q || normal(o.nombre).includes(q) || normal(o.sub).includes(q));
            if (activa >= visibles.length) activa = visibles.length - 1;
            lista.innerHTML = visibles.length
                ? visibles.map((o, i) => `<li class="pe-ms-op${i === activa ? ' activa' : ''}" id="${raiz.id}-op-${i}" role="option" data-i="${i}" aria-selected="${elegido && elegido.id === o.id ? 'true' : 'false'}">` +
                                         `<span>${esc(o.nombre)}</span>${o.sub ? `<small class="pe-ed-op-sub">${esc(o.sub)}</small>` : ''}</li>`).join('')
                : `<li class="pe-ms-vacio" role="presentation">${esc(T.sinCoincidencias || 'Sin coincidencias')}</li>`;
            if (activa >= 0) input.setAttribute('aria-activedescendant', `${raiz.id}-op-${activa}`);
            else input.removeAttribute('aria-activedescendant');
            const act = lista.querySelector('.activa');
            if (act) act.scrollIntoView({ block: 'nearest' });
        }
        function elegir(o) {
            elegido     = o;
            input.value = o.nombre;
            cerrarLista();
            alCambiar();
        }

        input.addEventListener('focus', () => { 
            input.select(); 
            pintarLista(); 
            abrirLista(); 
        });
        input.addEventListener('input', () => {
            if (elegido && input.value !== elegido.nombre) { 
                elegido = null; 
                alCambiar(); 
            }
            activa = 0;
            pintarLista();
            abrirLista();
        });
        input.addEventListener('blur', () => setTimeout(() => {
            if (raiz.contains(document.activeElement)) return;
            cerrarLista();
            input.value = elegido ? elegido.nombre : '';       // texto suelto no cuenta
        }, 0));
        input.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (lista.hidden) abrirLista();
                if (!visibles.length) return;
                activa = e.key === 'ArrowDown' ? (activa + 1) % visibles.length : (activa - 1 + visibles.length) % visibles.length;
                pintarLista();
            } else if (e.key === 'Enter') {
                if (!lista.hidden && visibles[activa]) { 
                    e.preventDefault(); 
                    elegir(visibles[activa]); 
                }
            } else if (e.key === 'Escape' && !lista.hidden) {
                e.stopPropagation();                             // Esc cierra la lista, no el modal
                cerrarLista();
            }
        });
        lista.addEventListener('mousedown', e => e.preventDefault());   // no quita el foco del input
        lista.addEventListener('click', e => {
            const li = e.target.closest('.pe-ms-op');
            if (li) elegir(visibles[Number(li.dataset.i)]);
        });
        $('.pe-ms-ctl', raiz).addEventListener('click', () => input.focus());

        return {
            pintar(lista_) { 
                opciones = lista_.map(o => Object.assign({ sub: '' }, o)); 
                elegido = null; 
                input.value = ''; 
                cerrarLista(); 
            },
            valor:   () => (elegido ? elegido.id : null),
            texto:   () => (elegido ? elegido.nombre : ''),
            enfocar: () => input.focus(),
        };
    }

    const edActivos = () => ED_CAMPOS.filter(c => ED[c].sw.getAttribute('aria-checked') === 'true');

    // Tarjetas encendidas/apagadas, conteo del pie y Aplicar (apagado sin campos o con un campo sin valor)
    function pintarEd() {
        const activos = edActivos();
        const k = activos.length;
        $('#pe-ed-cuenta').textContent = k === 0 ? (T.edNada || 'Nada por cambiar')
                                       : k === 1 ? (T.edUnCampo || '1 campo por cambiar')
                                       : fmt(T.edNCampos || '{n} campos por cambiar', { n: k });
        ED_CAMPOS.forEach(c => {
            const on = activos.includes(c);
            ED[c].tarjeta.classList.toggle('pe-ed-on', on);
            ED[c].control.hidden   = !on;
            ED[c].estado.textContent = on ? (T.edSeCambia || 'Se cambia') : (T.edSinCambio || 'Sin cambio');
        });
        edAplicar.disabled = ed.dataset.listo !== '1' || !k || activos.some(c => ED[c].combo.valor() === null);
    }

    // "Actual": el valor si todos coinciden; si no, cuántos distintos hay
    function textoActual(campo, valores) {
        let txt;
        if (valores.length === 1) {
            const v = valores[0][0] || '—';
            txt = campo === 'responsable' ? fmt(T.edEnTodos || '{valor} en todos', { valor: v }) : v;
        } else {
            const plantilla = { 
                responsable: T.edAreasDistintas   || '{n} áreas distintas',
                falla:       T.edFallasDistintas  || '{n} fallas distintas',
                equipo:      T.edEquiposDistintos || '{n} equipos distintos' 
            }[campo];
            txt = fmt(plantilla, { n: valores.length });
        }
        return fmt(T.edActual || 'Actual: {valor}', { valor: txt });
    }

    // Mensaje en lugar de las tarjetas (cargando, varias áreas o error); vacío = se ven las tarjetas
    function edMensaje(txt) {
        const aviso  = $('#pe-ed-aviso');
        aviso.textContent = txt;
        aviso.hidden = !txt;
        $('#pe-ed-tarjetas').hidden = !!txt;
    }

    function abrirEd() {
        const n = nSel();
        if (!n) return;
        cerrarAbierto();
        edAbridor = $('#pe-sel-editar');
        $('#pe-ed-titulo').textContent = cuenta(T.edTituloUno || 'Editar 1 paro', T.edTituloN || 'Editar {n} paros', { n });
        edAplicar.textContent = cuenta(T.edAplicarUno || 'Aplicar a 1 paro', T.edAplicarN || 'Aplicar a {n} paros', { n });
        ED_CAMPOS.forEach(c => {
            ED[c].sw.setAttribute('aria-checked', 'false');
            ED[c].combo.pintar([]);
            ED[c].actual.textContent = '';
        });
        ed.dataset.listo = '';
        edMensaje(T.edCargando || 'Cargando los paros marcados…');
        ed.hidden = false;
        document.body.style.overflow = 'hidden';
        pintarEd();
        $('#pe-ed-x').focus();

        const pedido = ++edPedido;
        fetch(selBarra.dataset.urlResumen, {
            method: 'POST',
            headers: { 'X-CSRFToken': CSRF, 'Content-Type': 'application/json' },
            body: JSON.stringify(destino()),
        })
            .then(r => r.json().then(data => ({ r, data })))
            .then(({ r, data }) => {
                if (pedido !== edPedido || ed.hidden) return;
                if (!r.ok || !data.ok) throw new Error(data.error || '');
                if (data.varias_areas) {
                    edMensaje(T.edVariasAreas || 'Los paros marcados son de varias áreas. Para editarlos juntos, filtra la lista por una sola área.');
                    return;
                }
                ED_CAMPOS.forEach(c => {
                    ED[c].actual.textContent = textoActual(c, data.actual[c] || []);
                    ED[c].combo.pintar(data.opciones[c] || []);
                });
                ed.dataset.listo = '1';
                edMensaje('');
                pintarEd();
                ED.responsable.sw.focus();
            })
            .catch(err => {
                if (pedido === edPedido && !ed.hidden) edMensaje((err && err.message) || T.revisaConexion || 'Revisa tu conexión e inténtalo de nuevo');
            });
    }

    function cerrarEd() {
        if (ed.hidden) return;
        ed.hidden = true;
        edPedido++;
        document.body.style.overflow = '';
        if (edAbridor) edAbridor.focus();
    }

    function aplicarEd() {
        const activos = edActivos();
        if (edAplicar.disabled || !activos.length) return;
        const campos = {};
        activos.forEach(c => { campos[c] = ED[c].combo.valor(); });
        const n = nSel();
        confirmar({
            abridor:   edAplicar,
            titulo:    cuenta(T.edConfUno || '¿Aplicar los cambios a 1 paro?', T.edConfN || '¿Aplicar los cambios a {n} paros?', { n }),
            texto:     activos.map(c => `${ED[c].nombre}: ${ED[c].combo.texto()}`).join(' · ') + '. ' + (T.edConfTexto || 'El estatus de los paros no cambia.'),
            ok:        edAplicar.textContent,
            alAceptar: () => enviarGrupo({ accion: 'editar', campos },
                k => cuenta(T.toastEdUno || '1 paro actualizado', T.toastEdN || '{n} paros actualizados', { n: k })),
        });
    }

    const btnEd = $('#pe-sel-editar');
    if (selBarra && conf && ed && btnEd) {
        ED_CAMPOS.forEach(c => {
            const tarjeta = $(`.pe-ed-tarjeta[data-campo="${c}"]`, ed);
            ED[c] = {
                tarjeta,
                sw:      $('.pe-ed-cab', tarjeta),
                control: $('.pe-ed-control', tarjeta),
                actual:  $('.pe-ed-actual', tarjeta),
                estado:  $('.pe-ed-estado', tarjeta),
                nombre:  $('.pe-ed-nombre', tarjeta).textContent.trim(),
                combo:   crearCombo($('.pe-ms', tarjeta), pintarEd),
            };
            // Encender un campo muestra su selector y le da el foco; apagarlo lo deja fuera del cambio
            ED[c].sw.addEventListener('click', () => {
                const on = ED[c].sw.getAttribute('aria-checked') !== 'true';
                ED[c].sw.setAttribute('aria-checked', on ? 'true' : 'false');
                pintarEd();
                if (on) ED[c].combo.enfocar();
            });
        });
        btnEd.addEventListener('click', abrirEd);
        $('#pe-ed-x').addEventListener('click', cerrarEd);
        $('#pe-ed-cancelar').addEventListener('click', cerrarEd);
        edAplicar.addEventListener('click', aplicarEd);
        ed.addEventListener('mousedown', e => { 
            if (e.target === ed) cerrarEd(); 
        });
        // Esc cierra el modal (si hay una lista abierta, el combo la cierra primero); Tab se queda dentro
        ed.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                cerrarEd();
                return;
            }
            if (e.key !== 'Tab') return;
            const els = $$('button:not(:disabled), input', ed).filter(el => el.offsetParent !== null);
            if (!els.length) return;
            const i = els.indexOf(document.activeElement);
            if (e.shiftKey && i <= 0) {
                e.preventDefault();
                els[els.length - 1].focus();
            } else if (!e.shiftKey && i === els.length - 1) {
                e.preventDefault();
                els[0].focus();
            }
        });
    }
})();
