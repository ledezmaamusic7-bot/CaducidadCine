// Lector del reporte "Historical - Stock Variance Report" de Vista.
// Recibe las páginas ya extraídas (texto + posición + tamaño de letra) y
// devuelve una fila por producto y ubicación.

export const UBICACIONES_CONOCIDAS = {
  ALMACENGENERAL: { id: 'ALMACEN', nombre: 'Almacén general', corto: 'Almacén' },
  SUBSPYRALPLAZA: { id: 'SPYRAL', nombre: 'Spyral', corto: 'Spyral' },
  SUBPUNTOVENTA: { id: 'PUNTOVENTA', nombre: 'Punto de venta (Dulcería)', corto: 'Dulcería' },
  SUBDULCERIA: { id: 'SUBDULCERIA', nombre: 'Sub-Dulcería', corto: 'Sub-Dul.' },
};

// Orden de columnas numéricas del reporte (de izquierda a derecha)
const COLUMNAS = [
  'apertura', 'entradas', 'traspasos', 'ajustes',
  'merma', 'ventas', 'uso', 'saldo',
  'valor', 'varCantidad', 'costo', 'varCosto',
];

const RE_DECIMAL = /^-?[\d,]+\.\d+$/;
const RE_CODIGO = /^\d+$/;
const RE_UOM = /^[A-Z]{2,5}$/;

const num = (s) => parseFloat(String(s).replace(/,/g, ''));
const normKey = (s) => s.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');

export function ubicacionDesdeTexto(texto) {
  const key = normKey(texto);
  if (UBICACIONES_CONOCIDAS[key]) return { ...UBICACIONES_CONOCIDAS[key], original: texto };
  return { id: key || 'SIN_UBICACION', nombre: texto.trim() || 'Sin ubicación', corto: texto.trim(), original: texto };
}

function limpiarCategoria(t) {
  return t.replace(/\s*\/\s*/g, ' / ').replace(/\s+/g, ' ').replace(/\s*\/\s*$/, '').trim();
}

// Agrupa los fragmentos de texto de una página en renglones.
function agruparRenglones(items, tolerancia = 3) {
  const orden = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const renglones = [];
  for (const it of orden) {
    const r = renglones[renglones.length - 1];
    if (r && Math.abs(r.y - it.y) <= tolerancia) r.items.push(it);
    else renglones.push({ y: it.y, items: [it] });
  }
  return renglones.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    const palabras = r.items.flatMap((it) => it.str.trim().split(/\s+/)).filter(Boolean);
    return {
      y: r.y,
      x0: Math.min(...r.items.map((i) => i.x)),
      tamMax: Math.max(...r.items.map((i) => i.size || 0)),
      palabras,
      texto: palabras.join(' '),
    };
  });
}

function limitesCuerpo(pagina) {
  const { items, height } = pagina;
  const net = items.filter((i) => i.str.includes('(Net)'));
  const pie = items.filter((i) => /Vista Entertainment|visWStkVar/i.test(i.str));
  const arriba = net.length ? Math.min(...net.map((i) => i.y)) - 3 : height * 0.735;
  const abajo = pie.length ? Math.max(...pie.map((i) => i.y)) + 20 : height * 0.1;
  return { arriba, abajo };
}

