/**
 * Gráficas vivas en todo el panel.
 * - Cada tarjeta que tiene una gráfica (barras, dona, columnas o un SVG) recibe "Presentar en grande".
 * - En la página: las barras crecen una vez al aparecer y cada fila se resalta al pasar el cursor.
 * - Al hacer clic en una barra (o en el botón) se abre la presentación: la gráfica en grande, en 3D, que se inclina
 *   con el cursor (o al mover el teléfono), con las barras creciendo y la fila elegida al frente con su detalle.
 * Sin dependencias. Respeta prefers-reduced-motion. Solo muestra lo que ya está en pantalla.
 */
const GRAFICA = '[role="img"][aria-label], svg.grafica, [class*="barra"], [class*="pista"], [class*="diverge"], [class*="dona"], .mm-col-barra';
const NO_TARJETA = 'input, select, textarea, table, form';
const quieto = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** La fila (barra, segmento o elemento de leyenda) que contiene `el`: el primer ancestro con hermanos iguales. */
function filaDe(el, raiz) {
  for (let n = el; n && n !== raiz; n = n.parentElement) {
    const p = n.parentElement; if (!p) break;
    const iguales = [...p.children].filter((c) => c.tagName === n.tagName && (c.classList[0] ?? '') === (n.classList[0] ?? ''));
    if (iguales.length >= 2 && n.textContent.trim()) return n;
  }
  return null;
}

/** Barras que se pueden "hacer crecer": su ancho o alto viene en % en el estilo. */
function barrasDe(raiz) {
  return [...raiz.querySelectorAll('[style]')].filter((x) => /(^|;)\s*(width|height|--w)\s*:/.test(x.getAttribute('style') ?? '') && /%/.test(x.getAttribute('style') ?? ''));
}
function crecer(raiz, { pausa = 40, dur = 700 } = {}) {
  if (quieto() || !raiz.animate) return;
  barrasDe(raiz).forEach((b, i) => {
    const alto = /height\s*:/.test(b.getAttribute('style')) && !/width\s*:/.test(b.getAttribute('style'));
    b.style.transformOrigin = alto ? 'bottom' : 'left';
    b.animate([{ transform: alto ? 'scaleY(0)' : 'scaleX(0)' }, { transform: 'none' }], { duration: dur, delay: Math.min(i, 20) * pausa, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
  });
  raiz.querySelectorAll('[class*="dona"][style*="gradient"], .mv-dona').forEach((d) => d.animate([{ transform: 'rotate(-90deg) scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: dur + 200, easing: 'cubic-bezier(.2,.8,.2,1)' }));
}

let abierta = null;
function presentar(tarjeta, foco = null) {
  if (abierta) cerrar();
  const titulo = tarjeta.querySelector('h1, h2, h3')?.textContent.trim() || 'Gráfica';
  const clon = tarjeta.cloneNode(true);
  clon.querySelectorAll('.graf-grande').forEach((b) => b.remove());
  [clon, ...clon.querySelectorAll('[id]')].forEach((n) => n.removeAttribute('id'));
  clon.querySelectorAll('button, a, [tabindex]').forEach((n) => n.setAttribute('tabindex', '-1'));
  clon.classList.add('graf-clon'); clon.classList.remove('graf-vivo');

  const capa = document.createElement('div');
  capa.className = 'graf-capa'; capa.setAttribute('role', 'dialog'); capa.setAttribute('aria-modal', 'true'); capa.setAttribute('aria-label', `${titulo}, en grande`);
  capa.innerHTML = `<div class="graf-barra-sup"><strong class="graf-tit"></strong><span class="graf-ayuda">Mueve el cursor para inclinarla. Toca una barra para verla al frente.</span>
    <button type="button" class="btn-sec btn-peq" data-a="3d" aria-pressed="true">Vista 3D</button>
    <button type="button" class="btn-sec btn-peq" data-a="full">Pantalla completa</button>
    <button type="button" class="btn btn-peq" data-a="cerrar">Cerrar</button></div>
    <div class="graf-escenario"><div class="graf-escena"></div><div class="graf-piso" aria-hidden="true"></div></div>
    <div class="graf-detalle" aria-live="polite" hidden></div>`;
  capa.querySelector('.graf-tit').textContent = titulo;
  const escena = capa.querySelector('.graf-escena'); escena.append(clon);
  const detalle = capa.querySelector('.graf-detalle');
  const antes = document.activeElement;
  document.body.append(capa); document.body.classList.add('graf-abierta');
  abierta = { capa, antes };

  // Inclinación tipo realidad aumentada: sigue al cursor o al giro del teléfono.
  let tres = !quieto();
  const inclinar = (x, y) => { if (!tres) return; escena.style.setProperty('--ry', `${(x * 14).toFixed(2)}deg`); escena.style.setProperty('--rx', `${(-y * 10).toFixed(2)}deg`); };
  capa.addEventListener('pointermove', (e) => { const r = capa.getBoundingClientRect(); inclinar((e.clientX - r.left) / r.width - 0.5, (e.clientY - r.top) / r.height - 0.5); });
  const giro = (e) => { if (e.gamma != null) inclinar(Math.max(-1, Math.min(1, e.gamma / 30)) / 2, Math.max(-1, Math.min(1, ((e.beta ?? 45) - 45) / 30)) / 2); };
  window.addEventListener('deviceorientation', giro); abierta.giro = giro;
  const ponerTres = (on) => { tres = on; capa.classList.toggle('graf-plano', !on); capa.querySelector('[data-a="3d"]').setAttribute('aria-pressed', String(on)); if (!on) { escena.style.setProperty('--rx', '0deg'); escena.style.setProperty('--ry', '0deg'); } };
  ponerTres(tres);

  const enfocar = (fila) => {
    clon.querySelectorAll('.graf-foco, .graf-tenue').forEach((n) => n.classList.remove('graf-foco', 'graf-tenue'));
    if (!fila) { detalle.hidden = true; return; }
    fila.classList.add('graf-foco');
    for (const h of fila.parentElement.children) if (h !== fila) h.classList.add('graf-tenue');
    detalle.textContent = fila.getAttribute('aria-label') || fila.querySelector('[aria-label]')?.getAttribute('aria-label') || fila.innerText.split('\n').map((x) => x.trim()).filter(Boolean).join(' · ');
    detalle.hidden = false;
  };
  clon.addEventListener('click', (e) => { e.preventDefault(); const f = filaDe(e.target, clon); enfocar(f && !f.classList.contains('graf-foco') ? f : null); });
  capa.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'cerrar') cerrar();
    else if (a === '3d') ponerTres(!tres);
    else if (a === 'full') { try { if (document.fullscreenElement) await document.exitFullscreen(); else await capa.requestFullscreen(); } catch { /* el navegador no lo permite */ } }
  });
  capa.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); cerrar(); return; }
    if (e.key === 'Tab') { const bs = [...capa.querySelectorAll('.graf-barra-sup button')]; const i = bs.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); bs.at(-1).focus(); } else if (!e.shiftKey && i === bs.length - 1) { e.preventDefault(); bs[0].focus(); } }
  });
  capa.querySelector('[data-a="cerrar"]').focus();
  crecer(clon, { pausa: 60, dur: 900 });
  if (foco) { const i = [...tarjeta.querySelectorAll('*')].indexOf(foco); const f = i >= 0 ? clon.querySelectorAll('*')[i] : null; if (f) setTimeout(() => enfocar(f), quieto() ? 0 : 450); }
}
function cerrar() {
  if (!abierta) return;
  const { capa, antes, giro } = abierta; abierta = null;
  window.removeEventListener('deviceorientation', giro);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  capa.remove(); document.body.classList.remove('graf-abierta');
  antes?.focus?.();
}

