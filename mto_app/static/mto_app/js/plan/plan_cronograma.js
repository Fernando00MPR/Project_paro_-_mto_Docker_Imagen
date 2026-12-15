/* plan_cronograma.js — Plan de mantenimiento, vista Cronograma (escritorio ≥1024 px, SOLO LECTURA).
   Pinta #pg con el JSON de mto:cronograma_plan (?anio=): tareas activas del área con sus OT del año ISO.
   Desde aquí no se edita nada; Exportar Excel, Nueva tarea y Opciones son los de plan_escritorio.js.
   Textos: window.PG_I18N (plan/lista.html). Datos: #pg data-url, data-anio, data-semana.

   plan_cronograma.js
   ├── 1. Arranque y utilidades ───── T (textos) · fmt · esc · fechas ISO · horas · semana de la URL
   ├── 2. Datos por año ───────────── cargar(anio) con caché · estado de carga y error
   ├── 3. Cálculos memorizados ────── filtros (frecuencia, estatus, búsqueda, semana) · grupos por N° de plan · carga
   ├── 4. Selector de semana ──────── ‹ › · popover del año con globos de OTs · solo resalta y desplaza
   ├── 5. Menús Frecuencia y Estatus ─ listbox con teclado · conteos · uno abierto a la vez
   ├── 5b. Columnas ────────────────── ocultar Código, Rutina, Actividad, Duración o Frecuencia · ancho fijo recalculado · localStorage
   ├── 6. Diagrama ────────────────── columna fija + semanas (meses, S1…S53 clicables = filtro, HOY) · grupos · bloques · carga
   ├── 7. Tarjeta de detalle ──────── clic en un bloque · se coloca junto a él · Esc / ✕ / volver a clic
   │   └── "Abrir registro" ─────────── abrirModal(id, semana, año) de plan_lista.js
   ├── 8. Paginación ──────────────── por tareas · 10 / 25 / 50 recordado en localStorage
   └── 9. Teclado y clics fuera ───── Escape cierra lo de arriba · clic fuera cierra menús y tarjeta */
