import * as L from './logic.js';
import { parsearReporteVista, UBICACIONES_CONOCIDAS } from './parser.js';
import { leerPDF } from './pdfreader.js';
import { crearStore, config } from './db.js';
import { escanear, camaraDisponible } from './escaner.js';
import { imprimirEtiquetas } from './etiquetas.js';

const nombreSucursal = config.sucursal;

// ------------------------------------------------------------ utilidades
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

let store;
let D; // datos en vivo
const jefe = () => store?.usuario?.rol === 'encargado';
const SOLO_JEFE = 'Solo un encargado puede hacer esto.';
const E = {
  vista: 'inicio',
  ubic: 'TODAS',
  nivel: null,
  buscar: '',
  buscarProd: '',
  soloCaducan: true,
  tipoMov: '',
  importacion: null,
  agregar: { codigo: '', ubicacion: 'PUNTOVENTA' },
  conteo: { ubicacion: 'PUNTOVENTA' },
  conteoRango: 'hoy',
  conteoFiltro: 'todos',
  conteoBuscar: '',
  conteoTodos: false,
  conteoExtra: new Set(),
};

function toast(msg, tipo = '') {
  const t = document.createElement('div');
  t.className = `toast ${tipo}`;
  t.textContent = msg;
  const cont = $('#toasts');
  while (cont.children.length >= 2) cont.firstElementChild.remove();
  cont.appendChild(t);
  setTimeout(() => t.classList.add('fuera'), 3200);
  setTimeout(() => t.remove(), 3700);
}

function dialogo(html) {
  const d = $('#dlg');
  $('#dlg-body').innerHTML = html;
  if (!d.open) d.showModal();
  $('#dlg-body input:not([type=hidden]), #dlg-body select')?.focus?.();
}
const cerrarDialogo = () => $('#dlg').close();

async function guardar(ops, ok = 'Guardado') {
  try {
    const r = await store.ejecutar(ops);
    toast(r.pendiente ? `${ok} (sin conexión: se sincroniza al volver la señal)` : ok, 'ok');
    return true;
  } catch (e) {
    console.error(e);
    toast(`No se pudo guardar: ${e.message || e}`, 'error');
    return false;
  }
}

// ------------------------------------------------------------ datos derivados
function ubicaciones() {
  const lista = [...L.UBICACIONES_BASE];
  const extra = new Set();
  D.stock.forEach((s) => Number(s.saldo) >= L.RESIDUO && extra.add(s.ubicacion));
  D.lotes.forEach((l) => extra.add(l.ubicacion));
  for (const id of extra) {
    if (lista.some((u) => u.id === id)) continue;
    const c = Object.values(UBICACIONES_CONOCIDAS).find((u) => u.id === id);
    lista.push(c ? { id, nombre: c.nombre, corto: c.corto } : { id, nombre: id, corto: id });
  }
  return lista;
}
const nomUbic = (id) => L.nombreUbicacion(id, ubicaciones());
const cortoUbic = (id) => ubicaciones().find((u) => u.id === id)?.corto || id;

function items() {
  const hoy = new Date();
  const prods = D.productos;
  const lista = D.lotes.map((l) => ({ lote: l, producto: prods[l.codigo], estado: L.estadoLote(l, prods[l.codigo], hoy) }));
  lista.sort((a, b) => (a.estado.dias - b.estado.dias) || String(a.lote.creadoEn).localeCompare(String(b.lote.creadoEn)));
  // Posición PEPS dentro de cada producto + ubicación
  const cuenta = new Map();
  for (const i of lista) {
    const k = `${i.lote.codigo}|${i.lote.ubicacion}`;
    const n = (cuenta.get(k) || 0) + 1;
    cuenta.set(k, n);
    i.peps = n;
  }
  for (const i of lista) i.totalPeps = cuenta.get(`${i.lote.codigo}|${i.lote.ubicacion}`);
  return lista;
}

const pendientes = () => L.calcularPendientes(D.stock, D.lotes, D.productos);
const stockDe = (codigo, ubic) => D.stock.find((s) => s.codigo === codigo && s.ubicacion === ubic);

// Cuánto se puede registrar todavía con fecha: lo que marca Vista menos lo ya registrado.
// null = no hay dato de Vista para ese producto/ubicación (producto manual), sin límite.
function disponible(codigo, ubic, excluirLoteId = null) {
  const s = stockDe(codigo, ubic);
  if (!s) return null;
  const reg = D.lotes
    .filter((l) => l.codigo === codigo && l.ubicacion === ubic && l.id !== excluirLoteId)
    .reduce((a, l) => a + Number(l.cantidad), 0);
  return L.r4(Math.max(0, Number(s.saldo) - reg));
}

function mensajeExceso(disp, uom, ubic) {
  return disp <= L.EPS
    ? `Ya está registrado todo lo que marca Vista en ${nomUbic(ubic)}. Si llegó mercancía nueva, importa el reporte más reciente.`
    : `Solo puedes registrar hasta ${L.formatoCantidad(disp, uom)} en ${nomUbic(ubic)} (lo que marca Vista menos lo que ya tiene fecha).`;
}
const filtrarUbic = (arr, f) => (E.ubic === 'TODAS' ? arr : arr.filter((x) => f(x) === E.ubic));

// ------------------------------------------------------------ componentes
function chipsUbic(conTodas = true) {
  const us = ubicaciones();
  const op = conTodas ? [{ id: 'TODAS', corto: 'Todas' }, ...us] : us;
  return `<div class="chips">${op.map((u) => `<button class="chip ${E.ubic === u.id ? 'activo' : ''}" data-accion="ubic" data-id="${esc(u.id)}">${esc(u.corto)}</button>`).join('')}</div>`;
}

function tarjetaLote(i) {
  const { lote: l, producto: p, estado: e } = i;
  const dias = e.dias < 0 ? `<b>${-e.dias}</b><small>días vencido</small>` : e.dias === 0 ? '<b>HOY</b><small>vence</small>' : `<b>${e.dias}</b><small>${e.dias === 1 ? 'día' : 'días'}</small>`;
  const primero = i.totalPeps > 1 && i.peps === 1 ? '<span class="peps">Usar primero</span>' : i.totalPeps > 1 ? `<span class="peps gris">PEPS ${i.peps}/${i.totalPeps}</span>` : '';
  return `<article class="lote n-${e.nivel}" data-accion="lote" data-id="${esc(l.id)}" tabindex="0">
    <div class="lote-dias">${dias}</div>
    <div class="lote-info">
      <h4>${esc(p?.nombre || l.nombre || l.codigo)}</h4>
      <p>${esc(L.formatoCantidad(l.cantidad, p?.uom))} · ${esc(cortoUbic(l.ubicacion))} · <span class="mono">${esc(l.codigo)}</span></p>
      <p class="sub">Cad. ${esc(L.formatoFecha(l.caducidad))}${l.abiertoEl ? ` · abierto ${esc(L.formatoFecha(l.abiertoEl))}${e.porApertura ? ` → usar antes del ${esc(L.formatoFecha(e.fecha))}` : ''}` : ''}</p>
    </div>
    ${primero}
  </article>`;
}

// ------------------------------------------------------------ vista: INICIO
function vInicio() {
  return `
  <section class="encabezado-vista">
    <h2>Caducidades</h2>
    <div class="grupo-btn">
      <button class="btn sec" data-accion="resumen-dia">Resumen del día</button>
      <button class="btn sec" data-accion="compartir">Compartir</button>
    </div>
  </section>
  ${chipsUbic()}
  <div id="kpis"></div>
  <div class="buscador con-boton"><input type="search" id="buscar" placeholder="Buscar producto o código…" value="${esc(E.buscar)}" autocomplete="off">${botonEscaner('buscar')}</div>
  <div id="lista"></div>`;
}

function refrescarInicio() {
  const todos = filtrarUbic(items(), (i) => i.lote.ubicacion);
  const pend = filtrarUbic(pendientes(), (p) => p.ubicacion);
  const n = (nv) => todos.filter((i) => i.estado.nivel === nv);
  const importe = (arr) => arr.reduce((a, i) => a + Number(i.lote.cantidad) * (i.producto?.costo || 0), 0);
  const v = n('vencido');
  const u = n('urgente');
  const a = n('alerta');
  const kpi = (nivel, titulo, arr, extra = '') => `<button class="kpi k-${nivel} ${E.nivel === nivel ? 'activo' : ''}" data-accion="nivel" data-nivel="${nivel}">
      <span class="kpi-n">${arr.length}</span><span class="kpi-t">${titulo}</span>${extra}</button>`;
  $('#kpis').innerHTML = `<div class="kpis">
    ${kpi('vencido', 'Vencidos', v, v.length ? `<span class="kpi-x">${L.formatoDinero(importe(v))}</span>` : '')}
    ${kpi('urgente', 'Vencen en ≤3 días', u)}
    ${kpi('alerta', 'En alerta', a)}
    <button class="kpi k-pend" data-accion="ir" data-vista="agregar"><span class="kpi-n">${pend.length}</span><span class="kpi-t">Sin fecha registrada</span></button>
  </div>`;

  let lista = todos;
  if (E.nivel) lista = lista.filter((i) => i.estado.nivel === E.nivel);
  if (E.buscar) {
    const q = norm(E.buscar);
    lista = lista.filter((i) => norm(`${i.producto?.nombre || i.lote.nombre} ${i.lote.codigo} ${(i.producto?.codigosBarras || []).join(' ')}`).includes(q));
  }
  if (!D.listo) { $('#lista').innerHTML = '<p class="vacio">Cargando…</p>'; return; }
  if (!D.lotes.length) {
    $('#lista').innerHTML = `<div class="vacio grande"><p>Todavía no hay lotes con fecha.</p>
      <p>1) Importa el reporte de Vista &nbsp;·&nbsp; 2) Registra las fechas de lo pendiente.</p>
      ${jefe() ? '<button class="btn" data-accion="ir" data-vista="importar">Importar reporte PDF</button>' : '<p class="ayuda">Pide a un encargado que importe el reporte.</p>'}</div>`;
    return;
  }
  if (!lista.length) { $('#lista').innerHTML = '<p class="vacio">Nada que mostrar con estos filtros.</p>'; return; }
  const grupos = ['vencido', 'urgente', 'alerta', 'ok'];
  $('#lista').innerHTML = grupos.map((g) => {
    const gi = lista.filter((i) => i.estado.nivel === g);
    if (!gi.length) return '';
    const max = g === 'ok' && !E.buscar && !E.nivel ? 60 : 1000;
    return `<h3 class="grupo g-${g}">${L.NIVELES[g].etiqueta} <span>${gi.length}</span></h3>
      <div class="lotes">${gi.slice(0, max).map(tarjetaLote).join('')}</div>
      ${gi.length > max ? `<p class="vacio">…y ${gi.length - max} más. Usa el buscador o los filtros.</p>` : ''}`;
  }).join('');
}