const vistas = new WeakSet();
const alVer = 'IntersectionObserver' in window ? new IntersectionObserver((xs) => xs.forEach((x) => { if (x.isIntersecting) { alVer.unobserve(x.target); crecer(x.target); } }), { threshold: 0.25 }) : null;

function decorar(raiz) {
  for (const g of raiz.querySelectorAll(GRAFICA)) {
    if (g.closest('.graf-clon, .graf-capa, .graf-grande, nav, header, aside, .tabla-barra, .orden-barra, .lote-barra, [class*="prog"], .menu, dialog')) continue;
    if (g.tagName === 'svg' && g.getBoundingClientRect().width < 80) continue;
    const caja = g.closest('.tarjeta, .mv-graf, figure, section');
    if (!caja || g.closest(NO_TARJETA)) continue;
    // Si la tarjeta tiene formularios o tablas, se presenta el bloque más grande de la gráfica que no los tenga.
    let t = caja;
    if (caja.querySelector(NO_TARJETA)) { t = g; while (t.parentElement && t.parentElement !== caja && !t.parentElement.querySelector(NO_TARJETA)) t = t.parentElement; if (!t.textContent.trim() || t.getBoundingClientRect().height < 40) continue; }
    if (t.dataset.graf || t.closest('[data-graf]')) continue;
    t.dataset.graf = '1'; t.classList.add('graf-vivo');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'graf-grande'; b.title = 'Presentar en grande';
    b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>Presentar en grande</span>';
    b.addEventListener('click', (e) => { e.stopPropagation(); presentar(t); });
    t.prepend(b);
    t.addEventListener('click', (e) => {
      if (e.target.closest('button, a, summary, details[open] > :not(summary)')) return;
      const f = filaDe(e.target, t); if (f && f.closest(GRAFICA + ', ul, ol')) presentar(t, f);
    });
    if (!vistas.has(t)) { vistas.add(t); alVer?.observe(t); }
  }
}

export function activarGraficas(raiz = document.getElementById('vista') ?? document.body) {
  let pend = 0;
  const correr = () => { pend = 0; decorar(raiz); };
  new MutationObserver(() => { if (!pend) pend = requestAnimationFrame(correr); }).observe(raiz, { childList: true, subtree: true });
  correr();
}
