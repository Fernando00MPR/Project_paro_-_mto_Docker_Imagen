/* dashboard_escritorio.js — Vista de escritorio (≥1024px) del Dashboard de paros. No toca nada de
   dashboard_movil.js (celular, ≤1023px). Pinta KPIs, tendencia, paros por turno y Top 5 con #dse-datos
   (views/dashboard.py → _payload) y los vuelve a pintar en cada refresco: dashboard.js pide dashboard/json
   cada 60 s (o al pulsar ↻) y avisa con el evento "dashboard:datos". La tendencia es DOM a mano (sin Chart.js)
   y no responde al clic. La barra de filtros recarga la página con sus parámetros GET, igual que Análisis
   de paros (FilterSelect de mto_app + ‹ › con números editables + selector de rango).
   Depende de: #dse-datos, #dse-periodo y #dse-textos (JSON de _dashboard_escritorio.html), dashboard.js
   (actualizarDashboard, cambiarOrdenTop y el evento), filter_select.js (evento fs:cambio) y date_range_picker.js.
   Documentación: docs/flujos/07-dashboard-paros.md.

   dashboard_escritorio.js
   ├── 1. Arranque ─────────────────────── sin #dse en la página (celular sin escritorio), no hace nada
   │
   ├── 2. Datos y utilidades ───────────── P (período), T (textos) · num, esc, plural, poner · ordenTop()
   │
   ├── 3. Indicadores ──────────────────── pintarKpis(d): paros, minutos (+ "h min"), promedio, aceptados (+ %)
   │
   ├── 4. Tendencia (hora / día / semana / mes)
   │   ├── escala(max) ───────────────────── tope = 3 pasos de 10, 25, 50, 100, 200, 250, 500 o 1000
   │   └── pintarTendencia(d) ────────────── guías, columnas, periodo actual y futuros, etiquetas espaciadas
   │                                          (más de 14 barras: "densa"), chip del periodo actual
   │
   ├── 5. Paros por turno ──────────────── pintarTurnos(d): paros · min · % y números grandes
   │
   ├── 6. Top 5 ────────────────────────── pintarTops(d): 3 tarjetas, total real, nombres completos, barras
   │
   ├── 7. Medir por ────────────────────── elegirMedida(valor): URL (orden_top), al instante + cambiarOrdenTop
   │                                          · flechas del teclado
   │
   ├── 8. Refresco y "Actualizado a las"
   │   ├── pararGiro() ──────────────────── termina la vuelta en curso (VUELTA = 700 ms, igual que el CSS)
   │   ├── pintarTodo(d) · pintarActualizado() ── hora del último refresco + "· hace n min" (cada 30 s)
   │   └── evento "dashboard:datos" · clic en ↻ (un solo pedido mientras gira; se detiene a los 8 s sin red)
   │
   ├── 9. Barra de filtros
   │   ├── ir(cambios, quitar) ──────────── recarga conservando el resto de la URL
   │   ├── fs:cambio ───────────────────── Período (P.params) · Área (area= vacío = todas; quita responsable)
   │   │                                     · Estatus (estatus= vacío = Todos) · Responsable
   │   ├── ‹ › ──────────────────────────── P.ant / P.sig
   │   ├── números editables ───────────── semana, mes o año a mano (Enter/al salir; Esc regresa)
   │   └── rango personalizado ─────────── recarga al cerrar el calendario
   │
   └── 10. Inicio ───────────────────────── pintarTodo(ultimo) · pintarActualizado() */
