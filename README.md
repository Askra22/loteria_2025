# Mis décimos — Navidad 2026

Dashboard personal para consultar las participaciones del Sorteo Extraordinario del 22/12/2026. Requiere Node.js 22+ para las pruebas y el servidor local; el dashboard publicado no necesita Node ni dependencias.

## Prueba local

```sh
git checkout develop/2026
git pull
npm test
npm start
```

Abre http://localhost:3000 (el mismo origen de la versión anterior conserva las participaciones). Pulsa **Simular**, avanza hasta el final y sal de la simulación. Comprueba los premios ficticios, importes proporcionales, filtros, avisos y que los números e importes reales permanecen intactos. «Actualizar» fuerza una consulta real.

## Despliegue recomendado: GitHub Pages

El navegador lee directamente los JSON públicos, por lo que Pages ya no necesita un backend propio.

1. En GitHub, abre el repositorio y entra en **Settings → Pages**.
2. En **Build and deployment**, elige **Deploy from a branch**, rama **develop/2026** y carpeta **/(root)**; guarda.
3. Tras el despliegue, abre https://askra22.github.io/loteria_2025/ (o el enlace mostrado por GitHub).
4. Comprueba que se muestra «fuente preparada» antes del inicio y que la consulta no da un error de red. Verifica también en el móvil.
5. Exporta tus participaciones desde localhost e impórtalas en la URL publicada o copia el enlace con tus números **desde la URL publicada**. El almacenamiento local de localhost no se comparte con Pages ni entre dispositivos.

El fondo y los módulos usan rutas relativas. No hay que ejecutar un servidor, instalar dependencias en Pages, poner secretos ni programar Actions propios. La consulta de la fuente está programada por su autor.

## Auditoría de fuentes y fiabilidad

- **Principal:** [NumerosLoteriaNavidad de Pablo Clemente](https://github.com/pclemente/NumerosLoteriaNavidad), JSON derivados de información de RTVE. Su publicación automática está configurada para consultar RTVE cada cinco minutos durante el sorteo. GitHub Actions, la publicación y las cachés pueden introducir retrasos adicionales. La aplicación comprueba cada minuto mientras está visible. Hay dos direcciones del mismo productor (GitHub Raw y su dominio), no dos fuentes independientes.
- Antes del sorteo se consulta únicamente `LoteriaNavidadCurrentStatus.json`. El estado configurado para **2026** está publicado; los otros tres archivos pueden contener todavía 2025. Nunca se tratan como resultados de 2026. Para aceptar datos nuevos se verifica el año y estado de los cuatro JSON, timestamp, resumen sin duplicados, importes y correspondencia del resumen con la lista de premios.
- El listado devuelve euros por serie; se divide entre diez para obtener el premio bruto por décimo y se prorratea según el importe efectivamente jugado (no el sobreprecio de una participación).
- Estados 0 (pendiente), 1 (provisional), 2 (resultados publicados, pendientes de verificar), 3 (lista oficial disponible) y 4 (contrastados por el productor). El productor no automatiza 3 ni 4. Un número ausente durante la publicación es cero **provisional**; si falla la fuente sin datos anteriores queda desconocido. La aplicación conserva los últimos resultados válidos e indica cuándo no se han actualizado.
- **No oficial:** RTVE y los JSON de terceros no constituyen una fuente oficial de cobro. El enlace a [SELAE](https://www.loteriasyapuestas.es/es/navidad/comprobar) y las anotaciones manuales sirven para contrastar. La API de SELAE no se ha podido validar como API pública accesible. No se utilizan proxies ni se intenta evadir restricciones.
- **Respaldo local:** `server.mjs` sirve el dashboard y `/api/check`; primero prueba los JSON y, si no hay datos, el adaptador antiguo de El País. El País respondió con error en las comprobaciones previas al sorteo; no se garantiza que esté operativo. Pages no ejecuta este servidor. Vercel sigue siendo una opción secundaria con `vercel.json` si se necesitase una API propia, no es un requisito.
- Los premios principales y sus derivados (aproximaciones, centenas, terminaciones y reintegro) se calculan sobre el programa de Navidad 2026. No se inventan pedreas ni se asegura un importe final a partir de principales anotados: el cálculo es un mínimo provisional. Se indica si una anotación manual discrepa del resumen automático. Todos los premios son brutos.
- **Validación pendiente:** la fuente está preparada y su estado de 2026 se ha comprobado en el repositorio, pero la publicación real de 2026 solo puede validarse a partir del sorteo. Antes de publicar, probar la consulta directa desde el navegador y después desde Pages; no se presupone que el origen remoto funcione siempre.

## Privacidad y funcionamiento

Los números e importes se guardan en localStorage (misma clave que la versión anterior), no en el código público. Los números no se envían a la fuente JSON principal: se consulta el listado global. Con el respaldo Node se envían únicamente los números al propio servidor y eventualmente a El País. El enlace privado incluye las participaciones en su fragmento; no compartir públicamente. Exportar / Importar y el enlace transfieren participaciones, no anotaciones manuales. Las simulaciones no guardan resultados reales. El sonido es optativo, se activa por interacción.

Imagen de fondo original generada para este proyecto.
