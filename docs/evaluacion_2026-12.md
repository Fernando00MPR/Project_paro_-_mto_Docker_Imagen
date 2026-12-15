# Evaluación del proyecto — diciembre 2026

Prioridad: **que funcione bien en producción y que sea rápido**. Este documento junta la medición (fase 0), la
lectura del consejo de diseño (fase 1) y el backlog priorizado (fase 2). La fase 3 es elegir puntos y aplicarlos
por partes.

## Cómo se evaluó

| Paso | Qué se hizo | Herramienta |
|---|---|---|
| Medición | ~40 pantallas y endpoints GET con 4 y con 20 filas por modelo: estado HTTP, consultas SQL, consulta más repetida, tiempo y peso | Cliente de pruebas de Django, BD SQLite en memoria (los conteos de consultas valen; los tiempos no son los de Postgres) |
| Peso del HTML | Qué ocupa cada página: CSS/JS en línea, SVG, listas repetidas por fila, espacios | Análisis del HTML generado |
| Robustez | Cada pantalla con 30 combinaciones de parámetros GET inválidos (`area=abc`, `anio=0`, `mes=13`…) | Prueba propia (`test_fuzz`) |
| Configuración | `settings.py`, `nginx.conf`, `Dockerfile` | Lectura |
| Consejo de diseño | Lentes de Norman y Rams (peso ×2), Ive (×1); Hadid e Ingels solo para ideas. Las reglas del proyecto mandan | Plugin *design-council* |

**No se midió**: tiempos reales en Postgres, errores de JavaScript en el navegador, ni capturas por pantalla a
1440/390 px. Queda como siguiente paso opcional (sección final).

## Resultado en una línea por tema

- **N+1: ninguno.** Pasar de 4 a 20 filas no agrega ni una consulta en ninguna pantalla.
- **Compresión: no hay.** nginx no tiene `gzip`, así que el HTML viaja completo (Catálogo de fallas: 659 KB, que
  comprimido serían 56 KB).
- **Errores 500 evitables:** Documentos se cae entera si falta un archivo en disco, y 13 pantallas dan 500 con
  parámetros inválidos en la URL.
- **Auditoría:** el registro «eliminado» de un paro se borra junto con el paro.
- **Seguridad:** hay 3 redirecciones abiertas y `eliminar_paro` no revisa si el área es visible para el usuario.

## Medición (fase 0)

### Consultas por pantalla (20 filas por modelo)

| Pantalla | Consultas | Repetida | Nota |
|---|---:|---|---|
| Dashboard | ~20 | — | Constante |
| Bitácora mto | 18 | `COUNT` ×3 | Mismo conteo tres veces |
| Usuarios | 17 | — | |
| Registro de producción | 14 | `SELECT area` ×3 | |
| Nuevo paro | 12 | `SELECT area` ×4 | |
| Dashboard mto | 11 | `registroejecucion` ×3 | |

Ninguna crece con los datos. Las repetidas son ahorros pequeños, no problemas.

### Peso del HTML

| Página | Sin comprimir | Con gzip | Qué pesa |
|---|---:|---:|---|
| Catálogo de fallas (20 filas) | 659 KB | 56 KB | ~200 KB de indentación, 405 SVG en línea (92 KB), **un panel de edición por fila con la lista completa de áreas** (~6 KB por fila) |
| Inventario (20 filas) | 429 KB | 49 KB | 366 SVG (90 KB), ~120 KB de indentación |
| Respaldos (página casi vacía) | 170 KB | 31 KB | Base de todas las páginas: **47 KB de CSS y 30 KB de JS en línea** desde `base_menu.html` |

`staticfiles/` ya tiene 1069 archivos `.gz` que genera WhiteNoise, pero nginx no los usa porque falta
`gzip_static on`.

### Errores encontrados

| Error | Dónde | ¿Real en producción? |
|---|---|---|
| `FileNotFoundError` → 500 en toda la página | `mto_app/templates/mto_app/documentacion/_fila_documento.html:11` (`doc.archivo.size`) | **Sí.** Basta con que falte un archivo en `media/` (respaldo restaurado sin medios, volumen perdido) |
| `ValueError` → 500 | `_aplicar_filtros` (`utils.py:109`), `dashboard.py:75`, `analisis_paros.py:403`, `lista_seguimientos.py:34`, `inventario.py:85/87/681`, `seguimiento_refacciones.py:78`, `seguimiento_servicios.py:75` con `?area=abc` | Sí, con enlaces mal formados o un JS que mande `area=undefined` |
| `ValueError` / `IllegalMonthError` → 500 | `hora_hora.py:45-62` (`anio`, `mes`), `bitacora_agv.py:76` (`anio=0`) | Sí, con URL manipulada o marcador viejo |
| `ValueError: int('')` | `backlog.py:237` | No. Solo pasa con años de menos de 4 dígitos (datos sembrados). Es solo un tema de robustez |

## Lectura del consejo (fase 1)

**Norman (×2) — ¿el sistema le dice al usuario qué pasó?**
- Un 500 hoy muestra la página genérica de Django en inglés, sin menú y sin forma de volver. El usuario no sabe
  si perdió su captura. Faltan `404.html` y `500.html` propias.
- Documentos es la pantalla de consulta en planta: que un solo archivo perdido la tire entera es el peor caso de
  «error que el usuario no provocó y no puede arreglar».
- Borrar un paro es definitivo (decisión ya tomada). Por eso la bitácora del borrado **tiene** que sobrevivir:
  hoy se pierde con el `CASCADE`.

**Rams (×2) — ¿cada elemento se gana su lugar? «Amigable con el entorno» = rendimiento.**
- 200 KB de indentación y 77 KB de CSS/JS que se repiten en cada página sin poder cachearse no aportan nada. Se
  arreglan casi sin tocar código: con gzip en nginx y moviendo el CSS/JS base a archivos estáticos.
