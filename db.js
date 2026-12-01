/*
 * db.js — Almacenamiento local con IndexedDB (TicketeoMex).
 * Se usa desde la página Y desde el service worker (importScripts),
 * por eso es un script clásico que expone `DespensaDB` en el ámbito global.
 *
 * - Cada usuario tiene su PROPIA base de datos: "despensa-db-<id del usuario>".
 *   Así, si dos personas usan el mismo celular, sus gastos nunca se mezclan.
 * - La sesión (token + datos del usuario) se guarda en "despensa-meta" para que
 *   el service worker también pueda sincronizar en segundo plano.
 *
 * Cada gasto: { id, descripcion, monto, categoria, tienda, fecha, foto?, actualizado, pendiente, eliminado? }
 */
(function (global) {
  'use strict';

  const DB_VERSION = 3;
  const STORE = 'gastos';
  const TICKETS = 'tickets';   // { id, foto, tienda, fecha, total } — un ticket puede tener varios gastos
  const PRESUPUESTOS = 'presupuestos'; // { mes: 'AAAA-MM', monto, actualizado, pendiente }
  const META_NOMBRE = 'despensa-meta';

  let nombreDB = null;
  let conexion = null;
  let conexionMeta = null;

  function comoPromesa(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function alTerminar(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  /* ---------- Sesión ---------- */

  function abrirMeta() {
    if (conexionMeta) return conexionMeta;
    conexionMeta = new Promise((resolve, reject) => {
      const req = indexedDB.open(META_NOMBRE, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { conexionMeta = null; reject(req.error); };
    });
    return conexionMeta;
  }

  async function leerSesion() {
    const db = await abrirMeta();
    return (await comoPromesa(db.transaction('kv').objectStore('kv').get('sesion'))) || null;
  }

  async function guardarSesion(sesion) {
    const db = await abrirMeta();
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(sesion, 'sesion');
    await alTerminar(tx);
  }

  async function borrarSesion() {
    const db = await abrirMeta();
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').delete('sesion');
    await alTerminar(tx);
  }

  /* ---------- Base de datos del usuario ---------- */

  function cerrarConexion() {
    if (conexion) conexion.then((db) => db.close()).catch(() => {});
    conexion = null;
  }

  // Elige con qué usuario se trabaja.
  function usar(userId) {
    const nuevo = userId ? 'despensa-db-' + userId : null;
    if (nuevo !== nombreDB) {
      cerrarConexion();
      nombreDB = nuevo;
    }
  }

  function abrir() {
    if (!nombreDB) return Promise.reject(new Error('No hay sesión iniciada.'));
    if (conexion) return conexion;
    conexion = new Promise((resolve, reject) => {
      const req = indexedDB.open(nombreDB, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(TICKETS)) db.createObjectStore(TICKETS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(PRESUPUESTOS)) db.createObjectStore(PRESUPUESTOS, { keyPath: 'mes' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { conexion = null; reject(req.error); };
    });
    return conexion;
  }

  // Borra del celular todos los gastos de un usuario (al cerrar sesión).
  function borrarDatosDe(userId) {
    const nombre = 'despensa-db-' + userId;
    if (nombre === nombreDB) cerrarConexion();
    return new Promise((resolve) => {
      const req = indexedDB.deleteDatabase(nombre);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }

  async function todos() {
    const db = await abrir();
    return comoPromesa(db.transaction(STORE).objectStore(STORE).getAll());
  }

  async function obtener(id) {
    const db = await abrir();
    return comoPromesa(db.transaction(STORE).objectStore(STORE).get(id));
  }

  async function guardar(gasto) {
    const db = await abrir();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(gasto);
    await alTerminar(tx);
    return gasto;
  }

  async function guardarVarios(lista) {
    if (!lista.length) return;
    const db = await abrir();
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    lista.forEach((g) => store.put(g));
    await alTerminar(tx);
  }

  async function guardarTicket(ticket) {
    const db = await abrir();
    const tx = db.transaction(TICKETS, 'readwrite');
    tx.objectStore(TICKETS).put(ticket);
    await alTerminar(tx);
    return ticket;
  }

  async function tickets() {
    const db = await abrir();
    const lista = await comoPromesa(db.transaction(TICKETS).objectStore(TICKETS).getAll());
    return new Map(lista.map((t) => [t.id, t]));
  }

  /* ---------- Presupuesto mensual ---------- */

  async function presupuestos() {
    const db = await abrir();
    const lista = await comoPromesa(db.transaction(PRESUPUESTOS).objectStore(PRESUPUESTOS).getAll());
    return new Map(lista.map((p) => [p.mes, p]));
  }

  async function obtenerPresupuesto(mes) {
    const db = await abrir();
    return (await comoPromesa(db.transaction(PRESUPUESTOS).objectStore(PRESUPUESTOS).get(mes))) || null;
  }

  async function guardarPresupuestos(lista) {
    if (!lista.length) return;
    const db = await abrir();
    const tx = db.transaction(PRESUPUESTOS, 'readwrite');
    lista.forEach((p) => tx.objectStore(PRESUPUESTOS).put(p));
    await alTerminar(tx);
  }

  async function presupuestosPendientes() {
    return [...(await presupuestos()).values()].filter((p) => p.pendiente);
  }

  async function pendientes() {
    return (await todos()).filter((g) => g.pendiente);
  }

  global.DespensaDB = {
    leerSesion, guardarSesion, borrarSesion,
    usar, borrarDatosDe,
    todos, obtener, guardar, guardarVarios, pendientes, guardarTicket, tickets,
    presupuestos, obtenerPresupuesto, guardarPresupuestos, presupuestosPendientes
  };
})(self);
