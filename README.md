# Caducidades Cine (versión 3)

App web instalable (PC y celular) para controlar caducidades y **PEPS** en la dulcería de Cinépolis Sendero Cadereyta: Almacén, Spyral y Punto de venta. Lee el PDF **Historical – Stock Variance Report** de Vista.

## Qué hace

1. **Importar** (solo encargados): sube el PDF de Vista. La app actualiza la existencia por ubicación, mueve los lotes según los traspasos (los más viejos primero) y descuenta por PEPS lo que ya salió.
2. **Registrar**: captura las fechas de lo que Vista marca y aún no tiene fecha (*Pendientes de fecha*). El botón 📷 escanea el código de barras del producto.
3. **Inicio**: semáforo (vencido, vence en ≤3 días, en alerta, en tiempo) y qué lote usar primero. Al abrir la app cada día aparece el **Resumen de hoy**, que se puede mandar por WhatsApp.
4. **Cada lote**: Usar, Merma (con costo), Mover, Marcar abierto, Corregir e **Imprimir etiqueta** (caducidad o apertura; hoja carta o etiquetadora de 5 × 3 cm).
5. **Historial**: movimientos, merma del mes en $, Excel. Los encargados ven el **Equipo** (cambiar roles) y el botón *Empezar de cero*.

## Roles

| Rol | Puede |
|---|---|
| Colaborador | Registrar fechas, usar, mover, dar merma, imprimir etiquetas, ligar códigos de barras |
| Encargado | Todo lo anterior + importar el PDF, configurar productos, agregar personas, cambiar roles o quitar acceso, y borrar datos |

Las personas se agregan desde la app (Historial → Equipo → Agregar persona) con una contraseña temporal; al entrar la primera vez, la app les pide poner una propia. Si alguien la olvida, un encargado toca "Restablecer contraseña" y se repite el proceso (por dentro se crea una cuenta nueva y la anterior queda sin acceso; la colección `cuentas` guarda qué cuenta usa cada usuario). Quien se cree directo en Firebase entra como colaborador. Los encargados fijos están en `firebase-config.js` (`encargadosFijos`) **y** en `firestore.rules` (deben coincidir).

## Códigos de barras

Los códigos de Vista no son los del empaque. La primera vez que escaneas un producto, la app pregunta cuál es y lo recuerda. Funciona en Android y en iPhone (Safari) desde la app publicada (https).

## Archivos

Todos van sueltos en la raíz del repositorio (sin carpetas):

| Archivo | Para qué |
|---|---|
| `index.html`, `styles.css` | Interfaz |
| `app.js` | Pantallas y eventos |
| `logic.js` | Semáforo, PEPS, conciliación con Vista |
| `parser.js`, `pdfreader.js` | Lector del PDF de Vista |
| `db.js` | Firebase (nube) o modo prueba (solo este navegador) |
| `escaner.js` | Escáner de código de barras |
| `etiquetas.js` | Impresión de etiquetas |
| `firebase-config.js` | Datos de Firebase, sucursal y encargados |
| `firestore.rules` | Reglas de seguridad (se pegan en Firebase → Firestore → Reglas) |
| `sw.js`, `manifest.webmanifest`, íconos | App instalable y sin internet |

Si `firebase-config.js` tiene un error, la app lo dice en pantalla en lugar de quedar en blanco.

## Publicación

Netlify publica solo cada cambio en `main` (sin build, carpeta `.`). Cada vez que se cambie la app hay que subir el número de `VERSION` en `sw.js` para que los celulares tomen la versión nueva.

Colecciones en Firestore: `productos`, `lotes`, `stock`, `movimientos`, `importaciones`, `usuarios`.
