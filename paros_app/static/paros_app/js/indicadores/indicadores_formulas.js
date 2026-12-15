/* indicadores_formulas.js — Panel «Cómo se calcula» de Indicadores de producción (escritorio, spec 38D-b).
   El HTML llega completo del servidor (_indicadores_formulas.html, con las fichas de
   views/indicadores_formulas.py); aquí solo se abre/cierra y se cambia de ficha o de vista, sin recargar.
   No tiene textos propios: todo lo visible viene traducido en la plantilla.

   indicadores_formulas.js
   ├── 1. Abrir y cerrar ──────── abrir · cerrar (✕, Esc, clic fuera) · el foco entra al panel y vuelve al botón
   ├── 2. Vistas y fichas ─────── verVista (Fórmula / Todas las fórmulas) · mostrarFicha (sin tocar la gráfica)
   └── 3. Cambio de indicador ─── el segmentado recarga la página: si el panel estaba abierto, se vuelve a abrir */
(function () {
    const btn   = document.getElementById('ipf-btn');
    const panel = document.getElementById('ipf-panel');
    if (!btn || !panel) return;                       // sin datos en el periodo: el botón queda deshabilitado

    const CLAVE_ABIERTO = 'ipf-abierto';              // sessionStorage: reabrir tras cambiar de indicador

    // ── 1. Abrir y cerrar ────────────────────────────────────
    function abierto() { 
        return !panel.hidden; 
    }

    function abrir() {
        panel.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('abierto');
        panel.focus();
    }

    function cerrar(devolverFoco) {
        if (!abierto()) return;
        panel.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        btn.classList.remove('abierto');
        if (devolverFoco) btn.focus();
    }

    btn.addEventListener('click', function () { abierto() ? cerrar(true) : abrir(); });
    panel.querySelector('[data-ipf-cerrar]').addEventListener('click', function () { cerrar(true); });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && abierto()) cerrar(true);
    });
    // Clic fuera cierra; el segmentado "Indicador en gráfica" no, porque el panel debe seguir con el nuevo indicador
    document.addEventListener('mousedown', function (e) {
        if (!abierto() || panel.contains(e.target) || btn.contains(e.target) || e.target.closest('.ipe-seg')) return;
        cerrar(false);
    });

    // ── 2. Vistas y fichas ───────────────────────────────────
    const vistas = panel.querySelectorAll('[data-ipf-vista]');
    const tabs   = panel.querySelectorAll('[data-ipf-tab]');

    function verVista(nombre) {
        panel.classList.toggle('ipf-ancho', nombre === 'todas');
        vistas.forEach(function (v) { 
            v.hidden = v.dataset.ipfVista !== nombre; 
        });
        tabs.forEach(function (t) { 
            t.setAttribute('aria-checked', t.dataset.ipfTab === nombre ? 'true' : 'false'); 
        });
    }

    function mostrarFicha(clave) {
        panel.querySelectorAll('.ipf-card').forEach(function (c) { 
            c.hidden = c.dataset.fx !== clave; 
        });
        panel.querySelectorAll('.ipf-mini').forEach(function (m) { 
            m.classList.toggle('activo', m.dataset.ipfIr === clave); 
        });
        panel.setAttribute('aria-labelledby', 'ipf-t-' + clave);
    }

    tabs.forEach(function (t) { t.addEventListener('click', function () { 
        verVista(t.dataset.ipfTab); 
    }); });
    panel.querySelectorAll('[data-ipf-ir]').forEach(function (m) {
        m.addEventListener('click', function () {
            mostrarFicha(m.dataset.ipfIr);
            verVista('ficha');
            panel.focus();
        });
    });

    // ── 3. Cambio de indicador ───────────────────────────────
    // seleccionarIndicador (indicadores_produccion.js) envía el formulario; antes de irse se recuerda si estaba abierto
     document.querySelectorAll('.ipe-seg [role="radio"], .ipe-seg [role="menuitemradio"]').forEach(function (b) {
        b.addEventListener('click', function () {
            try { 
                if (abierto()) sessionStorage.setItem(CLAVE_ABIERTO, '1'); 
            } catch (e) { /* sin almacenamiento */ }
        });
    });
    try {
        if (sessionStorage.getItem(CLAVE_ABIERTO)) {
            sessionStorage.removeItem(CLAVE_ABIERTO);
            abrir();
        }
    } catch (e) { /* sin almacenamiento: el panel queda cerrado */ }
})();
