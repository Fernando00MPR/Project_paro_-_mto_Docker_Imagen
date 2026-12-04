/* catalogo_escritorio.js — Catálogos (equipos, fallas, responsables, moldes), vista de escritorio (≥1024px)
 * El catálogo se indica con data-tipo en #ce. El área se elige con el selector "Área" de la barra
 * (.ce-fs-area, uno por panel); moldes tiene un solo panel y no lo lleva.
 * ├── Arranque y configuración (window.CE_CFG.i18n)
 * ├── Utilidades (normalizar texto, localStorage seguro)
 * ├── Áreas: seleccionar (selector "Área"), ?area= en la URL, recordar la última
 * ├── Menús "Importar / Exportar" y "⋯" (uno a la vez; cierran con clic fuera y Esc)
 * ├── Eliminar todos los registros del área (usa #modal-limpiar y confirmarLimpiar de catalogos.js)
 * ├── Filtros del área: buscador + criticidad (si hay) + selectores .ce-fs[data-campo] (FilterSelect, fs:cambio) + contador
 * ├── Paginación en el navegador: 10/25/50 filas (localStorage 'pageSize:<tipo>') y ‹ 1 … 4 5 6 … 9 ›
 * ├── Buscador global (≥2 caracteres, 250 ms) con resultados agrupados por área
 * ├── Eventos
 * └── Inicio
 *
 * Agregar / Editar / Eliminar llaman a las funciones de catalogos.js desde el HTML (sin cambios).
 */
