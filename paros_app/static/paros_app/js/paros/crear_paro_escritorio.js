/* crear_paro_escritorio.js — "Registrar nuevo paro" en escritorio (≥1024 px), rediseño 1D-e.
   Manda los mismos campos que el formulario de celular a la misma vista (crear_paro); aquí solo hay
   presentación y valores por defecto:
     §1  Utilidades
     §2  Fecha (hoy, sin días futuros) y hora de inicio (ahora) con su selector de rueda
     §3  Turno: se marca solo según la hora, salvo que el usuario lo cambie a mano
     §4  Área, buscadores (catálogos del área y técnicos), tiempo perdido, comentarios y fotos (con vista previa)
     §5  Resumen en vivo: 8 obligatorios, barra, «Falta: …» y Guardar
     §6  Guardar y salir (confirmación si hay cambios)
   Textos traducidos: window.RP_CFG.i18n (crear_paro.html).
   Editar paro (editar_paro.html, data-modo="editar") reutiliza esta pantalla: sin «Hoy» ni «Ahora», el turno
   no se recalcula, las fotos guardadas cuentan para el máximo, y Guardar y salir los maneja
   editar_paro_escritorio.js (escucha el evento rp:pintar y usa raiz.rp). */

(function () {
    'use strict';

    // ═══ §1 Utilidades ═══
    const $  = (sel, el) => (el || document).querySelector(sel);
    const $$ = (sel, el) => Array.from((el || document).querySelectorAll(sel));
    const T  = (window.RP_CFG && window.RP_CFG.i18n) || {};
    const fmt = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
    const p2  = n => String(n).padStart(2, '0');

    function hoyIso() {
        const d = new Date();
        return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    }
    const isoADmy = iso => { 
        const [y, m, d] = iso.split('-'); 
        return `${d}/${m}/${y}`; 
    };
    const dmyAIso = s => { 
        const p = s.split('/'); 
        return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : ''; 
    };
    const ahoraHM = () => { 
        const d = new Date(); 
        return [d.getHours(), d.getMinutes()]; 
    };
    const minutosDe = hm => hm[0] * 60 + hm[1];
    const turnoDe = h => (h >= 6 && h < 18 ? '1' : '2');     // mismo horario que la lista (_turno_de_hora)

    function iniciar() {
        const raiz = $('#rp');
        if (!raiz) return;
        const EDITAR = raiz.dataset.modo === 'editar';
        const form        = $('#rp-form');
        const area        = $('#rp-area');
        const turno       = $('#rp-turno');
        const segOps      = $$('.rp-seg-op', raiz);
        const fecha       = $('#rp-fecha');
        const dpWrap      = $('#rp-dp-fecha');
        const dpValor     = $('.dp-value', dpWrap);
        const hora        = $('#rp-hora');
        const horaBtn     = $('#rp-hora-btn');
        const tiempo      = $('#rp-tiempo');
        const menos       = $('#rp-menos');
        const mas         = $('#rp-mas');
        const comentarios = $('#rp-comentarios');
        const fotosInput  = $('#rp-fotos-input');
        const guardar     = $('#rp-guardar');
        const combos      = ['falla', 'equipo', 'responsable'].map(c => $(`#rp-${c}`));

        let horaAuto    = false;           // la hora es "Ahora" (el usuario no la ha cambiado)
        let turnoManual = EDITAR || !!turno.value;   // Editar: el turno solo cambia si el usuario lo toca; con errores del servidor se respeta el enviado
        let enviando    = false;

        const esHoy     = () => fecha.value === isoADmy(hoyIso());
        const esFutura  = hm => esHoy() && minutosDe(hm) > minutosDe(ahoraHM());
        const leerHora  = () => { const m = /^(\d{2}):(\d{2})$/.exec(hora.value); return m ? [+m[1], +m[2]] : null; };
        const campoDiv  = c => $(`.rp-campo[data-campo="${c}"]`, raiz);
        const nombreCampo = c => $('.rp-lbl', campoDiv(c)).firstChild.textContent.trim();   // «Falla», «Hora de inicio»: el texto de la etiqueta

        // Un campo con error del servidor queda pendiente en el resumen hasta que el usuario lo toca
        function quitarError(c) {
            const div = campoDiv(c);
            if (!div || !div.classList.contains('rp-con-error')) return;
            div.classList.remove('rp-con-error');
            $$('.rp-error', div).forEach(p => p.remove());
        }

        // ═══ §2 Fecha y hora de inicio ═══
        const tagHoy = document.createElement('span');
        tagHoy.className = 'rp-tag';
        tagHoy.textContent = T.hoy || 'Hoy';
        $('.dp-control', dpWrap).insertBefore(tagHoy, $('.dp-icon', dpWrap));
        dpWrap.dataset.max = hoyIso();                              // date_picker.js no deja elegir días futuros
        dpValor.value = fecha.value ? dmyAIso(fecha.value) : hoyIso();
        fecha.value = isoADmy(dpValor.value);
        dpValor.dispatchEvent(new Event('change'));                 // el widget pinta la fecha

        dpValor.addEventListener('change', () => {
            if (!dpValor.value) return;
            fecha.value = isoADmy(dpValor.value);

            const hm = leerHora();
            if (hm && esFutura(hm)) ponerHora(ahoraHM(), true);     // hoy no se puede una hora que no ha pasado
            quitarError('fecha');
            pintar();
        });

        function ponerHora(hm, auto) {
            hora.value = `${p2(hm[0])}:${p2(hm[1])}`;
            horaAuto = auto;
            if (!turnoManual) ponerTurno(turnoDe(hm[0]), false);
            $('#rp-hora-txt').textContent = hora.value;
            $('#rp-hora-ahora').hidden = EDITAR || !horaAuto;
        }

        // Selector de hora: dos ruedas (HORA 00–23, MIN 00–59) con 5 valores a la vista
        const hp     = $('#rp-hp');
        const hpOk   = $('#rp-hp-ok');
        const ALTO   = 40;                   // alto de cada valor (px), igual que .rp-hp-op
        let tmp      = [0, 0];

        function crearRueda(lista, n) {
            lista.innerHTML = Array.from({ length: n }, (v, i) =>
                `<li class="rp-hp-op" role="option" id="${lista.id}-${i}" data-i="${i}" aria-selected="false">${p2(i)}</li>`).join('');
            const r = { lista, n, valor: 0, ops: $$('.rp-hp-op', lista) };
            let cuadro = 0;
            r.pintar = () => {
                r.ops.forEach((li, i) => {
                    const d = Math.abs(i - r.valor);
                    li.classList.toggle('rp-d0', d === 0);
                    li.classList.toggle('rp-d1', d === 1);
                    li.setAttribute('aria-selected', d === 0 ? 'true' : 'false');
                });
                lista.setAttribute('aria-activedescendant', `${lista.id}-${r.valor}`);
            };
            r.ir = (v, suave) => {
                r.valor = Math.max(0, Math.min(n - 1, v));
                lista.scrollTo({ top: r.valor * ALTO, behavior: suave ? 'smooth' : 'auto' });
                r.pintar();
                alCambiarTmp();
            };
            // Con la rueda del mouse (o arrastrando) el valor es el que queda en el centro
            lista.addEventListener('scroll', () => {
                cancelAnimationFrame(cuadro);
                cuadro = requestAnimationFrame(() => {
                    const v = Math.max(0, Math.min(n - 1, Math.round(lista.scrollTop / ALTO)));
                    if (v === r.valor) return;
                    r.valor = v;
                    r.pintar();
                    alCambiarTmp();
                });
            });
            lista.addEventListener('click', e => {
                const li = e.target.closest('.rp-hp-op');
                if (!li) return;
                r.ir(Number(li.dataset.i), true);
                lista.focus();
            });
            lista.addEventListener('keydown', e => {
                const paso = { 
                    ArrowDown: 1, 
                    ArrowUp:  -1, 
                    PageDown:  5, 
                    PageUp:   -5 
                }[e.key];
                if (paso) {
                    r.ir(r.valor + paso, false);
                } else if (e.key === 'Home') {
                    r.ir(0, false);
                } else if (e.key === 'End') {
                    r.ir(n - 1, false);
                } else return;
                e.preventDefault();
            });
            return r;
        }

        // La hora elegida va arriba en grande; hoy no se acepta una hora futura
        function alCambiarTmp() {
            tmp = [ruedas[0].valor, ruedas[1].valor];
            $('#rp-hp-valor').textContent = `${p2(tmp[0])}:${p2(tmp[1])}`;
            
            const hoy = esHoy();
            const [ah, am] = ahoraHM();
            ruedas[0].ops.forEach((li, i) => li.classList.toggle('rp-futura', hoy && i > ah));
            ruedas[1].ops.forEach((li, i) => li.classList.toggle('rp-futura', hoy && (tmp[0] > ah || (tmp[0] === ah && i > am))));
            
            const futura = esFutura(tmp);
            $('#rp-hp-aviso').hidden = !futura;
            hpOk.disabled = futura;
        }
        const ruedas = [crearRueda($('#rp-hp-h'), 24), crearRueda($('#rp-hp-m'), 60)];

        function abrirHp() {
            const hm = leerHora() || ahoraHM();
            hp.hidden = false;
            horaBtn.setAttribute('aria-expanded', 'true');
            ruedas[0].ir(hm[0], false);
            ruedas[1].ir(hm[1], false);
            ruedas[0].lista.focus();
        }
        function cerrarHp(devolverFoco) {
            if (hp.hidden) return;
            hp.hidden = true;
            horaBtn.setAttribute('aria-expanded', 'false');
            if (devolverFoco !== false) horaBtn.focus();
        }
        horaBtn.addEventListener('click', () => (hp.hidden ? abrirHp() : cerrarHp()));
        $('#rp-hp-cancelar').addEventListener('click', () => cerrarHp());
        hpOk.addEventListener('click', () => {
            if (hpOk.disabled) return;
            const igual = hora.value === `${p2(tmp[0])}:${p2(tmp[1])}`;
            ponerHora(tmp, horaAuto && igual);                        // aceptar la misma hora no quita "Ahora"
            quitarError('hora');
            cerrarHp();
            pintar();
        });
        hp.addEventListener('keydown', e => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            cerrarHp();
        });
        // Clic fuera (o Tab fuera del selector) = Cancelar
        document.addEventListener('mousedown', e => {
            if (!hp.hidden && !hp.contains(e.target) && !horaBtn.contains(e.target)) cerrarHp(false);
        });
        hp.addEventListener('focusout', e => {
            if (e.relatedTarget && !hp.contains(e.relatedTarget) && e.relatedTarget !== horaBtn) cerrarHp(false);
        });

        // ═══ §3 Turno ═══
        function ponerTurno(v, manual) {
            turno.value = v;
            if (manual) turnoManual = true;
            segOps.forEach(b => {
                const on = b.dataset.valor === v;
                b.setAttribute('aria-checked', on ? 'true' : 'false');
                b.tabIndex = on ? 0 : -1;
            });
            if (!segOps.some(b => b.tabIndex === 0)) segOps[0].tabIndex = 0;
        }
        segOps.forEach((b, i) => {
            b.addEventListener('click', () => {
                ponerTurno(b.dataset.valor, true);
                quitarError('turno');
                pintar();
            });
            // Flechas: pasa a la otra opción (radiogroup)
            b.addEventListener('keydown', e => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                e.preventDefault();
                const otro = segOps[(i + 1) % segOps.length];
                otro.click();
                otro.focus();
            });
        });

        ponerTurno(turno.value, false);
        const hm0 = leerHora();
        if (hm0) {
            // volvió del servidor con su hora
            ponerHora(hm0, false);
        } else {
            ponerHora(ahoraHM(), true);
        }

        // ═══ §4 Área, buscadores, tiempo perdido y comentarios ═══
        const opcionesArea = $$('option', area).filter(o => o.value);
        if (!area.value && opcionesArea.length === 1) area.value = opcionesArea[0].value;   // una sola área: ya elegida

        // Área: selector del proyecto (FilterSelect, filter_select.js) encima del <select> real, que es el que se envía
        const fsArea  = $('#rp-fs-area');
        const areaBtn = $('#rp-area-btn');
        function pintarArea() {
            $('#rp-area-valor').textContent = area.options[area.selectedIndex].text.trim();
            $('input[type="hidden"]', fsArea).value = area.value;
            fsArea.classList.toggle('rp-fs-vacio', !area.value);
            $$('.fs-op', fsArea).forEach(li => li.setAttribute('aria-selected', String(li.dataset.value === area.value)));
        }
        fsArea.addEventListener('fs:cambio', e => {
            area.value = e.detail.value;
            area.dispatchEvent(new Event('change'));
        });
        pintarArea();

        // Sin área, Falla / Equipo / Responsable quedan apagados
        function pintarCombos() {
            combos.forEach(inp => {
                inp.disabled = !area.value;
                inp.placeholder = area.value ? inp.closest('.rp-combo').dataset.ph : (T.eligeArea || 'Elige un área primero');
            });
        }

        // Buscadores con lista flotante (los mismos endpoints que el formulario de celular).
        // Falla / Equipo / Responsable buscan en el catálogo del área y guardan su id (_pk) para que el paro
        // tome los dos idiomas; si el texto se edita a mano el id se borra y queda como texto libre (igual que hoy).
        // «Atendió» es texto libre con sugerencias de técnicos de Mantenimiento.
        const esc    = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const normal = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

        // Lo escrito va en negritas dentro de cada opción (sin importar acentos ni mayúsculas)
        function resaltar(txt, q) {
            const k = normal(q).trim();
            const i = k ? normal(txt).indexOf(k) : -1;
            if (i < 0) return esc(txt);
            return esc(txt.slice(0, i)) + '<b>' + esc(txt.slice(i, i + k.length)) + '</b>' + esc(txt.slice(i + k.length));
        }

        function crearBuscador(caja, alCambiar) {
            const input = $('.rp-combo-input', caja);
            const lista = $('.rp-combo-lista', caja);
            const pk    = $('input[type="hidden"]', caja);
            const clave = caja.dataset.clave;
            let items = [];
            let activa = -1;
            let pedido =  0;
            let espera =  0;

            const abierta = () => !lista.hidden;
            function cerrar() {
                lista.hidden = true;
                input.setAttribute('aria-expanded', 'false');
                input.removeAttribute('aria-activedescendant');
                activa = -1;
            }
            function pintarLista() {
                lista.innerHTML = items.length
                    ? items.map((o, i) => `<li class="rp-op${i === activa ? ' rp-activa' : ''}" id="${lista.id}-${i}" role="option" data-i="${i}" aria-selected="${i === activa}">` +
                        (caja.dataset.codigo && o.codigo ? `<span class="rp-op-cod">${esc(o.codigo)}</span>` : '') +
                        `<span class="rp-op-nom">${resaltar(o[clave], input.value)}</span>` +
                        (o.descripcion ? `<span class="rp-op-extra">${esc(o.descripcion)}</span>` : '') + '</li>').join('')
                    : `<li class="rp-op-vacio" role="presentation">${esc(T.sinCoincidencias || 'Sin coincidencias')}</li>`;
                if (activa >= 0) {
                    input.setAttribute('aria-activedescendant', `${lista.id}-${activa}`);
                    lista.querySelector('.rp-activa').scrollIntoView({ block: 'nearest' });
                } else {
                    input.removeAttribute('aria-activedescendant');
                }
                lista.hidden = false;
                input.setAttribute('aria-expanded', 'true');
            }
            function buscar() {
                const n = ++pedido;
                fetch(`${caja.dataset.url}?q=${encodeURIComponent(input.value.trim())}&area_id=${encodeURIComponent(area.value)}`)
                    .then(r => (r.ok ? r.json() : []))
                    .then(data => {
                        if (n !== pedido || document.activeElement !== input) return;   // respuesta vieja o ya salió del campo
                        items  = Array.isArray(data) ? data : [];
                        activa = -1;
                        if (caja.dataset.libre && !items.length) {
                            // «Atendió»: sin sugerencias no estorba
                            cerrar();
                        } else {
                            pintarLista();
                        }
                    })
                    .catch(cerrar);
            }
            function elegir(o) {
                input.value = o[clave];
                if (pk) pk.value = o.pk != null ? o.pk : '';
                cerrar();
                alCambiar(true);
            }

            input.addEventListener('focus', () => { if (!input.disabled) buscar(); });
            input.addEventListener('input', () => {
                if (pk) pk.value = '';
                clearTimeout(espera);
                espera = setTimeout(buscar, 220);
                alCambiar(true);
            });
            input.addEventListener('keydown', e => {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (!abierta()) { buscar(); return; }
                    if (!items.length) return;
                    activa = e.key === 'ArrowDown' ? (activa + 1) % items.length : (activa <= 0 ? items.length - 1 : activa - 1);
                    pintarLista();
                } else if (e.key === 'Enter') {
                    e.preventDefault();                                   // Enter en un buscador no envía el formulario
                    if (abierta() && items[activa]) elegir(items[activa]);
                    else cerrar();
                } else if (e.key === 'Escape' && abierta()) {
                    e.stopPropagation();
                    cerrar();
                } else if (e.key === 'Tab') {
                    cerrar();
                }
            });
            // Al salir: si el texto es igual a una opción, se toma esa opción (con su id)
            input.addEventListener('blur', () => setTimeout(() => {
                if (caja.contains(document.activeElement)) return;
                cerrar();
                if (pk && !pk.value && input.value.trim()) {
                    const igual = items.find(o => normal(o[clave]) === normal(input.value.trim()));
                    if (igual) {
                        input.value = igual[clave];
                        pk.value = igual.pk;
                        alCambiar(false);
                    }
                }
            }, 0));
            lista.addEventListener('mousedown', e => e.preventDefault());   // no le quita el foco al campo
            lista.addEventListener('click', e => {
                const li = e.target.closest('.rp-op');
                if (li) elegir(items[Number(li.dataset.i)]);
            });
            // Clic en la lupa o la flecha: enfoca el campo
            $('.rp-combo-ctl', caja).addEventListener('mousedown', e => {
                if (e.target === input || input.disabled) return;
                e.preventDefault();
                input.focus();
            });
            return {
                input, pk, caja,
                limpiar() {
                    input.value = '';
                    if (pk) pk.value = '';
                    items = [];
                    cerrar();
                },
            };
        }

        const buscadores = $$('.rp-combo', raiz).map(caja => crearBuscador(caja, cambio => {
            if (cambio) quitarError($('.rp-combo-input', caja).id.replace('rp-', ''));
            pintar();
        }));
        const catalogos = buscadores.filter(b => b.pk);                  // Falla, Equipo, Responsable

        // Cambiar el área quita Falla / Equipo / Responsable que no estén en el catálogo de la nueva área (con aviso)
        function revisarCatalogos() {
            const conValor = catalogos.filter(b => b.input.value.trim());
            if (!conValor.length) return;
            if (!area.value) {
                conValor.forEach(b => b.limpiar());
                pintar();
                return;
            }
            const areaId  = area.value;
            const areaTxt = area.options[area.selectedIndex].text.trim();
            Promise.all(conValor.map(b => {
                const texto = b.input.value.trim();
                const clave = b.caja.dataset.clave;
                return fetch(`${b.caja.dataset.url}?q=${encodeURIComponent(texto)}&area_id=${encodeURIComponent(areaId)}`)
                    .then(r => (r.ok ? r.json() : []))
                    .then(data => {
                        const o = (Array.isArray(data) ? data : []).find(x => normal(x[clave]) === normal(texto));
                        if (!o) return b;
                        b.input.value = o[clave];                         // sí existe en la nueva área: se queda, con su id
                        b.pk.value = o.pk;
                        return null;
                    })
                    .catch(() => b);
            })).then(resultado => {
                if (area.value !== areaId) return;
                                         // el usuario ya cambió otra vez de área
                const quitar = resultado.filter(Boolean);
                if (quitar.length) {
                    quitar.forEach(b => b.limpiar());
                    
                    const nombres = quitar.map(b => nombreCampo(b.input.id.replace('rp-', '')));
                    showToast({ title: T.areaCambioTit || 'Cambió el área',
                                description: fmt(T.areaCambio || '{campos}: no están en el catálogo de {area}', { campos: nombres.join(', '), area: areaTxt }) }, 'info');
                }
                pintar();
            });
        }
        area.addEventListener('change', () => {
            pintarArea();
            quitarError('area');
            pintarCombos();
            revisarCatalogos();
            pintar();
        });

        // Tiempo perdido: −/+ de 1 en 1 (mínimo 0) o escrito a mano; ↑/↓ también suman y restan
        function sumarTiempo(d) {
            const v = parseInt(tiempo.value, 10);
            tiempo.value = String(Math.max(0, isNaN(v) ? (d > 0 ? d : 0) : v + d));
            quitarError('tiempo');
            pintar();
        }
        menos.addEventListener('click', () => sumarTiempo(-1));
        mas.addEventListener('click',   () => sumarTiempo( 1));
        tiempo.addEventListener('input', () => {
            const limpio = tiempo.value.replace(/\D/g, '');
            if (limpio !== tiempo.value) tiempo.value = limpio;
            quitarError('tiempo');
            pintar();
        });
        tiempo.addEventListener('keydown', e => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                sumarTiempo(e.key === 'ArrowUp' ? 1 : -1);
            }
        });

        // Comentarios: contador y alto según el texto (si el navegador no tiene field-sizing)
        const creceSolo = window.CSS && CSS.supports && CSS.supports('field-sizing', 'content');
        function pintarComentarios() {
            $('#rp-com-cuenta').textContent = `${comentarios.value.length} / ${comentarios.maxLength}`;
            if (creceSolo) return;
            comentarios.style.height = 'auto';
            comentarios.style.height = (comentarios.scrollHeight + 2) + 'px';
        }
        comentarios.addEventListener('input', () => {
            quitarError('comentarios');
            pintarComentarios();
        });

        // Fotos (máximo 4, JPG o PNG): «Agregar», arrastrar sobre la tarjeta «Evidencia» o pegar con Ctrl+V.
        // Lo que se envía es el <input type="file">; su lista se rearma con DataTransfer cada vez que cambia.
        const MAX_FOTOS = 4;
        const TIPOS     = ['image/jpeg', 'image/png'];
        const fotosMini = $('#rp-fotos-mini');
        const fotosAdd  = $('#rp-fotos-add');
        const evidencia = fotosAdd.closest('.rp-card');
        const visor     = $('#rp-visor');
        const visorImg  = $('#rp-visor-img');
        const fotos     = [];                     // [{ archivo, url }] en el orden en que se agregaron
        const guardadas = () => Number(raiz.dataset.fotosGuardadas || 0);   // Editar: fotos que el paro ya tiene
        const X_SVG     = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

        function sincronizarFotos() {
            const dt = new DataTransfer();
            fotos.forEach(f => dt.items.add(f.archivo));
            fotosInput.files = dt.files;
        }
        function pintarFotos() {
            fotosMini.innerHTML = fotos.map((f, i) =>
                '<div class="rp-foto">' +
                    `<button type="button" class="rp-foto-ver" data-i="${i}" aria-label="${esc(fmt(T.verFoto || 'Ver foto {n}', { n: i + 1 }))}"><img src="${f.url}" alt=""></button>` +
                    `<button type="button" class="rp-foto-quitar" data-i="${i}" aria-label="${esc(fmt(T.quitarFoto || 'Quitar foto {n}', { n: i + 1 }))}">${X_SVG}</button>` +
                '</div>').join('');
            fotosAdd.hidden = guardadas() + fotos.length >= MAX_FOTOS;
        }
        function agregarFotos(lista) {
            const archivos = Array.from(lista || []);
            if (!archivos.length) return;
            
            const validas = archivos.filter(a => TIPOS.includes(a.type));
            if (validas.length < archivos.length) {
                showToast({ title: T.ignoradosTit || 'Archivos ignorados', description: T.soloJpgPng || 'Solo se aceptan fotos JPG o PNG' }, 'warning');
            }
            
            const caben = MAX_FOTOS - guardadas() - fotos.length;
            if (validas.length > caben) {
                showToast({ title: T.limiteTit || 'Límite de fotos', description: fmt(T.limite || 'Máximo {max} fotos por paro', { max: MAX_FOTOS }) }, 'warning');
            }
            validas.slice(0, Math.max(0, caben)).forEach(a => fotos.push({ archivo: a, url: URL.createObjectURL(a) }));
            sincronizarFotos();
            pintarFotos();
        }
        function quitarFoto(i) {
            URL.revokeObjectURL(fotos[i].url);
            fotos.splice(i, 1);
            sincronizarFotos();
            pintarFotos();
            
            const sig = $$('.rp-foto-quitar', fotosMini)[Math.min(i, fotos.length - 1)];
            (sig || fotosAdd).focus();                            // el foco no se pierde al quitar
        }

        fotosAdd.addEventListener('click', () => fotosInput.click());
        fotosInput.addEventListener('change', () => agregarFotos(fotosInput.files));   // se copian antes de rearmar la lista
        fotosMini.addEventListener('click', e => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.classList.contains('rp-foto-quitar')) {
                quitarFoto(Number(b.dataset.i));
            } else {
                abrirVisor(Number(b.dataset.i), b);
            }
        });
        raiz.addEventListener('rp:fotos', pintarFotos);         // Editar: se quitó una foto guardada

        // Arrastrar: la tarjeta se marca mientras hay archivos encima (dragenter/leave también llegan de los hijos)
        const conArchivos = e => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
        let arrastres = 0;
        function soltarFin() {
            arrastres = 0;
            evidencia.classList.remove('rp-soltar');
        }
        evidencia.addEventListener('dragenter', e => {
            if (!conArchivos(e)) return;
            e.preventDefault();
            arrastres++;
            evidencia.classList.add('rp-soltar');
        });
        evidencia.addEventListener('dragover', e => {
            if (!conArchivos(e)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        });
        evidencia.addEventListener('dragleave', e => {
            if (conArchivos(e) && --arrastres <= 0) soltarFin();
        });
        evidencia.addEventListener('drop', e => {
            if (!conArchivos(e)) return;
            e.preventDefault();
            soltarFin();
            agregarFotos(e.dataTransfer.files);
        });
        // Soltar una foto fuera de la tarjeta no abre la imagen en la pestaña (se perdería lo capturado)
        window.addEventListener('dragover', e => { 
            if (conArchivos(e)) e.preventDefault(); 
        });
        window.addEventListener('drop', e => { 
            if (conArchivos(e)) e.preventDefault(); 
        });

        // Pegar (Ctrl+V) en cualquier parte del formulario: si trae imágenes se agregan; si es texto, se pega normal
        document.addEventListener('paste', e => {
            if (!raiz.getClientRects().length || !visor.hidden) return;      // celular o vista previa abierta
            
            const archivos = Array.from((e.clipboardData && e.clipboardData.files) || []);
            if (!archivos.length) return;
            e.preventDefault();
            agregarFotos(archivos);
        });

        // Vista previa: clic en una miniatura; ←/→ cambian de foto, Esc cierra y el foco vuelve a la miniatura
        let visorI = 0;
        let visorAbridor = null;
        function pintarVisor() {
            const txt = fmt(T.imagenDe || 'Imagen {n} de {total}', { n: visorI + 1, total: fotos.length });
            visorImg.src = fotos[visorI].url;
            visorImg.alt = txt;
            $('#rp-visor-cuenta').textContent = txt;
            $$('.rp-visor-nav', visor).forEach(b => { 
                b.hidden = fotos.length < 2; 
            });
        }
        function abrirVisor(i, abridor) {
            visorI = i;
            visorAbridor = abridor;
            pintarVisor();
            visor.hidden = false;
            document.body.style.overflow = 'hidden';
            $('#rp-visor-cerrar').focus();
        }
        function cerrarVisor() {
            visor.hidden = true;
            document.body.style.overflow = '';
            if (visorAbridor && visorAbridor.isConnected) visorAbridor.focus();
        }
        function moverVisor(d) {
            visorI = (visorI + d + fotos.length) % fotos.length;
            pintarVisor();
        }
        $('#rp-visor-cerrar').addEventListener('click', cerrarVisor);
        $('#rp-visor-ant').addEventListener('click', () => moverVisor(-1));
        $('#rp-visor-sig').addEventListener('click', () => moverVisor(1));
        visor.addEventListener('mousedown', e => {
            if (e.target === visor) cerrarVisor();
        });
        visor.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                cerrarVisor();
            } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && fotos.length > 1) {
                e.preventDefault();
                moverVisor(e.key === 'ArrowLeft' ? -1 : 1);
            } else if (e.key === 'Tab') {                            // el foco se queda en los botones del visor
                e.preventDefault();

                const bs = $$('button', visor).filter(b => !b.hidden);
                const k  = bs.indexOf(document.activeElement);
                bs[(k + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
            }
        });

        // ═══ §5 Resumen ═══
        const texto = inp => ({ ctl: inp, ok: () => !!inp.value.trim(), val: () => inp.value.trim() });
        const CAMPOS = {
            area:        { ctl: areaBtn, ok: () => !!area.value, val: () => area.options[area.selectedIndex].text.trim() },
            fecha:       { ctl: $('.dp-control', dpWrap), ok: () => !!fecha.value, val: () => fecha.value },
            hora:        { ctl: horaBtn, ok: () => !!leerHora(), val: () => hora.value },
            turno:       { ctl: null, ok: () => turno.value === '1' || turno.value === '2',
                           val: () => segOps.find(b => b.dataset.valor === turno.value).textContent.trim() },
            falla:       texto(combos[0]),
            equipo:      texto(combos[1]),
            responsable: texto(combos[2]),
            tiempo:      { ctl: tiempo, ok: () => /^\d+$/.test(tiempo.value),
                           val: () => fmt(T.minutos || '{n} min', { n: Number(tiempo.value) }) },
        };
        const completo = c => CAMPOS[c].ok() && !campoDiv(c).classList.contains('rp-con-error');
        const filas = $$('.rp-res-fila', raiz);

        function pintar() {
            const faltan = Object.keys(CAMPOS).filter(c => !completo(c)).map(nombreCampo);
            filas.forEach(f => {
                const c  = f.dataset.campo;
                const ok = completo(c);
                f.parentElement.classList.toggle('rp-res-ok', ok);
                $('.rp-res-val', f).textContent = ok ? CAMPOS[c].val() : (T.falta || 'Falta');
            });
            
            $('#rp-falta').textContent = faltan.length ? fmt(T.faltaLista || 'Falta: {campos}', { campos: faltan.join(', ') }) : '';
            if (!EDITAR) {                    // en Editar, Guardar depende también de que haya cambios (editar_paro_escritorio.js)
                const total = filas.length;
                const n = total - faltan.length;
                const cuenta = $('#rp-res-cuenta');
                cuenta.textContent = fmt(T.deTotal || '{n} de {total}', { n, total });
                cuenta.classList.toggle('rp-completo', !faltan.length);
                $('#rp-res-relleno').style.width = `${(n / total) * 100}%`;
                guardar.disabled = enviando || faltan.length > 0;
            }
            
            // Borde "con valor"
            fsArea.classList.toggle('rp-lleno', !!area.value);
            campoDiv('fecha').classList.toggle('rp-lleno', !!fecha.value);
            horaBtn.classList.toggle('rp-lleno', !!hora.value);
            combos.concat($('#rp-atendio')).forEach(inp => inp.closest('.rp-ctl').classList.toggle('rp-lleno', !!inp.value.trim()));
            tiempo.closest('.rp-ctl').classList.toggle('rp-lleno', tiempo.value !== '');
            comentarios.classList.toggle('rp-lleno', !!comentarios.value);
            menos.disabled = !(parseInt(tiempo.value, 10) > 0);
            tagHoy.hidden = EDITAR || !esHoy();
            raiz.dispatchEvent(new CustomEvent('rp:pintar', { detail: { faltan, enviando } }));
        }

        // Clic en un renglón: lleva al campo (si no hay área, al área)
        filas.forEach(f => f.addEventListener('click', () => {
            const c = f.dataset.campo;
            let el = c === 'turno' ? segOps.find(b => b.tabIndex === 0) : CAMPOS[c].ctl;
            if (el.disabled) el = areaBtn;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.focus({ preventScroll: true });
        }));

        pintarCombos();
        pintarComentarios();
        pintar();

        // ═══ §6 Guardar y salir ═══
        form.addEventListener('submit', e => {
            pintar();
            if (enviando || guardar.disabled) {
                e.preventDefault();
                return;
            }
            enviando = true;
            guardar.classList.add('rp-guardando');
            $('#rp-guardar-txt').textContent = T.guardando || 'Guardando';
            setTimeout(() => { guardar.disabled = true; }, 0);       // después de que el navegador arma el envío
        });
        // Al volver con "Atrás" desde la lista, el botón no se queda en "Guardando"
        window.addEventListener('pageshow', e => {
            if (!e.persisted) return;
            enviando = false;
            guardar.classList.remove('rp-guardando');
            $('#rp-guardar-txt').textContent = T.guardar || 'Guardar paro';
            pintar();
        });

        // Lo que Editar necesita de aquí (editar_paro_escritorio.js)
        raiz.rp = {
            pintar,
            ponerHora: hm => { ponerHora(hm, false); quitarError('hora'); pintar(); },
            ponerArea: v => { area.value = v; pintarArea(); quitarError('area'); pintarCombos(); pintar(); },   // Deshacer: sin revisar catálogos
        };
        if (EDITAR) return;

        // Cambios sin guardar: se compara con cómo quedó la página al abrir (con fecha y hora ya puestas)
        const estado = () => JSON.stringify([area.value, turno.value, fecha.value, hora.value, tiempo.value, comentarios.value,
            combos.map(i => i.value), $('#rp-atendio').value, fotosInput.files.length]);
        const inicial = estado();
        const conf = $('#rp-conf');
        let confAbridor = null;

        function salir(abridor) {
            if (estado() === inicial) {
                location.href = raiz.dataset.urlSalir;
                return;
            }
            confAbridor = abridor;
            conf.hidden = false;
            document.body.style.overflow = 'hidden';
            $('#rp-conf-no').focus();
        }
        function cerrarConf() {
            conf.hidden = true;
            document.body.style.overflow = '';
            if (confAbridor) confAbridor.focus();
        }
        $('#rp-volver').addEventListener('click', e => salir(e.currentTarget));
        $('#rp-cancelar').addEventListener('click', e => salir(e.currentTarget));
        $('#rp-conf-no').addEventListener('click', cerrarConf);
        $('#rp-conf-si').addEventListener('click', () => { 
            location.href = raiz.dataset.urlSalir; 
        });
        conf.addEventListener('mousedown', e => { 
            if (e.target === conf) cerrarConf(); 
        });
        conf.addEventListener('keydown', e => {
            if (e.key === 'Escape') {
                e.preventDefault();
                cerrarConf();
            } else if (e.key === 'Tab') {                            // el foco se queda en los 2 botones
                e.preventDefault();
                (document.activeElement === $('#rp-conf-no') ? $('#rp-conf-si') : $('#rp-conf-no')).focus();
            }
        });
    }

    // Después de date_picker.js (que también arranca en DOMContentLoaded y se carga antes)
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciar);
    } else {
        iniciar();
    }
})();
