/* bitacora.js — Bitácora de mantenimiento: formulario de la tabla/celular, eliminar, fotos y visor.
   Depende de: BITACORA_CFG (plantilla), showToast, abrirModalConAnimacion / cerrarModalConAnimacion.
   Script global (sin envolver en una función): bitacora_movil.js y bitacora_escritorio.js usan sus funciones
   y variables (_bitImagenesExistentes, _lightboxBit*, verImagenesBitacora, confirmarEliminarBitacora…).

   bitacora.js
   ├── 1. Configuración y estado ────────── cfg · _bitArchivosSeleccionados, _bitImagenesExistentes,
   │                                         _lightboxBitImagenes, _lightboxBitIndice
   │
   ├── 2. Utilidades
   │   ├── _bitT(clave, respaldo, vars) ── texto de BITACORA_CFG.i18n con {variables}
   │   ├── setBitFecha(iso) ────────────── pone la fecha en el hidden .dp-value y avisa al selector
   │   ├── getBitFecha() ───────────────── lee la fecha del modal ('' si no hay)
   │   ├── _bloquearArea(select) ───────── deja el área fija (no se puede cambiar)
   │   └── _actualizarContadores() ─────── "n/300" y "n/200" de actividad y pendiente
   │
   ├── 3. Modal crear / editar
   │   ├── abrirModalBitacora(event) ───── modal vacío, área bloqueada y fecha de hoy
   │   │   ├── setBitFecha(cfg.hoy)
   │   │   └── _bitResetImagenes()
   │   ├── abrirModalEditar(...) ───────── modal con los datos del registro
   │   │   ├── setBitFecha(fecha)
   │   │   ├── _actualizarContadores()
   │   │   └── fetch imágenes ──→ _bitRenderExistentes() → _bitRenderZonaTexto()
   │   └── cerrarModalBitacora()
   │
   ├── 4. Eliminar registro
   │   ├── confirmarEliminarBitacora(...)  abre la confirmación con su URL y texto
   │   └── cerrarModalEliminarBitacora()
   │
   ├── 5. Fotos del formulario (máx. cfg.maxImagenes)
   │   ├── _bitResetImagenes() ────────── vacía las listas y las miniaturas
   │   ├── previsualizarImagenesBitacora(input) ── agrega si caben; si no, toast
   │   │   ├── _bitSincronizarInput() ─── copia la lista al <input type=file>
   │   │   ├── _bitRenderPreviews() ───── miniaturas nuevas, cada una con ✕
   │   │   │   └── ✕ → _bitQuitarImagen(i)
   │   │   └── _bitRenderZonaTexto() ──── texto de la zona; la bloquea al llegar al máximo
   │   └── _bitRenderExistentes() ─────── miniaturas ya guardadas
   │       └── ✕ → _bitEliminarExistente(id) ── confirma y la borra del servidor
   │
   ├── 6. Visor de fotos (tabla)
   │   ├── verImagenesBitacora(event, id) ── pide las fotos y abre el visor
   │   │   └── _renderLightboxBit() ──────── foto grande con esqueleto + miniaturas
   │   │       └── clic en miniatura → cambia de foto
   │   ├── lightboxBitAnterior() / lightboxBitSiguiente()
   │   ├── cerrarModalImagenesBitacora()
   │   └── descargarImagenActualBit()
   │
   ├── 7. Autocompletado
   │   └── _autocomplete(input, lista, url)
   │       ├── input ──→ espera 200 ms → fetch por área → arma la lista (aviso + opciones)
   │       ├── mousedown en opción → pone el nombre y cierra
   │       └── blur ───→ cierra la lista (200 ms después)
   │
   └── 8. Inicio
       ├── submit #form-bitacora ───────── bloquea el envío si falta la fecha (al cargar el script,
       │                                    antes que bitacora_movil.js: ver nota en el código)
       └── DOMContentLoaded
           ├── contadores de actividad y pendiente
           ├── _autocomplete × 3 (equipo, responsable, responsable 2)
           ├── clic en el fondo → cierra el modal
           └── teclado: Escape cierra modales · ← → en el visor */


