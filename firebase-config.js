// ============================================================
//  CONFIGURACIÓN — pega aquí los datos de tu proyecto de Firebase
//  (Consola de Firebase → ⚙️ Configuración del proyecto → Tus apps → Web)
//
//  Mientras apiKey diga "PEGA_AQUI", la app funciona en MODO PRUEBA:
//  guarda todo solo en el navegador de ese dispositivo (sirve para probar).
// ============================================================

export const firebaseConfig = {
  apiKey: 'PEGA_AQUI',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};

// Los usuarios entran con un nombre corto (ej. "juan") y la app lo convierte
// en juan@<este dominio>. En Firebase creas el usuario como juan@cine-cadereyta.app
export const dominioUsuarios = 'cine-cadereyta.app';

export const nombreSucursal = 'Cinépolis Sendero Cadereyta';
