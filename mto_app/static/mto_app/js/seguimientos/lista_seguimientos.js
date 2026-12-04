/* lista_seguimientos.js — solo el visor (lightbox) de imágenes de seguimientos.
   Lo usan la tabla de escritorio (seguimientos_escritorio.js) y la vista de celular
   (seguimientos_movil.js llama a verImagenesSeg). Define CONTADOR_SEG_TPL en el template.

   Es GLOBAL a propósito (sin IIFE): la plantilla llama a sus funciones desde onclick,
   seguimientos_movil.js usa verImagenesSeg / lightboxSegSiguiente / lightboxSegAnterior y
   seguimientos_escritorio.js asigna lightboxSegImagenes / lightboxSegIndice / lightboxSegMeta
   y llama a renderLightboxSeg. Se carga ANTES que esos dos archivos.

   lista_seguimientos.js
   ├── 1. Estado del visor ─────────────── lightboxSegImagenes, lightboxSegIndice, lightboxSegMeta
   │   └── escSeg(texto) ───────────────── escapa área, fecha y estatus antes de meterlos al HTML
   │
   ├── 2. Abrir
   │   └── verImagenesSeg(event, tipo, segId, fecha, area, estatus, estatusLabel)
   │                                     ── pide las fotos, pinta y abre el modal (sin fotos o con error: solo avisa)
   │
   ├── 3. Pintar
   │   └── renderLightboxSeg() ─────────── imagen principal (skeleton → fade-in), contador,
   │                                        área · fecha · estatus, miniaturas
   │
   ├── 4. Navegar
   │   └── lightboxSegAnterior() · lightboxSegSiguiente() ── dan la vuelta al llegar al final
   │
   ├── 5. Descargar y cerrar
   │   ├── descargarImagenSegActual() ─── descarga la foto que se está viendo
   │   └── cerrarModalImagenesSeg()
   │
   └── 6. Eventos ─────────────────────── clic en el fondo cierra · ← → cambian de foto · Escape cierra

   El deslizar con el dedo (celular) vive en seguimientos_movil.js. */

// ── 1. Estado del visor ─────────────────────────────────────────────────────
let lightboxSegImagenes = [];   // [{ id, url }] del seguimiento abierto
let lightboxSegIndice   = 0;    // foto que se está viendo
let lightboxSegMeta     = {};   // { fecha, area, estatus, label } para el encabezado

// Escapa texto para meterlo en HTML sin riesgo (&, <, >, comillas).
const escSeg = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ── 2. Abrir ────────────────────────────────────────────────────────────────
// Pide las fotos del seguimiento (tipo 'ot' o 'manual'), pinta la primera y abre el modal.
function verImagenesSeg(event, tipo, segId, fecha, area, estatus, estatusLabel) {
    lightboxSegMeta = { fecha: fecha || '', area: area || '', estatus: estatus || '', label: estatusLabel || '' };
    const trigger = event ? { currentTarget: event.currentTarget } : null;
    fetch(`/mto/seguimiento/${tipo}/${segId}/imagenes/`)
        .then(r => {
            if (!r.ok) throw new Error('http ' + r.status);
            return r.json();
        })
        .then(data => {
            const imagenes = data.imagenes || [];
            // Sin fotos se avisa y no se abre (si no, el visor mostraría las del seguimiento anterior).
            if (!imagenes.length) {
                showToast(SEG_SIN_FOTOS, 'info');
                return;
            }
            lightboxSegImagenes = imagenes;
            lightboxSegIndice   = 0;
            renderLightboxSeg();
            abrirModalConAnimacion('modal-imagenes-seg', trigger);
        })
        .catch(() => showToast({ title: SEG_ERROR_FOTOS, description: window.TXT_REVISA_CONEXION}, 'error')
        );
}