// ── 1. Configuración y estado ─────────────────────────────────────────────────
const cfg = window.BITACORA_CFG || {};

// Fotos del formulario. Mismo patrón que crear_paro.js: un array propio de archivos nuevos (FileList
// es de solo lectura) + un array de imágenes ya guardadas (solo al editar).
let _bitArchivosSeleccionados = [];
let _bitImagenesExistentes    = [];

// Visor de fotos: lista abierta y foto actual.
let _lightboxBitImagenes = [];
let _lightboxBitIndice   = 0;

// Número de carga de fotos del formulario: cada apertura lo cambia y las respuestas viejas se ignoran.
let _bitPedidoImgs = 0;


// ── 2. Utilidades ─────────────────────────────────────────────────────────────
// Textos traducidos (BITACORA_CFG.i18n en la plantilla); el español es el respaldo.
function _bitT(clave, respaldo, vars) {
    let s = (cfg.i18n && cfg.i18n[clave]) || respaldo;
    Object.keys(vars || {}).forEach(v => { 
        s = s.split('{' + v + '}').join(vars[v]); 
    });
    return s;
}

// Pone la fecha del modal (ISO "AAAA-MM-DD"; '' la vacía) en el hidden .dp-value que envía el <form>
// y dispara 'change' para que el selector de fecha se repinte (ver date_picker.js).
function setBitFecha(iso) {
    const hidden = document.querySelector('#dp-bit-fecha .dp-value');
    hidden.value = iso || '';
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
}

// Fecha elegida en el modal, en ISO "AAAA-MM-DD" ('' si no hay); se lee del hidden .dp-value.
function getBitFecha() {
    return document.querySelector('#dp-bit-fecha .dp-value').value;
}

// El área queda fija: la del menú lateral (nuevo) o la del registro (editar).
function _bloquearArea(sel) {
    sel.classList.add('bit-area-bloq'); sel.tabIndex = -1; sel.setAttribute('aria-readonly', 'true');
}

// Contadores de caracteres de actividad (300) y pendiente (200).
function _actualizarContadores() {
    const a = document.getElementById('bit-actividad');
    const p = document.getElementById('bit-pendiente');
    if (a) document.getElementById('cnt-actividad').textContent = a.value.length + '/300';
    if (p) document.getElementById('cnt-pendiente').textContent = p.value.length + '/200';
}


// ── 3. Modal crear / editar ───────────────────────────────────────────────────
function abrirModalBitacora(event) {
    document.getElementById('modal-titulo-bitacora').textContent = _bitT('nuevoRegistro', 'Nuevo registro');
    document.getElementById('form-bitacora').action = cfg.urlNuevo;
    
    const areaSelect = document.getElementById('bit-area');
    if (areaSelect) {
        areaSelect.value = cfg.filtroArea || (document.getElementById('selector-area-mto') || {}).value || areaSelect.value;
        _bloquearArea(areaSelect);
    }
    setBitFecha(cfg.hoy);
    document.getElementById('bit-equipo').value       = '';
    document.getElementById('bit-responsable').value  = '';
    document.getElementById('bit-responsable2').value = '';
    document.getElementById('bit-actividad').value    = '';
    document.getElementById('bit-pendiente').value    = '';
    _actualizarContadores();
    _bitResetImagenes();
    abrirModalConAnimacion('modal-bitacora', event);
}

