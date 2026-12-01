/*
 * admin.js — Panel de administrador de TicketeoMex.
 * Solo funciona para las cuentas que estén en la variable ADMIN_USUARIOS de Netlify:
 * el servidor revisa el permiso en cada petición, así que nadie más puede usarlo.
 */
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const dinero = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
  const fechaCorta = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const fechaHora = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  const SEMANA = 7 * 24 * 60 * 60 * 1000;
  const ICONOS = {
    'Abarrotes': '🥫', 'Frutas y verduras': '🥕', 'Carnes': '🥩', 'Lácteos': '🥛',
    'Bebidas': '🧃', 'Limpieza': '🧽', 'Higiene': '🧴', 'Otros': '🛒'
  };

  let sesion = null;
  let usuarioActual = null;
  let chatActual = null;   // id de la cuenta cuya conversación está abierta
  let vistaActual = 'vista-usuarios';

  const VISTAS = ['vista-usuarios', 'vista-detalle', 'vista-soporte', 'vista-chat'];
  function mostrar(vista) {
    vistaActual = vista;
    VISTAS.forEach((v) => { $('#' + v).hidden = v !== vista; });
    const pestana = vista === 'vista-soporte' || vista === 'vista-chat' ? 'soporte' : 'cuentas';
    document.querySelectorAll('.pestanas-admin button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.vista === pestana)));
    window.scrollTo(0, 0);
  }

  document.querySelectorAll('.pestanas-admin button').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.vista === 'soporte') verSoporte(); else verUsuarios();
  }));

  /* ---------- Utilidades ---------- */

  let temporizador;
  function avisar(texto, ms = 3200) {
    const t = $('#toast');
    t.textContent = texto;
    t.hidden = false;
    clearTimeout(temporizador);
    temporizador = setTimeout(() => { t.hidden = true; }, ms);
  }

  function mensaje(texto) {
    $('#admin-mensaje').textContent = texto;
    $('#admin-mensaje').hidden = !texto;
  }

  function estadoConexion() {
    const enLinea = navigator.onLine;
    $('#barra-estado').classList.toggle('online', enLinea);
    $('#barra-estado').classList.toggle('offline', !enLinea);
    $('#estado-texto').textContent = enLinea ? 'En línea' : 'Sin conexión · el panel necesita internet';
  }
  window.addEventListener('online', estadoConexion);
  window.addEventListener('offline', estadoConexion);

  async function api(ruta, opciones = {}) {
    let res;
    try {
      res = await fetch('/api/admin/' + ruta, {
        ...opciones,
        headers: { Authorization: 'Bearer ' + sesion.token, Accept: 'application/json', 'Content-Type': 'application/json' }
      });
    } catch (e) {
      throw new Error('Sin conexión. El panel de administrador necesita internet.');
    }
    const datos = (res.headers.get('content-type') || '').includes('application/json') ? await res.json() : null;
    if (res.status === 401) { location.href = '/'; throw new Error('Sesión vencida'); }
    if (!res.ok) throw new Error((datos && datos.error) || 'El servidor no está disponible.');
    return datos;
  }

  function inicial(u) {
    return (u.nombre || u.usuario || u.email || '?').trim().charAt(0).toUpperCase();
  }

  function subtitulo(u) {
    const quien = u.proveedor === 'google' ? (u.email || 'Cuenta de Google') : '@' + u.usuario;
    const desde = u.creado ? ' · se registró ' + fechaHora.format(new Date(u.creado)) : '';
    return quien + desde;
  }

  /* ---------- Lista de cuentas ---------- */

  async function verUsuarios() {
    mostrar('vista-usuarios');
    usuarioActual = null;
    history.replaceState(null, '', '/admin.html');
    try {
      const { usuarios } = await api('usuarios');
      const nuevos = usuarios.filter((u) => u.creado && Date.now() - u.creado < SEMANA).length;
      const total = usuarios.reduce((s, u) => s + u.totalGastado, 0);
      $('#num-usuarios').textContent = usuarios.length;
      $('#num-nuevos').textContent = nuevos;
      $('#total-todos').textContent = 'Gastos de todos: ' + dinero.format(total);
      $('#lista-usuarios').replaceChildren(...usuarios.map(tarjetaUsuario));
      mensaje('');
    } catch (err) {
      mensaje(err.message);
    }
  }

  function tarjetaUsuario(u) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gasto usuario-fila';

    const ini = document.createElement('span');
    ini.className = 'icono-cat inicial-grande';
    ini.textContent = inicial(u);

    const info = document.createElement('div');
    info.className = 'info';
    const nombre = document.createElement('div');
    nombre.className = 'desc';
    nombre.textContent = u.nombre || u.usuario || u.email;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = subtitulo(u);
    info.append(nombre, meta);

    const der = document.createElement('div');
    der.className = 'derecha';
    const monto = document.createElement('span');
    monto.className = 'monto';
    monto.textContent = dinero.format(u.totalGastado);
    const num = document.createElement('span');
    num.className = 'nota';
    num.textContent = u.gastos === 1 ? '1 gasto' : `${u.gastos} gastos`;
    der.append(monto, num);
    if (u.creado && Date.now() - u.creado < SEMANA) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-nuevo';
      chip.textContent = 'Nuevo';
      der.append(chip);
    }
    if (u.admin) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-ok';
      chip.textContent = 'Admin';
      der.append(chip);
    }

    btn.append(ini, info, der);
    btn.addEventListener('click', () => verDetalle(u.id));
    li.append(btn);
    return li;
  }

  /* ---------- Detalle de una cuenta ---------- */

  async function verDetalle(id) {
    try {
      const { usuario, gastos } = await api(`usuarios/${id}/gastos`);
      usuarioActual = usuario;
      mostrar('vista-detalle');
      history.replaceState(null, '', '/admin.html#' + id);

      $('#detalle-inicial').textContent = inicial(usuario);
      $('#detalle-nombre').textContent = usuario.nombre || usuario.usuario || usuario.email;
      $('#detalle-sub').textContent = subtitulo(usuario);
      $('#detalle-total').textContent = dinero.format(gastos.reduce((s, g) => s + Number(g.monto || 0), 0));
      $('#detalle-num').textContent = gastos.length;
      $('#detalle-vacio').hidden = gastos.length > 0;
      $('#lista-gastos-admin').replaceChildren(...gastos.map(filaGasto));
      $('#btn-eliminar-cuenta').hidden = usuario.id === sesion.usuario.id;
      mensaje('');
    } catch (err) {
      mensaje(err.message);
    }
  }

  function filaGasto(g) {
    const li = document.createElement('li');
    li.className = 'gasto';
    const icono = document.createElement('div');
    icono.className = 'icono-cat';
    icono.textContent = ICONOS[g.categoria] || '🛒';

    const info = document.createElement('div');
    info.className = 'info';
    const desc = document.createElement('div');
    desc.className = 'desc';
    desc.textContent = g.descripcion;
    const meta = document.createElement('div');
    meta.className = 'meta';
    const fecha = g.fecha ? fechaCorta.format(new Date(g.fecha + 'T00:00:00Z')) : '';
    meta.textContent = [g.categoria, g.tienda, fecha].filter(Boolean).join(' · ');
    info.append(desc, meta);

    const der = document.createElement('div');
    der.className = 'derecha';
    const monto = document.createElement('span');
    monto.className = 'monto';
    monto.textContent = dinero.format(Number(g.monto || 0));
    const borrar = document.createElement('button');
    borrar.type = 'button';
    borrar.className = 'btn-borrar';
    borrar.textContent = 'Eliminar';
    borrar.addEventListener('click', async () => {
      if (!confirm(`¿Eliminar "${g.descripcion}" (${dinero.format(g.monto)}) de la cuenta de ${usuarioActual.nombre}?`)) return;
      try {
        await api(`usuarios/${usuarioActual.id}/gastos/${encodeURIComponent(g.id)}`, { method: 'DELETE' });
        avisar('Gasto eliminado. También se borrará de su celular al sincronizar.');
        verDetalle(usuarioActual.id);
      } catch (err) {
        avisar(err.message);
      }
    });
    const editarBtn = document.createElement('button');
    editarBtn.type = 'button';
    editarBtn.className = 'btn-editar';
    editarBtn.textContent = 'Editar';
    editarBtn.addEventListener('click', () => abrirEditor({ modo: 'editar', userId: usuarioActual.id, gasto: g }));
    const acciones = document.createElement('div');
    acciones.className = 'acciones-gasto';
    acciones.append(editarBtn, borrar);
    der.append(monto);
    if (g.porSoporte) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-soporte';
      chip.textContent = 'Por soporte';
      der.append(chip);
    }
    der.append(acciones);

    li.append(icono, info, der);
    return li;
  }

  $('#btn-volver').addEventListener('click', verUsuarios);
  $('#btn-recargar').addEventListener('click', verUsuarios);

  $('#btn-eliminar-cuenta').addEventListener('click', async () => {
    const u = usuarioActual;
    if (!u) return;
    const nombre = u.usuario || u.email;
    const escrito = prompt(`Se eliminará la cuenta de ${u.nombre} con todos sus gastos. No se puede deshacer.\n\nPara confirmar, escribe: ${nombre}`);
    if (escrito === null) return;
    if (escrito.trim().toLowerCase() !== String(nombre).toLowerCase()) {
      avisar('El texto no coincide. No se eliminó la cuenta.');
      return;
    }
    try {
      await api(`usuarios/${u.id}`, { method: 'DELETE' });
      avisar(`Se eliminó la cuenta de ${u.nombre}.`);
      verUsuarios();
    } catch (err) {
      avisar(err.message);
    }
  });

  /* ---------- Soporte ---------- */

  function resumirNavegador(ua) {
    if (!ua) return '';
    const so = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
    const nav = /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Brave/.test(ua) ? 'Brave' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';
    return [so, nav].filter(Boolean).join(' · ');
  }

  function textoContexto(c) {
    if (!c) return '';
    const partes = [
      resumirNavegador(c.navegador),
      c.instalada ? 'app instalada' : 'en el navegador',
      c.gastos !== null ? `${c.gastos} gasto(s)` : '',
      c.pendientes ? `${c.pendientes} sin sincronizar` : '',
      c.version
    ];
    return '📱 ' + partes.filter(Boolean).join(' · ');
  }

  function ponerBadgeAdmin(n) {
    $('#admin-badge').hidden = !n;
    $('#admin-badge').textContent = n > 9 ? '9+' : String(n);
  }

  async function verSoporte() {
    mostrar('vista-soporte');
    chatActual = null;
    history.replaceState(null, '', '/admin.html#soporte');
    try {
      const { hilos, noLeidos } = await api('soporte');
      ponerBadgeAdmin(noLeidos);
      $('#soporte-vacio').hidden = hilos.length > 0;
      $('#lista-hilos').replaceChildren(...hilos.map(tarjetaHilo));
      mensaje('');
    } catch (err) {
      mensaje(err.message);
    }
  }

  function tarjetaHilo(h) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gasto usuario-fila';
    const ini = document.createElement('span');
    ini.className = 'icono-cat inicial-grande';
    ini.textContent = inicial(h.usuario);

    const info = document.createElement('div');
    info.className = 'info';
    const nombre = document.createElement('div');
    nombre.className = 'desc';
    nombre.textContent = h.usuario.nombre || h.usuario.usuario || h.usuario.email;
    const prev = document.createElement('div');
    prev.className = 'hilo-preview';
    prev.textContent = (h.ultimo.de === 'admin' ? 'Tú: ' : '') + h.ultimo.texto;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = fechaHora.format(new Date(h.ultimo.fecha));
    info.append(nombre, prev, meta);

    const der = document.createElement('div');
    der.className = 'derecha';
    if (h.noLeidos) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = h.noLeidos;
      der.append(b);
    }
    const chip = document.createElement('span');
    chip.className = 'chip ' + (h.estado === 'resuelto' ? 'chip-resuelto' : 'chip-abierto');
    chip.textContent = h.estado === 'resuelto' ? 'Resuelto' : 'Abierto';
    der.append(chip);

    btn.append(ini, info, der);
    btn.addEventListener('click', () => verChat(h.userId));
    li.append(btn);
    return li;
  }

  function pintarChat(mensajes, estado) {
    $('#admin-chat').replaceChildren(...mensajes.map((m) => {
      const div = document.createElement('div');
      // En el panel, tus respuestas van a la derecha y los mensajes de la persona a la izquierda
      div.className = 'burbuja ' + (m.de === 'admin' ? 'usuario' : 'admin');
      if (m.foto) {
        const boton = document.createElement('button');
        boton.type = 'button';
        boton.className = 'foto-chat';
        boton.setAttribute('aria-label', 'Ver foto y leer ticket');
        const img = document.createElement('img');
        img.alt = 'Foto enviada';
        boton.append(img);
        boton.addEventListener('click', () => abrirFotoAdmin(m.id));
        div.append(boton);
        fotoAdmin(chatActual, m.id).then((url) => { if (url) img.src = url; });
      }
      const t = document.createElement('div');
      t.textContent = m.texto;
      const f = document.createElement('span');
      f.className = 'hora';
      f.textContent = (m.de === 'admin' ? 'Tú · ' : '') + fechaHora.format(new Date(m.fecha));
      div.append(t, f);
      if (m.contexto) {
        const c = document.createElement('span');
        c.className = 'hora';
        c.textContent = textoContexto(m.contexto);
        div.append(c);
      }
      return div;
    }));
    $('#btn-resuelto').textContent = estado === 'resuelto' ? 'Reabrir caso' : 'Marcar como resuelto';
    $('#btn-resuelto').dataset.estado = estado;
    const chat = $('#admin-chat');
    chat.scrollTop = chat.scrollHeight;
  }

  async function verChat(id, { silencioso = false } = {}) {
    try {
      const { usuario, mensajes, estado } = await api(`soporte/${id}`);
      chatActual = id;
      if (!silencioso) {
        mostrar('vista-chat');
        history.replaceState(null, '', '/admin.html#soporte/' + id);
      }
      const u = usuario || { nombre: 'Cuenta eliminada' };
      $('#chat-inicial').textContent = inicial(u);
      $('#chat-nombre').textContent = u.nombre || u.usuario || u.email;
      $('#chat-sub').textContent = usuario ? subtitulo(usuario) : '';
      $('#btn-ver-gastos').hidden = !usuario;
      $('#form-respuesta').hidden = !usuario;
      pintarChat(mensajes, estado);
      mensaje('');
      api('soporte').then((d) => ponerBadgeAdmin(d.noLeidos)).catch(() => {}); // al leerla, baja el contador
    } catch (err) {
      mensaje(err.message);
    }
  }

  $('#btn-volver-soporte').addEventListener('click', verSoporte);
  $('#btn-recargar-soporte').addEventListener('click', verSoporte);
  $('#btn-ver-gastos').addEventListener('click', () => chatActual && verDetalle(chatActual));

  $('#btn-resuelto').addEventListener('click', async () => {
    if (!chatActual) return;
    const nuevo = $('#btn-resuelto').dataset.estado === 'resuelto' ? 'abierto' : 'resuelto';
    try {
      await api(`soporte/${chatActual}/estado`, { method: 'POST', body: JSON.stringify({ estado: nuevo }) });
      avisar(nuevo === 'resuelto' ? 'Caso marcado como resuelto.' : 'Caso reabierto.');
      verChat(chatActual, { silencioso: true });
    } catch (err) {
      avisar(err.message);
    }
  });

  $('#form-respuesta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const area = $('#form-respuesta textarea');
    const texto = area.value.trim();
    if (!texto || !chatActual) return;
    const boton = $('#form-respuesta button');
    boton.disabled = true;
    try {
      const { mensajes, estado } = await api(`soporte/${chatActual}`, { method: 'POST', body: JSON.stringify({ texto }) });
      area.value = '';
      pintarChat(mensajes, estado);
      avisar('Respuesta enviada. La persona la verá en su app.');
    } catch (err) {
      avisar(err.message);
    } finally {
      boton.disabled = false;
    }
  });

  // Revisa mensajes nuevos cada 30 segundos
  async function revisarSoporte() {
    if (!navigator.onLine || !sesion) return;
    try {
      if (vistaActual === 'vista-chat' && chatActual) return verChat(chatActual, { silencioso: true });
      if (vistaActual === 'vista-soporte') return verSoporte();
      const { noLeidos } = await api('soporte');
      ponerBadgeAdmin(noLeidos);
    } catch (e) { /* nada */ }
  }
  setInterval(revisarSoporte, 30000);

  /* ---------- Fotos del chat y lectura del ticket ---------- */

  const fotosCache = new Map(); // "userId/mensajeId" → { url, blob }

  async function fotoAdmin(userId, mensajeId) {
    const clave = userId + '/' + mensajeId;
    if (fotosCache.has(clave)) return fotosCache.get(clave).url;
    try {
      const res = await fetch(`/api/admin/soporte/${userId}/foto/${mensajeId}`, { headers: { Authorization: 'Bearer ' + sesion.token } });
      if (!res.ok) return null;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      fotosCache.set(clave, { url, blob });
      return url;
    } catch (e) {
      return null;
    }
  }

  const aDataUrl = (blob) => new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(lector.result);
    lector.onerror = () => reject(new Error('No se pudo leer la foto.'));
    lector.readAsDataURL(blob);
  });

  let fotoAbierta = null; // { userId, mensajeId }

  async function abrirFotoAdmin(mensajeId) {
    fotoAbierta = { userId: chatActual, mensajeId };
    $('#ocr-admin').hidden = true;
    $('#btn-leer-foto').disabled = false;
    $('#foto-admin').src = (await fotoAdmin(chatActual, mensajeId)) || '';
    $('#modal-foto-admin').showModal();
  }

  $('#btn-cerrar-foto').addEventListener('click', () => $('#modal-foto-admin').close());

  $('#btn-leer-foto').addEventListener('click', async () => {
    if (!fotoAbierta) return;
    const { userId, mensajeId } = fotoAbierta;
    const guardada = fotosCache.get(userId + '/' + mensajeId);
    if (!guardada) { avisar('No se pudo descargar la foto.'); return; }
    const estado = $('#ocr-admin');
    estado.hidden = false;
    $('#btn-leer-foto').disabled = true;
    try {
      await DespensaCatalogo.cargar();
      const r = await DespensaTicket.leer(await aDataUrl(guardada.blob), (etapa, p) => {
        estado.textContent = `${etapa}… ${Math.round(p * 100)}%`;
      });
      r.articulos.forEach((a) => {
        a.categoria = DespensaCatalogo.categoria(a.nombre) || a.categoria;
        if (a.cantidad && a.cantidad !== 1) a.nombre = `${a.nombre} (x${a.cantidad})`;
      });
      $('#modal-foto-admin').close();
      if (!r.articulos.length && r.total === null) {
        avisar('No se pudieron leer artículos de esta foto. Agrégalos a mano con "+ Agregar renglón".', 5000);
      }
      abrirEditor({ modo: 'ticket', userId, resultado: r });
    } catch (err) {
      estado.textContent = err.message;
    } finally {
      $('#btn-leer-foto').disabled = false;
    }
  });

  /* ---------- Editor: agregar / corregir gastos de una cuenta ---------- */

  const CATEGORIAS = ['Abarrotes', 'Frutas y verduras', 'Carnes', 'Lácteos', 'Bebidas', 'Limpieza', 'Higiene', 'Otros'];
  let editor = null; // { modo: 'agregar' | 'ticket' | 'editar', userId, gasto?, total? }

  const hoy = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  };

  function filaEditor(a = {}) {
    const li = document.createElement('li');
    li.className = 'articulo admin-fila' + (a.revisar ? ' revisar' : '');
    const nombre = document.createElement('input');
    nombre.className = 'art-nombre';
    nombre.placeholder = 'Producto';
    nombre.maxLength = 120;
    nombre.value = a.nombre || '';
    nombre.setAttribute('aria-label', 'Producto');
    const precio = document.createElement('input');
    precio.className = 'art-precio';
    precio.type = 'number';
    precio.step = '0.01';
    precio.min = '0';
    precio.inputMode = 'decimal';
    precio.placeholder = '0.00';
    precio.value = a.precio ? Number(a.precio).toFixed(2) : '';
    precio.setAttribute('aria-label', 'Monto');
    const extra = document.createElement('div');
    extra.className = 'art-extra';
    const cat = document.createElement('select');
    cat.className = 'art-cat';
    cat.setAttribute('aria-label', 'Categoría');
    CATEGORIAS.forEach((c) => cat.add(new Option(c, c, false, c === (a.categoria || 'Abarrotes'))));
    const quitar = document.createElement('button');
    quitar.type = 'button';
    quitar.className = 'art-quitar';
    quitar.textContent = '✕';
    quitar.setAttribute('aria-label', 'Quitar renglón');
    quitar.hidden = editor && editor.modo === 'editar';
    quitar.addEventListener('click', () => { li.remove(); sumaEditor(); });
    extra.append(cat, quitar);
    li.append(nombre, precio, extra);
    if (a.nota) {
      const nota = document.createElement('p');
      nota.className = 'art-nota';
      nota.textContent = '⚠ ' + a.nota;
      li.append(nota);
    }
    nombre.addEventListener('change', () => {
      const sugerida = DespensaCatalogo.categoria(nombre.value);
      if (sugerida) cat.value = sugerida;
    });
    precio.addEventListener('input', () => { li.classList.remove('revisar'); sumaEditor(); });
    return li;
  }

  function filasEditor() {
    return [...$('#editor-filas').querySelectorAll('.articulo')].map((li) => ({
      descripcion: li.querySelector('.art-nombre').value.trim(),
      monto: Math.round(parseFloat(li.querySelector('.art-precio').value) * 100) / 100,
      categoria: li.querySelector('.art-cat').value
    }));
  }

  function sumaEditor() {
    const validas = filasEditor().filter((f) => f.monto > 0);
    const suma = validas.reduce((s, f) => s + f.monto, 0);
    $('#editor-suma').textContent = dinero.format(suma);
    if (editor.modo !== 'editar') {
      $('#btn-editor-guardar').textContent = validas.length === 1 ? 'Agregar 1 gasto' : `Agregar ${validas.length} gastos`;
    }
    const total = editor.total;
    const aviso = $('#editor-aviso');
    if (total !== null && total !== undefined && Math.abs(total - suma) >= 0.05) {
      const dif = Math.round((total - suma) * 100) / 100;
      aviso.textContent = dif > 0 ? `Faltan ${dinero.format(dif)} para el total del ticket.` : `La suma pasa el total por ${dinero.format(-dif)}.`;
      aviso.hidden = false;
    } else {
      aviso.hidden = true;
    }
  }

  async function abrirEditor(opciones) {
    editor = { ...opciones, total: opciones.resultado ? opciones.resultado.total : null };
    await DespensaCatalogo.cargar();
    const nombre = (await nombreDeCuenta(editor.userId)) || 'esta cuenta';
    const g = editor.gasto;
    const r = editor.resultado;
    $('#editor-titulo').textContent = editor.modo === 'editar' ? 'Corregir gasto' : editor.modo === 'ticket' ? 'Agregar artículos del ticket' : 'Agregar gastos';
    $('#editor-sub').textContent = editor.modo === 'editar'
      ? `En la cuenta de ${nombre}. El cambio llegará a su celular al sincronizar.`
      : `Se agregan a la cuenta de ${nombre} y le aparecerán como "Agregado por soporte".`;
    $('#editor-tienda').value = g ? g.tienda || '' : (r && r.tienda) || '';
    $('#editor-fecha').value = g ? g.fecha || hoy() : (r && r.fecha) || hoy();
    $('#editor-bloque-total').hidden = editor.total === null;
    $('#editor-total').textContent = editor.total !== null ? dinero.format(editor.total) : '—';
    $('#btn-editor-fila').hidden = editor.modo === 'editar';
    $('#btn-editor-guardar').textContent = 'Guardar cambios';
    $('#editor-avisar').checked = true;

    let filas;
    if (g) filas = [{ nombre: g.descripcion, precio: g.monto, categoria: g.categoria }];
    else if (r && r.articulos.length) filas = r.articulos;
    else filas = [{}];
    $('#editor-filas').replaceChildren(...filas.map(filaEditor));
    sumaEditor();
    $('#modal-editor').showModal();
  }

  const nombresCuenta = new Map();
  async function nombreDeCuenta(id) {
    if (usuarioActual && usuarioActual.id === id) return usuarioActual.nombre;
    if (nombresCuenta.has(id)) return nombresCuenta.get(id);
    try {
      const { usuario } = await api(`usuarios/${id}/gastos`);
      nombresCuenta.set(id, usuario.nombre);
      return usuario.nombre;
    } catch (e) {
      return null;
    }
  }

  $('#btn-editor-fila').addEventListener('click', () => {
    const fila = filaEditor({});
    $('#editor-filas').append(fila);
    fila.querySelector('.art-nombre').focus();
    sumaEditor();
  });
  $('#btn-editor-cancelar').addEventListener('click', () => $('#modal-editor').close());
  $('#btn-agregar-gastos').addEventListener('click', () => usuarioActual && abrirEditor({ modo: 'agregar', userId: usuarioActual.id }));

  $('#btn-editor-guardar').addEventListener('click', async () => {
    const filas = filasEditor();
    const incompleta = filas.find((f) => (f.descripcion && !(f.monto > 0)) || (!f.descripcion && f.monto > 0));
    if (incompleta) { avisar('Cada renglón necesita producto y monto (o quítalo).'); return; }
    const validas = filas.filter((f) => f.descripcion && f.monto > 0);
    if (!validas.length) { avisar('Escribe al menos un producto con su monto.'); return; }
    const tienda = $('#editor-tienda').value.trim();
    const fecha = $('#editor-fecha').value || hoy();
    const avisarChat = $('#editor-avisar').checked;
    const boton = $('#btn-editor-guardar');
    boton.disabled = true;
    try {
      let textoChat;
      if (editor.modo === 'editar') {
        const f = validas[0];
        await api(`usuarios/${editor.userId}/gastos/${encodeURIComponent(editor.gasto.id)}`, {
          method: 'PUT', body: JSON.stringify({ ...f, tienda, fecha })
        });
        textoChat = `Corregí tu gasto "${f.descripcion}": ahora es de ${dinero.format(f.monto)} (${f.categoria}). Ya lo verás en tu app al sincronizar.`;
        avisar('Gasto corregido.');
      } else {
        const { agregados } = await api(`usuarios/${editor.userId}/gastos`, {
          method: 'POST', body: JSON.stringify({ gastos: validas.map((f) => ({ ...f, tienda, fecha })) })
        });
        const suma = validas.reduce((s, f) => s + f.monto, 0);
        const lista = validas.slice(0, 6).map((f) => f.descripcion).join(', ') + (validas.length > 6 ? '…' : '');
        textoChat = `Agregué ${agregados} gasto(s) a tu cuenta${tienda ? ' de ' + tienda : ''} por ${dinero.format(suma)}: ${lista}. Ya los puedes ver en tu app (toca "Cargar mis datos" si no aparecen).`;
        avisar(`Se agregaron ${agregados} gasto(s) a la cuenta.`);
      }
      if (avisarChat) {
        await api(`soporte/${editor.userId}`, { method: 'POST', body: JSON.stringify({ texto: textoChat }) }).catch(() => {});
      }
      $('#modal-editor').close();
      if (vistaActual === 'vista-chat' && chatActual === editor.userId) verChat(chatActual, { silencioso: true });
      else if (usuarioActual && usuarioActual.id === editor.userId) verDetalle(editor.userId);
    } catch (err) {
      avisar(err.message);
    } finally {
      boton.disabled = false;
    }
  });

  /* ---------- Inicio ---------- */

  (async () => {
    estadoConexion();
    sesion = await DespensaDB.leerSesion();
    if (!sesion) { location.href = '/'; return; }
    const hash = location.hash.slice(1);
    if (/^soporte\/[a-f0-9-]{36}$/.test(hash)) await verChat(hash.split('/')[1]);
    else if (hash === 'soporte') await verSoporte();
    else if (/^[a-f0-9-]{36}$/.test(hash)) await verDetalle(hash);
    else await verUsuarios();
    revisarSoporte();
  })();
})();
