// Marco común de todos los correos de FERSUAZ.NET: cabecera azul con el logo, cuerpo, cuadro "Correos seguros"
// y pie con las redes sociales. Las imágenes son PNG servidos por el sitio (Gmail y Outlook no muestran SVG).
// Cada plantilla deja la marca MARCA_EXTRA; al enviar, conMarca() la cambia por la frase secreta de esa persona
// (o la invitación a crearla) y por las redes configuradas en Marketing › Redes y documentos.

export const MARCA_EXTRA = '<!--fz-extra-->';
export const MARCA_EXTRA_TEXTO = '[[fz-extra]]';
export const REDES_CORREO = Object.freeze(['youtube', 'instagram', 'facebook', 'whatsapp']);
const NOMBRE_RED = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp' };

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Botón principal (enlace). */
export const boton = (url, texto) => `<a href="${esc(url)}" style="display:inline-block;background:#003463;color:#ffffff;text-decoration:none;padding:14px 26px;border-radius:12px;font-weight:bold;font-size:16px">${esc(texto)}</a>`;

/** Página completa del correo. `cuerpo` ya viene en HTML; `pie` es texto corto. */
export function marco({ sitio = 'https://fersuaz.net', cuerpo, pie = '' }) {
  const s = String(sitio).replace(/\/+$/, '');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#F5F8FB;font-family:Arial,Helvetica,sans-serif;color:#0F2A44">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F8FB;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #C7D6E3">
<tr><td align="center" style="background:#003463;padding:26px 28px"><a href="${esc(s)}" style="text-decoration:none"><img src="${esc(s)}/assets/correo/logo-blanco.png" width="180" height="51" alt="FERSUAZ Laboratorio Farmacéutico" style="display:block;border:0;width:180px;height:auto;color:#ffffff;font-size:22px;font-weight:bold"></a></td></tr>
<tr><td style="padding:30px 30px 8px;font-size:16px;line-height:1.55">${cuerpo}</td></tr>
<tr><td style="padding:8px 30px 4px">${MARCA_EXTRA}</td></tr>
${pie ? `<tr><td style="padding:14px 30px 22px;color:#52677A;font-size:13px;line-height:1.5">${esc(pie)}</td></tr>` : ''}
<!--fz-redes-->
</table>
<p style="margin:14px 0 0;color:#52677A;font-size:12px">Laboratorio FERSUAZ · República Dominicana</p>
</td></tr></table></body></html>`;
}

/** Cuadro "Correos seguros": la frase de la persona, o la invitación a crearla. */
export function cuadroSeguro({ frase, sitio }) {
  const url = `${String(sitio).replace(/\/+$/, '')}/panel.html#cuenta`;
  if (frase) {
    return {
      html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#E9F0F6;border:1px solid #C7D6E3;border-radius:12px"><tr><td style="padding:14px 18px;font-size:14px;line-height:1.5">
<strong style="color:#003463">Correo seguro de FERSUAZ.</strong> Tu frase secreta es: <strong style="color:#003463">${esc(frase)}</strong><br><span style="color:#52677A">Si un correo dice ser de FERSUAZ y no trae tu frase, no es nuestro: no abras sus enlaces.</span></td></tr></table>`,
      texto: `Correo seguro de FERSUAZ. Tu frase secreta es: ${frase}\nSi un correo dice ser de FERSUAZ y no trae tu frase, no es nuestro.`,
    };
  }
  return {
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#E9F0F6;border:1px solid #C7D6E3;border-radius:12px"><tr><td style="padding:14px 18px;font-size:14px;line-height:1.5">
<strong style="color:#003463">Activa tus Correos seguros.</strong> Elige una frase secreta en Mi cuenta › Correos seguros: aparecerá en cada correo nuestro y así sabrás que es real. <a href="${esc(url)}" style="color:#246C8E;font-weight:bold">Activarlo ahora</a></td></tr></table>`,
    texto: `Activa tus Correos seguros: elige una frase secreta en Mi cuenta (${url}). Aparecerá en cada correo nuestro y así sabrás que es real.`,
  };
}

/** Pie "Síguenos en nuestras redes", solo con las redes que tienen enlace. */
export function pieRedes({ redes = {}, sitio }) {
  const s = String(sitio).replace(/\/+$/, '');
  const con = REDES_CORREO.filter((r) => /^https:\/\//.test(String(redes[r] ?? '')));
  if (!con.length) return { html: '', texto: '' };
  const iconos = con.map((r) => `<td style="padding:0 6px"><a href="${esc(redes[r])}" title="FERSUAZ en ${NOMBRE_RED[r]}"><img src="${esc(s)}/assets/correo/${r}.png" width="40" height="40" alt="${NOMBRE_RED[r]}" style="display:block;border:0;width:40px;height:40px"></a></td>`).join('');
  return {
    html: `<tr><td align="center" style="background:#F5F8FB;border-top:1px solid #C7D6E3;padding:22px 24px 24px">
<div style="font-weight:bold;color:#003463;font-size:16px;margin-bottom:4px">Síguenos en nuestras redes</div>
<div style="color:#52677A;font-size:13px;margin-bottom:14px">Novedades de FERSUAZ y avisos importantes primero.</div>
<table role="presentation" cellpadding="0" cellspacing="0"><tr>${iconos}</tr></table></td></tr>`,
    texto: `Síguenos: ${con.map((r) => `${NOMBRE_RED[r]} ${redes[r]}`).join(' · ')}`,
  };
}

/**
 * Envuelve el envío: cambia las marcas por el cuadro de Correos seguros de quien recibe y por las redes.
 * frasePara(email) → frase o null si no tiene (o undefined si no tiene cuenta: entonces no se muestra el cuadro).
 */
export function conMarca(correo, { sitio, frasePara = async () => undefined, redes = async () => ({}), log = console }) {
  return {
    get activo() { return correo.activo; },
    get remitente() { return correo.remitente; },
    async enviar(m) {
      const html = typeof m.html === 'string' ? m.html : null;
      const texto = typeof m.texto === 'string' ? m.texto : '';
      if (!(html?.includes(MARCA_EXTRA) || texto.includes(MARCA_EXTRA_TEXTO))) return correo.enviar(m);
      let frase; let r = {};
      try { frase = await frasePara(String(m.para ?? '').trim().toLowerCase()); } catch (e) { log.error?.('Frase de Correos seguros no leída:', e.message); }
      try { r = (await redes()) ?? {}; } catch (e) { log.error?.('Redes no leídas para el correo:', e.message); }
      const seguro = frase === undefined ? { html: '', texto: '' } : cuadroSeguro({ frase, sitio });
      const pie = pieRedes({ redes: r, sitio });
      return correo.enviar({
        ...m,
        ...(html ? { html: html.replace(MARCA_EXTRA, seguro.html).replace('<!--fz-redes-->', pie.html) } : {}),
        texto: texto.replace(MARCA_EXTRA_TEXTO, [seguro.texto, pie.texto].filter(Boolean).join('\n\n')).replace(/\n{3,}/g, '\n\n').trim(),
      });
    },
  };
}

/** Frase secreta de Correos seguros: 3 a 40 caracteres, letras, números, espacios y signos simples. */
export function errorFrase(frase) {
  const f = String(frase ?? '').trim();
  if (f.length < 3) return 'Escribe al menos 3 caracteres.';
  if (f.length > 40) return 'Máximo 40 caracteres.';
  if (!/^[\p{L}\p{N} .,¡!¿?\-_]+$/u.test(f)) return 'Usa letras, números, espacios y signos simples.';
  return null;
}
