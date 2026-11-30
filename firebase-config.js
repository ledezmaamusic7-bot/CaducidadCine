// ============================================================
//  CONFIGURACIÓN — pega aquí los datos de tu proyecto de Firebase
//  (Consola de Firebase → ⚙️ Configuración del proyecto → Tus apps → Web)
//
//  Mientras apiKey diga "PEGA_AQUI", la app funciona en MODO PRUEBA:
//  guarda todo solo en el navegador de ese dispositivo (sirve para probar).
// ============================================================

// For Firebase JS SDK v7.20.0 and later, measurementId is optional
export const firebaseConfig = {
  apiKey: "AIzaSyA4lJUVkUGuzy3ZPkqTWvEDgqLf6TUdsgk",
  authDomain: "caducidadescine.firebaseapp.com",
  projectId: "caducidadescine",
  storageBucket: "caducidadescine.firebasestorage.app",
  messagingSenderId: "615407345090",
  appId: "1:615407345090:web:f64a56b7ed595c4fb24a5b",
  measurementId: "G-4K4DL78RQ1"
};

// Los usuarios entran con un nombre corto (ej. "juan") y la app lo convierte
// en juan@<este dominio>. En Firebase creas el usuario como juan@cine-cadereyta.app
export const dominioUsuarios = 'cine-cadereyta.app';

export const nombreSucursal = 'Cinépolis Sendero Cadereyta';
