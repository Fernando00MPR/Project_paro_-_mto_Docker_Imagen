/* analisis_escritorio.js — Vista de escritorio (≥1024px) de Análisis de paros. No toca nada de
   analisis_paros_movil.js (celular, ≤1023px) ni del escritorio viejo (analisis_paros.js, oculto).
   Datos (#ae-datos, views/analisis_paros.py → _datos_escritorio): filas ya agrupadas por falla/equipo/
   responsable/atendió, sin ocultos. Ocultos, agrupación, medida y vista se calculan aquí sin recargar; los
   filtros de la barra (Área, Período, Sub área, Turno, Estatus) recargan con sus parámetros GET y conservan
   los ocultos (excluir_* en la URL). Gráficas en DOM a mano (sin Chart.js); librerías de descarga desde CDN
   solo al primer uso (html2canvas-pro, SheetJS, jsPDF, JSZip).
   Depende de: #ae-datos, #ae-periodo y #ae-textos (JSON de _analisis_escritorio.html), filter_select.js
   (evento fs:cambio), date_range_picker.js y showToast.
   Documentación: docs/flujos/08-analisis-paros.md.

   analisis_escritorio.js
   ├── 1. Arranque ─────────────────────── sin #ae en la página, no hace nada
   ├── 2. Datos y formato ──────────────── D (datos), P (período), T (textos) · num, fmt1
   │
   ├── 3. Dimensiones y ocultos ────────── DIM (columna y excluir_* de cada agrupación) · nombre(dim, i)
   │                                         ocultos desde la URL (y los que no están en el Período) · visible(fila)
   ├── 4. Indicadores y chip de ocultos ── calcularKpis · pintarKpis · pintarOcultos
   ├── 5. Estado de la vista ───────────── grupo, medida, vista, tu → localStorage 'ae-estado'
   │
   ├── 6-9. Pareto
   │   ├── calcularPareto() ─────────────── visibles, orden, 80 %, el más cercano al 80 % · mensajeVacio()
   │   ├── columnas(p) · htmlGrafica(p) ── más de 12 → "Otros (n)"; ejes, barras, línea, puntos, leyenda
   │   ├── htmlTabla(p) ─────────────────── con la línea del 80 %
   │   └── pintarPareto() · pintarControles() ── tarjeta y modal a la vez (data-aep="…")
   │
   ├── 10. Tendencia ───────────────────── año propio · semanas ISO · serieTendencia · etiquetaElegido · pintarTendencia
   ├── 11. Qué incluir en el análisis ──── crearTarjetas · pintarTarjetas · ocultos → URL · buscador · Todo/Ninguno
   ├── 12. Pareto expandido (modal) ────── abrir/cerrar · atraparFoco · alto según la ventana
   ├── 13. Descargar reporte ───────────── modal (formato, secciones, nombre, vista previa) · hacerPdf · hacerExcel · hacerZip
   ├── 14. Pintar todo y eventos ───────── pintarTodo() · clics de los segmented, Expandir, ‹ › de la tendencia · flechas
   ├── 15. Descargas del Pareto/tendencia ─ cargar(lib) · bajarPng · descargarPareto · descargarTendencia
   ├── 16. Barra de filtros ────────────── ir() · fs:cambio · ‹ › · números editables · rango personalizado
   └── 17. Inicio ───────────────────────── crearTarjetas() · pintarTodo() */
