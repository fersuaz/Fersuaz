// Tour guiado del panel: los pasos de cada rol, en el orden en que se trabaja.
// Cada paso apunta a una pantalla del menú (id). Si la persona no tiene esa pantalla en su menú, el paso no sale.
// Solo texto: el recorrido lo arma panel.js. Para cambiar el contenido, se edita aquí y se sube VERSION_TOUR.
export const VERSION_TOUR = 3;

const INICIO_COMUN = {
  titulo: 'Bienvenido a FERSUAZ.NET',
  texto: 'Este recorrido te enseña, pantalla por pantalla, cómo hacer tu trabajo en la plataforma. Puedes avanzar, volver o abrir cada pantalla mientras lo lees.',
  pasos: [
    'El menú de la izquierda tiene todas tus pantallas. En el teléfono se abre con el botón ☰ de arriba.',
    'La campana te avisa de lo nuevo: aprobaciones, pagos, cronogramas y campañas. Lo que llega ahí también te llega al correo.',
    'La lupa busca en todo tu panel. En la computadora, también con la tecla /.',
    'El botón de ayuda (los audífonos, abajo a la derecha) abre un ticket con servicio al cliente.',
  ],
};
const FIN_COMUN = {
  titulo: 'Listo, ya conoces tu panel',
  texto: 'Si quieres verlo otra vez, entra a Tu cuenta (tu nombre arriba) y elige «Ver el tour». Si no quieres que salga cada vez que entras, deja marcada la casilla «No mostrar al entrar» y termina.',
  pasos: [],
};

const MEDICO = [
  { id: 'inicio', titulo: 'Inicio', texto: 'Tu resumen: cómo vas este mes con tus recetas y tu aporte, y lo que te falta.', pasos: ['Si te vas de vacaciones, actívalas en la tarjeta «Tu estado»: eliges el día en que sales y el día en que regresas. Arriba a la derecha siempre ves si estás «Activo» o de «Vacaciones».'] },
  { id: 'miApoyo', titulo: 'Mi apoyo', texto: 'El programa de apoyo de FERSUAZ contigo: tu modalidad de aporte y en qué estado está.', pasos: ['Revisa tu modalidad (anual, mensual o por rango).', 'Si quieres cambiarla, envía la solicitud desde aquí: la gerencia la revisa y te avisa por la campana.'] },
  { id: 'miAnual', titulo: 'Mi aporte anual', texto: 'Tus metas del año, tu categoría y lo que llevas ganado mes a mes.' },
  { id: 'miMensual', titulo: 'Mi aporte mensual', texto: 'Tu monto fijo de cada mes y si el mes ya está listo para pagarse.' },
  { id: 'miRango', titulo: 'Mi aporte por rango', texto: 'Tu monto del mes según cuántas recetas aprobadas tuviste. Mientras más recetas, más alto el rango.' },
  { id: 'receta', titulo: 'Cargar recetas', texto: 'Aquí subes las fotos de tus prescripciones. Cada receta lleva tu nombre sin que lo busques.', pasos: [
    'Elige el lugar donde recetaste. Si aún no tienes lugares, puedes cargar igual y agregarlos en Mi perfil.',
    'Toma o sube las fotos. Puedes subir varias de una vez.',
    'Marca los medicamentos de cada receta. El paciente es opcional.',
    'Solo se reciben recetas del mes en curso. Las fotos repetidas se rechazan.',
    'Todas pasan a revisión. Cuando se aprueban, cuentan para tu aporte del mes.',
  ] },
  { id: 'misRecetas', titulo: 'Mis recetas', texto: 'Las recetas que cargaste y en qué estado están: en revisión, aprobadas o rechazadas con su motivo.', pasos: ['Si una receta está incompleta, ábrela y complétala.', 'Si se rechazó por algo que se puede corregir, corrígela y vuelve a enviarla.'] },
  { id: 'miCloseUp', titulo: 'Mi Close Up', texto: 'Tu información de mercado del mes, según el reporte de Close Up que carga FERSUAZ.' },
  { id: 'miBancoMedico', titulo: 'Mi cuenta de banco', texto: 'La cuenta donde FERSUAZ te transfiere tu aporte.', pasos: ['Registra tu banco, el tipo de cuenta y el número.', 'Sin cuenta, el pago queda detenido hasta que la agregues.', 'Cuando se te paga, recibes el aviso en la campana y en tu correo.'] },
  { id: 'miPerfilMedico', titulo: 'Mi perfil', texto: 'Tu especialidad, tu tratamiento (Dr. o Dra.) y tus lugares de trabajo.', pasos: ['Agrega cada clínica u hospital donde trabajas.', 'Si un lugar no está en la lista, escríbelo: FERSUAZ lo revisa.'] },
];