function abrirModalEditar(event, id, url, area, fecha, equipo, actividad, pendiente, responsable, responsable2) {
    document.getElementById('modal-titulo-bitacora').textContent = _bitT('editarRegistro', 'Editar registro');
    document.getElementById('form-bitacora').action = url;
    
    const areaSelect = document.getElementById('bit-area');
    if (areaSelect) { 
        areaSelect.value = area; 
        _bloquearArea(areaSelect); 
    }
    setBitFecha(fecha);
    document.getElementById('bit-equipo').value       = equipo;
    document.getElementById('bit-responsable').value  = responsable;
    document.getElementById('bit-responsable2').value = responsable2 || '';
    document.getElementById('bit-actividad').value    = actividad;
    document.getElementById('bit-pendiente').value    = pendiente;
    _actualizarContadores();
    _bitResetImagenes();
    abrirModalConAnimacion('modal-bitacora', event);

    // Fotos ya guardadas del registro (si falla, el modal queda sin fotos).
    const mio = _bitPedidoImgs;
    fetch(`${cfg.urlImagenesBase}${id}/imagenes/`)
        .then(r => r.json())
        .then(data => {
            if (mio !== _bitPedidoImgs) return;   // ya se abrió otro formulario
            _bitImagenesExistentes = data.imagenes || [];
            _bitRenderExistentes();
            _bitRenderZonaTexto();
        })
        .catch(() => {});
}

function cerrarModalBitacora() {
    cerrarModalConAnimacion('modal-bitacora');
}


// ── 4. Eliminar registro ──────────────────────────────────────────────────────
function confirmarEliminarBitacora(event, url, texto) {
    document.getElementById('form-eliminar-bitacora').action = url;
    document.getElementById('texto-eliminar-bitacora').textContent = texto;
    abrirModalConAnimacion('modal-eliminar-bitacora', event);
}

function cerrarModalEliminarBitacora() {
    cerrarModalConAnimacion('modal-eliminar-bitacora');
}


// ── 5. Fotos del formulario (crear / editar) ──────────────────────────────────
function _bitResetImagenes() {
    _bitPedidoImgs++;   // invalida la carga de fotos que siga pendiente
    _bitArchivosSeleccionados = [];
    _bitImagenesExistentes    = [];
    document.getElementById('bit-input-imagenes').value = '';
    document.getElementById('bit-preview-imagenes').innerHTML = '';
    document.getElementById('bit-imagenes-existentes').innerHTML = '';
    _bitRenderZonaTexto();
}

function previsualizarImagenesBitacora(input) {
    const max           = cfg.maxImagenes || 2;
    const nuevos        = Array.from(input.files);
    const disponibles   = max - _bitImagenesExistentes.length - _bitArchivosSeleccionados.length;

    if (nuevos.length > disponibles) {
        showToast({title: _bitT('limiteFotos', 'Límite de fotos'), description: _bitT('maxImagenes', 'Solo puedes agregar {n} más (máximo {max})', { max, n: disponibles })}, 'warning');
        input.value = '';
        return;
    }

    _bitArchivosSeleccionados = _bitArchivosSeleccionados.concat(nuevos);
    input.value = '';
    _bitSincronizarInput();
    _bitRenderPreviews();
    _bitRenderZonaTexto();
}

function _bitQuitarImagen(index) {
    _bitArchivosSeleccionados.splice(index, 1);
    _bitSincronizarInput();
    _bitRenderPreviews();
    _bitRenderZonaTexto();
}

function _bitSincronizarInput() {
    const dt = new DataTransfer();
    _bitArchivosSeleccionados.forEach(f => dt.items.add(f));
    document.getElementById('bit-input-imagenes').files = dt.files;
}

function _bitRenderPreviews() {
    const preview = document.getElementById('bit-preview-imagenes');
    preview.querySelectorAll('img').forEach(im => URL.revokeObjectURL(im.src));
    preview.innerHTML = '';
    // URL.createObjectURL es síncrono: las miniaturas salen en orden y un repintado rápido no deja duplicados.
    _bitArchivosSeleccionados.forEach((file, i) => {
        const div = document.createElement('div');
        div.style.cssText = 'position:relative;';
        div.innerHTML = `
            <img src="${URL.createObjectURL(file)}"
                style="width:70px;height:70px;object-fit:cover;border-radius:8px;border:1px solid var(--border);">
            <button type="button" onclick="_bitQuitarImagen(${i})"
                style="position:absolute;top:-6px;right:-6px;width:18px;height:18px;
                       border-radius:50%;background:var(--red);border:none;cursor:pointer;
                       display:flex;align-items:center;justify-content:center;padding:0;
                       color:#fff;font-size:11px;font-weight:700;line-height:1;">✕</button>`;
        preview.appendChild(div);
    });
}