(function () {
    'use strict';
    // ── 1. Arranque ─────────────────────────────────────────────────────────
    const raiz = document.getElementById('dse');
    if (!raiz) return;

    // ── 2. Datos y utilidades ───────────────────────────────────────────────
    const leer = id => JSON.parse(document.getElementById(id).textContent);
    const P = leer('dse-periodo'); // opciones del Período, ‹ ›, parámetros fijos (_periodo_barra)
    const T = leer('dse-textos');  // textos traducidos (_barra_dashboard → 'textos')
    const fmt = new Intl.NumberFormat(document.documentElement.lang || 'es', { maximumFractionDigits: 1 });
    const num = v => fmt.format(v);
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ 
        '&': '&amp;', 
        '<': '&lt;', 
        '>': '&gt;', 
        '"': '&quot;', 
        "'": '&#39;' }[c]));
    const plural = (n, formas) => (n === 1 ? formas[0] : formas[1]).replace('{n}', num(n));
    const poner = (id, txt) => { 
        const el = document.getElementById(id); 
        if (el) el.textContent = txt; 
    };
    const ordenTop = () => new URLSearchParams(location.search).get('orden_top') === 'cantidad' ? 'cantidad' : 'minutos';

    // ── 3. Indicadores ──────────────────────────────────────────────────────
    function pintarKpis(d) {
        poner('dse-k-paros', num(d.total_paros));
        poner('dse-k-min', num(d.total_minutos));
        poner('dse-k-horas', T.horas.replace('{h}', Math.floor(d.total_minutos / 60)).replace('{m}', d.total_minutos % 60));
        poner('dse-k-prom', num(d.promedio_min));
        poner('dse-k-acept', num(d.aceptados));
        poner('dse-k-acept-sub', T.aceptSub.replace('{p}', num(d.total_paros ? Math.round(d.aceptados / d.total_paros * 100) : 0)));
    }

    // ── 4. Tendencia: hora / día / semana / mes (sin clic: solo se ve) ──────
    const PASOS = [10, 25, 50, 100, 200, 250, 500, 1000], ALTO = 196;
    const escala = max => 3 * (PASOS.find(p => p * 3 >= max) || Math.ceil(max / 3000) * 1000);
    function pintarTendencia(d) {
        const graf = document.getElementById('dst-graf');
        if (!graf) return;                                   // sin paros: la página muestra el aviso
        const serie = d.escritorio.serie, n = serie.length, densa = n > 14;
        const tope = escala(Math.max(0, ...serie.map(s => s.v)));
        const px = v => (v / tope * ALTO).toFixed(1);
        const iActual = serie.findIndex(s => s.actual);
        const cada = Math.max(1, Math.ceil(n / 16));         // muchas barras: una etiqueta de cada "cada" (y la actual)
        const rotular = i => i === iActual || (i % cada === 0 && !(iActual >= 0 && Math.abs(i - iActual) < cada));
        const guias = [0, tope / 3, tope * 2 / 3, tope].map(v =>
            `<div class="dst-guia" style="bottom:${px(v)}px"><span>${num(Math.round(v))} min</span><i></i></div>`).join('');
        const cols = serie.map(s => `<div class="dst-col${s.actual ? ' actual' : ''}" title="${esc(s.p)}: ${num(s.v)} min">`
            + (s.v ? `<span class="dst-v">${num(s.v)}${densa ? '' : ' min'}</span><span class="dst-barra" style="height:${px(s.v)}px"></span>` : '')
            + '</div>').join('');
        const etiquetas = serie.map((s, i) => {
            const clase = (s.actual ? 'actual' : '') + (iActual >= 0 && i > iActual ? ' futuro' : '');
            return `<span class="${clase}">${rotular(i) ? esc(s.txt) : ''}</span>`;
        }).join('');
        graf.style.setProperty('--dst-gap', densa ? '3px' : '10px');
        graf.innerHTML = `<div class="dst-trazo" aria-hidden="true">${guias}</div>
            <div class="dst-barras${densa ? ' densa' : ''}" role="img" aria-label="${esc(T.ariaTendencia)}">${cols}</div>
            <div class="dst-x${densa ? ' densa' : ''}" aria-hidden="true">${etiquetas}</div>`;
        const chip = document.getElementById('dst-chip');
        chip.hidden = iActual < 0;                           // el chip muestra el periodo actual (si está en la gráfica)
        if (iActual >= 0) chip.textContent = T.chip.replace('{p}', serie[iActual].p).replace('{v}', num(serie[iActual].v));
    }

    // ── 5. Paros por turno ──────────────────────────────────────────────────
    function pintarTurnos(d) {
        const filas = document.getElementById('dsu-filas');
        if (!filas) return;
        const total = d.turno1 + d.turno2;
        const turnos = [[d.turno1, d.escritorio.turno1_min, T.turno1, 'dsu-t1'], [d.turno2, d.escritorio.turno2_min, T.turno2, 'dsu-t2']];
        filas.innerHTML = turnos.map(([n, min, nombre, clase]) => {
            const pct = total ? Math.round(n / total * 100) : 0;
            return `<div class="dsu-fila ${clase}"><div class="dsu-fila-cab"><span class="dsu-nombre"><i></i>${esc(nombre)}</span>`
                + `<span class="dsu-datos">${esc(plural(n, T.paros))} · ${num(min)} min · <b>${pct}%</b></span></div>`
                + `<div class="dsu-pista" aria-hidden="true"><span style="width:${pct}%"></span></div></div>`;
        }).join('');
        document.getElementById('dsu-numeros').innerHTML = turnos.map(([n, , nombre, clase]) =>
            `<div class="dsu-num ${clase}"><b>${num(n)}</b><span>${esc(nombre)}</span></div>`).join('');
    }

    // ── 6. Top 5 (Medir por: Minutos / Cantidad) ────────────────────────────
    function pintarTops(d) {
        const orden = ordenTop();
        const clave = orden === 'minutos' ? 'minutos' : 'total';
        poner('dsk-sub', orden === 'minutos' ? T.ordenMin : T.ordenCant);
        document.querySelectorAll('#dsk-medida [role="radio"]').forEach(b => {
            const si = b.dataset.valor === orden;
            b.setAttribute('aria-checked', si ? 'true' : 'false');
            b.tabIndex = si ? 0 : -1;
        });
        document.querySelectorAll('.dsk-card').forEach(card => {
            const top = card.dataset.top, cuenta = card.querySelector('.dsk-cuenta');
            const filas = (d[top] || []).slice().sort((a, b) => b[clave] - a[clave]).slice(0, 5);
            const max = filas.length ? (filas[0][clave] || 1) : 1;
            cuenta.textContent = plural(d.escritorio[cuenta.dataset.cuenta], T.cuenta[top]);
            card.querySelector('.dsk-lista').innerHTML = !filas.length ? `<li class="dsk-vacio">${esc(T.sinDatos)}</li>`
                : filas.map((r, i) => {
                    const principal = orden === 'minutos' ? num(r.minutos) + ' min' : plural(r.total, T.paros);
                    const secundario = orden === 'minutos' ? plural(r.total, T.paros) : num(r.minutos) + ' min';
                    return `<li class="dsk-fila"><span class="dsk-n">${i + 1}</span><span>`
                        + `<span class="dsk-linea"><span class="dsk-nombre">${esc(r.nombre || T.sinNombre[top])}</span>`
                        + `<span class="dsk-valor"><b>${esc(principal)}</b> <small>· ${esc(secundario)}</small></span></span>`
                        + `<span class="dsk-pista" aria-hidden="true"><span style="width:${(r[clave] / max * 100).toFixed(1)}%"></span></span>`
                        + '</span></li>';
                }).join('');
        });
    }

    // ── 7. Medir por: cambia orden_top sin recargar ─────────────────────────
    const medida = document.getElementById('dsk-medida');
    function elegirMedida(valor) {
        if (valor === ordenTop()) return;
        const url = new URL(location.href);
        url.searchParams.set('orden_top', valor);
        history.replaceState(history.state, '', url);
        document.querySelectorAll('form.ls input[name="next"]').forEach(i => { 
            i.value = url.pathname + url.search; 
        });
        pintarTops(ultimo);                                  // al instante con lo que hay; el servidor lo confirma
        if (typeof window.cambiarOrdenTop === 'function') window.cambiarOrdenTop(valor);
    }
    if (medida) {
        medida.addEventListener('click', e => { 
            const b = e.target.closest('[data-valor]'); 
            if (b) elegirMedida(b.dataset.valor); 
        });
        medida.addEventListener('keydown', e => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            const ops = [...medida.querySelectorAll('[role="radio"]')];
            const sig = ops[(ops.indexOf(document.activeElement) + 1) % ops.length];   // solo hay dos
            elegirMedida(sig.dataset.valor);
            sig.focus();
        });
    }

    // ── 8. Pintado, refresco cada 60 s (dashboard.js) y "Actualizado a las" ──
    let ultimo  = leer('dse-datos');
    let momento = Date.now();
    const botonActualizar = document.getElementById('dse-actualizar');
    const VUELTA  = 700;                                     // ms de una vuelta del ícono (igual que en el CSS)
    let giroDesde = 0;
    function pararGiro() {                                  // termina la vuelta en curso: nunca se detiene a medias
        if (!botonActualizar.classList.contains('girando')) return;
        const pasado = Date.now() - giroDesde;
        setTimeout(() => botonActualizar.classList.remove('girando'), VUELTA - (pasado % VUELTA));
    }
    
    function pintarTodo(d) {
        ultimo = d;
        pintarKpis(d);
        pintarTendencia(d);
        pintarTurnos(d);
        pintarTops(d);
    }

    const fmtHora = new Intl.DateTimeFormat(document.documentElement.lang || 'es', { hour: '2-digit', minute: '2-digit' });
    
    function pintarActualizado() {
        const min = Math.floor((Date.now() - momento) / 60000);
        const texto = T.aLas.replace('{h}', fmtHora.format(momento));              // hora del último refresco
        poner('dse-actualizado', min < 1 ? texto : texto + ' · ' + T.haceMin.replace('{n}', num(min)));
    }
    document.addEventListener('dashboard:datos', e => {
        pintarTodo(e.detail);
        momento = Date.now();
        pintarActualizado();
        pararGiro();
    });
    botonActualizar.addEventListener('click', () => {
        if (botonActualizar.classList.contains('girando')) return;   // ya está actualizando
        giroDesde = Date.now();
        botonActualizar.classList.add('girando');
        setTimeout(pararGiro, 8000);                       // por si la red falla (dashboard.js no avisa)
        if (typeof window.actualizarDashboard === 'function') window.actualizarDashboard();
    });
    setInterval(pintarActualizado, 30000);

    // ── 9. Barra de filtros: recarga con los parámetros nuevos (igual que Análisis) ──
    function ir(cambios, quitar) {
        const url = new URL(location.href);
        (quitar || []).forEach(k => url.searchParams.delete(k));
        Object.entries(cambios || {}).forEach(([k, v]) => url.searchParams.set(k, v));
        location.assign(url);
    }

    raiz.querySelectorAll('[data-dse-param]').forEach(cont => cont.addEventListener('fs:cambio', e => {
        const param = cont.dataset.dseParam, v = e.detail.value;
        if (param === 'rango') ir(P.params[v], P.claves);
        else if (param === 'area') ir({ area: v }, ['responsable']);  // "" = todas (sin el parámetro: la primera área)
        else if (param === 'estatus') ir({ estatus: v });             // "" = Todos (sin el parámetro: Aceptados)
        else ir(v ? { [param]: v } : {}, [param]);
    }));
    raiz.querySelectorAll('[data-dse-paso]').forEach(b => b.addEventListener('click', () => ir(P[b.dataset.dsePaso], P.claves)));

    const camposPaso = [...raiz.querySelectorAll('.ae-paso-num')];  // semana, mes o año escritos a mano
    camposPaso.forEach(campo => {
        campo.addEventListener('change', () => {
            const n = parseInt(campo.value, 10);
            if (!n || n < Number(campo.min) || n > Number(campo.max)) { campo.value = campo.defaultValue; return; }
            if (n === Number(campo.defaultValue)) return;
            const params = Object.assign({}, P.fijos);
            camposPaso.forEach(c => { params[c.dataset.param] = parseInt(c.value, 10) || Number(c.defaultValue); });
            ir(params, P.claves);
        });
        campo.addEventListener('keydown', e => {
            if (e.key === 'Escape') { 
                campo.value = campo.defaultValue; 
                campo.blur(); 
            }
        });
    });

    const rango = document.getElementById('dse-rango');            // rango personalizado: recarga al cerrar el calendario
    if (rango) {
        const desde = rango.querySelector('.dpr-desde-value'), hasta = rango.querySelector('.dpr-hasta-value');
        const pop = rango.querySelector('.dpr-popover'), antes = desde.value + hasta.value;
        new MutationObserver(() => {
            if (!pop.classList.contains('dpr-abierto') && desde.value && hasta.value && desde.value + hasta.value !== antes)
                ir({ rango: 'custom', fecha_ini: desde.value, fecha_fin: hasta.value }, P.claves);
        }).observe(pop, { attributes: true, attributeFilter: ['class'] });
    }

    // ── 10. Inicio ──────────────────────────────────────────────────────────
    pintarTodo(ultimo);
    pintarActualizado();
})();