// ------------------------------------------------------------ vista: AGREGAR
function vAgregar() {
  const us = ubicaciones();
  return `
  <section class="encabezado-vista"><h2>Registrar lote</h2></section>
  <form id="form-lote" class="tarjeta form" autocomplete="off">
    <label>Producto
      <span class="con-boton"><input id="f-prod" list="dl-prod" placeholder="Escribe nombre o código" required value="${esc(E.agregar.codigo ? etiquetaProd(D.productos[E.agregar.codigo]) : '')}">${botonEscaner('registrar')}</span>
      <datalist id="dl-prod"></datalist>
    </label>
    <div id="info-prod" class="info"></div>
    <div class="fila">
      <label>Ubicación
        <select id="f-ubic">${us.map((u) => `<option value="${esc(u.id)}" ${u.id === E.agregar.ubicacion ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}</select>
      </label>
      <label>Caducidad
        <input id="f-cad" type="date" required>
      </label>
    </div>
    <div class="fila">
      <label>Cantidad
        <input id="f-cant" type="number" step="any" min="0" inputmode="decimal" required>
      </label>
      <label>Unidad
        <select id="f-unidad"></select>
      </label>
    </div>
    <label>Nota (opcional)
      <input id="f-nota" placeholder="Ej. lote del proveedor, caja abierta…">
    </label>
    <button class="btn grande" type="submit">Guardar lote</button>
  </form>
  <section class="encabezado-vista"><h3>Pendientes de fecha</h3></section>
  <p class="ayuda">Lo que Vista marca en existencia y todavía no tiene fecha registrada. Toca uno para llenarlo.</p>
  ${chipsUbic()}
  <div id="pendientes"></div>`;
}

const etiquetaProd = (p) => (p ? `${p.codigo} · ${p.nombre}` : '');
function prodDesdeTexto(txt) {
  const t = String(txt || '').trim();
  if (!t) return null;
  const cod = t.split(' · ')[0].trim();
  if (D.productos[cod]) return D.productos[cod];
  const q = norm(t);
  const lista = Object.values(D.productos);
  return lista.find((p) => norm(p.nombre) === q) || lista.find((p) => p.codigo === t)
    || lista.find((p) => (p.codigosBarras || []).includes(t)) || null;
}

function refrescarAgregar() {
  const prods = Object.values(D.productos).sort((a, b) => (b.controlaCaducidad ? 1 : 0) - (a.controlaCaducidad ? 1 : 0) || a.nombre.localeCompare(b.nombre));
  $('#dl-prod').innerHTML = prods.map((p) => `<option value="${esc(etiquetaProd(p))}"></option>`).join('');
  actualizarInfoProd();
  const pend = filtrarUbic(pendientes(), (p) => p.ubicacion);
  $('#pendientes').innerHTML = !pend.length
    ? `<p class="vacio">${D.stock.length ? '¡Todo lo que marca Vista ya tiene fecha! 🎉' : 'Importa el reporte de Vista para ver qué falta.'}</p>`
    : `<div class="pend">${pend.map((p) => `<button class="pend-item" data-accion="prefill" data-codigo="${esc(p.codigo)}" data-ubic="${esc(p.ubicacion)}" data-cant="${p.faltan}">
        <span><b>${esc(p.nombre)}</b><small>${esc(cortoUbic(p.ubicacion))} · <span class="mono">${esc(p.codigo)}</span></small></span>
        <span class="pend-n">faltan ${esc(L.formatoCantidad(p.faltan, p.uom))}<small>de ${esc(L.formatoCantidad(p.saldo, p.uom))}</small></span>
      </button>`).join('')}</div>`;
}

function actualizarInfoProd() {
  const p = prodDesdeTexto($('#f-prod')?.value);
  const box = $('#info-prod');
  const uni = $('#f-unidad');
  if (!box) return;
  if (!p) {
    box.innerHTML = '';
    uni.innerHTML = '<option value="1">—</option>';
    return;
  }
  E.agregar.codigo = p.codigo;
  const anterior = uni.value;
  uni.innerHTML = `<option value="1">${esc(p.uom || 'pza')}</option>${p.presentacionFactor > 0 ? `<option value="${p.presentacionFactor}">${esc(p.presentacionNombre || 'presentación')} (${esc(L.formatoCantidad(p.presentacionFactor, p.uom))})</option>` : ''}`;
  if ([...uni.options].some((o) => o.value === anterior)) uni.value = anterior;
  const ubic = $('#f-ubic').value;
  const s = stockDe(p.codigo, ubic);
  const reg = D.lotes.filter((l) => l.codigo === p.codigo && l.ubicacion === ubic).reduce((a, l) => a + Number(l.cantidad), 0);
  const disp = disponible(p.codigo, ubic);
  box.innerHTML = `<span class="mono">${esc(p.codigo)}</span> · ${esc(p.categoria || 'Sin categoría')}
    ${s ? ` · Vista: <b>${esc(L.formatoCantidad(s.saldo, p.uom))}</b> · con fecha: <b>${esc(L.formatoCantidad(reg, p.uom))}</b> · <span class="${disp > L.EPS ? '' : 'aviso'}">puedes registrar: <b>${esc(L.formatoCantidad(disp, p.uom))}</b></span>` : ''}
    ${p.controlaCaducidad ? '' : ' · <span class="aviso">Este producto está marcado como “no caduca”.</span>'}`;
}

async function guardarLote(ev) {
  ev.preventDefault();
  const p = prodDesdeTexto($('#f-prod').value);
  if (!p) return toast('Elige un producto de la lista (o créalo en Productos).', 'error');
  const factor = Number($('#f-unidad').value) || 1;
  const cantidad = L.r4(Number($('#f-cant').value) * factor);
  const caducidad = $('#f-cad').value;
  const ubicacion = $('#f-ubic').value;
  if (!(cantidad > 0)) return toast('Escribe una cantidad mayor a 0.', 'error');
  if (!caducidad) return toast('Falta la fecha de caducidad.', 'error');
  const disp = disponible(p.codigo, ubicacion);
  if (disp !== null && cantidad > disp + L.EPS) return toast(mensajeExceso(disp, p.uom, ubicacion), 'error');
  const opsAlta = L.opsAltaLote({ producto: p, ubicacion, cantidad, caducidad, nota: $('#f-nota').value.trim(), lotes: D.lotes }, store.usuario.nombre);
  const ok = await guardar(opsAlta, opsAlta.fusion ? 'Se sumó al lote que ya tenía esa fecha' : 'Lote guardado');
  if (!ok) return;
  if (L.diasHasta(caducidad) < 0) toast('Ojo: esa fecha ya pasó, el lote aparece como vencido.', 'error');
  E.agregar.ubicacion = ubicacion;
  $('#f-cant').value = '';
  $('#f-cad').value = '';
  $('#f-nota').value = '';
  $('#f-cant').focus();
}

// ------------------------------------------------------------ vista: PRODUCTOS
function vProductos() {
  return `
  <section class="encabezado-vista"><h2>Productos</h2>${jefe() ? '<button class="btn sec" data-accion="nuevo-producto">+ Producto manual</button>' : ''}</section>
  <div class="buscador fila-centro">
    <input type="search" id="buscar-prod" placeholder="Buscar producto, código o categoría…" value="${esc(E.buscarProd)}" autocomplete="off">
    <label class="switch"><input type="checkbox" id="solo-caducan" ${E.soloCaducan ? 'checked' : ''}> Solo los que caducan</label>
  </div>
  <div id="lista-prod"></div>`;
}

function refrescarProductos() {
  let lista = Object.values(D.productos);
  if (E.soloCaducan) lista = lista.filter((p) => p.controlaCaducidad);
  if (E.buscarProd) {
    const q = norm(E.buscarProd);
    lista = lista.filter((p) => norm(`${p.nombre} ${p.codigo} ${p.categoria} ${(p.codigosBarras || []).join(' ')}`).includes(q));
  }
  lista.sort((a, b) => String(a.categoria).localeCompare(String(b.categoria)) || a.nombre.localeCompare(b.nombre));
  if (!lista.length) {
    $('#lista-prod').innerHTML = `<p class="vacio">${Object.keys(D.productos).length ? 'Sin resultados.' : 'Aún no hay productos. Importa el reporte de Vista o agrega uno manual.'}</p>`;
    return;
  }
  const us = ubicaciones();
  let cat = null;
  $('#lista-prod').innerHTML = lista.map((p) => {
    const cab = p.categoria !== cat ? `<h3 class="grupo">${esc(p.categoria || 'Sin categoría')}</h3>` : '';
    cat = p.categoria;
    const chips = us.map((u) => {
      const s = stockDe(p.codigo, u.id);
      const reg = D.lotes.filter((l) => l.codigo === p.codigo && l.ubicacion === u.id).reduce((a, l) => a + Number(l.cantidad), 0);
      if (!(s && Number(s.saldo) >= L.RESIDUO) && !reg) return '';
      const falta = p.controlaCaducidad && s && Number(s.saldo) - reg > L.EPS;
      return `<span class="mini ${falta ? 'falta' : ''}" title="Vista / con fecha">${esc(u.corto)}: ${esc(L.formatoCantidad(s?.saldo || 0))}${p.controlaCaducidad ? ` / ${esc(L.formatoCantidad(reg))}` : ''}</span>`;
    }).join('');
    return `${cab}<button class="prod" data-accion="producto" data-codigo="${esc(p.codigo)}">
      <span class="prod-n"><b>${esc(p.nombre)}</b><small><span class="mono">${esc(p.codigo)}</span> · ${esc(p.uom || '')} ${p.controlaCaducidad ? `· alerta ${p.diasAlerta ?? 7} días` : '· no caduca'}</small></span>
      <span class="prod-s">${chips}</span>
    </button>`;
  }).join('');
}

const UOMS = ['PZA', 'GRS', 'KGS', 'LTS', 'MIL', 'ONZ', 'CAJA'];
function dialogoProducto(codigo) {
  const p = codigo ? D.productos[codigo] : { codigo: '', nombre: '', uom: 'PZA', categoria: '', controlaCaducidad: true, diasAlerta: 30 };
  if (!p) return;
  const nuevo = !codigo;
  const lotes = L.ordenarPEPS(D.lotes.filter((l) => l.codigo === p.codigo), D.productos);
  const porUbic = ubicaciones().map((u) => {
    const ls = lotes.filter((l) => l.ubicacion === u.id);
    const s = stockDe(p.codigo, u.id);
    if (!ls.length && !(s && Number(s.saldo) >= L.RESIDUO)) return '';
    return `<div class="peps-ubic"><h5>${esc(u.nombre)} ${s ? `<small>Vista: ${esc(L.formatoCantidad(s.saldo, p.uom))}</small>` : ''}</h5>
      ${ls.length ? `<ol>${ls.map((l) => {
        const e = L.estadoLote(l, p);
        return `<li class="n-${e.nivel}"><span>${esc(L.formatoCantidad(l.cantidad, p.uom))}</span><span>${esc(L.formatoFecha(e.fecha))}</span><span>${esc(L.textoDias(e.dias))}</span></li>`;
      }).join('')}</ol>` : '<p class="ayuda">Sin lotes con fecha.</p>'}</div>`;
  }).join('');
  dialogo(`
    <h3>${nuevo ? 'Nuevo producto' : esc(p.nombre)}</h3>
    <form id="form-prod" class="form" data-codigo="${esc(p.codigo)}">
      ${jefe() ? '' : '<p class="aviso">Solo un encargado puede cambiar la configuración del producto.</p>'}
      <fieldset class="sin-borde" ${jefe() ? '' : 'disabled'}>
      ${nuevo ? `
      <label>Nombre<input id="p-nombre" required></label>
      <div class="fila">
        <label>Código (opcional)<input id="p-codigo" placeholder="El de Vista, si lo tiene"></label>
        <label>Unidad<select id="p-uom">${UOMS.map((u) => `<option>${u}</option>`).join('')}</select></label>
      </div>
      <label>Categoría<input id="p-cat" placeholder="Ej. DUL / VITRINA"></label>` : `<p class="ayuda"><span class="mono">${esc(p.codigo)}</span> · ${esc(p.categoria || '')} · ${esc(p.uom || '')}${p.costo ? ` · costo ${esc(L.formatoDinero(p.costo))}` : ''}</p>`}
      <label class="switch"><input type="checkbox" id="p-controla" ${p.controlaCaducidad ? 'checked' : ''}> Controlar caducidad de este producto</label>
      <div class="fila">
        <label>Avisar con (días antes)<input id="p-alerta" type="number" min="0" step="1" value="${esc(p.diasAlerta ?? 7)}"></label>
        <label>Vida ya abierto (días)<input id="p-abierto" type="number" min="0" step="1" value="${esc(p.vidaAbiertoDias || '')}" placeholder="Vacío = no aplica"></label>
      </div>
      <div class="fila">
        <label>Presentación (opcional)<input id="p-pres" value="${esc(p.presentacionNombre || '')}" placeholder="Ej. caja, bolsa, galón"></label>
        <label>¿Cuánto trae? (en ${esc(p.uom || 'unidad')})<input id="p-factor" type="number" step="any" min="0" value="${esc(p.presentacionFactor || '')}"></label>
      </div>
      <p class="ayuda">La presentación sirve para capturar “2 cajas” en lugar de “13,440 GRS”.</p>
      </fieldset>
      ${nuevo ? '' : `<h4>Códigos de barras</h4>
      <div class="codigos">${(p.codigosBarras || []).map((c) => `<span class="mini">${esc(c)}${jefe() ? ` <button type="button" class="link" data-accion="quitar-cb" data-codigo="${esc(p.codigo)}" data-cb="${esc(c)}" aria-label="Quitar">✕</button>` : ''}</span>`).join('') || '<span class="ayuda">Ninguno todavía.</span>'}
        ${camaraDisponible() ? `<button type="button" class="btn sec chico" data-accion="ligar-cb" data-codigo="${esc(p.codigo)}">📷 Ligar código</button>` : ''}</div>`}
      ${nuevo ? '' : `<h4>Orden PEPS</h4>${porUbic || '<p class="ayuda">Sin existencias.</p>'}`}
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="cerrar">Cerrar</button>
        ${nuevo ? '' : `<button type="button" class="btn sec" data-accion="lote-de" data-codigo="${esc(p.codigo)}">+ Lote</button>`}
        ${jefe() ? '<button type="submit" class="btn">Guardar</button>' : ''}
      </div>
    </form>`);
}

async function guardarProducto(form) {
  if (!jefe()) return toast(SOLO_JEFE, 'error');
  const codigo = form.dataset.codigo;
  const datos = {
    controlaCaducidad: $('#p-controla').checked,
    diasAlerta: Math.max(0, parseInt($('#p-alerta').value, 10) || 0),
    vidaAbiertoDias: Math.max(0, parseInt($('#p-abierto').value, 10) || 0),
    presentacionNombre: $('#p-pres').value.trim(),
    presentacionFactor: Math.max(0, Number($('#p-factor').value) || 0),
  };
  if (!codigo) {
    const cod = $('#p-codigo').value.trim();
    if (cod && D.productos[cod]) return toast('Ya existe un producto con ese código.', 'error');
    Object.assign(datos, { nombre: $('#p-nombre').value.trim(), codigo: cod, uom: $('#p-uom').value, categoria: $('#p-cat').value.trim().toUpperCase(), manual: true });
    if (!datos.nombre) return toast('Falta el nombre.', 'error');
  } else datos.codigo = codigo;
  if (await guardar(L.opsProducto(datos), 'Producto guardado')) cerrarDialogo();
}

// ------------------------------------------------------------ diálogo de LOTE
function dialogoLote(id) {
  const l = D.lotes.find((x) => x.id === id);
  if (!l) return toast('Ese lote ya no existe.', 'error');
  const p = D.productos[l.codigo] || {};
  const e = L.estadoLote(l, p);
  const hermanos = L.ordenarPEPS(D.lotes.filter((x) => x.codigo === l.codigo && x.ubicacion === l.ubicacion), D.productos);
  const pos = hermanos.findIndex((x) => x.id === l.id) + 1;
  dialogo(`
    <h3>${esc(p.nombre || l.nombre)}</h3>
    <div class="detalle n-${e.nivel}">
      <p class="grande-n">${esc(L.textoDias(e.dias))}</p>
      <dl>
        <dt>Cantidad</dt><dd>${esc(L.formatoCantidad(l.cantidad, p.uom))}</dd>
        <dt>Ubicación</dt><dd>${esc(nomUbic(l.ubicacion))}</dd>
        <dt>Caducidad</dt><dd>${esc(L.formatoFecha(l.caducidad))}</dd>
        ${l.abiertoEl ? `<dt>Abierto</dt><dd>${esc(L.formatoFecha(l.abiertoEl))} → usar antes del ${esc(L.formatoFecha(e.fecha))}</dd>` : ''}
        <dt>PEPS</dt><dd>${hermanos.length > 1 ? (pos === 1 ? '<b>Usar primero</b>' : `${pos}º de ${hermanos.length} en esta ubicación`) : 'Único lote aquí'}</dd>
        <dt>Registró</dt><dd>${esc(l.creadoPor || '—')} · ${esc(l.creadoEn ? new Date(l.creadoEn).toLocaleString('es-MX') : '')}</dd>
        ${l.nota ? `<dt>Nota</dt><dd>${esc(l.nota)}</dd>` : ''}
      </dl>
    </div>
    <div class="acciones-lote">
      <button class="btn" data-accion="f-salida" data-id="${esc(l.id)}" data-tipo="consumo">Usar / vender</button>
      <button class="btn rojo" data-accion="f-salida" data-id="${esc(l.id)}" data-tipo="merma">Merma (tirar)</button>
      <button class="btn sec" data-accion="f-mover" data-id="${esc(l.id)}">Mover</button>
      ${p.vidaAbiertoDias > 0 && !l.abiertoEl ? `<button class="btn sec" data-accion="abrir" data-id="${esc(l.id)}">Marcar abierto</button>` : ''}
      <button class="btn sec" data-accion="f-editar" data-id="${esc(l.id)}">Corregir</button>
      <button class="btn sec" data-accion="f-etiqueta" data-id="${esc(l.id)}">🏷️ Etiqueta</button>
      <button class="btn sec" data-accion="cerrar">Cerrar</button>
    </div>`);
}

function formSalida(id, tipo) {
  const l = D.lotes.find((x) => x.id === id);
  const p = D.productos[l.codigo] || {};
  dialogo(`
    <h3>${tipo === 'merma' ? 'Registrar merma' : 'Registrar uso'}: ${esc(p.nombre || l.nombre)}</h3>
    <form id="form-salida" class="form" data-id="${esc(id)}" data-tipo="${tipo}">
      <label>Cantidad (${esc(p.uom || '')}) — hay ${esc(L.formatoCantidad(l.cantidad, p.uom))}
        <input id="s-cant" type="number" step="any" min="0" max="${l.cantidad}" value="${l.cantidad}" inputmode="decimal" required>
      </label>
      ${tipo === 'merma' ? `<label>Motivo
        <select id="s-motivo"><option>Caducado</option><option>Dañado / mal estado</option><option>Abierto fuera de tiempo</option><option>Otro</option></select></label>
        ${p.costo ? `<p class="ayuda">Costo aproximado: <b id="s-importe">${esc(L.formatoDinero(l.cantidad * p.costo))}</b></p>` : ''}` : ''}
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="lote" data-id="${esc(id)}">Atrás</button>
        <button type="submit" class="btn ${tipo === 'merma' ? 'rojo' : ''}">Confirmar</button>
      </div>
    </form>`);
}

function formMover(id) {
  const l = D.lotes.find((x) => x.id === id);
  const p = D.productos[l.codigo] || {};
  const destinos = ubicaciones().filter((u) => u.id !== l.ubicacion);
  dialogo(`
    <h3>Mover: ${esc(p.nombre || l.nombre)}</h3>
    <form id="form-mover" class="form" data-id="${esc(id)}">
      <label>Hacia<select id="m-hacia">${destinos.map((u) => `<option value="${esc(u.id)}">${esc(u.nombre)}</option>`).join('')}</select></label>
      <label>Cantidad (${esc(p.uom || '')}) — hay ${esc(L.formatoCantidad(l.cantidad, p.uom))}
        <input id="m-cant" type="number" step="any" min="0" max="${l.cantidad}" value="${l.cantidad}" inputmode="decimal" required></label>
      <p class="ayuda">Úsalo para traspasos que todavía no salen en el reporte. Al importar el siguiente reporte, la app vuelve a cuadrar con Vista.</p>
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="lote" data-id="${esc(id)}">Atrás</button>
        <button type="submit" class="btn">Mover</button>
      </div>
    </form>`);
}

function formEditar(id) {
  const l = D.lotes.find((x) => x.id === id);
  const p = D.productos[l.codigo] || {};
  dialogo(`
    <h3>Corregir lote: ${esc(p.nombre || l.nombre)}</h3>
    <form id="form-editar" class="form" data-id="${esc(id)}">
      <div class="fila">
        <label>Cantidad (${esc(p.uom || '')})<input id="e-cant" type="number" step="any" min="0" value="${l.cantidad}" inputmode="decimal" required></label>
        <label>Caducidad<input id="e-cad" type="date" value="${esc(l.caducidad)}" required></label>
      </div>
      <label>Nota<input id="e-nota" value="${esc(l.nota || '')}"></label>
      <p class="ayuda">Si pones cantidad 0, el lote se da por terminado.</p>
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="lote" data-id="${esc(id)}">Atrás</button>
        <button type="submit" class="btn">Guardar</button>
      </div>
    </form>`);
}

// ------------------------------------------------------------ vista: IMPORTAR
function vImportar() {
  return `
  <section class="encabezado-vista"><h2>Importar reporte de Vista</h2></section>
  <div class="tarjeta">
    <p>Sube el PDF <b>Historical – Stock Variance Report</b> (todas las ubicaciones). La app:</p>
    <ol class="pasos">
      <li>Actualiza la existencia de cada producto en Almacén, Spyral y Punto de venta.</li>
      <li>Mueve los lotes según los traspasos, <b>los más viejos primero</b>.</li>
      <li>Descuenta por <b>PEPS</b> lo que ya se vendió o usó.</li>
      <li>Te dice qué existencias no tienen fecha todavía.</li>
    </ol>
    <label class="subir">
      <input type="file" id="archivo" accept="application/pdf,.pdf">
      <span>📄 Elegir PDF</span>
    </label>
    <div id="estado-imp"></div>
  </div>
  <div id="vista-previa"></div>
  <section class="encabezado-vista"><h3>Importaciones anteriores</h3></section>
  <div id="hist-imp"></div>`;
}

function refrescarImportar() {
  $('#hist-imp').innerHTML = D.importaciones.length
    ? `<div class="tabla">${D.importaciones.map((i) => `<div class="tabla-f"><span>${esc(fechaHora(i.desde))} → ${esc(fechaHora(i.hasta))}</span><span>${esc(i.usuario || '')}</span><span class="ayuda">${i.resumen ? `${i.resumen.filas} filas · ${i.resumen.consumos} PEPS · ${i.resumen.traslados} traslados` : ''}</span></div>`).join('')}</div>`
    : '<p class="vacio">Todavía no se ha importado ningún reporte.</p>';
}
const fechaHora = (s) => (s ? new Date(s).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

async function cargarArchivo(file) {
  if (!file) return;
  if (!jefe()) return toast(SOLO_JEFE, 'error');
  $('#estado-imp').innerHTML = '<p class="cargando">Leyendo PDF…</p>';
  $('#vista-previa').innerHTML = '';
  try {
    const paginas = await leerPDF(file);
    const reporte = parsearReporteVista(paginas);
    if (!reporte.filas.length) throw new Error(reporte.esReporte ? 'No encontré productos en el reporte.' : 'Este PDF no parece ser el reporte Stock Variance de Vista.');
    const yaImportado = D.importaciones.find((i) => i.id === L.idImportacion(reporte.desde, reporte.hasta));
    E.importacion = { archivo: file.name, reporte, yaImportado, opciones: { aplicarTraspasos: !yaImportado, ausentesComoCero: true } };
    $('#estado-imp').innerHTML = '';
    planYVista();
  } catch (e) {
    console.error(e);
    $('#estado-imp').innerHTML = `<p class="error">No se pudo leer: ${esc(e.message || e)}</p>`;
  }
}

function planYVista() {
  const imp = E.importacion;
  imp.plan = L.planificarImportacion({ reporte: imp.reporte, productos: D.productos, lotes: D.lotes, stock: D.stock, opciones: imp.opciones });
  const { reporte: r, plan } = imp;
  const nom = (c) => D.productos[c]?.nombre || plan.productosUpsert.find((p) => p.codigo === c)?.nombre || c;
  const uom = (c) => D.productos[c]?.uom || plan.productosUpsert.find((p) => p.codigo === c)?.uom || '';
  const det = (titulo, arr, fila) => (arr.length ? `<details><summary>${titulo} <b>${arr.length}</b></summary><div class="tabla">${arr.slice(0, 300).map(fila).join('')}</div></details>` : '');
  const nuevos = plan.productosUpsert.filter((p) => p.nuevo);
  const cons = plan.movimientos.filter((m) => m.tipo === 'consumo');
  const tras = plan.movimientos.filter((m) => m.tipo === 'traslado');
  $('#vista-previa').innerHTML = `
  <div class="tarjeta">
    <h3>${esc(r.sucursal || 'Reporte')} · ${esc(fechaHora(r.desde))} → ${esc(fechaHora(r.hasta))}</h3>
    <div class="mini-kpis">${r.ubicaciones.map((u) => `<span><b>${u.productos}</b>${esc(u.nombre)}</span>`).join('')}</div>
    ${imp.yaImportado ? `<p class="aviso">⚠️ Este mismo periodo ya se importó (${esc(fechaHora(imp.yaImportado.fecha))}, ${esc(imp.yaImportado.usuario || '')}). Los traspasos ya se aplicaron, por eso están desactivados.</p>` : ''}
    ${r.avisos.length ? `<details><summary>⚠️ Avisos de lectura <b>${r.avisos.length}</b></summary><ul>${r.avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></details>` : ''}
    <label class="switch"><input type="checkbox" id="o-tras" ${imp.opciones.aplicarTraspasos ? 'checked' : ''}> Mover lotes según los traspasos del reporte</label>
    <label class="switch"><input type="checkbox" id="o-aus" ${imp.opciones.ausentesComoCero ? 'checked' : ''}> Si un producto ya no aparece en una ubicación, tomarlo como agotado</label>
    <div class="mini-kpis">
      <span><b>${nuevos.length}</b>productos nuevos</span>
      <span><b>${tras.length}</b>lotes movidos</span>
      <span><b>${cons.length}</b>descuentos PEPS</span>
      <span><b>${plan.sinFecha.length}</b>sin fecha</span>
    </div>
    ${det('Productos nuevos', nuevos, (p) => `<div class="tabla-f"><span>${esc(p.nombre)}</span><span class="mono">${esc(p.codigo)}</span><span>${p.controlaCaducidad ? `caduca · alerta ${p.diasAlerta} d` : 'no caduca'}</span></div>`)}
    ${det('Lotes que se mueven', tras, (m) => `<div class="tabla-f"><span>${esc(nom(m.codigo))}</span><span>${esc(L.formatoCantidad(m.cantidad, uom(m.codigo)))}</span><span>${esc(cortoUbic(m.ubicacion))} → ${esc(cortoUbic(m.hacia))} · cad. ${esc(L.formatoFecha(m.caducidad))}</span></div>`)}
    ${det('Descuentos por PEPS', cons, (m) => `<div class="tabla-f"><span>${esc(nom(m.codigo))}</span><span>−${esc(L.formatoCantidad(m.cantidad, uom(m.codigo)))}</span><span>${esc(cortoUbic(m.ubicacion))} · cad. ${esc(L.formatoFecha(m.caducidad))}</span></div>`)}
    ${det('Existencias sin fecha', plan.sinFecha, (s) => `<div class="tabla-f"><span>${esc(nom(s.codigo))}</span><span>${esc(L.formatoCantidad(s.cantidad, uom(s.codigo)))}</span><span>${esc(cortoUbic(s.ubicacion))}</span></div>`)}
    ${det('Saldos negativos en Vista (revisar)', plan.negativos, (s) => `<div class="tabla-f"><span>${esc(nom(s.codigo))}</span><span>${esc(L.formatoCantidad(s.saldo, uom(s.codigo)))}</span><span>${esc(cortoUbic(s.ubicacion))}</span></div>`)}
    <div class="acciones"><button class="btn sec" data-accion="cancelar-imp">Cancelar</button><button class="btn" data-accion="aplicar-imp">Aplicar importación</button></div>
  </div>`;
}

async function aplicarImportacion() {
  const imp = E.importacion;
  if (!imp?.plan) return;
  const btn = $('[data-accion="aplicar-imp"]');
  btn.disabled = true;
  btn.textContent = 'Aplicando…';
  // Se recalcula con los datos más recientes por si alguien registró algo mientras tanto
  imp.plan = L.planificarImportacion({ reporte: imp.reporte, productos: D.productos, lotes: D.lotes, stock: D.stock, opciones: imp.opciones });
  const ops = L.opsDeImportacion(imp.plan, { usuario: store.usuario.nombre, archivo: imp.archivo, ubicaciones: imp.reporte.ubicaciones });
  if (await guardar(ops, 'Reporte importado')) {
    const pend = E.importacion.plan.sinFecha.length;
    E.importacion = null;
    $('#vista-previa').innerHTML = `<div class="tarjeta ok-box"><p>✅ Reporte importado.</p>${pend ? `<p>Hay <b>${pend}</b> existencias sin fecha.</p><button class="btn" data-accion="ir" data-vista="agregar">Registrar fechas pendientes</button>` : ''}</div>`;
    $('#archivo').value = '';
  } else {
    btn.disabled = false;
    btn.textContent = 'Aplicar importación';
  }
}

// ------------------------------------------------------------ vista: HISTORIAL
const TIPOS = { alta: 'Alta', consumo: 'Uso', merma: 'Merma', traslado: 'Traslado', ajuste: 'Corrección', apertura: 'Apertura' };
function vHistorial() {
  return `
  <section class="encabezado-vista"><h2>Historial</h2>
    <div class="grupo-btn"><button class="btn sec" data-accion="csv-lotes">Lotes (Excel)</button><button class="btn sec" data-accion="csv-mov">Movimientos (Excel)</button></div>
  </section>
  <div id="merma-mes"></div>
  <div class="buscador"><select id="tipo-mov"><option value="">Todos los movimientos</option>${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}" ${E.tipoMov === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
  <div id="lista-mov"></div>
  ${jefe() ? `  <section class="tarjeta zona-roja">
    <h3>Empezar de cero</h3>
    <p class="ayuda">Borra los datos de la app <b>para todos los usuarios</b>. No se puede deshacer; si quieres respaldo, descarga antes los Excel de arriba.</p>
    <button class="btn rojo" data-accion="reiniciar">Borrar datos…</button>
  </section>` : ''}`;
}

function refrescarHistorial() {
  const mes = L.hoyISO().slice(0, 7);
  const mermas = D.movimientos.filter((m) => m.tipo === 'merma' && String(m.fecha).startsWith(mes));
  const total = mermas.reduce((a, m) => a + (Number(m.importe) || 0), 0);
  $('#merma-mes').innerHTML = `<div class="kpis"><div class="kpi k-vencido"><span class="kpi-n">${L.formatoDinero(total)}</span><span class="kpi-t">Merma registrada este mes (${mermas.length})</span></div></div>`;
  const lista = D.movimientos.filter((m) => !E.tipoMov || m.tipo === E.tipoMov);
  $('#lista-mov').innerHTML = !lista.length ? '<p class="vacio">Sin movimientos.</p>' : `<div class="movs">${lista.map((m) => {
    const p = D.productos[m.codigo];
    return `<div class="mov t-${esc(m.tipo)}">
      <span class="mov-t">${esc(TIPOS[m.tipo] || m.tipo)}${m.origen === 'importacion' ? '<small>reporte</small>' : ''}</span>
      <span class="mov-d"><b>${esc(p?.nombre || m.codigo)}</b><small>${esc(L.formatoCantidad(m.cantidad, p?.uom))} · ${esc(cortoUbic(m.ubicacion))}${m.hacia ? ` → ${esc(cortoUbic(m.hacia))}` : ''}${m.caducidad ? ` · cad. ${esc(L.formatoFecha(m.caducidad))}` : ''}${m.motivo ? ` · ${esc(m.motivo)}` : ''}${m.importe ? ` · ${esc(L.formatoDinero(m.importe))}` : ''}</small></span>
      <span class="mov-u">${esc(m.usuario || '')}<small>${esc(fechaHora(m.fecha))}</small></span>
    </div>`;
  }).join('')}</div>`;
}

function vEquipo() {
  return `
  <section class="encabezado-vista"><h2>Equipo</h2></section>
  <p class="ayuda"><b>Colaborador:</b> registra fechas, usa, mueve y da merma. <b>Encargado:</b> además importa el reporte, configura productos, agrega personas y puede borrar datos. <b>Sin acceso:</b> ya no puede entrar.</p>
  <div id="equipo"></div>
  <form id="form-persona" class="tarjeta form">
    <h4>Agregar persona</h4>
    <div class="fila">
      <label>Usuario<input id="u-nombre" placeholder="Ej. juan" autocapitalize="none" autocomplete="off" required></label>
      <label>Contraseña<input id="u-pass" type="text" minlength="6" placeholder="Mínimo 6 caracteres" autocomplete="off" required></label>
    </div>
    <label>Rol<select id="u-rol"><option value="colaborador">Colaborador</option><option value="encargado">Encargado</option></select></label>
    <button class="btn" type="submit">Agregar</button>
    <p class="ayuda">Es una contraseña temporal: la primera vez que la persona entre, la app le pedirá poner una propia. Pásale los datos en persona o por mensaje privado.</p>
  </form>
`;
}

function refrescarEquipo() {
  const box = $('#equipo');
  if (!box) return;
  const us = (D.usuarios || []).filter((u) => !u.reemplazadoPor).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
  if (!us.length) { box.innerHTML = '<p class="vacio">Todavía nadie ha entrado.</p>'; return; }
  box.innerHTML = `<div class="movs">${us.map((u) => {
    const fijo = config.encargados.includes(String(u.nombre || '').toLowerCase());
    const yo = u.id === store.usuario.uid;
    return `<div class="mov equipo-f">
      <span class="mov-d"><b>${esc(u.nombre || u.email || u.id)}</b><small>${yo ? 'tú' : ''}${u.debeCambiar ? `${yo ? ' · ' : ''}falta que cambie su contraseña` : ''}</small>
        ${!yo && store.modo === 'nube' ? `<button type="button" class="link" data-accion="restablecer" data-id="${esc(u.id)}">🔑 Restablecer contraseña</button>` : ''}</span>
      <span>${fijo || yo || store.modo === 'local'
        ? `<span class="mini">${u.rol === 'encargado' || fijo ? 'Encargado' : 'Colaborador'}</span>`
        : `<select data-rol="${esc(u.id)}">${[['colaborador', 'Colaborador'], ['encargado', 'Encargado'], ['baja', 'Sin acceso']].map(([v, t]) => `<option value="${v}" ${(u.rol || 'colaborador') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`}</span>
    </div>`;
  }).join('')}</div>`;
}

function descargarCSV(nombre, filas) {
  const csv = filas.map((f) => f.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ------------------------------------------------------------ escáner de código de barras
let escaneoActual = null;
const botonEscaner = (destino) => (camaraDisponible()
  ? `<button type="button" class="btn sec icono" data-accion="escanear" data-destino="${destino}" title="Escanear código de barras" aria-label="Escanear código de barras">📷</button>`
  : '');

const productoPorCodigoBarras = (cb) => Object.values(D.productos).find((p) => (p.codigosBarras || []).includes(cb)) || D.productos[cb] || null;

function abrirEscaner(destino, ligarA = '') {
  escaneoActual?.cancelar();
  dialogo(`<h3>Escanear código de barras</h3>
    <div id="escaner" class="escaner"><p class="cargando">Abriendo cámara…</p></div>
    <p class="ayuda">Apunta la cámara al código de barras del producto.</p>
    <div class="acciones"><button type="button" class="btn sec" data-accion="cerrar">Cancelar</button></div>`);
  const e = escanear($('#escaner'));
  escaneoActual = e;
  e.promesa
    .then((cb) => { if (cb) alEscanear(cb, destino, ligarA); })
    .catch((err) => { if ($('#escaner')) $('#escaner').innerHTML = `<p class="error">${esc(err.message || err)}</p>`; });
}

async function ligarCodigo(cb, codigo) {
  const p = D.productos[codigo];
  if (!p) return false;
  const otro = productoPorCodigoBarras(cb);
  if (otro && otro.codigo !== codigo) {
    toast(`Ese código ya está ligado a “${otro.nombre}”.`, 'error');
    return false;
  }
  if ((p.codigosBarras || []).includes(cb)) return true;
  const ops = [{ op: 'update', col: 'productos', id: codigo, data: { codigosBarras: [...(p.codigosBarras || []), cb], actualizadoEn: new Date().toISOString() } }];
  return guardar(ops, `Código ligado a ${p.nombre}`);
}

async function alEscanear(cb, destino, ligarA) {
  if (ligarA) {
    if (await ligarCodigo(cb, ligarA)) setTimeout(() => dialogoProducto(ligarA), 150);
    return;
  }
  const p = productoPorCodigoBarras(cb);
  if (!p) return dialogoElegirParaLigar(cb, destino);
  usarProductoEscaneado(p, destino);
}

function usarProductoEscaneado(p, destino) {
  cerrarDialogo();
  if (destino === 'conteo' && $('#c-tabla')) {
    enfocarProductoConteo(p);
  } else if (destino === 'registrar' && $('#f-prod')) {
    $('#f-prod').value = etiquetaProd(p);
    actualizarInfoProd();
    $('#f-cad').focus();
  } else {
    E.buscar = p.nombre;
    if ($('#buscar')) $('#buscar').value = p.nombre;
    if (E.vista === 'inicio') refrescarInicio();
  }
}

function dialogoElegirParaLigar(cb, destino) {
  dialogo(`<h3>Código nuevo</h3>
    <p class="ayuda">El código <b class="mono">${esc(cb)}</b> todavía no está ligado a ningún producto. Elige cuál es y la próxima vez lo reconocerá solo.</p>
    <div class="buscador"><input type="search" id="buscar-ligar" placeholder="Buscar producto…" autocomplete="off"></div>
    <div id="lista-ligar" class="lista-ligar" data-cb="${esc(cb)}" data-destino="${esc(destino)}"></div>
    <div class="acciones"><button type="button" class="btn sec" data-accion="cerrar">Cancelar</button></div>`);
  refrescarListaLigar();
}

function refrescarListaLigar() {
  const box = $('#lista-ligar');
  if (!box) return;
  const q = norm($('#buscar-ligar')?.value || '');
  const lista = Object.values(D.productos)
    .filter((p) => !q || norm(`${p.nombre} ${p.codigo}`).includes(q))
    .sort((a, b) => (b.controlaCaducidad ? 1 : 0) - (a.controlaCaducidad ? 1 : 0) || a.nombre.localeCompare(b.nombre))
    .slice(0, 40);
  box.innerHTML = lista.length
    ? lista.map((p) => `<button type="button" class="prod" data-accion="ligar-elegido" data-codigo="${esc(p.codigo)}"><span class="prod-n"><b>${esc(p.nombre)}</b><small class="mono">${esc(p.codigo)}</small></span></button>`).join('')
    : '<p class="vacio">Sin resultados.</p>';
}

// ------------------------------------------------------------ etiquetas
function formEtiqueta(id) {
  const l = D.lotes.find((x) => x.id === id);
  if (!l) return;
  const p = D.productos[l.codigo] || {};
  const puedeAbierto = p.vidaAbiertoDias > 0;
  dialogo(`<h3>Imprimir etiqueta: ${esc(p.nombre || l.nombre)}</h3>
    <form id="form-etiqueta" class="form" data-id="${esc(id)}">
      <label>Tipo de etiqueta
        <select id="t-tipo">
          <option value="caducidad">Fecha de caducidad</option>
          ${puedeAbierto ? `<option value="abierto" ${l.abiertoEl ? 'selected' : ''}>Abierto ${l.abiertoEl ? `el ${esc(L.formatoFecha(l.abiertoEl))}` : 'hoy'} (usar antes de…)</option>` : ''}
        </select>
      </label>
      <div class="fila">
        <label>Copias<input id="t-copias" type="number" min="1" max="200" step="1" value="1" inputmode="numeric"></label>
        <label>Impresora
          <select id="t-formato">
            <option value="hoja" ${localStorage.getItem('formatoEtiqueta') !== 'etiquetadora' ? 'selected' : ''}>Hoja carta (varias por hoja)</option>
            <option value="etiquetadora" ${localStorage.getItem('formatoEtiqueta') === 'etiquetadora' ? 'selected' : ''}>Etiquetadora 5 × 3 cm</option>
          </select>
        </label>
      </div>
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="lote" data-id="${esc(id)}">Atrás</button>
        <button type="submit" class="btn">Imprimir</button>
      </div>
    </form>`);
}

function etiquetaDeLote(l, tipo) {
  const p = D.productos[l.codigo] || {};
  const pie = `${cortoUbic(l.ubicacion)} · ${store.usuario.nombre} · ${L.formatoFecha(L.hoyISO())}`;
  if (tipo === 'abierto') {
    const abierto = l.abiertoEl || L.hoyISO();
    const usarAntes = L.fechaEfectiva({ ...l, abiertoEl: abierto }, p);
    return { producto: p.nombre || l.nombre, linea1: `ABIERTO: ${L.formatoFecha(abierto)}`, linea2: `USAR ANTES: ${L.formatoFecha(usarAntes)}`, linea3: `Caducidad: ${L.formatoFecha(l.caducidad)}`, pie };
  }
  return { producto: p.nombre || l.nombre, linea1: `CADUCA: ${L.formatoFecha(l.caducidad)}`, linea2: `Cantidad: ${L.formatoCantidad(l.cantidad, p.uom)}`, linea3: '', pie };
}

// ------------------------------------------------------------ resumen del día
function dialogoResumenDia() {
  const todos = items();
  const n = (nv) => todos.filter((i) => i.estado.nivel === nv);
  const v = n('vencido');
  const u = n('urgente');
  const a = n('alerta');
  const pend = pendientes().length;
  const fila = (i) => `<li class="n-${i.estado.nivel}"><b>${esc(i.producto?.nombre || i.lote.nombre)}</b> · ${esc(L.formatoCantidad(i.lote.cantidad, i.producto?.uom))} · ${esc(cortoUbic(i.lote.ubicacion))} · ${esc(L.textoDias(i.estado.dias))}</li>`;
  const urgentes = [...v, ...u];
  dialogo(`<h3>Resumen de hoy · ${esc(L.formatoFecha(L.hoyISO()))}</h3>
    <div class="kpis">
      <div class="kpi k-vencido"><span class="kpi-n">${v.length}</span><span class="kpi-t">Vencidos</span></div>
      <div class="kpi k-urgente"><span class="kpi-n">${u.length}</span><span class="kpi-t">Vencen en ≤3 días</span></div>
      <div class="kpi k-alerta"><span class="kpi-n">${a.length}</span><span class="kpi-t">En alerta</span></div>
      <div class="kpi k-pend"><span class="kpi-n">${pend}</span><span class="kpi-t">Sin fecha</span></div>
    </div>
    ${urgentes.length
      ? `<h4>Atender hoy</h4><ul class="resumen-lista">${urgentes.slice(0, 15).map(fila).join('')}</ul>${urgentes.length > 15 ? `<p class="ayuda">…y ${urgentes.length - 15} más.</p>` : ''}
         <p class="ayuda">Retira lo vencido y registra la merma. Lo que vence pronto, úsalo primero (PEPS).</p>`
      : '<p class="ok-box tarjeta">✅ Nada vencido ni por vencer en los próximos 3 días.</p>'}
    <div class="acciones">
      <button type="button" class="btn sec" data-accion="compartir">Mandar por WhatsApp</button>
      <button type="button" class="btn" data-accion="ver-urgentes">Ver lista</button>
    </div>`);
}

function mostrarResumenSiToca() {
  const hoy = L.hoyISO();
  if (!D.listo || !D.lotes.length || $('#dlg').open || E.vista !== 'inicio') return;
  if (localStorage.getItem('resumenDia') === hoy) return;
  localStorage.setItem('resumenDia', hoy);
  dialogoResumenDia();
}

// ------------------------------------------------------------ vista: FALTANTES (sistema contra real, en tabla)
const RANGOS_CONTEO = { hoy: 'Hoy', semana: 'Últimos 7 días', mes: 'Este mes', todos: 'Todos' };
const FILTROS_CONTEO = { todos: 'Todos', pendientes: 'Por contar', diferencias: 'Con diferencia' };
const borradorConteo = new Map(); // lo que se va escribiendo y aún no se guarda: "codigo|ubic" -> { sis, real }

function vFaltantes() {
  const us = ubicaciones();
  return `
  <section class="encabezado-vista"><h2>Faltantes</h2><button class="btn sec" data-accion="csv-conteos">Conteos (Excel)</button></section>
  <div id="aviso-conteos"></div>
  <div class="conteo-filtros">
    <select id="c-ubic">${us.map((u) => `<option value="${esc(u.id)}" ${u.id === E.conteo.ubicacion ? 'selected' : ''}>${esc(u.nombre)}</option>`).join('')}</select>
    <select id="c-filtro">${Object.entries(FILTROS_CONTEO).map(([k, v]) => `<option value="${k}" ${E.conteoFiltro === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
  </div>
  <div class="buscador con-boton"><input type="search" id="c-buscar" placeholder="Buscar producto o código…" value="${esc(E.conteoBuscar)}" autocomplete="off">${botonEscaner('conteo')}</div>
  <label class="switch"><input type="checkbox" id="c-todos" ${E.conteoTodos ? 'checked' : ''}> Mostrar también productos sin existencia en Vista</label>
  <p class="ayuda">Escribe la cantidad real que contaste; se guarda sola al pasar al siguiente. La cantidad en sistema viene de Vista y la puedes corregir.</p>
  <div id="c-tabla"></div>
  <section class="encabezado-vista"><h3>Totales</h3>
    <select id="c-rango" class="mini-select">${Object.entries(RANGOS_CONTEO).map(([k, v]) => `<option value="${k}" ${E.conteoRango === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
  </section>
  <div id="conteos-kpis"></div>`;
}

function conteosEnRango() {
  const hoy = L.hoyISO();
  const desde = { hoy, semana: L.sumarDias(hoy, -6), mes: `${hoy.slice(0, 7)}-01`, todos: '' }[E.conteoRango] || '';
  return (D.conteos || []).filter((c) => String(c.dia || '') >= desde);
}

const conteoDeHoy = (codigo, ubic) => {
  const hoy = L.hoyISO();
  return (D.conteos || []).find((c) => c.dia === hoy && c.ubicacion === ubic && c.codigo === codigo);
};

// Valores que se muestran en una fila: lo escrito sin guardar, si no lo guardado hoy, si no lo de Vista.
function valoresFila(codigo, ubic) {
  const k = `${codigo}|${ubic}`;
  const b = borradorConteo.get(k) || {};
  const c = conteoDeHoy(codigo, ubic);
  const s = stockDe(codigo, ubic);
  return {
    sis: b.sis ?? (c ? String(c.sistema) : s ? String(L.r4(s.saldo)) : ''),
    real: b.real ?? (c ? String(c.real) : ''),
    guardado: c,
    sinGuardar: b.sis !== undefined || b.real !== undefined,
  };
}

function celdaResultado(p, sis, real, sinGuardar) {
  if (sis === '' || real === '') return { clase: '', html: '<span class="c-vacio">—</span>' };
  const d = L.diferenciaConteo(sis, real);
  const imp = Math.abs(d * (Number(p?.costo) || 0));
  const dinero = imp ? `<small>${esc(L.formatoDinero(imp))}</small>` : '';
  const marca = sinGuardar ? '<small class="c-sin">sin guardar</small>' : '';
  if (d < 0) return { clase: 'falta', html: `−${esc(L.formatoCantidad(-d))}${dinero}${marca}` };
  if (d > 0) return { clase: 'sobra', html: `+${esc(L.formatoCantidad(d))}${dinero}${marca}` };
  return { clase: 'cuadra', html: `✓${marca}` };
}

function filasConteo() {
  const ubic = E.conteo.ubicacion;
  const codigos = new Set(D.stock.filter((s) => s.ubicacion === ubic && Number(s.saldo) >= L.RESIDUO).map((s) => s.codigo));
  (D.conteos || []).forEach((c) => c.dia === L.hoyISO() && c.ubicacion === ubic && codigos.add(c.codigo));
  E.conteoExtra.forEach((c) => codigos.add(c));
  if (E.conteoTodos) Object.keys(D.productos).forEach((c) => codigos.add(c));
  let filas = [...codigos].map((codigo) => ({ codigo, p: D.productos[codigo], v: valoresFila(codigo, ubic) }));
  if (E.conteoBuscar) {
    const q = norm(E.conteoBuscar);
    filas = filas.filter(({ codigo, p }) => norm(`${p?.nombre || ''} ${codigo} ${p?.categoria || ''} ${(p?.codigosBarras || []).join(' ')}`).includes(q));
  }
  if (E.conteoFiltro === 'pendientes') filas = filas.filter((f) => !f.v.guardado);
  if (E.conteoFiltro === 'diferencias') filas = filas.filter((f) => f.v.guardado && f.v.guardado.diferencia !== 0);
  filas.sort((a, b) => String(a.p?.categoria || '').localeCompare(String(b.p?.categoria || '')) || String(a.p?.nombre || a.codigo).localeCompare(String(b.p?.nombre || b.codigo)));
  return filas;
}

function refrescarFaltantes() {
  const box = $('#c-tabla');
  if (!box) return;
  $('#aviso-conteos').innerHTML = D.conteosError
    ? `<p class="aviso">${D.conteosError === 'permiso'
      ? 'Para guardar conteos falta actualizar las reglas de Firestore (pídele al encargado que pegue las reglas nuevas en Firebase).'
      : `No se pudieron cargar los conteos: ${esc(D.conteosError)}`}</p>`
    : '';

  // Recordar en qué casilla estaba el cursor para regresarlo después de redibujar.
  const act = document.activeElement;
  const foco = act?.dataset?.campo ? { k: act.dataset.k, campo: act.dataset.campo, ini: act.selectionStart, fin: act.selectionEnd } : null;

  const filas = filasConteo();
  const ubic = E.conteo.ubicacion;
  if (!filas.length) {
    box.innerHTML = `<p class="vacio">${!D.stock.length && !E.conteoTodos
      ? 'Importa el reporte de Vista para ver la lista, o marca “Mostrar también productos sin existencia en Vista”.'
      : E.conteoFiltro === 'pendientes' ? `Ya se contó todo lo de ${esc(nomUbic(ubic))} hoy. 🎉` : 'Nada que mostrar con estos filtros.'}</p>`;
  } else {
    let cat = null;
    box.innerHTML = `<div class="tabla-conteo"><table>
      <thead><tr><th>Producto</th><th>Sistema</th><th>Real</th><th>Resultado</th></tr></thead>
      <tbody>${filas.map(({ codigo, p, v }) => {
        const k = `${codigo}|${ubic}`;
        const r = celdaResultado(p, v.sis, v.real, v.sinGuardar);
        const cab = p?.categoria !== cat ? `<tr class="c-cat"><td colspan="4">${esc(p?.categoria || 'Sin categoría')}</td></tr>` : '';
        cat = p?.categoria;
        return `${cab}<tr data-fila="${esc(k)}" class="${v.guardado ? 'contado' : ''}">
          <td class="c-prod"><b>${esc(p?.nombre || codigo)}</b><small><span class="mono">${esc(codigo)}</span>${p?.uom ? ` · ${esc(p.uom)}` : ''}${v.guardado ? ` · ${esc(v.guardado.usuario || '')}${jefe() ? ` · <button type="button" class="link" data-accion="borrar-conteo" data-id="${esc(v.guardado.id)}">borrar</button>` : ''}` : ''}</small></td>
          <td><input data-campo="sis" data-k="${esc(k)}" data-codigo="${esc(codigo)}" type="number" step="any" min="0" inputmode="decimal" enterkeyhint="next" value="${esc(v.sis)}" aria-label="Sistema ${esc(p?.nombre || codigo)}"></td>
          <td><input data-campo="real" data-k="${esc(k)}" data-codigo="${esc(codigo)}" type="number" step="any" min="0" inputmode="decimal" enterkeyhint="next" value="${esc(v.real)}" aria-label="Real ${esc(p?.nombre || codigo)}"></td>
          <td class="c-res ${r.clase}">${r.html}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
    if (foco) {
      const el = box.querySelector(`input[data-campo="${foco.campo}"][data-k="${CSS.escape(foco.k)}"]`);
      if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(foco.ini, foco.fin); } catch { /* number inputs */ } }
    }
  }

  // Totales del periodo
  const lista = conteosEnRango();
  const falt = lista.filter((c) => c.diferencia < 0);
  const sobr = lista.filter((c) => c.diferencia > 0);
  const cuad = lista.length - falt.length - sobr.length;
  const suma = (arr) => arr.reduce((a, c) => a + (Number(c.importe) || 0), 0);
  $('#conteos-kpis').innerHTML = `<div class="kpis">
    <div class="kpi k-vencido"><span class="kpi-n">${falt.length}</span><span class="kpi-t">Con faltante</span>${falt.length ? `<span class="kpi-x">${L.formatoDinero(-suma(falt))}</span>` : ''}</div>
    <div class="kpi k-ok"><span class="kpi-n">${sobr.length}</span><span class="kpi-t">Con sobrante</span>${sobr.length ? `<span class="kpi-x">${L.formatoDinero(suma(sobr))}</span>` : ''}</div>
    <div class="kpi k-pend"><span class="kpi-n">${cuad}</span><span class="kpi-t">Cuadran</span></div>
    <div class="kpi k-neutro"><span class="kpi-n">${L.formatoDinero(suma(lista))}</span><span class="kpi-t">Diferencia total</span></div>
  </div>`;
}

// Al escribir: guarda el borrador y actualiza solo el resultado de esa fila (sin redibujar la tabla).
function alEscribirConteo(input) {
  const k = input.dataset.k;
  const b = { ...(borradorConteo.get(k) || {}) };
  b[input.dataset.campo] = input.value;
  borradorConteo.set(k, b);
  const tr = input.closest('tr');
  const v = valoresFila(input.dataset.codigo, E.conteo.ubicacion);
  const r = celdaResultado(D.productos[input.dataset.codigo], v.sis, v.real, true);
  const td = $('.c-res', tr);
  td.className = `c-res ${r.clase}`;
  td.innerHTML = r.html;
}

// Al salir de la casilla: si la fila tiene sistema y real, se guarda.
async function guardarFilaConteo(input) {
  const codigo = input.dataset.codigo;
  const ubicacion = E.conteo.ubicacion;
  const k = input.dataset.k;
  if (!borradorConteo.has(k)) return;
  const v = valoresFila(codigo, ubicacion);
  if (v.sis === '' || v.real === '') return;
  const sistema = Number(v.sis);
  const real = Number(v.real);
  if (!(sistema >= 0) || !(real >= 0)) return toast('Cantidad inválida.', 'error');
  const g = v.guardado;
  if (g && Number(g.sistema) === L.r4(sistema) && Number(g.real) === L.r4(real)) { borradorConteo.delete(k); return; }
  const p = D.productos[codigo] || { codigo, nombre: codigo };
  const d = L.diferenciaConteo(sistema, real);
  const escrito = { ...borradorConteo.get(k) };
  const ok = await guardar(L.opsConteo({ producto: p, ubicacion, sistema, real }, store.usuario.nombre),
    `${p.nombre}: ${d < 0 ? `faltan ${L.formatoCantidad(-d, p.uom)}` : d > 0 ? `sobran ${L.formatoCantidad(d, p.uom)}` : 'cuadra'}`);
  if (ok) {
    const b = borradorConteo.get(k);
    // Solo se limpia si no se volvió a escribir mientras se guardaba.
    if (b && b.sis === escrito.sis && b.real === escrito.real) borradorConteo.delete(k);
    refrescarFaltantes();
  }
}

// Enter en una casilla "Real" pasa a la de abajo.
function siguienteReal(input) {
  const todos = $$('#c-tabla input[data-campo="real"]');
  const i = todos.indexOf(input);
  if (input.dataset.campo === 'sis') { $('input[data-campo="real"]', input.closest('tr'))?.focus(); return; }
  if (i >= 0 && todos[i + 1]) { todos[i + 1].focus(); todos[i + 1].select?.(); } else input.blur();
}

function enfocarProductoConteo(p) {
  E.conteoExtra.add(p.codigo);
  E.conteoBuscar = p.nombre;
  if ($('#c-buscar')) $('#c-buscar').value = p.nombre;
  if (E.conteoFiltro !== 'todos') { E.conteoFiltro = 'todos'; if ($('#c-filtro')) $('#c-filtro').value = 'todos'; }
  refrescarFaltantes();
  $(`#c-tabla input[data-campo="real"][data-codigo="${CSS.escape(p.codigo)}"]`)?.focus();
}

// ------------------------------------------------------------ navegación y render
const VISTAS = {
  inicio: { titulo: 'Inicio', icono: '⏱️', render: vInicio, refrescar: refrescarInicio },
  agregar: { titulo: 'Registrar', icono: '➕', render: vAgregar, refrescar: refrescarAgregar },
  productos: { titulo: 'Productos', icono: '📦', render: vProductos, refrescar: refrescarProductos },
  importar: { titulo: 'Importar', icono: '📄', render: vImportar, refrescar: refrescarImportar, soloJefe: true },
  faltantes: { titulo: 'Faltantes', icono: '⚖️', render: vFaltantes, refrescar: refrescarFaltantes },
  historial: { titulo: 'Historial', icono: '🕘', render: vHistorial, refrescar: refrescarHistorial },
  equipo: { titulo: 'Equipo', icono: '👥', render: vEquipo, refrescar: refrescarEquipo, soloJefe: true },
};
const vistasVisibles = () => Object.entries(VISTAS).filter(([, v]) => !v.soloJefe || jefe());

function renderNav() {
  const urg = items().filter((i) => i.estado.nivel === 'vencido' || i.estado.nivel === 'urgente').length;
  const pend = pendientes().length;
  const badge = { inicio: urg, agregar: pend };
  const visibles = vistasVisibles();
  $('#nav').style.setProperty('--columnas', visibles.length);
  $('#nav').innerHTML = visibles.map(([k, v]) => `<button class="${E.vista === k ? 'activo' : ''}" data-accion="ir" data-vista="${k}">
    <span class="ico">${v.icono}</span><span>${v.titulo}</span>${badge[k] ? `<span class="badge ${k === 'inicio' ? 'rojo' : ''}">${badge[k] > 99 ? '99+' : badge[k]}</span>` : ''}</button>`).join('');
}

function render() {
  $('#vista').innerHTML = VISTAS[E.vista].render();
  VISTAS[E.vista].refrescar();
  renderNav();
  mostrarResumenSiToca();
}

function alCambiarDatos() {
  if (!$('#vista').firstElementChild) return;
  VISTAS[E.vista].refrescar();
  renderNav();
  refrescarListaLigar();
  mostrarResumenSiToca();
}

function ir(vista) {
  if (!VISTAS[vista] || (VISTAS[vista].soloJefe && !jefe())) vista = 'inicio';
  E.vista = vista;
  E.nivel = null;
  render();
  window.scrollTo({ top: 0 });
  history.replaceState(null, '', `#${vista}`);
}

// ------------------------------------------------------------ eventos
const ACCIONES = {
  ir: (d) => ir(d.vista),
  ubic: (d) => { E.ubic = d.id; VISTAS[E.vista].refrescar(); $$('.chip').forEach((c) => c.classList.toggle('activo', c.dataset.id === d.id)); },
  nivel: (d) => { E.nivel = E.nivel === d.nivel ? null : d.nivel; refrescarInicio(); },
  lote: (d) => dialogoLote(d.id),
  cerrar: () => cerrarDialogo(),
  'f-salida': (d) => formSalida(d.id, d.tipo),
  'f-mover': (d) => formMover(d.id),
  'f-editar': (d) => formEditar(d.id),
  abrir: async (d) => {
    const l = D.lotes.find((x) => x.id === d.id);
    if (await guardar(L.opsAbrirLote({ lote: l }, store.usuario.nombre), 'Marcado como abierto')) setTimeout(() => dialogoLote(d.id), 150);
  },
  producto: (d) => dialogoProducto(d.codigo),
  'nuevo-producto': () => dialogoProducto(null),
  'lote-de': (d) => { cerrarDialogo(); E.agregar.codigo = d.codigo; ir('agregar'); },
  prefill: (d) => {
    E.agregar.codigo = d.codigo;
    E.agregar.ubicacion = d.ubic;
    $('#f-prod').value = etiquetaProd(D.productos[d.codigo]);
    $('#f-ubic').value = d.ubic;
    actualizarInfoProd();
    $('#f-unidad').value = '1';
    $('#f-cant').value = d.cant;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    $('#f-cad').focus();
  },
  compartir: async () => {
    const lista = filtrarUbic(items(), (i) => i.lote.ubicacion);
    const texto = L.textoResumen({ items: lista, sucursal: nombreSucursal, ubicaciones: ubicaciones() });
    if (navigator.share) {
      try { await navigator.share({ text: texto }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank');
  },
  escanear: (d) => abrirEscaner(d.destino),
  'ligar-cb': (d) => abrirEscaner('producto', d.codigo),
  'ligar-elegido': async (d) => {
    const box = $('#lista-ligar');
    const cb = box.dataset.cb;
    const destino = box.dataset.destino;
    if (await ligarCodigo(cb, d.codigo)) usarProductoEscaneado(D.productos[d.codigo], destino);
  },
  'quitar-cb': async (d) => {
    if (!jefe()) return toast(SOLO_JEFE, 'error');
    const p = D.productos[d.codigo];
    const ops = [{ op: 'update', col: 'productos', id: d.codigo, data: { codigosBarras: (p.codigosBarras || []).filter((c) => c !== d.cb), actualizadoEn: new Date().toISOString() } }];
    if (await guardar(ops, 'Código quitado')) setTimeout(() => dialogoProducto(d.codigo), 150);
  },
  'f-etiqueta': (d) => formEtiqueta(d.id),
  'borrar-conteo': (d) => {
    if (!jefe()) return toast(SOLO_JEFE, 'error');
    const c = (D.conteos || []).find((x) => x.id === d.id);
    if (!c) return;
    dialogo(`<h3>Borrar conteo</h3>
      <p>¿Borrar el conteo de <b>${esc(D.productos[c.codigo]?.nombre || c.nombre || c.codigo)}</b> (${esc(cortoUbic(c.ubicacion))}, ${esc(fechaHora(c.fecha))})?</p>
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="cerrar">Cancelar</button>
        <button type="button" class="btn rojo" data-accion="borrar-conteo-ok" data-id="${esc(c.id)}">Borrar</button>
      </div>`);
  },
  'borrar-conteo-ok': async (d) => {
    if (await guardar([{ op: 'delete', col: 'conteos', id: d.id }], 'Conteo borrado')) cerrarDialogo();
  },
  'csv-conteos': () => {
    const filas = [['Fecha', 'Código', 'Producto', 'Ubicación', 'Unidad', 'En sistema', 'Real', 'Diferencia', 'Resultado', 'Costo unitario', 'Importe', 'Contó', 'Nota']];
    for (const c of conteosEnRango()) {
      const p = D.productos[c.codigo];
      filas.push([c.fecha, c.codigo, p?.nombre || c.nombre || '', nomUbic(c.ubicacion), p?.uom || c.uom || '', c.sistema, c.real, c.diferencia, c.diferencia < 0 ? 'Faltante' : c.diferencia > 0 ? 'Sobrante' : 'Cuadra', c.costoUnitario || '', c.importe || '', c.usuario || '', c.nota || '']);
    }
    descargarCSV(`faltantes_${E.conteoRango}_${L.hoyISO()}.csv`, filas);
  },
  restablecer: (d) => {
    if (!jefe()) return toast(SOLO_JEFE, 'error');
    const u = D.usuarios.find((x) => x.id === d.id);
    if (!u) return;
    dialogo(`<h3>Restablecer contraseña de ${esc(u.nombre)}</h3>
      <form id="form-restablecer" class="form" data-id="${esc(u.id)}">
        <p class="ayuda">Escribe una contraseña temporal y pásasela a ${esc(u.nombre)}. Al entrar, la app le pedirá poner una propia. Su contraseña anterior deja de funcionar. Su historial no se pierde.</p>
        <label>Contraseña temporal<input id="r-pass" type="text" minlength="6" autocomplete="off" required placeholder="Mínimo 6 caracteres"></label>
        <div class="acciones">
          <button type="button" class="btn sec" data-accion="cerrar">Cancelar</button>
          <button type="submit" class="btn">Restablecer</button>
        </div>
      </form>`);
  },
  'resumen-dia': () => dialogoResumenDia(),
  'ver-urgentes': () => { cerrarDialogo(); if (E.vista !== 'inicio') ir('inicio'); E.nivel = null; E.buscar = ''; if ($('#buscar')) $('#buscar').value = ''; refrescarInicio(); },
  'cancelar-imp': () => { E.importacion = null; $('#vista-previa').innerHTML = ''; $('#archivo').value = ''; },
  'aplicar-imp': () => aplicarImportacion(),
  'csv-lotes': () => {
    const filas = [['Código', 'Producto', 'Ubicación', 'Cantidad', 'Unidad', 'Caducidad', 'Días', 'Estado', 'Abierto el', 'Registró', 'Nota']];
    for (const i of items()) filas.push([i.lote.codigo, i.producto?.nombre || i.lote.nombre, nomUbic(i.lote.ubicacion), i.lote.cantidad, i.producto?.uom || '', i.estado.fecha, i.estado.dias, L.NIVELES[i.estado.nivel].etiqueta, i.lote.abiertoEl || '', i.lote.creadoPor || '', i.lote.nota || '']);
    descargarCSV(`lotes_${L.hoyISO()}.csv`, filas);
  },
  'csv-mov': () => {
    const filas = [['Fecha', 'Tipo', 'Código', 'Producto', 'Cantidad', 'Unidad', 'Ubicación', 'Hacia', 'Caducidad', 'Motivo', 'Importe', 'Usuario', 'Origen']];
    for (const m of D.movimientos) {
      const p = D.productos[m.codigo];
      filas.push([m.fecha, TIPOS[m.tipo] || m.tipo, m.codigo, p?.nombre || '', m.cantidad, p?.uom || '', nomUbic(m.ubicacion), m.hacia ? nomUbic(m.hacia) : '', m.caducidad || '', m.motivo || '', m.importe || '', m.usuario || '', m.origen || '']);
    }
    descargarCSV(`movimientos_${L.hoyISO()}.csv`, filas);
  },
  salir: async () => { await store.logout(); },
  reiniciar: () => (!jefe() ? toast(SOLO_JEFE, 'error') : dialogo(`
    <h3>Borrar datos y empezar de cero</h3>
    <form id="form-reiniciar" class="form">
      <p class="ayuda">Elige qué quieres borrar. Esto afecta a <b>todos</b> los que usan la app.</p>
      <label class="switch"><input type="checkbox" name="col" value="lotes" checked> Lotes y fechas de caducidad</label>
      <label class="switch"><input type="checkbox" name="col" value="movimientos" checked> Historial de movimientos y mermas</label>
      <label class="switch"><input type="checkbox" name="col" value="stock,importaciones" checked> Existencias e importaciones de Vista</label>
      <label class="switch"><input type="checkbox" name="col" value="conteos"> Conteos de faltantes y sobrantes</label>
      <label class="switch"><input type="checkbox" name="col" value="productos"> Productos y su configuración (días de aviso, presentaciones…)</label>
      <label><span>Escribe <b>BORRAR</b> para confirmar</span><input id="r-confirma" autocomplete="off" autocapitalize="characters"></label>
      <div class="acciones">
        <button type="button" class="btn sec" data-accion="cerrar">Cancelar</button>
        <button type="submit" class="btn rojo">Borrar</button>
      </div>
    </form>`)),
};

document.addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-accion]');
  if (!el) return;
  const fn = ACCIONES[el.dataset.accion];
  if (fn) { ev.preventDefault(); fn(el.dataset, el); }
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && ev.target.matches('article[data-accion]')) ev.target.click();
  if (ev.key === 'Enter' && ev.target.dataset?.campo && ev.target.closest('#c-tabla')) { ev.preventDefault(); siguienteReal(ev.target); }
});
document.addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.id === 'buscar') { E.buscar = t.value; refrescarInicio(); }
  if (t.id === 'buscar-prod') { E.buscarProd = t.value; refrescarProductos(); }
  if (t.id === 'f-prod') actualizarInfoProd();
  if (t.dataset?.campo && t.closest('#c-tabla')) alEscribirConteo(t);
  if (t.id === 'c-buscar') { E.conteoBuscar = t.value; refrescarFaltantes(); }
  if (t.id === 'buscar-ligar') refrescarListaLigar();
  if (t.id === 's-cant' && $('#s-importe')) {
    const f = $('#form-salida');
    const l = D.lotes.find((x) => x.id === f.dataset.id);
    $('#s-importe').textContent = L.formatoDinero(Number(t.value) * (D.productos[l.codigo]?.costo || 0));
  }
});
// Al salir de una casilla de la tabla de conteo se guarda la fila (no se usa "change"
// porque la tabla se puede redibujar mientras se escribe).
document.addEventListener('focusout', (ev) => {
  const t = ev.target;
  if (t.dataset?.campo && t.closest('#c-tabla')) guardarFilaConteo(t);
});
document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.id === 'solo-caducan') { E.soloCaducan = t.checked; refrescarProductos(); }
  if (t.id === 'f-ubic') actualizarInfoProd();
  if (t.id === 'c-ubic') { E.conteo.ubicacion = t.value; refrescarFaltantes(); }
  if (t.id === 'c-filtro') { E.conteoFiltro = t.value; refrescarFaltantes(); }
  if (t.id === 'c-todos') { E.conteoTodos = t.checked; refrescarFaltantes(); }
  if (t.id === 'c-rango') { E.conteoRango = t.value; refrescarFaltantes(); }
  if (t.id === 'tipo-mov') { E.tipoMov = t.value; refrescarHistorial(); }
  if (t.dataset.rol) {
    store.cambiarRol(t.dataset.rol, t.value)
      .then(() => toast('Rol actualizado', 'ok'))
      .catch((e) => { toast(`No se pudo cambiar: ${e.message || e}`, 'error'); refrescarEquipo(); });
  }
  if (t.id === 'archivo') cargarArchivo(t.files[0]);
  if (t.id === 'o-tras' || t.id === 'o-aus') {
    E.importacion.opciones = { aplicarTraspasos: $('#o-tras').checked, ausentesComoCero: $('#o-aus').checked };
    planYVista();
  }
});
document.addEventListener('submit', async (ev) => {
  const f = ev.target;
  if (f.id === 'form-lote') return guardarLote(ev);
  ev.preventDefault();
  const usuario = store.usuario.nombre;
  if (f.id === 'form-prod') return guardarProducto(f);
  if (f.id === 'form-restablecer') {
    if (!jefe()) return toast(SOLO_JEFE, 'error');
    const pass = $('#r-pass').value;
    if (pass.length < 6) return toast('La contraseña debe tener al menos 6 caracteres.', 'error');
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    btn.textContent = 'Restableciendo…';
    try {
      await store.restablecerContrasena(f.dataset.id, pass);
      cerrarDialogo();
      toast('Listo. Pásale la contraseña temporal; al entrar le pedirá cambiarla.', 'ok');
    } catch (e) {
      console.error(e);
      toast(`No se pudo restablecer: ${e.message || e}`, 'error');
      btn.disabled = false;
      btn.textContent = 'Restablecer';
    }
    return;
  }
  if (f.id === 'form-persona') {
    if (!jefe()) return toast(SOLO_JEFE, 'error');
    const nombre = $('#u-nombre').value.trim().toLowerCase();
    const pass = $('#u-pass').value;
    if (!/^[a-z0-9._-]+$/.test(nombre)) return toast('El usuario solo puede llevar letras sin acento, números, punto o guion (sin espacios).', 'error');
    if (pass.length < 6) return toast('La contraseña debe tener al menos 6 caracteres.', 'error');
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    btn.textContent = 'Agregando…';
    try {
      await store.crearUsuario(nombre, pass, $('#u-rol').value);
      toast(`Listo: ${nombre} ya puede entrar.`, 'ok');
      f.reset();
    } catch (e) {
      console.error(e);
      toast(`No se pudo agregar: ${e.message || e}`, 'error');
    }
    btn.disabled = false;
    btn.textContent = 'Agregar';
    return;
  }
  if (f.id === 'form-etiqueta') {
    const l = D.lotes.find((x) => x.id === f.dataset.id);
    if (!l) return toast('Ese lote ya no existe.', 'error');
    const copias = Math.min(200, Math.max(1, parseInt($('#t-copias').value, 10) || 1));
    const formato = $('#t-formato').value;
    localStorage.setItem('formatoEtiqueta', formato);
    const etq = etiquetaDeLote(l, $('#t-tipo').value);
    cerrarDialogo();
    imprimirEtiquetas(Array.from({ length: copias }, () => etq), formato);
    return;
  }
  if (f.id === 'form-reiniciar') {
    if (!jefe()) return toast(SOLO_JEFE, 'error');
    const cols = $$('input[name=col]:checked', f).flatMap((c) => c.value.split(','));
    if (!cols.length) return toast('Marca al menos una opción.', 'error');
    if ($('#r-confirma').value.trim().toUpperCase() !== 'BORRAR') return toast('Escribe BORRAR para confirmar.', 'error');
    const btn = $('button[type=submit]', f);
    btn.disabled = true;
    btn.textContent = 'Borrando…';
    try {
      const n = await store.borrar(cols);
      cerrarDialogo();
      E.importacion = null;
      toast(`Listo, se borraron ${n} registros.`, 'ok');
      ir('inicio');
    } catch (e) {
      console.error(e);
      toast(`No se pudo borrar: ${e.message || e}`, 'error');
      btn.disabled = false;
      btn.textContent = 'Borrar';
    }
    return;
  }
  const l = D.lotes.find((x) => x.id === f.dataset.id);
  if (!l) return toast('Ese lote ya no existe.', 'error');
  if (f.id === 'form-salida') {
    const cant = Number($('#s-cant').value);
    if (!(cant > 0)) return toast('Cantidad inválida.', 'error');
    const tipo = f.dataset.tipo;
    const ops = L.opsSalida({ lote: l, cantidad: cant, tipo, motivo: tipo === 'merma' ? $('#s-motivo').value : '', producto: D.productos[l.codigo], stockDoc: stockDe(l.codigo, l.ubicacion) }, usuario);
    if (await guardar(ops, tipo === 'merma' ? 'Merma registrada' : 'Uso registrado')) cerrarDialogo();
  }
  if (f.id === 'form-mover') {
    const cant = Number($('#m-cant').value);
    const hacia = $('#m-hacia').value;
    if (!(cant > 0)) return toast('Cantidad inválida.', 'error');
    const ops = L.opsTraslado({ lote: l, cantidad: cant, hacia, stockOrigen: stockDe(l.codigo, l.ubicacion), stockDestino: stockDe(l.codigo, hacia), lotes: D.lotes }, usuario);
    if (await guardar(ops, ops.fusion ? 'Movido y sumado al lote con la misma fecha' : 'Lote movido')) cerrarDialogo();
  }
  if (f.id === 'form-editar') {
    const nueva = Number($('#e-cant').value);
    const disp = disponible(l.codigo, l.ubicacion, l.id);
    if (disp !== null && nueva > disp + L.EPS) return toast(mensajeExceso(disp, D.productos[l.codigo]?.uom, l.ubicacion), 'error');
    const ops = L.opsEditarLote({ lote: l, cantidad: nueva, caducidad: $('#e-cad').value, nota: $('#e-nota').value.trim(), lotes: D.lotes }, usuario);
    if (await guardar(ops, ops.fusion ? 'Listo: se juntó con el lote de la misma fecha' : 'Lote corregido')) cerrarDialogo();
  }
});
$('#dlg').addEventListener('click', (ev) => { if (ev.target.id === 'dlg') cerrarDialogo(); });
$('#dlg').addEventListener('close', () => { escaneoActual?.cancelar(); escaneoActual = null; });