function _bitRenderExistentes() {
    const cont = document.getElementById('bit-imagenes-existentes');
    cont.innerHTML = '';
    _bitImagenesExistentes.forEach(img => {
        
        const div = document.createElement('div');
        div.style.cssText = 'position:relative;';
        div.innerHTML = `
            <img src="${img.url}"
                style="width:70px;height:70px;object-fit:cover;border-radius:8px;border:1px solid var(--border);">
            <button type="button" onclick="_bitEliminarExistente(${img.id}, this)"
                style="position:absolute;top:-6px;right:-6px;width:18px;height:18px;
                       border-radius:50%;background:var(--red);border:none;cursor:pointer;
                       display:flex;align-items:center;justify-content:center;padding:0;
                       color:#fff;font-size:11px;font-weight:700;line-height:1;">✕</button>`;
        cont.appendChild(div);
    });
}

function _bitEliminarExistente(imagenId, btn) {
    if (!confirm(_bitT('eliminarImagen', '¿Eliminar esta imagen?'))) return;
    fetch(`${cfg.urlEliminarImagenBase}${imagenId}/eliminar/`, {
        method: 'POST',
        headers: { 'X-CSRFToken': document.querySelector('#form-bitacora [name=csrfmiddlewaretoken]').value },
    })
        .then(r => r.json().catch(() => ({})))
        .then(data => {
            if (!data.ok) {
                showToast({ title: _bitT('errorEliminarImagen', 'No se pudo eliminar la imagen'), description: data.error || window.TXT_REVISA_CONEXION }, 'error');
                return;
            }
            _bitImagenesExistentes = _bitImagenesExistentes.filter(i => i.id !== imagenId);
            btn.parentElement.remove();
            _bitRenderZonaTexto();
        })
        .catch(() => showToast({ title: _bitT('errorEliminarImagen', 'No se pudo eliminar la imagen'), description: window.TXT_REVISA_CONEXION }, 'error'));
}

function _bitRenderZonaTexto() {
    const max   = cfg.maxImagenes || 2;
    const total = _bitImagenesExistentes.length + _bitArchivosSeleccionados.length;
    const zona  = document.getElementById('bit-zona-imagenes');
    const texto = document.getElementById('bit-zona-texto');
    if (!texto) return;
    if (total >= max) {
        texto.textContent = _bitT('limiteImagenes', 'Límite de {max} imágenes alcanzado', { max });
        zona.style.pointerEvents = 'none';
        zona.style.opacity = '0.5';
    } else {
        texto.textContent = _bitT('clicImagenes', 'Haz clic para seleccionar imágenes');
        zona.style.pointerEvents = 'auto';
        zona.style.opacity = '1';
    }
}


// ── 6. Visor de fotos (tabla) ─────────────────────────────────────────────────
function verImagenesBitacora(event, bitacoraId) {
    const trigger = event ? { currentTarget: event.currentTarget } : null;
    fetch(`${cfg.urlImagenesBase}${bitacoraId}/imagenes/`)
        .then(r => {
            if (!r.ok) throw new Error('http ' + r.status);
            return r.json();
        })
        .then(data => {
            const imagenes = data.imagenes || [];
            // Sin fotos se avisa y no se abre (si no, el visor mostraría las del registro anterior).
            if (!imagenes.length) {
                showToast(_bitT('sinFotos', 'Este registro no tiene fotos'), 'info');
                return;
            }
            _lightboxBitImagenes = imagenes;
            _lightboxBitIndice   = 0;
            _renderLightboxBit();
            abrirModalConAnimacion('modal-imagenes-bitacora', trigger);
        })
        .catch(() => showToast({ title: _bitT('errorFotos', 'No se pudieron cargar las fotos'), description: window.TXT_REVISA_CONEXION }, 'error'));
}

