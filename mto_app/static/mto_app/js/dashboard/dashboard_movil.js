/* dashboard_movil.js — Vista de celular (≤1023px) del Dashboard del plan de
   mantenimiento. Los datos vienen del servidor (#dsm-datos, la misma lógica que
   escritorio); las vencidas se piden por bloques a la misma vista (?vencidas=1).
   Depende de: #dsm-datos (JSON), DSM_I18N, DASHBOARD_CONFIG + Chart.js (descargar),
   abrirModalConAnimacion / cerrarModalConAnimacion y showToast.

   dashboard_movil.js
   ├── 1. Arranque ─────────────────────── sin #dsm-movil o #dsm-datos en la página, no hace nada
   │
   ├── 2. Datos y configuración ────────── D, T, num, areaNombre · ALTO de la gráfica · INICIO (5), BLOQUE (20)
   │
   ├── 3. Utilidades ───────────────────── t(clave, vars) · pctTexto(p) · urlSemana(s, a) · el(tag, clase, texto)
   │
   ├── 4. DOM ────────────────────────── gráfica, pestañas, lista de la semana, vencidas y hoja de áreas
   │
   ├── 5. Estado ─────────────────────── modo de la gráfica · filtro / visibles de la semana · vencidas (área,
   │                                       items, total, visibles, iniciada) · disparador de la hoja
   │
   ├── 6. Gráfica de cumplimiento
   │   ├── pintarGrafica() ────────────── columnas 12 semanas / año, meta, eje y scroll a la actual
   │   ├── botón 12 sem. / año
   │   └── window.dsmDescargar() ──────── PNG anual con Chart.js fuera de pantalla
   │
   ├── 7. Pestañas (Semana / Vencidas)
   │   ├── activar(tab, foco) ─────────── ← → para cambiar; Vencidas se pinta la primera vez
   │   └── window.dsmIrVencidas · window.dsmVerSinResponsable
   │
   ├── 8. Lista de la semana
   │   ├── pasaFiltro(li, f) · pintarSemana() · filtrarSemana(f)
   │   └── chips de estado · "Ver las N" (de 20 en 20)
   │
   ├── 9. Vencidas
   │   ├── filaVencida(v) · pintarVencidas() · pedirVencidas() · iniciarVencidas()
   │   └── "Ver las N" (pide más si faltan) · chips de área
   │
   ├── 10. Hoja de áreas
   │   ├── window.dsmAbrirAreas(e) · cerrarAreas()
   │   └── clic en el fondo · Escape · animationend
   │
   └── 11. Inicio ───────────────────────── pintarGrafica() · pintarSemana() si hay filas */

