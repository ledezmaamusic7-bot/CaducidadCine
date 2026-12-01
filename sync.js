/*
 * sync.js — Sincronización de datos JSON.
 * También lo carga el service worker para la Background Sync.
 *
 * Datos JSON:
 *   GET  /api/sync          → gastos del usuario guardados en la nube (requiere sesión)
 *   POST /api/sync          → sube los gastos pendientes y devuelve la lista completa del usuario
 *
 * Regla de fusión: gana la versión con el `actualizado` más reciente,
 * pero nunca se pisa un cambio local pendiente que sea más nuevo que el remoto.
 */
(function (global) {
  'use strict';

  const URL_API = '/api/sync';

  function esRespuestaJSON(res) {
    return res.ok && (res.headers.get('content-type') || '').includes('application/json');
  }

  function errorSesion(mensaje) {
    const e = new Error(mensaje);
    e.sinSesion = true;
    return e;
  }

  async function encabezadosAuth() {
    const sesion = await global.DespensaDB.leerSesion();
    if (!sesion || !sesion.token) throw errorSesion('Inicia sesión para sincronizar.');
    return { Authorization: 'Bearer ' + sesion.token };
  }

  // Une una lista remota con lo que hay en IndexedDB.
  // `subirNuevos`: los registros nuevos quedan pendientes para subirlos a la nube.
  async function fusionar(remotos, { subirNuevos = false } = {}) {
    const db = global.DespensaDB;
    const cambios = [];
    for (const r of remotos || []) {
      if (!r || !r.id) continue;
      const local = await db.obtener(r.id);
      const tRemoto = Number(r.actualizado) || 0;
      if (!local) {
        cambios.push({ ...r, pendiente: subirNuevos });
      } else if (!local.pendiente && tRemoto === Number(local.actualizado)) {
        // Ya está igual en ambos lados.
      } else if (!subirNuevos && tRemoto >= (Number(local.actualizado) || 0)) {
        // El remoto (nube) es igual o más nuevo: lo tomamos, conservando la foto local.
        cambios.push({ ...local, ...r, foto: local.foto, pendiente: false });
      }
    }
    await db.guardarVarios(cambios);
    return cambios.filter((g) => !g.eliminado).length;
  }

  // Presupuestos por mes: gana el que se cambió más reciente.
  async function fusionarPresupuestos(remotos) {
    const db = global.DespensaDB;
    const locales = await db.presupuestos();
    const cambios = [];
    for (const r of remotos || []) {
      if (!r || !/^\d{4}-\d{2}$/.test(r.mes)) continue;
      const local = locales.get(r.mes);
      const tRemoto = Number(r.actualizado) || 0;
      const tLocal = local ? Number(local.actualizado) || 0 : -1;
      if (local && local.pendiente && tLocal > tRemoto) continue;      // cambio local más nuevo
      if (local && !local.pendiente && tLocal === tRemoto && Number(local.monto) === Number(r.monto)) continue; // ya igual
      if (tRemoto >= tLocal) cambios.push({ mes: r.mes, monto: Number(r.monto) || 0, actualizado: tRemoto, pendiente: false });
    }
    await db.guardarPresupuestos(cambios);
    return cambios.length;
  }

  // Sube los pendientes (gastos y presupuestos) y baja todo lo de la cuenta.
  async function sincronizar() {
    const auth = await encabezadosAuth();
    const pendientes = await global.DespensaDB.pendientes();
    const presupuestos = await global.DespensaDB.presupuestosPendientes();
    // Las fotos se quedan en el dispositivo para no gastar datos.
    const cuerpo = pendientes.map(({ foto, pendiente, ...resto }) => ({ ...resto, tieneFoto: Boolean(foto) }));

    const res = await fetch(URL_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({
        gastos: cuerpo,
        presupuestos: presupuestos.map(({ mes, monto, actualizado }) => ({ mes, monto, actualizado }))
      })
    });
    if (res.status === 401) throw errorSesion('Tu sesión expiró. Vuelve a iniciar sesión.');
    if (!esRespuestaJSON(res)) {
      throw new Error('El servidor de sincronización no está disponible. Tus gastos siguen guardados en el celular.');
    }
    const datos = await res.json();
    await fusionar(datos.gastos);
    await fusionarPresupuestos(datos.presupuestos);
    // La nube también guarda los gastos borrados (para borrarlos en tus otros celulares): no se cuentan
    return { enviados: pendientes.length, total: (datos.gastos || []).filter((g) => !g.eliminado).length };
  }

  // Botón "Cargar mis datos": baja los gastos guardados en la cuenta del usuario y los une con los del celular.
  async function cargarDatos() {
    const auth = await encabezadosAuth();
    let res;
    try {
      res = await fetch(URL_API, { headers: { Accept: 'application/json', ...auth } });
    } catch (e) {
      throw new Error('Necesitas internet para cargar tus datos de la cuenta. Lo que ya está en el celular sigue aquí.');
    }
    if (res.status === 401) throw errorSesion('Tu sesión expiró. Vuelve a iniciar sesión.');
    if (!esRespuestaJSON(res)) throw new Error('El servidor no está disponible. Intenta más tarde.');
    const datos = await res.json();
    const registros = await fusionar(datos.gastos);
    await fusionarPresupuestos(datos.presupuestos);
    return { registros, total: (datos.gastos || []).filter((g) => !g.eliminado).length };
  }

  global.DespensaSync = { sincronizar, cargarDatos, fusionar, fusionarPresupuestos };
})(self);
