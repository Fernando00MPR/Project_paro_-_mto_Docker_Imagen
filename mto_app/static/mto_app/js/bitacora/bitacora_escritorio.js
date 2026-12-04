/* bitacora_escritorio.js — Bitácora de mantenimiento, escritorio (≥1024px).
   Depende de: BD_CFG, BD_I18N (template). El modal nuevo (#bdm-fondo) es solo de escritorio; el celular usa su formulario.
   Reutiliza de bitacora.js: verImagenesBitacora y confirmarEliminarBitacora.

   bitacora_escritorio.js
   ├── 1. Arranque ─────────────────────── sin #bdm-fondo o #bd-raiz en la página, no hace nada
   │
   ├── 2. Configuración y utilidades
   │   ├── $, CFG, I, lang, fmt(t, o), esc(t), toast(m, t)
   │   ├── fechas ─────────────────────── pad, aIso, deIso, hoyIso, diaIso(n), semanaIso(iso)
   │   └── textos ─────────────────────── iniciales(n), fechaCorta(iso), recorte(t, n)
   │
   ├── 3. DOM y estado ─────────────────── F (campos), fechaIn, CAMPOS · modo, idEdit, hayPend, respSel, resp2Sel,
   │                                         existentes, quitadas, nuevas, inicial, guardando, abrio, ayudaPedido,
   │                                         tq2, tr2, rangoPend
   │
   ├── 4. Errores por campo ────────────── error(clave, msg) · limpiarErrores()
   │
   ├── 5. Campos del modal
   │   ├── área ───────────────────────── areaActual(); el select queda bloqueado
   │   ├── fecha ──────────────────────── getFecha / setFecha / pintarFecha · botones Hoy / Ayer
   │   └── actividad y pendiente ─────── contadores() · pintarSino() · Sí / No
   │
   ├── 6. Combos de equipo y responsables
   │   ├── crearCombo(o) ──────────────── búsqueda con 200 ms, flechas, Enter, Escape, clic
   │   ├── pintarCombos() ─────────────── avatares y botones ✕
   │   ├── ayudaEquipo() ──────────────── "Último registro…" o aviso de pendiente del equipo
   │   └── crearCombo × 3 + botones ✕ de equipo, responsable y responsable 2
   │
   ├── 7. Imágenes (máx. 2: guardadas + nuevas)
   │   ├── pintarImagenes() · agregarArchivos(lista)
   │   └── clic ✕ / agregar · input file · arrastrar y soltar · pegar
   │
   ├── 8. Abrir / cerrar el modal
   │   ├── firma() ────────────────────── foto del formulario para saber si hay cambios
   │   ├── abrirNuevo(origen) / abrirEditar(fila, origen) ── llenan, pintan y muestran
   │   │   └── abrirEditar: fetch imágenes (ignora la respuesta si ya se cerró o se abrió otro)
   │   ├── cerrarYa() / intentarCerrar() ─ con cambios pide confirmación
   │   └── ✕, Cancelar, clic en el fondo, Seguir editando, Descartar
   │
   ├── 9. Validar y guardar
   │   ├── validar() ──────────────────── errores locales; foco en el primero
   │   └── guardar() ──────────────────── POST multipart (campos, fotos nuevas, quitar_imagenes) → refrescar(id)
   │
   ├── 10. Refrescar ────────────────────── refrescar(id): vuelve a pedir la página y reemplaza KPIs, tabla y paginación
   │
   ├── 11. Lista
   │   ├── ir(c) ──────────────────────── cambia filtros en la URL y recarga
   │   ├── buscador (250 ms) · filtros de pendiente · orden · doble clic en fila → abrirEditar
   │   ├── rango de fechas ────────────── aplicarRango() al cerrar el calendario
   │   └── window.bdEditar / bdEliminar ── para los botones de cada fila
   │
   └── 12. Teclado ───────────────────────── Escape cierra lo de más arriba · Ctrl+Enter guarda · Tab queda dentro */
