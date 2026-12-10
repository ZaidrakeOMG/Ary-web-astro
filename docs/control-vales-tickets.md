# Control de Vales y Tickets — ARY (borrador)
 
Ruta de la interfaz: `/interno/vales/`. Rama de revisión; **no publicar en IIS ni agregar al menú público** hasta completar los controles de acceso, API, integración de scanner y pruebas. El frontend no inventa datos y queda oculto si el servidor no confirma autorización. No hay almacenamiento local de comprobantes ni claves de Supabase en el navegador.
 
## Flujo de trabajo
 
- El operador escribe el nombre o número de cliente. Selecciona una de las siete estaciones existentes y la fecha documental.
- Importa las imágenes a color o PDF del vale y ticket; captura el folio del ticket y opcionalmente el del vale. Se permite más de un archivo por comprobante. Una imagen que contenga varios pares debe separarse antes del registro. El recorte automático, OCR, detección de color y captura directa USB todavía no están implementados.
- El servidor confirma el registro persistente antes de incrementar el contador. Se conserva cliente, estación y fecha al continuar. Cada nuevo comprobante recibe una clave de idempotencia distinta.
- Archivo / Bitácoras: folio, cliente, estación, desde y hasta (inclusive). Los filtros se combinan. Paginación de 50. Movimientos: fecha/hora, usuario, acción y folio.
 
## API pendiente (misma procedencia, no pública)
 
Todas las rutas requieren sesión de empleado ARY, permisos documentales por estación y autorización por objeto. No confiar en campos enviados por el navegador como identidad, permisos, rutas o nombres de almacenamiento. HTTPS, cookie Secure/HttpOnly/SameSite, controles CSRF, no-store, límites y validación del lado servidor. La comprobación de sesión del frontend es solo UX, no un control de acceso.
 
- GET /api/control-documental/session -> {authorized:true,csrf:string}; 401/403 en caso contrario.
- POST /api/control-documental/documents: multipart client, station, date (YYYY-MM-DD), folio, voucher, request_id (UUID), files (1-10). Límite 25 MiB total; comprobar firmas de PDF/JPEG/PNG y archivos maliciosos. Exigir X-CSRF-Token y Origin permitido. Respuesta {id:string,committed:true} solo tras confirmar metadatos, archivos y auditoría. Reintentos de request_id con mismo contenido devuelven mismo resultado; con otro contenido 409. Folio duplicado por estación/fecha según regla validada con ARY; no asumir unicidad global.
- GET /api/control-documental/documents?folio=&client=&station=&from=&to=&cursor=&limit=50 -> {items:[{id,client,station,date,folio,files:[{id,name}]}],next_cursor:null|string}. Filtros parametrizados; cursor estable y ligado al usuario/filtros. 
- GET /api/control-documental/documents/:id/files/:fileId -> verificar acceso al documento y archivo, registrar consulta/descarga, responder con contenido seguro (PDF como attachment), nosniff, no-store. Nunca aceptar una ruta de almacenamiento arbitraria.
- GET /api/control-documental/audit?folio=&from=&to=&cursor=&limit=50 -> {items:[{created_at,user,action,folio}],next_cursor:null|string}. Auditoría de solo lectura, permisos específicos.
 
## Modelo a implementar en Supabase (no aplicado)
 
Tablas aisladas: ary_document_clients (id, nombre normalizado, nombre visible), ary_document_records (id UUID, client_id, station_id, document_date, ticket_folio, voucher_folio, created_by, created_at, request_id, status), ary_document_files (id, record_id, storage_key, mime, sha256, size, original_name), ary_document_audit (id, record_id, actor_id, event, occurred_at, metadata mínima). Resolver cliente escrito mediante normalización y revisión de coincidencias; no modificar catálogo existente sin autorización. La estructura exacta y reglas de permisos dependen del proyecto Supabase real.
 
Bucket privado exclusivo. Ruta canónica construida en backend: clientes/{client_uuid}/{yyyy}/{mm}/{station_id}/{yyyy-mm-dd}/{record_uuid}/{file_uuid}.{ext}. Usar nombres de cliente únicamente en la interfaz. RLS activada y privilegios mínimos; no conceder acceso a anon ni a usuarios ajenos al módulo. La identidad de usuario debe obtenerse de la sesión verificada, no del formulario. Mantener auditoría inmutable; almacenar metadatos y archivos con reconciliación de fallos parciales. Nunca colocar una service_role o secret key en código web. No guardar documentos reales en GitHub.
 
## Escáner Canon LiDE 300
 
