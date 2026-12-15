/* editar_paro_escritorio.js — "Editar paro" en escritorio (≥1024 px), rediseño 1D-f.
   Va después de crear_paro_escritorio.js, que arma la pantalla en modo editar (data-modo="editar"),
   avisa cada repintado con el evento rp:pintar y deja en raiz.rp lo que se usa aquí. Guardar sigue
   siendo el mismo POST a editar_paro; aquí solo hay presentación:
     §1  Utilidades y valores guardados (json_script #re-originales)
     §2  Estatus: 3 tarjetas (radiogroup) sobre el campo oculto «estatus»
     §3  Campos modificados: chip «Modificado», «Antes: …» y «Deshacer»
     §4  Panel «Cambios sin guardar»: lista, Guardar (con cambios y sin faltantes) y Descartar
     §5  Fotos guardadas: quitar con confirmación (se borra al momento en el servidor)
     §6  Confirmación (salir, descartar, quitar foto) y aviso al cerrar la pestaña
     §7  Historial: filtros, separadores por día, 5 eventos y «Ver {n} eventos anteriores»
   Textos traducidos: window.RP_CFG.i18n (editar_paro.html). */
(function () {
    'use strict';

    // ═══ §1 Utilidades ═══
    const $   = (sel, el) => (el || document).querySelector(sel);
    const $$  = (sel, el) => Array.from((el || document).querySelectorAll(sel));
    const T   = (window.RP_CFG && window.RP_CFG.i18n) || {};
    const fmt = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const dmyAIso = s => {
        const p = s.split('/');
        return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : '';
    };

    function iniciar() {
        const raiz = $('#rp');
        if (!raiz || raiz.dataset.modo !== 'editar' || !raiz.rp) return;
        const orig     = JSON.parse($('#re-originales').textContent);
        const form     = $('#rp-form');
        const area     = $('#rp-area');
        const turno    = $('#rp-turno');
        const fecha    = $('#rp-fecha');
        const dpWrap   = $('#rp-dp-fecha');
        const hora     = $('#rp-hora');
        const tiempo   = $('#rp-tiempo');
        const coment   = $('#rp-comentarios');
        const estatus  = $('#re-estatus');
        const guardar  = $('#rp-guardar');
        const descartar = $('#re-descartar');
        const fotosInput = $('#rp-fotos-input');
        const campoDiv = c => $(`.rp-campo[data-campo="${c}"]`, raiz);
        const nombre   = c => $('.rp-lbl', campoDiv(c)).firstChild.textContent.trim();
        const limpio   = v => String(v == null ? '' : v).trim();

        // Un buscador (Falla, Equipo, Responsable, Atendió): al poner el valor guardado se borra su id
        // (_pk) y el servidor lo vuelve a buscar por texto en el catálogo del área, como hoy
        function combo(id) {
            const inp = $(`#rp-${id}`);
            return {
                get: () => limpio(inp.value),
                set: v => {
                    inp.value = v;
                    const pk = $(`#rp-${id}-pk`);
                    if (pk) pk.value = '';
                    raiz.rp.pintar();
                },
                foco: () => inp,
            };
        }

        // Cada campo: valor actual, cómo regresarlo a lo guardado, cómo se muestra y a dónde lleva el foco
        const CAMPOS = {
            area: {
                get: () => area.value,
                set: v => raiz.rp.ponerArea(v),
                txt: v => { const o = $$('option', area).find(x => x.value === v); return o ? o.text.trim() : v; },
                foco: () => $('#rp-area-btn'),
            },
            turno: {
                get: () => turno.value,
                set: v => { const b = $(`.rp-seg-op[data-valor="${v}"]`, raiz); if (b) b.click(); },
                txt: v => { const b = $(`.rp-seg-op[data-valor="${v}"]`, raiz); return b ? b.textContent.trim() : v; },
                foco: () => $('.rp-seg-op[tabindex="0"]', raiz),
            },
            fecha: {
                get: () => fecha.value,
                set: v => { const dp = $('.dp-value', dpWrap); dp.value = dmyAIso(v); dp.dispatchEvent(new Event('change')); },
                mono: true,
                foco: () => $('.dp-control', dpWrap),
            },
            hora: {
                get: () => hora.value,
                set: v => raiz.rp.ponerHora(v.split(':').map(Number)),
                mono: true,
                foco: () => $('#rp-hora-btn'),
            },
            falla:       combo('falla'),
            equipo:      combo('equipo'),
            responsable: combo('responsable'),
            tiempo: {
                get: () => tiempo.value.replace(/^0+(?=\d)/, ''),
                set: v => { tiempo.value = v; raiz.rp.pintar(); },
                txt: v => fmt(T.minutos || '{n} min', { n: v }),
                mono: true,
                foco: () => tiempo,
            },
            atendio: combo('atendio'),
            comentarios: {
                get: () => limpio(coment.value),
                set: v => { coment.value = v; coment.dispatchEvent(new Event('input')); },
                foco: () => coment,
            },
            estatus: {
                get: () => estatus.value,
                set: v => ponerEstatus(v),
                foco: () => $('.re-est-op[tabindex="0"]', raiz),
            },
        };
        const CLAVES = Object.keys(CAMPOS);
        const mostrar = (c, v) => (CAMPOS[c].txt ? CAMPOS[c].txt(v) : v);
        const modificado = c => CAMPOS[c].get() !== limpio(orig[c]);

        // ═══ §2 Estatus ═══
        const estOps = $$('.re-est-op', raiz);
        const ESTATUS = estOps.map(b => b.dataset.valor);
        const estTxt = v => { const b = estOps.find(x => x.dataset.valor === v); return b ? $('.re-est-nom', b).firstChild.nextSibling.textContent.trim() : v; };
        const chipEst = v => `<span class="re-chip re-est-${esc(v)}"><span class="re-punto" aria-hidden="true"></span>${esc(estTxt(v))}</span>`;

        function ponerEstatus(v) {
            estatus.value = v;
            estOps.forEach(b => {
                const on = b.dataset.valor === v;
                b.setAttribute('aria-checked', on ? 'true' : 'false');
                b.tabIndex = on ? 0 : -1;
                $('.re-est-guardado', b).hidden = !(b.dataset.valor === orig.estatus && v !== orig.estatus);
            });
            raiz.rp.pintar();
        }
        estOps.forEach((b, i) => {
            b.addEventListener('click', () => ponerEstatus(b.dataset.valor));
            // Flechas: la tarjeta anterior o la siguiente (radiogroup)
            b.addEventListener('keydown', e => {
                const paso = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
                if (!paso) return;
                e.preventDefault();
                const otro = estOps[(i + paso + estOps.length) % estOps.length];
                otro.click();
                otro.focus();
            });
        });

        // ═══ §3 Campos modificados ═══
        // A cada campo se le agrega el chip «Modificado» en la etiqueta y, debajo, «Antes: … · Deshacer»
        // (Estatus no lleva «Antes»: la tarjeta guardada dice «Guardado»)
        const marcas = {};
        CLAVES.forEach(c => {
            const div = campoDiv(c);
            const chip = document.createElement('span');
            chip.className = 're-mod';
            chip.textContent = T.modificado || 'Modificado';
            chip.hidden = true;
            $('.rp-lbl', div).appendChild(chip);
            let fila = null;
            if (c !== 'estatus') {
                fila = document.createElement('p');
                fila.className = 're-antes-fila';
                fila.hidden = true;
                fila.innerHTML = `<span>${esc(T.antes || 'Antes:')}</span> <span class="re-antes-val"></span>` +
                    `<button type="button" class="re-deshacer">${esc(T.deshacer || 'Deshacer')}</button>`;
                $('.re-deshacer', fila).addEventListener('click', () => {
                    CAMPOS[c].set(orig[c]);
                    const el = CAMPOS[c].foco();
                    if (el) el.focus();
                });
                div.appendChild(fila);
            }
            marcas[c] = { div, chip, fila };
        });

        const valorHtml = (c, v, clase) => (v === ''
            ? `<i class="re-vacio">${esc(T.vacio || 'Vacío')}</i>`
            : `<${clase === 're-antes' ? 's' : 'span'} class="${clase}${CAMPOS[c].mono ? ' rp-mono' : ''}">${esc(mostrar(c, v))}</${clase === 're-antes' ? 's' : 'span'}>`);

        // ═══ §4 Panel «Cambios sin guardar» ═══
        const cuenta    = $('#re-cuenta');
        const sinCambios = $('#re-sin-cambios');
        const listaCam  = $('#re-cambios-lista');
        let faltan   = [];
        let enviando = false;
        let cambios  = [];          // claves modificadas (+ 'fotos' si hay fotos nuevas por subir)

        const fotosNuevas = () => fotosInput.files.length;

        function actualizar() {
            cambios = CLAVES.filter(modificado);
            CLAVES.forEach(c => {
                const m = marcas[c];
                const on = cambios.includes(c);
                m.div.classList.toggle('re-modificado', on);
                m.chip.hidden = !on;
                if (m.fila) {
                    m.fila.hidden = !on;
                    if (on) $('.re-antes-val', m.fila).innerHTML = valorHtml(c, limpio(orig[c]), 're-antes');
                }
            });
            if (fotosNuevas()) cambios.push('fotos');

            const n = cambios.length;
            cuenta.textContent = n;
            cuenta.classList.toggle('re-hay', n > 0);
            sinCambios.hidden = n > 0;
            listaCam.hidden = !n;
            listaCam.innerHTML = cambios.map(c => {
                let valores;
                if (c === 'fotos') {
                    const k = fotosNuevas();
                    valores = `<span class="re-despues">${esc(fmt(k === 1 ? (T.fotoNueva || '1 foto nueva') : (T.fotosNuevas || '{n} fotos nuevas'), { n: k }))}</span>`;
                } else if (c === 'estatus') {
                    valores = `${chipEst(orig.estatus)}<span class="re-flecha" aria-hidden="true">→</span>${chipEst(estatus.value)}`;
                } else {
                    valores = valorHtml(c, limpio(orig[c]), 're-antes') + '<span class="re-flecha" aria-hidden="true">→</span>' +
                              valorHtml(c, CAMPOS[c].get(), 're-despues');
                }
                const etiqueta = c === 'fotos' ? $('#rp-fotos-lbl').firstChild.textContent.trim() : nombre(c);
                return `<li><button type="button" class="re-cambio" data-campo="${c}"><span class="re-cambio-campo">${esc(etiqueta)}</span>` +
                       `<span class="re-valores">${valores}</span></button></li>`;
            }).join('');

            guardar.disabled = enviando || !n || faltan.length > 0;
            descartar.disabled = !n;
        }

        raiz.addEventListener('rp:pintar', e => {
            faltan   = e.detail.faltan;
            enviando = e.detail.enviando;
            actualizar();
        });
        coment.addEventListener('input', () => raiz.rp.pintar());     // Registrar no repinta al escribir comentarios
        // Fotos nuevas agregadas o quitadas (crear_paro_escritorio.js rearma las miniaturas)
        new MutationObserver(() => raiz.rp.pintar()).observe($('#rp-fotos-mini'), { childList: true });

        // Clic en un cambio: lleva al campo
        listaCam.addEventListener('click', e => {
            const b = e.target.closest('.re-cambio');
            if (!b) return;
            const el = b.dataset.campo === 'fotos' ? $('#rp-fotos-add') : CAMPOS[b.dataset.campo].foco();
            if (!el) return;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.focus({ preventScroll: true });
        });

        function descartarTodo() {
            // El área va primero: así Falla, Equipo y Responsable se ponen ya con su área guardada
            cambios.filter(c => c !== 'fotos').sort((a, b) => (a === 'area' ? -1 : b === 'area' ? 1 : 0))
                   .forEach(c => CAMPOS[c].set(orig[c]));
            let q;
            while ((q = $('#rp-fotos-mini .rp-foto-quitar'))) q.click();
            raiz.rp.pintar();
        }
        descartar.addEventListener('click', e => {
            if (cambios.length <= 1) {
                descartarTodo();
                return;
            }
            confirmar({
                tit: T.descartarTit || '¿Descartar cambios?',
                txt: fmt(T.descartarTxt || 'Los {n} cambios regresan a lo guardado.', { n: cambios.length }),
                no:  T.seguir || 'Seguir editando',
                si:  T.descartar || 'Descartar cambios',
                alSi: descartarTodo,
            }, e.currentTarget);
        });

        // ═══ §5 Fotos guardadas ═══
        const guardadas = $('#re-fotos-guardadas');
        const csrf = () => $('[name=csrfmiddlewaretoken]', form).value;

        function quitarGuardada(boton) {
            boton.disabled = true;
            fetch(boton.dataset.url, { method: 'POST', headers: { 'X-CSRFToken': csrf() } })
                .then(r => r.json().catch(() => ({})).then(d => ({ ok: r.ok && d.ok, error: d.error })))
                .then(res => {
                    if (!res.ok) throw new Error(res.error || '');
                    const foto = boton.closest('.rp-foto');
                    const sig = foto.nextElementSibling || foto.previousElementSibling;
                    foto.remove();
                    const n = $$('.rp-foto', guardadas).length;
                    raiz.dataset.fotosGuardadas = n;
                    $('#re-sin-fotos').hidden = n > 0;
                    raiz.dispatchEvent(new Event('rp:fotos'));          // vuelve a aparecer «Agregar» si hay lugar
                    ($('.rp-foto-quitar', sig || guardadas) || $('#rp-fotos-add')).focus();
                    showToast({ title: T.fotoQuitadaTit || 'Foto quitada', description: T.fotoQuitada || 'Se borró del paro' }, 'success');
                })
                .catch(err => {
                    boton.disabled = false;
                    showToast({ title: T.fotoErrorTit || 'No se pudo quitar la foto',
                                description: err.message || T.fotoError || 'Revisa tu conexión e intenta de nuevo' }, 'error');
                });
        }
        guardadas.addEventListener('click', e => {
            const b = e.target.closest('.rp-foto-quitar');
            if (!b) return;
            confirmar({
                tit: T.fotoTit || '¿Quitar esta foto?',
                txt: T.fotoTxt || 'Se borra del paro en este momento y no se puede deshacer.',
                no:  T.cancelar || 'Cancelar',
                si:  T.fotoSi || 'Quitar foto',
                alSi: () => quitarGuardada(b),
            }, b);
        });

        // ═══ §6 Confirmación y salir ═══
        const conf = $('#rp-conf');
        const confNo = $('#rp-conf-no');
        const confSi = $('#rp-conf-si');
        let confAbridor = null;
        let confAlSi = null;
        let saliendo = false;

        function confirmar(o, abridor) {
            $('#rp-conf-tit').textContent = o.tit;
            $('#rp-conf-txt').textContent = o.txt;
            confNo.textContent = o.no;
            confSi.textContent = o.si;
            confAlSi = o.alSi;
            confAbridor = abridor;
            conf.hidden = false;
            document.body.style.overflow = 'hidden';
            confNo.focus();
        }
        function cerrarConf(devolverFoco) {
            conf.hidden = true;
            document.body.style.overflow = '';
            if (devolverFoco !== false && confAbridor && confAbridor.isConnected) confAbridor.focus();
        }
        confNo.addEventListener('click', () => cerrarConf());
        confSi.addEventListener('click', () => {
            const accion = confAlSi;
            cerrarConf(false);
            if (accion) accion();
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
                (document.activeElement === confNo ? confSi : confNo).focus();
            }
        });

        function irA(url) {
            saliendo = true;
            location.href = url;
        }
        $('#rp-volver').addEventListener('click', e => {
            const n = cambios.length;
            if (!n) {
                irA(raiz.dataset.urlSalir);
                return;
            }
            confirmar({
                tit: T.salirTit || '¿Salir sin guardar?',
                txt: n === 1 ? (T.salirTxt1 || 'Perderás 1 cambio.') : fmt(T.salirTxt || 'Perderás {n} cambios.', { n }),
                no:  T.seguir || 'Seguir editando',
                si:  T.salirSi || 'Salir sin guardar',
                alSi: () => irA(raiz.dataset.urlSalir),
            }, e.currentTarget);
        });
        form.addEventListener('submit', e => {
            if (!e.defaultPrevented) saliendo = true;                // crear_paro_escritorio.js ya validó
        });
        // Cerrar la pestaña, recargar o ir a otra página con cambios: el navegador pregunta
        window.addEventListener('beforeunload', e => {
            if (saliendo || !cambios.length || !raiz.getClientRects().length) return;   // en celular no aplica
            e.preventDefault();
            e.returnValue = '';
        });
        window.addEventListener('pageshow', e => {
            if (e.persisted) saliendo = false;
        });

        // ═══ §7 Historial ═══
        const lista = $('#re-eventos');
        if (lista) {
            const eventos = $$('.re-ev', lista);
            const filtros = $$('.re-filtro', raiz);
            const mas     = $('#re-mas');
            const vacio   = document.createElement('p');
            vacio.className = 're-hist-vacio';
            vacio.textContent = T.sinEventos || 'No hay eventos de este tipo';
            vacio.hidden = true;
            lista.after(vacio);
            let filtro = '';
            let cuantos = 5;

            function pintarHistorial() {
                $$('.re-dia', lista).forEach(d => d.remove());
                const deFiltro = eventos.filter(ev => !filtro || ev.dataset.tipos.split(' ').includes(filtro));
                const ver = deFiltro.slice(0, cuantos);
                eventos.forEach(ev => {
                    ev.hidden = !ver.includes(ev);
                    ev.classList.remove('re-ult');
                });
                // Separador «Hoy», «Ayer» o la fecha antes del primer evento de cada día; la línea de tiempo
                // se corta en el último evento de cada día
                let dia = null;
                let previo = null;
                ver.forEach(ev => {
                    if (ev.dataset.dia !== dia) {
                        if (previo) previo.classList.add('re-ult');
                        dia = ev.dataset.dia;
                        const sep = document.createElement('li');
                        sep.className = 're-dia';
                        sep.textContent = dia;
                        lista.insertBefore(sep, ev);
                    }
                    previo = ev;
                });
                if (previo) previo.classList.add('re-ult');
                vacio.hidden = deFiltro.length > 0;

                const quedan = deFiltro.length - ver.length;
                mas.hidden = quedan <= 0;
                mas.innerHTML = esc(quedan === 1 ? (T.verMas1 || 'Ver 1 evento anterior') : fmt(T.verMas || 'Ver {n} eventos anteriores', { n: quedan })) +
                    ' <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
            }

            function elegirFiltro(b) {
                filtro = b.dataset.filtro;
                cuantos = 5;
                filtros.forEach(x => {
                    const on = x === b;
                    x.setAttribute('aria-selected', on ? 'true' : 'false');
                    x.tabIndex = on ? 0 : -1;
                });
                pintarHistorial();
            }
            filtros.forEach((b, i) => {
                b.tabIndex = b.getAttribute('aria-selected') === 'true' ? 0 : -1;
                b.addEventListener('click', () => elegirFiltro(b));
                b.addEventListener('keydown', e => {
                    const paso = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
                    if (!paso) return;
                    e.preventDefault();
                    const otro = filtros[(i + paso + filtros.length) % filtros.length];
                    elegirFiltro(otro);
                    otro.focus();
                });
            });
            mas.addEventListener('click', () => {
                cuantos += 10;
                pintarHistorial();
            });
            pintarHistorial();
        }

        // Estado inicial: estatus enviado (o el guardado) y primer repintado
        ponerEstatus(ESTATUS.includes(estatus.value) ? estatus.value : orig.estatus);
    }

    // Después de crear_paro_escritorio.js (que también arranca en DOMContentLoaded y se carga antes)
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciar);
    } else {
        iniciar();
    }
})();