const DEPENDIENTE = [
  { id: 'inicio', titulo: 'Inicio', texto: 'Tu avance del mes: lo que llevas vendido y lo que te falta para tu meta.', pasos: ['Si te vas de vacaciones, actívalas en la tarjeta «Tu estado»: eliges el día en que sales y el día en que regresas. Arriba a la derecha siempre ves si estás «Activo» o de «Vacaciones».'] },
  { id: 'voucher', titulo: 'Cargar vouchers', texto: 'Cada venta de un medicamento FERSUAZ se registra con la foto de su voucher.', pasos: [
    'Toma una foto clara del voucher o la factura, donde se lea la fecha y el total.',
    'Marca los medicamentos FERSUAZ que se vendieron y sus cantidades.',
    'Envíalo. Queda en revisión; cuando se aprueba, suma a tu comisión.',
    'No cargues el mismo voucher dos veces: el sistema lo detecta.',
  ] },
  { id: 'misVouchers', titulo: 'Mis vouchers', texto: 'Todos tus vouchers y su estado: en revisión, aprobado o rechazado con su motivo. Ningún voucher aprobado se borra.' },
  { id: 'misMeses', titulo: 'Mis meses', texto: 'Cada mes pasa por sus pasos: ventas, revisión, cierre y pago. Cuando tu mes se completa, te avisamos por la campana.' },
  // Encargado de farmacia (solo salen si su menú tiene estas pantallas).
  { id: 'reporte', titulo: 'Cargar reporte', texto: 'Sube el reporte de ventas de la farmacia en Excel o PDF.', pasos: ['Elige desde y hasta qué fecha cubre el reporte.', 'Sube el archivo: el sistema lee los medicamentos FERSUAZ, las cantidades y los precios, y te los muestra.', 'Revisa el total y envíalo a revisión. Un archivo ya cargado antes se rechaza.'] },
  { id: 'misReportes', titulo: 'Mis reportes', texto: 'Tus reportes y su estado: en revisión, aprobado o rechazado con su motivo, y si ya se le pagó a la farmacia.' },
  { id: 'bancoFarmacia', titulo: 'Cuenta de la farmacia', texto: 'La cuenta donde FERSUAZ le paga a la farmacia la comisión de sus reportes aprobados. Sin cuenta, no se puede pagar.' },
  { id: 'banco', titulo: 'Mi cuenta de banco', texto: 'La cuenta donde se te paga la comisión.', pasos: ['Registra tu banco, el tipo de cuenta y el número.', 'Si no tienes cuenta propia, se le puede pagar a la cuenta de tu farmacia.'] },
];