(function () {
    // ── 1. Arranque ─────────────────────────────────────────────────────────
    const raiz   = document.getElementById('dsm-movil');
    const fuente = document.getElementById('dsm-datos');
    if (!raiz || !fuente) return;

    // ── 2. Datos y configuración ────────────────────────────────────────────
    const D   = JSON.parse(fuente.textContent);
    const T   = window.DSM_I18N || {};
    const num = new Intl.NumberFormat(document.documentElement.lang || 'es');
    const areaNombre = raiz.dataset.areaNombre || '';
    // Alto de la gráfica en px (100 %).
    const ALTO = 170;
    // Listas: filas visibles al inicio y cuántas más con cada "Ver las N".
    const INICIO = 5;
    const BLOQUE = 20;

    // ── 3. Utilidades ───────────────────────────────────────────────────────
    const t = (k, vars) => {
        let s = T[k] || k;
        Object.keys(vars || {}).forEach(v => { 
            s = s.split('{' + v + '}').join(vars[v]); 
        });
        return s;
    };
    const pctTexto = p => (p > 0 && p < 1 ? '<1%' : Math.round(p) + '%');

    function urlSemana(semana, anio) {
        const url = new URL(window.location.href);
        url.searchParams.set('semana', semana);
        url.searchParams.set('anio', anio);
        return url.pathname + url.search;
    }
    function el(tag, clase, texto) {
        const e = document.createElement(tag);
        if (clase) e.className = clase;
        if (texto !== undefined) e.textContent = texto;
        return e;
    }

    // ── 4. DOM ──────────────────────────────────────────────────────────────
    // Gráfica
    const graf    = document.getElementById('dsm-graf');
    const btnModo = document.getElementById('dsm-graf-modo');
    // Pestañas
    const tabs = [document.getElementById('dsm-tab-semana'), document.getElementById('dsm-tab-vencidas')];
    // Lista de la semana
    const filasSemana = Array.from(document.querySelectorAll('#dsm-semana-lista > li'));
    const btnSemana = document.getElementById('dsm-semana-mas');
    // Vencidas
    const listaV = document.getElementById('dsm-vencidas-lista');
    const btnV   = document.getElementById('dsm-vencidas-mas');
    // Hoja de áreas
    const hoja = document.getElementById('dsm-sheet-areas');

    // ── 5. Estado ───────────────────────────────────────────────────────────
    let modo = '12';                                   // gráfica: '12' semanas o 'anio'
    // lista de la semana
    let filtroSemana = '';
    let visiblesSemana = INICIO;    
    // Vencidas: chip de área, órdenes ya traídas, total, cuántas se ven y si ya se pintó la pestaña
    let vArea      = ''; 
    let vItems     = D.vencidas.slice(); 
    let vTotal     = D.totalVencidas;
    let vVisibles  = INICIO;
    let vIniciada  = false;
    let vPedido    = 0;
    let disparador = null;                             // botón que abrió la hoja de áreas

    // ── 6. Gráfica de cumplimiento (columnas HTML, alto proporcional 0–100 %) ──
    function pintarGrafica() {
        const serie = modo === 'anio' ? D.serieAnio : D.serie12;
        graf.classList.toggle('anio', modo === 'anio');
        graf.replaceChildren();
        if (!serie.length) return;

        const yMeta     = el('span', 'dsm-graf-y meta', D.meta + '%');
        yMeta.style.top = ((100 - D.meta) / 100 * ALTO) + 'px';
        
        const y0        = el('span', 'dsm-graf-y cero', '0%');
        const scroll    = el('div', 'dsm-graf-scroll');
        const plot      = el('div', 'dsm-graf-plot');
        const meta      = el('div', 'dsm-graf-meta');
        meta.style.top  = ((100 - D.meta) / 100 * ALTO - 1) + 'px';
        
        const cols      = el('div', 'dsm-graf-cols');
        const eje       = el('div', 'dsm-graf-eje');
        cols.setAttribute('role', 'group');
        cols.setAttribute('aria-label', t('grafAria', { desde: serie[0].s, hasta: serie[serie.length - 1].s, meta: D.meta }));

        let iActual = serie.findIndex(w => w.s === D.semana && w.a === D.anio);
        const ref = iActual >= 0 ? iActual : serie.length - 1;
        serie.forEach((w, i) => {
            const hay   = w.pct !== null && w.pct > 0;
            const clase = !hay ? 'nada' : (w.pct >= D.meta ? 'ok' : 'bajo');
            const col = el('a', 'dsm-graf-col' + (i === iActual ? ' actual' : ''));
            col.href  = urlSemana(w.s, w.a);
            col.setAttribute('aria-label', t('semanaAria', { s: w.s, a: w.a, pct: w.pct === null ? t('sinDatos') : pctTexto(w.pct) }));
            if (i === iActual) col.setAttribute('aria-current', 'true');
            if (hay) col.append(el('small', clase, pctTexto(w.pct)));
            
            const barra = el('i', clase);
            barra.style.height = (hay ? Math.max(w.pct / 100 * ALTO, 3) : 3) + 'px';
            col.append(barra);
            cols.append(col);
            
            const etiqueta = el('span', i === iActual ? 'actual' : '', (ref - i) % 2 === 0 ? 'S' + w.s : '');
            etiqueta.setAttribute('aria-hidden', 'true');
            eje.append(etiqueta);
        });
        plot.append(meta, cols);
        if (modo === 'anio') {
            // Columnas de 18px + 4px de separación: el área (y la línea de meta) mide todo el año.
            plot.style.width = eje.style.width = (serie.length * 22 - 4) + 'px';
        }
        scroll.append(plot, eje);
        graf.append(yMeta, y0, scroll);

        document.getElementById('dsm-graf-sub').textContent = modo === 'anio'
            ? t('subAnio', { anio: D.anio, area: areaNombre })
            : t('sub12', { area: areaNombre });
        btnModo.textContent = modo === 'anio' ? t('ver12') : t('verAnio');
        btnModo.setAttribute('aria-pressed', modo === 'anio' ? 'true' : 'false');
        if (modo === 'anio' && iActual >= 0) {
            const c = cols.children[iActual];
            scroll.scrollLeft = Math.max(0, c.offsetLeft - scroll.clientWidth / 2);
        }
    }
    btnModo.addEventListener('click', () => { modo = modo === 'anio' ? '12' : 'anio'; pintarGrafica(); });

    // Descargar: la misma gráfica anual que escritorio, dibujada fuera de pantalla.
    window.dsmDescargar = function () {
        const C = window.DASHBOARD_CONFIG || {};
        if (typeof Chart === 'undefined' || !C.semanas) return;
        
        const caja = el('div');
        caja.style.cssText = 'position:fixed; left:-10000px; top:0; width:1200px; height:420px;';
        
        const lienzo = el('canvas');
        lienzo.width = 1200; lienzo.height = 420;
        caja.append(lienzo);
        document.body.append(caja);
        
        const colores = C.valores.map(v => (v >= D.meta ? '#1D9E75' : '#E24B4A'));
        const grafica = new Chart(lienzo, {
            type: 'bar',
            data: { labels: C.semanas, datasets: [{ data: C.valores, backgroundColor: colores, borderRadius: 4 }] },
            options: {
                responsive: false, animation: false, devicePixelRatio: 1,
                plugins: { legend: { display: false } },
                scales: { y: { min: 0, max: 100, ticks: { stepSize: 20, callback: v => v + '%' } } },
            },
        });
        
        const final  = el('canvas');
        final.width  = lienzo.width; 
        final.height = lienzo.height;
        
        const ctx = final.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, final.width, final.height);
        ctx.drawImage(lienzo, 0, 0);
        
        const a = el('a');
        a.download = T.archivo || 'Cumplimiento_Semanas.png';
        a.href = final.toDataURL('image/png');
        a.click();
        grafica.destroy();
        caja.remove();
    };

    // ── 7. Pestañas ─────────────────────────────────────────────────────────
    function activar(tab, foco) {
        tabs.forEach(b => {
            const si = b === tab;
            b.setAttribute('aria-selected', si ? 'true' : 'false');
            b.tabIndex = si ? 0 : -1;
            document.getElementById(b.getAttribute('aria-controls')).hidden = !si;
        });
        if (foco) tab.focus();
        if (tab.id === 'dsm-tab-vencidas') iniciarVencidas();
    }
    tabs.forEach((b, i) => {
        b.addEventListener('click', () => activar(b));
        b.addEventListener('keydown', e => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); activar(tabs[1 - i], true); }
        });
    });
    const irATabs = () => document.getElementById('dsm-tabs').scrollIntoView({ behavior: 'smooth', block: 'start' });
    window.dsmIrVencidas = () => { 
        activar(tabs[1]); 
        irATabs(); 
    };
    window.dsmVerSinResponsable = () => { 
        activar(tabs[0]); 
        filtrarSemana('sin_resp'); 
        irATabs(); 
    };

    // ── 8. Lista de la semana: chips + 5 filas y "Ver las N" de 20 en 20 ────
    const pasaFiltro = (li, f) =>
        !f ? true
        : f === 'pendiente' ? (li.dataset.estado === 'pendiente' || li.dataset.estado === 'sin_registro')
        : f === 'sin_resp' ? li.dataset.sinresp === '1'
        : li.dataset.estado === f;

    function pintarSemana() {
        const ok = filasSemana.filter(li => pasaFiltro(li, filtroSemana));
        filasSemana.forEach(li => { 
            li.hidden = true; 
        });
        ok.slice(0, visiblesSemana).forEach(li => { li.hidden = false; });
        if (btnSemana) {
            btnSemana.hidden = ok.length <= visiblesSemana;
            btnSemana.textContent = t('verSemana', { n: num.format(ok.length) });
        }
    }
    function filtrarSemana(f) {
        filtroSemana = f;
        visiblesSemana = INICIO;
        document.querySelectorAll('#dsm-panel-semana .dsm-chips button').forEach(b => {
            b.setAttribute('aria-pressed', b.dataset.filtro === f ? 'true' : 'false');
        });
        pintarSemana();
    }
    document.querySelectorAll('#dsm-panel-semana .dsm-chips button').forEach(b => {
        b.addEventListener('click', () => filtrarSemana(b.dataset.filtro));
    });
    if (btnSemana) btnSemana.addEventListener('click', () => { visiblesSemana += BLOQUE; pintarSemana(); });

    // ── 9. Vencidas: primer bloque en la página, el resto se pide de 20 en 20 ─
    function filaVencida(v) {
        const li  = el('li');
        const a   = el('a', 'dsm-fila');
        a.href    = v.url;
        
        const txt = el('span', 'dsm-fila-txt');
        txt.append(el('span', 'dsm-codigo', v.codigo), el('span', 'dsm-act', v.actividad),
                   el('span', 'dsm-sub', [v.area, v.frecuencia, 'S' + v.semana, v.fecha].join(' · ')));
        
        const nivel = v.atraso <= 8 ? 'ambar' : (v.atraso <= 26 ? 'rojo' : 'oscuro');
        a.append(txt, el('span', 'dsm-atraso ' + nivel, t('semCorto', { n: v.atraso })));
        li.append(a);
        return li;
    }
    function pintarVencidas() {
        listaV.replaceChildren(...vItems.slice(0, vVisibles).map(filaVencida));
        btnV.hidden = vVisibles >= vTotal;
        btnV.textContent = t('verVencidas', { n: num.format(vTotal) });
    }
    function pedirVencidas() {
        const url = new URL(window.location.href);
        url.searchParams.set('vencidas', '1');
        url.searchParams.set('desde', vItems.length);
        
        if (vArea) {
            url.searchParams.set('varea', vArea);
        } else {
            url.searchParams.delete('varea');
        }
        
        const mio = ++vPedido;
        return fetch(url.toString(), { 
            headers: { 
                'X-Requested-With': 
                'XMLHttpRequest' } 
            }
        )
            .then(r => { if (!r.ok) throw new Error(); return r.json(); })
            .then(data => {
                if (mio !== vPedido) return;   // cambió de chip mientras cargaba
                vTotal = data.total;
                vItems = vItems.concat(data.items);
            });
    }
    function iniciarVencidas() {
        if (vIniciada || !listaV) return;
        vIniciada = true;
        pintarVencidas();
    }
    if (btnV) {
        btnV.addEventListener('click', () => {
            const meta = vVisibles + BLOQUE;
            const listo = () => { 
                vVisibles = meta; 
                pintarVencidas(); 
            };
            if (vItems.length >= Math.min(meta, vTotal)) { 
                listo(); 
                return; 
            }
            btnV.disabled = true;
            pedirVencidas().then(listo)
                .catch(() => { if (typeof showToast === 'function') showToast({ title: t('errorCargarTit'), description: window.TXT_REVISA_CONEXION }, 'error'); })
                .finally(() => { btnV.disabled = false; });
        });
    }
    document.querySelectorAll('#dsm-vencidas-chips button').forEach(b => {
        b.addEventListener('click', () => {
            vArea = b.dataset.area;
            document.querySelectorAll('#dsm-vencidas-chips button').forEach(x => {
                x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
            });
            vItems = []; vVisibles = INICIO;
            if (!vArea) { 
                vItems = D.vencidas.slice(); 
                vTotal = D.totalVencidas; 
                pintarVencidas(); 
                return; 
            }
            listaV.replaceChildren();
            btnV.hidden = true;
            
            const mio = vPedido + 1;
            pedirVencidas().then(() => { if (mio === vPedido) pintarVencidas(); })
                .catch(() => { if (typeof showToast === 'function') showToast({ title: t('errorCargarTit'), description: window.TXT_REVISA_CONEXION }, 'error'); });
        });
    });

    // ── 10. Hoja de áreas ───────────────────────────────────────────────────
    window.dsmAbrirAreas = function (e) {
        disparador = e && e.currentTarget;
        abrirModalConAnimacion(hoja, e);
        
        const actual = hoja.querySelector('[aria-current="true"]') || hoja.querySelector('a');
        if (actual) actual.focus();
    };
    function cerrarAreas() {
        if (hoja.style.display === 'none') return;
        cerrarModalConAnimacion(hoja);
        
        if (disparador) disparador.focus();
    }
    hoja.addEventListener('click', e => { 
        if (e.target === hoja) cerrarAreas(); 
    });
    document.addEventListener('keydown', e => { 
        if (e.key === 'Escape') cerrarAreas(); 
    });
    document.addEventListener('animationend', e => {
        if (e.animationName === 'sheet-movil-in' && e.target.classList.contains('sheet-movil')) e.target.style.animation = 'none';
    });

    // ── 11. Inicio: gráfica y lista de la semana ────────────────────────────
    pintarGrafica();
    if (filasSemana.length) pintarSemana();
})();
