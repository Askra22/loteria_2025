# Mis décimos — Navidad 2026

Dashboard personal para consultar las participaciones del Sorteo Extraordinario del 22/12/2026.

## Local

Requiere Node.js 22 o superior. No usa dependencias externas.

```sh
npm test
npm start
```

Abre http://localhost:3000 para registrar tus números.

## Despliegue en Vercel

Importa el repositorio y selecciona la rama `develop/2026` como rama de producción, o despliega una vista previa de esa rama. La configuración de `vercel.json` genera los recursos estáticos y publica la función `/api/check` en el mismo dominio. No necesita secretos ni claves.

GitHub Pages solo sirve archivos estáticos y no ejecuta la API. Si se usa Pages, necesitaría un backend independiente.

Los números e importes se guardan en localStorage del navegador, no en el código público. Para usar las mismas participaciones en otro dispositivo, usa «Copiar enlace con mis números» (el fragmento del enlace contiene los datos, compártelo en privado) o Exportar / Importar. Estos métodos transfieren participaciones, no anotaciones manuales.

## Fuentes y limitaciones

- El País es una fuente periodística: cada cero es provisional hasta que la API informa de una lista final; el estado no válido o un error se muestra como desconocido.
- No se emplean proxies públicos para saltar CORS. La API puede fallar o no estar actualizada durante el sorteo.
- El comprobador oficial de SELAE está enlazado y los premios pueden anotarse manualmente en ese caso. Una anotación manual no equivale a verificación automática.
- Los importes se muestran en bruto. El listado oficial de SELAE es la referencia para el cobro.
- La caché del servidor es en memoria; en un despliegue serverless puede reiniciarse. El navegador conserva el último resultado válido.
- Imagen de fondo original generada para este proyecto.