const REPRESENTANTE = [
  { id: 'inicio', titulo: 'Inicio', texto: 'Tu día: lo que tienes programado, tus avisos y cómo vas con tus metas.', pasos: ['Si te vas de vacaciones, actívalas en la tarjeta «Tu estado»: eliges el día en que sales y el día en que regresas. Arriba a la derecha siempre ves si estás «Activo» o de «Vacaciones». Se avisa a tu supervisor y a la gerencia.'] },
  { id: 'miRuta', titulo: 'Mi ruta', texto: 'Tu plan del mes: dónde trabajas cada mañana y cada tarde. Lo programa la gerencia.', pasos: ['Revísala al empezar la semana.', 'Si un día no puedes cumplirla, avísale a tu supervisor antes.'] },
  { id: 'operativo', titulo: 'Operativo de hoy', texto: 'Registra cada centro donde trabajas hoy. Las recetas se cargan dentro de ese centro.', pasos: ['Al llegar al centro, ábrelo aquí.', 'Luego carga las recetas de ese centro.', 'Repite con cada centro del día.'] },
  { id: 'receta', titulo: 'Cargar recetas', texto: 'Sube la foto de cada prescripción con sus medicamentos.', pasos: [
    'Elige el operativo (el centro de hoy).',
    'Elige el médico que recetó. Si no está, agrégalo: la gerencia lo valida.',
    'Marca los medicamentos y las unidades. El paciente es opcional.',
    'Envía. La receta pasa a revisión y cuenta para tus metas cuando se aprueba.',
  ] },
  { id: 'misRecetas', titulo: 'Mis recetas', texto: 'Las recetas que te faltan por completar. Para que cuenten necesitan el establecimiento y los medicamentos.' },
  { id: 'jornadas', titulo: 'Mis jornadas', texto: 'Tus días de trabajo con su recorrido. El sistema calcula los kilómetros, el combustible y los viáticos.', pasos: ['Abre la jornada del día.', 'Marca cada visita cuando la hagas: así cuenta para tu meta de visitas.'] },
  { id: 'presupuesto', titulo: 'Mi presupuesto', texto: 'Tus viáticos del mes: combustible, comida y hotel, separados de tu salario.', pasos: ['Revisa cuánto te corresponde.', 'Registra cada gasto con su comprobante.', 'Verás cuánto te queda disponible.'] },
  { id: 'metas', titulo: 'Mis metas', texto: 'Tus metas del mes y cuánto llevas de cada una.' },
  { id: 'miDesempeno', titulo: 'Mi resumen comercial', texto: 'Tus ventas por territorio según el reporte del mes que publica la gerencia.' },
  { id: 'miMetaEtapa', titulo: 'Mi meta por etapas', texto: 'Tu meta dividida en etapas. Cada etapa que logras te acerca al incentivo.' },
  { id: 'desComparador', titulo: 'Comparación mensual', texto: 'Tu venta neta de un mes contra otro, para ver si subes o bajas.' },
  { id: 'misTerritorios', titulo: 'Mis territorios', texto: 'Los territorios que compartes con tu equipo y sus resultados cuando se publica el reporte.' },
  { id: 'territorio', titulo: 'Movimiento de mi zona', texto: 'Qué medicamentos se mueven en tu zona: recetas y ventas por provincia y por lugar.' },
  { id: 'colocar', titulo: 'Colocar medicamentos', texto: 'Lo que colocas en una farmacia sube su inventario y queda como factura.', pasos: ['Elige la farmacia.', 'Marca los medicamentos y cantidades.', 'Guarda. También puedes subir la factura en Excel, PDF o foto.'] },
  { id: 'reposicion', titulo: 'Reposición y ventas', texto: 'Qué vendió cada farmacia y qué hay que reponer, según los conteos y los vouchers aprobados.' },
  { id: 'pasarInventario', titulo: 'Pasar inventario', texto: 'Cuenta lo que hay en el anaquel de cada farmacia de tu zona, una vez por semana.', pasos: ['Elige la farmacia.', 'Escribe cuántas unidades hay de cada medicamento.', 'El sistema calcula lo vendido y le avisa al vendedor qué reponer.'] },
  { id: 'invZona', titulo: 'Inventario de mi zona', texto: 'Lo que hay en las farmacias de tu zona, medicamento por medicamento.' },
  { id: 'alertas', titulo: 'Alertas', texto: 'Avisos de cuando lo recetado en una zona se acerca a lo que queda en sus farmacias.' },
  { id: 'establecimientos', titulo: 'Establecimientos', texto: 'Los centros, clínicas y farmacias de tu zona. Lo que agregues queda pendiente hasta que la gerencia lo valida.' },
  { id: 'voucher', titulo: 'Cargar vouchers', texto: 'Sube el voucher de una venta en farmacia con sus medicamentos. Pasa a revisión.' },
  { id: 'misVouchers', titulo: 'Vouchers cargados', texto: 'Los vouchers que cargaste y su estado.' },
  { id: 'cronogramasEquipo', titulo: 'Cronogramas del equipo', texto: 'Reuniones, capacitaciones y planes de trabajo. Te llegan a la campana y al correo con su PDF.', pasos: ['Ábrelo para marcarlo como visto: la gerencia ve quién lo leyó.', 'La reunión de cierre es el primer viernes de cada mes.'] },
  { id: 'calendario', titulo: 'Calendario y diseños', texto: 'Las fechas corporativas del año con sus mensajes y diseños para redes.' },
];

