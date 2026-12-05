// Escáner de código de barras con la cámara.
// Usa el lector del navegador (Android/Chrome) y, si no existe (iPhone), uno de respaldo desde CDN.
const RESPALDO = 'https://cdn.jsdelivr.net/npm/barcode-detector@3.2.5/dist/es/ponyfill.js';
const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

let Detector = null;
async function obtenerDetector() {
  if (Detector) return Detector;
  if ('BarcodeDetector' in window) {
    try {
      const soportados = await window.BarcodeDetector.getSupportedFormats();
      if (soportados?.length) {
        Detector = window.BarcodeDetector;
        return Detector;
      }
    } catch { /* usa el respaldo */ }
  }
  const mod = await import(RESPALDO);
  Detector = mod.BarcodeDetector;
  return Detector;
}

export const camaraDisponible = () => Boolean(navigator.mediaDevices?.getUserMedia);

/**
 * Abre la cámara dentro del contenedor y resuelve con el texto del código leído,
 * o con null si se cancela. Devuelve { promesa, cancelar }.
 */
export function escanear(contenedor) {
  let video;
  let stream;
  let activo = true;
  let terminar;
  const promesa = new Promise((res, rej) => {
    terminar = (valor, error) => {
      if (!activo) return;
      activo = false;
      stream?.getTracks().forEach((t) => t.stop());
      if (error) rej(error); else res(valor);
    };
  });

  (async () => {
    try {
      const Det = await obtenerDetector();
      let formatos = FORMATOS;
      try {
        const sop = await Det.getSupportedFormats();
        formatos = FORMATOS.filter((f) => sop.includes(f));
      } catch { /* todos */ }
      const detector = new Det({ formats: formatos });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      if (!activo) { stream.getTracks().forEach((t) => t.stop()); return; }
      video = document.createElement('video');
      video.setAttribute('playsinline', '');
      video.muted = true;
      video.srcObject = stream;
      contenedor.innerHTML = '';
      contenedor.appendChild(video);
      const guia = document.createElement('div');
      guia.className = 'escaner-guia';
      contenedor.appendChild(guia);
      await video.play();
      const ciclo = async () => {
        if (!activo) return;
        try {
          const r = await detector.detect(video);
          const valor = r?.find((x) => x.rawValue)?.rawValue;
          if (valor) {
            navigator.vibrate?.(80);
            return terminar(valor.trim());
          }
        } catch { /* cuadro sin código */ }
        setTimeout(ciclo, 200);
      };
      ciclo();
    } catch (e) {
      const msg = e?.name === 'NotAllowedError'
        ? 'No diste permiso para usar la cámara. Actívalo en la configuración del navegador.'
        : e?.name === 'NotFoundError'
          ? 'No se encontró una cámara en este dispositivo.'
          : `No se pudo abrir el escáner: ${e?.message || e}`;
      terminar(null, new Error(msg));
    }
  })();

  return { promesa, cancelar: () => terminar(null) };
}