Primera prueba: instalar controlador Canon, digitalizar a color a 300 DPI con IJ Scan Utility o Windows Scan, importar archivos. Probar vales de los colores reales y tickets térmicos. No superponer piezas. La integración directa requiere un agente local Windows con WIA/TWAIN, autenticación de la comunicación y lista de orígenes permitidos; probar el equipo físico. Implementar detección/recorte, orientación, asociación ticket-vale y OCR con revisión humana antes de habilitar automatización.
 
## Antes de desplegar
 
1. Confirmar si el destino es este repositorio Astro (sitio corporativo estático IIS) o el sistema interno separado Sistema-Ary-. Confirmar proyecto Supabase y autenticación de empleados. No aplicar cambios en BD por inferencia.
2. Implementar API privada, permisos, bucket y auditoría. Configurar IIS para el proxy nuevo sin modificar el de facturación. Proteger la ruta interna con autenticación del servidor; noindex no equivale a seguridad.
3. Ejecutar npm ci, npm run check, npm run build, npm run test:integrity; verificar que el módulo interno no se publique ni aparezca en sitemap/menús públicos hasta autorización. Adaptar el control de rutas del build si procede.
4. Probar autorización (anon y empleado sin permiso), filtros combinados, rangos, paginación, registro duplicado, fallo de red, reintento idempotente, archivos no válidos, descarga ajena, auditoría y escáner físico. Probar el portal de facturación sin emitir documentos reales.
5. Tras revisión, integrar en el sistema interno y publicar por el procedimiento IIS del repositorio. No hay despliegue automático a IIS desde este commit.


## Laboratorio local — actualización del 10 de diciembre de 2026

La rama incorpora un explorador de carpetas (cliente, año, mes, estación, día, folio) con cuadrícula/lista, navegación, búsqueda sobre elementos cargados, conteos y descarga. El endpoint GET /api/control-documental/folders acepta parámetros path repetidos, cursor y limit. Devuelve {items:[{key,label,count,document?}],next_cursor}. Las claves se resuelven en el servidor; no son rutas de disco enviadas por el operador.

El laboratorio Windows usa Flask y SQLite aislados, no Supabase. Guarda archivos por cliente/año/mes/estación/día/UUID en %LOCALAPPDATA%\ARY-Lab-Documentos (fuera del sitio). No cargar documentos reales ni exponer el servicio a la red. Se limita a 1000 registros. El acceso es un código aleatorio impreso al iniciar, solo en 127.0.0.1; no sustituye autenticación corporativa. Los registros de auditoría identifican al operador de laboratorio, no a empleados reales. Validación de firmas básica, no análisis antimalware. Descarga de archivos individual, no ZIP ni previsualización de PDF integrada todavía.

### Preparar una copia de pruebas en Windows (CMD)

No ejecutar en la carpeta de IIS. Usar una copia nueva y separada del repositorio.

    git clone --branch feat/control-vales-tickets https://github.com/ZaidrakeOMG/Ary-web-astro.git ARY-Documentos-Lab
    cd ARY-Documentos-Lab
    npm ci
    npm run build
    py -m venv .venv
    .venv\Scripts\python.exe -m pip install -r tools/control_documental_lab_requirements.txt
    .venv\Scripts\python.exe tools\control_documental_lab.py

Abrir http://127.0.0.1:8765 en la misma PC e introducir el código impreso en la consola. Si el repositorio ya está clonado para pruebas, actualizar esa rama con git pull --ff-only. No publicar esta rama en IIS.

### Al conectar el Canon LiDE 300

1. Instalar los controladores oficiales de Canon para Windows y comprobar un escaneo a color en IJ Scan Utility. Elegir 300 DPI si el diálogo lo permite.
2. Conectar USB; iniciar el laboratorio desde una sesión interactiva de Windows, no como servicio de sistema.
3. Elegir cliente ficticio, estación y fecha. Pulsar Escanear con Canon / WIA. Seleccionar el escáner y configuración de color/resolución en el diálogo de Windows. Si falla, importar el JPG/PDF de IJ Scan Utility.
4. Colocar vale y ticket sin superposición. Capturar el folio a mano; asociar archivos y registrar. Continuar escaneando con el mismo contexto.
5. Consultar el folio en Bitácoras, explorar carpetas, descargar, comprobar Movimientos y reiniciar el laboratorio para comprobar persistencia.
6. Probar ticket girado, varios colores, cancelación de diálogo, USB desconectado, duplicado y reintento. Todavía no hay separación automática de múltiples pares, OCR, rotación automática ni confirmación de funcionamiento físico. No guardar varios folios distintos en una sola captura.

No se ha instalado ni ejecutado el software en la PC del operador desde GitHub. La integración final requiere identificar proyecto y autorización de Supabase, usuarios reales, políticas RLS y almacenamiento privado, validar rutas/estaciones, realizar pruebas de hardware y publicar posteriormente por el procedimiento del sistema interno.