function _renderLightboxBit() {
    const img = _lightboxBitImagenes[_lightboxBitIndice];
    if (!img) return;

    // Imagen principal: skeleton + spinner mientras carga, fade-in al terminar
    // (mismo tratamiento que el lightbox de paros_app/lista_paros.js).
    const imgPrincipal  = document.getElementById('lightbox-bit-img-principal');
    const skeleton      = document.getElementById('lightbox-bit-skeleton');
    imgPrincipal.style.opacity = '0';
    skeleton.style.display = 'block';
    imgPrincipal.onload = () => {
        imgPrincipal.style.transition = 'opacity .2s ease';
        imgPrincipal.style.opacity = '1';
        skeleton.style.display = 'none';
    };
    imgPrincipal.src = img.url;

    const cont = document.getElementById('lightbox-bit-miniaturas');
    cont.innerHTML = '';
    _lightboxBitImagenes.forEach((im, i) => {
        const wrap = document.createElement('div');
        wrap.className = 'img-loading-wrap';
        wrap.style.cssText = 'width:56px; height:56px;';

        const thumbSkeleton = document.createElement('div');
        thumbSkeleton.className = 'img-skeleton';
        
        const thumbSpinner = document.createElement('div');
        thumbSpinner.className = 'img-spinner img-spinner-sm';
        thumbSkeleton.appendChild(thumbSpinner);
        wrap.appendChild(thumbSkeleton);

        const thumb = document.createElement('img');
        thumb.loading = 'lazy';
        thumb.src = im.url;
        thumb.onclick = () => {
            _lightboxBitIndice = i;
            _renderLightboxBit();
        };
        thumb.onload = () => {
            thumb.style.opacity = '1';
            thumbSkeleton.style.display = 'none';
        };
        thumb.style.cssText = `
            width:56px; height:56px; object-fit:cover; border-radius:6px; cursor:pointer;
            border:2px solid ${i === _lightboxBitIndice ? 'var(--indigo)' : 'transparent'};
            position:relative; opacity:0; transition:opacity .2s ease;
        `;
        wrap.appendChild(thumb);
        cont.appendChild(wrap);
    });
}

function lightboxBitAnterior() {
    _lightboxBitIndice = (_lightboxBitIndice - 1 + _lightboxBitImagenes.length) % _lightboxBitImagenes.length;
    _renderLightboxBit();
}

function lightboxBitSiguiente() {
    _lightboxBitIndice = (_lightboxBitIndice + 1) % _lightboxBitImagenes.length;
    _renderLightboxBit();
}

function cerrarModalImagenesBitacora() {
    cerrarModalConAnimacion('modal-imagenes-bitacora');
}

function descargarImagenActualBit() {
    const img = _lightboxBitImagenes[_lightboxBitIndice];
    if (!img) return;
    
    const a = document.createElement('a');
    a.href = img.url;
    a.download = img.url.split('/').pop();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}