(function () {
    'use strict';

    // ── 1. Arranque ─────────────────────────────────────────────────────────
    // Raíz de esta vista: si no está en la página (otra vista o pantalla), el script no hace nada.
    const fondo = document.getElementById('bdm-fondo'), raiz = document.getElementById('bd-raiz');
    if (!fondo || !raiz) return;

    // ── 2. Configuración y utilidades ───────────────────────────────────────
    const $     = id => document.getElementById(id);
    const CFG   = window.BD_CFG || {}, I = window.BD_I18N || {};
    const lang  = (document.documentElement.lang || 'es').slice(0, 2);
    const fmt   = (t, o) => String(t).replace(/\{(\w+)\}/g, (m, k) => (o && k in o ? o[k] : m));
    const esc   = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const toast = (m, t) => { 
        if (typeof window.showToast === 'function') {
            window.showToast(m, t || 'success'); 
        }
    };

    // Fechas (ISO)
    const pad   = n => String(n).padStart(2, '0');
    const aIso  = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const deIso = s => {
        const [y, m, d] = s.split('-').map(Number);
        return new Date(y, m - 1, d);
    };

    const hoyIso = () => CFG.hoy || aIso(new Date());
    const diaIso = n => {
        const d  = deIso(hoyIso());
        d.setDate(d.getDate() + n);
        return aIso(d);
    };
    
    function semanaIso(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        const x = new Date(Date.UTC(y, m - 1, d));
        x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
        return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
    }

    // Textos: iniciales del avatar, fecha corta ("15 nov") y recorte con "…"
    // Iniciales: nombre + primer apellido (misma regla que el servidor, Seguimientos y Backlog):
    // "Felipe Hernández" → FH, "Juan Manuel Perez Lopez" → JP; una palabra → 2 letras.
    const iniciales = n => {
        const p = String(n || '').trim().split(/\s+/).filter(Boolean);
        if (!p.length) return '?';
        if (p.length === 1) return p[0].slice(0, 2).toUpperCase();
        return (p[0][0] + (p.length >= 4 ? p[2] : p[1])[0]).toUpperCase();
    };

    const fechaCorta = iso => new Intl.DateTimeFormat(
        lang, {
            day: 'numeric',
            month: 'short'
        }
    ).format(deIso(iso));

    const recorte = (t, n) => (t.length > n ? t.slice(0, n).trim() + '…' : t);

    // ── 3. DOM y estado ─────────────────────────────────────────────────────
    const F = {
        act:    $('bdm-act'),
        pend:   $('bdm-pend'),
        area:   $('bdm-area'),
        equipo: $('bdm-equipo'),
        resp:   $('bdm-resp'),
        resp2:  $('bdm-resp2')
    };
    const fechaIn = document.querySelector('#dp-bdm-fecha .dp-value');
    // Elemento que se marca en rojo por cada clave de error
    const CAMPOS = {
        actividad:   F.act,
        pendiente:   F.pend,
        area:        F.area,
        equipo:      $('bdm-combo-equipo'),
        responsable: $('bdm-combo-resp'),
        fecha:       document.querySelector('#dp-bdm-fecha .dp-control')
    };
    CAMPOS.responsable2 = $('bdm-combo-resp2');

    // Registro abierto en el modal
    let modo       = 'nuevo';
    let idEdit     = '';
    let hayPend    = true;
    let respSel    = '';
    let resp2Sel   = '';
    let existentes = [];
    let quitadas   = [];
    let nuevas     = [];
    // Cambios sin guardar, guardado en curso y elemento al que vuelve el foco al cerrar
    let inicial   = '';
    let guardando = false;
    let abrio     = null;
    // Última petición de "ayuda del equipo" (ignora respuestas viejas)
    let ayudaPedido = 0;
    // Lista: espera del buscador, espera del rango de fechas y rango pendiente de aplicar
    let tq2 = null;
    let tr2 = null;
    let rangoPend = false;

    // ── 4. Errores por campo ────────────────────────────────────────────────
    function error(clave, msg) {
        const e = $('bdm-err-' + clave);
        if (e) { 
            e.textContent = msg || ''; 
            e.hidden = !msg; 
        }
        const c = CAMPOS[clave];
        if (c) c.classList.toggle('err', !!msg);
    }

    const limpiarErrores = () => [
        'actividad', 
        'pendiente', 
        'area', 
        'fecha', 
        'equipo', 
        'responsable', 
        'responsable2', 
        'imagenes', 
        'general'
    ].forEach(k => error(k, ''));

    // ── 5. Campos del modal ─────────────────────────────────────────────────
    // Área automática: la del menú lateral (o la del registro al editar); el campo no se puede cambiar
    const areaActual = () => CFG.area || (document.getElementById('selector-area-mto') || {}).value || F.area.value;
    F.area.classList.add('bdm-bloq');
    F.area.tabIndex = -1;
    F.area.setAttribute('aria-readonly', 'true');
    F.area.addEventListener('change', () => { 
        error('area', ''); 
        ayudaEquipo(); 
    });

    // Fecha: semana, botones Hoy / Ayer
    const getFecha = () => fechaIn.value;
    function setFecha(iso) {
        fechaIn.value = iso || ''; fechaIn.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function pintarFecha() {
        const f = getFecha();
        $('bdm-sem').textContent = f ? 'S' + semanaIso(f) : '';
        $('bdm-quick').querySelectorAll('button').forEach(b =>
            b.setAttribute('aria-pressed', String(f === (b.dataset.q === 'hoy' ? diaIso(0) : diaIso(-1))))
        );
        error('fecha', '');
    }

    fechaIn.addEventListener('change', pintarFecha);
    $('bdm-quick').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (b) setFecha(b.dataset.q === 'hoy' ? diaIso(0) : diaIso(-1));
    });

    // Contadores y "¿Quedó algo pendiente?" Sí / No
    function contadores() {
        $('bdm-cnt-act').textContent  = F.act.value.length + ' / 300';
        $('bdm-cnt-pend').textContent = hayPend ? F.pend.value.length + ' / 200' : '';
    }

    F.act.addEventListener('input', () => {
        contadores();
        error('actividad', '');
    });
    F.pend.addEventListener('input', () => {
        contadores();
        error('pendiente', '');
    });
    function pintarSino() {
        $('bdm-sino').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String((b.dataset.v === 'si') === hayPend)));
        $('bdm-pend-wrap').hidden = !hayPend;
        $('bdm-sinpend').hidden = hayPend;
        contadores();
    }

    $('bdm-sino').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        hayPend = b.dataset.v === 'si';
        pintarSino();
        error('pendiente', '');
    });

    // ── 6. Combos de equipo y responsables ──────────────────────────────────
    function crearCombo(o) {
        let items  = [];
        let aviso  = '';
        let activo = -1;
        let tq     = null;
        let pedido = 0;
        const ul   = o.lista;
        const inp  = o.input;
        const cerrar = () => {
            ul.hidden = true;
            inp.setAttribute('aria-expanded', 'false');
            activo = -1;
        };
        function pintar() {
            const q = inp.value.trim();
            let h   = (aviso ? '<li class="aviso" role="presentation">' + esc(aviso) + '</li>' : '') +
                items.map((it, i) => '<li role="option" data-i="' + i + '"' + (i === activo ? ' class="activa"' : '') + '>' + o.item(it) + '</li>').join('');
            if (o.libre && q && !items.some(it => it.nombre.toLowerCase() === q.toLowerCase())) {
                h += '<li role="option" data-libre="1">' + esc(fmt(I.usarTexto, { texto: q })) + '</li>';
            }
            ul.innerHTML = h || '<li class="vacio">' + esc(I.sinResultados) + '</li>';
            ul.hidden = false;
            inp.setAttribute('aria-expanded', 'true');
        }
        async function buscar() {
            const mio = ++pedido;
            try {
                const r = await fetch(o.url + '?q=' + encodeURIComponent(inp.value.trim()) + '&area_id=' + encodeURIComponent(F.area.value), {
                    credentials: 'same-origin' }
                );

                const d = await r.json();
                if (mio !== pedido) return;
                items = Array.isArray(d) ? d : (d.equipos || []);
                aviso = Array.isArray(d) ? '' : (d.aviso || '');
                activo = -1; 
                pintar();
            } catch (e) {
                items = []; 
                aviso = ''; 
                pintar();
            }
        }
        const elegirActivo = () => {
            const q = inp.value.trim();

            if (activo >= 0 && items[activo]) {
                o.elegir(items[activo]);
            } else if (o.libre && q) {
                o.elegirLibre(q);
            }
            cerrar();
        };
        inp.addEventListener('input', () => {
            o.alEscribir();
            clearTimeout(tq);
            tq = setTimeout(buscar, 200);
        });
        inp.addEventListener('focus', buscar);
        inp.addEventListener('blur', () => setTimeout(() => {
            cerrar();
            if (o.alSalir) o.alSalir();
        }, 150));
        inp.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (ul.hidden) {
                    buscar();
                    return;
                }
                
                const n = items.length;
                if (n) {
                    activo = (activo + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
                    pintar();
                }
            } else if (e.key === 'Enter' && !ul.hidden) {
                e.preventDefault();
                elegirActivo();
            } else if (e.key === 'Escape' && !ul.hidden) {
                e.stopPropagation();
                cerrar();
            }
        });
        ul.addEventListener('mousedown', e => {
            e.preventDefault();
            
            const li = e.target.closest('li[role="option"]');
            if (!li) return;
            if (li.dataset.libre) {
                o.elegirLibre(inp.value.trim());
            } else {
                o.elegir(items[+li.dataset.i]);
            }
            cerrar();
        });
    }

    function pintarCombos() {
        $('bdm-x-equipo').hidden = !F.equipo.value.trim();
        
        const av = $('bdm-av-resp');
        av.hidden = !respSel; 
        av.textContent = respSel ? iniciales(respSel) : '';
        $('bdm-x-resp').hidden = !respSel && !F.resp.value.trim();
        
        const av2 = $('bdm-av-resp2');
        av2.hidden = !resp2Sel; 
        av2.textContent = resp2Sel ? iniciales(resp2Sel) : '';
        $('bdm-x-resp2').hidden = !resp2Sel && !F.resp2.value.trim();
    }

    async function ayudaEquipo() {
        const caja = $('bdm-ayuda-equipo');
        const eq = F.equipo.value.trim();
        const mio = ++ayudaPedido;
        if (!eq) {
            caja.innerHTML = '';
            return;
        }
        try {
            const u = CFG.urlUltimo + '?equipo=' + encodeURIComponent(eq) + '&area=' + encodeURIComponent(F.area.value) + (idEdit ? '&excluir=' + idEdit : '');
            
            const d = await (
                await fetch(u, {
                    credentials: 'same-origin' }
                )
            ).json();
            if (mio !== ayudaPedido) return;
            if (!d.existe) { 
                caja.innerHTML = ''; return; 
            }

            const f = fechaCorta(d.fecha);
            caja.innerHTML = d.pendiente
                ? '<div class="bdm-aviso">' + esc(fmt(I.avisoPendiente, { fecha: f, texto: recorte(d.pendiente, 70) })) + '</div>'
                : esc(fmt(I.ayudaUltimo, { fecha: f, resp: d.responsable || '—' }));
        } catch (e) {
            caja.innerHTML = '';
        }
    }

    crearCombo({
        input: F.equipo,
        lista: $('bdm-lista-equipo'),
        url:   CFG.urlBuscarEquipos,
        libre: true,
        item: it => '<span>' + esc(it.nombre) + '</span><small>' + esc(it.descripcion || '') + '</small>',
        alEscribir: () => {
            error('equipo', '');
            pintarCombos();
        },
        elegir: it => {
            F.equipo.value = it.nombre;
            pintarCombos();
            ayudaEquipo();
        },
        elegirLibre: t => {
            F.equipo.value = t;
            pintarCombos();
            ayudaEquipo();
        },
        alSalir: ayudaEquipo
    });
    crearCombo({
        input: F.resp,
        lista: $('bdm-lista-resp'),
        url:   CFG.urlBuscarResponsables,
        libre: false,
        item: it => '<span class="bdm-combo-av" style="width:24px;height:24px;font-size:10px">' + esc(iniciales(it.nombre)) + '</span><span>' + esc(it.nombre) + '</span><small>' + esc(it.descripcion || '') + '</small>',
        alEscribir: () => {
            respSel = '';
            error('responsable', '');
            pintarCombos();
        },
        elegir: it => {
            respSel = it.nombre;
            F.resp.value = it.nombre;
            pintarCombos();
        }
    });
    crearCombo({
        input: F.resp2,
        lista: $('bdm-lista-resp2'),
        url:   CFG.urlBuscarResponsables,
        libre: false,
        item: it => '<span class="bdm-combo-av" style="width:24px;height:24px;font-size:10px">' + esc(iniciales(it.nombre)) + '</span><span>' + esc(it.nombre) + '</span><small>' + esc(it.descripcion || '') + '</small>',
        alEscribir: () => {
            resp2Sel = '';
            error('responsable2', '');
            pintarCombos();
        },
        elegir: it => {
            if (respSel && it.nombre.toLowerCase() === respSel.toLowerCase()) {
                F.resp2.value = '';
                error('responsable2', I.errResp2Igual);
                pintarCombos();
                return;
            }
            resp2Sel = it.nombre;
            F.resp2.value = it.nombre;
            error('responsable2', '');
            pintarCombos();
        }
    });
    $('bdm-x-resp2').addEventListener('click', () => {
        resp2Sel = '';
        F.resp2.value = '';
        pintarCombos();
        F.resp2.focus();
    });
    $('bdm-x-equipo').addEventListener('click', () => {
        F.equipo.value = '';
        pintarCombos();
        ayudaEquipo();
        F.equipo.focus();
    });
    $('bdm-x-resp').addEventListener('click', () => {
        respSel = '';
        F.resp.value = '';
        pintarCombos();
        F.resp.focus();
    });

    // ── 7. Imágenes (máx. 2: las ya guardadas + las nuevas) ─────────────────
    const totalImgs = () => existentes.length + nuevas.length;
    function pintarImagenes() {
        const max = CFG.maxImagenes || 2;
        let h = existentes.map(x => '<div class="bdm-img"><img src="' + esc(x.url) + '" alt=""><button type="button" data-q-ex="' + x.id + '" aria-label="' + esc(I.quitarImagen) + '">✕</button></div>').join('')
              + nuevas.map((n, i) => '<div class="bdm-img"><img src="' + n.url + '" alt=""><button type="button" data-q-nu="' + i + '" aria-label="' + esc(I.quitarImagen) + '">✕</button></div>').join('');
        for (let i = totalImgs(); i < max; i++) {
            h += '<button type="button" class="bdm-add" data-add><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>' + esc(I.agregar) + '</button>';
        }
        $('bdm-imgs').innerHTML = h;
        $('bdm-cnt-img').textContent = totalImgs() + ' / ' + max;
    }
    function agregarArchivos(lista) {
        error('imagenes', '');
        for (const f of Array.from(lista)) {
            if (!/^image\/(jpeg|png)$/.test(f.type) || f.size > 5 * 1024 * 1024) { error('imagenes', I.soloImagenes); continue; }
            if (totalImgs() >= (CFG.maxImagenes || 2)) {
                error('imagenes', fmt(I.maxImagenes, { n: CFG.maxImagenes || 2 }));
                break;
            }
            nuevas.push({ file: f, url: URL.createObjectURL(f) });
        }
        pintarImagenes();
    }
    $('bdm-imgs').addEventListener('click', e => {
        const ex = e.target.closest('[data-q-ex]'), nu = e.target.closest('[data-q-nu]');
        if (ex) {
            const id = +ex.dataset.qEx; existentes = existentes.filter(x => x.id !== id);
            quitadas.push(id);
            pintarImagenes();
        } else if (nu) {
            const [q] = nuevas.splice(+nu.dataset.qNu, 1);
            URL.revokeObjectURL(q.url); pintarImagenes();
        } else if (e.target.closest('[data-add]')) {
            $('bdm-file').click();
        }
    });
    $('bdm-file').addEventListener('change', e => {
        agregarArchivos(e.target.files);
        e.target.value = '';
    });
    $('bdm-imgs').addEventListener('dragover', e => {
        e.preventDefault();
        $('bdm-imgs').classList.add('arrastrando');
    });
    $('bdm-imgs').addEventListener('dragleave', () => $('bdm-imgs').classList.remove('arrastrando'));
    $('bdm-imgs').addEventListener('drop', e => {
        e.preventDefault();
        $('bdm-imgs').classList.remove('arrastrando');
        agregarArchivos(e.dataTransfer.files);
    });
    fondo.addEventListener('paste', e => {
        const fs = Array.from((e.clipboardData || {}).files || []).filter(f => f.type.indexOf('image/') === 0);
        if (fs.length) {
            e.preventDefault();
            agregarArchivos(fs);
        }
    });

    // ── 8. Abrir / cerrar el modal ──────────────────────────────────────────
    // "Foto" del formulario: si cambia respecto a `inicial`, hay cambios sin guardar
    const firma = () => JSON.stringify([
        F.act.value,
        hayPend ? F.pend.value : '',
        hayPend,
        F.area.value,
        getFecha(),
        F.equipo.value.trim(),
        respSel,
        resp2Sel,
        existentes.map(x => x.id),
        quitadas,
        nuevas.length
    ]);

    function pintarTodo() {
        limpiarErrores(); 
        pintarSino(); 
        pintarCombos(); 
        pintarImagenes(); 
        pintarFecha();
        $('bdm-ayuda-equipo').innerHTML = '';
    }

    function mostrar(origen) {
        abrio = origen || document.activeElement;
        $('bdm-conf').hidden = true;
        fondo.hidden = false;
        document.body.style.overflow = 'hidden';
        F.act.focus();
    }

    function abrirNuevo(origen) {
        modo     = 'nuevo';
        idEdit   = '';
        hayPend  = true;
        respSel  = '';
        resp2Sel = '';

        F.act.value    = '';
        F.pend.value   = '';
        F.area.value   = areaActual();
        F.equipo.value = '';
        F.resp.value   = '';
        F.resp2.value  = '';

        setFecha(hoyIso());

        existentes = [];
        quitadas   = [];
        nuevas     = [];

        $('bdm-titulo').textContent  = I.tituloNuevo;
        $('bdm-sub').textContent     = I.subNuevo;
        $('bdm-guardar').textContent = I.guardarRegistro;
        pintarTodo();
        inicial = firma();
        mostrar(origen);
    }

    async function abrirEditar(fila, origen) {
        const d  = fila.dataset;
        modo     = 'editar';
        idEdit   = d.id;
        hayPend  = !!d.pendiente;
        respSel  = d.responsable || '';
        resp2Sel = d.responsable2 || '';

        F.act.value    = d.actividad || '';
        F.pend.value   = d.pendiente || '';
        F.area.value   = d.area;
        F.equipo.value = d.equipo || '';
        F.resp.value   = respSel;
        F.resp2.value  = resp2Sel;

        setFecha(d.fechaIso);

        existentes = [];
        quitadas   = [];
        nuevas     = [];

        $('bdm-titulo').textContent  = I.tituloEditar;
        $('bdm-sub').textContent     = fmt(I.subEditar, { fecha: d.creado });
        $('bdm-guardar').textContent = I.guardarCambios;
        pintarTodo();
        inicial = firma();
        mostrar(origen);
        ayudaEquipo();

        try {
            const r = await fetch(CFG.urlImagenesBase + d.id + '/imagenes/', {
                credentials: 'same-origin' }
            );

            const j = await r.json();

            if (idEdit !== d.id || fondo.hidden) return;   // ya se cerró o se abrió otro registro

            const sinCambios = firma() === inicial;
            existentes = j.imagenes || [];
            pintarImagenes();
            if (sinCambios) inicial = firma();
        } catch (e) {
            /* sin imágenes */
        }
    }

    function cerrarYa() {
        fondo.hidden = true;
        $('bdm-conf').hidden = true;
        document.body.style.overflow = '';
        nuevas.forEach(n =>
            URL.revokeObjectURL(n.url)
        );
        if (abrio && abrio.focus && document.contains(abrio)) abrio.focus();
    }

    function intentarCerrar() {
        if (firma() !== inicial) {
            $('bdm-conf').hidden = false;
            $('bdm-conf-seguir').focus();
        } else cerrarYa();
    }

    $('bdm-x').addEventListener('click', intentarCerrar);
    $('bdm-cancelar').addEventListener('click', intentarCerrar);
    fondo.addEventListener('mousedown', e => {
        if (e.target === fondo) {
            intentarCerrar();
        }
    });
    $('bdm-conf-seguir').addEventListener('click', () => {
        $('bdm-conf').hidden = true;
        F.act.focus();
    });
    $('bdm-conf-descartar').addEventListener('click', cerrarYa);

    // ── 9. Validar y guardar ────────────────────────────────────────────────
    function validar() {
        limpiarErrores();
        
        let primero = null;
        const falla = (k, m, el) => {
            error(k, m);
            if (!primero) primero = el;
        };

        if (!F.act.value.trim()) falla('actividad', I.errActividad, F.act);
        if (hayPend && !F.pend.value.trim()) falla('pendiente', I.errPendiente, F.pend);
        if (!F.area.value) falla('area', I.errArea, F.area);

        const f = getFecha();
        if (!f) {
            falla('fecha', I.errFecha, CAMPOS.fecha);
        } else if (f > hoyIso()) {
            falla('fecha', I.errFutura, CAMPOS.fecha);
        }
        if (!F.equipo.value.trim()) falla('equipo', I.errEquipo, F.equipo);
        if (!respSel) falla('responsable', I.errResp, F.resp);
        if (F.resp2.value.trim() && !resp2Sel) {
            falla('responsable2', I.errResp2, F.resp2);
        } else if (resp2Sel && respSel && resp2Sel.toLowerCase() === respSel.toLowerCase()) {
            falla('responsable2', I.errResp2Igual, F.resp2);
        }
        if (primero) {
            primero.focus();
            return false;
        }
        return true;
    }

    async function guardar() {
        if (guardando || !validar()) return;
        guardando = true;

        const btn = $('bdm-guardar'),
        txt = btn.textContent;
        btn.disabled = true;
        btn.textContent = I.guardando;

        const cab = { 'X-CSRFToken': CFG.csrf };

        try {
            const fd = new FormData();
            fd.append('area', F.area.value);
            fd.append('fecha', getFecha());
            fd.append('equipo', F.equipo.value.trim());
            fd.append('actividad_realizada', F.act.value.trim());
            fd.append('hay_pendiente', hayPend ? 'si' : 'no');
            fd.append('pendiente', hayPend ? F.pend.value.trim() : '');
            fd.append('responsable', respSel);
            fd.append('responsable2', resp2Sel);

            // Ids de fotos guardadas que se quitaron (el servidor las borra solo si se guarda bien).
            quitadas.forEach(id =>
                fd.append(
                    'quitar_imagenes',
                    id
                )
            );
            // Fotos nuevas del modal, cada una con su nombre original.
            nuevas.forEach(n =>
                fd.append(
                    'imagenes',
                    n.file,
                    n.file.name
                )
            );

            // Guarda en el servidor (nuevo → guardar/, editar → guardar/<id>/); responde {ok, id} o {ok:false, errores}.
            const r = await fetch(CFG.urlGuardar + (modo === 'editar' ? idEdit + '/' : ''), {
                method: 'POST',
                credentials: 'same-origin',
                headers: cab,
                body: fd }
            );

            const d = await r.json();
            if (!r.ok || !d.ok) {
                const errs = d.errores || {};
                // Errores de validación del servidor ({campo: mensaje}): cada uno se muestra bajo su campo.
                Object.keys(errs).forEach(k =>
                    error(k, errs[k])
                );
                if (!Object.keys(errs).length) error('general', d.error || I.errorGuardar);
                return;
            }
            inicial = firma();
            cerrarYa();
            toast(I.toastGuardado);
            refrescar(d.id);
        } catch (e) {
            error('general', I.errorGuardar);
        } finally {
            guardando = false;
            btn.disabled = false;
            btn.textContent = txt;
        }
    }
    $('bdm-guardar').addEventListener('click', guardar);

    // ── 10. Refrescar la tabla sin recargar la página y resaltar el registro ─
    async function refrescar(id) {
        try {
            const doc = new DOMParser().parseFromString(
                // Vuelve a pedir esta misma página (con sus filtros) y toma su HTML.
                await (
                    await fetch(location.href, {
                        credentials: 'same-origin' })
                ).text(),
                'text/html'
            );
            // Reemplaza KPIs, filtros, filas de la tabla, contador y paginación por los de la página recién pedida.
            ['.bd-kpis', '.bd-seg', '.bd-tabla tbody', '.bd-pie > span:first-child', '.bd-pag'].forEach(sel => {
                const n = doc.querySelector('#bd-raiz ' + sel),
                o = raiz.querySelector(sel);
                if (n && o) o.replaceWith(n);
            });

            const fila = $('bd-fila-' + id);
            if (fila) {
                fila.classList.add('bd-nueva');
                fila.scrollIntoView({ block: 'nearest' });
                setTimeout(() => fila.classList.remove('bd-nueva'), 2200);
            }
        } catch (e) {
            window.location.reload();
        }
    }

    // ── 11. Lista: filtros en la URL, orden, clic en fila, botones de la fila ─
    function ir(c) {
        const u = new URL(window.location.href);
        Object.keys(c).forEach(k =>
            {
                if (c[k] === '' || c[k] == null) {
                    u.searchParams.delete(k);
                } else {
                    u.searchParams.set(k, c[k]);
                }
            }
        );
        u.searchParams.delete('page');
        window.location.assign(u);
    }

    raiz.addEventListener('input', e => {
        if (e.target.id !== 'bd-q') return;
        clearTimeout(tq2);
        tq2 = setTimeout(() => {
            try {
                sessionStorage.setItem('bd-foco-q', '1');
            } catch (er) {/* sin storage */}
            ir({ q: e.target.value.trim() });
        }, 250);
    });

    // Tras recargar por la búsqueda, el cursor vuelve al buscador para seguir escribiendo.
    try {
        if (sessionStorage.getItem('bd-foco-q')) {
            sessionStorage.removeItem('bd-foco-q');
            
            const q = $('bd-q'); 
            q.focus(); 
            q.setSelectionRange(q.value.length, q.value.length);
        }
    } catch (e) {/* sin storage */}

    raiz.addEventListener('click', e => {
        const s = e.target.closest('[data-pend]');
        if (s) { 
            ir({ 
                pendiente: s.dataset.pend }); 
            return;
        }
        if (e.target.closest('#bd-orden')) { 
            ir({ orden: new URL(window.location.href).searchParams.get('orden') === 'fecha' ? '' : 'fecha' }); 
            return;
        }
        
        const nuevo = e.target.closest('#bd-nuevo');
        if (nuevo) { 
            abrirNuevo(nuevo); 
            return; 
        }
    });
    // Doble clic en la fila → editar (los botones y enlaces de la fila no cuentan)
    raiz.addEventListener('dblclick', e => {
        const tr = e.target.closest('tr.bd-fila');
        if (tr && CFG.puedeEditar && !e.target.closest('button, a')) {
            window.getSelection()?.removeAllRanges();   // el doble clic selecciona texto; se limpia
            abrirEditar(tr, tr);
        }
    });

    // Rango de fechas: se aplica cuando el calendario ya se cerró
    const calAbierto = () => !!document.querySelector('.dpr-popover.dpr-abierto');
    function aplicarRango() {
        if (!rangoPend || calAbierto()) return;
        rangoPend = false;
        
        const d = raiz.querySelector('.dpr-desde-value');
        const h = raiz.querySelector('.dpr-hasta-value');
        if (d && h) {
            ir({ 
                rango: 'rango', 
                desde: d.value, 
                hasta: h.value });
        }
    }

    raiz.addEventListener('change', e => {
        if (!e.target.matches('.dpr-desde-value, .dpr-hasta-value')) return;
        rangoPend = true;
        clearTimeout(tr2);
        tr2 = setTimeout(aplicarRango, 150);
    });
    ['click', 'keyup'].forEach(ev =>
        document.addEventListener(ev, () => setTimeout(aplicarRango, 0))
    );

    // Botones de cada fila (onclick de la plantilla)
    window.bdEditar = (e, id) => {
        const fila = $('bd-fila-' + id);
        if (fila) abrirEditar(fila, e.currentTarget);
    };
    window.bdEliminar = (e, id) => {
        const fila = $('bd-fila-' + id);
        if (fila) {
            confirmarEliminarBitacora(e,
                fila.dataset.eliminar,
                    fmt(I.eliminarTxt,
                        {
                            fecha:  fila.dataset.fecha,
                            equipo: fila.dataset.equipo || '—'
                        }
                    )
            );
        }
    };

    // ── 12. Teclado: Escape cierra lo de más arriba; Ctrl+Enter guarda; Tab queda dentro ──
    document.addEventListener('keydown', e => {
        if (fondo.hidden) return;
        if (e.key === 'Escape') {
            if (fondo.querySelector('.bdm-lista:not([hidden])') || document.querySelector('.dp-popover.dp-abierto')) return;
            e.stopPropagation();
            if (!$('bdm-conf').hidden) {
                $('bdm-conf').hidden = true;
                F.act.focus();
            } else intentarCerrar();
            return;
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            guardar();
            return;
        }
        if (e.key !== 'Tab') return;

        const zona = !$('bdm-conf').hidden ? $('bdm-conf') : fondo;
        const f = Array.from(
            zona.querySelectorAll('button:not([disabled]), input:not([hidden]), textarea, select, [tabindex="0"]')
        ).filter(x => x.offsetParent);
        if (!f.length) return;

        const a = f[0];
        const z = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) {
            e.preventDefault();
            z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
            e.preventDefault();
            a.focus();
        }
    }, true);
})();
