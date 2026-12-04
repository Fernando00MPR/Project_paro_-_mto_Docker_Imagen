# 8 · Análisis de paros

**Qué es:** dónde se pierde el tiempo. Indicadores, un **Pareto** (por falla, equipo, responsable, tipo de falla o
quién atendió; en minutos o en número de paros; como gráfica o tabla), la **tendencia** por semanas, meses o años y
**Qué incluir en el análisis** (5 tarjetas para ocultar elementos). Trae el Pareto expandido y **Descargar reporte**
(PDF, Excel o imágenes).
**Quién lo usa y con qué permiso (PerfilUsuario):** `ver_analisis` (`@permiso_requerido`; superusuario y
administrador siempre). Ve solo sus `areas_permitidas` (superusuario y administrador: todas).
**Archivos:**
- Vista: `paros_app/views/analisis_paros.py` → `analisis_paros`, con `_datos_escritorio`, `_periodo_escritorio` y
  `_barra_escritorio`. La misma URL con `?detalle=1` devuelve el detalle de paros en JSON (para el reporte).
- Plantillas: `paros_app/analisis_paros.html` (vista de celular, scripts y el escritorio viejo oculto) y
  `_analisis_escritorio.html` (escritorio ≥1024 px).
- JS (`static/paros_app/js/analisis/`): `analisis_escritorio.js` (escritorio), `analisis_paros.js` (escritorio viejo,
  oculto; lo comparte el celular) y `analisis_paros_movil.js` (celular).
- CSS: `paros_app/css/analisis_escritorio.css` (también lo usa el Dashboard de paros para encabezado, filtros, KPIs,
  segmented y tarjetas).

**Revisado:** 2026-11-24 — rediseño de escritorio (specs 4D, 4D-a y 4D-b). Pruebas: Django 7/7, Chrome 53/53
(Pareto, tendencia, tarjetas, modales, descargas de PNG, Excel, PDF y .zip, inglés, 1024 px y celular).

## Diagrama — carga de la página

```mermaid
flowchart TD
    A(["GET /analisis/?area&periodo&…&sub_area&turno&estatus&excluir_*"]) --> P{"¿ver_analisis?"}
    P -->|no| X["Mensaje de permiso"]:::pantalla
    P -->|sí| F{{"Rango del Período · Área (de sus áreas) ·<br/>Sub área · Turno · Estatus"}}:::servidor
    F --> D[("Paro")]:::datos
    D --> DE{{"_datos_escritorio: filas agrupadas por<br/>(falla, equipo, responsable, atendió) — sin ocultos<br/>· periodo · tendencia de todos los años · tipo de cada falla"}}:::servidor
    F --> BA{{"_periodo_escritorio + _barra_escritorio:<br/>opciones, ‹ ›, números editables, textos"}}:::servidor
    D --> VI{{"Cálculo de siempre con excluir_*<br/>(celular y escritorio viejo oculto)"}}:::servidor
    DE --> E["Escritorio ≥1024 px<br/>todo se recalcula en el navegador"]:::pantalla
    BA --> E
    VI --> M["Celular ≤1023 px (sin cambios)"]:::pantalla
    A -.->|"?detalle=1"| J{{"JSON: lista de paros con filtros y ocultos"}}:::servidor

    classDef pantalla fill:#EEF2FF,stroke:#4F46E5,color:#1E1B4B
    classDef servidor fill:#FEF3C7,stroke:#D97706,color:#1E1B4B
    classDef datos    fill:#DCFCE7,stroke:#16A34A,color:#1E1B4B
```

## Diagrama — qué recarga y qué no (escritorio)

```mermaid
flowchart LR
    subgraph RECARGA["Recargan la página (GET)"]
        B1["Área · Período (‹ ›, número, rango) ·<br/>Sub área · Turno · Estatus"]
        B2["Clic en una barra de la tendencia →<br/>Período = esa semana / mes / año"]
        B3["Limpiar filtros → /analisis/"]
    end
    subgraph NAVEGADOR["Sin recargar (navegador)"]
        C1["Ocultar / mostrar en las tarjetas →<br/>excluir_* en la URL (replaceState)"]
        C2["Agrupar por · Medir por · Gráfica/Tabla ·<br/>Semanas/Meses/Años → localStorage 'ae-estado'"]
        C3["Pareto expandido · Descargar · Descargar reporte"]
    end
    C1 --> K["KPIs · Pareto · tendencia · tarjetas"]:::pantalla
    C2 --> K
```

