/* backlog_movil.js — Vista de celular (≤1023px) del Backlog de seguimientos.
   Los datos ya vienen en el HTML (misma vista que escritorio). Aquí solo:
   color del atraso, iniciales, conteos/barras por persona (que el filtro por
   tipo recalcula), abrir/cerrar responsables y la hoja de más acciones.
   Depende de: BACKLOG_MOVIL.i18n (plantilla), abrirModalConAnimacion / cerrarModalConAnimacion.

   backlog_movil.js
   ├── 1. Arranque ─────────────────────── sin #bk-movil en la página, no hace nada
   │
   ├── 2. Configuración y utilidades
   │   ├── t(clave, vars) ─────────────── texto de BACKLOG_MOVIL.i18n con {variables}
   │   ├── RANGOS ─────────────────────── límites de antigüedad en días (de views/backlog.py)
   │   ├── iniciales(nombre) ──────────── "Juan Manuel Perez Lopez" → JP
   │   └── desglose(ot, co) ───────────── "3 OTs · 1 correctivo"
   │
   ├── 3. DOM y estado ─────────────────── personas · hojas · disparador
   │
   ├── 4. Tarjetas al cargar ───────────── color del atraso (r1…r5) e iniciales del avatar
   │
   ├── 5. Filtro por tipo
   │   ├── aplicarTipo(tipo) ──────────── muestra / oculta órdenes y recalcula conteos y barras
   │   └── ponerTipo(tipo) ────────────── botones, URL ?tipo= y conteos del selector de semana
   │
   ├── 6. Responsables ─────────────────── clic en la cabecera → abre / cierra sus órdenes
   │
   ├── 7. Hoja de más acciones
   │   ├── abrirHoja(hoja, e) ─────────── abre y enfoca la opción actual · window.bkAbrirMas
   │   ├── cerrarHoja(hoja) ───────────── cierra y devuelve el foco al botón que la abrió
   │   └── clic en el fondo · Escape · animationend
   │
   └── 8. Inicio ───────────────────────── aplica el tipo de la URL (?tipo=ot|manual) */

