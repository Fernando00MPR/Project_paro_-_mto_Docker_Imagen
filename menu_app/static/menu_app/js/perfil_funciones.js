/* Modal «Qué puedo hacer en la app» (spec 37-b) y tecla Esc del perfil de usuario.
   Marcado: menu_app/_funciones_app.html (incluido en base_menu.html) · estilos: menu_app/css/perfil_funciones.css
   - Se abre desde la fila #pu-fila-funciones del perfil (#modal-usuario) y queda encima de él.
   - ‹, ✕, «Cerrar», Esc y clic en el fondo lo cierran y regresan al perfil con el foco en la fila.
   - Cada módulo se pliega por separado (aria-expanded + hidden en su lista); todos empiezan abiertos.
   - Esc sin este modal abierto cierra el perfil (cerrarModalUsuario, definida en base_menu.html). */
(function () {
    'use strict';

    const fondo  = document.getElementById('modal-funciones');
    const fila   = document.getElementById('pu-fila-funciones');
    const perfil = document.getElementById('modal-usuario');
    if (!fondo || !fila) return;
    
    const caja   = fondo.querySelector('.fa-caja');
    const cuerpo = fondo.querySelector('.fa-cuerpo');

    function abierto() { return !fondo.hidden; }

    function abrir() {
        fondo.hidden = false;
        cuerpo.scrollTop = 0;
        fila.setAttribute('aria-expanded', 'true');
        fondo.querySelector('.fa-volver').focus();
    }

    function cerrar() {
        if (!abierto()) return;
        fondo.hidden = true;
        fila.setAttribute('aria-expanded', 'false');
        fila.focus();
    }

    /* 1. Abrir y cerrar */
    fila.addEventListener('click', abrir);
    fondo.querySelectorAll('[data-fa-cerrar]').forEach(function (b) { b.addEventListener('click', cerrar); });
    fondo.addEventListener('click', function (e) { if (e.target === fondo) cerrar(); });

    /* 2. Plegar / desplegar cada módulo */
    fondo.querySelectorAll('.fa-mod-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
            const abrirlo = btn.getAttribute('aria-expanded') !== 'true';
            btn.setAttribute('aria-expanded', String(abrirlo));
            document.getElementById(btn.getAttribute('aria-controls')).hidden = !abrirlo;
        });
    });

    /* 3. Teclado: Esc (fase de captura para que no cierre también el perfil) y Tab atrapado en el modal */
    document.addEventListener('keydown', function (e) {
        if (abierto()) {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cerrar();
            } else if (e.key === 'Tab') {
                const focos = caja.querySelectorAll('button:not([disabled])');
                const primero = focos[0], ultimo = focos[focos.length - 1];
                if (e.shiftKey && document.activeElement === primero) { 
                    e.preventDefault(); 
                    ultimo.focus(); 
                } else if (!e.shiftKey && document.activeElement === ultimo) { 
                    e.preventDefault(); 
                    primero.focus(); 
                } else if (!caja.contains(document.activeElement)) { 
                    e.preventDefault(); 
                    primero.focus(); 
                }
            }
            return;
        }
        if (e.key === 'Escape' && perfil && perfil.style.display === 'flex' && typeof cerrarModalUsuario === 'function') {
            cerrarModalUsuario();
        }
    }, true);
})();