(function () {
    'use strict';
    // ── 1. Arranque ─────────────────────────────────────────────────────────
    const raiz = document.getElementById('ae');
    if (!raiz) return;

    // ── 2. Datos y formato ──────────────────────────────────────────────────
    const leer = id => JSON.parse(document.getElementById(id).textContent);
    const D = leer('ae-datos');
    const P = leer('ae-periodo');
    const T = leer('ae-textos');
    const lang = document.documentElement.lang || 'es';
    const fmt  = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
    const fmt1 = new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 });   // % de la tabla: 68,4
    const num  = v => fmt.format(v);

    // ── 3. Dimensiones y ocultos ────────────────────────────────────────────
    // col = columna en una fila de D.periodo (en D.tendencia van 2 columnas antes: año y semana).
    // Tipo de falla no es columna: sale de la falla (D.tipo_de_falla; -1 = falla sin tipo, nunca se oculta).
    const DIM = {
        falla:   { col: 0,    param: 'excluir_falla',   nombres: D.nombres.falla },
        equipo:  { col: 1,    param: 'excluir_equipo',  nombres: D.nombres.equipo },
        resp:    { col: 2,    param: 'excluir_resp',    nombres: D.nombres.responsable },
        tipo:    { col: null, param: 'excluir_tipo',    nombres: D.tipos },
        atendio: { col: 3,    param: 'excluir_atendio', nombres: D.nombres.atendio },
    };
    // Atendió vacío: el servidor lo llama "Sin quien atendió" (mismo texto en excluir_atendio).
    const nombre = (dim, i) => (dim === 'atendio' && DIM.atendio.nombres[i] === '') ? T.sinAtendio : DIM[dim].nombres[i];

    const ocultos = {};
    const fueraDelPeriodo = {};                           // ocultos de la URL que no salen en este Período: se conservan
    const urlInicial = new URL(location.href);
    Object.keys(DIM).forEach(dim => {
        const enUrl     = new Set(urlInicial.searchParams.getAll(DIM[dim].param));
        ocultos[dim]    = new Set(DIM[dim].nombres.map((n, i) => i).filter(i => enUrl.has(nombre(dim, i))));
        const presentes = new Set(DIM[dim].nombres.map((n, i) => nombre(dim, i)));
        fueraDelPeriodo[dim] = [...enUrl].filter(n => !presentes.has(n));
    });

    // o = desplazamiento de columnas (0 en D.periodo, 2 en D.tendencia)
    const valorDe = (fila, dim, o) => dim === 'tipo' ? D.tipo_de_falla[fila[o]] : fila[o + DIM[dim].col];
    function visible(fila, o = 0) {
        for (const dim in DIM) {
            const v = valorDe(fila, dim, o);
            if (v >= 0 && ocultos[dim].has(v)) return false;
        }
        return true;
    }
    const totalOcultos = () => Object.values(ocultos).reduce((s, x) => s + x.size, 0);

    // ── 4. Indicadores y chip de ocultos ───────────────────────────────────
    const poner = (id, txt) => { 
        const el = document.getElementById(id); 
        if (el) el.textContent = txt; 
    };

    function calcularKpis() {
        let paros = 0;
        let min   = 0;
        const porFalla = new Map();
        D.periodo.forEach(f => {
            if (!visible(f)) return;
            min += f[4]; paros += f[5];
            porFalla.set(f[0], (porFalla.get(f[0]) || 0) + f[4]);
        });
        let top = -1, topMin = 0;
        porFalla.forEach((m, i) => { 
            if (m > topMin) { 
                top = i; 
                topMin = m; 
            } 
        });
        return { paros, min, prom: paros ? Math.round(min / paros * 10) / 10 : 0, top, topMin };
    }
    const horasTxt  = min => T.horas.replace('{h}', Math.floor(min / 60)).replace('{m}', min % 60);
    const topSubTxt = k => k.top < 0 ? T.sinParos
        : T.topSub.replace('{min}', num(k.topMin)).replace('{pct}', num(Math.round(k.topMin / k.min * 100)));

    function pintarKpis() {
        const k = calcularKpis();
        poner('ae-k-paros', num(k.paros));
        poner('ae-k-min', num(k.min) + ' min');
        poner('ae-k-horas', horasTxt(k.min));
        poner('ae-k-prom', num(k.prom) + ' min');
        poner('ae-k-top', k.top < 0 ? '—' : nombre('falla', k.top));
        poner('ae-k-top-sub', topSubTxt(k));
    }

    function pintarOcultos() {
        const n = totalOcultos();
        document.querySelectorAll('#ae-ocultos, [data-ae-ocultos]').forEach(chip => {
            chip.hidden = !n;
            chip.textContent = (n === 1 ? T.oculto : T.ocultos).replace('{n}', n);
        });
    }

    // ── 5. Estado de la vista: agrupación, medida y vista (se recuerda en este navegador) ──
    const GRUPOS = ['falla', 'equipo', 'resp', 'tipo', 'atendio'];
    const VALIDO = { grupo: GRUPOS, medida: ['min', 'paros'], vista: ['graf', 'tabla'], tu: ['sem', 'mes', 'anio'] };
    const estado = { grupo: 'falla', medida: 'min', vista: 'graf', tu: 'sem' };
    try {
        const guardado = JSON.parse(localStorage.getItem('ae-estado') || '{}');
        Object.keys(VALIDO).forEach(k => { 
            if (VALIDO[k].includes(guardado[k])) estado[k] = guardado[k]; 
        });
    } catch (e) { /* sin almacenamiento: valores por omisión */ }
    function guardar() {
        try { 
            localStorage.setItem('ae-estado', JSON.stringify(estado)); 
        } catch (e) { /* nada que hacer */ }
    }

    const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const parosTxt = n => (n === 1 ? T.paro : T.paros).replace('{n}', num(n));

    // ── 6. Pareto: cálculo ─────────────────────────────────────────────────
    // Solo lo visible; en Minutos sin los de 0 min. "Dentro del 80%" = el acumulado ANTES de sumarlo es < 80.
    // "cerca" = el % acumulado con menor diferencia contra 80 (empate → el primero).
    function calcularPareto() {
        const suma = new Map();                                  // índice del elemento → [minutos, paros]
        D.periodo.forEach(f => {
            if (!visible(f)) return;
            const k = valorDe(f, estado.grupo, 0);
            if (k < 0) return;                                   // falla sin tipo (solo en Tipo de falla)
            const a = suma.get(k) || [0, 0];
            a[0] += f[4]; a[1] += f[5];
            suma.set(k, a);
        });
        const ix = estado.medida === 'min' ? 0 : 1;
        const filas = [...suma].map(([k, a]) => ({ nombre: nombre(estado.grupo, k), min: a[0], paros: a[1], v: a[ix] }))
            .filter(r => r.v > 0)
            .sort((a, b) => b.v - a.v || a.nombre.localeCompare(b.nombre));
        const total = filas.reduce((s, r) => s + r.v, 0);
        let acum = 0;
        let mejor = Infinity;
        let cerca = -1;
        filas.forEach((r, i) => {
            r.dentro = acum / total * 100 < 80;
            acum += r.v;
            r.cum = acum / total * 100;
            if (Math.abs(r.cum - 80) < mejor) { 
                mejor = Math.abs(r.cum - 80); 
                cerca = i; 
            }
        });
        filas.forEach((r, i) => { 
            r.cerca = i === cerca; 
        });
        return { filas, total, k80: filas.filter(r => r.dentro).length };
    }

    function mensajeVacio() {
        if (!D.periodo.length) return T.sinParos;
        if (!D.periodo.some(f => visible(f))) return T.vacioOcultos;
        if (estado.grupo === 'tipo') return ocultos.tipo.size ? T.vacioOcultos : T.vacioTipos;
        return estado.medida === 'min' ? T.vacioMin : T.vacioOcultos;
    }

    // ── 7. Pareto: gráfica ─────────────────────────────────────────────────
    const MAX_BARRAS = 12;          // con más, los menores van juntos en "Otros (n)"; la tabla muestra todos
    function columnas(p) {
        if (p.filas.length <= MAX_BARRAS) return p.filas;
        const resto = p.filas.slice(MAX_BARRAS - 1);
        const suma = k => resto.reduce((s, r) => s + r[k], 0);
        return p.filas.slice(0, MAX_BARRAS - 1).concat({
            otros:  true, 
            nombre: T.otros.replace('{n}', num(resto.length)),
            v:      suma('v'), 
            min:    suma('min'), 
            paros:  suma('paros'), 
            cum:    100, 
            dentro: false, 
            cerca:  resto.some(r => r.cerca),
        });
    }

    function htmlGrafica(p) {
        const cols = columnas(p);
        const n = cols.length;
        const enMin = estado.medida === 'min';
        const eje = v => enMin ? num(Math.round(v)) + ' min' : num(Math.round(v * 10) / 10);
        const x = i => ((i + 0.5) / n * 100).toFixed(2);
        const guias = [0, 0.25, 0.5, 0.75, 1].map(f =>
            `<div class="aep-guia" style="bottom:${f * 100}%"><span>${eje(p.total * f)}</span><i></i><span>${f * 100}%</span></div>`).join('');
        let barras    = '';
        let puntos    = '';
        let etiquetas = '';
        cols.forEach((c, i) => {
            const clase = c.otros ? 'otros' : (c.dentro ? 'dentro' : '');
            const adentro = c.v / p.total >= 0.12;               // valor dentro de la barra si mide ≥ 12% del total
            const tip = T.tip.replace('{nombre}', c.nombre).replace('{valor}', enMin ? num(c.v) + ' min' : parosTxt(c.v))
                .replace('{pct}', fmt1.format(c.cum));
            barras += `<div class="aep-col ${clase}" title="${esc(tip)}">`
                + (adentro ? '' : `<span class="aep-v aep-v-fuera">${num(c.v)}</span>`)
                + `<span class="aep-barra" style="height:${(c.v / p.total * 100).toFixed(2)}%">`
                + (adentro ? `<span class="aep-v aep-v-dentro">${num(c.v)}</span>` : '') + '</span></div>';
            const cerca = c.cerca ? ' cerca' : '';
            puntos += `<span class="aep-punto${cerca}" style="left:${x(i)}%;bottom:${c.cum.toFixed(2)}%"></span>`
                + `<span class="aep-pct${cerca}" style="left:${x(i)}%;bottom:calc(${c.cum.toFixed(2)}% + 9px)">${Math.round(c.cum)}%</span>`;
            etiquetas += `<span class="${clase}">${esc(c.nombre)}<small>${enMin ? parosTxt(c.paros) : num(c.min) + ' min'}</small></span>`;
        });
        const linea = cols.map((c, i) => x(i) + ',' + (100 - c.cum).toFixed(2)).join(' ');
        return `<div class="aep-graf">
            <div class="aep-ejes" aria-hidden="true"><span>${esc(enMin ? T.ejeMin : T.ejeParos)}</span><span>${esc(T.acumulado)}</span></div>
            <div class="aep-trazo">${guias}
                <div class="aep-corte"><span>80%</span></div>
                <div class="aep-barras">${barras}</div>
                <svg class="aep-linea" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${linea}"/></svg>
                ${puntos}
            </div>
            <div class="aep-x">${etiquetas}</div>
            <div class="aep-leyenda">
                <span><i class="aep-ley-in"></i>${esc(T.leyIn)}</span>
                <span><i class="aep-ley-resto"></i>${esc(T.leyResto)}</span>
                <span><i class="aep-ley-linea"></i>${esc(T.acumulado)}</span>
                <span><i class="aep-ley-corte"></i>${esc(T.leyCorte)}</span>
            </div>
        </div>`;
    }

    // ── 8. Pareto: tabla ───────────────────────────────────────────────────
    function htmlTabla(p) {
        const enMin = estado.medida === 'min';
        const max = p.filas[0].v;
        const cab = `<div class="aep-fila aep-fila-cab" role="row">
            <span role="columnheader" class="aep-n">#</span>
            <span role="columnheader">${esc(T.grupos[estado.grupo].col)}</span>
            <span role="columnheader">${esc(enMin ? T.colMin : T.colParos)}</span>
            <span role="columnheader" class="aep-sec">${esc(enMin ? T.ejeParos : T.ejeMin)}</span>
            <span role="columnheader" class="aep-chip-wrap">${esc(T.acumulado)}</span></div>`;
        const filas = p.filas.map((r, i) => {
            const fila = `<div class="aep-fila${r.dentro ? ' dentro' : ''}" role="row">
                <span role="cell" class="aep-n">${i + 1}</span>
                <span role="cell" class="aep-nombre">${esc(r.nombre)}</span>
                <span role="cell" class="aep-medida"><span class="aep-pista" aria-hidden="true"><i style="width:${(r.v / max * 100).toFixed(1)}%"></i></span>
                    <span class="aep-valor">${num(r.v)} <small>${enMin ? 'min' : esc(T.unidadParos)}</small></span></span>
                <span role="cell" class="aep-sec">${enMin ? parosTxt(r.paros) : num(r.min) + ' min'}</span>
                <span role="cell" class="aep-chip-wrap"><span class="aep-chip${r.cerca ? ' cerca' : ''}">${fmt1.format(r.cum)}%${r.cerca ? `<span class="ae-sr"> · ${esc(T.cerca80)}</span>` : ''}</span></span>
            </div>`;
            const corte = r.dentro && p.filas[i + 1] && !p.filas[i + 1].dentro
                ? `<div class="aep-corte-fila" role="row"><span role="cell" aria-colspan="5"><i></i>${esc(enMin ? T.corteMin : T.corteParos)}<i></i></span></div>`
                : '';
            return fila + corte;
        }).join('');
        return `<div class="aep-tabla" role="table" aria-labelledby="aep-titulo">${cab}${filas}</div>`;
    }

    // ── 9. Pareto: pinta la tarjeta (y el modal, cuando exista) ────────────
    let ultimoPareto = null;
    function pintarPareto() {
        const p = calcularPareto();
        const enMin = estado.medida === 'min';
        const sub = p.filas.length
            ? (enMin ? T.sub80Min : T.sub80Paros).replace('{k}', num(p.k80)).replace('{n}', num(p.filas.length))
                .replace('{grupo}', T.grupos[estado.grupo].plural).replace('{t}', num(p.total))
            : '';
        document.querySelectorAll('[data-aep="titulo"]').forEach(el => { el.textContent = enMin ? T.titMin : T.titParos; });
        document.querySelectorAll('[data-aep="grupo"]').forEach(el => { el.textContent = T.grupos[estado.grupo].titulo; });
        document.querySelectorAll('[data-aep="sub"]').forEach(el => { el.textContent = sub; });
        document.querySelectorAll('[data-aep="cuerpo"]').forEach(el => {
            el.innerHTML = !p.filas.length ? `<p class="aep-vacio">${esc(mensajeVacio())}</p>`
                : (estado.vista === 'graf' ? htmlGrafica(p) : htmlTabla(p));
        });
        ultimoPareto = p;
    }

    function pintarControles() {
        document.querySelectorAll('[data-aep-control]').forEach(grupo => {
            const valor = estado[grupo.dataset.aepControl];
            grupo.querySelectorAll('[role="radio"]').forEach(b => {
                const si = b.dataset.valor === valor;
                b.setAttribute('aria-checked', si ? 'true' : 'false');
                b.tabIndex = si ? 0 : -1;
            });
        });
    }

    
    // ── 10. Tendencia: Semanas · Meses · Años (año propio; respeta los ocultos, no usa el Período) ──
    const HOY    = P.hoy;
    const DIA    = 864e5;
    const ALTO_T = 176;
    const PASOS = [10, 25, 50, 100, 200, 250, 500, 1000];
    let anioT = P.sel ? P.sel[1] : HOY.anio_iso;          // año del navegador ‹ ›
    let ultimaSerie = null;
    const fCorta = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const fMes   = new Intl.DateTimeFormat(lang, { month: 'long', timeZone: 'UTC' });
    const fMesC  = new Intl.DateTimeFormat(lang, { month: 'short', timeZone: 'UTC' });
    const mayus  = s => s.charAt(0).toUpperCase() + s.slice(1);

    function lunesIso(anio, sem) {                           // lunes de la semana ISO (UTC)
        const ene4 = new Date(Date.UTC(anio, 0, 4));
        return new Date(ene4.getTime() + ((sem - 1) * 7 - (ene4.getUTCDay() + 6) % 7) * DIA);
    }
    function semanasDe(anio) {                               // 53 si el año empieza en jueves (o miércoles en bisiesto)
        const ene1 = new Date(Date.UTC(anio, 0, 1)).getUTCDay();
        const bis = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
        return (ene1 === 4 || (bis && ene1 === 3)) ? 53 : 52;
    }
    const escala = max => 3 * (PASOS.find(p => p * 3 >= max) || Math.ceil(max / 3000) * 1000);

    function serieTendencia() {
        const porSem  = new Map();
        const porAnio = new Map();
        D.tendencia.forEach(f => {
            if (!visible(f, 2)) return;
            const k = f[0] + '-' + f[1];
            porSem.set(k, (porSem.get(k) || 0) + f[6]);
            porAnio.set(f[0], (porAnio.get(f[0]) || 0) + f[6]);
        });
        const tu = estado.tu;
        const enCurso = anioT === HOY.anio_iso;
        const barras = [];
        let transcurridos;
        if (tu === 'sem') {
            const n = semanasDe(anioT);
            for (let s = 1; s <= n; s++) barras.push({
                k: s, v: porSem.get(anioT + '-' + s) || 0, txt: T.sem.replace('{n}', s), p: T.semana.replace('{n}', s),
                actual: enCurso && s === HOY.sem, futuro: enCurso && s > HOY.sem,
                ir: { 
                    periodo:    'semana', 
                    semana_num:  s, 
                    anio_semana: anioT 
                },
            });
            transcurridos = enCurso ? HOY.sem : n;
        } else if (tu === 'mes') {
            const meses = Array(12).fill(0);                 // cada semana va al mes de su jueves
            for (let s = 1, n = semanasDe(anioT); s <= n; s++)
                meses[new Date(lunesIso(anioT, s).getTime() + 3 * DIA).getUTCMonth()] += porSem.get(anioT + '-' + s) || 0;
            meses.forEach((v, m) => barras.push({
                k: m + 1, v, txt: fMesC.format(Date.UTC(anioT, m, 1)), p: mayus(fMes.format(Date.UTC(anioT, m, 1))),
                actual: enCurso && m + 1 === HOY.mes, futuro: enCurso && m + 1 > HOY.mes,
                ir: { periodo: 'mes', mes_num: m + 1, anio_mes: anioT },
            }));
            transcurridos = enCurso ? HOY.mes : 12;
        } else {
            for (let a = Math.min(HOY.anio_iso, ...porAnio.keys()); a <= HOY.anio_iso; a++) barras.push({
                k: a, v: porAnio.get(a) || 0, txt: String(a), p: T.anio.replace('{a}', a),
                actual: a === HOY.anio_iso, futuro: false, ir: { periodo: 'meses', anio_meses: a },
            });
            transcurridos = barras.length;
        }
        // Elegido: el del Período de arriba; si no aplica a esta vista, el periodo actual
        const delPeriodo = P.sel && P.sel[0] === tu && (tu === 'anio' || P.sel[1] === anioT) ? P.sel[2] : null;
        const selK = delPeriodo !== null ? delPeriodo
            : (tu === 'anio' || enCurso ? (barras.find(b => b.actual) || {}).k : null);
        barras.forEach(b => { b.sel = b.k === selK; });
        const total = barras.reduce((s, b) => s + b.v, 0);
        return { barras, total, prom: transcurridos ? total / transcurridos : 0 };
    }

    function etiquetaElegido(s) {
        const b  = s.barras.find(x => x.sel);
        const tu = estado.tu;
        if (!b) return T.selAnio.replace('{a}', anioT).replace('{v}', num(s.total));
        if (tu === 'sem') {
            const lunes = lunesIso(anioT, b.k);
            return T.selSem.replace('{s}', b.txt).replace('{d1}', fCorta.format(lunes))
                .replace('{d2}', fCorta.format(new Date(lunes.getTime() + 6 * DIA))).replace('{v}', num(b.v));
        }
        if (tu === 'mes') return T.selMes.replace('{m}', b.p).replace('{a}', anioT).replace('{v}', num(b.v));
        return (b.actual ? T.selAnioCurso : T.selAnio).replace('{a}', b.k).replace('{v}', num(b.v));
    }

    function pintarTendencia() {
        const s  = serieTendencia();
        const tu = estado.tu;
        const tope = escala(Math.max(0, ...s.barras.map(b => b.v)));
        const px = v => (v / tope * ALTO_T).toFixed(1);
        ultimaSerie = s;

        poner('aet-sub', T.tendSub.replace('{u}', T.unidad[tu]));
        poner('aet-sel', etiquetaElegido(s));
        const nav = document.getElementById('aet-anio');
        nav.hidden = tu === 'anio';
        poner('aet-anio-txt', anioT);
        nav.querySelector('[data-aet-anio="-1"]').disabled = anioT <= Math.min(HOY.anio_iso, ...D.tendencia.map(f => f[0]));
        nav.querySelector('[data-aet-anio="1"]').disabled = anioT >= HOY.anio_iso;

        const guias = [0, tope / 3, tope * 2 / 3, tope].map(v =>
            `<div class="aet-guia" style="bottom:${px(v)}px"><span>${num(v)} min</span><i></i></div>`).join('');
        const cols = s.barras.map((b, i) => {
            const clase = (b.sel ? ' sel' : '') + (b.actual ? ' actual' : '');
            const aria = T.ariaBarra.replace('{p}', b.p).replace('{v}', num(b.v));
            return `<button type="button" class="aet-col${clase}" data-aet-i="${i}" aria-pressed="${b.sel}" aria-label="${esc(aria)}">`
                + `<span class="aet-v" aria-hidden="true">${b.v ? num(b.v) : ''}</span>`
                + `<span class="aet-barra" style="height:${px(b.v)}px"></span></button>`;
        }).join('');
        // 53 semanas no caben: se rotula una de cada dos; la elegida y la actual siempre (sin sus vecinas)
        const fuertes = new Set(s.barras.flatMap((b, i) => (b.sel || b.actual) ? [i] : []));
        const rotular = i => tu !== 'sem' || fuertes.has(i) || (i % 2 === 0 && !fuertes.has(i - 1) && !fuertes.has(i + 1));
        const etiquetas = s.barras.map((b, i) =>
            `<span class="${b.sel || b.actual ? 'fuerte' : ''}${b.futuro ? ' futuro' : ''}">${rotular(i) ? esc(b.txt) : ''}</span>`).join('');
        document.getElementById('aet-graf').innerHTML = `
            <div class="aet-trazo" aria-hidden="true">${guias}
                <div class="aet-prom" style="bottom:${px(s.prom)}px"><span>${esc(T.prom[tu].replace('{v}', fmt1.format(s.prom)))}</span></div>
            </div>
            <div class="aet-barras${tu === 'anio' ? ' anchas' : ''}">${cols}</div>
            <div class="aet-x" aria-hidden="true">${etiquetas}</div>`;

        const actual = tu === 'sem' ? T.actualSem.replace('{n}', HOY.sem)
            : tu === 'mes' ? T.actualMes.replace('{m}', fMesC.format(Date.UTC(HOY.anio, HOY.mes - 1, 1)))
            : T.actualAnio.replace('{a}', HOY.anio_iso);
        document.getElementById('aet-leyenda').innerHTML =
            `<span><i class="aet-ley-min"></i>${esc(T.leyMinPerdidos)}</span>`
            + `<span><i class="aet-ley-prom"></i>${esc(T.leyProm[tu])}</span>`
            + `<span><i class="aet-ley-actual"></i>${esc(actual)}</span>`;
    }

    
    // ── 11. Qué incluir en el análisis: una tarjeta por agrupación ─────────
    const normal = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const CHECK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';
    const LUPA = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

    // Lo que pesa cada elemento en el Período, esté marcado o no: [minutos, paros]
    const totales = {};
    GRUPOS.forEach(dim => { totales[dim] = new Map(); });
    D.periodo.forEach(f => GRUPOS.forEach(dim => {
        const k = valorDe(f, dim, 0);
        if (k < 0) return;
        const a = totales[dim].get(k) || [0, 0];
        a[0] += f[4]; a[1] += f[5];
        totales[dim].set(k, a);
    }));

    function crearTarjetas() {
        document.getElementById('aeg-grid').innerHTML = GRUPOS.map(dim => {
            const items = [...totales[dim]].sort((a, b) =>
                b[1][0] - a[1][0] || b[1][1] - a[1][1] || nombre(dim, a[0]).localeCompare(nombre(dim, b[0])));
            const sin = items.length ? '' : ' disabled';
            const lista = items.map(([k]) => `<li><label class="aeg-op"><input type="checkbox" data-i="${k}">`
                + `<span class="aeg-caja">${CHECK}</span><span class="aeg-nombre">${esc(nombre(dim, k))}</span>`
                + '<span class="aeg-valor"></span></label></li>').join('');
            const cuerpo = items.length
                ? `<label class="aeg-buscar">${LUPA}<input type="search" data-aeg-buscar autocomplete="off"
                       placeholder="${esc(T.buscar[dim])}" aria-label="${esc(T.buscar[dim])}"></label>
                   <ul class="aeg-lista">${lista}</ul><p class="aeg-vacio" data-aeg-sin hidden>${esc(T.sinCoincidencias)}</p>`
                : `<p class="aeg-vacio">${esc(T.sinDatos)}</p>`;
            return `<article class="aeg-card" data-dim="${dim}" aria-labelledby="aeg-t-${dim}">
                <div class="aeg-card-head">
                    <div class="aeg-card-textos"><h3 id="aeg-t-${dim}">${esc(T.grupos[dim].col)}</h3><p class="aeg-cuenta"></p></div>
                    <span class="aeg-chip-pareto" tabindex="-1">${esc(T.enPareto)}</span>
                    <button type="button" class="aeg-ver" data-aeg-ver="${dim}">${esc(T.verEnPareto)}</button>
                </div>
                <div class="aeg-cuerpo">${cuerpo}</div>
                <div class="aeg-pie">
                    <button type="button" class="aeg-todo" data-aeg-todos="1"${sin}>${esc(T.todo)}</button>
                    <button type="button" class="aeg-ninguno" data-aeg-todos="0"${sin}>${esc(T.ninguno)}</button>
                    <span class="aeg-nota" hidden>${esc(T.sinMinutos)}</span>
                </div>
            </article>`;
        }).join('');
    }

    function pintarTarjetas() {
        const enMin = estado.medida === 'min';
        document.querySelectorAll('.aeg-card').forEach(card => {
            const dim = card.dataset.dim;
            const cajas = card.querySelectorAll('input[type="checkbox"]');
            let marcadas = 0;
            cajas.forEach(c => {
                const k = Number(c.dataset.i), t = totales[dim].get(k);
                c.checked = !ocultos[dim].has(k);
                if (c.checked) marcadas++;
                c.closest('.aeg-op').querySelector('.aeg-valor').textContent =
                    enMin ? (t[0] ? num(t[0]) + ' min' : '—') : parosTxt(t[1]);
            });
            const cuenta = card.querySelector('.aeg-cuenta');
            cuenta.textContent = T.visibles.replace('{n}', num(marcadas)).replace('{m}', num(cajas.length));
            cuenta.classList.toggle('con-ocultos', marcadas < cajas.length);
            card.classList.toggle('activa', dim === estado.grupo);
            card.querySelector('.aeg-nota').hidden = !(enMin && cajas.length && [...totales[dim].values()].every(t => !t[0]));
        });
    }

    // Ocultos → URL (sin recargar): sobreviven a un cambio de filtro, a recargar y al cambio de idioma
    function guardarOcultosEnUrl() {
        const url = new URL(location.href);
        Object.keys(DIM).forEach(dim => {
            url.searchParams.delete(DIM[dim].param);
            [...ocultos[dim]].map(i => nombre(dim, i)).concat(fueraDelPeriodo[dim])
                .forEach(n => url.searchParams.append(DIM[dim].param, n));
        });
        history.replaceState(history.state, '', url);
        document.querySelectorAll('form.ls input[name="next"]').forEach(i => { i.value = url.pathname + url.search; });
    }
    function cambiaronOcultos() {
        guardarOcultosEnUrl();
        pintarTodo();
    }

    const gridGrupos = document.getElementById('aeg-grid');
    gridGrupos.addEventListener('change', e => {
        const c = e.target.closest('input[type="checkbox"]');
        if (!c) return;
        const dim = c.closest('.aeg-card').dataset.dim;
        const k = Number(c.dataset.i);
        if (c.checked) {
            ocultos[dim].delete(k);
        } else {
            ocultos[dim].add(k)
        };
        cambiaronOcultos();
    });
    gridGrupos.addEventListener('input', e => {
        const buscar = e.target.closest('[data-aeg-buscar]');
        if (!buscar) return;
        const card = buscar.closest('.aeg-card');
        const q    = normal(buscar.value.trim());
        let alguno = false;
        card.querySelectorAll('.aeg-lista li').forEach(li => {
            const si = !q || normal(li.querySelector('.aeg-nombre').textContent).includes(q);
            li.hidden = !si;
            alguno = alguno || si;
        });
        card.querySelector('[data-aeg-sin]').hidden = alguno;
    });
    gridGrupos.addEventListener('click', e => {
        const ver = e.target.closest('[data-aeg-ver]');
        if (ver) {
            const card = ver.closest('.aeg-card');
            estado.grupo = ver.dataset.aegVer;
            guardar();
            pintarTodo();
            card.querySelector('.aeg-chip-pareto').focus({ preventScroll: true });   // el botón desaparece: el foco no se pierde
            return;
        }
        const todos = e.target.closest('[data-aeg-todos]');
        if (todos) {                                             // con búsqueda: solo lo que se ve en la lista
            const card   = todos.closest('.aeg-card');
            const dim    = card.dataset.dim;
            const marcar = todos.dataset.aegTodos === '1';
            card.querySelectorAll('.aeg-lista li:not([hidden]) input').forEach(c => {
                const k = Number(c.dataset.i);
                if (marcar) {
                    ocultos[dim].delete(k);
                } else {
                    ocultos[dim].add(k);
                }
            });
            cambiaronOcultos();
        }
    });

    
    // ── 12. Pareto expandido (modal) ───────────────────────────────────────
    // Mismo cuerpo que la tarjeta (data-aep="cuerpo"); aquí solo se abre, se cierra y se ajusta el alto.
    const modal = document.getElementById('aepx');
    let abrioDesde = null;
    function ajustarAltoModal() {                            // alto del trazo: max(420px, cuerpo − 180px)
        const cuerpo = modal.querySelector('.aepx-cuerpo');
        modal.style.setProperty('--aepx-alto', Math.max(420, cuerpo.clientHeight - 180) + 'px');
    }

    function atraparFoco(e, cont) {                         // Tab no sale del modal
        const enfocables = [...cont.querySelectorAll('button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]), [tabindex="0"]')]
            .filter(el => el.offsetParent !== null);
        if (!enfocables.length) return;
        const primero = enfocables[0];
        const ultimo  = enfocables[enfocables.length - 1];
        if (e.shiftKey && document.activeElement === primero) { 
            e.preventDefault(); 
            ultimo.focus(); 
        }
        else if (!e.shiftKey && document.activeElement === ultimo) { 
            e.preventDefault(); 
            primero.focus(); 
        }
    }

    function teclaModal(e) {
        if (e.key === 'Escape') { 
            e.preventDefault(); 
            cerrarModal(); 
            return; 
        }
        if (e.key === 'Tab') atraparFoco(e, modal);
    }

    function abrirModal(boton) {
        abrioDesde = boton;
        modal.hidden = false;
        document.body.style.overflow = 'hidden';
        ajustarAltoModal();
        document.addEventListener('keydown', teclaModal);
        addEventListener('resize', ajustarAltoModal);
        modal.querySelector('[data-aepx-cerrar]').focus();
    }
    function cerrarModal() {
        if (modal.hidden) return;
        modal.hidden = true;
        document.body.style.overflow = '';
        document.removeEventListener('keydown', teclaModal);
        removeEventListener('resize', ajustarAltoModal);
        if (abrioDesde) abrioDesde.focus();
    }
    modal.addEventListener('click', e => { 
        if (e.target === modal) cerrarModal(); 
    });          // clic en el fondo
    matchMedia('(max-width: 1023px)').addEventListener('change', e => { if (e.matches) cerrarModal(); });

    
    // ── 13. Descargar reporte: PDF (jsPDF), Excel (SheetJS) o .zip con un PNG por gráfica (JSZip) ──
    // Usa exactamente lo que hay en pantalla: filtros, ocultos, agrupación, medida y unidad de la tendencia.
    const reporte = document.getElementById('aer');
    const SECC = ['kpi', 'par', 'tab', 'ten', 'det'];
    const EXT  = { pdf: 'pdf', xlsx: 'xlsx', png: 'zip' };
    const estadoR = { fmt: 'pdf', ori: 'h', sec: { kpi: true, par: true, tab: false, ten: true, det: false }, nombre: null };
    let reporteDesde = null;

    const plural = (n, uno, varios) => (n === 1 ? uno : varios).replace('{n}', num(n));
    const disponible = s => estadoR.fmt !== 'png' || s === 'par' || s === 'ten';   // Imagen: solo las gráficas
    function seccionesActivas() {
        const s = {};
        SECC.forEach(k => { s[k] = estadoR.sec[k] && disponible(k); });
        return s;
    }
    const resumenFiltros = () => T.resumen.map(r => r.v).join(' · ');
    const ocultosTxt = () => totalOcultos() ? plural(totalOcultos(), T.oculto, T.ocultos) : T.sinOcultos;
    const nombresOcultos = () => GRUPOS.flatMap(dim =>
        [...ocultos[dim]].map(i => `${T.grupos[dim].col}: ${nombre(dim, i)}`)).join('; ');
    const tituloPareto = () => `${estado.medida === 'min' ? T.titMin : T.titParos} · ${T.grupos[estado.grupo].titulo}`;
    const tituloTendencia = () => T.tendTitulo[estado.tu].replace('{a}', anioT);

    function semanaIsoDe(fecha) {                            // [año ISO, semana] de una fecha 'YYYY-MM-DD'
        const t = new Date(fecha + 'T00:00:00Z');
        t.setUTCDate(t.getUTCDate() + 3 - (t.getUTCDay() + 6) % 7);   // jueves de esa semana
        const a = t.getUTCFullYear();
        return [a, 1 + Math.round((t - (lunesIso(a, 1).getTime() + 3 * DIA)) / (7 * DIA))];
    }
    function nombreSugerido() {
        if (P.sel && P.sel[0] === 'mes') return `analisis-paros_${P.sel[1]}-${String(P.sel[2]).padStart(2, '0')}`;
        const [a, s1] = semanaIsoDe(P.desde);
        const s2      = semanaIsoDe(P.hasta)[1];
        return `analisis-paros_${a}-S${String(s1).padStart(2, '0')}-S${String(s2).padStart(2, '0')}`;
    }
    function nombreFinal() {
        const base = (document.getElementById('aer-archivo').value || '').replace(/\.(pdf|xlsx|zip)$/i, '')
            .replace(/[\\/:*?"<>|]+/g, '-').trim() || nombreSugerido();
        return base + '.' + EXT[estadoR.fmt];
    }

    function paginasPdf(sec, p, k) {                         // estimado: mm de contenido por hoja carta
        const horizontal = estadoR.ori === 'h';
        const ancho = horizontal ? 252 : 188;
        const util  = horizontal ? 160 : 225;
        let mm = 0;
        if (sec.kpi) mm += 32;
        if (sec.par) mm += 14 + ancho * 0.42;
        if (sec.tab) mm += 14 + 6.5 * (p.filas.length + 1);
        if (sec.ten) mm += 14 + ancho * 0.3;
        if (sec.det) mm += 14 + 6 * (k.paros + 1);
        return Math.max(1, Math.ceil(mm / util));
    }

    function htmlPrevia(sec, p, k) {
        let h = `<div class="aer-pv-cab"><i></i><b>${esc(T.repTitulo)}</b><span>${esc(new Date().toLocaleDateString(lang))}</span></div>`
            + `<p class="aer-pv-fil">${esc(resumenFiltros())}</p>`;
        if (sec.kpi) h += `<div class="aer-pv-kpis"><span>${num(k.paros)}</span><span>${num(k.min)}</span><span>${num(k.prom)}</span>`
            + `<span class="t">${esc(k.top < 0 ? '—' : nombre('falla', k.top))}</span></div>`;
        if (sec.par) {
            const cols = columnas(p).slice(0, 7), max = cols.length ? cols[0].v : 1;
            h += `<div class="aer-pv-caja"><b>${esc(tituloPareto())}</b><div class="aer-pv-barras">`
                + cols.map(c => `<i class="${c.dentro ? 'in' : ''}" style="height:${Math.round(c.v / max * 100)}%"></i>`).join('') + '</div></div>';
        }
        if (sec.tab) h += '<div class="aer-pv-filas">' + [90, 60, 45, 35, 22].map(w =>
            `<span><i></i><i class="in" style="width:${w / 3}px"></i></span>`).join('') + '</div>';
        if (sec.ten) {
            const b = ultimaSerie ? ultimaSerie.barras : [], max = Math.max(1, ...b.map(x => x.v));
            h += `<div class="aer-pv-caja"><b>${esc(tituloTendencia())}</b><div class="aer-pv-tend">`
                + b.map(x => `<i style="height:${Math.round(x.v / max * 100)}%"></i>`).join('') + '</div></div>';
        }
        if (sec.det) h += `<b class="aer-pv-det">${esc(T.secNombre.det)} (${num(k.paros)})</b><div class="aer-pv-lineas">${'<i></i>'.repeat(5)}</div>`;
        return h;
    }

    function pintarReporte() {
        const fmt = estadoR.fmt;
        const sec = seccionesActivas();
        const p = calcularPareto();
        const k = calcularKpis();
        reporte.querySelectorAll('[data-aer-control]').forEach(g => g.querySelectorAll('[role="radio"]').forEach(b => {
            const si = b.dataset.valor === estadoR[g.dataset.aerControl];
            b.setAttribute('aria-checked', si ? 'true' : 'false');
            b.tabIndex = si ? 0 : -1;
        }));
        const grupoMin = T.grupos[estado.grupo].col.toLocaleLowerCase(lang);
        const desc = {
            kpi: T.secDesc.kpi,
            par: T.secDesc.par.replace('{g}', grupoMin).replace('{m}', T.medida[estado.medida]),
            tab: T.secDesc.tab.replace('{n}', num(p.filas.length)).replace('{g}', T.grupos[estado.grupo].plural),
            ten: T.secDesc.ten.replace('{u}', T.unidad[estado.tu]).replace('{a}', estado.tu === 'anio' ? T.todosAnios : anioT),
            det: T.secDesc.det.replace('{n}', num(k.paros)),
        };
        SECC.forEach(s => {
            const caja = reporte.querySelector(`[data-sec="${s}"]`);
            const ok   = disponible(s);
            caja.disabled = !ok;
            caja.checked = sec[s];
            caja.closest('.aer-sec').classList.toggle('no-disponible', !ok);
            reporte.querySelector(`[data-sec-desc="${s}"]`).textContent = ok ? desc[s] : T.noImagen;
        });
        const n = SECC.filter(s => sec[s]).length;
        poner('aer-sec-n', T.secciones.replace('{n}', n).replace('{m}', SECC.filter(disponible).length));
        document.getElementById('aer-ori').hidden = fmt !== 'pdf';

        const archivoInput = document.getElementById('aer-archivo');
        if (estadoR.nombre === null) {
            archivoInput.value = nombreSugerido() + '.' + EXT[fmt];
        }
        else {
            archivoInput.value = estadoR.nombre = estadoR.nombre.replace(/\.(pdf|xlsx|zip)$/i, '') + '.' + EXT[fmt];
        }

        document.getElementById('aer-aviso-txt').innerHTML = esc(T.aviso)
            .replace('{f}', `<b>${esc(resumenFiltros())}</b>`)
            .replace('{m}', `<b>${esc(T.medida[estado.medida])}</b>`)
            .replace('{g}', `<b>${esc(grupoMin)}</b>`)
            .replace('{o}', totalOcultos() ? `<b>${esc(ocultosTxt())}</b>.` : esc(T.sinOcultos));

        const hojas = 1 + [sec.kpi, sec.par || sec.tab, sec.ten, sec.det].filter(Boolean).length;
        poner('aer-paginas', !n ? '' : fmt === 'pdf' ? plural(paginasPdf(sec, p, k), T.pagina, T.paginas)
            : fmt === 'xlsx' ? T.hojas.replace('{n}', hojas) : plural(n, T.imagen, T.imagenes));
        const hoja = document.getElementById('aer-hoja');
        hoja.classList.toggle('vertical', fmt === 'pdf' && estadoR.ori === 'v');
        hoja.innerHTML = htmlPrevia(sec, p, k);
        poner('aer-nota', T.notaFmt[fmt]);
        poner('aer-pie-nota', n ? '' : T.pickOne);

        const btn = document.getElementById('aer-descargar');
        if (!btn.classList.contains('generando')) {
            btn.disabled = !n;
            btn.querySelector('span').textContent = T.descargarFmt[fmt];
        }
    }

    // Imagen de un pedazo de HTML: se pinta fuera de pantalla y se captura en tema claro (papel blanco)
    async function imagenDe(html, ancho) {
        const caja = document.createElement('div');
        caja.className = 'ae-captura';
        caja.style.width = ancho + 'px';
        caja.innerHTML = html;
        raiz.appendChild(caja);
        try {
            const h2c = await cargar('html2canvas');
            return await h2c(caja, { scale: 2, backgroundColor: '#FFFFFF',
                onclone: doc => doc.documentElement.setAttribute('data-theme', 'light') });
        } finally {
            caja.remove();
        }
    }
    const htmlTendencia = () => '<div class="aet-cuerpo">'
        + document.querySelector('.aet-cuerpo').innerHTML.replace(/ id="[^"]*"/g, '') + '</div>';
    const cabeceraImagen = titulo => `<div class="ae-captura-cab"><b>${esc(titulo)}</b><span>${esc(resumenFiltros())} · ${esc(ocultosTxt())}</span></div>`;

    const fechaDMY = iso => iso.split('-').reverse().join('/');
    const filaDetalle = f => [fechaDMY(f[0]), f[1], f[2], f[3], f[4], f[5], f[6], f[7] || T.sinAtendio, f[8],
        T.estatusNom[f[9]] || f[9], f[10]];

    async function hacerPdf(sec, archivoNombre, detalle) {
        const { jsPDF } = await cargar('jspdf');
        const doc = new jsPDF({ orientation: estadoR.ori === 'h' ? 'landscape' : 'portrait', unit: 'mm', format: 'letter' });
        const W = doc.internal.pageSize.getWidth();
        const H = doc.internal.pageSize.getHeight();
        const M = 14, ANCHO = W - 2 * M;
        const generado = T.repGenerado.replace('{f}', new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeStyle: 'short' }).format(new Date()))
            .replace('{u}', T.usuario);
        const filtros = T.resumen.map(r => `${r.l}: ${r.v}`).join(' · ') + ' · ' + ocultosTxt();
        let y = 0;

        function cabecera() {
            doc.setFont('helvetica', 'bold'); 
            doc.setFontSize(14); 
            doc.setTextColor(30, 32, 51);
            doc.text(T.repTitulo, M, M + 3);
            doc.setFont('helvetica', 'normal'); 
            doc.setFontSize(8); 
            doc.setTextColor(94, 97, 117);
            doc.text(generado, W - M, M + 3, { align: 'right' });
            const lineas = doc.splitTextToSize(filtros, ANCHO);
            doc.text(lineas, M, M + 9);
            y = M + 9 + lineas.length * 3.5;
            doc.setDrawColor(226, 227, 238); doc.line(M, y, W - M, y);
            y += 6;
        }
        const cabe = h => { 
            if (y + h > H - M - 4) { 
                doc.addPage(); 
                cabecera(); 
            } 
        };

        function tituloSeccion(t) {
            cabe(16);
            doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(30, 32, 51);
            doc.text(t, M, y + 4);
            y += 8;
        }

        function nota(t) {
            cabe(8);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(94, 97, 117);
            doc.text(t, M, y + 4);
            y += 10;
        }

        function imagen(lienzo) {
            let w = ANCHO;
            let h = w * lienzo.height / lienzo.width;
            const maxH = H - 2 * M - 30;
            if (h > maxH) { w = w * maxH / h; h = maxH; }
            cabe(h);
            doc.addImage(lienzo.toDataURL('image/jpeg', 0.9), 'JPEG', M, y, w, h);   // JPEG: el PDF pesa ~20 veces menos
            y += h + 6;
        }

        const celda = (t, x, w, yy, der) => der ? doc.text(t, x + w - 1, yy, { align: 'right' }) : doc.text(t, x + 1, yy);
        function tabla(cols, filas, op = {}) {
            const ws = cols.map(c => c.w * ANCHO), letra = op.letra || 8;
            function cab() {
                cabe(14);
                doc.setFillColor(240, 241, 247); doc.rect(M, y, ANCHO, 6.5, 'F');
                doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(94, 97, 117);
                let x = M;
                cols.forEach((c, i) => { celda(String(c.t).toUpperCase(), x, ws[i], y + 4.3, c.der); x += ws[i]; });
                y += 6.5;
                doc.setFont('helvetica', 'normal'); doc.setFontSize(letra);
            }
            cab();
            filas.forEach((fila, r) => {
                const lineas = fila.map((v, i) => doc.splitTextToSize(String(v === null || v === undefined ? '' : v), ws[i] - 2));
                const h = Math.max(...lineas.map(l => l.length)) * letra * 0.42 + 2.6;
                if (y + h > H - M - 4) { doc.addPage(); cabecera(); cab(); }
                let x = M;
                lineas.forEach((l, i) => {
                    doc.setTextColor(...(op.color ? op.color(r, i) : [30, 32, 51]));
                    celda(l, x, ws[i], y + 3.6, cols[i].der);
                    x += ws[i];
                });
                y += h;
                doc.setDrawColor(236, 237, 244); doc.line(M, y, M + ANCHO, y);
                if (op.corte && op.corte(r)) {                   // línea del 80%
                    cabe(7);
                    doc.setDrawColor(201, 210, 245); doc.setLineDashPattern([1.5, 1.2], 0);
                    doc.line(M, y + 3, M + ANCHO, y + 3);
                    doc.setLineDashPattern([], 0);
                    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5);
                    const tw = doc.getTextWidth(op.corteTxt) + 4;
                    doc.setFillColor(255, 255, 255); doc.rect(M + ANCHO / 2 - tw / 2, y + 0.8, tw, 4.4, 'F');
                    doc.setTextColor(44, 68, 168); doc.text(op.corteTxt, M + ANCHO / 2, y + 4.2, { align: 'center' });
                    doc.setFont('helvetica', 'normal'); doc.setFontSize(letra);
                    y += 6;
                }
            });
            y += 5;
        }

        cabecera();
        const p     = calcularPareto();
        const enMin = estado.medida === 'min';
        if (sec.kpi) {
            tituloSeccion(T.secNombre.kpi);
            const k = calcularKpis();
            const caja = (ANCHO - 9) / 4;
            let h = 20;
            cabe(h);
            [[T.kpi.paros, num(k.paros), T.kpiSub.paros], [T.kpi.min, num(k.min) + ' min', horasTxt(k.min)],
             [T.kpi.prom, num(k.prom) + ' min', T.kpiSub.prom], [T.kpi.top, k.top < 0 ? '—' : nombre('falla', k.top), topSubTxt(k)]]
                .forEach((d, i) => {
                    const x = M + i * (caja + 3);
                    doc.setDrawColor(226, 227, 238); doc.setFillColor(250, 251, 254); doc.roundedRect(x, y, caja, h, 2, 2, 'FD');
                    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(94, 97, 117);
                    doc.text(d[0].toUpperCase(), x + 3, y + 5);
                    doc.setFontSize(i === 3 ? 9.5 : 13); doc.setTextColor(30, 32, 51);
                    doc.text(doc.splitTextToSize(d[1], caja - 6)[0], x + 3, y + 11.5);
                    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(94, 97, 117);
                    doc.text(doc.splitTextToSize(d[2], caja - 6)[0] || '', x + 3, y + 16.5);
                });
            y += h + 6;
        }
        if (sec.par) {
            tituloSeccion(tituloPareto());
            if (p.filas.length) imagen(await imagenDe(htmlGrafica(p), 1100)); else nota(mensajeVacio());
        }
        if (sec.tab) {
            tituloSeccion(sec.par ? T.secNombre.tab : tituloPareto());
            if (!p.filas.length) nota(mensajeVacio());
            else tabla(
                [{ t: '#', w: 0.05, der: true }, { t: T.grupos[estado.grupo].col, w: 0.45 },
                 { t: enMin ? T.colMin : T.colParos, w: 0.18, der: true }, { t: enMin ? T.ejeParos : T.ejeMin, w: 0.16, der: true },
                 { t: T.acumulado, w: 0.16, der: true }],
                p.filas.map((r, i) => [i + 1, r.nombre, enMin ? num(r.v) + ' min' : parosTxt(r.v),
                    enMin ? parosTxt(r.paros) : num(r.min) + ' min', fmt1.format(r.cum) + '%']),
                {
                    color: (r, i) => i !== 4 ? [30, 32, 51]
                        : p.filas[r].cerca ? [168, 50, 42] : p.filas[r].dentro ? [44, 68, 168] : [94, 97, 117],
                    corte: r => p.filas[r].dentro && p.filas[r + 1] && !p.filas[r + 1].dentro,
                    corteTxt: enMin ? T.corteMin : T.corteParos,
                });
        }
        if (sec.ten) {
            tituloSeccion(tituloTendencia());
            imagen(await imagenDe(htmlTendencia(), 1100));
        }
        if (sec.det) {
            tituloSeccion(`${T.secNombre.det} (${num(detalle.length)})`);
            if (!detalle.length) nota(T.repSinDatos);
            else {
                const fr = estadoR.ori === 'h' ? [0.08, 0.05, 0.05, 0.1, 0.13, 0.22, 0.12, 0.12, 0.05, 0.08]
                                               : [0.1, 0.06, 0.05, 0.1, 0.13, 0.2, 0.12, 0.11, 0.06, 0.07];
                tabla(T.detCols.slice(0, 10).map((t, i) => ({ t, w: fr[i], der: i === 8 })),
                    detalle.map(f => filaDetalle(f).slice(0, 10)), { letra: estadoR.ori === 'h' ? 7.5 : 6.5 });
            }
        }
        const total = doc.getNumberOfPages();
        for (let i = 1; i <= total; i++) {
            doc.setPage(i);
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(154, 156, 174);
            doc.text(T.repPagina.replace('{i}', i).replace('{n}', total), W / 2, H - 7, { align: 'center' });
        }
        doc.save(archivoNombre);
    }

    async function hacerExcel(sec, archivoNombre, detalle) {
        const X = await cargar('XLSX'), libro = X.utils.book_new();
        const hoja = (nombreHoja, filas, anchos) => {
            const ws = X.utils.aoa_to_sheet(filas);
            ws['!cols'] = anchos.map(wch => ({ wch }));
            X.utils.book_append_sheet(libro, ws, nombreHoja);
        };
        const k = calcularKpis();
        if (sec.kpi) hoja(T.hojasNombre.kpi, [[T.xlsIndicador, T.xlsValor], [T.kpi.paros, k.paros], [T.kpi.min, k.min],
            [T.kpi.prom, k.prom], [T.kpi.top, k.top < 0 ? '' : nombre('falla', k.top)], [T.kpi.top + ' (min)', k.topMin]], [28, 40]);
        if (sec.par || sec.tab) hoja(T.hojasNombre.par, filasExcelPareto(calcularPareto()), [40, 12, 10, 14, 16]);
        if (sec.ten) hoja(T.hojasNombre.ten, [[T.xlsPeriodo, T.ejeMin]].concat(ultimaSerie.barras.map(b => [b.p, b.v])), [24, 12]);
        if (sec.det) hoja(T.hojasNombre.det, [T.detCols].concat(detalle.map(filaDetalle)), [12, 8, 7, 22, 24, 34, 22, 22, 9, 12, 30]);
        hoja(T.hojasNombre.fil, [[T.xlsFiltro, T.xlsValor]].concat(T.resumen.map(r => [r.l, r.v]), [
            [T.xlsMedido, T.medida[estado.medida]], [T.xlsAgrupado, T.grupos[estado.grupo].col],
            [T.xlsOcultos, nombresOcultos() || '—']]), [24, 70]);
        X.writeFile(libro, archivoNombre);
    }

    async function hacerZip(sec, archivoNombre) {
        const Z   = await cargar('JSZip');
        const zip = new Z();
        const p   = calcularPareto();
        const agregar = (nombreImg, lienzo) => zip.file(nombreImg, lienzo.toDataURL('image/png').split(',')[1], { base64: true });
        if (sec.par && p.filas.length)
            agregar(`pareto_${estado.grupo}.png`, await imagenDe(cabeceraImagen(tituloPareto()) + htmlGrafica(p), 1200));
        if (sec.ten)
            agregar(`tendencia_${estado.tu}${estado.tu === 'anio' ? '' : '_' + anioT}.png`,
                await imagenDe(cabeceraImagen(tituloTendencia()) + htmlTendencia(), 1200));
        const url = URL.createObjectURL(await zip.generateAsync({ type: 'blob' }));
        bajarUrl(url, archivoNombre);
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }

    async function descargarReporte() {
        const sec = seccionesActivas();
        if (!SECC.some(s => sec[s])) return;
        const btn = document.getElementById('aer-descargar');
        btn.disabled = true;
        btn.classList.add('generando');
        btn.querySelector('span').textContent = T.generando;
        try {
            const archivoNombre = nombreFinal();
            let detalle = [];
            if (sec.det && estadoR.fmt !== 'png') {              // mismos filtros y ocultos (ya van en la URL)
                const u = new URL(location.href);
                u.searchParams.set('detalle', '1');
                const r = await fetch(u, { credentials: 'same-origin' });
                if (!r.ok) throw new Error('detalle ' + r.status);
                detalle = (await r.json()).paros;
            }
            
            if (estadoR.fmt === 'pdf') await hacerPdf(sec, archivoNombre, detalle);
            else if (estadoR.fmt === 'xlsx') await hacerExcel(sec, archivoNombre, detalle);
            else await hacerZip(sec, archivoNombre);
            btn.classList.remove('generando');
            cerrarReporte();
            if (typeof window.showToast === 'function') window.showToast(T.reporteListo, 'success');
        } catch (err) {
            if (typeof window.showToast === 'function') window.showToast(T.errorDescarga, 'error');
        } finally {
            btn.classList.remove('generando');
            pintarReporte();                                 // el botón vuelve a su texto
        }
    }

    function teclaReporte(e) {
        if (e.key === 'Escape') { 
            e.preventDefault(); 
            cerrarReporte(); 
            return; 
        }
        if (e.key === 'Tab') atraparFoco(e, reporte);
    }

    function abrirReporte(boton) {
        reporteDesde = boton;
        estadoR.nombre = null;                               // nombre sugerido según el Período actual
        pintarReporte();
        reporte.hidden = false;
        document.body.style.overflow = 'hidden';
        document.addEventListener('keydown', teclaReporte);
        reporte.querySelector('[data-aer-control="fmt"] [aria-checked="true"]').focus();
    }

    function cerrarReporte() {
        if (reporte.hidden) return;
        reporte.hidden = true;
        document.body.style.overflow = '';
        document.removeEventListener('keydown', teclaReporte);
        if (reporteDesde) reporteDesde.focus();
    }

    document.getElementById('ae-btn-reporte').addEventListener('click', e => abrirReporte(e.currentTarget));
    reporte.addEventListener('click', e => {
        if (e.target.closest('[data-aer-cerrar]')) { 
            cerrarReporte(); 
            return; 
        }
        const op = e.target.closest('[data-aer-control] [data-valor]');
        if (op) { 
            estadoR[op.closest('[data-aer-control]').dataset.aerControl] = op.dataset.valor; 
            pintarReporte(); 
            return; 
        }
        if (e.target.closest('#aer-descargar')) descargarReporte();
    });
    reporte.addEventListener('change', e => {
        const caja = e.target.closest('[data-sec]');
        if (caja) { 
            estadoR.sec[caja.dataset.sec] = caja.checked; 
            pintarReporte(); 
        }
    });
    reporte.addEventListener('input', e => { if (e.target.id === 'aer-archivo') estadoR.nombre = e.target.value; });
    matchMedia('(max-width: 1023px)').addEventListener('change', e => { if (e.matches) cerrarReporte(); });

    // ── 14. Pintar todo y eventos de la vista ───────────────────────────────
    function pintarTodo() {
        pintarControles();
        pintarKpis();
        pintarOcultos();
        pintarPareto();
        pintarTendencia();
        pintarTarjetas();
    }

    // Segmented (Medir por, Vista y, en el modal, Agrupar por): clic y flechas (patrón radiogroup)
    document.addEventListener('click', e => {
        const abrir = e.target.closest('[data-aepx-abrir]');
        if (abrir) { 
            abrirModal(abrir); 
            return; 
        }
        if (e.target.closest('[data-aepx-cerrar]')) { 
            cerrarModal(); 
            return; 
        }
        const op = e.target.closest('[data-aep-control] [data-valor]');
        if (op) {
            estado[op.closest('[data-aep-control]').dataset.aepControl] = op.dataset.valor;
            guardar();
            pintarTodo();
            return;
        }
        const anio = e.target.closest('[data-aet-anio]');
        if (anio) { 
            anioT += Number(anio.dataset.aetAnio); 
            pintarTendencia(); 
            return; 
        }
        const col = e.target.closest('[data-aet-i]');
        if (col) { 
            ir(ultimaSerie.barras[Number(col.dataset.aetI)].ir, P.claves); 
            return; 
        }  
        const bajarT = e.target.closest('[data-aet-descargar]');
        if (bajarT) { 
            descargarTendencia(bajarT); 
            return; 
        }
        const bajar = e.target.closest('[data-aep-descargar]');
        if (bajar) descargarPareto(bajar);
    });
    document.addEventListener('keydown', e => {
        const op = e.target.closest && e.target.closest('[data-aep-control] [role="radio"], [data-aer-control] [role="radio"]');
        if (!op || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
        const ops = [...op.parentElement.querySelectorAll('[role="radio"]')];
        let i = ops.indexOf(op);
        if (e.key === 'Home') i = 0;
        else if (e.key === 'End') i = ops.length - 1;
        else i = (i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + ops.length) % ops.length;
        e.preventDefault();
        ops[i].click();
        ops[i].focus();
    });

    // ── 15. Descargar: PNG de la gráfica o Excel de la tabla (librerías solo al primer uso) ──
    const LIBS = {
        html2canvas: 'https://cdn.jsdelivr.net/npm/html2canvas-pro@2.4.0/dist/html2canvas-pro.min.js',
        XLSX:        'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
        jspdf:       'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
        JSZip:       'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    };
    const cargando = {};
    function cargar(global) {
        if (window[global]) return Promise.resolve(window[global]);
        return cargando[global] || (cargando[global] = new Promise((ok, mal) => {
            const s = document.createElement('script');
            s.src = LIBS[global];
            s.onload = () => ok(window[global]);
            s.onerror = () => { delete cargando[global]; s.remove(); mal(new Error(global)); };
            document.head.appendChild(s);
        }));
    }
    const hoyLocal = () => {                                 // toISOString es UTC: de noche daba el día siguiente
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const archivo = ext => `pareto_${estado.grupo}_${hoyLocal()}.${ext}`;
    function bajarUrl(url, nombreArchivo) {
        const a = document.createElement('a');
        a.href = url; 
        a.download = nombreArchivo;
        a.click();
    }

    const filasExcelPareto = p => [[T.xlsNombre, T.ejeMin, T.ejeParos, T.acumulado, T.xlsDentro]].concat(
        p.filas.map(r => [r.nombre, r.min, r.paros, Math.round(r.cum * 10) / 10, r.dentro ? T.si : T.no]));

    async function bajarPng(elemento, fondoDe, nombreArchivo) {
        const h2c = await cargar('html2canvas');
        const lienzo = await h2c(elemento, { scale: 2, backgroundColor: getComputedStyle(fondoDe).backgroundColor });
        bajarUrl(lienzo.toDataURL('image/png'), nombreArchivo);
    }

    async function descargarPareto(boton) {
        const p = ultimoPareto;
        if (!p || !p.filas.length) return;
        const ambito = boton.closest('[data-aep-ambito]');
        boton.disabled = true;
        try {
            if (estado.vista === 'graf') {
                await bajarPng(ambito.querySelector('.aep-graf'), ambito, archivo('png'));
            } else {
                const X = await cargar('XLSX');
                const libro = X.utils.book_new();
                X.utils.book_append_sheet(libro, X.utils.aoa_to_sheet(filasExcelPareto(p)), 'Pareto');
                X.writeFile(libro, archivo('xlsx'));
            }
        } catch (err) {
            if (typeof window.showToast === 'function') window.showToast(T.errorDescarga, 'error');
        } finally {
            boton.disabled = false;
        }
    }

    async function descargarTendencia(boton) {
        const tarjeta = boton.closest('.aet');
        boton.disabled = true;
        try {
            const sufijo = estado.tu === 'anio' ? '' : '_' + anioT;
            await bajarPng(tarjeta.querySelector('.aet-cuerpo'), tarjeta, `tendencia_${estado.tu}${sufijo}.png`);
        } catch (err) {
            if (typeof window.showToast === 'function') window.showToast(T.errorDescarga, 'error');
        } finally {
            boton.disabled = false;
        }
    }

    // ── 16. Barra de filtros: recarga con los parámetros nuevos ────────────
    function ir(cambios, quitar) {
        const url = new URL(location.href);              // conserva lo demás, ocultos incluidos
        (quitar || []).forEach(k => url.searchParams.delete(k));
        Object.entries(cambios || {}).forEach(([k, v]) => url.searchParams.set(k, v));
        location.assign(url);
    }
    raiz.querySelectorAll('[data-ae-param]').forEach(cont => cont.addEventListener('fs:cambio', e => {
        const param = cont.dataset.aeParam;
        const v = e.detail.value;
        if (param === 'periodo') ir(P.params[v], P.claves);
        else if (param === 'estatus') ir({ estatus: v });               // "" = Todos
        else ir(v ? { [param]: v } : {}, param === 'area' ? ['area', 'sub_area'] : [param]);   // otra área: su sub área ya no aplica
    }));
    raiz.querySelectorAll('[data-ae-paso]').forEach(b => b.addEventListener('click', () => ir(P[b.dataset.aePaso], P.claves)));

    // Período con ‹ ›: la semana, el mes o el año también se escriben a mano (Enter o al salir del campo)
    const camposPaso = [...raiz.querySelectorAll('.ae-paso-num')];
    camposPaso.forEach(campo => {
        campo.addEventListener('change', () => {
            const n = parseInt(campo.value, 10);
            if (!n || n < Number(campo.min) || n > Number(campo.max)) { campo.value = campo.defaultValue; return; }
            if (n === Number(campo.defaultValue)) return;
            const params = Object.assign({}, P.fijos);           // p. ej. el año de la semana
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

    // Rango personalizado: cada clic en el calendario cambia Desde/Hasta; se recarga al cerrarlo.
    const rango = document.getElementById('ae-rango');
    if (rango) {
        const desde = rango.querySelector('.dpr-desde-value');
        const hasta = rango.querySelector('.dpr-hasta-value');
        const pop   = rango.querySelector('.dpr-popover');
        const antes = desde.value + hasta.value;
        new MutationObserver(() => {
            if (!pop.classList.contains('dpr-abierto') && desde.value && hasta.value && desde.value + hasta.value !== antes)
                ir({ periodo: 'custom', fecha_desde: desde.value, fecha_hasta: hasta.value }, P.claves);
        }).observe(pop, { attributes: true, attributeFilter: ['class'] });
    }

    // ── 17. Inicio ──────────────────────────────────────────────────────────
    crearTarjetas();
    pintarTodo();
})();