const FINANZAS = [
  { id: 'inicio', titulo: 'Inicio', texto: 'Tu resumen: cuánto hay por pagar, a cuántos y lo más urgente.' },
  { id: 'finHoy', titulo: 'Pendiente hoy', texto: 'Lo que toca hacer hoy. Lo que lleva más días esperando sale primero.' },
  { id: 'finPorPagar', titulo: 'Por pagar', texto: 'Todo lo que ya se puede pagar, uno por uno: aportes a médicos, comisiones de dependientes y reportes de farmacias.', pasos: ['El monto a transferir es el neto, con el ISR ya descontado.', 'Pulsa Pagar, escribe la referencia de la transferencia y confirma.', 'Un pago registrado no se borra. Un error se corrige con un ajuste.'] },
  { id: 'finReporte', titulo: 'Reporte de pagos', texto: 'A quién transferir, a qué cuenta y cuánto. Es el reporte para el banco.', pasos: [
    'Filtra por tipo y por mes. Exporta a Excel o PDF para el banco.',
    'Para pagar de una vez: marca «Marcar todo» (o los que quieras) y pulsa «Pagar ahora».',
    'Solo se paga lo listo y con cuenta de banco; lo demás te dice por qué quedó fuera.',
    'Si alguien no se debe pagar, márcalo y usa «Excluir del pago» con su motivo. No se borra nada.',
    'Abrir este reporte queda registrado.',
  ] },
  { id: 'finPendientes', titulo: 'Pendientes de pago', texto: 'Lo que se paga más adelante y lo que está detenido porque falta la cuenta de banco.' },
  { id: 'finPagos', titulo: 'Todos los pagos', texto: 'El historial de todo lo pagado, con referencia y quién lo registró.' },
  { id: 'finActividad', titulo: 'Mi actividad', texto: 'Lo que hiciste en la plataforma: pagos, cuentas registradas y reportes abiertos.' },
  { id: 'calendario', titulo: 'Calendario', texto: 'Las fechas corporativas del año.' },
];