function leerFechas(texto) {
  const re = /From:\s*\w+,\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)\s*Until:\s*\w+,\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})\s*(AM|PM)/i;
  const m = texto.match(re);
  if (!m) return { desde: null, hasta: null };
  const f = (d, mo, y, h, mi, ap) => {
    let hh = parseInt(h, 10) % 12;
    if (ap.toUpperCase() === 'PM') hh += 12;
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${String(hh).padStart(2, '0')}:${mi}`;
  };
  return { desde: f(m[1], m[2], m[3], m[4], m[5], m[6]), hasta: f(m[7], m[8], m[9], m[10], m[11], m[12]) };
}

function filaDeProducto(palabras) {
  if (palabras.length < 14) return null;
  const [codigo, uom, ...resto] = palabras;
  if (!RE_CODIGO.test(codigo) || !RE_UOM.test(uom)) return null;
  const nums = resto.filter((p) => RE_DECIMAL.test(p));
  if (nums.length < 12 || resto.length !== nums.length) return null;
  const fila = { codigo, uom };
  COLUMNAS.forEach((c, i) => { fila[c] = num(nums[i]); });
  return fila;
}

/**
 * @param {Array<{width:number,height:number,items:Array<{str:string,x:number,y:number,size:number}>}>} paginas
 */
export function parsearReporteVista(paginas) {
  const filas = [];
  const avisos = [];
  let fechas = { desde: null, hasta: null };
  let sucursal = '';
  let esReporte = false;

  // Junta los renglones del cuerpo de todas las páginas, en orden
  const renglones = [];
  paginas.forEach((pag, idx) => {
    const todos = agruparRenglones(pag.items.filter((i) => i.str && i.str.trim()));
    const textoPagina = todos.map((r) => r.texto).join('\n');
    if (/Stock Variance Report/i.test(textoPagina)) esReporte = true;
    if (!fechas.desde) fechas = leerFechas(todos.map((r) => r.texto).join(' '));
    if (!sucursal) {
      const m = textoPagina.match(/^(MI CINE[^\n]*|CIN[EÉ]POLIS[^\n]*)$/im);
      if (m) sucursal = m[1].trim();
    }
    const { arriba, abajo } = limitesCuerpo(pag);
    for (const r of todos) if (r.y < arriba && r.y > abajo) renglones.push({ ...r, pagina: idx + 1 });
  });

  let ubic = null;
  let ubicPartes = [];
  let catPartes = [];
  let categoria = '';
  let actual = null;
  let ultimo = 'nada';

  const cerrar = () => {
    if (!actual) return;
    actual.nombre = actual.nombrePartes.join(' ').replace(/\s+/g, ' ').trim() || `Producto ${actual.codigo}`;
    delete actual.nombrePartes;
    filas.push(actual);
    actual = null;
  };

  for (const r of renglones) {
    const hayDecimales = r.palabras.some((p) => RE_DECIMAL.test(p));

    if (/\bTotal:?/i.test(r.texto)) { cerrar(); ultimo = 'total'; continue; }

    const prod = filaDeProducto(r.palabras);
    if (prod) {
      cerrar();
      if (!ubic) ubic = ubicacionDesdeTexto('SIN UBICACION');
      actual = { ...prod, ubicacion: ubic.id, ubicacionNombre: ubic.nombre, categoria, nombrePartes: [], pagina: r.pagina };
      ultimo = 'producto';
      continue;
    }

    // Continuación del nombre: texto a la izquierda (los números van más a la derecha).
    // Un nombre puede traer algún decimal, p. ej. "MUNDIAL 2026 43.4".
    const decimales = r.palabras.filter((p) => RE_DECIMAL.test(p)).length;
    if ((ultimo === 'producto' || ultimo === 'nombre') && actual && r.x0 < 120 && decimales < 3) {
      actual.nombrePartes.push(r.texto);
      ultimo = 'nombre';
      continue;
    }

    if (!hayDecimales) {
      const grande = r.tamMax >= 8.4;
      if (ultimo === 'ubicacion' && grande) {
        ubicPartes.push(r.texto);
        ubic = ubicacionDesdeTexto(ubicPartes.join(' '));
        continue;
      }
      if (grande || /^(ALMACEN|SUB-)/i.test(r.texto)) {
        cerrar();
        ubicPartes = [r.texto];
        ubic = ubicacionDesdeTexto(r.texto);
        categoria = '';
        ultimo = 'ubicacion';
        continue;
      }
      if (ultimo === 'categoria') catPartes.push(r.texto);
      else catPartes = [r.texto];
      categoria = limpiarCategoria(catPartes.join(' '));
      ultimo = 'categoria';
      continue;
    }

    // Renglón de subtotal u otro con números
    cerrar();
    ultimo = 'subtotal';
  }
  cerrar();

  // Validación: saldo = apertura + entradas + traspasos + ajustes - merma - ventas - uso
  for (const f of filas) {
    const calc = f.apertura + f.entradas + f.traspasos + f.ajustes - f.merma - f.ventas - f.uso;
    if (Math.abs(calc - f.saldo) > 0.01 && Math.abs(calc + f.varCantidad - f.saldo) > 0.01) {
      avisos.push(`${f.codigo} ${f.nombre} (${f.ubicacionNombre}): el saldo no cuadra con los movimientos (${calc.toFixed(4)} vs ${f.saldo}).`);
    }
  }

  const ubicaciones = {};
  for (const f of filas) {
    ubicaciones[f.ubicacion] ??= { id: f.ubicacion, nombre: f.ubicacionNombre, productos: 0 };
    ubicaciones[f.ubicacion].productos++;
  }

  return { esReporte, sucursal, ...fechas, filas, ubicaciones: Object.values(ubicaciones), avisos };
}
