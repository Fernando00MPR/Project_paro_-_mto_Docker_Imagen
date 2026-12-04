/* importar_catalogo.js — modal "Importar catálogo" de 3 pasos (escritorio) de los catálogos de paros_app.
 * Marcado: paros_app/catalogos/_importar.html · estilos: importar_catalogo.css · servidor: views/catalogos/importar.py
 *
 * ├── Arranque: textos genéricos (#ic-i18n) + del catálogo (#ic-textos: títulos, plurales y columnas del paso 2)
 * ├── Pasos: irPaso, subtítulo y ancho del modal (880 px; 1360 px en el paso 2)
 * ├── Servidor: enviar(paso) → paso=verificar (no guarda) / paso=importar
 * ├── Paso 1: archivo (clic, arrastrar, quitar), revisión inmediata en el servidor y modo de importación
 * ├── Paso 2: tarjetas-filtro, tabla fila por fila (errores primero, 25 por página) e "Importar n"
 * ├── Paso 3: resultado (agregadas / actualizadas / omitidas)
 * ├── Confirmaciones dentro del modal (salir con archivo cargado, reemplazar el catálogo)
 * └── Abrir / cerrar ([data-abrir-importar] y ?area=…#importar), Esc y Tab dentro del modal
 */
(function () {
    'use strict';

    // ── Arranque ──
    const fondo = document.getElementById('ic-fondo');
    if (!fondo) return;
    const $   = id => document.getElementById(id);
    const T   = Object.assign(JSON.parse($('ic-i18n').textContent), JSON.parse($('ic-textos').textContent));
    const t   = (k, v) => Object.keys(v || {}).reduce((s, x) => s.split('{' + x + '}').join(v[x]), T[k] || k);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const POR_PAGINA = 25;
    const MAX_BYTES  = 5 * 1024 * 1024;
    const ORDEN  = { err: 0, warn: 1, ok: 2 };
    const COLS   = T.columnas || [];
    const csrf   = fondo.querySelector('[name=csrfmiddlewaretoken]').value;
    const dlg    = fondo.querySelector('.ic-dlg');
    const drop   = $('ic-drop');
    const inFile = $('ic-file');
    const tabs   = [...fondo.querySelectorAll('.ic-tab')];
    const modos  = [...fondo.querySelectorAll('.ic-modo')];

    // { id, nombre, total, url } del enlace que abrió el modal
    let area       = null;                         
    let paso       = 1;
    let archivo    = null;
    let lectura    = null;
    let modo       = 'agregar';
    let filtro     = 'all';
    let pagina     = 1;
    let importado  = null;
    let ocupado    = false;
    let disparador = null;
    let pideConf   = null;

    // Textos fijos del catálogo y encabezados de la tabla (una sola vez)
    $('ic-paso3').textContent    = T.paso3;
    $('ic-arch-sub').textContent = T.archivoSub;
    $('ic-formatos').textContent = T.formatos;
    $('ic-modos-t').textContent  = T.pregunta;
    $('ic-tab-all').textContent  = T.tabTodas;
    $('ic-cols').innerHTML = '<col style="width:76px"><col style="width:130px">'
        + COLS.map(c => '<col' + (c.ancho ? ' style="width:' + c.ancho + '"' : '') + '>').join('');
    $('ic-enc').innerHTML = '<th>' + esc(T.colFila) + '</th><th>' + esc(T.colCodigo) + '</th>'
        + COLS.map(c => '<th>' + esc(c.etiqueta) + '</th>').join('');

    // ── Pasos ──
    const nombreModo = () => (modo === 'reemplazar' ? T.modoReemplazar : T.modoAgregar);

    function irPaso(n) {
        paso = n;
        $('ic-p1').hidden = n !== 1;
        $('ic-p2').hidden = n !== 2;
        $('ic-p3').hidden = n !== 3;
        $('ic-tabs').hidden = n !== 2;
        dlg.classList.toggle('ic-ancho', n === 2);
        fondo.querySelectorAll('.ic-pasos li').forEach(li => {
            const p = +li.dataset.paso, hecho = p < n || n === 3;
            li.classList.toggle('hecho', hecho);
            li.querySelector('.n').textContent = hecho ? '✓' : p;
            if (p === n && n !== 3) {
                li.setAttribute('aria-current', 'step');
            } else {
                li.removeAttribute('aria-current');
            }
        });
        fondo.querySelectorAll('.ic-pie [data-en]').forEach(b => { b.hidden = +b.dataset.en !== n; });
        $('ic-cuerpo').scrollTop = 0;
        pintarSub();
    }

    function pintarSub() {
        $('ic-sub').textContent = paso === 1 || !archivo ? T.sub1 : archivo.name + ' · ' + nombreModo();
    }

    // ── Servidor ──
    function enviar(pasoServidor) {
        const fd = new FormData();
        fd.append('csrfmiddlewaretoken', csrf);
        fd.append('archivo', archivo, archivo.name);
        fd.append('paso', pasoServidor);
        fd.append('modo', modo);
        ocupado = true;
        pintarContinuar();
        return fetch(area.url, { 
            method: 'POST', 
            body: fd, 
            credentials: 'same-origin', 
            headers: { 'X-Requested-With': 'XMLHttpRequest' } })
            .then(r => r.json().catch(() => ({ 
                ok: false, 
                error: T.errorRed }))
            )
            .catch(() => ({ 
                ok: false, 
                error: T.errorRed })
            )
            .finally(() => { 
                ocupado = false; 
                pintarContinuar(); }
            );
    }

    // ── Paso 1: archivo y modo ──
    function error1(msg) {
        $('ic-err').textContent = msg || '';
        $('ic-err').hidden = !msg;
    }

    function pintarContinuar() {
        $('ic-verificar').disabled = ocupado || !(lectura && lectura.filas.length);
    }

    const tamano = () => t('kb', { n: Math.max(1, Math.round(archivo.size / 1024)) });

    function ponerArchivo(f) {
        error1('');
        lectura = null;
        if (f && !/\.(xlsx|xls|csv)$/i.test(f.name)) { 
            error1(T.soloFormatos); 
            f = null; 
        }
        else if (f && f.size > MAX_BYTES) { 
            error1(T.muyGrande); 
            f = null; 
        }
        archivo = f || null;
        inFile.value = '';
        drop.hidden = !!archivo;
        $('ic-archivo').hidden = !archivo;
        $('ic-lectura').innerHTML = '';
        pintarContinuar();
        pintarSub();
        if (!archivo) return;
        $('ic-ext').textContent = (archivo.name.split('.').pop() || '').toUpperCase();
        $('ic-archivo-n').textContent = archivo.name;
        leer();
    }

    // Se revisa en el servidor al elegir el archivo (sin guardar): así el paso 1 ya muestra el resumen o el error
    function leer() {
        const actual = archivo;
        $('ic-barra').className = 'ic-barra leyendo';
        $('ic-archivo-s').textContent = tamano() + ' · ' + T.leyendo;
        enviar('verificar').then(j => {
            if (archivo !== actual) return;                 // lo cambiaron o quitaron mientras se leía
            $('ic-barra').className = 'ic-barra ' + (j.ok ? 'lista' : 'mal');
            $('ic-archivo-s').textContent = tamano() + ' · ' + (j.ok ? T.revisado : T.noRevisado);
            if (!j.ok) { 
                error1(j.error || T.errorRed); 
                return; 
            }
            if (!j.filas.length) { 
                error1(T.vacio); 
                return; 
            }
            j.filas.sort((a, b) => ORDEN[a.estado] - ORDEN[b.estado] || a.fila - b.fila);
            lectura = j;
            pintarLectura();
            pintarContinuar();
        });
    }

    function pintarLectura() {
        const j = lectura;
        const n = j.filas.length;
        const nums = j.filas.map(f => f.fila);
        const a  = Math.min(...nums);
        const b  = Math.max(...nums);
        const li = [];
        li.push(['ok', n === 1 ? t('detectadas1', { a: a }) : t('detectadasN', { n: n, a: a, b: b })]);
        li.push(j.faltan.length ? ['warn', t('faltan', { cols: j.faltan.join(', ') })] : ['ok', t('columnasOk', { n: j.total_columnas })]);
        if (j.extra) li.push(['ok', j.extra]);
        if (j.ignoradas) li.push(['warn', j.ignoradas === 1 ? T.ignoradas1 : t('ignoradasN', { n: j.ignoradas })]);
        $('ic-lectura').innerHTML = li.map(x => '<li class="' + x[0] + '">' + esc(x[1]) + '</li>').join('');
    }

    drop.addEventListener('click', () => inFile.click());
    inFile.addEventListener('change', () => ponerArchivo(inFile.files[0]));
    $('ic-quitar').addEventListener('click', () => { 
        ponerArchivo(null); 
        drop.focus(); 
    });
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { 
        e.preventDefault(); 
        drop.classList.add('sobre'); 
    }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, () => drop.classList.remove('sobre')));
    // Soltar el archivo en cualquier parte del modal no debe abrirlo en el navegador
    fondo.addEventListener('dragover', e => e.preventDefault());
    fondo.addEventListener('drop', e => {
        e.preventDefault();
        if (paso === 1 && e.dataTransfer.files[0]) ponerArchivo(e.dataTransfer.files[0]);
    });

    function ponerModo(m) {
        modo = m;
        modos.forEach(b => {
            const on = b.dataset.modo === m;
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
        });
        pintarSub();
    }
    modos.forEach((b, i) => {
        b.addEventListener('click', () => ponerModo(b.dataset.modo));
        b.addEventListener('keydown', e => {
            const d = { 
                ArrowRight: 1, 
                ArrowDown:  1, 
                ArrowLeft: -1, 
                ArrowUp:   -1 }[e.key];
            if (!d) return;
            e.preventDefault();
            const sig = modos[(i + d + modos.length) % modos.length];
            ponerModo(sig.dataset.modo);
            sig.focus();
        });
    });

    $('ic-verificar').addEventListener('click', () => {
        if (!lectura || ocupado) return;
        filtro = 'all';
        pagina = 1;
        irPaso(2);
        pintarRevision();
        const tab = fondo.querySelector('.ic-tab[aria-selected="true"]');
        if (tab) tab.focus();
    });

    // ── Paso 2: revisión ──
    const cuenta = e => lectura.filas.filter(f => f.estado === e).length;
    const esNueva = f => modo === 'reemplazar' || !f.existe;

    function celda(c, f) {
        if (!(c.campo in f.valores)) return '<td class="ic-suave">—</td>';          // la columna no vino en el archivo
        const v     = f.valores[c.campo];
        const marca = f.marcas[c.campo] || '';
        if (c.tipo === 'crit') {          // criticidad: el servidor la deja como critico / no_critico (o el texto si no es válida)
            if (!v) return '<td class="ic-suave">' + esc(T.critVacia) + '</td>';
            const etiqueta = (T.criticidades || {})[v];
            if (!etiqueta) return '<td class="m-err">' + esc(v) + '</td>';
            return '<td><span class="ic-chip' + (v === 'critico' ? ' err' : '') + '">' + esc(etiqueta) + '</span></td>';
        }
        if (!v) return c.tipo === 'en' ? '<td><span class="ic-vacio-en">' + esc(T.vacioEn) + '</span></td>' : '<td class="ic-suave">—</td>';
        if (c.tipo === 'chip') return '<td><span class="ic-chip ' + marca + '">' + esc(v) + '</span></td>';
        const clase = (c.tipo === 'fuerte' ? 'ic-fuerte' : c.tipo === 'suave' ? 'ic-suave' : '') + (marca ? ' m-' + marca : '');
        return '<td class="' + clase + '">' + esc(v) + '</td>';
    }

    function filaHtml(f) {
        const etiqueta = f.mensajes.join(' ') || T.sinObs;
        const actualiza = f.existe && modo !== 'reemplazar' && f.estado !== 'err';
        return '<tr class="' + f.estado + '">'
            + '<td><span class="ic-fila"><span class="ic-dot" role="img" aria-label="' + esc(etiqueta) + '" title="' + esc(etiqueta) + '">'
            + (f.estado === 'ok' ? '✓' : '!') + '</span>' + f.fila + '</span></td>'
            + '<td><span class="ic-cod' + (f.marcas.codigo ? ' m-err' : '') + '">' + esc(f.valores.codigo || '—') + '</span>'
            + (actualiza ? '<span class="ic-act-b">' + esc(T.actualiza) + '</span>' : '') + '</td>'
            + COLS.map(c => celda(c, f)).join('') + '</tr>';
    }

    function pintarRevision() {
        const filas = lectura.filas;
        const n = { 
            all:  filas.length, 
            ok:   cuenta('ok'), 
            warn: cuenta('warn'), 
            err:  cuenta('err') 
        };
        tabs.forEach(tab => {
            const on = tab.dataset.f === filtro;
            tab.setAttribute('aria-selected', String(on));
            tab.tabIndex = on ? 0 : -1;
            tab.querySelector('[data-n]').textContent = n[tab.dataset.f];
        });
        const importables = filas.filter(f => f.estado !== 'err');
        const nuevas      = importables.filter(esNueva).length;
        const actualizan  = importables.length - nuevas;
        $('ic-tab-all-sub').textContent = [nuevas ? t('nuevas', { n: nuevas }) : '', actualizan ? t('actualizan', { n: actualizan }) : '']
            .filter(Boolean).join(' · ');
        $('ic-nota').textContent = !n.err ? '' : (n.err === 1 ? T.notaErr1 : t('notaErrN', { n: n.err }));
        $('ic-importar-t').textContent = !importables.length ? T.importar0
            : (importables.length === 1 ? T.importar1 : t('importarN', { n: importables.length }));
        $('ic-importar').disabled = !importables.length;
        $('ic-rev-modo').textContent = nombreModo();

        const vista = filtro === 'all' ? filas : filas.filter(f => f.estado === filtro);
        $('ic-rev-cnt').textContent = filtro === 'all' ? T.primeroMal : t('nFilas', { n: vista.length });
        const paginas = Math.max(1, Math.ceil(vista.length / POR_PAGINA));
        pagina = Math.min(pagina, paginas);
        const desde = (pagina - 1) * POR_PAGINA;
        const trozo = vista.slice(desde, desde + POR_PAGINA);
        $('ic-filas').innerHTML = trozo.length ? trozo.map(filaHtml).join('')
            : '<tr><td colspan="' + (COLS.length + 2) + '" class="ic-vacia">' + esc(T.sinFilas) + '</td></tr>';
        $('ic-rango').textContent = vista.length ? t('mostrando', { a: desde + 1, b: desde + trozo.length, n: vista.length }) : '';
        let pag = '';
        if (paginas > 1) {
            pag += '<button type="button" data-p="' + (pagina - 1) + '" aria-label="' + esc(T.anterior) + '"' + (pagina === 1 ? ' disabled' : '') + '>‹</button>';
            for (let p = 1; p <= paginas; p++) pag += '<button type="button" data-p="' + p + '"' + (p === pagina ? ' aria-current="page"' : '') + '>' + p + '</button>';
            pag += '<button type="button" data-p="' + (pagina + 1) + '" aria-label="' + esc(T.siguiente) + '"' + (pagina === paginas ? ' disabled' : '') + '>›</button>';
        }
        $('ic-pag').innerHTML = pag;
    }

    tabs.forEach((tab, i) => {
        tab.addEventListener('click', () => { 
            filtro = tab.dataset.f; 
            pagina = 1; pintarRevision(); 
        });
        tab.addEventListener('keydown', e => {
            const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
            if (!d) return;
            e.preventDefault();
            const sig = tabs[(i + d + tabs.length) % tabs.length];
            sig.click();
            sig.focus();
        });
    });
    $('ic-pag').addEventListener('click', e => {
        const b = e.target.closest('button[data-p]');
        if (!b || b.disabled) return;
        pagina = +b.dataset.p;
        pintarRevision();
        $('ic-p2').scrollIntoView({ block: 'nearest' });
    });
    $('ic-cambiar').addEventListener('click', () => { 
        ponerArchivo(null); 
        irPaso(1); 
        drop.focus(); 
    });   // conserva el modo

    // ── Paso 3: importar y resultado ──
    const listaFilas = ns => (ns.length === 1 ? String(ns[0]) : ns.slice(0, -1).join(', ') + T.y + ns[ns.length - 1]);

    function pintarResultado(j) {
        const total = j.creadas + j.actualizadas;
        $('ic-res-t').textContent      = total === 1 ? t('res1', { area: area.nombre }) : t('resN', { n: total, area: area.nombre });
        $('ic-res-s').textContent      = t('porUsuario', { archivo: archivo.name, hora: j.hora, usuario: j.usuario });
        $('ic-res-nuevas').textContent = j.creadas;
        $('ic-res-act').textContent    = j.actualizadas;
        $('ic-res-omit').textContent   = j.omitidas.length;
        $('ic-res-omit-c').hidden      = !j.omitidas.length;
        $('ic-res-nota').textContent   = !j.omitidas.length ? ''
            : t(j.omitidas.length === 1 ? 'omitida1' : 'omitidasN', { filas: listaFilas(j.omitidas) });
    }

    $('ic-importar').addEventListener('click', async () => {
        if (ocupado || !lectura) return;
        const n = lectura.filas.filter(f => f.estado !== 'err').length;
        if (modo === 'reemplazar'
            && !(await confirmar(t('confirmar', { m: area.total, n: n, area: area.nombre }), T.reemplazarSi))) return;
        const btn   = $('ic-importar');
        const span  = $('ic-importar-t');
        const antes = span.textContent;
        btn.disabled = true;
        span.textContent = T.importando;
        const j = await enviar('importar');
        btn.disabled = false;
        span.textContent = antes;
        if (!j.ok) {
            if (typeof window.showToast === 'function') window.showToast({ title: T.errorImportar, description: j.error || T.errorRed }, 'error');
            return;
        }
        importado = j;
        pintarResultado(j);
        irPaso(3);
        fondo.querySelector('.ic-pie [data-en="3"].ic-btn-pri').focus();
    });
    $('ic-otro').addEventListener('click', () => { ponerArchivo(null); irPaso(1); drop.focus(); });

    // ── Confirmaciones dentro del modal ──
    function confirmar(texto, txtSi) {
        return new Promise(resolver => {
            $('ic-conf-t').textContent = texto;
            $('ic-conf-si').textContent = txtSi;
            $('ic-conf').hidden = false;
            pideConf = resolver;
            $('ic-conf-no').focus();
        });
    }

    function cerrarConf(valor) {
        if (!pideConf) return;
        $('ic-conf').hidden = true;
        const resolver = pideConf;
        pideConf = null;
        resolver(valor);
    }
    $('ic-conf-si').addEventListener('click', () => cerrarConf(true));
    $('ic-conf-no').addEventListener('click', () => cerrarConf(false));

    // ── Abrir / cerrar ──
    function abrir(enlace) {
        if (typeof window.ceCerrarMenu === 'function') window.ceCerrarMenu();     // menú "Importar / Exportar" del catálogo
        const menu = enlace.closest('.ce-menu');
        disparador = (menu && menu.querySelector('[data-menu]')) || enlace;
        area = { id: enlace.dataset.areaId, nombre: enlace.dataset.areaNombre, total: +enlace.dataset.total || 0, url: enlace.getAttribute('href') };
        $('ic-titulo').textContent = t('titulo', { area: area.nombre });
        $('ic-reemplazar-desc').textContent = t('reemplazarDesc', { area: area.nombre });
        importado = null;
        filtro = 'all';
        pagina = 1;
        ponerArchivo(null);
        ponerModo('agregar');
        irPaso(1);
        fondo.hidden = false;
        document.body.style.overflow = 'hidden';
        drop.focus();
    }

    async function cerrar() {
        if (fondo.hidden || ocupado) return;
        if (pideConf) { 
            cerrarConf(false); 
            return; 
        }
        if (archivo && paso < 3 && !(await confirmar(T.salir, T.salirSi))) return;
        fondo.hidden = true;
        document.body.style.overflow = '';
        if (importado) {       // el catálogo cambió: se recarga en la misma área con el aviso de éxito
            const total = importado.creadas + importado.actualizadas;
            window.avisarAlCargar([[{ title: total === 1 ? T.toast1 : t('toastN', { n: total }),
                description: t('toastDet', { c: importado.creadas, a: importado.actualizadas }) }, 'success']]);
            window.location.reload();
            return;
        }
        if (disparador && document.contains(disparador)) disparador.focus();
    }

    document.addEventListener('click', e => {
        const b = e.target.closest('[data-abrir-importar]');
        if (!b || e.ctrlKey || e.metaKey || window.matchMedia('(max-width: 1023px)').matches) return;
        e.preventDefault();
        abrir(b);
    });
    fondo.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', cerrar));
    fondo.addEventListener('mousedown', e => { 
        if (e.target === fondo) cerrar(); 
    });

    // ── Teclado: Esc cierra (o cancela la confirmación); Tab queda dentro del modal ──
    document.addEventListener('keydown', e => {
        if (fondo.hidden) return;
        if (e.key === 'Escape') { 
            e.preventDefault(); 
            e.stopPropagation(); 
            cerrar(); 
            return; 
        }
        if (e.key !== 'Tab') return;
        const caja = pideConf ? $('ic-conf') : fondo;
        const f = [...caja.querySelectorAll('button:not([disabled]), a[href]')].filter(x => x.offsetParent && x.tabIndex >= 0);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { 
            e.preventDefault(); 
            f[f.length - 1].focus(); 
        }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { 
            e.preventDefault(); 
            f[0].focus(); 
        }
    }, true);

    // ?area=<id>#importar (la dirección vieja de importar redirige aquí): abre el modal en el área elegida
    if (window.location.hash === '#importar' && !window.matchMedia('(max-width: 1023px)').matches) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        const enlace = document.querySelector('.ce-panel:not([hidden]) [data-abrir-importar]');
        if (enlace) abrir(enlace);
    }
})();
