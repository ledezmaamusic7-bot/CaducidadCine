/*
 * auth.js — Inicio de sesión: usuario y contraseña, o cuenta de Google.
 * Expone `DespensaAuth` con:
 *   iniciar({ alEntrar, avisar })  → muestra el login o entra directo si ya hay sesión
 *   cerrarSesion()                  → sale y borra del celular los gastos de esa cuenta
 */
(function (global) {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  let modo = 'entrar';
  let avisar = () => {};

  const el = {
    pantalla: $('#pantalla-login'),
    app: $('#app'),
    pestanas: document.querySelectorAll('.pestanas button'),
    form: $('#form-login'),
    campoNombre: $('#campo-nombre'),
    password: $('#form-login [name=password]'),
    error: $('#login-error'),
    btn: $('#btn-login'),
    bloqueGoogle: $('#bloque-google'),
    btnGoogle: $('#btn-google'),
    offline: $('#login-offline')
  };

  async function pedir(ruta, opciones = {}) {
    let res;
    try {
      res = await fetch(ruta, {
        ...opciones,
        headers: { 'Content-Type': 'application/json', ...(opciones.headers || {}) }
      });
    } catch (e) {
      throw new Error('Necesitas internet para iniciar sesión.');
    }
    const tipo = res.headers.get('content-type') || '';
    const datos = tipo.includes('application/json') ? await res.json() : null;
    if (!res.ok || !datos) {
      throw new Error((datos && datos.error) || 'El servidor no está disponible. Intenta más tarde.');
    }
    return datos;
  }

  /* ---------- Pantalla de login ---------- */

  function cambiarModo(nuevo) {
    modo = nuevo;
    el.pestanas.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.modo === modo)));
    const registro = modo === 'registro';
    el.campoNombre.hidden = !registro;
    el.password.autocomplete = registro ? 'new-password' : 'current-password';
    el.btn.textContent = registro ? 'Crear cuenta' : 'Iniciar sesión';
    mostrarError('');
  }

  function mostrarError(mensaje) {
    el.error.textContent = mensaje;
    el.error.hidden = !mensaje;
  }

  function actualizarAvisoOffline() {
    el.offline.hidden = navigator.onLine;
  }

  async function entrarCon(sesion) {
    await DespensaDB.guardarSesion(sesion);
    if ('BroadcastChannel' in window) new BroadcastChannel('despensa').postMessage('sesion');
    location.reload(); // recarga limpia con los datos de la nueva cuenta
  }

  el.pestanas.forEach((b) => b.addEventListener('click', () => cambiarModo(b.dataset.modo)));

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    mostrarError('');
    const datos = Object.fromEntries(new FormData(el.form));
    el.btn.disabled = true;
    try {
      const sesion = await pedir(modo === 'registro' ? '/api/auth/registro' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ nombre: datos.nombre, usuario: datos.usuario, password: datos.password })
      });
      await entrarCon(sesion);
    } catch (err) {
      mostrarError(err.message);
      el.btn.disabled = false;
    }
  });

  /* ---------- Google ---------- */

  async function prepararGoogle() {
    let clientId;
    try {
      clientId = (await pedir('/api/auth/config')).google;
    } catch (e) {
      return; // sin internet o sin servidor: solo usuario y contraseña
    }
    if (!clientId) return;

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
      google.accounts.id.initialize({
        client_id: clientId,
        ux_mode: 'popup',
        callback: async (respuesta) => {
          mostrarError('');
          try {
            const sesion = await pedir('/api/auth/google', {
              method: 'POST',
              body: JSON.stringify({ credential: respuesta.credential })
            });
            await entrarCon(sesion);
          } catch (err) {
            mostrarError(err.message);
          }
        }
      });
      google.accounts.id.renderButton(el.btnGoogle, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'continue_with',
        locale: 'es',
        width: Math.min(320, el.btnGoogle.clientWidth || 320)
      });
      el.bloqueGoogle.hidden = false;
    };
    document.head.append(script);
  }

  /* ---------- API pública ---------- */

  function mostrarLogin() {
    el.app.hidden = true;
    el.pantalla.hidden = false;
    cambiarModo('entrar');
    actualizarAvisoOffline();
    window.addEventListener('online', actualizarAvisoOffline);
    window.addEventListener('offline', actualizarAvisoOffline);
    prepararGoogle();
  }

  async function iniciar(opciones) {
    avisar = opciones.avisar || avisar;
    const sesion = await DespensaDB.leerSesion();
    if (!sesion) {
      mostrarLogin();
      return;
    }
    el.pantalla.hidden = true;
    el.app.hidden = false;
    await opciones.alEntrar(sesion);

    // Con internet, confirma que la sesión siga siendo válida.
    if (navigator.onLine) {
      try {
        const res = await fetch('/api/auth/yo', { headers: { Authorization: 'Bearer ' + sesion.token } });
        if (res.status === 401) sesionExpirada();
        else if (res.ok) {
          const datos = await res.json();
          const btnAdmin = document.getElementById('btn-admin');
          if (btnAdmin) btnAdmin.hidden = !datos.admin; // el servidor decide quién es administrador
        }
      } catch (e) { /* sin internet: se sigue trabajando offline */ }
    }
  }

  // La sesión venció: se pide entrar de nuevo, pero los gastos del celular se conservan.
  async function sesionExpirada() {
    await DespensaDB.borrarSesion();
    avisar('Tu sesión expiró. Vuelve a iniciar sesión; tus gastos siguen en el celular.', 5000);
    setTimeout(() => location.reload(), 2500);
  }

  // Botón "Salir": cierra sesión y borra del celular los gastos de esta cuenta.
  async function cerrarSesion() {
    const sesion = await DespensaDB.leerSesion();
    if (!sesion) return location.reload();

    const contar = async () => (await DespensaDB.pendientes()).length + (await DespensaDB.presupuestosPendientes()).length;
    let pendientes = await contar();
    if (pendientes && navigator.onLine) {
      try { await DespensaSync.sincronizar(); } catch (e) { /* se avisa abajo */ }
      pendientes = await contar();
    }
    const mensaje = pendientes
      ? `Tienes ${pendientes} cambio(s) sin sincronizar que se perderán si sales ahora. ¿Salir de todos modos?`
      : '¿Cerrar sesión? Tus gastos quedan guardados en tu cuenta.';
    if (!confirm(mensaje)) return;

    try {
      await fetch('/api/auth/salir', { method: 'POST', headers: { Authorization: 'Bearer ' + sesion.token } });
    } catch (e) { /* sin internet: la sesión vencerá sola */ }

    await DespensaDB.borrarSesion();
    await DespensaDB.borrarDatosDe(sesion.usuario.id);
    if (global.google && google.accounts) google.accounts.id.disableAutoSelect();
    if ('BroadcastChannel' in window) new BroadcastChannel('despensa').postMessage('sesion');
    location.reload();
  }

  global.DespensaAuth = { iniciar, cerrarSesion, sesionExpirada };
})(window);
