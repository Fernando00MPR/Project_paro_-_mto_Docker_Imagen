/* qr_imprimir.js — Etiquetas QR del Plan (mto_app/qr/qr_imprimir.html).
   ├── 1. Filtros ─────────── buscador (rutina, código, equipo, locación: data-buscar), locación y tipo; los grupos
   │                          sin tarjetas visibles se ocultan. Todos los selectores son FilterSelect sin name
   │                          (mto_app/_filter_select.html): no recargan, avisan con "fs:cambio"
   ├── 2. Selección ───────── clic o Espacio/Enter en la tarjeta; Shift + clic marca/desmarca el rango desde la última;
   │                          casilla del grupo (✓ / – / vacía); "Seleccionar todas" / "Ninguna" (solo las visibles)
   ├── 3. Contadores ──────── "N de M seleccionadas" (barra y cada grupo) y el resumen de la barra fija:
   │                          etiquetas · hojas carta (según diseño y tamaño) · "Horizontal 100 × 60 mm"
   ├── 4. Diseño y tamaño ─── A · Horizontal, B · Vertical o C · Compacta; cada diseño tiene su FilterSelect de
   │                          tamaño (solo se ve el del diseño elegido). Los dos se recuerdan en el navegador
   ├── 5. Hoja ────────────── arma #qri-hoja con las visibles y marcadas, en el diseño y tamaño elegidos; a cada QR le
   │                          agrega su zona blanca y baja la letra de las etiquetas cuyo texto no cabe
   └── 6. Vista previa e Imprimir ── la previa muestra la hoja en lugar de las tarjetas; Imprimir (o Ctrl+P) arma la
                              hoja y abre el diálogo del navegador (ver @media print del CSS)
    Los textos vienen traducidos en data-txt-* de #qri; los diseños y tamaños, en data-disenos (DISENOS_ETIQUETA). */
