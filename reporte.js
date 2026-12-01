/*
 * reporte.js — Estado de cuenta mensual de TicketeoMex.
 *
 * Arma, con los gastos y el presupuesto guardados en el celular (IndexedDB),
 * una "hoja" parecida a un estado de cuenta bancario:
 *   - Resumen: presupuesto, total gastado, saldo, número de compras, promedio y comparación con el mes anterior.
 *   - Gasto por categoría y tiendas donde más gastaste.
 *   - Movimientos del mes con su saldo (presupuesto menos lo acumulado).
 * Funciona sin internet y se puede imprimir o guardar como PDF (window.print).
 * Todo el contenido se crea con textContent (nunca innerHTML) para que ningún dato pueda inyectar código.
 */
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const ICONOS = {
    'Abarrotes': '🥫', 'Frutas y verduras': '🥕', 'Carnes': '🥩', 'Lácteos': '🥛',
    'Bebidas': '🧃', 'Limpieza': '🧽', 'Higiene': '🧴', 'Otros': '🛒'
  };

  const vista = $('#vista-reporte');
  const app = $('#app');
  const hoja = $('#hoja');
  const selMes = $('#reporte-mes');
  let abierto = false;

  /* ---------- Utilidades ---------- */

  // Crea un elemento con clase y texto (o hijos)
  function h(etiqueta, clase, ...hijos) {
    const e = document.createElement(etiqueta);
    if (clase) e.className = clase;
    hijos.flat().forEach((x) => {
      if (x == null || x === false) return;
      e.append(typeof x === 'string' || typeof x === 'number' ? document.createTextNode(String(x)) : x);
    });
    return e;
  }

  const mesTexto = (mes, opciones = { month: 'long', year: 'numeric' }) => {
    const [a, m] = mes.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString('es-MX', { ...opciones, timeZone: 'UTC' });
  };
  const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const diasDelMes = (mes) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).getUTCDate(); };
  const mesAnterior = (mes) => {
    const [a, m] = mes.split('-').map(Number);
    const d = new Date(Date.UTC(a, m - 2, 1));
    return d.toISOString().slice(0, 7);
  };
  const fechaCorta = (iso) => {
    const [a, m, d] = (iso || '').split('-').map(Number);
    if (!a) return '—';
    return new Date(Date.UTC(a, m - 1, d)).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  };
  function hoyISO() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }

  function celda(etiqueta, texto, clase) {
    const c = document.createElement(etiqueta);
    if (clase) c.className = clase;
    if (texto instanceof Node) c.append(texto); else c.textContent = texto;
    return c;
  }

  function tabla(encabezados, filas, pie) {
    const t = h('table', 'tabla-rep');
    const thead = h('thead');
    const trh = h('tr');
    encabezados.forEach(([texto, clase]) => trh.append(celda('th', texto, clase)));
    thead.append(trh);
    const tbody = h('tbody');
    filas.forEach((fila) => {
      const tr = h('tr');
      fila.forEach(([texto, clase]) => tr.append(celda('td', texto, clase)));
      tbody.append(tr);
    });
    t.append(thead, tbody);
    if (pie) {
      const tfoot = h('tfoot');
      const tr = h('tr');
      pie.forEach(([texto, clase, colspan]) => {
        const c = celda('td', texto, clase);
        if (colspan) c.colSpan = colspan;
        tr.append(c);
      });
      tfoot.append(tr);
      t.append(tfoot);
    }
    return h('div', 'tabla-scroll', t);
  }

  function dato(etiqueta, valor, detalle, clase) {
    return h('div', 'dato' + (clase ? ' ' + clase : ''),
      h('span', 'etiqueta', etiqueta), h('strong', '', valor), detalle ? h('small', '', detalle) : null);
  }

  /* ---------- Datos ---------- */

  async function cargar() {
    const gastos = (await DespensaDB.todos()).filter((g) => !g.eliminado);
    const presupuestos = await DespensaDB.presupuestos();
    return { gastos, presupuestos };
  }

  function llenarMeses(gastos, presupuestos, elegido) {
    const meses = new Set([hoyISO().slice(0, 7), elegido]);
    gastos.forEach((g) => { if (/^\d{4}-\d{2}/.test(g.fecha || '')) meses.add(g.fecha.slice(0, 7)); });
    presupuestos.forEach((p) => meses.add(p.mes));
    const lista = [...meses].sort().reverse();
    selMes.replaceChildren(...lista.map((m) => {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = capital(mesTexto(m));
      return o;
    }));
    selMes.value = elegido;
  }

  /* ---------- La hoja ---------- */

  function construir(mes, gastos, presupuestos) {
    const sesionNombre = $('#usuario-nombre').textContent || '';
    const sesionUsuario = $('#usuario-detalle').textContent || '';
    const delMes = gastos.filter((g) => (g.fecha || '').startsWith(mes))
      .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || (a.actualizado || 0) - (b.actualizado || 0));
    const total = delMes.reduce((s, g) => s + Number(g.monto || 0), 0);
    const pres = presupuestos.get(mes);
    const presupuesto = pres && pres.monto > 0 ? Number(pres.monto) : 0;
    const anterior = gastos.filter((g) => (g.fecha || '').startsWith(mesAnterior(mes)))
      .reduce((s, g) => s + Number(g.monto || 0), 0);
    const esMesActual = mes === hoyISO().slice(0, 7);
    const ultimoDia = esMesActual ? Number(hoyISO().slice(8, 10)) : diasDelMes(mes);
    const pendientes = delMes.filter((g) => g.pendiente).length;

    /* Encabezado */
    const logo = document.createElement('img');
    logo.src = '/icons/icon-192.png';
    logo.alt = '';
    logo.width = 44;
    logo.height = 44;
    const marca = h('div', 'hoja-marca', logo,
      h('div', '', h('p', 'logo-texto', 'Ticketeo', h('span', '', 'Mex')), h('p', 'doc-tipo', 'Estado de cuenta')));
    const datos = h('div', 'hoja-datos',
      h('div', '', 'Titular: ', h('b', '', sesionNombre)), h('div', '', sesionUsuario),
      h('div', '', 'Periodo: ', h('b', '', `1 al ${ultimoDia} de ${mesTexto(mes, { month: 'long' })} de ${mes.slice(0, 4)}`)),
      h('div', '', 'Emitido: ' + new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })));
    const cab = h('header', 'hoja-cab', marca, datos);

    const cuerpo = h('div', 'hoja-cuerpo');

    if (!delMes.length && !presupuesto) {
      cuerpo.append(h('p', 'rep-vacio', `No hay gastos ni presupuesto registrados en ${mesTexto(mes)}.`));
      hoja.replaceChildren(cab, cuerpo);
      return;
    }

    /* Resumen */
    const saldo = presupuesto - total;
    const variacion = anterior > 0 ? ((total - anterior) / anterior) * 100 : null;
    const grid = h('div', 'resumen-grid',
      dato('Presupuesto', presupuesto ? dinero.format(presupuesto) : 'Sin definir', presupuesto ? null : 'Defínelo en la pantalla principal'),
      dato('Total gastado', dinero.format(total), presupuesto ? `${Math.round((total / presupuesto) * 100)}% del presupuesto` : null, 'destacado'),
      presupuesto
        ? dato('Saldo final', dinero.format(Math.abs(saldo)), saldo < 0 ? 'Te pasaste del presupuesto' : (esMesActual ? 'Disponible al día de hoy' : 'Te sobró este mes'), saldo < 0 ? 'mal' : 'bien')
        : dato('Saldo final', '—', 'Sin presupuesto'),
      dato('Compras', String(delMes.length), delMes.length === 1 ? 'movimiento' : 'movimientos'),
      dato('Promedio por compra', dinero.format(delMes.length ? total / delMes.length : 0)),
      dato('Vs. mes anterior',
        variacion === null ? '—' : `${variacion > 0 ? '+' : ''}${Math.round(variacion)}%`,
        anterior > 0 ? `${capital(mesTexto(mesAnterior(mes), { month: 'long' }))}: ${dinero.format(anterior)}` : 'Sin gastos el mes anterior',
        variacion === null ? '' : variacion > 0 ? 'mal' : 'bien'));
    cuerpo.append(h('h3', '', 'Resumen del periodo'), grid);

    if (delMes.length) {
      /* Por categoría */
      const porCat = {};
      delMes.forEach((g) => {
        const c = g.categoria || 'Otros';
        porCat[c] = porCat[c] || { n: 0, monto: 0 };
        porCat[c].n += 1;
        porCat[c].monto += Number(g.monto || 0);
      });
      const filasCat = Object.entries(porCat).sort((a, b) => b[1].monto - a[1].monto).map(([cat, v]) => {
        const pct = total ? (v.monto / total) * 100 : 0;
        const barra = h('div', 'mini-barra', h('span'));
        barra.firstChild.style.width = pct.toFixed(1) + '%';
        const cont = h('div', '', `${Math.round(pct)}%`, barra);
        return [[`${ICONOS[cat] || '🛒'} ${cat}`], [String(v.n), 'der'], [dinero.format(v.monto), 'der'], [cont, 'der']];
      });
      cuerpo.append(h('h3', '', 'Gasto por categoría'),
        tabla([['Categoría'], ['Compras', 'der'], ['Monto', 'der'], ['%', 'der']], filasCat));

      /* Tiendas */
      const porTienda = {};
      delMes.forEach((g) => {
        const t = (g.tienda || '').trim() || 'Sin tienda';
        porTienda[t] = porTienda[t] || { n: 0, monto: 0 };
        porTienda[t].n += 1;
        porTienda[t].monto += Number(g.monto || 0);
      });
      const filasTienda = Object.entries(porTienda).sort((a, b) => b[1].monto - a[1].monto).slice(0, 5)
        .map(([t, v]) => [[t], [String(v.n), 'der'], [dinero.format(v.monto), 'der']]);
      cuerpo.append(h('h3', '', 'Dónde más gastaste'),
        tabla([['Tienda'], ['Compras', 'der'], ['Monto', 'der']], filasTienda));

      /* Movimientos */
      let acumulado = 0;
      const filasMov = delMes.map((g) => {
        acumulado += Number(g.monto || 0);
        const saldoFila = presupuesto - acumulado;
        return [
          [fechaCorta(g.fecha)],
          [(g.descripcion || 'Gasto') + (g.pendiente ? ' *' : '')],
          [g.tienda || '—', 'col-tienda'],
          [g.categoria || 'Otros', 'col-cat'],
          [dinero.format(Number(g.monto || 0)), 'der cargo'],
          presupuesto
            ? [(saldoFila < 0 ? '-' : '') + dinero.format(Math.abs(saldoFila)), 'der' + (saldoFila < 0 ? ' saldo-neg' : '')]
            : [dinero.format(acumulado), 'der']
        ];
      });
      cuerpo.append(h('h3', '', 'Movimientos'),
        tabla(
          [['Fecha'], ['Concepto'], ['Tienda', 'col-tienda'], ['Categoría', 'col-cat'], ['Cargo', 'der'], [presupuesto ? 'Saldo' : 'Acumulado', 'der']],
          filasMov,
          [['Total del periodo', '', 2], ['', 'col-tienda'], ['', 'col-cat'], [dinero.format(total), 'der'], [presupuesto ? (saldo < 0 ? '-' : '') + dinero.format(Math.abs(saldo)) : dinero.format(total), 'der' + (saldo < 0 && presupuesto ? ' saldo-neg' : '')]]
        ));
    } else {
      cuerpo.append(h('p', 'rep-vacio', 'Aún no registras gastos este mes. Tu presupuesto está completo.'));
    }

    const pie = h('div', 'hoja-pie',
      h('p', '', 'Este estado de cuenta es un resumen personal generado por TicketeoMex con los gastos que registraste. No es un comprobante fiscal.'),
      pendientes ? h('p', '', `* ${pendientes} movimiento(s) aún no se sincronizan con tu cuenta.`) : null);
    cuerpo.append(pie);

    hoja.replaceChildren(cab, cuerpo);
  }

  async function mostrar(mes) {
    const { gastos, presupuestos } = await cargar();
    llenarMeses(gastos, presupuestos, mes);
    construir(mes, gastos, presupuestos);
  }

  /* ---------- Abrir / cerrar ---------- */

  async function abrir(mes) {
    await mostrar(mes || hoyISO().slice(0, 7));
    if (!abierto) {
      abierto = true;
      app.hidden = true;
      vista.hidden = false;
      document.body.classList.add('viendo-reporte');
      history.pushState({ reporte: true }, '', '#estado-de-cuenta');
    }
    window.scrollTo(0, 0);
  }

  function cerrarVista() {
    abierto = false;
    vista.hidden = true;
    app.hidden = false;
    document.body.classList.remove('viendo-reporte');
  }

  // Botón "atrás" del celular cierra el estado de cuenta
  window.addEventListener('popstate', () => { if (abierto) cerrarVista(); });

  $('#btn-cerrar-reporte').addEventListener('click', () => {
    if (history.state && history.state.reporte) history.back();
    else cerrarVista();
  });
  $('#btn-imprimir').addEventListener('click', () => window.print());
  selMes.addEventListener('change', () => mostrar(selMes.value));

  global.DespensaReporte = { abrir };
})(window);
