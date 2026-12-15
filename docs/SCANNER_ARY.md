# Scanner Tickets y Vales (Astro / piloto interno)

El módulo está en **este mismo repositorio**: src/pages/scanner.astro, public/scanner-ui.js y server/ary-scanner.mjs. No requiere otro proyecto. El sitio Astro actual se compila estático y publica en IIS; no se modifica el proxy de facturación ni se expone el archivo de comprobantes en Internet. El módulo se sirve en 127.0.0.1:8787 desde el equipo autorizado y no se añade a la navegación pública.

## Windows
1. En la copia de Ary-web-astro: npm ci, npm run build.
2. Configurar las variables de usuario de Windows ARY_SCANNER_KEY (clave larga de al menos 16 caracteres) y ARY_SCANNER_ROOT (carpeta privada fuera de IIS/repo, por ejemplo C:/ARYDatos/Scanner). Si no se configura carpeta, el BAT usa LocalAppData/ARY/Scanner. Limitar los permisos NTFS a la cuenta operadora. No compartir clave ni subirla a Git.
3. Instalar Tesseract con español y Poppler/pdftoppm. Añadir a PATH o definir ARY_TESSERACT y ARY_PDFTOPPM con las rutas absolutas. Opcional ARY_OCR_LANG=spa.
4. Abrir una nueva consola de Windows, ejecutar INICIAR_SCANNER_ARY.bat y visitar http://127.0.0.1:8787/scanner/. Mantener la consola abierta.
5. Escanear con Canon IJ Scan Utility (300 dpi) y seleccionar PDF, PNG o JPG. Aún no se controla el escáner por TWAIN desde el botón.

## Polaris
No se dispone del esquema de ventas ni de una sesión SQL verificada. El módulo admite una conexión ODBC de solo lectura configurada por ARY, sin cambiar Polaris: ARY_POLARIS_ODBC (cadena de conexión, no guardarla en Git), ARY_POLARIS_QUERY (consulta SELECT con dos marcadores posicionales ? en orden folio, estación). Debe devolver exactamente una fila con alias folio, estacion, cliente, fecha (yyyy-MM-dd o fecha SQL) e importe. Usa una cuenta SQL que solo tenga SELECT sobre vistas autorizadas. El script PowerShell enlaza los parámetros. Si no hay coincidencia única o no se configuró la consulta, el documento queda Pendiente y permite corrección/revalidación. Validado significa coincidencia de ticket, no validación de vale en su sistema de origen.

## Alcance
- Tres tipos de escaneo, clasificación física por tipo/cliente/estación/año/mes/fecha/folio, original guardado aparte, PDF convertido por página, OCR de folio, bitácora, filtros, vista de imagen real, relación por datos de ticket, deduplicación por contenido, historial de clasificación.
- Máximo 25 MB por archivo y 50 páginas por PDF; no separa varios tickets en una página. No hay acceso remoto, usuarios individuales ni auditoría por operador todavía; clave local compartida únicamente por el operador autorizado. Para uso multiestación falta autenticación corporativa, permisos por estación, almacenamiento central, HTTPS interno y pruebas de concurrencia. No publicar el puerto 8787.
- Respalda la carpeta de datos completa, nunca solo la carpeta de imágenes. Los datos no se guardan en Git. Usar documentos de confianza y herramientas PDF/OCR actualizadas.
- Verificar en el equipo real: escaneo, PDF, OCR, permisos de carpeta, duplicados, cambios de carpeta, descarga, consulta positiva y negativa en Polaris.
