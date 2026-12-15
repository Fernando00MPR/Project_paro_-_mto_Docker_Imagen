# 9 · Indicadores de producción

**Qué es:** el seguimiento por día de Downtime %, Disponibilidad %, MTTR, MTBF, Tiempo perdido de mantenimiento y
Tiempo de planificación de un área. Tiene la **tendencia** por semanas, meses o años, la **gráfica por día** con el
target del mes y la tabla **Detalle por día**, donde se capturan el problema y las acciones de Contención, Correctiva
y Preventiva (fechas, estatus y responsable).
**Quién lo usa y con qué permiso (PerfilUsuario):** `ver_indicadores` (superusuario y administrador siempre). Ve solo
sus `areas_produccion` (superusuario y administrador: todas). Sin permiso → Lista de paros.
**Archivos:**
- Vista: `paros_app/views/indicadores_produccion.py` → `indicadores_produccion` (página), `tendencia_indicadores`
  (JSON de la tendencia), `guardar_target`, `guardar_accion_dia` y `get_accion_dia`.
- Plantillas: `paros_app/indicadores/indicadores_produccion.html` (escritorio ≥1024 px, dentro de `.ipe-escritorio`) e
  `_indicadores_movil.html` (celular ≤1023 px, `#ipm`).
- JS: `static/paros_app/js/indicadores/indicadores_produccion.js` (escritorio: Chart.js 4 para las dos gráficas, SheetJS para el
  Excel y html2canvas-pro para la imagen de la tabla; en celular no arranca) e `indicadores_movil.js` (celular).
- CSS: `paros_app/css/indicadores/indicadores_produccion.css` (encabezado, segmented, ‹ › y botones salen de
  `paros_app/css/analisis_escritorio.css`) e `indicadores_movil.css`.
- Modelos: `AccionDia` (una fila por área, equipo, fecha e indicador) y `TargetIndicador` (área, indicador, año, mes).

**Revisado:** 2026-11-25 — rediseño de escritorio (specs 38D y 38D-a, solo visual). Pruebas: Django 4/4, Chrome 80/80
(filtros, tendencia, gráfica por día, tabla, menú de estatus, modal de fechas, descargas, 1024 px, oscuro e inglés).
2026-11-28 — versión celular (spec 38, solo consulta). Pruebas: Chrome 31/31 a 390 px + 5/5 en inglés; escritorio
sigue 80/80 y a 1440 px no se ve nada del celular.

## Diagrama — carga de la página

```mermaid
flowchart TD
    A(["GET /produccion/indicadores/?area&periodo&…&sub_area&equipo&indicador"]) --> P{"¿ver_indicadores?"}
    P -->|no| X["Lista de paros"]:::pantalla
    P -->|sí| R{{"Período → d_desde, d_hasta<br/>Área (de sus areas_produccion) · Sub área · Equipo"}}:::servidor
    R --> D[("RegistroProduccion + Paro<br/>(o RegistroHoraHora en el área de Hora x Hora)")]:::datos
    D --> K{{"KPIs por día: planeado, muerto, downtime,<br/>disponibilidad, MTTR, MTBF, t. perdido mant."}}:::servidor
    K --> G{{"Gráfica: LABELS / VALORES · ejes_mes (día, día de la semana,<br/>fin de semana, con registro) · sub_grafica"}}:::servidor
    R --> T[("TargetIndicador del mes")]:::datos
    R --> AC[("AccionDia del indicador")]:::datos
    G --> E["Página: filtros · tendencia · gráfica por día · Detalle por día"]:::pantalla
    T --> E
    AC --> E
    E -.->|"al cargar y al cambiar Semana/Mes/Año o el año"| TJ{{"tendencia_indicadores<br/>labels · valores · rangos · subtítulo traducido"}}:::servidor

    classDef pantalla fill:#EEF2FF,stroke:#4F46E5,color:#1E1B4B
    classDef servidor fill:#FEF3C7,stroke:#D97706,color:#1E1B4B
    classDef datos    fill:#DCFCE7,stroke:#16A34A,color:#1E1B4B
```

## Diagrama — qué recarga y qué no

```mermaid
flowchart LR
    subgraph RECARGA["Recargan la página (formulario GET #form-filtros)"]
        B1["Área · Período (Semana, Mes, Año, Desde/Hasta) ·<br/>Sub área · Equipo"]
        B2["Indicador en gráfica (segmented)"]
        B3["Guardar el target (modal) → reload"]
    end
    subgraph NAVEGADOR["Sin recargar (navegador)"]
        C1["Target: Fuera / Dentro / Todos → oculta filas · localStorage 'ind-filtro-target'"]
        C2["Barras / Línea / Área (las dos gráficas) · contraer la tendencia"]
        C3["Mostrar días sin registro · Columnas · Excel · Imagen"]
        C4["Problema, acciones, fechas, estatus y responsable → guardar_accion_dia"]
    end
```

