// Capa de datos. Dos modos con la misma interfaz:
//  - "nube": Firebase (Auth + Firestore con caché offline), compartido entre dispositivos.
//  - "local": localStorage, solo para probar en un dispositivo.
import { firebaseConfig, dominioUsuarios } from '../firebase-config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2';
const LOTE_MAX = 450; // Firestore permite 500 escrituras por lote

export const firebaseListo = Boolean(firebaseConfig?.apiKey && !/^PEGA/i.test(firebaseConfig.apiKey));

export function crearStore() {
  return firebaseListo ? crearStoreNube() : crearStoreLocal();
}

function base() {
  const datos = { productos: {}, lotes: [], stock: [], movimientos: [], importaciones: [], listo: false };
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
  const KEY = 'caducidades_cine_v1';
  const b = base();
  let db = {};
  try { db = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { db = {}; }
  for (const c of ['productos', 'lotes', 'stock', 'movimientos', 'importaciones']) db[c] ||= {};

  const refrescar = () => {
    b.datos.productos = Object.fromEntries(Object.entries(db.productos).map(([id, p]) => [id, { ...p, codigo: p.codigo || id }]));
    b.datos.lotes = Object.values(db.lotes).filter((l) => l.estado === 'activo');
    b.datos.stock = Object.values(db.stock);
    b.datos.movimientos = Object.values(db.movimientos).sort(porFechaDesc).slice(0, 400);
    b.datos.importaciones = Object.values(db.importaciones).sort(porFechaDesc).slice(0, 30);
    b.datos.listo = true;
    b.notificar();
  };

  const store = {
    modo: 'local',
    usuario: { email: 'local', nombre: 'Modo prueba' },
    datos: b.datos,
    suscribir: b.suscribir,
    onAuth(cb) { refrescar(); cb(store.usuario); },
    async login() {},
    async logout() {},
    async ejecutar(ops) {
      for (const o of ops) {
        const col = (db[o.col] ||= {});
        const data = limpio(o.data);
        if (o.op === 'set') col[o.id] = o.merge ? { ...(col[o.id] || {}), ...data, id: o.id } : { ...data, id: o.id };
        else if (o.op === 'update' && col[o.id]) Object.assign(col[o.id], data);
      }
      try {
        localStorage.setItem(KEY, JSON.stringify(db));
      } catch (e) {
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
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(`${FB}/firebase-app.js`),
    import(`${FB}/firebase-firestore.js`),
    import(`${FB}/firebase-auth.js`),
  ]);
  const app = initializeApp(firebaseConfig);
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
  };
  const dejar = () => { escuchas.forEach((u) => u()); escuchas = []; cargados.clear(); };

  const store = {
    modo: 'nube',
    usuario: null,
    datos: b.datos,
    suscribir: b.suscribir,
    onError: null,
    onAuth(cb) {
      au.onAuthStateChanged(auth, (u) => {
        if (u) {
          store.usuario = { email: u.email, nombre: u.displayName || u.email.split('@')[0], uid: u.uid };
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
      const email = u.includes('@') ? u : `${u}@${dominioUsuarios}`;
      await au.signInWithEmailAndPassword(auth, email, pass);
    },
    async logout() { await au.signOut(auth); },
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
      todo.catch(alError);
      // Sin internet, Firestore guarda en el dispositivo y sincroniza después:
      // no esperamos más de 3 s a la confirmación del servidor.
      const r = await Promise.race([todo.then(() => 'ok'), new Promise((res) => setTimeout(() => res('pendiente'), 3000))]);
      return { pendiente: r === 'pendiente' };
    },
  };
  return store;
}
