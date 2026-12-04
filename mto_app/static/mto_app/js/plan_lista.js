/* plan_lista.js — Modales de la lista del Plan de mantenimiento (escritorio), plan/lista.html: el detalle de un
   plan (iframe con modal_calendario.html) y "Eliminar tarea". También abre directo una tarea con ?abrir=<pk>.
   Las funciones son GLOBALES a propósito: la plantilla las llama desde onclick (abrirModal, filaClickVer,
   cerrarModal, confirmarEliminar, cerrarModalEliminar) y plan_escritorio.js / plan_movil.js usan
   confirmarEliminar y mostrarToast. No meterlas en una IIFE.
   Mensajes del detalle (postMessage desde el iframe): 'hubo_cambio' · 'cerrar_modal' · 'cambiar_anio:<anio>:<pk>'.
   Endpoints: GET /mto/equipos/<pk>/modal/?anio=&semana= (detalle) · GET url de eliminar con X-Requested-With
   (cuánto historial se borra) y POST del formulario #form-eliminar.
   Depende de: CSRF_MTO (plantilla) y showToast (base_menu.html).
   Documentación: docs/flujos/01-plan-mantenimiento.md.

   plan_lista.js
   ├── 1. Modal del detalle ────────────── abrirModal · filaClickVer (clic en la fila) · cerrarModal
   ├── 2. Mensajes del detalle ─────────── hubo_cambio · cerrar_modal (recarga solo si hubo cambio) · cambiar_anio
   ├── 3. Modal Eliminar tarea ─────────── confirmarEliminar (avisa cuánto historial se borra) · cerrarModalEliminar
   ├── 4. Avisos ───────────────────────── mostrarToast (lo usa plan_movil.js)
   ├── 5. Abrir una tarea de la URL ────── ?abrir=<pk> (p. ej. desde el Backlog); en celular lo atiende plan_movil.js
   └── 6. Escape ───────────────────────── con el detalle abierto, él decide (pide confirmar si hay cambios) */

// ── 1. Modal del detalle (iframe con el calendario del plan) ─────────────────
let modalHuboCambio = false;

function abrirModal(pk, semana, anio) {
    modalHuboCambio = false;

    let url = '/mto/equipos/' + pk + '/modal/';
    const params = new URLSearchParams();
    if (anio) params.set('anio', anio);
    if (semana) params.set('semana', semana);

    const qs = params.toString();
    if (qs) url += '?' + qs;

    document.getElementById('modal-iframe').src = url;
    document.getElementById('modal-backdrop').style.display = 'flex';
    document.body.style.overflow = 'hidden';
}

// Clic en cualquier parte de la fila abre el modal — salvo si el clic fue
// sobre un botón, enlace, select o input (Ver/Editar/Eliminar, el selector
// de Responsable, etc.), que deben conservar su propio comportamiento.
function filaClickVer(e, pk, semana, anio) {
    if (e.target.closest('button, a, select, input, textarea')) return;
    abrirModal(pk, semana, anio);
}

function cerrarModal() {
    document.getElementById('modal-backdrop').style.display = 'none';
    document.getElementById('modal-iframe').src = '';
    document.body.style.overflow = '';
}

// ── 2. Mensajes del detalle (postMessage desde el iframe) ────────────────────
window.addEventListener('message', function(e) {
    if (e.data === 'hubo_cambio') {
        modalHuboCambio = true;
    } else if (e.data === 'cerrar_modal') {
        cerrarModal();
        // Solo recarga la tabla si de verdad se guardó/eliminó algo dentro
        // del modal — si solo se abrió a consultar el calendario, cerrar es
        // instantáneo en vez de forzar una recarga completa de la página.
        if (modalHuboCambio) {
            window.location.reload();
        }
    } else if (typeof e.data === 'string' && e.data.startsWith('cambiar_anio:')) {
        const parts = e.data.split(':');
        document.getElementById('modal-iframe').src = '/mto/equipos/' + parts[2] + '/modal/?anio=' + parts[1];
    }
});

// ── 3. Modal Eliminar tarea ──────────────────────────────────────────────────
function confirmarEliminar(url) {
    const modal = document.getElementById('modal-eliminar');
    const det   = document.getElementById('modal-eliminar-detalle');
    
    document.getElementById('form-eliminar').action = url;
    det.hidden = true; det.textContent = '';
    modal.style.display = 'flex';
    // Cuánto historial se borra junto con la tarea (planes.eliminar_plan por AJAX): se avisa antes de confirmar
    fetch(url, { headers: { 'X-Requested-With': 'XMLHttpRequest' }, credentials: 'same-origin' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
            if (!d || !d.registros) return;
            det.textContent = modal.dataset.txtHistorial.replace('{r}', d.registros).replace('{f}', d.fotos)
                .replace('{s}', d.seguimientos).replace('{fs}', d.fotos_seg);
            det.hidden = false;
        })
        .catch(() => {});
}

function cerrarModalEliminar() {
    document.getElementById('modal-eliminar').style.display = 'none';
}

document.getElementById('modal-eliminar').addEventListener('click', function(e) {
    if (e.target === this) cerrarModalEliminar();
});

// ── 4. Avisos ────────────────────────────────────────────────────────────────
// Avisos del Plan (los usa plan_movil.js): el componente común de base_menu.html.
function mostrarToast(msg, tipo) {
    if (typeof window.showToast === 'function') window.showToast(msg, tipo || 'success');
}

// ── 5. Abrir directo una tarea (?abrir=<pk>), p. ej. desde el Backlog ────────
// En celular lo atiende plan_movil.js (abre el detalle móvil).
document.addEventListener('DOMContentLoaded', function () {
    const params = new URLSearchParams(window.location.search);
    const pk = params.get('abrir');

    if (!pk || window.matchMedia('(max-width: 1023px)').matches) return;
    params.delete('abrir');
    history.replaceState(null, '', window.location.pathname + (params.toString() ? '?' + params.toString() : ''));
    abrirModal(pk, params.get('semana') || '', params.get('anio') || '');
});

// ── 6. Escape cierra modales ─────────────────────────────────────────────────
document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
        // Si el detalle del plan está abierto, él decide: pide confirmar si hay cambios sin guardar.
        const abierto = document.getElementById('modal-backdrop').style.display === 'flex';
        if (abierto) {
            try {
                const ventana = document.getElementById('modal-iframe').contentWindow;
                if (ventana && ventana.mcCerrarConConfirmacion) { 
                    ventana.mcCerrarConConfirmacion(); 
                    return; 
                }
            } catch (err) { /* sin acceso: se cierra normal */ }
        }
        cerrarModal();
        cerrarModalEliminar();
    }
});
