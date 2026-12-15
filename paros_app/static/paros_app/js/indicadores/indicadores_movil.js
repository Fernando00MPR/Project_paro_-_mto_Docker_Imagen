/* indicadores_movil.js — Indicadores de producción en celular (≤1023px), spec 38. SOLO CONSULTA.
   Vive en #ipm (_indicadores_movil.html). Los filtros son el formulario GET #ipm-form (recarga); el Target se
   guarda en el navegador con la misma clave que escritorio ('ind-filtro-target').
   Depende de: abrirModalConAnimacion / cerrarModalConAnimacion (base_menu.html) y date_picker.js.
   Documentación: docs/flujos/09-indicadores-produccion.md.

   indicadores_movil.js
   ├── 1. Arranque ─────────────────────── sin #ipm, no hace nada
   ├── 2. Hojas inferiores ─────────────── ipmAbrirHoja · cerrar con el fondo o Escape
   ├── 3. Filtros ──────────────────────── campos del Período · Target (localStorage) en el resumen del botón
   ├── 4. Chips de indicador ───────────── recarga con ese indicador · el activo se centra en el carrusel
   ├── 5. Datos y formato ──────────────── #ipm-datos (días, target, textos) · fmt · fueraDeTarget
   ├── 6. Tendencia ────────────────────── Sem / Mes / Año (endpoint de escritorio) · Semana desliza y muestra las últimas
   ├── 7. Período por día ──────────────── barras, línea del target, puntito en 0 · tocar una barra muestra su valor
   ├── 8. Detalle por día ──────────────── tarjetas (servidor): abrir / cerrar, una a la vez · se abre la primera con texto
   ├── 9. Qué tarjetas se ven ──────────── filtro Target (si hay target) · interruptor "Días sin registro" (localStorage 'ipm-sin-registro')
   └── 10. Exportar ────────────────────── Excel con los mismos encabezados que escritorio (IPE_TXT.excel) */
 (function () {
   'use strict';
    // ── 1. Arranque ──
    const raiz = document.getElementById('ipm');
    if (!raiz) return;

    // ── 2. Hojas inferiores ──
    window.ipmAbrirHoja = (id, e) => abrirModalConAnimacion(id, e);

    const hojas = [...document.querySelectorAll('.ipm-hoja')];
    hojas.forEach(h => h.addEventListener('click', e => { 
        if (e.target === h) cerrarModalConAnimacion(h.id); 
    }));
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        hojas.filter(h => h.style.display && h.style.display !== 'none').forEach(h => cerrarModalConAnimacion(h.id));
    });

    // ── 3. Filtros ──
    const form = document.getElementById('ipm-form');
    const selPeriodo = document.getElementById('ipm-periodo');
    function camposPeriodo() {
        document.querySelectorAll('[data-ipm-periodo]').forEach(el => { 
            el.hidden = el.dataset.ipmPeriodo !== selPeriodo.value; 
        });
    }
    selPeriodo.addEventListener('change', camposPeriodo);
    camposPeriodo();

    const CLAVE_TARGET = 'ind-filtro-target';      
    const selTarget = document.getElementById('ipm-target');
    let target = 'fuera';
    try { 
        target = localStorage.getItem(CLAVE_TARGET) || 'fuera'; 
    } catch (e) { /* sin storage */ }
    selTarget.value = target;

    const resto = document.getElementById('ipm-filtros-resto');
    resto.textContent += ' · ' + selTarget.options[selTarget.selectedIndex].text;
    form.addEventListener('submit', () => {
        try { 
            localStorage.setItem(CLAVE_TARGET, selTarget.value); 
        } catch (e) { /* sin storage */ }
    });

    // ── 4. Chips de indicador ──
    const chips = document.getElementById('ipm-chips');
    chips.querySelectorAll('[data-ipm-indicador]').forEach(b => b.addEventListener('click', () => {
        if (b.getAttribute('aria-checked') === 'true') return;
        document.getElementById('ipm-indicador').value = b.dataset.ipmIndicador;
        form.submit();
    }));
    const activo = chips.querySelector('[aria-checked="true"]');
    if (activo) chips.scrollLeft = activo.offsetLeft - (chips.clientWidth - activo.offsetWidth) / 2;

    
    // ── 5. Datos y formato ──
    const nodoDatos = document.getElementById('ipm-datos');
    const D = nodoDatos ? JSON.parse(nodoDatos.textContent) : null;
    if (!D) return;

    const TX = D.textos || {};
    const nf = new Intl.NumberFormat(document.documentElement.lang || 'es', { maximumFractionDigits: 1 });
    const fmt = v => nf.format(v);
    const enBarra = v => fmt(v) + (D.unidad === '%' ? '%' : '');      // en las barras solo el %; min y h van en el título
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    
    // Igual que escritorio: Downtime y MTTR fuera si ≥ target; Disponibilidad y MTBF si < target
    function fueraDeTarget(v) {
        if (v === null || v === undefined || D.target === null) return false;
        if (['downtime', 'mttr', 't_muerto_mant'].includes(D.indicador)) return v >= D.target;
        if (['disponibilidad', 'mtbf', 'eficiencia_skids'].includes(D.indicador)) return v < D.target;
        return false;
    }

    // ── 6. Tendencia ──
    const tend = document.getElementById('ipm-tend');
    let gran = 'semana';
    function cargarTendencia() {
        const p = new URLSearchParams({ 
            area:         D.area, 
            equipo:       D.equipo, 
            linea:        D.linea,
            sub_area:     D.subArea, 
            indicador:    D.indicador,
            granularidad: gran 
        });
        if (gran === 'anio') p.set('anio_inicio', D.anioInicio);
        document.getElementById('ipm-tend-nota').textContent = TX.cargando;
        fetch(tend.dataset.url + '?' + p, { credentials: 'same-origin' })
            .then(r => r.json())
            .then(d => { if (d.error) throw new Error(d.error); pintarTendencia(d); })
            .catch(() => {
                document.getElementById('ipm-tend-barras').replaceChildren();
                document.getElementById('ipm-tend-nota').textContent = TX.errorTendencia;
            });
    }
    function pintarTendencia(d) {
        const valores = d.valores || [], rangos = d.rangos || [];
        const max = Math.max(0, ...valores.filter(v => v !== null)) || 1;
        const cont = document.getElementById('ipm-tend-barras');
        cont.className = 'ipm-barras ipm-barras-' + gran;

        // Semana: el contenedor mide (nº de semanas ÷ 12) del ancho visible → siempre se ven 12 columnas
        cont.style.width = gran === 'semana' ? ((d.labels || []).length / 12 * 100) + '%' : '';
        cont.innerHTML = (d.labels || []).map((l, i) => {
            const v = valores[i];
            const [ini, fin] = rangos[i] || ['', ''];
            const sel = ini && ini <= D.hasta && fin >= D.desde;              // cae en el Período de los filtros
            const etiqueta = gran === 'mes' ? l.charAt(0).toUpperCase() : l;  // meses: E F M…
            const valor = v === null ? '' : `<span class="ipm-v${v === 0 ? ' cero' : ''}">${esc(enBarra(v))}</span>`;
            const barra = v ? `<i style="height:${(v / max * 85).toFixed(1)}%"></i>` : '';
            return `<div class="ipm-col${sel ? ' sel' : ''}"><div class="ipm-col-graf">${valor}${barra}</div><span class="ipm-x">${esc(etiqueta)}</span></div>`;
        }).join('');
        const anio = rangos.length ? rangos[rangos.length - 1][0].slice(0, 4) : '';
        document.getElementById('ipm-tend-sub').textContent =
            gran === 'semana' ? TX.porSemana.replace('{anio}', anio) : gran === 'mes' ? TX.porMes.replace('{anio}', anio) : TX.porAnio;
        document.getElementById('ipm-tend-nota').textContent = gran === 'semana' ? TX.notaSemanas : (d.periodo_label || '');

        const scroll = document.getElementById('ipm-tend-scroll');
        scroll.scrollLeft = scroll.scrollWidth;
        // Semana: se ven las últimas 12. Se mueve tras pintar (el ancho en % aún no está calculado al armar el HTML)
        requestAnimationFrame(() => { scroll.scrollLeft = scroll.scrollWidth; });
    }
    if (tend) {
        tend.querySelectorAll('[data-ipm-gran]').forEach(b => b.addEventListener('click', () => {
            if (b.dataset.ipmGran === gran) return;
            gran = b.dataset.ipmGran;
            tend.querySelectorAll('[data-ipm-gran]').forEach(x => x.setAttribute('aria-checked', x === b ? 'true' : 'false'));
            cargarTendencia();

            // Al girar el teléfono cambia el ancho: la semana actual vuelve a quedar a la vista
            window.addEventListener('resize', () => {
                const sc = document.getElementById('ipm-tend-scroll');
                if (gran === 'semana') sc.scrollLeft = sc.scrollWidth;
            });
        }));
        cargarTendencia();
    }

    // ── 7. Período por día ──
    const graf = document.getElementById('ipm-dia-graf');
    if (graf) {
        const dias = D.dias;
        const valores = dias.map(x => x.v).filter(v => v !== null);
        const max = Math.max(0, ...valores, D.target || 0) * 1.15 || 1;
        const conValor = graf.clientWidth / Math.max(dias.length, 1) >= 18;  // barras angostas: el valor va al tocarlas
        let html = D.target !== null ? `<b class="ipm-target" style="bottom:${(D.target / max * 100).toFixed(1)}%"></b>` : '';
        html += dias.map((x, i) => {
            const fuera = fueraDeTarget(x.v);
            const alto = x.v ? (x.v / max * 100).toFixed(1) : 0;
            const marca = x.r && x.v === 0 ? '<em></em>' : (x.v ? `<i class="${fuera ? 'fuera' : ''}" style="height:${alto}%"></i>` : '');
            const valor = conValor && x.v ? `<span class="ipm-v${fuera ? ' fuera' : ''}" style="bottom:calc(${alto}% + 2px)">${esc(enBarra(x.v))}</span>` : '';
            return `<button type="button" class="ipm-dia" data-i="${i}" aria-label="${esc(x.f)}">${marca}${valor}</button>`;
        }).join('');
        graf.innerHTML = html;
        // Eje X: solo 1, 5, 10, 15…; los días con registro en negritas
        document.getElementById('ipm-dia-x').innerHTML = dias.map(x => {
            const n = parseInt(x.d, 10);
            return `<span class="${x.r ? 'r' : ''}">${n === 1 || n % 5 === 0 ? n : ''}</span>`;
        }).join('');
        // Tocar una barra: su valor debajo de la gráfica
        const info = document.getElementById('ipm-dia-info');
        graf.addEventListener('click', e => {
            const b = e.target.closest('.ipm-dia');
            if (!b) return;

            const x = dias[+b.dataset.i];
            graf.querySelectorAll('.ipm-dia').forEach(y => y.classList.toggle('activa', y === b));

            const estado = D.target !== null && x.v !== null ? ' · ' + (fueraDeTarget(x.v) ? TX.fuera : TX.dentro) : '';
            info.textContent = x.f + ' · ' + x.s + ' · ' + (x.r && x.v !== null ? fmt(x.v) + D.unidad + estado : TX.sinRegistro);
        });
    }

    
    // ── 8. Detalle por día (tarjetas, solo consulta) ──
    const listaDias = document.getElementById('ipm-dias');
    if (listaDias) {
        const abrirTarjeta = (btn, abrir) => {
            btn.setAttribute('aria-expanded', abrir ? 'true' : 'false');
            document.getElementById(btn.getAttribute('aria-controls')).hidden = !abrir;
        };
        listaDias.addEventListener('click', e => {
            const btn = e.target.closest('button.ipm-diac-btn');
            if (!btn) return;

            const abrir = btn.getAttribute('aria-expanded') !== 'true';
            listaDias.querySelectorAll('button.ipm-diac-btn[aria-expanded="true"]').forEach(b => abrirTarjeta(b, false));  // una a la vez
            abrirTarjeta(btn, abrir);
        });

        // ── 9. Qué tarjetas se ven: filtro Target y días sin registro ──
        const btnSin = document.getElementById('ipm-mostrar-sin');
        let verSin = false;
        try { 
            verSin = localStorage.getItem('ipm-sin-registro') === '1'; 
        } catch (e) { /* sin storage */ }
        function pintarVisibles() {
            const t = selTarget.value;
            let visibles = 0;
            listaDias.querySelectorAll('.ipm-diac').forEach(c => {
                let ver;
                if (c.classList.contains('sin')) {
                    ver = verSin;
                } else if (D.target === null) {
                    // sin target: se ven todos
                    ver = true;
                } else {
                    ver = t === 'todos' || (t === 'fuera' ? c.dataset.fuera === '1' : c.dataset.fuera === '0');
                }
                c.hidden = !ver;
                if (ver && !c.classList.contains('sin')) visibles++;
            });
            document.getElementById('ipm-dias-vacio').hidden = visibles > 0;
            btnSin.setAttribute('aria-checked', verSin ? 'true' : 'false');      // interruptor "Días sin registro"
        }
        btnSin.addEventListener('click', () => {
            verSin = !verSin;
            try { 
                localStorage.setItem('ipm-sin-registro', verSin ? '1' : '0'); 
            } catch (e) { /* sin storage */ }
            pintarVisibles();
        });
        pintarVisibles();
        // Abierta al cargar: la primera visible que tenga problema o alguna acción escrita
        const primera = listaDias.querySelector('.ipm-diac[data-texto]:not([hidden]) button.ipm-diac-btn');
        if (primera) abrirTarjeta(primera, true);
    }

    // ── 10. Exportar (Excel con los mismos encabezados que escritorio) ──
    window.ipmExportar = function () {
        if (typeof XLSX === 'undefined') return;
        const T = window.IPE_TXT || {}, est = T.estatus || {};
        const cab = (T.excel || []).slice();
        cab.splice(3, 0, D.indLabel);                       // la columna del indicador va en la 4.ª posición
        
        const filas = [cab];
        D.dias.filter(x => x.r).forEach(x => {
            const a = x.a || {};
            const fase = k => [a[k + '_accion'] || '', a[k + '_fecha_inicio'] || '', a[k + '_fecha_fin'] || '', est[a[k + '_estatus']] || ''];
            filas.push([x.f, x.dn, D.equipoTxt, x.v === null ? '—' : x.v, a.problema || '',
                ...fase('cont'), ...fase('corr'), ...fase('prev'), a.responsable || '']);
        });

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), D.indLabel.slice(0, 31));
        XLSX.writeFile(wb, `Indicadores_${D.areaNombre}_${D.indicador.toUpperCase()}.xlsx`);
        cerrarModalConAnimacion('ipm-hoja-mas');
    };
})();