// ── 7. Autocompletado genérico ────────────────────────────────────────────────
function _autocomplete(inputId, dropdownId, fetchUrl) {
    const input    = document.getElementById(inputId);
    const dropdown = document.getElementById(dropdownId);
    if (!input || !dropdown) return;

    let timer;

    input.addEventListener('input', () => {
        clearTimeout(timer);
        
        const q = input.value.trim();
        if (q.length < 1) { 
            dropdown.style.display = 'none'; 
            return; 
        }

        timer = setTimeout(() => {
            const areaId = document.getElementById('bit-area')
                ? document.getElementById('bit-area').value
                : (cfg.filtroArea || '');

            fetch(`${fetchUrl}?area_id=${encodeURIComponent(areaId)}&q=${encodeURIComponent(q)}`)
                .then(r => r.json())
                .then(d => {
                    const items = Array.isArray(d) ? d : (d.equipos || []);
                    const aviso = Array.isArray(d) ? '' : (d.aviso || '');
                    if (!items.length && !aviso) { 
                        dropdown.style.display = 'none'; 
                        return; 
                    }
                    
                    const esc = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
                    const escAviso = esc(aviso);

                    dropdown.innerHTML = (aviso ? `<div style="padding:8px 12px; font-size:12px; line-height:1.45; color:#8A5A08; background:#FCEFD6;">${escAviso}</div>` : '') + items.map(it => `
                        <div class="bit-ac-item" data-nombre="${esc(it.nombre)}"
                             style="padding:8px 12px; cursor:pointer; font-size:13px;
                                    border-bottom:1px solid var(--border);">
                            <div style="font-weight:500;">${esc(it.nombre)}</div>
                            ${it.descripcion ? `<div style="font-size:11px; color:var(--text-3);">${esc(it.descripcion)}</div>` : ''}
                        </div>
                    `).join('');

                    dropdown.querySelectorAll('.bit-ac-item').forEach(item => {
                        item.addEventListener('mousedown', e => {
                            e.preventDefault();
                            input.value = item.dataset.nombre;
                            dropdown.style.display = 'none';
                        });
                    });

                    dropdown.style.display = 'block';
                })
                .catch(() => {});
        }, 200);
    });

    input.addEventListener('blur', () => {
        setTimeout(() => { dropdown.style.display = 'none'; }, 200);
    });
}


// ── 8. Inicio ─────────────────────────────────────────────────────────────────
// "Fecha" ahora es un campo oculto (el widget de calendario no participa de
// la validación nativa del navegador vía required=""), así que se revisa a
// mano antes de dejar que el <form> se envíe de verdad.
// Se registra al cargar el script, NO en DOMContentLoaded: bitacora_movil.js agrega después su propio
// 'submit' y revisa e.defaultPrevented, así que este tiene que correr primero.
document.getElementById('form-bitacora').addEventListener('submit', function (e) {
    if (!getBitFecha()) {
        showToast({title: cfg.i18n?.faltaFecha || 'Falta la fecha', description: cfg.i18n?.selecFecha || 'Selecciona una fecha'}, 'warning');
        e.preventDefault();
    }
});

document.addEventListener('DOMContentLoaded', () => {
    // Contadores
    const actividad = document.getElementById('bit-actividad');
    const pendiente = document.getElementById('bit-pendiente');
    if (actividad) actividad.addEventListener('input', _actualizarContadores);
    if (pendiente) pendiente.addEventListener('input', _actualizarContadores);

    // Autocomplete
    _autocomplete('bit-equipo',       'equipo-dropdown-bit',       cfg.urlBuscarEquipos);
    _autocomplete('bit-responsable',  'responsable-dropdown-bit',  cfg.urlBuscarResponsables);
    _autocomplete('bit-responsable2', 'responsable2-dropdown-bit', cfg.urlBuscarResponsables);

    // Cerrar modales con backdrop y ESC
    document.getElementById('modal-eliminar-bitacora').addEventListener('click', e => {
        if (e.target === document.getElementById('modal-eliminar-bitacora')) cerrarModalEliminarBitacora();
    });
    document.getElementById('modal-imagenes-bitacora').addEventListener('click', e => {
        if (e.target === document.getElementById('modal-imagenes-bitacora')) cerrarModalImagenesBitacora();
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            cerrarModalBitacora();
            cerrarModalEliminarBitacora();
            cerrarModalImagenesBitacora();
        }
        if (document.getElementById('modal-imagenes-bitacora').style.display === 'flex') {
            if (e.key === 'ArrowLeft')  lightboxBitAnterior();
            if (e.key === 'ArrowRight') lightboxBitSiguiente();
        }
    });
});
