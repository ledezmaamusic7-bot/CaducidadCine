// ============================================================
//  CONFIGURACIÓN DE LA APP
//  Los datos de Firebase salen de: Consola de Firebase →
//  ⚙️ Configuración del proyecto → Tus apps → Web.
//
//  Mientras apiKey diga "PEGA_AQUI", la app funciona en MODO PRUEBA:
//  guarda todo solo en el navegador de ese dispositivo.
//
//  IMPORTANTE: cada línea "export const" debe conservar la palabra export.
// ============================================================

export const firebaseConfig = {
  apiKey: 'AIzaSyCHDmsSlH2s2gDX7-q-UOI6ZqIkOUsTnic',
  authDomain: 'caducidadcine.firebaseapp.com',
  projectId: 'caducidadcine',
  storageBucket: 'caducidadcine.firebasestorage.app',
  messagingSenderId: '946148668793',
  appId: '1:946148668793:web:483bd7f5961caf43d92ba8',
};

// Los usuarios entran con un nombre corto (ej. "juan"). En Firebase se crean
// como juan@cine-cadereyta.app
export const dominioUsuarios = 'cine-cadereyta.app';

export const nombreSucursal = 'Cinépolis Sendero Cadereyta';

// Usuarios que siempre son encargados (pueden importar, configurar y borrar).
// Debe coincidir con la lista de firestore.rules.
export const encargadosFijos = ['chawa'];