## Diagrama — Descargar reporte

```mermaid
sequenceDiagram
    participant U as Usuario
    participant R as Modal (analisis_escritorio.js)
    participant S as /analisis/?detalle=1
    participant L as CDN (cargadas al primer uso)
    U->>R: formato, secciones, orientación, nombre
    R->>R: vista previa (páginas / hojas / imágenes)
    U->>R: Descargar
    opt "Detalle de paros" marcado (PDF o Excel)
        R->>S: GET con los mismos filtros y excluir_*
        S-->>R: paros (fecha, hora, turno, área, equipo, falla, responsable, atendió, min, estatus, comentarios)
    end
    R->>L: jsPDF · SheetJS · JSZip · html2canvas-pro
    R-->>U: archivo + "Reporte descargado" (error: aviso y el modal sigue abierto)
```

## Notas

- **Ocultos:** se guardan en la URL con los `excluir_*` de siempre (falla, equipo, resp, tipo, atendio), así
  sobreviven a un cambio de filtro, a recargar y al cambio de idioma. Ocultar un **tipo** oculta las fallas de ese
  tipo. El atendió vacío viaja como "Sin quien atendio". Un oculto que no sale en el Período se conserva.
- **Pareto:** solo lo visible; en Minutos sin los de 0 min. "Dentro del 80 %" = el acumulado **antes** de sumarlo es
  < 80. El % más cercano al 80 % va en rojo (empate → el primero). Con más de 12 elementos la gráfica junta los
  menores en "Otros (n)"; la tabla siempre los muestra todos. Tipo de falla en Minutos suma los minutos de sus fallas
  (fallas sin tipo en el catálogo no cuentan).
- **Tendencia:** su propio año (no usa el Período; sí Área, Sub área, Turno, Estatus y ocultos). Semanas ISO; cada
  semana va al mes de su jueves. Promedio: año en curso ÷ semanas o meses transcurridos; año pasado ÷ todo el año;
  Años ÷ años mostrados. La etiqueta marca el Período elegido arriba o, si no aplica, el periodo actual.
- **Período:** igual que el Dashboard de paros (‹ › y números editables). "Últimos 30 días" es el valor por
  omisión; Estatus "Todos" manda `estatus=` vacío (sin el parámetro: Aceptados).
- **Reporte:** PDF tamaño carta, gráficas en JPEG y en tema claro; Excel con hojas Indicadores, Pareto, Tendencia,
  Detalle y Filtros (sin gráficas: SheetJS no las crea); Imagen = .zip con un PNG por gráfica (título y filtros
  dentro). El número de páginas de la vista previa es un estimado. Comentarios del paro solo en Excel.
- **Celular:** no cambia; usa el formulario y los paneles viejos, que en escritorio se ocultan (no se borran).

## Hallazgos de la revisión — rediseño de escritorio

| # | Gravedad | Qué pasaba | Corrección |
|---|---|---|---|
| 1 | Media | Cada casilla, agrupación o medida recargaba la página (unas 12 consultas cada vez). | ✅ Datos agrupados una vez; todo se recalcula en el navegador. |
| 2 | Baja | "Por número de semana" solo servía para el año actual. | ✅ `anio_semana` (clic en la tendencia de otro año). |
| 3 | Baja | El PDF pesaba 14 MB (gráficas en PNG). | ✅ JPEG: ~450 KB. |
| 4 | Baja | El nombre de las descargas usaba la fecha UTC (de noche, el día siguiente). | ✅ Fecha local. |
| 5 | Baja | Las etiquetas S1…S53 de la tendencia estaban corridas 52 px a la derecha. | ✅ Margen duplicado quitado. |
| 6 | Info | El tipo de cada falla se busca por **nombre** (es/en) en el catálogo de sus áreas: dos fallas con el mismo nombre y distinto tipo en áreas distintas toman uno de los dos. | ⏳ Así funcionaba antes; sin cambio. |
| 7 | Info | A 1280 px "Limpiar filtros" pasa a una segunda línea; a 1024 px las etiquetas largas del Pareto se parten. | ⏳ Aceptado por ahora. |
