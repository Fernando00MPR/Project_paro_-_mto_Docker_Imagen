/* respaldos.js — Pantalla Respaldos de la base de datos (escritorio), login_app/respaldos.html.
   Depende de: window.RSP_CFG (plantilla: URLs e i18n) y showToast (base_menu.html).

   respaldos.js
   ├── 1. Configuración ────────────────── CFG, T, t(clave, vars), mb(bytes), duracion(seg)
   ├── 2. Fechas relativas ─────────────── "hace 12 min" · "hoy · hace 12 min"; se actualizan cada minuto
   ├── 3. Avance (solo con respaldo en curso)
   │   ├── consultar() ────────────────── /respaldos/estado/ cada 2 s → pintar(d)
   │   ├── pintar(d) ──────────────────── %, barra con rayas, MB, tiempo, faltan, pasos, botón del encabezado
   │   └── al terminar ────────────────── barra al 100 %, aviso guardado y recarga (ok · error · cancelado)
   ├── 4. Cancelar ─────────────────────── confirma, POST /respaldos/cancelar/ y espera a que se detenga
   ├── 5. Aviso tras recargar ──────────── "Respaldo generado · 292 KB" / "Respaldo cancelado" (sessionStorage)
   ├── 6. Menú ⋯ de cada respaldo ──────── Copiar nombre · Cómo restaurar (abre la sección y baja hasta ella)
   └── 7. Copiar el comando de restaurar ─ portapapeles + aviso */
