// Reglas de negocio: caducidades, semáforo, PEPS y conciliación con el reporte de Vista.
// Todo aquí es "puro" (no toca la base de datos): devuelve operaciones que la capa de datos ejecuta.

export const EPS = 0.01;          // tolerancia para comparar cantidades
export const RESIDUO = 0.05;      // saldos menores a esto se toman como 0 (p. ej. 0.0005 L de jarabe)

export const UBICACIONES_BASE = [
  { id: 'ALMACEN', nombre: 'Almacén general', corto: 'Almacén' },
  { id: 'SPYRAL', nombre: 'Spyral', corto: 'Spyral' },
  { id: 'PUNTOVENTA', nombre: 'Punto de venta (Dulcería)', corto: 'Dulcería' },
];

export const NIVELES = {
  vencido: { etiqueta: 'Vencido', orden: 0 },
  urgente: { etiqueta: 'Vence pronto', orden: 1 },
  alerta: { etiqueta: 'En alerta', orden: 2 },
  ok: { etiqueta: 'En tiempo', orden: 3 },
};

export const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;

export function nuevoId(prefijo = '') {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${prefijo}${Date.now().toString(36)}${rnd}`;
}

// ---------- Fechas ----------
export function hoyISO(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function aFecha(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function sumarDias(iso, dias) {
  const f = aFecha(iso);
  f.setDate(f.getDate() + Number(dias));
  return hoyISO(f);
}

export function diasHasta(iso, hoy = new Date()) {
  if (!iso) return Infinity;
  const h = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  return Math.round((aFecha(iso) - h) / 86400000);
}

export function formatoFecha(iso) {
  if (!iso) return '—';
  const f = aFecha(iso);
  return f.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function textoDias(dias) {
  if (dias === Infinity) return 'sin fecha';
  if (dias < -1) return `venció hace ${-dias} días`;
  if (dias === -1) return 'venció ayer';
  if (dias === 0) return 'vence hoy';
  if (dias === 1) return 'vence mañana';
  return `vence en ${dias} días`;
}

// ---------- Productos ----------
const RE_NO_CADUCA = /^(\(c\)\s*)?(vaso|tapa|charola|canasta|cajita|servilleta|bolsa|tarjeta|book|popote|cuchara|envase|contenedor)\b/i;
const RE_PERECEDERO = /^(leche|queso|salchicha|pan|base|crema|yogur)\b|\b(salchicha|rich|lacteo)/i;
const CATS_SIN_CADUCIDAD = ['CAFE / ENVASES', 'DUL / PROMO', 'PROD SIN INGRESOS', 'JARCERIA'];

/** Sugerencia inicial al dar de alta un producto que llega en el reporte. */
export function sugerirControl({ categoria = '', nombre = '', uom = '' }) {
  const cat = categoria.toUpperCase();
  let controla = true;
  if (CATS_SIN_CADUCIDAD.includes(cat)) controla = false;
  if (RE_NO_CADUCA.test(nombre.trim())) controla = false;
  if (/SUSPENDIDO/i.test(nombre)) controla = false;
  if (cat === 'DUL / PAL' && uom === 'PZA' && /^palomitas\b/i.test(nombre)) controla = false;
  const perecedero = cat === 'DUL / HD' || cat.includes('LACTEOS') || RE_PERECEDERO.test(nombre);
  return { controlaCaducidad: controla, diasAlerta: perecedero ? 7 : 30 };
}

export function nombreUbicacion(id, ubicaciones) {
  const u = ubicaciones?.find?.((x) => x.id === id) || UBICACIONES_BASE.find((x) => x.id === id);
  return u ? u.nombre : id;
}

export function formatoCantidad(n, uom = '') {
  const v = Number(n) || 0;
  const s = v.toLocaleString('es-MX', { maximumFractionDigits: Math.abs(v) < 10 ? 3 : 2 });
  return uom ? `${s} ${uom}` : s;
}

export function formatoDinero(n) {
  return (Number(n) || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
}

// ---------- Lotes ----------
/** Fecha que manda: la de caducidad, o la de "abierto + vida útil abierto" si es antes. */
export function fechaEfectiva(lote, producto) {
  let f = lote.caducidad;
  if (lote.abiertoEl && producto?.vidaAbiertoDias > 0) {
    const fa = sumarDias(lote.abiertoEl, producto.vidaAbiertoDias);
    if (!f || fa < f) f = fa;
  }
  return f;
}

export function estadoLote(lote, producto, hoy = new Date()) {
  const fecha = fechaEfectiva(lote, producto);
  const dias = diasHasta(fecha, hoy);
  const alerta = Number(producto?.diasAlerta ?? 7);
  const urgente = Math.min(3, alerta);
  let nivel = 'ok';
  if (dias < 0) nivel = 'vencido';
  else if (dias <= urgente) nivel = 'urgente';
  else if (dias <= alerta) nivel = 'alerta';
  return { fecha, dias, nivel, porApertura: fecha !== lote.caducidad };
}

/** PEPS: primero lo que caduca antes; a igual fecha, lo que entró primero. */
export function ordenarPEPS(lotes, productos = {}) {
  return [...lotes].sort((a, b) => {
    const fa = fechaEfectiva(a, productos[a.codigo]) || '9999-12-31';
    const fb = fechaEfectiva(b, productos[b.codigo]) || '9999-12-31';
    if (fa !== fb) return fa < fb ? -1 : 1;
    return String(a.creadoEn || '').localeCompare(String(b.creadoEn || ''));
  });
}

/**
 * Lote "gemelo": mismo producto, misma ubicación, misma caducidad y mismo estado de apertura.
 * Si existe, en vez de tener dos líneas se suman en una sola (la más antigua).
 */
export function buscarGemelo(lotes, { codigo, ubicacion, caducidad, abiertoEl = '' }, excluirId = null) {
  const candidatos = lotes.filter((l) =>
    (l.estado ?? 'activo') === 'activo' && l.id !== excluirId && l.codigo === codigo && l.ubicacion === ubicacion &&
    l.caducidad === caducidad && (l.abiertoEl || '') === (abiertoEl || '') && Number(l.cantidad) > EPS);
  return candidatos.sort((a, b) => String(a.creadoEn || '').localeCompare(String(b.creadoEn || '')))[0] || null;
}

const unirNotas = (a, b) => [a, b].filter(Boolean).join(' · ');

const clave = (codigo, ubicacion) => `${ubicacion}__${codigo}`;
export const idStock = (codigo, ubicacion) => `${ubicacion}_${codigo}`;

/** Cuánto marca Vista que hay pero todavía no tiene fecha registrada. */
export function calcularPendientes(stock, lotes, productos) {
  const reg = new Map();
  for (const l of lotes) {
    if (l.estado !== 'activo') continue;
    const k = clave(l.codigo, l.ubicacion);
    reg.set(k, (reg.get(k) || 0) + Number(l.cantidad));
  }
  const out = [];
  for (const s of stock) {
    const p = productos[s.codigo];
    if (!p?.controlaCaducidad) continue;
    const saldo = Number(s.saldo);
    if (!(saldo >= RESIDUO)) continue;
    const registrado = reg.get(clave(s.codigo, s.ubicacion)) || 0;
    const faltan = r4(saldo - registrado);
    if (faltan > EPS) out.push({ codigo: s.codigo, nombre: p.nombre, uom: p.uom, ubicacion: s.ubicacion, saldo, registrado: r4(registrado), faltan });
  }
  return out.sort((a, b) => a.nombre.localeCompare(b.nombre));
}

// ---------- Importación del reporte ----------
/**
 * Compara el reporte de Vista contra los lotes registrados y arma un plan:
 * 1) mueve lotes según los traspasos (los más viejos primero),
 * 2) descuenta por PEPS lo que ya no está,
 * 3) avisa lo que hay en Vista y no tiene fecha.
 */
export function planificarImportacion({ reporte, productos = {}, lotes = [], stock = [], opciones = {} }) {
  const { aplicarTraspasos = true, ausentesComoCero = true } = opciones;
  const filas = reporte.filas;

  // Productos: altas y actualización de datos
  const productosUpsert = [];
  const vistos = new Set();
  for (const f of filas) {
    if (vistos.has(f.codigo)) continue;
    vistos.add(f.codigo);
    const p = productos[f.codigo];
    const base = { codigo: f.codigo, nombre: f.nombre, uom: f.uom, categoria: f.categoria };
    if (f.costo > 0) base.costo = f.costo;
    if (!p) productosUpsert.push({ ...base, ...sugerirControl(f), nuevo: true });
    else if (p.nombre !== f.nombre || p.uom !== f.uom || p.categoria !== f.categoria || (f.costo > 0 && p.costo !== f.costo)) {
      productosUpsert.push(base);
    }
  }

  // Simulación sobre una copia de los lotes activos
  const sim = new Map();
  for (const l of lotes) if (l.estado === 'activo') sim.set(l.id, { ...l, cantidad: Number(l.cantidad) });
  const originales = new Map([...sim].map(([id, l]) => [id, { ...l }]));
  const movimientos = [];
  const activosEn = (codigo, ubicacion) =>
    ordenarPEPS([...sim.values()].filter((l) => l.codigo === codigo && l.ubicacion === ubicacion && l.cantidad > EPS), productos);

  // 1) Traspasos
  if (aplicarTraspasos) {
    const porCodigo = new Map();
    for (const f of filas) {
      if (Math.abs(f.traspasos) <= EPS) continue;
      if (!porCodigo.has(f.codigo)) porCodigo.set(f.codigo, []);
      porCodigo.get(f.codigo).push(f);
    }
    for (const [codigo, grupo] of porCodigo) {
      const destinos = grupo.filter((f) => f.traspasos > EPS).map((f) => ({ ubicacion: f.ubicacion, restante: f.traspasos }));
      for (const origen of grupo.filter((f) => f.traspasos < -EPS)) {
        let porMover = -origen.traspasos;
        for (const lote of activosEn(codigo, origen.ubicacion)) {
          while (porMover > EPS && lote.cantidad > EPS) {
            const d = destinos.find((x) => x.restante > EPS);
            if (!d) break;
            const q = r4(Math.min(lote.cantidad, porMover, d.restante));
            const gemelo = buscarGemelo([...sim.values()], { codigo, ubicacion: d.ubicacion, caducidad: lote.caducidad, abiertoEl: lote.abiertoEl }, lote.id);
            const caducidadMovida = lote.caducidad;
            if (q >= lote.cantidad - EPS) {
              if (gemelo) { // ya hay un lote con esa fecha en destino: se suman
                gemelo.cantidad = r4(gemelo.cantidad + lote.cantidad);
                lote.cantidad = 0;
                lote._fusionado = gemelo.id;
              } else {
                lote.ubicacion = d.ubicacion; // se mueve el lote completo
              }
            } else {
              lote.cantidad = r4(lote.cantidad - q);
              if (gemelo) gemelo.cantidad = r4(gemelo.cantidad + q);
              else {
                const nuevo = { ...lote, id: nuevoId('L'), cantidad: q, ubicacion: d.ubicacion, origenLote: lote.id, _nuevo: true };
                sim.set(nuevo.id, nuevo);
              }
            }
            movimientos.push({ tipo: 'traslado', codigo, cantidad: q, ubicacion: origen.ubicacion, hacia: d.ubicacion, caducidad: caducidadMovida, loteId: lote.id });
            porMover = r4(porMover - q);
            d.restante = r4(d.restante - q);
            if (lote.ubicacion === d.ubicacion || lote.cantidad <= EPS) break;
          }
          if (porMover <= EPS || !destinos.some((x) => x.restante > EPS)) break;
        }
      }
    }
  }

  // 2) Saldos
  const saldos = new Map();
  for (const f of filas) {
    const k = clave(f.codigo, f.ubicacion);
    saldos.set(k, { codigo: f.codigo, ubicacion: f.ubicacion, saldo: r4((saldos.get(k)?.saldo || 0) + f.saldo) });
  }
  const ubicsReporte = new Set(filas.map((f) => f.ubicacion));
  const claves = new Map(saldos);
  if (ausentesComoCero) {
    for (const l of sim.values()) {
      const k = clave(l.codigo, l.ubicacion);
      if (ubicsReporte.has(l.ubicacion) && !claves.has(k)) claves.set(k, { codigo: l.codigo, ubicacion: l.ubicacion, saldo: 0, ausente: true });
    }
  }

  const sinFecha = [];
  const negativos = [];
  for (const { codigo, ubicacion, saldo: s0, ausente } of claves.values()) {
    if (s0 < -EPS) negativos.push({ codigo, ubicacion, saldo: s0 });
    const saldo = s0 < RESIDUO ? 0 : s0;
    const aqui = activosEn(codigo, ubicacion);
    const suma = r4(aqui.reduce((a, l) => a + l.cantidad, 0));
    if (suma > saldo + EPS) {
      let exceso = r4(suma - saldo);
      for (const lote of aqui) {
        if (exceso <= EPS) break;
        const q = r4(Math.min(lote.cantidad, exceso));
        lote.cantidad = r4(lote.cantidad - q);
        exceso = r4(exceso - q);
        movimientos.push({ tipo: 'consumo', motivo: ausente ? 'No aparece en el reporte' : 'PEPS por reporte', codigo, cantidad: q, ubicacion, caducidad: lote.caducidad, loteId: lote.id });
      }
    } else if (saldo > suma + EPS && productos[codigo]?.controlaCaducidad !== false) {
      const p = productos[codigo] || productosUpsert.find((x) => x.codigo === codigo);
      if (p?.controlaCaducidad) sinFecha.push({ codigo, ubicacion, cantidad: r4(saldo - suma), saldo, registrado: suma });
    }
  }

  // Diferencias de lotes
  const lotesActualizar = [];
  const lotesCrear = [];
  for (const l of sim.values()) {
    const terminado = l.cantidad <= EPS;
    if (l._nuevo) {
      if (!terminado) {
        const { _nuevo, ...data } = l;
        lotesCrear.push({ ...data, cantidad: r4(l.cantidad) });
      }
      continue;
    }
    const o = originales.get(l.id);
    if (Math.abs(o.cantidad - l.cantidad) > 1e-6 || o.ubicacion !== l.ubicacion) {
      const estado = terminado ? (l._fusionado ? 'fusionado' : 'consumido') : 'activo';
      lotesActualizar.push({ id: l.id, cambios: { cantidad: terminado ? 0 : r4(l.cantidad), ubicacion: l.ubicacion, estado, ...(l._fusionado ? { fusionadoEn: l._fusionado } : {}) } });
    }
  }

  // Stock: lo del reporte, y en 0 lo que ya no aparece en esas ubicaciones
  const stockSet = [...saldos.values()].map((s) => ({ ...s }));
  for (const s of stock) {
    if (ubicsReporte.has(s.ubicacion) && !saldos.has(clave(s.codigo, s.ubicacion)) && Number(s.saldo) !== 0) {
      stockSet.push({ codigo: s.codigo, ubicacion: s.ubicacion, saldo: 0 });
    }
  }

  return {
    periodo: { desde: reporte.desde, hasta: reporte.hasta },
    productosUpsert, stockSet, lotesActualizar, lotesCrear, movimientos, sinFecha, negativos,
    resumen: {
      filas: filas.length,
      productosNuevos: productosUpsert.filter((p) => p.nuevo).length,
      consumos: movimientos.filter((m) => m.tipo === 'consumo').length,
      traslados: movimientos.filter((m) => m.tipo === 'traslado').length,
      sinFecha: sinFecha.length,
    },
  };
}

export const idImportacion = (desde, hasta) => `imp_${desde || 'x'}_${hasta || 'x'}`.replace(/[^\w-]/g, '_');

/** Convierte el plan en operaciones de escritura. */
export function opsDeImportacion(plan, { usuario, archivo, ubicaciones }) {
  const ahora = new Date().toISOString();
  const ops = [];
  for (const p of plan.productosUpsert) {
    const { nuevo, ...data } = p;
    ops.push({ op: 'set', col: 'productos', id: p.codigo, data: { ...data, actualizadoEn: ahora }, merge: true });
  }
  for (const s of plan.stockSet) {
    ops.push({ op: 'set', col: 'stock', id: idStock(s.codigo, s.ubicacion), data: { ...s, fechaReporte: plan.periodo.hasta || ahora, actualizadoEn: ahora } });
  }
  for (const l of plan.lotesActualizar) {
    ops.push({ op: 'update', col: 'lotes', id: l.id, data: { ...l.cambios, actualizadoEn: ahora } });
  }
  for (const l of plan.lotesCrear) {
    ops.push({ op: 'set', col: 'lotes', id: l.id, data: { ...l, estado: 'activo', creadoPor: usuario, creadoEn: ahora, actualizadoEn: ahora } });
  }
  for (const m of plan.movimientos) {
    ops.push({ op: 'set', col: 'movimientos', id: nuevoId('M'), data: { ...m, origen: 'importacion', usuario, fecha: ahora } });
  }
  ops.push({
    op: 'set', col: 'importaciones', id: idImportacion(plan.periodo.desde, plan.periodo.hasta),
    data: { ...plan.periodo, archivo: archivo || '', usuario, fecha: ahora, resumen: plan.resumen, ubicaciones: ubicaciones || [] },
  });
  return ops;
}

// ---------- Operaciones manuales ----------
function ajusteStock(stockDoc, delta, ahora) {
  if (!stockDoc) return [];
  return [{ op: 'update', col: 'stock', id: idStock(stockDoc.codigo, stockDoc.ubicacion), data: { saldo: r4(Math.max(0, Number(stockDoc.saldo) + delta)), actualizadoEn: ahora } }];
}

export function opsAltaLote({ producto, ubicacion, cantidad, caducidad, nota = '', lotes = [] }, usuario) {
  const ahora = new Date().toISOString();
  const gemelo = buscarGemelo(lotes, { codigo: producto.codigo, ubicacion, caducidad });
  if (gemelo) {
    const q = r4(cantidad);
    const ops = [
      { op: 'update', col: 'lotes', id: gemelo.id, data: { cantidad: r4(Number(gemelo.cantidad) + q), cantidadInicial: r4(Number(gemelo.cantidadInicial || gemelo.cantidad) + q), nota: unirNotas(gemelo.nota, nota), actualizadoEn: ahora } },
      { op: 'set', col: 'movimientos', id: nuevoId('M'), data: { tipo: 'alta', codigo: producto.codigo, cantidad: q, ubicacion, caducidad, loteId: gemelo.id, nota: unirNotas(nota, 'sumado al lote con la misma fecha'), origen: 'manual', usuario, fecha: ahora } },
    ];
    ops.fusion = true;
    return ops;
  }
  const id = nuevoId('L');
  const lote = {
    id, codigo: producto.codigo, nombre: producto.nombre, ubicacion,
    cantidad: r4(cantidad), cantidadInicial: r4(cantidad), caducidad, nota,
    estado: 'activo', creadoPor: usuario, creadoEn: ahora, actualizadoEn: ahora,
  };
  return [
    { op: 'set', col: 'lotes', id, data: lote },
    { op: 'set', col: 'movimientos', id: nuevoId('M'), data: { tipo: 'alta', codigo: producto.codigo, cantidad: lote.cantidad, ubicacion, caducidad, loteId: id, nota, origen: 'manual', usuario, fecha: ahora } },
  ];
}

/** tipo: 'consumo' (se usó / vendió) o 'merma' (se tiró). */
export function opsSalida({ lote, cantidad, tipo = 'consumo', motivo = '', producto, stockDoc }, usuario) {
  const ahora = new Date().toISOString();
  const q = r4(Math.min(Number(cantidad), Number(lote.cantidad)));
  const resto = r4(Number(lote.cantidad) - q);
  return [
    { op: 'update', col: 'lotes', id: lote.id, data: { cantidad: resto <= EPS ? 0 : resto, estado: resto <= EPS ? (tipo === 'merma' ? 'merma' : 'consumido') : 'activo', actualizadoEn: ahora } },
    { op: 'set', col: 'movimientos', id: nuevoId('M'), data: { tipo, motivo, codigo: lote.codigo, cantidad: q, ubicacion: lote.ubicacion, caducidad: lote.caducidad, loteId: lote.id, costoUnitario: producto?.costo || 0, importe: r4(q * (producto?.costo || 0)), origen: 'manual', usuario, fecha: ahora } },
    ...ajusteStock(stockDoc, -q, ahora),
  ];
}

export function opsTraslado({ lote, cantidad, hacia, stockOrigen, stockDestino, lotes = [] }, usuario) {
  const ahora = new Date().toISOString();
  const q = r4(Math.min(Number(cantidad), Number(lote.cantidad)));
  const ops = [];
  const gemelo = buscarGemelo(lotes, { codigo: lote.codigo, ubicacion: hacia, caducidad: lote.caducidad, abiertoEl: lote.abiertoEl }, lote.id);
  const completo = q >= Number(lote.cantidad) - EPS;
  if (gemelo) {
    ops.push({ op: 'update', col: 'lotes', id: gemelo.id, data: { cantidad: r4(Number(gemelo.cantidad) + q), actualizadoEn: ahora } });
    ops.push({ op: 'update', col: 'lotes', id: lote.id, data: completo
      ? { cantidad: 0, estado: 'fusionado', fusionadoEn: gemelo.id, actualizadoEn: ahora }
      : { cantidad: r4(lote.cantidad - q), actualizadoEn: ahora } });
    ops.fusion = true;
  } else if (completo) {
    ops.push({ op: 'update', col: 'lotes', id: lote.id, data: { ubicacion: hacia, actualizadoEn: ahora } });
  } else {
    const id = nuevoId('L');
    ops.push({ op: 'update', col: 'lotes', id: lote.id, data: { cantidad: r4(lote.cantidad - q), actualizadoEn: ahora } });
    const { id: _viejo, ...resto } = lote;
    ops.push({ op: 'set', col: 'lotes', id, data: { ...resto, cantidad: q, ubicacion: hacia, origenLote: lote.id, creadoPor: usuario, actualizadoEn: ahora } });
  }
  ops.push({ op: 'set', col: 'movimientos', id: nuevoId('M'), data: { tipo: 'traslado', codigo: lote.codigo, cantidad: q, ubicacion: lote.ubicacion, hacia, caducidad: lote.caducidad, loteId: lote.id, origen: 'manual', usuario, fecha: ahora } });
  ops.push(...ajusteStock(stockOrigen, -q, ahora), ...ajusteStock(stockDestino, q, ahora));
  return ops;
}

export function opsEditarLote({ lote, cantidad, caducidad, nota, lotes = [] }, usuario) {
  const ahora = new Date().toISOString();
  const data = { actualizadoEn: ahora };
  if (cantidad != null) data.cantidad = r4(cantidad);
  if (caducidad) data.caducidad = caducidad;
  if (nota != null) data.nota = nota;
  if (data.cantidad != null && data.cantidad <= EPS) { data.cantidad = 0; data.estado = 'consumido'; }

  // Si después de corregir queda igual que otro lote (misma fecha y ubicación), se juntan.
  const cantFinal = data.cantidad ?? Number(lote.cantidad);
  const cadFinal = data.caducidad || lote.caducidad;
  const gemelo = cantFinal > EPS ? buscarGemelo(lotes, { codigo: lote.codigo, ubicacion: lote.ubicacion, caducidad: cadFinal, abiertoEl: lote.abiertoEl }, lote.id) : null;
  if (gemelo) {
    const ops = [
      { op: 'update', col: 'lotes', id: gemelo.id, data: { cantidad: r4(Number(gemelo.cantidad) + cantFinal), cantidadInicial: r4(Number(gemelo.cantidadInicial || gemelo.cantidad) + cantFinal), nota: unirNotas(gemelo.nota, data.nota ?? lote.nota), actualizadoEn: ahora } },
      { op: 'update', col: 'lotes', id: lote.id, data: { cantidad: 0, estado: 'fusionado', fusionadoEn: gemelo.id, actualizadoEn: ahora } },
      { op: 'set', col: 'movimientos', id: nuevoId('M'), data: { tipo: 'ajuste', codigo: lote.codigo, cantidad: cantFinal, antes: { cantidad: lote.cantidad, caducidad: lote.caducidad }, ubicacion: lote.ubicacion, caducidad: cadFinal, loteId: gemelo.id, nota: 'Se juntó con el lote de la misma fecha', origen: 'manual', usuario, fecha: ahora } },
    ];
    ops.fusion = true;
    return ops;
  }
  return [
    { op: 'update', col: 'lotes', id: lote.id, data },
    { op: 'set', col: 'movimientos', id: nuevoId('M'), data: { tipo: 'ajuste', codigo: lote.codigo, cantidad: data.cantidad ?? lote.cantidad, antes: { cantidad: lote.cantidad, caducidad: lote.caducidad }, ubicacion: lote.ubicacion, caducidad: data.caducidad || lote.caducidad, loteId: lote.id, origen: 'manual', usuario, fecha: ahora } },
  ];
}

export function opsAbrirLote({ lote }, usuario) {
  const ahora = new Date().toISOString();
  const hoy = hoyISO();
  return [
    { op: 'update', col: 'lotes', id: lote.id, data: { abiertoEl: hoy, actualizadoEn: ahora } },
    { op: 'set', col: 'movimientos', id: nuevoId('M'), data: { tipo: 'apertura', codigo: lote.codigo, cantidad: lote.cantidad, ubicacion: lote.ubicacion, caducidad: lote.caducidad, loteId: lote.id, origen: 'manual', usuario, fecha: ahora } },
  ];
}

export function opsProducto(producto) {
  const codigo = producto.codigo || nuevoId('MAN-').toUpperCase();
  return [{ op: 'set', col: 'productos', id: codigo, data: { ...producto, codigo, actualizadoEn: new Date().toISOString() }, merge: true }];
}

// ---------- Resumen para compartir ----------
export function textoResumen({ items, sucursal, ubicaciones }) {
  const por = (n) => items.filter((i) => i.estado.nivel === n);
  const linea = (i) => `• ${i.producto?.nombre || i.lote.nombre} — ${formatoCantidad(i.lote.cantidad, i.producto?.uom)} (${nombreUbicacion(i.lote.ubicacion, ubicaciones)}) · ${textoDias(i.estado.dias)}`;
  const partes = [`📋 Caducidades ${sucursal || ''} — ${formatoFecha(hoyISO())}`.trim()];
  const v = por('vencido');
  const u = por('urgente');
  const a = por('alerta');
  if (v.length) partes.push(`\n❌ VENCIDOS (${v.length})`, ...v.map(linea));
  if (u.length) partes.push(`\n⚠️ VENCEN PRONTO (${u.length})`, ...u.map(linea));
  if (a.length) partes.push(`\n🟡 EN ALERTA (${a.length})`, ...a.slice(0, 25).map(linea), ...(a.length > 25 ? [`…y ${a.length - 25} más`] : []));
  if (!v.length && !u.length && !a.length) partes.push('\n✅ Nada vencido ni por vencer.');
  partes.push('\nRecuerda: PEPS, primero lo que caduca antes.');
  return partes.join('\n');
}

// ---------- Faltantes y sobrantes ----------
/** Id fijo por día + ubicación + producto: si se vuelve a contar el mismo día, se reemplaza el conteo. */
export const idConteo = (fecha, ubicacion, codigo) => `C_${fecha}_${ubicacion}_${codigo}`.replace(/[^\w-]/g, '_');

/** Diferencia = real − sistema. Negativo = faltante, positivo = sobrante. */
export function diferenciaConteo(sistema, real) {
  const d = r4(Number(real) - Number(sistema));
  return Math.abs(d) <= EPS ? 0 : d;
}

export function opsConteo({ producto, ubicacion, sistema, real, nota = '' }, usuario) {
  const ahora = new Date();
  const dia = hoyISO(ahora);
  const id = idConteo(dia, ubicacion, producto.codigo);
  const diferencia = diferenciaConteo(sistema, real);
  const costo = Number(producto.costo) || 0;
  return [{
    op: 'set', col: 'conteos', id,
    data: {
      id, dia, codigo: producto.codigo, nombre: producto.nombre, uom: producto.uom || '', ubicacion,
      sistema: r4(sistema), real: r4(real), diferencia, costoUnitario: costo, importe: r4(diferencia * costo),
      nota, usuario, fecha: ahora.toISOString(),
    },
  }];
}