(function () {
    'use strict';

    // ── Arranque y configuración ──
    const raiz = document.getElementById('ce');
    if (!raiz) return;
    const I18N = (window.CE_CFG && window.CE_CFG.i18n) || {};
    // Texto traducido; los {a}, {n}… se reemplazan con "vals"
    const t = (clave, respaldo, vals) => Object.entries(vals || {})
        .reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), I18N[clave] || respaldo);
    const TIPO       = raiz.dataset.tipo || 'equipos';       // equipos | fallas | responsables | moldes
    const CLAVE_AREA = `ce-area-${TIPO}`;
    const CLAVE_TAM  = `pageSize:${TIPO}`;
    const TAMANOS    = [10, 25, 50];

    // ── Utilidades ──
    const normaliza = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const guardar = (k, v) => { 
        try { 
            localStorage.setItem(k, v); 
        } catch (e) { /* sin almacenamiento */ } };
    const leer = k => { 
        try { 
            return localStorage.getItem(k); 
        } catch (e) { return null; } };

    const paneles = Array.from(raiz.querySelectorAll('.ce-panel'));
    const panelDe = id => paneles.find(p => p.dataset.areaId === String(id));
    const gInput  = document.getElementById('ce-global');
    const gLista  = document.getElementById('ce-global-lista');
    let menu = null;          // menú abierto: { boton, lista }
    let gTimer = null;
    let tam = 10;             // filas por página, recordadas en localStorage
    const tamGuardado = parseInt(leer(CLAVE_TAM), 10);
    if (TAMANOS.includes(tamGuardado)) tam = tamGuardado;

    // ── Áreas ──
    function seleccionarArea(id) {
        const panel = panelDe(id);
        if (!panel) return;
        paneles.forEach(p => { p.hidden = p !== panel; });
        cerrarMenu();
        reiniciarFiltros(panel);
        guardar(CLAVE_AREA, String(id));

        // ?area=<id> para compartir/recargar; el selector de idioma regresa a la misma área (con un solo panel no hace falta)
        if (paneles.length > 1) {
            const url = new URL(window.location.href);
            url.searchParams.set('area', id);
            history.replaceState(null, '', url);
            document.querySelectorAll('form.ls input[name="next"]').forEach(i => { i.value = url.pathname + url.search; });
        }
    }

    function nombreArea(id) {
        const el = panelDe(id)?.querySelector('.ce-fs-area .ce-fs-v') || panelDe(id)?.querySelector('.ce-panel-titulo');
        return el ? el.textContent.trim() : '';
    }

    // ── Menús ──
    function abrirMenu(boton) {
        cerrarMenu();
        const lista = boton.nextElementSibling;
        lista.hidden = false;
        boton.setAttribute('aria-expanded', 'true');
        menu = { boton, lista };
        const primera = lista.querySelector('[role="menuitem"]:not([disabled])');
        if (primera) primera.focus();
    }

    function cerrarMenu(devolverFoco) {
        if (!menu) return;
        menu.lista.hidden = true;
        menu.boton.setAttribute('aria-expanded', 'false');
        if (devolverFoco) menu.boton.focus();
        menu = null;
    }
    window.ceCerrarMenu = () => cerrarMenu();   // el modal de importar (importar_catalogo.js) cierra el menú al abrirse

    // ── Eliminar todos los registros del área ──
    function limpiarArea(op) {
        const origen = menu ? menu.boton : null;   // el modal "crece" desde el botón ⋯ (visible)
        cerrarMenu();
        confirmarLimpiar({ currentTarget: origen }, op.dataset.areaId, op.dataset.areaNombre, TIPO);   // catalogos.js: acción del form + abre el modal
        document.getElementById('modal-limpiar-msg').textContent = op.dataset.confirm;
        const boton = document.querySelector('#form-limpiar button[type="submit"]');
        if (boton) boton.textContent = op.dataset.boton;
    }

    // ── Filtros del área ──
    // Selectores de filtro (FilterSelect, uno por cada .ce-fs): reflejan el valor elegido en la lista (✓)
    // y en el botón (nombre, conteo y resaltado). data-campo dice qué dato de la fila filtran (sub, tipo, origen…).
    function pintarSelectores(panel) {
        panel.querySelectorAll('.ce-fs[data-campo]').forEach(fs => {
            const valor = fs.querySelector('.ce-filtro').value;
            const ops = Array.from(fs.querySelectorAll('.fs-op'));
            const op = ops.find(o => o.dataset.value === valor) || ops[0];
            ops.forEach(o => o.setAttribute('aria-selected', o === op ? 'true' : 'false'));
            const nombre = op.querySelector('.fs-nombre').textContent.trim();
            fs.querySelector('.ce-fs-v').textContent = nombre;
            fs.querySelector('.ce-fs-n').textContent = op.dataset.n;
            fs.querySelector('.fs-btn').setAttribute('aria-label', `${fs.querySelector('.ce-fs-l').textContent.trim()}: ${nombre}`);
            fs.classList.toggle('ce-fs-activo', !!valor);
        });
    }

    function marcarPill(panel, valor) {
        panel.querySelectorAll('.ce-pills [role="radio"]').forEach(b => {
            b.setAttribute('aria-checked', b.dataset.crit === valor ? 'true' : 'false');
        });
    }

    // Aplica buscador + criticidad + selectores y muestra solo la página actual.
    // Sin "mantenerPagina" (cambió un filtro, el tamaño o el área) vuelve a la página 1.
    function filtrar(panel, mantenerPagina) {
        const filas = Array.from(panel.querySelectorAll('.ce-fila'));
        if (!filas.length) return;
        const q    = normaliza(panel.querySelector('.ce-q')?.value);
        const crit = panel.querySelector('.ce-pills [aria-checked="true"]')?.dataset.crit || '';
        // [campo, valor] de cada selector con algo elegido; p. ej. ['sub', 'Pintura'] compara con data-sub de la fila
        const elegidos = Array.from(panel.querySelectorAll('.ce-fs[data-campo]'), fs => [fs.dataset.campo, fs.querySelector('.ce-filtro').value])
            .filter(([, v]) => v);
        pintarSelectores(panel);
        const coinciden = filas.filter(f => (!q || normaliza(f.dataset.busqueda).includes(q))
                                         && (!crit || f.dataset.crit === crit)
                                         && elegidos.every(([campo, v]) => f.dataset[campo] === v));

        const paginas = Math.max(1, Math.ceil(coinciden.length / tam));
        const pagina  = mantenerPagina ? Math.min(Math.max(+panel.dataset.pagina || 1, 1), paginas) : 1;
        panel.dataset.pagina = pagina;
        const ini = (pagina - 1) * tam;
        const enVista = new Set(coinciden.slice(ini, ini + tam));
        filas.forEach(f => { f.hidden = !enVista.has(f); });

        const sin = panel.querySelector('.ce-sin-coincidencias');
        if (sin) sin.hidden = coinciden.length > 0;
        const contador = panel.querySelector('.ce-contador');
        if (contador) contador.textContent = t('contador', '{x} de {y}', { x: coinciden.length, y: filas.length });
        pintarPaginas(panel, coinciden.length, paginas, pagina, ini, enVista.size);
    }

    function reiniciarFiltros(panel) {
        const q = panel.querySelector('.ce-q');
        if (q) q.value = '';
        panel.querySelectorAll('.ce-filtro').forEach(i => { i.value = ''; });
        marcarPill(panel, '');
        filtrar(panel);
    }

    // ── Paginación (en el navegador) ──
    // Marca 10/25/50 en todas las áreas (el tamaño es uno solo para la página).
    function pintarTam() {
        raiz.querySelectorAll('.ce-tam .pst-op').forEach(o => {
            const on = +o.dataset.value === tam;
            o.setAttribute('aria-checked', String(on));
            o.tabIndex = on ? 0 : -1;
        });
    }

    // Cambia las filas por página, lo recuerda y vuelve a la página 1.
    function ponerTam(n) {
        tam = n;
        guardar(CLAVE_TAM, n);
        pintarTam();
        paneles.forEach(p => filtrar(p));
    }

    function irAPagina(panel, p) {
        panel.dataset.pagina = p;
        filtrar(panel, true);
    }

    function botonPagina(texto, p, clase, etiqueta, deshabilitado) {
        const b = document.createElement('button');
        b.type  = 'button';
        b.className = clase ? `ce-pag-b ${clase}` : 'ce-pag-b';
        b.dataset.p = p;
        b.textContent = texto;
        b.setAttribute('aria-label', etiqueta);
        b.disabled = !!deshabilitado;
        return b;
    }

    // "Mostrando a–b de n" y ‹ 1 … 4 5 6 … 9 › (la primera, la última y las vecinas de la actual)
    function pintarPaginas(panel, n, paginas, pagina, ini, enPagina) {
        const txt = panel.querySelector('.ce-pag-txt');
        const nav = panel.querySelector('.ce-pag');
        if (!txt || !nav) return;
        txt.textContent = n ? t('mostrando', 'Mostrando {a}–{b} de {n}', { a: ini + 1, b: ini + enPagina, n }) : '';
        const nums = [...new Set([1, paginas, pagina - 1, pagina, pagina + 1])]
            .filter(x => x >= 1 && x <= paginas).sort((a, b) => a - b);
        nav.replaceChildren(botonPagina('‹', pagina - 1, 'ant', t('pagAnt', 'Página anterior'), pagina === 1));
        nums.forEach((x, i) => {
            if (i && x - nums[i - 1] > 1) {
                const e = document.createElement('span');
                e.className = 'ce-pag-e';
                e.setAttribute('aria-hidden', 'true');
                e.textContent = '…';
                nav.append(e);
            }
            if (x === pagina) {
                const act = document.createElement('span');
                act.className = 'ce-pag-b act';
                act.setAttribute('aria-current', 'page');
                act.tabIndex = -1;
                act.textContent = x;
                nav.append(act);
            } else {
                nav.append(botonPagina(String(x), x, '', t('pagina', 'Página {n}', { n: x })));
            }
        });
        nav.append(botonPagina('›', pagina + 1, 'sig', t('pagSig', 'Página siguiente'), pagina === paginas));
        nav.hidden = paginas <= 1;
    }

    // ── Buscador global ──
    function buscarGlobal() {
        const texto = gInput.value.trim();
        const q = normaliza(texto);
        if (q.length < 2) { 
            cerrarGlobal(); 
            return; 
        }
        gLista.replaceChildren();
        let total = 0;
        paneles.forEach(panel => {
            const hits = Array.from(panel.querySelectorAll('.ce-fila')).filter(f => normaliza(f.dataset.busqueda).includes(q));
            if (!hits.length) return;
            const grupo = document.createElement('div');
            grupo.className = 'ce-global-grupo';
            grupo.textContent = nombreArea(panel.dataset.areaId);
            gLista.append(grupo);
            hits.forEach(f => {
                const op = document.createElement('button');
                op.type = 'button';
                op.className = 'ce-global-op';
                op.setAttribute('role', 'option');
                op.dataset.areaId = panel.dataset.areaId;
                op.dataset.eqId = f.dataset.id;
                const cod = document.createElement('span');
                cod.className = 'ce-global-cod';
                cod.textContent = f.querySelector('.ce-codigo').textContent.trim();
                const nom = document.createElement('span');
                nom.className = 'ce-global-nom';
                nom.textContent = f.querySelector('.ce-nombre').textContent.trim();
                op.append(cod, nom);
                gLista.append(op);
                total++;
            });
        });
        if (!total) {
            const vacio = document.createElement('p');
            vacio.className = 'ce-global-vacio';
            vacio.textContent = `${t('sinResultados', 'Sin resultados para')} «${texto}»`;
            gLista.append(vacio);
        }
        gLista.hidden = false;
        gInput.setAttribute('aria-expanded', 'true');
    }

    function cerrarGlobal() {
        if (!gLista) return;        // páginas sin buscador global (moldes)
        gLista.hidden = true;
        gInput.setAttribute('aria-expanded', 'false');
    }

    function irAFila(areaId, eqId) {
        cerrarGlobal();
        if (gInput) gInput.value = '';
        seleccionarArea(areaId);
        const panel = panelDe(areaId);
        const filas = Array.from(panel.querySelectorAll('.ce-fila'));
        const fila  = filas.find(f => f.dataset.id === String(eqId));
        if (!fila) return;
        irAPagina(panel, Math.floor(filas.indexOf(fila) / tam) + 1);   // los filtros ya se reiniciaron al cambiar de área
        fila.scrollIntoView({ block: 'center', behavior: 'smooth' });
        fila.classList.remove('ce-fila-resaltada');
        void fila.offsetWidth;                        // reinicia la animación si se repite
        fila.classList.add('ce-fila-resaltada');
    }

    // ── Eventos ──
    document.addEventListener('click', e => {
        // Resultado del buscador global
        const opGlobal = e.target.closest('.ce-global-op');
        if (opGlobal) { 
            irAFila(opGlobal.dataset.areaId, opGlobal.dataset.eqId); 
            return; 
        }
        if (!e.target.closest('.ce-global')) cerrarGlobal();

        // Menús
        const botonMenu = e.target.closest('#ce [data-menu]');
        if (botonMenu) { 
            (menu && menu.boton === botonMenu) ? cerrarMenu() : abrirMenu(botonMenu); 
            return; 
        }
        const opLimpiar = e.target.closest('#ce [data-limpiar]');
        if (opLimpiar) { 
            if (!opLimpiar.disabled) limpiarArea(opLimpiar); 
            return; }
        if (menu && !menu.lista.contains(e.target)) cerrarMenu();

        // Filtros
        const pill = e.target.closest('#ce .ce-pills [role="radio"]');
        if (pill) {
            const panel = pill.closest('.ce-panel');
            marcarPill(panel, pill.dataset.crit);
            filtrar(panel);
            return;
        }
        const limpiarFiltros = e.target.closest('#ce [data-limpiar-filtros]');
        if (limpiarFiltros) {
            const panel = limpiarFiltros.closest('.ce-panel');
            reiniciarFiltros(panel);
            panel.querySelector('.ce-q')?.focus();
            return;
        }

        // Paginación: 10/25/50 y ‹ 1 2 3 ›
        const opTam = e.target.closest('#ce .ce-tam .pst-op');
        if (opTam) { 
            ponerTam(+opTam.dataset.value); 
            return; 
        }
        const botonPag = e.target.closest('#ce .ce-pag button[data-p]');
        if (botonPag && !botonPag.disabled) {
            const nav = botonPag.closest('.ce-pag');
            const flecha = botonPag.classList.contains('ant') ? '.ant' : botonPag.classList.contains('sig') ? '.sig' : null;
            irAPagina(botonPag.closest('.ce-panel'), +botonPag.dataset.p);
            // el foco se queda en la flecha o pasa a la página actual
            const f = (flecha && nav.querySelector(flecha + ':not([disabled])')) || nav.querySelector('.act');
            if (f) f.focus();
        }
        
    });

    raiz.addEventListener('input', e => {
        if (e.target.matches('.ce-q')) filtrar(e.target.closest('.ce-panel'));
    });
    // FilterSelect elegido (filter_select.js ya puso el valor en el input oculto):
    // el selector "Área" cambia de panel; los demás (.ce-fs[data-campo]) filtran filas.
    raiz.addEventListener('fs:cambio', e => {
        const fsArea = e.target.closest('.ce-fs-area');
        if (fsArea) {
            // este selector siempre marca el área de su propio panel (por si se vuelve a él)
            fsArea.querySelector('input[type="hidden"]').value = fsArea.closest('.ce-panel').dataset.areaId;
            seleccionarArea(e.detail.value);
            panelDe(e.detail.value)?.querySelector('.ce-fs-area .fs-btn')?.focus();
            return;
        }
        const panel = e.target.closest('.ce-panel');
        if (panel) filtrar(panel);
    });
    raiz.addEventListener('keydown', e => {
        const op = e.target.closest('.ce-tam .pst-op');
        const d = op && { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!d) return;
        e.preventDefault();
        const ops = Array.from(op.parentElement.querySelectorAll('.pst-op'));
        const sig = ops[(ops.indexOf(op) + d + ops.length) % ops.length];
        ponerTam(+sig.dataset.value);
        sig.focus();
    });
    if (gInput && gLista) {
        gInput.addEventListener('input', () => {
            clearTimeout(gTimer);
            gTimer = setTimeout(buscarGlobal, 250);
        });
        gInput.addEventListener('keydown', e => {
            if (e.key !== 'ArrowDown' && e.key !== 'Enter') return;
            const primera = gLista.hidden ? null : gLista.querySelector('.ce-global-op');
            if (!primera) return;
            e.preventDefault();
            if (e.key === 'Enter') {
                primera.click();
            } else {
                primera.focus();
            }
        });
        gLista.addEventListener('keydown', e => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            const ops = Array.from(gLista.querySelectorAll('.ce-global-op'));
            const i   = ops.indexOf(document.activeElement);
            e.preventDefault();
            if (e.key === 'ArrowUp' && i <= 0) { 
                gInput.focus(); 
                return; 
            }
            ops[Math.min(i + (e.key === 'ArrowDown' ? 1 : -1), ops.length - 1)].focus();
        });
    }

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            if (menu) { 
                cerrarMenu(true);
                return; 
            }
            if (gLista && !gLista.hidden) { 
                cerrarGlobal(); 
                gInput.focus(); 
            }
            return;
        }
        // Flechas dentro del menú abierto
        if (menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            const ops = Array.from(menu.lista.querySelectorAll('[role="menuitem"]:not([disabled])'));
            if (!ops.length) return;
            e.preventDefault();
            const i = ops.indexOf(document.activeElement);
            ops[(i + (e.key === 'ArrowDown' ? 1 : -1) + ops.length) % ops.length].focus();
        }
    });

    // ── Inicio ──
    pintarTam();
    paneles.forEach(p => filtrar(p));
    // Área inicial: la de ?area= (ya la marcó el servidor); si no viene, la última usada; si no, la del servidor
    const conParametro = new URLSearchParams(window.location.search).has('area');
    const ultima = leer(CLAVE_AREA);
    const inicial = (!conParametro && ultima && panelDe(ultima)) ? ultima : raiz.dataset.areaSel;
    if (inicial) seleccionarArea(inicial);
})();