(function () {
    // ── 1. Arranque ─────────────────────────────────────────────────────────
    // Raíz de esta vista: si no está en la página (otra vista o pantalla), el script no hace nada.
    const raiz = document.getElementById('bk-movil');
    if (!raiz) return;

    // ── 2. Configuración y utilidades ───────────────────────────────────────
    const T = (window.BACKLOG_MOVIL || {}).i18n || {};
    // Traduce una clave del i18n y reemplaza {variables}: t('nOts', { n: 3 }) → "3 OTs".
    const t = (k, vars) => {
        let s = T[k] || k;
        Object.keys(vars || {}).forEach(v => { 
            s = s.split('{' + v + '}').join(vars[v]); 
        });
        return s;
    };
    // Rangos de antigüedad: vienen de la vista (RANGOS_ANTIGUEDAD en views/backlog.py).
    const RANGOS = (raiz.dataset.rangos || '7,14,21,31').split(',').map(Number);

    // Iniciales: primera letra del nombre y del primer apellido
    // ("Felipe Hernández" → FH, "Fernando Manuel Paz Rodriguez" → FP).
    function iniciales(nombre) {
        const p = (nombre || '').trim().split(/\s+/).filter(Boolean);
        if (!p.length) return '—';
        
        const apellido = p.length >= 4 ? p[2] : p[1];
        return (p[0][0] + (apellido ? apellido[0] : '')).toUpperCase();
    }

    // Texto "3 OTs · 1 correctivo" de cada persona.
    function desglose(ot, co) {
        const partes = [];
        if (ot) partes.push(ot === 1 ? t('unaOt') :        t('nOts',         { n: ot }));
        if (co) partes.push(co === 1 ? t('unCorrectivo') : t('nCorrectivos', { n: co }));
        return partes.join(' · ');
    }

    // ── 3. DOM y estado ─────────────────────────────────────────────────────
    const personas = Array.from(raiz.querySelectorAll('.bk-persona'));
    const hojas    = ['bk-sheet-mas'].map(id => document.getElementById(id)).filter(Boolean);
    let disparador = null;   // botón que abrió la hoja (recibe el foco al cerrarla)

    // ── 4. Tarjetas al cargar: color del atraso e iniciales ─────────────────
    raiz.querySelectorAll('.bk-dias').forEach(el => {
        const d = +el.dataset.dias || 0;
        el.classList.add('r' + ((RANGOS.findIndex(lim => d <= lim) + 1) || RANGOS.length + 1));
    });
    raiz.querySelectorAll('.bk-avatar').forEach(el => {
        el.textContent = iniciales(el.dataset.nombre);
    });

    // ── 5. Filtro por tipo ──────────────────────────────────────────────────
    // Muestra solo las órdenes del tipo ('' = todas) y recalcula conteos, desglose y barras de cada persona.
    function aplicarTipo(tipo) {
        const datos = personas.map(p => {
            let ot = 0, co = 0;
            p.querySelectorAll('.bk-ordenes li').forEach(li => {
                const visible = !tipo || li.dataset.tipo === tipo;
                li.hidden = !visible;
                if (!visible) return;
                if (li.dataset.tipo === 'ot') ot++; else co++;
            });
            return { p, ot, co };
        });
        // Las barras son relativas a la persona con más vencidas (con el filtro activo).
        const max = Math.max(1, ...datos.map(d => d.ot + d.co));
        datos.forEach(({ p, ot, co }) => {
            p.hidden = ot + co === 0;
            p.querySelector('.bk-num').textContent = ot + co;
            p.querySelector('.bk-desglose').textContent = desglose(ot, co);
            p.querySelector('.bk-barra-p i.ot').style.width = (ot / max * 100) + '%';
            p.querySelector('.bk-barra-p i.co').style.width = (co / max * 100) + '%';
            p.querySelector('.bk-barra-p').setAttribute('aria-label', desglose(ot, co));
        });
    }

    // El tipo va en la URL (?tipo=ot|manual) para que sobreviva al cambiar de área o de semana,
    // y los conteos del selector de semana lo siguen.
    function ponerTipo(tipo) {
        document.querySelectorAll('.bk-seg button').forEach(x => x.setAttribute('aria-pressed', x.dataset.tipo === tipo ? 'true' : 'false'));
        const url = new URL(location.href);
        tipo ? url.searchParams.set('tipo', tipo) : url.searchParams.delete('tipo');
        history.replaceState(null, '', url);
        raiz.querySelectorAll('[data-ws]').forEach(el => el.wsCategoria && el.wsCategoria(tipo));
        aplicarTipo(tipo);
    }
    document.querySelectorAll('.bk-seg button').forEach(b => b.addEventListener('click', () => ponerTipo(b.dataset.tipo)));

    // ── 6. Responsables: abrir / cerrar sus órdenes ─────────────────────────
    personas.forEach(p => {
        const head = p.querySelector('.bk-head');
        const cuerpo = p.querySelector('.bk-ordenes');
        head.addEventListener('click', () => {
            const abrir = head.getAttribute('aria-expanded') !== 'true';
            head.setAttribute('aria-expanded', abrir ? 'true' : 'false');
            cuerpo.hidden = !abrir;
        });
    });

    // ── 7. Hoja de más acciones ─────────────────────────────────────────────
    // Abre la hoja y pone el foco en la opción actual (o en la primera).
    function abrirHoja(hoja, e) {
        disparador = e && e.currentTarget;
        abrirModalConAnimacion(hoja, e);
        
        const actual = hoja.querySelector('[aria-current="true"]') || hoja.querySelector('a, button');
        if (actual) {
            actual.focus();
            actual.scrollIntoView({ block: 'nearest' });
        }
    }
    window.bkAbrirMas     = e => abrirHoja(document.getElementById('bk-sheet-mas'), e);
    // Cierra la hoja (si está abierta) y devuelve el foco al botón que la abrió.
    function cerrarHoja(hoja) {
        if (hoja.style.display === 'none') return;
        cerrarModalConAnimacion(hoja);
        if (disparador) disparador.focus();
    }
    hojas.forEach(h => h.addEventListener('click', e => {
        if (e.target === h) {
            cerrarHoja(h);
        }
    }));
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            hojas.forEach(cerrarHoja);
        }
    });
    document.addEventListener('animationend', e => {
        if (e.animationName === 'sheet-movil-in' && e.target.classList.contains('sheet-movil')) {
            e.target.style.animation = 'none';
        }
    });

    // ── 8. Inicio: aplica el tipo de la URL ─────────────────────────────────
    const tipoUrl = new URLSearchParams(location.search).get('tipo');
    ponerTipo(tipoUrl === 'ot' || tipoUrl === 'manual' ? tipoUrl : '');
})();