(function () {
    'use strict';

    // ── 1. Arranque y utilidades ─────────────────────────────────────────────
    const PG = document.getElementById('pg');
    if (!PG) return;

    const T = window.PG_I18N || {};
    const $ = id => document.getElementById(id);
    const LANG    = document.documentElement.lang || 'es';
    const fmt     = (t, o) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (o && k in o ? o[k] : m));
    const esc     = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const num     = new Intl.NumberFormat(LANG, { maximumFractionDigits: 1 });
    const fCorta  = new Intl.DateTimeFormat(LANG, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const fMes    = new Intl.DateTimeFormat(LANG, { month: 'long', timeZone: 'UTC' });
    const fCierre = new Intl.DateTimeFormat(LANG, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const mayus   = s => s.charAt(0).toUpperCase() + s.slice(1);

    // Semanas ISO (fechas en UTC para no depender del huso horario)
    function lunesIso(anio, sem) {
        const e4 = new Date(Date.UTC(anio, 0, 4));
        return new Date(Date.UTC(anio, 0, 4 - ((e4.getUTCDay() + 6) % 7) + (sem - 1) * 7));
    }
    const masDias = (d, n) => new Date(d.getTime() + n * 864e5);
    // Mismo formato que la vista Lista: "9 – 15 nov"; si la semana cruza de mes, "28 sep – 4 oct"
    const fMesCorto = new Intl.DateTimeFormat(LANG, { month: 'short', timeZone: 'UTC' });
    const mesCorto  = d => fMesCorto.format(d).replace('.', '').toLowerCase().slice(0, 3);   // "sep", igual que Django en la Lista
    const diaMes    = d => d.getUTCDate() + ' ' + mesCorto(d);
    const rango = (anio, sem) => {
        const l = lunesIso(anio, sem);
        const d = masDias(l, 6);
        const ini = l.getUTCMonth() === d.getUTCMonth() ? String(l.getUTCDate()) : diaMes(l);
        return ini + ' – ' + diaMes(d);
    };
    const semanasDe = anio => Math.round((lunesIso(anio + 1, 1) - lunesIso(anio, 1)) / 6048e5);
    // Duración: "2 h", "1.5 h" o "45 min"
    const horas = min => (min < 60 && min % 60 ? min + ' min' : num.format(min / 60) + ' h');

    const st = {
        anio:    Number(PG.dataset.anio) || new Date().getFullYear(),
        sem:     Number(PG.dataset.semana) || 1,
        frec:    'all', 
        est:     'all', 
        q:       '', 
        page:    1,
        porPag:  10,
        tarjeta: null,                         // { id, s } del bloque abierto
        fsem:    null,                         // semana filtrada desde el encabezado (?fsem=) o null
    };
    try { 
        const p = Number(localStorage.getItem('pg_porpag')); 
        if ([10, 25, 50].includes(p)) st.porPag = p; 
    } catch (e) { /* sin almacenamiento */ }
    // Filtro por semana guardado en la URL: también es la semana elegida
    const fsemUrl = Number(new URLSearchParams(location.search).get('fsem'));
    if (fsemUrl >= 1 && fsemUrl <= semanasDe(st.anio)) { 
        st.fsem = fsemUrl; 
        st.sem  = fsemUrl; 
    }

    // ── 2. Datos por año ─────────────────────────────────────────────────────
    const cache = {};                          // { anio: datos | Promise }
    function cargar(anio) {
        if (cache[anio] && !(cache[anio] instanceof Promise)) return Promise.resolve(cache[anio]);
        if (cache[anio]) return cache[anio];
        cache[anio] = fetch(PG.dataset.url + '?anio=' + anio, { headers: { 'X-Requested-With': 'fetch' } })
            .then(r => (r.ok ? r.json() : Promise.reject(r)))
            .then(d => { cache[anio] = d; return d; })
            .catch(e => { 
                delete cache[anio]; 
                throw e; 
            });
        return cache[anio];
    }
    const datos = () => (cache[st.anio] instanceof Promise ? null : cache[st.anio]);

    function estado(txt) { 
        $('pg-estado').textContent = txt || ''; 
    }

    function irAnio(anio, sem, alAbrir) {
        st.anio = anio; 
        st.sem = sem; 
        st.page = 1; 
        cerrarTarjeta();
        if (!datos()) {
            if (!PG.classList.contains('pg-sin-tareas')) PG.classList.add('pg-cargando');   // esqueleto (plan_cronograma.css); sin tareas no hay nada que esperar
            estado(T.cargandoAnio); 
            $('pg-fijo').innerHTML = ''; 
            $('pg-grid').innerHTML = '';
        }
        return cargar(anio).then(() => { 
            PG.classList.remove('pg-cargando');    // antes de pintar: el diagrama se mide ya visible
            estado(''); 
            memo = null; 
            pintarTodo(); 
            alAbrir && alAbrir(); })
            .catch(() => {
                PG.classList.remove('pg-cargando');
                estado(T.errorCarga);
                if (typeof window.showToast === 'function') window.showToast({ title: T.errorCarga, description: T.revisa }, 'error');
            });
    }

    // ── 3. Cálculos memorizados (una vez por combinación de filtros) ─────────
    let memo = null;
    const ORDEN_EST = ['done', 'pend', 'miss', 'canc', 'open', 'plan'];
    const normal = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    // N° de plan numérico primero (1, 2, 10), luego el texto
    const clavePlan = p => (/^\d+$/.test(p) ? [0, Number(p), ''] : [1, 0, String(p || '')]);
    const cmpPlan = (a, b) => { 
        const x = clavePlan(a);
        const y = clavePlan(b); 
        return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]); 
    };

    function calc() {
        const d     = datos();
        const clave = [st.anio, st.frec, st.est, st.q, st.fsem].join('|');
        if (memo && memo.clave === clave) return memo;
        
        const q = normal(st.q.trim());
        const coincide = t => !q || [t.codigo, t.equipo, t.rutina, t.actividad].some(v => normal(v).includes(q));
        const base = d.tareas.filter(coincide);

        // Conteos de los menús: cada uno respeta los demás filtros, no el suyo
        const conFrec = base.filter(t => st.frec === 'all' || t.frecuencia === st.frec);
        const cEst = { all: 0 };
        ORDEN_EST.forEach(k => { cEst[k] = 0; });
        conFrec.forEach(t => t.ots.forEach(o => { cEst[o.st]++; cEst.all++; }));
        
        const conEst = base.filter(t => st.est === 'all' || t.ots.some(o => o.st === st.est));
        const cFrec  = { all: conEst.length };
        conEst.forEach(t => { cFrec[t.frecuencia] = (cFrec[t.frecuencia] || 0) + 1; });

        // Tareas visibles con sus OT filtradas, agrupadas por N° de plan (el orden interno es el del modelo)
        // Filtro por semana al final: la tarea necesita una OT (ya filtrada por estatus) en esa semana; no toca los conteos de los menús
        const tareas = conFrec.filter(t => st.est === 'all' || t.ots.some(o => o.st === st.est))
            .map(t => ({ t, ots: st.est === 'all' ? t.ots : t.ots.filter(o => o.st === st.est) }))
            .filter(x => !st.fsem || x.ots.some(o => o.s === st.fsem));
        const planes = [...new Set(tareas.map(x => x.t.plan))].sort(cmpPlan);
        const orden = planes.flatMap(p => tareas.filter(x => x.t.plan === p));

        // Carga por semana (todas las tareas filtradas, no solo las de la página)
        const carga = new Array(d.semanas + 1).fill(0);
        orden.forEach(x => x.ots.forEach(o => { carga[o.s] += x.t.minutos; }));

        // Frecuencias presentes en el área (para el menú), de la más corta a la más larga
        const frecs = [];
        d.tareas.forEach(t => { if (!frecs.some(f => f.v === t.frecuencia)) frecs.push({ v: t.frecuencia, l: t.frec_label, s: t.semanas_f }); });
        frecs.sort((a, b) => a.s - b.s);

        memo = { clave, orden, carga, cEst, cFrec, frecs };
        return memo;
    }

    // ── 4. Selector de semana (solo resalta la columna y desplaza) ───────────
    const pop = $('pg-sem-pop');
    let anioPop = st.anio;

    function pintarSemana() {
        $('pg-sem-t1').textContent = fmt(T.semana, { n: st.sem, a: st.anio });
        $('pg-sem-t2').textContent = rango(st.anio, st.sem);
        // La URL, Exportar Excel y su chip siguen a la semana elegida (sin recargar)
        const u = new URL(location.href);
        u.searchParams.set('semana', st.sem); 
        u.searchParams.set('anio', st.anio);
        if (st.fsem) u.searchParams.set('fsem', st.fsem); 
        else u.searchParams.delete('fsem');
        history.replaceState(null, '', u);

        // Chip «Solo S{n}» del filtro por semana
        $('pg-fsem').hidden = !st.fsem;
        if (st.fsem) {
            $('pg-fsem-t').innerHTML   = fmt(esc(T.wfChip).replace(/&lt;(\/?)b&gt;/g, '<$1b>'), { n: st.fsem });
            $('pg-fsem-r').textContent = rango(st.anio, st.fsem);
        }
        
        const exp = $('pe-exp-sem');
        if (exp) {
            const e = new URL(exp.dataset.url, location.origin);
            e.searchParams.set('semana', st.sem);
            e.searchParams.set('anio', st.anio);
            exp.dataset.url = e.pathname + e.search;
            
            const chip = exp.querySelector('.pe-chip-sem');
            if (chip) chip.textContent = 'S' + st.sem;
        }
    }

    function elegirSemana(anio, sem) {
        const n = semanasDe(anio);
        if (sem < 1) { 
            anio -= 1; 
            sem = semanasDe(anio); 
        } else if (sem > n) { 
            anio += 1; 
            sem = 1;
        }
        cerrarTarjeta();
        if (st.fsem) { 
            st.fsem = sem; 
            st.page = 1; 
        }

        if (anio !== st.anio) { 
            irAnio(anio, sem, () => desplazar(sem)); 
            return; 
        }
        st.sem = sem;
        if (st.fsem) pintarTodo();
        else { 
            pintarSemana(); 
            pintarDiagrama(); 
        }
        desplazar(sem);
    }

    function pintarPop() {
        $('pg-anio-t').textContent = anioPop;
        const d = cache[anioPop] instanceof Promise ? null : cache[anioPop];
        const cuenta = {};
        if (d) d.tareas.forEach(t => t.ots.forEach(o => { cuenta[o.s] = (cuenta[o.s] || 0) + 1; }));
        
        const hoy = d ? d.hoy : null;
        let html = '';
        for (let s = 1; s <= semanasDe(anioPop); s++) {
            const c   = cuenta[s] || 0;
            const sel = anioPop === st.anio && s === st.sem;
            const actual = hoy && hoy.anio === anioPop && hoy.semana === s;
            const tip = fmt(T.semanaTip, { n: s, r: rango(anioPop, s), k: c });
            html += `<button type="button" class="pg-sem-d${actual ? ' actual' : ''}" data-s="${s}" aria-pressed="${sel}" aria-label="${esc(tip)}" title="${esc(tip)}">${s}`
                  + (c ? `<span class="pg-globo" aria-hidden="true">${c}</span>` : '') + '</button>';
        }
        $('pg-sem-grid').innerHTML = html;
        if (!d) cargar(anioPop).then(() => { 
            if (!pop.hidden) pintarPop(); 
        }).catch(() => {});
    }
    function abrirPop() {
        cerrarTodo();
        anioPop = st.anio;
        pintarPop();
        pop.hidden = false;
        $('pg-sem-btn').setAttribute('aria-expanded', 'true');
        abierto = { cerrar: cerrarPop, raiz: [pop, $('pg-sem-btn')] };
        
        const b = pop.querySelector('[aria-pressed="true"]') || pop.querySelector('.pg-sem-d');
        if (b) b.focus();
    }
    function cerrarPop(foco) {
        pop.hidden = true;
        $('pg-sem-btn').setAttribute('aria-expanded', 'false');
        if (foco) $('pg-sem-btn').focus();
    }
    $('pg-sem-btn').addEventListener('click',   () => (pop.hidden ? abrirPop() : cerrarTodo()));
    $('pg-sem-prev').addEventListener('click',  () => elegirSemana(st.anio, st.sem - 1));
    $('pg-sem-next').addEventListener('click',  () => elegirSemana(st.anio, st.sem + 1));
    $('pg-anio-prev').addEventListener('click', () => { anioPop -= 1; pintarPop(); });
    $('pg-anio-next').addEventListener('click', () => { anioPop += 1; pintarPop(); });
    $('pg-sem-grid').addEventListener('click', e => {
        const b = e.target.closest('.pg-sem-d');
        if (!b) return;
        cerrarTodo(true);
        elegirSemana(anioPop, Number(b.dataset.s));
    });
    $('pg-esta-semana').addEventListener('click', () => {
        const d = datos();
        cerrarTodo(true);
        if (d) elegirSemana(d.hoy.anio, d.hoy.semana);
    });

    // ── 5. Menús Frecuencia y Estatus ────────────────────────────────────────
    function menu(idRaiz, opciones, elegido, alElegir) {
        const raiz  = $(idRaiz);
        const btn   = raiz.querySelector('.pg-filtro-btn');
        const lista = raiz.querySelector('.pg-menu');
        const sel   = opciones.find(o => o.v === elegido) || opciones[0];
        btn.querySelector('.pg-filtro-v').textContent = sel.l;
        btn.querySelector('.pg-filtro-n').textContent = sel.n;
        lista.innerHTML = opciones.map((o, i) =>
            `<li class="pg-op" role="option" id="${idRaiz}-op-${i}" data-v="${esc(o.v)}" aria-selected="${o.v === elegido}" tabindex="-1">`
            + '<span class="pg-op-ok" aria-hidden="true">✓</span>'
            + (o.st ? `<i class="pg-b pg-b-${o.st}" aria-hidden="true"></i>` : '')
            + `<span class="pg-op-nom">${esc(o.l)}</span><span class="pg-op-n">${o.n}</span></li>`).join('');
        raiz._alElegir = alElegir;
    }
    function abrirMenu(idRaiz) {
        cerrarTodo();
        
        const raiz   = $(idRaiz);
        const btn    = raiz.querySelector('.pg-filtro-btn');
        const lista  = raiz.querySelector('.pg-menu');
        lista.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        abierto = { cerrar: foco => { 
            lista.hidden = true; 
            btn.setAttribute('aria-expanded', 'false'); 
            if (foco) btn.focus(); 
        }, raiz: [raiz] };
        (lista.querySelector('[aria-selected="true"]') || lista.firstElementChild).focus();
    }
    ['pg-frec', 'pg-est'].forEach(id => {
        
        const raiz  = $(id);
        const btn   = raiz.querySelector('.pg-filtro-btn');
        const lista = raiz.querySelector('.pg-menu');
        btn.addEventListener('click', () => (lista.hidden ? abrirMenu(id) : cerrarTodo(true)));
        lista.addEventListener('click', e => {
            
            const li = e.target.closest('.pg-op');
            if (li) { 
                cerrarTodo(true); 
                raiz._alElegir(li.dataset.v); 
            }
        });
        lista.addEventListener('keydown', e => {
            const items = [...lista.querySelectorAll('.pg-op')], i = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                
                const sig = items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
                if (sig) sig.focus();
            } else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) {
                e.preventDefault(); 
                cerrarTodo(true); 
                raiz._alElegir(items[i].dataset.v);
            } else if (e.key === 'Tab') {
                cerrarTodo();
            }
        });
    });

    // ── 5b. Columnas de la columna fija (botón Columnas) ─────────────────────
    // Anchos fijos de plan_cronograma.css (.pg-f-cod, .pg-f-rut, .pg-f-dur, .pg-f-frec); la Actividad es lo que sobra
    // de --pg-w-fijo. Ocultar una columna angosta la columna fija en lo que medía (más espacio para las semanas).
    const COLS = ['cod', 'rut', 'act', 'dur', 'frec'];
    const FIJO = { cod: 76, rut: 80, dur: 58, frec: 64 };
    
    // padding 0 18px · gap 10px · espacio para el nombre del plan
    const RELLENO = 36;
    const SEP = 10;
    const MIN_FIJO = 220;         
    const W_BASE = parseFloat(getComputedStyle(PG).getPropertyValue('--pg-w-fijo')) || 610;
    const W_ACT  = W_BASE - RELLENO - SEP * (COLS.length - 1) - Object.values(FIJO).reduce((a, b) => a + b, 0);
    
    // Ancho de la actividad: "Amplio" = el de --pg-w-fijo del CSS (810) · "Normal" = columna fija de 510 px
    const W_NORMAL   = 610;
    const W_ACT_NORM = Math.max(W_ACT - (W_BASE - W_NORMAL), 80);
    let anchoAct = 'amplio';
    try {
        if (localStorage.getItem('pg_ancho') === 'normal') anchoAct = 'normal';
    } catch (e) { /* sin almacenamiento */ }
    
    const colsBtn = $('pg-cols-btn'), colsPop = $('pg-cols-pop');
    let colsVis = {};
    try {
        colsVis = JSON.parse(localStorage.getItem('pg_cols') || '{}') || {};
    } catch (e) { 
        colsVis = {}; 
    }
    
    const colVisible = c => colsVis[c] !== false;

    function aplicarCols() {
        const vis = COLS.filter(colVisible);
        COLS.forEach(c => PG.classList.toggle('sin-' + c, !colVisible(c)));
        
        const wAct  = anchoAct === 'normal' ? W_ACT_NORM : W_ACT;
        const ancho = RELLENO + vis.reduce((a, c) => a + (c === 'act' ? wAct : FIJO[c]), 0) + SEP * Math.max(vis.length - 1, 0);
        PG.style.setProperty('--pg-w-fijo', Math.max(ancho, MIN_FIJO) + 'px');
        colsPop.querySelectorAll('[data-col]').forEach(l => {
            const inp = l.querySelector('input');
            inp.checked  = colVisible(l.dataset.col);
            inp.disabled = inp.checked && vis.length === 1;   // siempre queda al menos una
        });
        $('pg-cols-de').textContent = fmt(T.columnasDe, { n: vis.length, t: COLS.length });
        
        const n = $('pg-cols-n');
        n.hidden = vis.length === COLS.length;
        n.textContent = vis.length + '/' + COLS.length;
        $('pg-ancho').querySelectorAll('[data-ancho]').forEach(b => {
            b.setAttribute('aria-checked', String(b.dataset.ancho === anchoAct));
            b.disabled = !colVisible('act');          // sin Actividad, el ancho no aplica
        });
    }
    function guardarCols() {
        try { 
            localStorage.setItem('pg_cols', JSON.stringify(colsVis)); 
        } catch (e) { /* sin almacenamiento */ }
    }
    colsBtn.addEventListener('click', () => {
        if (!colsPop.hidden) { 
            cerrarTodo(true); 
            return; 
        }
        cerrarTodo();
        cerrarTarjeta();
        colsPop.hidden = false;
        colsBtn.setAttribute('aria-expanded', 'true');
        abierto = { cerrar: foco => {
            colsPop.hidden = true;
            colsBtn.setAttribute('aria-expanded', 'false');
            if (foco) colsBtn.focus();
        }, raiz: [$('pg-cols')] };
        colsPop.querySelector('input:not([disabled])').focus();
    });
    colsPop.addEventListener('change', e => {
        const l = e.target.closest('[data-col]');
        if (!l) return;
        colsVis[l.dataset.col] = e.target.checked;
        guardarCols();
        aplicarCols();
        pintarDiagrama();                     // la altura de los grupos cambia con el ancho
    });
    $('pg-ancho').addEventListener('click', e => {
        const b = e.target.closest('[data-ancho]');
        if (!b || b.disabled || b.dataset.ancho === anchoAct) return;
        anchoAct = b.dataset.ancho;
        try { 
            localStorage.setItem('pg_ancho', anchoAct); 
        } catch (er) { /* sin almacenamiento */ }
        aplicarCols();
        pintarDiagrama();
    });
    $('pg-cols-reset').addEventListener('click', () => {
        colsVis = {};
        anchoAct = 'amplio';
        try { 
            localStorage.removeItem('pg_ancho'); 
        } catch (e) { /* sin almacenamiento */ }
        guardarCols();
        aplicarCols();
        pintarDiagrama();
    });
    $('pg-cols-listo').addEventListener('click', () => cerrarTodo(true));

    function cambiarFiltro(campo, valor) {
        st[campo] = valor; 
        st.page = 1; 
        cerrarTarjeta(); 
        pintarTodo();
    }
    function pintarFiltros() {
        const c = calc();
        menu('pg-frec', [{ v: 'all', l: T.todas, n: c.cFrec.all }].concat(c.frecs.map(f => ({ v: f.v, l: f.l, n: c.cFrec[f.v] || 0 }))),
            st.frec, v => cambiarFiltro('frec', v));
        menu('pg-est', [{ v: 'all', l: T.todos, n: c.cEst.all }].concat(ORDEN_EST.map(k => ({ v: k, l: T.st[k], n: c.cEst[k], st: k }))),
            st.est, v => cambiarFiltro('est', v));
    }

    let tBuscar;
    $('pg-buscar').addEventListener('input', e => {
        clearTimeout(tBuscar);
        tBuscar = setTimeout(() => cambiarFiltro('q', e.target.value), 200);
    });

    // ── 6. Diagrama ──────────────────────────────────────────────────────────
    const chipFrec   = t => `<span class="pg-chip-f" data-s="${t.semanas_f}" title="${esc(fmt(t.semanas_f === 1 ? T.cada1 : T.cadaN, { f: t.frec_label, n: t.semanas_f }))}">${t.semanas_f}S</span>`;
    const nombrePlan = (d, p) => (p ? fmt(T.plan, { n: p }) + (d.planes[p] ? ' · ' + d.planes[p] : '') : T.sinPlan);

    function pintarDiagrama() {
        const d = datos();
        if (!d) return;
        
        const c   = calc();
        const N   = d.semanas;
        const hoy = d.hoy;
        const esteAnio = hoy.anio === st.anio;
        const pagina   = c.orden.slice((st.page - 1) * st.porPag, st.page * st.porPag);
        const grupos   = [];
        pagina.forEach(x => {
            const g = grupos[grupos.length - 1];
            if (g && g.plan === x.t.plan) g.items.push(x); else grupos.push({ plan: x.t.plan, items: [x] });
        });

        const n = c.orden.length;
        $('pg-titulo').textContent = fmt(T.titulo, { a: st.anio });
        $('pg-subt').textContent   = st.fsem
            ? (n === 1 && T.wfSub1 ? fmt(T.wfSub1, { w: st.fsem }) : fmt(T.wfSub, { n, w: st.fsem }))
            : (n === 1 && T.sub1 ? T.sub1 : fmt(T.sub, { n }));
        $('pg-ir-hoy').textContent = fmt(T.irHoy, { n: hoy.semana });
        estado(c.orden.length ? '' : T.sinTareas);
        $('pg-cuerpo').hidden = !c.orden.length;

        // Columna fija
        // Encabezado en dos renglones, a la altura del mes y de las semanas: título y títulos de las columnas
        let f = `<div class="pg-f-enc"><div class="pg-f-enc-t">${esc(T.colPlan).toUpperCase()}</div>`
              + `<div class="pg-f-enc-cols"><span class="pg-f-cod">${esc(T.colCod)}</span><span class="pg-f-rut">${esc(T.colRut)}</span>`
              + `<span class="pg-f-act">${esc(T.colAct)}</span><span class="pg-f-dur">${esc(T.colDur)}</span>`
              + `<span class="pg-f-frec">${esc(T.colFrec)}</span></div></div>`;
        grupos.forEach(g => {
            // Dos renglones: N° de plan y conteo arriba; nombre del plan abajo
            f += `<div class="pg-f-grupo"><div class="pg-f-grupo-l1">`
               + `<span class="pg-f-grupo-n">${esc(g.plan ? fmt(T.plan, { n: g.plan }) : T.sinPlan)}</span>`
               + `<span class="pg-f-grupo-c">${g.items.length}</span></div>`
               + (d.planes[g.plan] ? `<div class="pg-f-grupo-l2">${esc(d.planes[g.plan])}</div>` : '')
               + '</div>';
            g.items.forEach(({ t }) => {
                f += `<div class="pg-f-tarea"><span class="pg-f-cod pg-mono">${esc(t.codigo)}</span>`
                    + `<span class="pg-f-rut pg-mono" title="${esc(T.colRut + ': ' + (t.rutina || '—'))}">${esc(t.rutina || '—')}</span>`
                    + `<span class="pg-f-act">${esc(t.actividad)}</span>`
                    + `<span class="pg-f-dur">${horas(t.minutos)}</span><span class="pg-f-frec">${chipFrec(t)}</span></div>`;
            });
        });
        f += `<div class="pg-f-carga"><b>${esc(T.carga)}</b><span>${esc(d.capacidad_h ? fmt(T.cargaSub, { c: d.capacidad_h }) : T.cargaSubSin)}</span></div>`;
        $('pg-fijo').innerHTML = f;

        // Semanas: el mes de cada semana es el de su jueves (ISO)
        const mesDe  = s => masDias(lunesIso(st.anio, s), 3).getUTCMonth();
        const iniMes = s => s === 1 || mesDe(s) !== mesDe(s - 1);
        const cls    = (s, extra) => `${extra} pg-c${iniMes(s) ? ' ini-mes' : ''}${s === st.sem ? ' sel' : ''}`;
        let g = '';
        for (let s = 1; s <= N; s++) {
            if (!iniMes(s)) continue;
            
            let span = 1;
            while (s + span <= N && !iniMes(s + span)) span++;
            g += `<div class="pg-mes" style="grid-column:span ${span}">${esc(mayus(fMes.format(masDias(lunesIso(st.anio, s), 3))))}</div>`;
        }
        for (let s = 1; s <= N; s++) {
            const esHoy  = esteAnio && s === hoy.semana;
            const pasada = st.anio < hoy.anio || (esteAnio && s < hoy.semana);
            const filtro = s === st.fsem;
            const tipF   = fmt(filtro ? T.wfRemove : T.wfHint, { n: s });
            g += `<div class="${cls(s, 'pg-sem-c pg-mono')}${esHoy ? ' hoy' : (pasada ? ' pasada' : '')}${filtro ? ' filtro' : ''}"`
               + ` role="button" tabindex="0" data-s="${s}" aria-pressed="${filtro}" title="${esc(tipF)}">S${s}`
               + (esHoy ? `<span class="pg-hoy">${esc(T.hoy)}</span>` : '') + '</div>';
        }
        grupos.forEach(gr => {
            
            const porSem = {};
            gr.items.forEach(x => x.ots.forEach(o => { (porSem[o.s] = porSem[o.s] || { n: 0, m: 0 }); porSem[o.s].n++; porSem[o.s].m += x.t.minutos; }));
            for (let s = 1; s <= N; s++) {
                
                const v     = porSem[s];
                const esHoy = esteAnio && s === hoy.semana;
                const tip   = v ? fmt(T.grupoTip, { p: nombrePlan(d, gr.plan), n: s, k: v.n, h: horas(v.m) }) : '';
                g += `<div class="${cls(s, 'pg-g pg-mono')}${esHoy ? ' hoy' : ''}"${tip ? ` title="${esc(tip)}"` : ''}>${v ? esc(fmt(T.otN, { n: v.n })) : ''}</div>`;
            }
            gr.items.forEach(({ t, ots }) => {
                const porS = {};
                ots.forEach(o => { porS[o.s] = o; });
                for (let s = 1; s <= N; s++) {
                    
                    const o = porS[s];
                    let blk = '';
                    if (o) {
                        const abierta = st.tarjeta && st.tarjeta.id === t.id && st.tarjeta.s === s;
                        const tip = `${t.codigo} · S${s} · ${T.st[o.st]}`;
                        const aten = st.fsem && s !== st.fsem ? ' atenuado' : '';
                        blk = `<button type="button" class="pg-blk pg-b pg-b-${o.st}${aten}" data-id="${t.id}" data-s="${s}" aria-haspopup="dialog"`
                            + ` aria-expanded="${abierta}" aria-label="${esc(tip)}" title="${esc(tip)}">${esc(T.st[o.st])}</button>`;
                    }
                    g += `<div class="${cls(s, 'pg-t')}">${blk}</div>`;
                }
            });
        });
        for (let s = 1; s <= N; s++) {
            const h      = c.carga[s] / 60;
            const esHoy  = esteAnio && s === hoy.semana;
            const arriba = d.capacidad_h > 0 && h > d.capacidad_h;
            const tip    = h ? fmt(T.cargaTip, { n: s, h: num.format(h) + ' h' }) + (arriba ? ' · ' + T.arriba : '') : '';
            g += `<div class="${cls(s, 'pg-l')}${esHoy ? ' hoy' : ''}"${tip ? ` title="${esc(tip)}"` : ''}>`
               + `<span class="pg-l-v pg-mono${arriba ? ' arriba' : ''}${h ? '' : ' cero'}">${h ? num.format(h) : '–'}</span></div>`;
        }
        const grid = $('pg-grid');
        grid.style.gridTemplateColumns = `repeat(${N}, minmax(var(--pg-col), 1fr))`;
        grid.style.minWidth = `calc(${N} * var(--pg-col))`;
        grid.innerHTML = g;
        
        // Si el nombre de un plan ocupa más de un renglón, su fila crece: las semanas siguen esa altura
        const altos = [...$('pg-fijo').querySelectorAll('.pg-f-grupo')].map(e => e.offsetHeight);
        grid.querySelectorAll('.pg-g').forEach((c, i) => { c.style.height = altos[Math.floor(i / N)] + 'px'; });
        pintarPie();
    }

    // Lleva el scroll a la semana con ~4 semanas de contexto a la izquierda
    function desplazar(sem, suave) {
        const sc = $('pg-scroll');
        const d  = datos();
        if (!d) return;
        
        const ancho = sc.scrollWidth / d.semanas;
        sc.scrollTo({ left: Math.max(0, (sem - 1 - 4) * ancho), behavior: suave === false ? 'auto' : 'smooth' });
    }
    $('pg-ir-hoy').addEventListener('click', () => {
        const d = datos();
        if (d) elegirSemana(d.hoy.anio, d.hoy.semana);
    });

    // ── 7. Tarjeta de detalle ────────────────────────────────────────────────
    const tarjeta = $('pg-tarjeta');
    function abrirTarjeta(btn) {
        const d  = datos();
        const id = Number(btn.dataset.id);
        const s  = Number(btn.dataset.s);
        const t  = d.tareas.find(x => x.id === id);
        const o  = t && t.ots.find(x => x.s === s);
        if (!o) return;
        cerrarTodo();
        cerrarTarjeta();
        st.tarjeta = { id, s };
        btn.setAttribute('aria-expanded', 'true');
        $('pg-t-codigo').textContent = t.codigo;
        $('pg-t-act').textContent    = t.actividad;
        
        const chip       = $('pg-t-st');
        chip.dataset.st  = o.st;
        chip.textContent = T.st[o.st];
        
        const prox  = o.prox.a === st.anio ? `S${o.prox.s} · ${rango(o.prox.a, o.prox.s)}` : fmt(T.deAnio, { n: o.prox.s, a: o.prox.a });
        const filas = [
            [T.d.ot, o.no ? `<span class="pg-mono">${esc(o.no)}</span>` : esc(T.sinNo), o.no ? '' : 'gris'],
            [T.d.plan, esc(nombrePlan(d, t.plan))],
            [T.d.equipo, esc(t.equipo || '—')],
            [T.d.locacion, esc(t.locacion || '—')],
            [T.d.semana, esc(`S${s} · ${rango(st.anio, s)}`)],
            [T.d.duracion, esc(horas(t.minutos))],
            [T.d.frecuencia, `<span class="pg-t-frec">${esc(fmt(t.semanas_f === 1 ? T.cada1 : T.cadaN, { f: t.frec_label, n: t.semanas_f }))}${chipFrec(t)}</span>`],
        ];
        if (o.cerrada) {
            const [a, m, dd] = o.cerrada.split('-').map(Number);
            filas.push([T.d.cerrada, esc(fCierre.format(new Date(Date.UTC(a, m - 1, dd)))), 'verde']);
        }
        if (o.por) filas.push([T.d.por, esc(o.por)]);
        filas.push([T.d.proxima, esc(prox)]);
        $('pg-t-datos').innerHTML = filas.map(([k, v, c]) => `<dt>${esc(k)}</dt><dd${c ? ` class="${c}"` : ''}>${v}</dd>`).join('');

        // Debajo del bloque: alineada a la izquierda en la primera mitad del año, a la derecha en la segunda
        tarjeta.style.visibility = 'hidden';
        tarjeta.hidden = false;
        
        const r = btn.getBoundingClientRect();
        const w = tarjeta.offsetWidth;
        const h = tarjeta.offsetHeight;
        let x = s <= d.semanas / 2 ? r.left : r.right - w;
        x = Math.max(8, Math.min(x, innerWidth - w - 8));
        
        let y = r.bottom + 8;
        if (y + h > innerHeight - 8 && r.top - h - 8 > 8) y = r.top - h - 8;      // si no cabe abajo, arriba
        tarjeta.style.left = x + 'px';
        tarjeta.style.top  = Math.max(8, y) + 'px';
        tarjeta.style.visibility = '';
        tarjeta._btn = btn;
        $('pg-t-x').focus();
    }
    function cerrarTarjeta(foco) {
        if (tarjeta.hidden) { 
            st.tarjeta = null; 
            return; 
        }
        tarjeta.hidden = true;
        
        const btn  = tarjeta._btn;
        st.tarjeta = null;
        if (btn) { 
            btn.setAttribute('aria-expanded', 'false'); 
            if (foco && btn.isConnected) btn.focus(); 
        }
    }
    $('pg-grid').addEventListener('click', e => {
        const c = e.target.closest('.pg-sem-c');
        if (c) { 
            filtrarSemana(Number(c.dataset.s)); 
            return; 
        }

        const b = e.target.closest('.pg-blk');
        if (!b) return;
        b.getAttribute('aria-expanded') === 'true' ? cerrarTarjeta(true) : abrirTarjeta(b);
    });
    $('pg-grid').addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        
        const c = e.target.closest('.pg-sem-c');
        if (!c) return;
        e.preventDefault();
        filtrarSemana(Number(c.dataset.s), true);
    });
    $('pg-fsem-x').addEventListener('click', () => filtrarSemana(st.fsem, true));

    // Filtro por semana: clic en S{n} lo pone (y elige esa semana); otro clic en la misma o el ✕ lo quita
    function filtrarSemana(s, foco) {
        st.fsem = st.fsem === s ? null : s;
        st.sem  = s;
        st.page = 1;
        cerrarTodo();
        cerrarTarjeta();
        pintarTodo();
        desplazar(s);
        if (foco) {                                // el encabezado se repinta: devuelve el foco a la misma semana
            const c = $('pg-grid').querySelector(`.pg-sem-c[data-s="${s}"]`);
            if (c) c.focus({ preventScroll: true });
        }
    }
    $('pg-t-x').addEventListener('click', () => cerrarTarjeta(true));
    
    // "Abrir registro": el mismo modal de la vista Lista (abrirModal de plan_lista.js) en esa tarea y esa semana
    $('pg-t-abrir').addEventListener('click', () => {
        if (!st.tarjeta || typeof window.abrirModal !== 'function') return;
        const { id, s } = st.tarjeta;
        cerrarTarjeta();
        window.abrirModal(id, s, st.anio);
    });
    $('pg-scroll').addEventListener('scroll', () => cerrarTarjeta());
    window.addEventListener('scroll', () => cerrarTarjeta(), { passive: true });
    window.addEventListener('resize', () => { 
        cerrarTarjeta(); 
        cerrarTodo(); 
    });

    // ── 8. Paginación (por tareas) ───────────────────────────────────────────
    function pintarPie() {
        const c       = calc();
        const total   = c.orden.length;
        const paginas = Math.max(1, Math.ceil(total / st.porPag));
        if (st.page > paginas) st.page = paginas;
        
        const a = total ? (st.page - 1) * st.porPag + 1 : 0;
        const b = Math.min(total, st.page * st.porPag);
        $('pg-mostrando').innerHTML = fmt(esc(T.mostrando).replace(/&lt;(\/?)b&gt;/g, '<$1b>'), { a, b, n: total });
        document.querySelectorAll('#pg-porpag button').forEach(btn => btn.setAttribute('aria-checked', String(Number(btn.dataset.n) === st.porPag)));
        
        let ns;
        if (paginas <= 7) {
            ns = Array.from({ length: paginas }, (x, i) => i + 1);
        } else if (st.page <= 4) {
            ns = [1, 2, 3, 4, 5, 0, paginas];
        } else if (st.page >= paginas - 3) {
            ns = [1, 0, paginas - 4, paginas - 3, paginas - 2, paginas - 1, paginas];
        } else {
            ns = [1, 0, st.page - 1, st.page, st.page + 1, 0, paginas];
        }
        $('pg-pag').innerHTML = `<button type="button" data-p="${st.page - 1}" aria-label="${esc(T.paginaAnt)}"${st.page <= 1 ? ' disabled' : ''}>‹</button>`
            + ns.map(n => (n ? `<button type="button" data-p="${n}" aria-label="${esc(fmt(T.pagina, { n }))}"${n === st.page ? ' aria-current="page"' : ''}>${n}</button>`
                             : '<span class="pg-pag-p" aria-hidden="true">…</span>')).join('')
            + `<button type="button" data-p="${st.page + 1}" aria-label="${esc(T.paginaSig)}"${st.page >= paginas ? ' disabled' : ''}>›</button>`;
    }
    $('pg-pag').addEventListener('click', e => {
        const b = e.target.closest('button[data-p]');
        if (!b || b.disabled) return;
        st.page = Number(b.dataset.p); 
        cerrarTarjeta(); 
        pintarDiagrama();
    });
    $('pg-porpag').addEventListener('click', e => {
        const b = e.target.closest('button[data-n]');
        if (!b) return;

        st.porPag = Number(b.dataset.n); 
        st.page = 1;

        try { 
            localStorage.setItem('pg_porpag', String(st.porPag)); 
        } catch (err) { /* sin almacenamiento */ }
        cerrarTarjeta(); 
        pintarDiagrama();
    });

    function pintarTodo() { 
        pintarFiltros(); 
        pintarSemana(); 
        pintarDiagrama(); 
    }

    // ── 9. Teclado y clics fuera ─────────────────────────────────────────────
    let abierto = null;                         // popover o menú abierto: { cerrar(foco), raiz: [...] }
    function cerrarTodo(foco) { 
        if (abierto) { 
            const a = abierto; 
            abierto = null; 
            a.cerrar(foco); 
        } 
    }
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (abierto) { 
            e.preventDefault(); 
            cerrarTodo(true); 
        } else if (!tarjeta.hidden) { 
            e.preventDefault(); 
            cerrarTarjeta(true); 
        }
    });
    document.addEventListener('click', e => {
        if (abierto && !abierto.raiz.some(el => el.contains(e.target))) cerrarTodo();
        if (!tarjeta.hidden && !tarjeta.contains(e.target) && !e.target.closest('.pg-blk')) cerrarTarjeta();
    });

    // Arranque: carga el año de la URL, se coloca en la semana elegida (o la actual) y prepara el año del popover
    aplicarCols();
    irAnio(st.anio, st.sem, () => desplazar(st.sem, false));
})();