const DIRECCION = [
  { id: 'inicio', titulo: 'Inicio', texto: 'El estado del equipo: lo pendiente de aprobar, las alertas y los números del mes.' },
  { id: 'tareas', titulo: 'Tareas sugeridas', texto: 'Lo que conviene hacer para vender más, según recetas, vouchers, ventas y metas. Ordenadas por prioridad.' },
  { id: 'planRuta', titulo: 'Plan de ruta', texto: 'La ruta del mes de cada representante: mañana y tarde de cada día, feriados y lo que cuesta.' },
  { id: 'cronogramas', titulo: 'Cronogramas', texto: 'Programa los días de cada representante.', pasos: ['Elige el representante.', 'Asigna los lugares de cada día.', 'El sistema calcula kilómetros, combustible y viáticos.'] },
  { id: 'viaticos', titulo: 'Presupuestos', texto: 'Los viáticos del mes de todo el equipo: solicitado, entregado y justificado. Siempre separados del salario.' },
  { id: 'revisionGlobal', titulo: 'Revisión global', texto: 'Las recetas, los vouchers y los reportes que esperan revisión, en un solo lugar.', pasos: ['Abre cada uno y compara la foto con lo registrado.', 'Aprueba, o rechaza con el motivo. Si se puede corregir, márcalo como corregible.'] },
  { id: 'representantes', titulo: 'Representantes', texto: 'El equipo: sus datos, su zona, su vehículo y su contraseña inicial.' },
  { id: 'vacacionesEquipo', titulo: 'Vacaciones del equipo', texto: 'Cuántos médicos, representantes, dependientes y encargados de farmacia están activos y cuántos de vacaciones hoy.', pasos: ['Toca una tarjeta para ver solo ese grupo.', 'Usa el buscador y el botón Filtros (grupo, provincia, puesto, cuándo regresan).', 'Cada persona activa sus vacaciones en su panel; el día de su regreso vuelve a activo sola.'] },
  { id: 'establecimientos', titulo: 'Establecimientos', texto: 'Hospitales, clínicas y farmacias. Valida lo que agregan el equipo y los médicos.' },
  { id: 'catalogo', titulo: 'Catálogo', texto: 'Medicamentos, farmacias y médicos. En Médicos completas las fichas creadas automáticamente («Por confirmar») o las unes con la ficha que ya existía.' },
  { id: 'metas', titulo: 'Metas', texto: 'Las metas del mes por representante.' },
  { id: 'desPanel', titulo: 'Dashboard general', texto: 'Ventas de todos los territorios según el reporte publicado.' },
  { id: 'desComparador', titulo: 'Comparador mensual', texto: 'La venta de un mes contra otro, por territorio.' },
  { id: 'desMetas', titulo: 'Configuración de metas', texto: 'La meta general y la de cada territorio. Cada cambio queda en el historial con su motivo.' },
  { id: 'metasEtapas', titulo: 'Metas por etapas', texto: 'Divide la meta de cada puesto en etapas.' },
  { id: 'desReportes', titulo: 'Carga de reportes', texto: 'Sube el reporte de ventas del mes. Cada carga es una versión; la anterior no se borra.' },
  { id: 'kpis', titulo: 'KPI por lugar y médico', texto: 'Qué medicamentos se recetan, cuántos y dónde. Solo cuentan recetas y vouchers aprobados.' },
  { id: 'aportesCloseUp', titulo: 'Aportes y Close Up', texto: 'Los médicos de aporte, su Close Up, lo que se les debe y sus categorías.', pasos: ['Agrega un médico al programa y elige su modalidad.', 'Cierra cada mes para calcular su aporte.', 'Finanzas paga lo que quede listo.'] },
  { id: 'finReporte', titulo: 'Reporte de pagos', texto: 'A quién se le debe y a qué cuenta. Desde aquí también se puede marcar todo y pagar de una vez.' },
  { id: 'territorio', titulo: 'Movimiento por territorio', texto: 'Recetas y ventas por provincia, municipio y lugar.' },
  { id: 'comisiones', titulo: 'Comisiones', texto: 'El porcentaje de comisión, lo acumulado y el cierre de cada período para pagarlo.' },
  { id: 'reportes', titulo: 'Reporte de recetas', texto: 'Todas las recetas del mes, para filtrar y exportar.' },
  { id: 'calendario', titulo: 'Calendario corporativo', texto: 'Las fechas del año con su mensaje y su diseño. Nada se publica solo: pasa por diseño, revisión y aprobación, y aprobación médica si menciona un producto.' },
  { id: 'cronogramasTrabajo', titulo: 'Cronogramas de trabajo', texto: 'Reuniones, capacitaciones y planes del equipo.', pasos: ['Crea el cronograma con su agenda, lugar, anfitrión y presentador.', 'Al publicarlo, le llega al equipo por la campana y por correo con su PDF.', 'Usa «Planificar reuniones de cierre» para los primeros viernes de cada mes.', 'En «Quién lo vio» sabes quién lo leyó.'] },
  { id: 'cumpleanos', titulo: 'Cumpleaños', texto: 'Los cumpleaños del equipo y sus felicitaciones.' },
  { id: 'cronogramasEquipo', titulo: 'Cronogramas del equipo', texto: 'Lo que ve el equipo de los cronogramas publicados.' },
  { id: 'marketing', titulo: 'Marketing', texto: 'Campañas a la campana y al correo de quien elijas.', pasos: ['Crea la campaña, elige a quién va y agrega un banner si quieres.', 'En la columna Lectura ves cuántos la abrieron, quiénes sí y quiénes no.'] },
  { id: 'perfiles', titulo: 'Perfiles de viático', texto: 'Vehículo, residencia, tarifa y tope de cada representante.' },
  { id: 'precios', titulo: 'Precios de combustible', texto: 'Los precios de la semana que usa el cálculo de combustible.' },
  { id: 'soporte', titulo: 'Servicio al cliente', texto: 'Los tickets que abren los usuarios con el botón de ayuda. Responde aquí: la persona recibe el aviso en su campana.' },
  { id: 'solicitudes', titulo: 'Cuentas y accesos', texto: 'Las cuentas nuevas que esperan aprobación y los accesos del equipo.', pasos: ['Revisa cada solicitud y apruébala o recházala con el motivo.', 'Al aprobar un médico, se crea su ficha. Si ya existía, únelas en Catálogo.'] },
];

const POR_ROL = { medico: MEDICO, dependiente: DEPENDIENTE, representante: REPRESENTANTE, finanzas: FINANZAS, administrador: DIRECCION, gerencia: DIRECCION, supervisor: DIRECCION };

/**
 * Pasos del tour para una persona. `menu` = Map(id → etiqueta) de su menú visible: un paso sale solo si su pantalla
 * está en el menú de la persona, y toma la etiqueta que ella ve.
 */
export function pasosTour(rol, menu) {
  const pasos = (POR_ROL[rol] ?? []).filter((p) => menu.has(p.id)).map((p) => ({ ...p, etiqueta: menu.get(p.id) }));
  return [INICIO_COMUN, ...pasos, FIN_COMUN];
}