// ------------------------------------------------------------ login y arranque
function pantallaLogin(error = '') {
  $('#app').classList.add('sin-sesion');
  $('#usuario').innerHTML = '';
  $('#vista').innerHTML = '';
  cerrarDialogo();
  $('#login').innerHTML = `
  <form id="form-login" class="tarjeta form login">
    <img src="icon-192.png" alt="" width="72" height="72">
    <h1>Caducidades</h1>
    <p class="ayuda">${esc(nombreSucursal)}</p>
    <label>Usuario<input id="l-user" autocomplete="username" required autocapitalize="none"></label>
    <label>Contraseña<input id="l-pass" type="password" autocomplete="current-password" required></label>
    ${error ? `<p class="error">${esc(error)}</p>` : ''}
    <button class="btn grande" type="submit">Entrar</button>
  </form>`;
  $('#form-login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const b = $('#form-login button');
    b.disabled = true;
    b.textContent = 'Entrando…';
    try {
      await store.login($('#l-user').value, $('#l-pass').value);
    } catch (e) {
      const msg = /invalid|wrong|not-found|credential/i.test(e.code || '') ? 'Usuario o contraseña incorrectos.' : /network/i.test(e.code || '') ? 'Sin conexión. Intenta de nuevo.' : e.message;
      pantallaLogin(msg);
    }
  }, true);
}