(function () {
    'use strict';

    // ── 1. Configuración ────────────────────────────────────────────────────
    const raiz = document.getElementById('rsp');
    if (!raiz) return;
    const CFG  = window.RSP_CFG || {};
    const T    = CFG.i18n || {};
    const t    = (k, v) => Object.keys(v || {}).reduce((s, x) => s.split('{' + x + '}').join(v[x]), T[k] || k);
    const lang = document.documentElement.lang || 'es';
    const toast = (m, tipo) => { if (typeof window.showToast === 'function') window.showToast(m, tipo || 'success'); };
    const csrf = () => (document.querySelector('[name=csrfmiddlewaretoken]') || {}).value || '';
    
    // Tamaño legible: 0,3 MB · 12 MB · 1,2 GB
    function mb(b) {
        const g = b >= 1073741824;
        const v = g ? b / 1073741824 : b / 1048576;
        return v.toLocaleString(lang, { maximumFractionDigits: v < 10 ? 1 : 0 }) + (g ? ' GB' : ' MB');
    }
    const duracion = s => (s >= 60 ? Math.floor(s / 60) + ' min ' : '') + (s % 60) + ' s';

    // ── 2. Fechas relativas ─────────────────────────────────────────────────
    function hace(iso) {
        const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
        if (min < 1)  return t('haceMomento');
        if (min < 60) return t('haceMin', { n: min });
        
        const h = Math.floor(min / 60);
        if (h < 24) return t('haceH', { n: h });
        
        const d = Math.floor(h / 24);
        return d === 1 ? t('haceDia') : t('haceDias', { n: d });
    }
    function diaRel(iso) {
        const f = new Date(iso), hoy = new Date();
        const ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1);
        if (f.toDateString() === hoy.toDateString()) return t('hoy') + ' · ' + hace(iso);
        if (f.toDateString() === ayer.toDateString()) return t('ayer') + ' · ' + hace(iso);
        return hace(iso);
    }
    function pintarFechas() {
        raiz.querySelectorAll('.rsp-rel').forEach(el => { el.textContent = hace(el.dataset.iso); });
        raiz.querySelectorAll('.rsp-rel-dia').forEach(el => { el.textContent = diaRel(el.dataset.iso); });
    }
    pintarFechas();
    setInterval(pintarFechas, 60000);

    // ── 3. Avance ───────────────────────────────────────────────────────────
    const prog = document.getElementById('rsp-prog');
    const btnCrear = document.getElementById('rsp-btn-crear');
    document.getElementById('rsp-form-crear').addEventListener('submit', () => {
        btnCrear.disabled = true;       // un solo clic (el formulario ya se está enviando)
    });

    if (prog) {
        const barra   = document.getElementById('rsp-barra');
        const relleno = barra.firstElementChild;
        const ORDEN   = ['conectar', 'exportar', 'verificar'];
        let terminado = false;

        function pintar(d) {
            const pct = d.pct || 0;
            relleno.style.width = pct + '%';
            barra.setAttribute('aria-valuenow', pct);
            document.getElementById('rsp-pct').textContent = pct + ' %';
            btnCrear.querySelector('.rsp-btn-txt').textContent = t('respaldando', { p: pct });

            // Paso actual (texto del título y chips: hecho ✓ · actual ● · pendiente ○)
            const i = ORDEN.indexOf(d.paso);
            const conTablas = d.tablas_total ? t('exportandoN', { n: d.tablas, total: d.tablas_total }) : t('exportando');
            const textoPaso = { conectar: t('conectando'), exportar: conTablas, verificar: t('verificando') }[d.paso] || '';
            document.getElementById('rsp-paso-txt').textContent = textoPaso ? '· ' + textoPaso : '';
            document.querySelectorAll('#rsp-pasos li').forEach((li, k) => {
                li.classList.toggle('hecho', k < i);
                li.classList.toggle('actual', k === i);
                li.firstElementChild.textContent = k < i ? '✓' : (k === i ? '●' : '○');
                if (li.dataset.paso === 'exportar') li.querySelector('.rsp-paso-txt').textContent = conTablas;
            });

            // MB (contra el respaldo anterior si lo hay), tiempo y tiempo restante (solo si ya hay con qué estimar)
            const elMb = document.getElementById('rsp-mb');
            elMb.hidden = !d.escritos;
            if (d.escritos) {
                elMb.innerHTML = d.referencia
                    ? t('deMb', { a: '<b>' + mb(d.escritos) + '</b>', b: mb(d.referencia) })
                    : t('escritos', { a: '<b>' + mb(d.escritos) + '</b>' });
            }
            document.getElementById('rsp-tiempo').innerHTML = t('tiempo', { t: '<b>' + duracion(d.segundos) + '</b>' });
            
            const elFaltan = document.getElementById('rsp-faltan');
            const estimable = d.paso === 'exportar' && pct >= 8 && d.segundos >= 3;
            elFaltan.hidden = !estimable;
            if (estimable) elFaltan.textContent = t('faltan', { t: duracion(Math.max(1, Math.round(d.segundos * (95 - pct) / pct))) });
        }

        // Terminó (bien, con error o cancelado): deja el aviso para después de recargar y recarga
        function alTerminar(d) {
            terminado = true;
            if (d.estado === 'ok') {
                relleno.style.width = '100%';
                barra.setAttribute('aria-valuenow', 100);
                document.getElementById('rsp-pct').textContent = '100 %';
                guardarAviso({ m: t('generado', { t: mb(d.tamano || 0) }), tipo: 'success' });
            } else if (d.estado === 'cancelado') {
                guardarAviso({ m: t('cancelado'), tipo: 'info' });
            }                                   // error: la alerta roja ya sale en la página
            setTimeout(() => location.reload(), d.estado === 'ok' ? 900 : 200);
        }

        function consultar() {
            fetch(CFG.urlEstado, { credentials: 'same-origin', cache: 'no-store' })
                .then(r => (r.ok ? r.json() : Promise.reject()))
                .then(d => {
                    if (!d.en_curso) { alTerminar(d); return; }
                    pintar(d);
                    setTimeout(consultar, 2000);
                })
                .catch(() => setTimeout(consultar, 5000));   // sin red: reintenta más despacio
        }
        consultar();

        // ── 4. Cancelar ─────────────────────────────────────────────────────
        const btnCancelar = document.getElementById('rsp-cancelar');
        btnCancelar.addEventListener('click', () => {
            if (terminado || !window.confirm(t('cancelarConf'))) return;
            btnCancelar.disabled = true;
            btnCancelar.textContent = t('cancelando');
            fetch(CFG.urlCancelar, { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRFToken': csrf() } })
                .then(r => r.json().catch(() => ({})))
                .then(d => {
                    if (!d.ok) throw new Error(d.error || '');
                    // la consulta cada 2 s verá el estado "cancelado" y recargará
                })
                .catch(e => {
                    btnCancelar.disabled = false;
                    btnCancelar.textContent = T.cancelar || btnCancelar.textContent;
                    toast({ title: t('noCancelar'), description: (e && e.message) || window.TXT_REVISA_CONEXION }, 'error');
                });
        });
    }

    // ── 5. Aviso tras recargar ──────────────────────────────────────────────
    function guardarAviso(a) {
        try { sessionStorage.setItem('rsp-aviso', JSON.stringify(a)); } catch (e) { /* sin storage */ }
    }
    try {
        const a = JSON.parse(sessionStorage.getItem('rsp-aviso') || 'null');
        sessionStorage.removeItem('rsp-aviso');
        if (a && a.m && !prog) toast(a.m, a.tipo);
    } catch (e) { /* sin storage */ }

    // ── 6. Menú ⋯ de cada respaldo ──────────────────────────────────────────
    let menuAbierto = null;
    function cerrarMenu(foco) {
        if (!menuAbierto) return;

        const { btn, menu } = menuAbierto;
        menu.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        if (foco) btn.focus();
        menuAbierto = null;
    }
    raiz.addEventListener('click', e => {
        const btn = e.target.closest('.rsp-mas-btn');
        if (btn) {
            const menu = btn.nextElementSibling;
            const yaAbierto = menuAbierto && menuAbierto.btn === btn;
            cerrarMenu();
            if (!yaAbierto) {
                menu.hidden = false;
                btn.setAttribute('aria-expanded', 'true');
                menuAbierto = { btn, menu };
                menu.querySelector('button').focus();
            }
            return;
        }
        const op = e.target.closest('.rsp-menu [data-accion]');
        if (op && menuAbierto) {
            const nombre = menuAbierto.btn.dataset.nombre;
            cerrarMenu();
            if (op.dataset.accion === 'copiar') {
                copiar(nombre, t('nombreCopiado'));
            } else {
                const sec = document.getElementById('rsp-restaurar');
                const cmd = document.getElementById('rsp-cmd-txt');
                if (sec && cmd) {
                    cmd.textContent = 'pg_restore --clean --if-exists --no-owner -d ' + cmd.dataset.base + ' ' + nombre;
                    sec.open = true;
                    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }
        }
    });
    document.addEventListener('pointerdown', e => {
        if (menuAbierto && !menuAbierto.btn.parentElement.contains(e.target)) cerrarMenu();
    });
    document.addEventListener('keydown', e => {
        if (!menuAbierto) return;
        const ops = [...menuAbierto.menu.querySelectorAll('button')];
        const i = ops.indexOf(document.activeElement);
        if (e.key === 'Escape') { 
            e.preventDefault(); 
            cerrarMenu(true); 
        } else if (e.key === 'ArrowDown') { 
            e.preventDefault(); 
            ops[(i + 1) % ops.length].focus(); 
        } else if (e.key === 'ArrowUp') { 
            e.preventDefault(); 
            ops[(i - 1 + ops.length) % ops.length].focus(); 
        } else if (e.key === 'Tab') cerrarMenu();
    });

    // ── 7. Copiar ───────────────────────────────────────────────────────────
    function copiar(texto, aviso) {
        const ok = () => toast(aviso, 'success');
        const mal = () => toast(t('noCopiar'), 'error');
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(texto).then(ok, mal);
            return;
        }
        // Sin HTTPS (p. ej. por IP en la red local) no hay API de portapapeles: se usa un textarea temporal
        const ta = document.createElement('textarea');
        ta.value = texto; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;';
        document.body.appendChild(ta); ta.select();
        try { 
            document.execCommand('copy') ? ok() : mal(); 
        } catch (e) { 
            mal(); 
        }
        ta.remove();
    }
    const btnCmd = document.getElementById('rsp-copiar-cmd');
    if (btnCmd) btnCmd.addEventListener('click', () => copiar(document.getElementById('rsp-cmd-txt').textContent.trim(), t('copiado')));
})();
