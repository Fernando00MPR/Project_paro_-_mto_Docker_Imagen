# 7 · Dashboard de paros

**Qué es:** el resumen de los paros de un período y un área: 4 indicadores (total de paros, minutos perdidos,
promedio por paro y aceptados), la tendencia de minutos perdidos, los paros por turno y el Top 5 de responsables,
fallas y equipos. Se actualiza solo cada 60 s.
**Quién lo usa y con qué permiso (PerfilUsuario):** `ver_dashboard` (`@permiso_requerido`; superusuario y
administrador siempre). Ver el hallazgo 6: hoy no limita las áreas a las permitidas del usuario.
**Archivos:**
- Vista: `paros_app/views/dashboard.py` → `dashboard` (la página) y `dashboard_json` (el refresco), con las funciones
  comunes `_rango_fechas`, `_paros`, `_serie_tendencia`, `_payload`, `_periodo_barra` y `_barra_dashboard`.
- Plantillas: `paros_app/dashboard/dashboard.html` (vista de celular + scripts) e `_dashboard_escritorio.html` (escritorio).
- JS (`static/paros_app/js/dashboard/`): `dashboard.js` (refresco cada 60 s y `cambiarOrdenTop`, compartido),
  `dashboard_escritorio.js` (≥1024 px) y `dashboard_movil.js` (≤1023 px).
- CSS: `paros_app/css/dashboard/dashboard_escritorio.css`; lo común con Análisis (encabezado, filtros, KPIs, segmented,
  tarjetas) sale de `paros_app/css/analisis_escritorio.css`.

**Revisado:** 2026-11-24 — rediseño de escritorio (spec 6D) y `dashboard.py` completo (5 hallazgos corregidos y
probados: Django 6/6, Chrome 26/26 + refresco y giro).

## Diagrama — carga de la página

```mermaid
flowchart TD
    A(["GET /dashboard/?area&rango&…&responsable&estatus&orden_top"]) --> P{"¿ver_dashboard?"}
    P -->|no| X["Mensaje de permiso"]:::pantalla
    P -->|sí| R{{"_rango_fechas<br/>(rango → fecha_ini, fecha_fin)"}}:::servidor
    R --> Q{{"_paros: Área · Responsable · Estatus"}}:::servidor
    Q --> D[("Paro<br/>(una consulta agrupada por bloque)")]:::datos
    D --> PL{{"_payload: KPIs · turnos con minutos · tops (8) ·<br/>totales de cada top · serie de la tendencia"}}:::servidor
    R --> BA{{"_periodo_barra + _barra_dashboard:<br/>opciones, ‹ ›, números editables"}}:::servidor
    PL --> E["Escritorio ≥1024 px<br/>_dashboard_escritorio.html"]:::pantalla
    BA --> E
    PL --> M["Celular ≤1023 px<br/>(sin cambios)"]:::pantalla

    classDef pantalla fill:#EEF2FF,stroke:#4F46E5,color:#1E1B4B
    classDef servidor fill:#FEF3C7,stroke:#D97706,color:#1E1B4B
    classDef datos    fill:#DCFCE7,stroke:#16A34A,color:#1E1B4B
```

## Diagrama — refresco cada 60 s y botón ↻

```mermaid
sequenceDiagram
    participant U as Usuario
    participant B as dashboard.js
    participant S as dashboard_json
    participant E as dashboard_escritorio.js
    participant M as dashboard_movil.js
    Note over B: setInterval 60 s
    U->>E: clic en ↻ (el ícono gira al menos una vuelta)
    E->>B: actualizarDashboard()
    B->>S: GET /dashboard/json/?(mismos filtros de la URL)
    S-->>B: _payload (las claves de siempre + "escritorio")
    alt cambió "hay paros / no hay paros"
        B->>B: location.reload()
    else
        B-->>E: evento "dashboard:datos"
        B-->>M: evento "dashboard:datos"
        E->>E: repinta KPIs, tendencia, turnos y Top 5<br/>"Actualizado a las HH:MM"
    end
    Note over E: sin respuesta: se quedan los datos,<br/>"· hace n min" y el giro se detiene a los 8 s
```

## Diagrama — barra de filtros (escritorio)

