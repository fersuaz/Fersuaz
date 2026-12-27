// Al llegar a fersuaz.net (primera vez en esta pestaña del navegador), se abre Iniciar sesión.
// Después, el logo, "Inicio" y las demás páginas del sitio se ven normal. Un enlace con #sección no se desvía.
// Para quitarlo: borrar este archivo y su <script> en index.html.
try {
  if (!location.hash && !sessionStorage.getItem('fz-portada')) {
    sessionStorage.setItem('fz-portada', '1');
    location.replace(`entrar${location.search}`);
  }
} catch { /* sin sessionStorage: se queda en la portada */ }