- La caché del menú de áreas (`LocMemCache` con 3 workers) ahorra una consulta, pero deja el menú desactualizado
  hasta 5 min en 2 de cada 3 peticiones. Prueba de la resta: quitarla no rompe nada.
- El panel de edición por fila del catálogo repite la misma lista de áreas N veces. Basta un panel compartido que
  se mueve, el mismo patrón que el menú ⋯ de Paros.

**Ive (×1) — acabado.**
- Los SVG en línea repetidos (el mismo ícono cientos de veces) podrían ser un sprite `<symbol>`/`<use>`. Con gzip
  el ahorro es menor; es acabado, no urgencia.

## Backlog priorizado (fase 2)

| # | Hallazgo | Pantalla | Tipo | Impacto | Esfuerzo | Prioridad |
|---|---|---|---|---|---|---|
| 1 | nginx sin `gzip on` ni `gzip_static on`: HTML y estáticos viajan sin comprimir (−80 a −91 %) | Todas | Rendimiento | Alto | Bajo (config) | **P1** |
| 2 | Documentos da 500 si falta un archivo: usar un tamaño protegido (propiedad con `try`) en `_fila_documento.html:11` | Documentos | Funcionalidad | Alto | Bajo | **P1** |
| 3 | La bitácora «eliminado» se borra con el paro (`BitacoraParo.paro` en `CASCADE`): pasar a `SET_NULL` y guardar falla/fecha en el registro | Paros | Funcionalidad / auditoría | Alto | Medio (migración) | **P1** |
| 4 | Redirección abierta: `next` acepta `//otro-sitio` en crear, editar y eliminar paro (`paros.py:379, 496, 528`). Usar `url_has_allowed_host_and_scheme` como ya hace Inventario | Paros | Seguridad | Medio | Bajo | **P1** |
| 5 | `eliminar_paro` no revisa el área visible (`duplicar_paro` sí lo hace) | Paros | Seguridad | Medio | Bajo | **P1** |
| 6 | 500 con parámetros inválidos en 13 pantallas: un helper `entero_o_none()` compartido y validar `anio`/`mes` | Paros, Dashboard, Análisis, Hora x hora, AGVs, Seguimientos, Inventario | Robustez | Medio | Medio (mecánico, muchas vistas) | **P2** |
| 7 | Sin `404.html`/`500.html` propias (bilingües, con menú y botón «Volver») | Todas | UX de error | Medio | Bajo | **P2** |
| 8 | Caché del menú de áreas por worker → menú desactualizado tras cambiar permisos. Quitarla (1 consulta) o usar una caché compartida | Menú | Funcionalidad | Medio | Bajo | **P2** |
| 9 | 47 KB de CSS + 30 KB de JS en línea en `base_menu.html`: pasarlos a estáticos con caché de 30 días | Todas | Rendimiento | Medio | Medio | **P2** |
| 10 | Panel de edición por fila con todas las áreas → un panel compartido | Catálogo de fallas | Rendimiento | Medio (crece filas × áreas) | Medio-alto | **P2** |
| 11 | Logger `django` con handler propio que además propaga a `root` → cada error sale dos veces en el log | Logs | Operación | Bajo | Bajo | **P3** |
| 12 | Consultas repetidas: `area` ×4 en Nuevo paro, ×3 en Registro de producción; `COUNT` ×3 en Bitácora mto | Varias | Rendimiento | Bajo | Bajo | **P3** |
| 13 | SVG repetidos → sprite `<symbol>` | Catálogos, Inventario | Rendimiento | Bajo (con gzip) | Medio | **P3** |
| 14 | `backlog.py:237`: partir `semana_key` con `split('-')` | Backlog | Robustez | Bajo | Bajo | **P3** |
| 15 | Seguimientos acepta cualquier `per_page` (`?per_page=100000`); alinear con `10/25/50` como las demás | Seguimientos | Robustez | Bajo | Bajo | **P3** |

### Pendientes ya conocidos (de sesiones anteriores)

- XSS en `filtrarEquipoDropdown`: hay que confirmarlo; si se confirma, es P1.
- 500 en `siguiente-codigo`.
- `img src=""` (4 casos).
- 41 bloques `except` silenciosos (ver la idea del monitor de logs).

## Ideas (Hadid / Ingels, sin prioridad)

- **«Lo que acabas de hacer brilla»** (Ingels, doble propósito): el resaltado de fila de *Duplicar* en Paros
  confirma la acción y además te dice dónde quedó. Se puede reutilizar al crear/editar en Seguimientos, Bitácora e
  Inventario.
- **Del número a la lista** (Hadid, recorrido): desde Dashboard y Análisis, un clic en una barra o KPI abre la
  lista de paros con ese filtro ya aplicado. Primero hay que confirmar qué pantallas ya lo hacen.
- **Página de error que acompaña** (Norman + Ingels): la `500.html` puede decir «tu captura no se perdió si ya
  viste el aviso verde» y dar un código corto para reportar.

## Siguiente paso opcional

Una pasada en navegador (Chrome headless) por las pantallas prioritarias para medir errores de JS en consola,
recursos 404, tiempo de carga y capturas a 1440 y 390 px. Con eso el consejo puede revisar lo visual pantalla por
pantalla.

## Cómo verificar el punto 1 en producción

```bash
curl -sI -H "Accept-Encoding: gzip" https://<dominio>/paros/ | grep -i content-encoding
```

Si no responde `content-encoding: gzip`, falta la compresión. El proxy de Coolify a veces comprime por su cuenta;
este comando lo confirma.