## Diagrama — una acción del Detalle por día

```mermaid
sequenceDiagram
    participant U as Usuario
    participant F as Fila (indicadores_produccion.js)
    participant M as Menú de estatus / Modal de fechas
    participant S as guardar_accion_dia
    Note over F: al cargar: get_accion_dia por fila con registro
    U->>F: escribe Problema o Acción (al salir del campo)
    F->>S: POST fila completa
    U->>M: clic en las fechas del chip → modal "Fechas de …"
    M->>M: atajos · Duración · cierre < inicio bloquea Guardar
    M->>F: Guardar (o Ctrl + Enter): fechas y, si no estaba fijado a mano, estatus automático
    F->>S: POST
    U->>M: clic en el punto del chip → menú de estatus
    M->>F: estatus a mano (o "Usar fechas automáticas")
    F->>S: POST
    S-->>F: ok → aviso "Acción guardada" / "Acción actualizada"
```

## Notas

- **Estatus automático:** sin inicio = Pendiente · con inicio y sin cierre = En proceso · con cierre = Cerrada.
  "No aplica" solo se fija a mano. No hay campo de "manual" en la base de datos: cuenta como fijado a mano cuando el
  estatus guardado no es el que dan las fechas (el punto lleva un anillo). Guardar fechas no lo sobrescribe.
- **Fuera de target:** Downtime y MTTR ≥ target · Disponibilidad y MTBF < target. El target es del mes de `d_desde`;
  Tiempo perdido y Tiempo de planificación no tienen target ni tabla.
- **Filtros:** FilterSelect de mto_app sin `name` (no recargan solos). Al elegir, el JS (`fs:cambio`) pone el valor en
  el input oculto del formulario y lo envía; Período primero muestra sus campos y Target solo filtra la tabla (los dos
  actualizan su texto con `fijarFilterSelect`). Área, Período, Mes y Target usan `sin_todas=True` (parámetro opcional
  de `_filter_select.html`: sin fila "todas" ni ✕); Sub área y Equipo sí tienen "Todas" / "Indicador general".
  Semana, Año y Desde/Hasta siguen siendo cajas `.ipe-campo`.
- **Filtro Target** (Fuera / Dentro / Todos): solo oculta filas de la tabla; se guarda en el navegador. Por omisión,
  "Fuera de target".
- **Tendencia:** su propio año (no usa el Período). Resalta las semanas, meses o años que caen dentro del Período de
  los filtros. "0" gris = con registro y valor 0; sin registro no se dibuja nada. Con columnas angostas el valor va
  sin unidad.
- **Gráfica por día:** el servidor manda 0.01 para "con registro y valor 0" (antes era para ver una barrita); el JS lo
  dibuja como 0. Techo sugerido del eje: Disponibilidad 120, MTBF 24, el resto datos o target + 10 %.
- **Detalle por día:** columnas ocultas por defecto (Planeado, T. muerto, T. perdido, No. paros, Equipos) y scroll
  horizontal con la Fecha fija, igual que antes del rediseño (decisión: no forzar sin scroll a 1440 px). Contención,
  Correctiva y Preventiva son una columna cada una: la acción arriba y el chip de fechas abajo, en la misma celda
  (cambio pedido después de la spec, que las tenía en columnas aparte; la tabla queda ~450 px más angosta).
- **Guardar al salir de un campo:** Problema, acciones y Responsable guardan la fila al perder el foco **solo si el
  valor cambió** (se anota al entrar). Elegir un nombre de la lista guarda en ese momento y el blur no lo repite.
  Fechas (Guardar del modal) y estatus (menú) guardan siempre: son cambios a propósito.
- **Chip de fechas:** pegado al fondo y centrado en su celda; los tres de una fila quedan alineados aunque las
  acciones tengan distinto largo.
- **Responsable:** solo usuarios activos con nombre (no filtra por área); un nombre que no está en la lista se borra
  al salir del campo.
- **Idioma:** el selector se queda en el encabezado (la spec pedía quitarlo; regla del proyecto). Los textos del JS
  llegan en `window.IPE_TXT` (modal, chip, estatus, tooltips, Responsable, target y encabezados del Excel).

## Celular (≤1023 px) — solo consulta

