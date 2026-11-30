# Caducidades Cine (PWA)

App web instalable (PC y celular) para controlar caducidades y **PEPS** en Almacén, Spyral y Punto de venta (Dulcería). Lee el PDF **Historical – Stock Variance Report** de Vista.

## Cómo funciona

1. **Importar** el PDF de Vista. La app actualiza la existencia por ubicación, mueve los lotes según los traspasos (los más viejos primero) y descuenta por PEPS lo que ya salió.
2. **Registrar** las fechas de lo que Vista marca y todavía no tiene fecha (pestaña *Registrar → Pendientes de fecha*). Basta con tocar un pendiente y poner la fecha.
3. **Inicio** muestra el semáforo: vencido / vence en ≤3 días / en alerta / en tiempo, y qué lote usar primero.
4. Desde cada lote: *Usar*, *Merma* (con costo), *Mover*, *Corregir* y *Marcar abierto* (si el producto tiene "vida ya abierto").
5. **Historial**: movimientos, merma del mes en $ y exportación a Excel (CSV).

> Sin configurar Firebase, la app corre en **modo prueba** y guarda solo en ese navegador. Sirve para probarla, no para el equipo.

## Configurar Firebase (una sola vez, ~10 min)

1. Entra a <https://console.firebase.google.com> → **Agregar proyecto** (puedes desactivar Analytics).
2. **Authentication** → *Comenzar* → *Correo electrónico/contraseña* → **Habilitar**.
3. **Authentication → Usuarios → Agregar usuario**, uno por persona:
   - Correo: `juan@cine-cadereyta.app` (el dominio no tiene que existir; es el de `dominioUsuarios` en `firebase-config.js`).
   - En la app, Juan entra solo con `juan` y su contraseña.
4. **Firestore Database** → *Crear base de datos* → modo **producción** → región `nam5` o `us-central`.
5. **Firestore → Reglas**: pega el contenido de `firestore.rules` y **Publicar**.
6. **⚙️ Configuración del proyecto → Tus apps → Web (`</>`)** → registra la app → copia el objeto `firebaseConfig` y pégalo en `firebase-config.js`.
7. **Authentication → Configuración → Dominios autorizados**: agrega tu dominio de Netlify (ej. `caducidades-cine.netlify.app`).

## Publicar en Netlify

Es un sitio estático, no lleva build:

1. Sube esta carpeta a un repositorio de GitHub.
2. Netlify → *Add new site → Import from Git* → elige el repo.
3. Build command: *(vacío)* · Publish directory: `.` (la raíz).
4. Abre el sitio en el celular → menú del navegador → **Agregar a pantalla de inicio / Instalar app**.

Cada vez que subas cambios, sube también el número de `VERSION` en `sw.js` para que los celulares tomen la versión nueva.

## Notas

- **Sin internet**: la app abre y deja registrar; Firestore guarda en el dispositivo y sincroniza al volver la señal. Importar el PDF necesita internet la primera vez (descarga el lector de PDF).
- **Productos que no caducan** (vasos, charolas, canastas, tapas, tarjetas, jarciería, promos) quedan desactivados al importar. Se cambian en *Productos*.
- **Días de alerta**: 7 para perecederos (leche, queso, salchicha, pan, bases), 30 para lo demás. Editable por producto.
- **Presentación** (en *Productos*): por ejemplo, "caja = 48 PZA", para capturar en cajas en lugar de unidades sueltas.
- **Importar el mismo periodo dos veces**: la app lo detecta y desactiva los traspasos para no moverlos doble.
- Productos que ya no aparecen en una ubicación del reporte se toman como agotados (se puede desactivar al importar).

## Estructura

```
index.html            interfaz
css/styles.css        estilos
js/app.js             pantallas y eventos
js/logic.js           semáforo, PEPS, conciliación con Vista (sin dependencias)
js/parser.js          lector del reporte Stock Variance de Vista
js/pdfreader.js       extrae texto del PDF (pdf.js desde CDN)
js/db.js              Firebase (nube) o localStorage (modo prueba)
firebase-config.js    TUS datos de Firebase
firestore.rules       reglas de seguridad
sw.js, manifest       PWA (instalable y offline)
```

Colecciones en Firestore: `productos` (id = código Vista), `lotes`, `stock` (último saldo por ubicación), `movimientos`, `importaciones`.
