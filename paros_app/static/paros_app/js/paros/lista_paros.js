/* lista_paros.js — Edición inline, estatus, exportar, eliminar y lightbox de imágenes */

// Token CSRF leído desde la cookie; se adjunta a todos los fetch POST para que
// Django no rechace las peticiones con error 403 Forbidden.
const CSRF = (()=>{
    const c = document.cookie.split(';').find(s=>s.trim().startsWith('csrftoken='));
    return c ? c.trim().split('=')[1] : '';
})();

// (Estatus, exportar, filas por página y orden de escritorio: lista_paros_escritorio.js)

// Escribe el valor en la celda como texto (nunca como HTML). Un comentario vacío muestra "—" en gris.
function ponerTexto(cell, valor) {
    if (cell.dataset.campo === 'comentarios') {
        cell.classList.toggle('pe-vacio', !valor);
        cell.textContent = valor || '—';
    } else {
        cell.textContent = valor;
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────
// Calcula el número de semana ISO 8601 a partir de una cadena 'YYYY-MM-DD'.
// Se usa para actualizar la celda de semana al editar la fecha inline.
function isoSemana(isoStr) {
    const d   = new Date(isoStr + 'T00:00:00');
    const thu = new Date(d);
    thu.setDate(d.getDate() + 4 - (d.getDay() || 7));
    
    const yearStart = new Date(thu.getFullYear(), 0, 1);
    return String(Math.ceil(((thu - yearStart) / 86400000 + 1) / 7)).padStart(2, '0');
}

// Envía un campo editado al backend via AJAX.
// Si la respuesta es exitosa llama onSuccess (si se proporcionó) o actualiza la celda.
// En error restaura el contenido original para no dejar la celda vacía.
function enviarCampo(paroId, campo, valor, cell, original, onSuccess) {
    fetch(`/paros/actualizar/${paroId}/`, {
        method: 'POST',
        headers: {'Content-Type':'application/json','X-CSRFToken':CSRF},
        body: JSON.stringify({campo, valor})
    })
    .then(r => r.json())
    .then(data => {
        if (data.success) {
            if (onSuccess) onSuccess(data.valor);
            else ponerTexto(cell, data.valor);
            showToast(i18n.campoActualizado);
        } else {
            ponerTexto(cell, original);
            showToast({ title: i18n.errorGuardar, description: data.error || i18n.revisaConexion }, 'error');
        }
    })
    .catch(() => { 
        ponerTexto(cell, original); 
        showToast({ title: i18n.errorRed, description: i18n.revisaConexion }, 'error'); 
    });
}

// ── Edición inline — fecha ────────────────────────────────────────────────────
// Acepta formato dd/mm/yy (ej. 18/04/26); convierte a dd/mm/yyyy para el backend
// y actualiza la celda de semana ISO de la misma fila si el guardado es exitoso.
document.querySelectorAll('.editable-fecha').forEach(cell => {
    cell.title = i18n.dobleClic || 'Doble clic para editar';
    cell.addEventListener('dblclick', function(e) {
        e.stopPropagation();
        
        const displayOriginal = this.innerText.trim();
        const isoOriginal     = this.dataset.iso;
        const paroId          = this.closest('tr').dataset.id;
        const input           = document.createElement('input');
        input.className       = 'edit-input';
        input.type            = 'text';
        input.value           = displayOriginal;
        input.placeholder     = 'dd/mm/yy';
        input.maxLength       = 8;
        input.style.minWidth  = '50px';
        input.style.textAlign = 'center';
        this.innerHTML = '';
        this.appendChild(input);
        input.focus(); 
        input.select();
        
        const save = () => {
            const val = input.value.trim();
            if (!val) { 
                this.innerHTML = displayOriginal; 
                return; 
            }

            const match = val.match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
            if (!match) {
                showToast({ title: i18n.fechaInvalida, description: i18n.fechaAyuda }, 'error');
                this.innerHTML = displayOriginal;
                return;
            }
            const [, d, m, yy] = match;
            const yyyy      = '20' + yy;
            const isoVal    = `${yyyy}-${m}-${d}`;
            const ddmmyyyy  = `${d}/${m}/${yyyy}`;
            if (isoVal === isoOriginal) { 
                this.innerHTML = displayOriginal; 
                return; 
            }

            const semCell = this.closest('tr').querySelector('[data-semana]');
            enviarCampo(paroId, 'fecha', ddmmyyyy, this, displayOriginal, () => {
                this.dataset.iso  = isoVal;
                this.textContent  = val;
                if (semCell) semCell.textContent = `${i18n.semanaCorta || 'Sem'} ${Number(isoSemana(isoVal))}`;
            });
        };
        input.addEventListener('blur', save);
        input.addEventListener('keydown', e => {
            if (e.key === 'Enter')  input.blur();
            if (e.key === 'Escape') this.innerHTML = displayOriginal;
        });
    });
});

// ── Modal eliminar ────────────────────────────────────────────────────────────
// Al hacer clic en el icono de basura, se asigna la URL de eliminación al form
// del modal y se muestra. El submit del form hace DELETE via POST con CSRF.
const modal    = document.getElementById('modal-eliminar');
const formElim = document.getElementById('form-eliminar');

document.querySelectorAll('.btn-eliminar-icono').forEach(btn => {
    btn.addEventListener('click', function(event) {
        formElim.action = this.dataset.url;
        abrirModalConAnimacion(modal, event);
    });
});

document.getElementById('btn-cancelar-modal').addEventListener('click', () => {
    cerrarModalConAnimacion(modal);
});

// Cerrar el modal haciendo clic en el fondo oscuro
modal.addEventListener('click', e => {
    if (e.target === modal) cerrarModalConAnimacion(modal);
});

// ── Lightbox de imágenes ───────────────────────────────────────────────────────
// Estado global: array de imágenes del paro activo e índice de la imagen visible.
let lightboxImagenes = [];
let lightboxIndice   = 0;

// Estado del zoom y pan (arrastre) sobre la imagen principal
let zoomLevel = 1;
let panX = 0;
let panY = 0;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragMoved  = false;

// Colores y etiquetas para el badge de estatus dentro del lightbox
const ESTATUS_BADGE = {
    verde:    {label: i18n.Aceptado,  bg:'#D1FAE5', color:'#065F46'},
    amarillo: {label: i18n.Pendiente, bg:'#FEF3C7', color:'#92400E'},
    rojo:     {label: i18n.Rechazado, bg:'#FEE2E2', color:'#991B1B'},
};

// Abre el modal; carga imágenes, área, fecha y estatus del paro via fetch JSON.
function verImagenes(event, paroId) {
    const trigger = event ? { currentTarget: event.currentTarget } : null;
    fetch(`/paros/${paroId}/imagenes/`)
        .then(r => r.json())
        .then(data => {
            lightboxImagenes = data.imagenes;
            lightboxIndice   = 0;

            const est   = ESTATUS_BADGE[data.estatus] || {};
            const badge = est.label
                ? ` &nbsp;<span style="display:inline-flex;align-items:center;padding:1px 8px;border-radius:10px;font-size:11px;font-weight:600;background:${est.bg};color:${est.color};">&#11044; ${est.label}</span>`
                : '';
            document.getElementById('lightbox-meta').innerHTML =
                [data.area, data.fecha].filter(Boolean).join('  -  ') + badge;

            renderLightbox();
            abrirModalConAnimacion('modal-imagenes', trigger);
        });
}

// Restablece zoom y pan al valor inicial (1x, sin desplazamiento)
function resetZoom() {
    zoomLevel = 1; 
    panX = 0; 
    panY = 0;

    const img = document.getElementById('lightbox-img-principal');
    img.style.transform = 'translate(0,0) scale(1)';
    img.style.cursor    = 'zoom-in';
}

// Actualiza imagen principal, contador y miniaturas según lightboxIndice actual
function renderLightbox() {
    if (!lightboxImagenes.length) return;
    resetZoom();

    const imgPrincipal = document.getElementById('lightbox-img-principal');
    const skeleton     = document.getElementById('lightbox-skeleton');
    imgPrincipal.style.opacity = '0';
    skeleton.style.display = 'block';
    imgPrincipal.onload = () => {
        imgPrincipal.style.transition = 'opacity .2s ease';
        imgPrincipal.style.opacity = '1';
        skeleton.style.display = 'none';
    };
    imgPrincipal.src = lightboxImagenes[lightboxIndice].url;
    document.getElementById('lightbox-contador').textContent =
        (i18n.imagenDe || 'Imagen {n} de {total}')
            .replace('{n}', lightboxIndice + 1)
            .replace('{total}', lightboxImagenes.length);
            
    const cont = document.getElementById('lightbox-miniaturas');
    cont.innerHTML = '';
    lightboxImagenes.forEach((img, i) => {
        
        const wrap = document.createElement('div');
        wrap.className = 'img-loading-wrap';
        wrap.style.cssText = 'width:70px; height:70px;';

        const thumbSkeleton = document.createElement('div');
        thumbSkeleton.className = 'img-skeleton';

        const thumbSpinner = document.createElement('div');
        thumbSpinner.className = 'img-spinner img-spinner-sm';
        thumbSkeleton.appendChild(thumbSpinner);
        wrap.appendChild(thumbSkeleton);

        const thumb = document.createElement('img');
        thumb.loading = 'lazy';
        thumb.src = img.url;
        thumb.onclick = () => { 
            lightboxIndice = i; 
            renderLightbox(); 
        };
        thumb.onload = () => { 
            thumb.style.opacity = '1'; 
            thumbSkeleton.style.display = 'none'; 
        };
        thumb.style.cssText = `
            width:70px; height:70px; object-fit:cover; border-radius:8px; cursor:pointer;
            border:2px solid ${i === lightboxIndice ? 'var(--indigo)' : 'transparent'};
            position:relative; opacity:0; transition:opacity .2s ease;
        `;
        wrap.appendChild(thumb);
        cont.appendChild(wrap);
    });
}

// Navega a la imagen anterior con wrap-around circular
function lightboxAnterior() {
    lightboxIndice = (lightboxIndice - 1 + lightboxImagenes.length) % lightboxImagenes.length;
    renderLightbox();
}

// Navega a la imagen siguiente con wrap-around circular
function lightboxSiguiente() {
    lightboxIndice = (lightboxIndice + 1) % lightboxImagenes.length;
    renderLightbox();
}

function cerrarModalImagenes() {
    cerrarModalConAnimacion('modal-imagenes');
}

// Descarga la imagen actual usando un <a> temporal con el atributo download
function descargarImagenActual() {
    const img = lightboxImagenes[lightboxIndice];
    const a = document.createElement('a');
    a.href = img.url;
    a.download = img.url.split('/').pop();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

// Cerrar con clic en el fondo del modal
document.getElementById('modal-imagenes').addEventListener('click', function(e) {
    if (e.target === this) cerrarModalImagenes();
});

// Navegación con teclado: ← → cambian imagen, Escape cierra el modal
document.addEventListener('keydown', function(e) {
    if (document.getElementById('modal-imagenes').style.display === 'flex') {
        if (e.key === 'ArrowLeft') lightboxAnterior();
        if (e.key === 'ArrowRight') lightboxSiguiente();
        if (e.key === 'Escape') cerrarModalImagenes();
    }
});

// ── Zoom y drag sobre la imagen principal ─────────────────────────────────────
document.addEventListener('DOMContentLoaded', function() {
    const img = document.getElementById('lightbox-img-principal');

    img.addEventListener('wheel', function(e) {
        if (document.getElementById('modal-imagenes').style.display !== 'flex') return;
        e.preventDefault();
        zoomLevel = Math.min(3, Math.max(1, zoomLevel + (e.deltaY < 0 ? 0.15 : -0.15)));
        if (zoomLevel === 1) { 
            panX = 0; 
            panY = 0; 
        }
        img.style.transform = `translate(${panX}px, ${panY}px) scale(${zoomLevel})`;
        img.style.cursor    = zoomLevel > 1 ? 'grab' : 'zoom-in';
    }, { passive: false });

    img.addEventListener('mousedown', function(e) {
        if (zoomLevel <= 1) return;
        isDragging = true; 
        dragMoved = false;
        dragStartX = e.clientX - panX; 
        dragStartY = e.clientY - panY;
        img.style.cursor = 'grabbing';
        e.preventDefault();
    });

    document.addEventListener('mousemove', function(e) {
        if (!isDragging) return;
        panX = e.clientX - dragStartX;
        panY = e.clientY - dragStartY;
        dragMoved = true;
        img.style.transform = `translate(${panX}px, ${panY}px) scale(${zoomLevel})`;
    });

    document.addEventListener('mouseup', function() {
        if (!isDragging) return;
        isDragging = false;
        img.style.cursor = zoomLevel > 1 ? 'grab' : 'zoom-in';
    });

    img.addEventListener('click', function() {
        if (!dragMoved) window.open(img.src, '_blank');
        dragMoved = false;
    });
});
