/* escaner_qr.js — Escáner de etiquetas QR (#pm-esc, mto_app/qr/_escaner_qr.html). Lo abre cualquier botón con
   data-abrir-escaner: "Escanear" del Plan en celular y "Escanear otra etiqueta" de la pantalla qr_tarea.
   Dos modos, según lo que deje el navegador:
   ├── En vivo ──── https + Chrome en Android (BarcodeDetector): visor de la cámara a pantalla completa, lee cada 200 ms
   └── Foto ─────── http, iPhone o PC (el navegador bloquea la cámara en vivo o no trae lector de QR): abre la cámara
                    del celular, se toma la foto de la etiqueta y la lee jsQR (mto_app/vendor/jsqr/jsQR.js, se carga
                    solo la primera vez que hace falta). Si el modo en vivo falla (permiso, lector sin QR), ofrece
                    "Tomar foto de la etiqueta".
   En los dos, del QR toma área + código + rutina y abre la pantalla qr_tarea en ESTE servidor, así sirve aunque la
   etiqueta se haya impreso con otra dirección (p. ej. la IP de la PC). La cámara se apaga al cerrar (✕, Escape) o
   al salir de la página. Los textos vienen traducidos en data-txt-* de #pm-esc. */
(function () {
    const caja = document.getElementById('pm-esc');
    if (!caja) return;
    let boton = null;                                       // el que lo abrió: recibe el foco al cerrar

    const video     = document.getElementById('pm-esc-video');
    const msg       = document.getElementById('pm-esc-msg');
    const btnFoto   = document.getElementById('pm-esc-foto-btn');
    const inputFoto = document.getElementById('pm-esc-foto');
    const txt       = caja.dataset;
    let flujo = null;
    let temporizador = null;
    let detector = null;
    let ocupado = false;
    let lector = null;                                      // promesa de carga de jsQR

    function mensaje(texto, tipo) {
        msg.textContent = texto;
        msg.dataset.tipo = tipo || '';
        caja.classList.toggle('sin-camara', tipo === 'error');
    }

    function mostrar(modoFoto) {
        caja.classList.toggle('modo-foto', modoFoto);
        btnFoto.hidden = true;
        caja.hidden = false;
        document.body.style.overflow = 'hidden';
        document.getElementById('pm-esc-cerrar').focus();
    }

    // Sin visor: mensaje y el botón "Tomar foto de la etiqueta"
    function ofrecerFoto(texto, tipo) {
        apagar();
        caja.classList.add('modo-foto');
        mensaje(texto, tipo);
        btnFoto.hidden = false;
    }

    // ── Del texto del QR a la pantalla qr_tarea de este servidor ─────────
    function destino(texto) {
        let u;
        try {
            u = new URL(texto, location.origin);
        } catch (e) {
            return null;
        }

        const area = u.searchParams.get('area');
        const codigo = u.searchParams.get('codigo');
        if (!u.pathname.endsWith(txt.urlQr) || !/^\d+$/.test(area || '') || !codigo) return null;

        const q = new URLSearchParams({ area, codigo, rutina: u.searchParams.get('rutina') || '' });
        return txt.urlQr + '?' + q.toString();
    }

    function abrirTarea(url) {
        if (navigator.vibrate) navigator.vibrate(60);
        mensaje(txt.txtAbriendo, 'ok');
        apagar();
        location.href = url;
    }

    // ── Modo en vivo ─────────────────────────────────────────────────────
    const hayEnVivo = () => window.isSecureContext && !!navigator.mediaDevices
        && !!navigator.mediaDevices.getUserMedia && 'BarcodeDetector' in window;

    async function leer() {
        if (ocupado || !flujo || video.readyState < 2) return;
        ocupado = true;
        try {
            const codigos = await detector.detect(video);
            for (const c of codigos) {
                const url = destino(c.rawValue);
                if (url) {
                    abrirTarea(url);
                    return;
                }
                mensaje(txt.txtAjeno, 'aviso');            // otro QR: se avisa y se sigue leyendo
            }
        } catch (e) { /* un cuadro que no se pudo leer: se intenta con el siguiente */ }
        finally { ocupado = false; }
    }

    async function abrirEnVivo() {
        mostrar(false);
        mensaje(txt.txtApunta);

        try {
            const formatos = await window.BarcodeDetector.getSupportedFormats();
            if (!formatos.includes('qr_code')) {
                ofrecerFoto(txt.txtFoto);
                return;
            }
            detector = detector || new window.BarcodeDetector({ formats: ['qr_code'] });
        } catch (e) {
            ofrecerFoto(txt.txtFoto);
            return;
        }

        try {
            flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        } catch (e) {
            ofrecerFoto(txt.txtPermiso, 'error');
            return;
        }

        // se cerró mientras el navegador pedía permiso
        if (caja.hidden) {
            apagar();
            return;
        }
        video.srcObject = flujo;
        try {
            await video.play();
        } catch (e) { /* con muted + playsinline no debería fallar */ }
        temporizador = setInterval(leer, 200);
    }

    // ── Modo foto ────────────────────────────────────────────────────────
    function cargarLector() {
        if (window.jsQR) return Promise.resolve();
        lector = lector || new Promise((ok, mal) => {
            const s = document.createElement('script');
            s.src = txt.urlLector;
            s.onload = ok;
            s.onerror = () => {
                lector = null;                              // para reintentar la próxima vez
                mal();
            };
            document.head.appendChild(s);
        });
        return lector;
    }

    // Abre la cámara del celular (en la PC, el selector de archivos). Tiene que ir directo en el clic, sin esperas
    // antes: si no, el navegador ya no lo cuenta como acción del usuario y no abre nada.
    function pedirFoto() {
        cargarLector().catch(() => {});                     // se va cargando mientras se toma la foto
        inputFoto.value = '';                               // así se puede tomar/elegir la misma foto otra vez
        inputFoto.click();
    }

    function cargarImagen(archivo) {
        return new Promise((ok, mal) => {
            const img = new Image();
            const url = URL.createObjectURL(archivo);
            img.onload = () => {
                URL.revokeObjectURL(url);
                ok(img);
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                mal();
            };
            img.src = url;
        });
    }

    // Busca el QR en la foto. Se prueba a varios tamaños: las fotos del celular son enormes y jsQR es más rápido
    // (y suele acertar más) con la imagen reducida; si no aparece, se intenta más chica y luego más grande.
    function leerFoto(img) {
        const lienzo = document.createElement('canvas');
        const ctx = lienzo.getContext('2d', { willReadFrequently: true });
        const mayor = Math.max(img.naturalWidth, img.naturalHeight);
        for (const lado of [1280, 800, 1800]) {
            const k = Math.min(1, lado / mayor);
            lienzo.width = Math.round(img.naturalWidth * k);
            lienzo.height = Math.round(img.naturalHeight * k);
            ctx.drawImage(img, 0, 0, lienzo.width, lienzo.height);

            const datos = ctx.getImageData(0, 0, lienzo.width, lienzo.height);
            const qr = window.jsQR(datos.data, datos.width, datos.height, { inversionAttempts: 'dontInvert' });
            if (qr && qr.data) return qr.data;
            if (k === 1) break;                             // ya se probó la foto a su tamaño real
        }
        return null;
    }

    inputFoto.addEventListener('change', async () => {
        const archivo = inputFoto.files && inputFoto.files[0];
        if (!archivo) return;                               // se canceló la cámara
        mostrar(true);
        mensaje(txt.txtLeyendo);
        try {
            await cargarLector();

            const img = await cargarImagen(archivo);
            await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));   // que se pinte "Leyendo"
            
            const texto = leerFoto(img);
            const url = texto && destino(texto);
            if (url) {
                abrirTarea(url);
                return;
            }
            ofrecerFoto(texto ? txt.txtAjeno : txt.txtSinQr, 'aviso');
        } catch (e) {
            ofrecerFoto(txt.txtFallaLector, 'error');
        }
    });

    // ── Abrir y cerrar ───────────────────────────────────────────────────
    function abrir(desde) {
        boton = desde;
        if (hayEnVivo()) {
            abrirEnVivo();
        } else {
            pedirFoto();
        }
    }

    function apagar() {
        clearInterval(temporizador);
        temporizador = null;
        if (flujo) {
            flujo.getTracks().forEach(t => t.stop());
            flujo = null;
        }
        video.srcObject = null;
    }

    function cerrar() {
        if (caja.hidden) return;
        apagar();
        caja.hidden = true;
        document.body.style.overflow = '';
        if (boton) boton.focus();
    }

    document.addEventListener('click', e => {
        const b = e.target.closest('[data-abrir-escaner]');
        if (b) abrir(b);
    });
    btnFoto.addEventListener('click', pedirFoto);
    document.getElementById('pm-esc-cerrar').addEventListener('click', cerrar);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !caja.hidden) {
            e.stopImmediatePropagation();
            cerrar();
        }
    });
    // Al irse a otra app se apaga la cámara en vivo; en modo foto no se cierra (la cámara del celular es justo
    // otra app y al volver llega la foto)
    document.addEventListener('visibilitychange', () => {
        if (document.hidden && !caja.classList.contains('modo-foto')) cerrar();
    });
    window.addEventListener('pagehide', apagar);
})();