(function () {
    const raiz = document.getElementById('qri');
    const contenedor = document.getElementById('qri-grupos');
    if (!raiz || !contenedor) return;

    const txt       = raiz.dataset;
    const tarjetas  = Array.from(contenedor.querySelectorAll('.qri-et'));
    const grupos    = Array.from(contenedor.querySelectorAll('.qri-grupo'));
    const buscador  = document.getElementById('qri-q');
    const fsLoc     = document.getElementById('qri-fs-loc');      // FilterSelect (mto_app/_filter_select.html)
    const fsTipo    = document.getElementById('qri-fs-tipo');
    const fsDiseno  = document.getElementById('qri-fs-diseno');
    const cajasTam  = Array.from(document.querySelectorAll('.qri-tam'));   // un FilterSelect de tamaño por diseño
    const fsTamDe   = d => document.getElementById('qri-fs-tam-' + d);
    
    // {"horizontal": {"nombre": "Horizontal", "tamanos": {"100x60": {w, h, k, n, q, texto}, …}}, …}
    const DISENOS   = JSON.parse(raiz.dataset.disenos);
    const cuenta    = document.getElementById('qri-cuenta');
    const resumen   = document.getElementById('qri-resumen');
    const sinRes    = document.getElementById('qri-sinres');
    const previa    = document.getElementById('qri-previa');
    const hoja      = document.getElementById('qri-hoja');
    const btnPrevia = document.getElementById('qri-previa-btn');
    const btnImp    = document.getElementById('qri-imprimir');
    const CLAVE_DISENO = 'qri_diseno';
    const CLAVE_TAM    = 'qri_tamano_';                     // + diseño: el tamaño elegido en cada uno
    let ultima = null;                                      // última tarjeta clicada (para Shift + clic)

    const marcada   = t => t.getAttribute('aria-checked') === 'true';
    const marcar    = (t, si) => t.setAttribute('aria-checked', si ? 'true' : 'false');
    const visibles  = () => tarjetas.filter(t => !t.hidden);
    const aImprimir = () => visibles().filter(marcada);
    const plural    = (n, una, varias) => n === 1 ? una : varias.replace('{n}', n);
    
    // Los textos traducidos se escapan antes de meterles las negritas con innerHTML
    const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    // Los FilterSelect van sin name (no recargan): su valor está en el input oculto y el texto elegido lo pone fijarFs
    const valorFs = fs => fs.querySelector('input[type="hidden"]').value;
     
    function fijarFs(fs, valor) {
        const ops = Array.from(fs.querySelectorAll('.fs-op'));
        const op  = ops.find(o => o.dataset.value === valor);
        if (!op) return;
        fs.querySelector('input[type="hidden"]').value = valor;
        ops.forEach(o => o.setAttribute('aria-selected', o === op ? 'true' : 'false'));
        
        const texto = op.querySelector('.fs-nombre').textContent.trim();
        fs.querySelector('.fs-valor').textContent = texto;
        fs.querySelector('.fs-btn').setAttribute('aria-label', fs.querySelector('.fs-label').textContent.trim() + ': ' + texto);
    }

    // Diseño y tamaño elegidos: {diseno, nombre, w, h, k, n, q, texto}
    function elegido() {
        const diseno = valorFs(fsDiseno);
        const d = DISENOS[diseno];
        return { diseno, nombre: d.nombre, ...d.tamanos[valorFs(fsTamDe(diseno))] };
    }

    // ── 3. Contadores ────────────────────────────────────────────────────
    function actualizar() {
        const vis = visibles();
        const n = vis.filter(marcada).length;
        cuenta.innerHTML = esc(txt.txtCuenta).replace('{n}', `<b>${n}</b>`).replace('{total}', vis.length);

        grupos.forEach(g => {
            const suyas = Array.from(g.querySelectorAll('.qri-et')).filter(t => !t.hidden);
            const m = suyas.filter(marcada).length;
            g.hidden = suyas.length === 0;
            g.querySelector('.qri-gcuenta').textContent = txt.txtCuenta.replace('{n}', m).replace('{total}', suyas.length);
            g.querySelector('.qri-gchk').setAttribute('aria-checked', m === 0 ? 'false' : m === suyas.length ? 'true' : 'mixed');
        });
        sinRes.hidden = vis.length > 0;

        if (n === 0) {
            resumen.textContent = txt.txtNinguna;
        } else {
            const e = elegido();
            const hojas = Math.ceil(n / e.n);
            const plantilla = n === 1 ? txt.txtResumenUna : txt.txtResumenVarias;
            resumen.innerHTML = esc(plantilla)
                .replace('{etiquetas}', `<b>${esc(plural(n, txt.txtEtqUna, txt.txtEtqVarias))}</b>`)
                .replace('{hojas}', esc(plural(hojas, txt.txtHojaUna, txt.txtHojaVarias)))
                .replace('{tamano}', esc(`${e.nombre} ${e.texto}`));
        }
        btnImp.disabled = n === 0;
        btnPrevia.disabled = n === 0 && previa.hidden;          // desde la previa siempre se puede volver
        if (!previa.hidden) armarHoja();
    }

    // ── 1. Filtros ───────────────────────────────────────────────────────
    function filtrar() {
        const q = buscador.value.trim().toLowerCase();
        const loc = valorFs(fsLoc);
        const tipo = valorFs(fsTipo);
        tarjetas.forEach(t => {
            const grupo = t.closest('.qri-grupo').dataset.grupo;       // número del grupo (la opción del filtro)
            t.hidden = (!!q && !t.dataset.buscar.includes(q)) || (!!loc && grupo !== loc) || (!!tipo && t.dataset.tipo !== tipo);
        });
        ultima = null;
        actualizar();
    }
    buscador.addEventListener('input', filtrar);
    
    // ── 4. Diseño y tamaño ───────────────────────────────────────────────
    const guardar = (clave, valor) => {
        try { 
            localStorage.setItem(clave, valor); 
        } catch (err) { /* modo privado: no se recuerda */ }
    };
    // Solo se ve el FilterSelect de tamaño del diseño elegido
    function mostrarTamanos() {
        const d = valorFs(fsDiseno);
        cajasTam.forEach(c => { c.hidden = c.dataset.diseno !== d; });
    }

    // Locación y tipo filtran; diseño y tamaño cambian el resumen (y la hoja) y se recuerdan en el navegador
    document.querySelector('.qri-barra').addEventListener('fs:cambio', e => {
        const fs = e.target.closest('[data-fs]');
        fijarFs(fs, e.detail.value);
        if (fs === fsLoc || fs === fsTipo) {
            filtrar();
            return;
        }
        if (fs === fsDiseno) {
            mostrarTamanos();
            guardar(CLAVE_DISENO, e.detail.value);
        } else {
            guardar(CLAVE_TAM + valorFs(fsDiseno), e.detail.value);
        }
        actualizar();
    });

    // Lo elegido la última vez (si ya no existe esa opción, fijarFs no hace nada y se queda la de inicio)
    try {
        Object.keys(DISENOS).forEach(d => {
            const t = localStorage.getItem(CLAVE_TAM + d);
            if (t) fijarFs(fsTamDe(d), t);
        });
        const d = localStorage.getItem(CLAVE_DISENO);
        if (d) fijarFs(fsDiseno, d);
    } catch (e) { /* sin localStorage: se quedan A · Horizontal y su primer tamaño */ }
    mostrarTamanos();

    // ── 2. Selección ─────────────────────────────────────────────────────
    function alternar(t, conShift) {
        const nuevo = !marcada(t);
        if (conShift && ultima && ultima !== t && !ultima.hidden) {
            const vis = visibles();
            const [a, b] = [vis.indexOf(ultima), vis.indexOf(t)].sort((x, y) => x - y);
            vis.slice(a, b + 1).forEach(x => marcar(x, nuevo));
        } else {
            marcar(t, nuevo);
        }
        ultima = t;
        actualizar();
    }
    contenedor.addEventListener('click', e => {
        const g = e.target.closest('.qri-gchk');
        if (g) {
            const suyas = Array.from(g.closest('.qri-grupo').querySelectorAll('.qri-et')).filter(t => !t.hidden);
            const todas = suyas.every(marcada);
            suyas.forEach(t => marcar(t, !todas));                // todas marcadas → se desmarcan; si no, se marcan
            actualizar();
            return;
        }
        const t = e.target.closest('.qri-et');
        if (t) alternar(t, e.shiftKey);
    });
    contenedor.addEventListener('keydown', e => {
        const t = e.target.closest('.qri-et');
        if (t && (e.key === ' ' || e.key === 'Enter')) {
            e.preventDefault();
            alternar(t, e.shiftKey);
        }
    });
    // Que Shift + clic no seleccione texto de las tarjetas
    contenedor.addEventListener('mousedown', e => { 
        if (e.shiftKey && e.target.closest('.qri-et')) e.preventDefault(); 
    });
    document.getElementById('qri-todas').addEventListener('click',   () => { visibles().forEach(t => marcar(t, true )); actualizar(); });
    document.getElementById('qri-ninguna').addEventListener('click', () => { visibles().forEach(t => marcar(t, false)); actualizar(); });

    // ── 5. Hoja ──────────────────────────────────────────────────────────
    // Íconos fijos de este archivo (sin datos del usuario): pin de la locación y cámara de "Escanea para registrar"
    const PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
    const CAMARA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7.5h3l2-3h6l2 3h3a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';

    function nodo(tag, clase, texto) {
        const n = document.createElement(tag);
        n.className = clase;
        if (texto) n.textContent = texto;
        return n;
    }
    // Agrega los hijos que existen (los vacíos se saltan: la locación sin nombre, el equipo "—")
    function con(padre, ...hijos) {
        padre.append(...hijos.filter(Boolean));
        return padre;
    }
    function conIcono(clase, icono, texto) {
        const s = nodo('span', clase);
        s.innerHTML = icono;
        s.append(nodo('span', '', texto));
        return s;
    }
    // El QR de la tarjeta (o el de corrección alta, en los tamaños chicos) con la zona blanca de 4 módulos alrededor:
    // segno lo da sin borde y con viewBox "0 0 N N" (1 módulo = 1 unidad), así que basta con agrandar el viewBox
    function qr(t, conQ) {
        const origen = conQ ? t.querySelector('.qri-qr-q').content : t.querySelector('.qri-qr');
        const svg = origen.querySelector('svg').cloneNode(true);
        const [x, y, w, h] = svg.getAttribute('viewBox').split(/[\s,]+/).map(Number);
        svg.setAttribute('viewBox', [x - 4, y - 4, w + 8, h + 8].join(' '));
        return con(nodo('span', 'qri-l-qr'), svg);
    }

    // Una etiqueta en el diseño elegido. Qué va en cada una y su acomodo: .d-horizontal / .d-vertical / .d-compacta
    // del CSS. La actividad no se imprime.
    function etiqueta(t, e) {
        const equipo  = t.querySelector('.qri-eq-nom').textContent.trim();
        const loc     = t.closest('.qri-grupo').dataset.loc;
        const area    = t.querySelector('.qri-area').textContent.trim();
        const codigo  = t.querySelector('.qri-chip').textContent.trim();
        const rutina  = nodo('span', 'qri-l-rutina', t.querySelector('.qri-rutina').textContent.trim());
        const eq      = equipo && equipo !== '—' ? nodo('span', 'qri-l-equipo', equipo) : null;
        const locArea = nodo('span', 'qri-l-locarea', [loc, area].filter(Boolean).join(' · '));
        const et      = nodo('div', 'qri-l');

        if (e.diseno === 'horizontal') {
            return con(et,
                con(nodo('div', 'qri-l-cuerpo'),
                    qr(t, e.q),
                    con(nodo('div', 'qri-l-txt'),
                        rutina,
                        nodo('span', 'qri-l-codigo', txt.txtCodigo.replace('{c}', codigo)),
                        nodo('span', 'qri-l-div'),
                        eq,
                        loc && conIcono('qri-l-loc', PIN, loc))),
                con(nodo('div', 'qri-l-franja'),
                    conIcono('qri-l-escanea', CAMARA, txt.txtEscanea),
                    nodo('span', 'qri-l-area', area)));
        }
        if (e.diseno === 'vertical') {
            return con(et,
                con(nodo('div', 'qri-l-cab'), rutina, nodo('span', 'qri-l-codigo', codigo)),
                qr(t, e.q),
                con(nodo('div', 'qri-l-txt'), eq, locArea));
        }
        return con(et,                                          // compacta
            qr(t, e.q),
            con(nodo('div', 'qri-l-txt'),
                con(nodo('div', 'qri-l-cab'), rutina, nodo('span', 'qri-l-codigo', codigo)),
                eq,
                locArea,
                conIcono('qri-l-escanea qri-l-opcional', CAMARA, txt.txtEscanea)));   // se quita si no cabe
    }

    function armarHoja() {
        const e = elegido();
        hoja.className = 'qri-hoja d-' + e.diseno;
        hoja.style.cssText = `--w: ${e.w}mm; --h: ${e.h}mm; --k: ${e.k}`;
        hoja.replaceChildren(...aImprimir().map(t => etiqueta(t, e)));
        ajustarLetra(MAX_LINEAS[e.diseno], e.q ? QR_MIN_Q : QR_MIN);
    }

    // Las etiquetas miden fijo. Cada letra es su tamaño del diseño × --f con piso de 7 pt (ver el CSS). A la que no
    // le cabe el texto, o cuyo equipo pasa de las líneas del diseño, se le baja --f de 5 en 5 % (medio punto en el
    // equipo de 10 pt); el código grande, que va en una línea, baja aparte (--fc, piso de 10 pt) si no cabe a lo
    // ancho. Si con la letra mínima sigue sin caber (equipos muy largos en los tamaños chicos): el QR se achica de 2 en
    // 2 % (--fq) sin bajar de 30 mm (25 mm si va con corrección alta), y luego se quita lo prescindible
    // (.qri-l-opcional: "Escanea para registrar" en C). Si ni así cabe, la etiqueta crece (.crece) en lugar de cortar
    // texto. Para medir, la hoja tiene que estar en la página: si la previa está oculta (Imprimir o Ctrl+P desde la
    // selección), se muestra un momento fuera de la vista y se vuelve a ocultar.
    const MAX_LINEAS = { horizontal: 3, vertical: 2, compacta: 2 };
    const PASO = 0.05;
    const F_MIN = 0.4;
    const PASO_QR = 0.02;

    // mm del QR sin su zona blanca
    const QR_MIN = 30;
    const QR_MIN_Q = 25;

    // Lado del QR en mm sin la zona blanca (el viewBox mide los módulos + 8)
    const ladoQr = svg => {
        const vb = +svg.getAttribute('viewBox').split(/\s+/)[2];
        return svg.getBoundingClientRect().width * 25.4 / 96 * (vb - 8) / vb;
    };
    const desborda = el => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    
    // En A el texto tiene alto fijo (arriba de la franja): si se pasa, se encima en la franja sin salirse de la
    // etiqueta, por eso también se mide la columna de texto
    const noCabe = et => desborda(et) || Array.from(et.querySelectorAll('.qri-l-txt')).some(desborda);
    const lineas = el => el ? Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) : 0;
    function ajustarLetra(maxLineas, qrMin) {
        const oculta = previa.hidden;
        if (oculta) {
            previa.style.cssText = 'position:absolute; left:-10000px; top:0; visibility:hidden';
            previa.hidden = false;
        }
        hoja.querySelectorAll('.qri-l').forEach(et => {
            const rutina = et.querySelector('.qri-l-rutina');
            const equipo = et.querySelector('.qri-l-equipo');
            for (let fc = 1 - PASO; fc >= F_MIN && desborda(rutina); fc -= PASO) et.style.setProperty('--fc', fc.toFixed(2));
            for (let f = 1 - PASO; f >= F_MIN && (noCabe(et) || lineas(equipo) > maxLineas); f -= PASO) {
                et.style.setProperty('--f', f.toFixed(2));
            }
            const svg = et.querySelector('.qri-l-qr svg');
            for (let fq = 1 - PASO_QR; noCabe(et); fq -= PASO_QR) {
                et.style.setProperty('--fq', fq.toFixed(2));
                if (ladoQr(svg) < qrMin) {                  // se pasó del mínimo: se regresa al anterior
                    et.style.setProperty('--fq', (fq + PASO_QR).toFixed(2));
                    break;
                }
            }
            et.querySelectorAll('.qri-l-opcional').forEach(o => { 
                if (noCabe(et)) o.remove(); 
            });
            if (noCabe(et)) {                               // va a crecer de todos modos: con el QR completo
                et.style.removeProperty('--fq');
                et.classList.add('crece');
            }
        });
        if (oculta) {
            previa.hidden = true;
            previa.style.cssText = '';
        }
    }

    // ── 6. Vista previa e Imprimir ───────────────────────────────────────
    function verPrevia(si) {
        previa.hidden = !si;
        raiz.classList.toggle('en-previa', si);
        btnPrevia.textContent = si ? txt.txtVolver : txt.txtPrevia;
        actualizar();                                       // en la previa, también arma la hoja
        window.scrollTo(0, 0);
    }
    btnPrevia.addEventListener('click', () => verPrevia(previa.hidden));
    btnImp.addEventListener('click', () => {
        if (!aImprimir().length) return;
        armarHoja();
        window.print();
    });
    window.addEventListener('beforeprint', armarHoja);         // también con Ctrl+P

    actualizar();
})();