```mermaid
flowchart LR
    F["Barra de filtros"]:::pantalla -->|"Área"| A1["?area=id · Todas → area= vacío<br/>(quita responsable)"]
    F -->|"Período"| A2["?rango=… con sus parámetros<br/>(Últimos 7 días = sin parámetro)"]
    F -->|"‹ › o número escrito"| A3["semana / mes / año anterior o siguiente"]
    F -->|"Rango personalizado"| A4["recarga al cerrar el calendario"]
    F -->|"Responsable · Estatus"| A5["?responsable · Estatus Todos → estatus= vacío"]
    T["Top 5: Medir por"]:::pantalla -->|"sin recargar"| A6["?orden_top=minutos|cantidad<br/>(history.replaceState + dashboard/json)"]

    classDef pantalla fill:#EEF2FF,stroke:#4F46E5,color:#1E1B4B
```

## Notas

- **Valores por omisión:** sin `?area` → la primera área; sin `?rango` → Últimos 7 días; sin `?estatus` →
  Aceptados. Por eso "Todas las áreas" y Estatus "Todos" mandan el parámetro **vacío** (`area=`, `estatus=`) en
  lugar de quitarlo.
- **Período (`rango`)** y sus parámetros:

  | `rango` | Parámetros | ‹ › y números editables |
  |---|---|---|
  | `1` (Hoy), `7`, `30` | — | — |
  | `semana_num` | `semana_num`, `anio_semana` | ‹ 42 › (semana) |
  | `semanas` | `anio_semanas` | ‹ 2026 › |
  | `mes` | `mes_num`, `anio_mes` | ‹ 09 / 2026 › |
  | `meses` | `anio_meses` | ‹ 2026 › |
  | `custom` | `fecha_ini`, `fecha_fin` | selector de rango |

  Un valor inválido (año 99999, mes 13, fecha mal escrita) regresa a los últimos 7 días, sin error.
- **Tendencia:** Hoy → por hora (24) · Por semana → semanas ISO del año · Por meses → 12 meses · el resto → por día.
  Se resalta el periodo actual y los siguientes van en gris; el chip muestra el actual ("Noviembre 2026 · 183 min")
  y se oculta si no está en la gráfica. Con más de 14 barras se juntan, el valor va sin "min" y las etiquetas se
  espacian (la del periodo actual siempre se ve). El clic en una barra no hace nada (decisión del rediseño).
- **Paros por turno:** paros, minutos y % de cada turno (los minutos se agregaron con el rediseño).
- **Top 5:** el servidor manda los 8 primeros de cada lista ordenados por `orden_top`; el escritorio muestra 5 y el
  total real de elementos ("6 responsables", `Count(distinct)`). Medir por reordena al instante y lo confirma con
  `dashboard/json`. Empates: por nombre.
- **`dashboard/json`** devuelve las mismas claves que antes (las usan `dashboard.js` y la vista de celular) más
  `escritorio` (serie, minutos por turno y totales de los tops).
- **Idioma:** el selector se queda en el encabezado (la spec pedía quitarlo; regla del proyecto: siempre en el
  encabezado). La hora de "Actualizado a las" sale en el formato del idioma.

## Hallazgos de la revisión — `dashboard.py` y rediseño de escritorio

| # | Gravedad | Qué pasaba | Corrección |
|---|---|---|---|
| 1 | Media | El cálculo del período estaba **copiado** en `dashboard` y `dashboard_json`; un cambio en uno no llegaba al otro. | ✅ Una sola función `_rango_fechas`; `dashboard_json` pasó de ~140 a 8 líneas. |
| 2 | Media | `?anio_meses=99999`, `?mes_num=13`, `?anio_mes=x` daban **error 500**. | ✅ Valores inválidos → últimos 7 días. |
| 3 | Baja | "Por número de semana" y "Por semana" solo servían para el año actual. | ✅ `anio_semana` / `anio_semanas` (los ‹ › de otro año). |
| 4 | Media | Al quitar los botones viejos de escritorio, `cambiarOrdenTop` (que usa el celular) tronaría al cambiar Medir por. | ✅ `dashboard.js` revisa que los botones existan. |
| 5 | Baja | `dashboard_json` hacía 6 `count()` sueltos más el `aggregate`. | ✅ Un solo `aggregate` (KPIs, turnos con minutos y totales de los tops). |
| 6 | Media | **No limita las áreas al perfil:** `Area.objects.all()` y `?area=<id>` de cualquier área; un usuario con áreas permitidas ve todas. Ya era así antes del rediseño. | ⏳ Pendiente de decidir (Análisis sí usa `areas_permitidas`). |
| 7 | Baja | La etiqueta de semanas del celular es `"Sem 01"` fija en español (`chart_labels`). | ⏳ Pendiente (no se tocó: la vista de celular no cambia). |
| 8 | Datos | La falla "Presence sensor with no signal" sale con el nombre repetido tres veces. No hay código que junte nombres: viene del texto guardado en el paro. | ⏳ Revisar el registro en la base de datos y editarlo. |