// ── 3. Pintar ───────────────────────────────────────────────────────────────
// Pinta la foto actual, el contador "Imagen n de total", el encabezado y las miniaturas.
function renderLightboxSeg() {
    if (!lightboxSegImagenes.length) return;

    // Imagen principal: skeleton + spinner mientras carga, fade-in al terminar
    // (mismo tratamiento que el lightbox de paros_app/lista_paros.js).
    const imgPrincipal  = document.getElementById('lightbox-seg-img-principal');
    const skeleton      = document.getElementById('lightbox-seg-skeleton');
    imgPrincipal.style.opacity = '0';
    skeleton.style.display = 'block';
    imgPrincipal.onload = () => {
        imgPrincipal.style.transition = 'opacity .2s ease';
        imgPrincipal.style.opacity = '1';
        skeleton.style.display = 'none';
    };
    imgPrincipal.onerror = () => { 
        skeleton.style.display = 'none'; 
    };
    imgPrincipal.src = lightboxSegImagenes[lightboxSegIndice].url;

    // Contador
    document.getElementById('lightbox-seg-contador').textContent =
        CONTADOR_SEG_TPL.replace('{n}', lightboxSegIndice + 1).replace('{total}', lightboxSegImagenes.length);

    // Meta: fecha, área, estatus
    const estilosBadge = {
        pendiente:  { bg:'#FAEEDA', color:'#854F0B' },
        en_proceso: { bg:'#E6F1FB', color:'#185FA5' },
        completado: { bg:'#EAF3DE', color:'#3B6D11' },
    };
    
    const est = estilosBadge[lightboxSegMeta.estatus] || { bg:'', color:'' };
    const badge = lightboxSegMeta.label
        ? ` &nbsp;<span style="display:inline-flex;align-items:center;padding:1px 8px;border-radius:10px;font-size:11px;font-weight:600;background:${est.bg};color:${est.color};">&#11044; ${escSeg(lightboxSegMeta.label)}</span>`
        : '';
    document.getElementById('lightbox-seg-meta').innerHTML =
        [lightboxSegMeta.area, lightboxSegMeta.fecha].filter(Boolean).map(escSeg).join('  -  ') + badge;

    // Miniaturas: la actual con borde; un clic la muestra en grande.
    const cont = document.getElementById('lightbox-seg-miniaturas');
    cont.innerHTML = '';
    lightboxSegImagenes.forEach((img, i) => {
        const wrap = document.createElement('div');
        wrap.className = 'img-loading-wrap';
        wrap.style.cssText = 'width:52px; height:52px;';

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
            lightboxSegIndice = i; 
            renderLightboxSeg(); 
        };
        thumb.onload = () => { 
            thumb.style.opacity = '1'; 
            thumbSkeleton.style.display = 'none'; 
        };
        thumb.style.cssText = `
            width:52px; height:52px; object-fit:cover; border-radius:8px; cursor:pointer;
            border:2px solid ${i === lightboxSegIndice ? 'var(--indigo)' : 'transparent'};
            position:relative; opacity:0; transition:opacity .2s ease;
        `;
        wrap.appendChild(thumb);
        cont.appendChild(wrap);
    });
}

// ── 4. Navegar ──────────────────────────────────────────────────────────────
// Foto anterior (de la primera pasa a la última).
function lightboxSegAnterior() {
    lightboxSegIndice = (lightboxSegIndice - 1 + lightboxSegImagenes.length) % lightboxSegImagenes.length;
    renderLightboxSeg();
}

// Foto siguiente (de la última pasa a la primera).
function lightboxSegSiguiente() {
    lightboxSegIndice = (lightboxSegIndice + 1) % lightboxSegImagenes.length;
    renderLightboxSeg();
}

// ── 5. Descargar y cerrar ───────────────────────────────────────────────────
// Descarga la foto que se está viendo con su nombre de archivo.
function descargarImagenSegActual() {
    const img  = lightboxSegImagenes[lightboxSegIndice];
    const a    = document.createElement('a');
    a.href     = img.url;
    a.download = img.url.split('/').pop();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
}

function cerrarModalImagenesSeg() {
    cerrarModalConAnimacion('modal-imagenes-seg');
}

// ── 6. Eventos ──────────────────────────────────────────────────────────────
// Clic en el fondo oscuro (fuera de la caja) cierra el visor.
document.getElementById('modal-imagenes-seg')?.addEventListener('click', function(e) {
    if (e.target === this) cerrarModalImagenesSeg();
});

// Con el visor abierto: ← → cambian de foto y Escape lo cierra.
document.addEventListener('keydown', function(e) {
    if (document.getElementById('modal-imagenes-seg')?.style.display === 'flex') {
        if (e.key === 'ArrowLeft')  lightboxSegAnterior();
        if (e.key === 'ArrowRight') lightboxSegSiguiente();
        if (e.key === 'Escape')     cerrarModalImagenesSeg();
    }
});
