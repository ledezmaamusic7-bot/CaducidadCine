// Capa de datos. Dos modos con la misma interfaz:
//  - "nube": Firebase (Auth + Firestore con caché offline), compartido entre dispositivos.
//  - "local": localStorage, solo para probar en un dispositivo.
import * as cfg from './firebase-config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2';
const LOTE_MAX = 450; // Firestore permite 500 escrituras por lote
const COLECCIONES = ['productos', 'lotes', 'stock', 'movimientos', 'importaciones'];

export const config = {
  firebase: cfg.firebaseConfig,
  dominio: cfg.dominioUsuarios || 'cine-cadereyta.app',
  sucursal: cfg.nombreSucursal || '',
  encargados: (cfg.encargadosFijos || []).map((u) => String(u).trim().toLowerCase()),
};

/** Revisa firebase-config.js y devuelve un texto con el problema, o '' si está bien. */
export function problemaConfig() {
  const f = cfg.firebaseConfig;
  if (!f) return 'En firebase-config.js falta la línea "export const firebaseConfig = {". Revisa que diga export al principio.';
  if (/^PEGA/i.test(f.apiKey || '')) return '';
  const faltan = ['apiKey', 'authDomain', 'projectId', 'appId'].filter((k) => !f[k]);
  if (faltan.length) return `En firebase-config.js faltan estos datos: ${faltan.join(', ')}.`;
  return '';
}

export const modoPrueba = () => !cfg.firebaseConfig || /^PEGA/i.test(cfg.firebaseConfig.apiKey || '');

export function crearStore() {
  const p = problemaConfig();
  if (p) return Promise.reject(new Error(p));
  return modoPrueba() ? crearStoreLocal() : crearStoreNube();
}

const nombreDe = (email) => String(email || '').split('@')[0];
export const esEncargadoFijo = (email) => config.encargados.includes(nombreDe(email).toLowerCase());

function base() {
  const datos = { productos: {}, lotes: [], stock: [], movimientos: [], importaciones: [], usuarios: [], listo: false };
  const subs = new Set();
  let t = null;
  const notificar = () => {
    clearTimeout(t);
    t = setTimeout(() => subs.forEach((fn) => fn(datos)), 40);
  };
  const suscribir = (fn) => { subs.add(fn); return () => subs.delete(fn); };
  return { datos, notificar, suscribir };
}

const limpio = (o) => JSON.parse(JSON.stringify(o));
const porFechaDesc = (a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''));

