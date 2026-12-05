// Impresión de etiquetas de caducidad / apertura.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * etiquetas: [{ producto, codigo, linea1, linea2, linea3, pie }]
 * formato: 'etiquetadora' (una por hoja de 50×30 mm) o 'hoja' (muchas por hoja carta).
 */
export function imprimirEtiquetas(etiquetas, formato = 'hoja') {
  document.getElementById('impresion')?.remove();
  const cont = document.createElement('div');
  cont.id = 'impresion';
  cont.className = `imp-${formato}`;
  cont.innerHTML = `<style>@page { ${formato === 'etiquetadora' ? 'size: 50mm 30mm; margin: 0;' : 'size: letter; margin: 10mm;'} }</style>
    ${etiquetas.map((e) => `<div class="etq">
      <div class="etq-p">${esc(e.producto)}</div>
      <div class="etq-l1">${esc(e.linea1)}</div>
      ${e.linea2 ? `<div class="etq-l2">${esc(e.linea2)}</div>` : ''}
      ${e.linea3 ? `<div class="etq-l3">${esc(e.linea3)}</div>` : ''}
      <div class="etq-pie">${esc(e.pie || '')}</div>
    </div>`).join('')}`;
  document.body.appendChild(cont);
  document.body.classList.add('imprimiendo');
  const limpiar = () => {
    document.body.classList.remove('imprimiendo');
    cont.remove();
    window.removeEventListener('afterprint', limpiar);
  };
  window.addEventListener('afterprint', limpiar);
  setTimeout(() => window.print(), 50);
}