function pantallaCambioContrasena(error = '') {
  $('#app').classList.add('sin-sesion');
  $('#login').innerHTML = `
  <form id="form-cambio" class="tarjeta form login">
    <img src="icon-192.png" alt="" width="72" height="72">
    <h1>Hola, ${esc(store.usuario.nombre)}</h1>
    <p class="ayuda">Entraste con una contraseña temporal. Pon una contraseña tuya para continuar. Solo tú la vas a saber.</p>
    <label>Contraseña nueva<input id="c-pass" type="password" autocomplete="new-password" minlength="6" required></label>
    <label>Repítela<input id="c-pass2" type="password" autocomplete="new-password" minlength="6" required></label>
    ${error ? `<p class="error">${esc(error)}</p>` : ''}
    <button class="btn grande" type="submit">Guardar y entrar</button>
    <button class="link" type="button" data-accion="salir">Salir</button>
  </form>`;
  $('#form-cambio').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const a = $('#c-pass').value;
    if (a.length < 6) return pantallaCambioContrasena('La contraseña debe tener al menos 6 caracteres.');
    if (a !== $('#c-pass2').value) return pantallaCambioContrasena('Las dos contraseñas no coinciden.');
    const b = $('#form-cambio button[type=submit]');
    b.disabled = true;
    b.textContent = 'Guardando…';
    try {
      await store.cambiarMiContrasena(a);
      toast('Contraseña guardada', 'ok');
      entrar(store.usuario);
    } catch (e) {
      console.error(e);
      pantallaCambioContrasena(e.message || String(e));
    }
  }, true);
}