// ------------------------------------------------------------ LOCAL
function crearStoreLocal() {
  const KEY = 'caducidades_cine_v2';
  const b = base();
  let db = {};
  try { db = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { db = {}; }
  for (const c of COLECCIONES) db[c] ||= {};

  const refrescar = () => {
    b.datos.productos = Object.fromEntries(Object.entries(db.productos).map(([id, p]) => [id, { ...p, codigo: p.codigo || id }]));
    b.datos.lotes = Object.values(db.lotes).filter((l) => l.estado === 'activo');
    b.datos.stock = Object.values(db.stock);
    b.datos.movimientos = Object.values(db.movimientos).sort(porFechaDesc).slice(0, 400);
    b.datos.importaciones = Object.values(db.importaciones).sort(porFechaDesc).slice(0, 30);
    b.datos.usuarios = [{ id: 'local', nombre: 'Modo prueba', rol: 'encargado' }];
    b.datos.listo = true;
    b.notificar();
  };

  const store = {
    modo: 'local',
    usuario: { email: 'local', nombre: 'Modo prueba', rol: 'encargado', uid: 'local' },
    datos: b.datos,
    suscribir: b.suscribir,
    onAuth(cb) { refrescar(); cb(store.usuario); },
    async login() {},
    async logout() {},
    async cambiarRol() {},
    async crearUsuario() { throw new Error('En modo prueba no se pueden crear usuarios.'); },
    async borrar(colecciones) {
      let n = 0;
      for (const c of colecciones) { n += Object.keys(db[c] || {}).length; db[c] = {}; }
      localStorage.setItem(KEY, JSON.stringify(db));
      refrescar();
      return n;
    },
    async ejecutar(ops) {
      for (const o of ops) {
        const col = (db[o.col] ||= {});
        const data = limpio(o.data);
        if (o.op === 'set') col[o.id] = o.merge ? { ...(col[o.id] || {}), ...data, id: o.id } : { ...data, id: o.id };
        else if (o.op === 'update' && col[o.id]) Object.assign(col[o.id], data);
      }
      try {
        localStorage.setItem(KEY, JSON.stringify(db));
      } catch {
        throw new Error('No hay espacio en este navegador para guardar más datos.');
      }
      refrescar();
      return { pendiente: false };
    },
  };
  return Promise.resolve(store);
}

// ------------------------------------------------------------ NUBE (Firebase)
async function crearStoreNube() {
  const [{ initializeApp, deleteApp }, fs, au] = await Promise.all([
    import(`${FB}/firebase-app.js`),
    import(`${FB}/firebase-firestore.js`),
    import(`${FB}/firebase-auth.js`),
  ]);
  const app = initializeApp(config.firebase);
  let db;
  try {
    db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
  } catch {
    db = fs.getFirestore(app);
  }
  const auth = au.getAuth(app);
  const b = base();
  let escuchas = [];
  const cargados = new Set();
  let avisarCambioUsuario = null;

  const docs = (snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  const marcar = (nombre) => { cargados.add(nombre); b.datos.listo = cargados.size >= 3; b.notificar(); };
  const alError = (e) => { console.error(e); store.onError?.(e); };

  const escuchar = () => {
    dejar();
    escuchas.push(fs.onSnapshot(fs.collection(db, 'productos'), (s) => {
      b.datos.productos = Object.fromEntries(docs(s).map((p) => [p.id, { ...p, codigo: p.codigo || p.id }]));
      marcar('productos');
    }, alError));
    escuchas.push(fs.onSnapshot(fs.query(fs.collection(db, 'lotes'), fs.where('estado', '==', 'activo')), (s) => {
      b.datos.lotes = docs(s);
      marcar('lotes');
    }, alError));
    escuchas.push(fs.onSnapshot(fs.collection(db, 'stock'), (s) => {
      b.datos.stock = docs(s);
      marcar('stock');
    }, alError));
    escuchas.push(fs.onSnapshot(fs.query(fs.collection(db, 'movimientos'), fs.orderBy('fecha', 'desc'), fs.limit(400)), (s) => {
      b.datos.movimientos = docs(s);
      b.notificar();
    }, alError));
    escuchas.push(fs.onSnapshot(fs.query(fs.collection(db, 'importaciones'), fs.orderBy('fecha', 'desc'), fs.limit(30)), (s) => {
      b.datos.importaciones = docs(s);
      b.notificar();
    }, alError));
    escuchas.push(fs.onSnapshot(fs.collection(db, 'usuarios'), (s) => {
      b.datos.usuarios = docs(s);
      const yo = b.datos.usuarios.find((u) => u.id === store.usuario?.uid);
      const rol = esEncargadoFijo(store.usuario?.email) ? 'encargado' : (yo?.rol || 'colaborador');
      if (store.usuario && rol !== store.usuario.rol) {
        store.usuario.rol = rol;
        avisarCambioUsuario?.(store.usuario);
      }
      b.notificar();
    }, alError));
  };
  const dejar = () => { escuchas.forEach((u) => u()); escuchas = []; cargados.clear(); };

  // Crea el perfil del usuario la primera vez que entra.
  async function asegurarPerfil(u) {
    const ref = fs.doc(db, 'usuarios', u.uid);
    const fijo = esEncargadoFijo(u.email);
    try {
      const snap = await fs.getDoc(ref);
      if (snap.exists()) return fijo ? 'encargado' : (snap.data().rol || 'colaborador');
      const rol = fijo ? 'encargado' : 'colaborador';
      await fs.setDoc(ref, { nombre: nombreDe(u.email), email: u.email, rol, creadoEn: new Date().toISOString() });
      return rol;
    } catch (e) {
      console.warn('perfil', e);
      return fijo ? 'encargado' : 'colaborador';
    }
  }

  const store = {
    modo: 'nube',
    usuario: null,
    datos: b.datos,
    suscribir: b.suscribir,
    onError: null,
    onAuth(cb) {
      avisarCambioUsuario = cb;
      au.onAuthStateChanged(auth, async (u) => {
        if (u) {
          const rol = await asegurarPerfil(u);
          store.usuario = { email: u.email, nombre: u.displayName || nombreDe(u.email), uid: u.uid, rol };
          escuchar();
        } else {
          store.usuario = null;
          dejar();
        }
        cb(store.usuario);
      });
    },
    async login(usuario, pass) {
      const u = usuario.trim().toLowerCase();
      const email = u.includes('@') ? u : `${u}@${config.dominio}`;
      await au.signInWithEmailAndPassword(auth, email, pass);
    },
    async logout() { await au.signOut(auth); },
    async cambiarRol(uid, rol) {
      await fs.updateDoc(fs.doc(db, 'usuarios', uid), { rol });
    },
    // Crea una cuenta nueva sin cerrar la sesión del encargado (usa una segunda conexión temporal).
    async crearUsuario(nombre, pass, rol) {
      if (!navigator.onLine) throw new Error('Necesitas internet para agregar personas.');
      const n = String(nombre).trim().toLowerCase();
      const email = `${n}@${config.dominio}`;
      const temporal = initializeApp(config.firebase, `alta-${Date.now()}`);
      const authTemporal = au.getAuth(temporal);
      try {
        const cred = await au.createUserWithEmailAndPassword(authTemporal, email, pass);
        await fs.setDoc(fs.doc(db, 'usuarios', cred.user.uid), {
          nombre: n, email, rol, creadoEn: new Date().toISOString(), creadoPor: store.usuario?.nombre || '',
        });
        await au.signOut(authTemporal);
      } catch (e) {
        const c = e.code || '';
        if (c.includes('email-already-in-use')) throw new Error(`Ya existe una persona con el usuario “${n}”.`);
        if (c.includes('weak-password')) throw new Error('La contraseña debe tener al menos 6 caracteres.');
        if (c.includes('invalid-email')) throw new Error('El nombre de usuario solo puede llevar letras, números, punto o guion.');
        throw e;
      } finally {
        deleteApp(temporal).catch(() => {});
      }
    },
    // Borra TODOS los documentos de las colecciones indicadas (para todos los usuarios).
    async borrar(colecciones) {
      if (!navigator.onLine) throw new Error('Necesitas internet para borrar los datos.');
      let n = 0;
      for (const c of colecciones) {
        for (;;) {
          const snap = await fs.getDocs(fs.query(fs.collection(db, c), fs.limit(LOTE_MAX)));
          if (snap.empty) break;
          const batch = fs.writeBatch(db);
          snap.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          n += snap.size;
        }
      }
      return n;
    },
    async ejecutar(ops) {
      const commits = [];
      for (let i = 0; i < ops.length; i += LOTE_MAX) {
        const batch = fs.writeBatch(db);
        for (const o of ops.slice(i, i + LOTE_MAX)) {
          const ref = fs.doc(db, o.col, o.id);
          if (o.op === 'set') batch.set(ref, limpio(o.data), o.merge ? { merge: true } : {});
          else batch.update(ref, limpio(o.data));
        }
        commits.push(batch.commit());
      }
      const todo = Promise.all(commits);
      // Sin internet, Firestore guarda en el dispositivo y sincroniza después:
      // no esperamos más de 3 s a la confirmación del servidor.
      const r = await Promise.race([
        todo.then(() => 'ok'),
        new Promise((res) => setTimeout(() => res(navigator.onLine ? 'espera' : 'pendiente'), 3000)),
      ]);
      if (r === 'espera') {
        // Con internet, un rechazo (p. ej. sin permiso) se muestra en cuanto llegue.
        todo.catch(alError);
        return { pendiente: true };
      }
      if (r === 'pendiente') todo.catch(alError);
      return { pendiente: r === 'pendiente' };
    },
  };
  return store;
}