```mermaid
flowchart TD
    V{{"indicadores_produccion (misma vista)<br/>ipm: resumen del período (_kpis_para_rango, igual que la tendencia)<br/>· datos: días, target, acciones, textos (json_script #ipm-datos)"}}:::servidor
    V --> H["Encabezado en la barra fija · ⋯ (Exportar a Excel · Idioma)"]:::pantalla
    V --> F["Botón de filtros (resumen) → hoja con Área, Período, Sub área, Equipo, Target<br/>Aplicar = mismo GET que escritorio · Target en localStorage"]:::pantalla
    V --> C["Chips de indicador → recarga con ?indicador="]:::pantalla
    V --> R["Resumen del período: valor, n días con registro, ✓ / ▲ contra el target, barra"]:::pantalla
    V --> T["Tendencia Sem / Mes / Año"]:::pantalla
    T -.->|fetch| TJ{{"tendencia_indicadores (el de escritorio)"}}:::servidor
    V --> D["Período por día: barras, línea del target, puntito en 0 · tocar = valor"]:::pantalla
    V --> K["Detalle por día: una tarjeta por día (servidor) · 3 puntos de estatus ·<br/>abierta: problema, 3 acciones con fechas, responsable (sin edición)"]:::pantalla

    classDef pantalla fill:#EEF2FF,stroke:#4F46E5,color:#1E1B4B
    classDef servidor fill:#FEF3C7,stroke:#D97706,color:#1E1B4B
```

- **Solo consulta** (decisión): problema, acciones, fechas, estatus y responsable se ven pero no se editan; los filtros,
  los chips y los controles de las gráficas sí funcionan. Para editar, escritorio.
- **Resumen del período:** mismo cálculo que la tendencia (totales ponderados, no promedio de días): coincide con la
  barra del mes en la Tendencia. La escala oculta el máximo si el target está en el último tercio (no se enciman).
- **Tendencia:** en Semana se ven siempre 12 columnas (el contenedor mide nº de semanas ÷ 12) y abre al final; Mes
  E F M…; Año desde 2022 como escritorio. Resalta lo que cae en el Período de los filtros.
- **Período por día:** con barras de menos de 18 px el valor no se escribe encima; se ve al tocar la barra
  ("05/11/26 · jue · 6,7% · Fuera de target").
- **Tarjetas:** el servidor las arma (`_ipm_fase`, mismo criterio de estatus y duración que el chip de escritorio).
  Una abierta a la vez; al cargar se abre la primera con texto. Días sin registro ocultos (botón; se recuerda en
  `ipm-sin-registro`). Filtro Target igual que escritorio, pero **sin target se ven todos los días**.
- **Exportar:** Excel con los mismos 18 encabezados de escritorio (`IPE_TXT.excel`), desde los datos de la página;
  solo para Downtime, MTTR y MTBF (los que tienen detalle).
- En celular el JS de escritorio no arranca (ni la tendencia de escritorio ni un `fetch` por fila).

## Hallazgos de la revisión — rediseño de escritorio

| # | Gravedad | Qué pasaba | Corrección |
|---|---|---|---|
| 1 | Media | `tendencia_indicadores` desempacaba con `_` (`iso_anio_actual, _, _ = …`): tapaba gettext; el subtítulo traducido habría dado `UnboundLocalError`. Igual `obj, _ =` en `guardar_target`. | ✅ `isocalendar()[0]` / `[1]` y `obj, creado`. |
| 2 | Media | El menú de estatus no se cerraba con clic fuera ni con Esc y podía quedar abierto junto con la lista de Responsable. | ✅ Clic fuera, Esc y un solo popover a la vez. |
| 3 | Baja | Textos fijos en español: subtítulos de la tendencia, "Este mes / Semana n" de la gráfica, modal de fechas, estatus, chip, tooltips, "Sin coincidencias", errores del target y encabezados del Excel. | ✅ `_()` en la vista y `window.IPE_TXT` en el JS. |
| 4 | Baja | "11 %" salía encimado en "10 %" (techo fijo del eje) y el eje de la tendencia no llevaba "%". | ✅ `suggestedMax` y "%" en los dos ejes. |
| 5 | Baja | El botón Imagen perdía su ícono al terminar (`textContent`). | ✅ Se guarda y restaura `innerHTML`. |
| 6 | Baja | El modal de fechas tenía el fondo blanco fijo (sin modo oscuro). | ✅ Colores con variables del tema. |
| 9 | Media | Entrar a Problema, una acción o Responsable y salir sin escribir guardaba la fila (petición al servidor y aviso "Acción guardada"). | ✅ Solo guarda si el valor cambió. |
| 7 | Info | Las etiquetas de la tendencia por semana son "S1…S53" fijas (también en inglés). | ⏳ Pendiente de decidir. |
| 8 | Info | Disponibilidad con target: el tooltip "dentro" dice "−n bajo el límite" aunque el valor esté arriba. Ya era así. | ⏳ Sin cambio. |