function actualizarConexion() {
  $('#conexion').className = navigator.onLine ? 'en-linea' : 'sin-linea';
  $('#conexion').textContent = navigator.onLine ? '' : 'Sin conexión · los cambios se guardan y se sincronizan después';
}

let mensajeSalida = '';
function entrar(u) {
  $('#app').classList.remove('sin-sesion');
  $('#login').innerHTML = '';
  $('#usuario').innerHTML = `${esc(u.nombre)}<small>${jefe() ? 'Encargado' : 'Colaborador'}</small>${store.modo === 'nube' ? ' <button class="link" data-accion="salir">Salir</button>' : ''}`;
  const h = location.hash.slice(1);
  E.vista = VISTAS[h] && (!VISTAS[h].soloJefe || jefe()) ? h : 'inicio';
  render();
}

async function iniciar() {
  $('#arranque')?.remove();
  $('#sucursal').textContent = nombreSucursal;
  try {
    store = await crearStore();
  } catch (e) {
    console.error(e);
    $('#app').classList.remove('sin-sesion');
    $('#vista').innerHTML = `<div class="tarjeta"><p class="error">No se pudo iniciar la app.</p><p>${esc(e.message || e)}</p><p class="ayuda">Si acabas de cambiar firebase-config.js, revisa que esté completo. Si no, revisa tu internet y recarga.</p></div>`;
    return;
  }
  D = store.datos;
  store.onError = (e) => toast(/permission/i.test(e.code || e.message) ? 'Sin permiso para esa operación (revisa las reglas de Firestore).' : `Error: ${e.message || e}`, 'error');
  if (store.modo === 'local') $('#modo').innerHTML = '<span class="modo-prueba">Modo prueba: los datos solo se guardan en este dispositivo</span>';
  store.suscribir(alCambiarDatos);
  store.onAuth((u) => {
    if (!u) { pantallaLogin(mensajeSalida); mensajeSalida = ''; return; }
    if (u.rol === 'baja') {
      mensajeSalida = 'Tu acceso a la app fue retirado, o tu contraseña fue restablecida. Habla con un encargado.';
      $('#app').classList.add('sin-sesion');
      store.logout();
      return;
    }
    if (u.debeCambiar) return pantallaCambioContrasena();
    entrar(u);
  });
  window.addEventListener('online', actualizarConexion);
  window.addEventListener('offline', actualizarConexion);
  actualizarConexion();
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}
iniciar();
