// Extrae el texto del PDF con su posición usando pdf.js (desde CDN).
const VERSION = '4.4.168';
const BASE = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${VERSION}/build`;

let pdfjsPromise = null;
function cargarPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(`${BASE}/pdf.min.mjs`).then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = `${BASE}/pdf.worker.min.mjs`;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

export async function leerPDF(file) {
  const pdfjs = await cargarPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const tarea = pdfjs.getDocument({ data });
  const doc = await tarea.promise;
  const paginas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = tc.items
      .filter((it) => it.str && it.str.trim())
      .map((it) => ({
        str: it.str,
        x: it.transform[4],
        y: it.transform[5],
        size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 0,
        w: it.width,
      }));
    paginas.push({ width: vp.width, height: vp.height, items });
    page.cleanup();
  }
  await tarea.destroy();
  return paginas;
}
