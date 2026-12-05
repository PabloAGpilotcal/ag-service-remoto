/* Generador de PDF: Pre Orden de Reparación (PVS-F-21 / F8.2-20) y Descripción de Tareas (F8.2-08B / F8.2-08).
   Requiere jsPDF (window.jspdf.jsPDF) y la constante MEMBRETE (data URL del membrete A4). */
var PDFGEN = (function () {
  var GRIS = [217, 217, 217], GRIS_CLARO = [235, 235, 235];
  var DASH = '-------------------------';

  function fmtFecha(iso, corto) {
    if (!iso) return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!m) return String(iso);
    return m[3] + '/' + m[2] + '/' + (corto ? m[1].slice(2) : m[1]);
  }
  function s(v) { return v == null ? '' : String(v).trim(); }

  function nuevoDoc(jsPDF) {
    var doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    doc.setLineWidth(0.25);
    doc.setDrawColor(0);
    return doc;
  }
  function fondo(doc) { doc.addImage(MEMBRETE, 'JPEG', 0, 0, 210, 297, 'membrete', 'FAST'); }

  function cajaDocumento(doc, x, y, codigo, evo, fecha, pagina, negrita) {
    doc.setFont('helvetica', negrita ? 'bold' : 'normal'); doc.setFontSize(7.5);
    var filas = [['Documento:', codigo], ['Evolución:', evo], ['Fecha:', fecha], ['Página', pagina]];
    filas.forEach(function (f, i) {
      doc.text(f[0], x, y + i * 3.7);
      doc.text(f[1], x + 57, y + i * 3.7, { align: 'right' });
    });
  }

  function celda(doc, x, y, w, h, fill) {
    if (fill) { doc.setFillColor.apply(doc, fill); doc.rect(x, y, w, h, 'FD'); }
    else doc.rect(x, y, w, h);
  }

  /* Texto con opciones (SI – NO): tacha las que no se eligieron */
  function opciones(doc, x, yBase, ops, elegida, sep) {
    sep = sep || ' – ';
    var cx = x;
    ops.forEach(function (op, i) {
      doc.text(op, cx, yBase);
      var w = doc.getTextWidth(op);
      if (elegida && elegida !== op) {
        doc.setLineWidth(0.45);
        doc.line(cx - 0.6, yBase - 1.2, cx + w + 0.6, yBase - 1.2);
        doc.setLineWidth(0.25);
      }
      cx += w;
      if (i < ops.length - 1) { doc.text(sep, cx, yBase); cx += doc.getTextWidth(sep); }
    });
    return cx;
  }

  /* Escribe "etiqueta respuesta" o "etiqueta------" dentro de una fila; devuelve alto usado */
  function filaPregunta(doc, X0, W, y, etiqueta, nota, valor, H) {
    var pad = 1.9;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    var lw = doc.getTextWidth(etiqueta);
    var nw = 0;
    if (nota) { doc.setFont('helvetica', 'italic'); doc.setFontSize(6.5); nw = doc.getTextWidth(nota) + 1.5; }
    var disponible = W - pad * 2 - lw - nw - 1.5;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    var lineas = valor ? doc.splitTextToSize(valor, disponible) : [];
    var extra = [];
    if (lineas.length > 1) {
      // primera línea al lado de la etiqueta, el resto debajo a todo el ancho
      var primera = lineas[0];
      var resto = valor.slice(primera.length).trim();
      extra = doc.splitTextToSize(resto, W - pad * 2);
      lineas = [primera];
    }
    var alto = H + extra.length * 4.6;
    celda(doc, X0, y, W, alto);
    var yb = y + H - 1.6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text(etiqueta, X0 + pad, yb);
    var cx = X0 + pad + lw;
    if (nota) { doc.setFont('helvetica', 'italic'); doc.setFontSize(6.5); doc.text(nota, cx + 1, yb); cx += nw; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    if (valor) {
      doc.text(lineas[0], cx + 1.5, yb);
      extra.forEach(function (l, i) { doc.text(l, X0 + pad, yb + (i + 1) * 4.6); });
    } else {
      doc.setFont('helvetica', 'normal');
      var dash = '';
      while (doc.getTextWidth(dash + '--') < X0 + W - pad - cx - 1.5) dash += '-';
      doc.text(dash, cx + 1, yb);
    }
    doc.setFont('helvetica', 'normal');
    return alto;
  }

  function filaSiNo(doc, X0, W, y, etiqueta, nota, ops, elegida, xOps, H, colaGuiones) {
    celda(doc, X0, y, W, H);
    var yb = y + H - 1.6;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.text(etiqueta, X0 + 1.9, yb);
    if (nota) {
      var lw = doc.getTextWidth(etiqueta);
      doc.setFont('helvetica', 'italic'); doc.setFontSize(6.5);
      doc.text(nota, X0 + 1.9 + lw + 1, yb);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    }
    var fin = opciones(doc, xOps, yb, ops, elegida);
    if (colaGuiones) {
      var d = ''; while (doc.getTextWidth(d + '--') < X0 + W - 2 - fin) d += '-';
      doc.text(d, fin, yb);
    }
    return H;
  }

  function banda(doc, X0, W, y, texto, H) {
    celda(doc, X0, y, W, H, GRIS);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10.5);
    doc.text(texto, X0 + W / 2, y + H - 1.6, { align: 'center' });
    return H;
  }

  /* ================= PRE ORDEN ================= */
  function preOrden(jsPDF, d) {
    var doc = nuevoDoc(jsPDF);
    var X0 = 11, W = 188, H = 5.6, XM = 121;
    // ---------- Página 1
    fondo(doc);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(13);
    doc.text('Pre Orden de Reparación', 10, 41.8);
    cajaDocumento(doc, 129, 41.3, 'PVS-F-21', 'Evo:02', '25/04/2024', '1 de 2');

    var y = 61.5;
    y += banda(doc, X0, W, y, 'DATOS DE CLIENTE', H);
    function par(l1, v1, l2, v2) {
      celda(doc, X0, y, XM - X0, H); celda(doc, XM, y, X0 + W - XM, H);
      var yb = y + H - 1.6;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
      doc.text(l1, X0 + 1.9, yb); var a = doc.getTextWidth(l1);
      doc.text(l2, XM + 1.9, yb); var b = doc.getTextWidth(l2);
      doc.setFont('helvetica', 'bold');
      fitText(doc, s(v1), X0 + 1.9 + a + 2, yb, XM - X0 - a - 5, 10);
      fitText(doc, s(v2), XM + 1.9 + b + 2, yb, X0 + W - XM - b - 5, 10);
      doc.setFont('helvetica', 'normal');
      y += H;
    }
    par('Razón Social:', d.razonSocial, 'Contacto:', d.contacto);
    par('Teléfono:', d.telefono, 'Horas de motor:', d.horasMotor);
    var modSerie = [s(d.modelo), s(d.serie)].filter(Boolean).join(' - ');
    par('Modelo y N° serie:', modSerie, 'Fecha:', fmtFecha(d.fecha));
    celda(doc, X0, y, W, H);
    doc.setFontSize(10); doc.text('Responsable del Relevamiento:', X0 + 1.9, y + H - 1.6);
    doc.setFont('helvetica', 'bold'); doc.text(s(d.responsable), X0 + 1.9 + doc.getTextWidth('Responsable del Relevamiento:') + 4, y + H - 1.6);
    doc.setFont('helvetica', 'normal'); y += H;

    y += banda(doc, X0, W, y, 'Relevamiento del desperfecto', H);
    y += filaSiNo(doc, X0, W, y, '¿La máquina está parada?', '(Marcar la respuesta correcta)', ['SI', 'NO'], d.maquinaParada, 140, H);
    celda(doc, X0, y, W, H);
    doc.setFontSize(10); doc.text('Descripción de la falla', X0 + 1.9, y + H - 1.6);
    doc.setFont('helvetica', 'italic'); doc.setFontSize(6.5);
    doc.text('(Utilizar las mismas palabras del Cliente):', X0 + 1.9 + 37.5, y + H - 1.6);
    doc.setFont('helvetica', 'normal'); y += H;
    // 8 renglones de falla
    var fz = 10, falla;
    do { doc.setFontSize(fz); falla = doc.splitTextToSize(s(d.falla), W - 4); fz -= 0.5; } while (falla.length * (fz + 0.5) * 0.43 > 8 * H && fz >= 6);
    var paso = falla.length > 8 ? (8 * H) / falla.length : H;
    if (falla.length > 8) celda(doc, X0, y, W, 8 * H); else for (var i = 0; i < 8; i++) celda(doc, X0, y + i * H, W, H);
    falla.forEach(function (l, k) { doc.text(l, X0 + 1.9, y + (k + 1) * paso - (paso > 4 ? 1.6 : 0.8)); });
    y += 8 * H; doc.setFontSize(10);
    y += filaPregunta(doc, X0, W, y, '¿Tiene un código de diagnóstico?', '', s(d.codigoDiagnostico), H);
    y += filaPregunta(doc, X0, W, y, '¿Bajo qué condiciones ocurre?', '', s(d.condiciones), H);
    y += filaPregunta(doc, X0, W, y, '¿Qué tipo de cultivo o tarea estaba realizando?:', '', s(d.cultivoTarea), H);
    y += filaSiNo(doc, X0, W, y, '¿Qué tipo de falla es?', '(Marcar la respuesta correcta):', ['INTERMITENTE', 'PERMANENTE'], d.tipoFalla, 122, H);
    y += filaSiNo(doc, X0, W, y, '1° vez que ocurre?', '(Marcar la respuesta correcta)', ['SI', 'NO'], d.primeraVez, 121, H, true);
    y += filaPregunta(doc, X0, W, y, '¿Se realizó alguna prueba?:', '', s(d.prueba), H);
    y += banda(doc, X0, W, y, 'Relevamiento del lugar (en caso de visita a Campo)', H);
    var km = s(d.km).replace(/\s*km\s*$/i, '');
    y += filaPregunta(doc, X0, W, y, '¿Dónde se encuentra?:', '', [s(d.ubicacion), km ? 'KM ' + km : ''].filter(Boolean).join(' – '), H);
    y += filaPregunta(doc, X0, W, y, '¿En el lugar tiene electricidad o instalaciones?', '', s(d.electricidad), H);
    y += banda(doc, X0, W, y, 'Posventa proactiva', H);
    y += filaSiNo(doc, X0, W, y, '¿Tiene paquete de monitoreo?', '(Marcar la respuesta correcta):', ['SI', 'NO'], d.monitoreo, 149, H, true);
    y += filaPregunta(doc, X0, W, y, '¿Se le realizó el último service?', '', s(d.ultimoService), H);
    y += filaSiNo(doc, X0, W, y, '¿Se actualizaron los componentes en el último tiempo?', '', ['SI', 'NO'], d.componentesActualizados, 149, H, true);
    y += filaPregunta(doc, X0, W, y, '¿Tiene otra máquina JD en el lugar?:', '', s(d.otraMaquinaJD), H);
    // Recomendación
    doc.setFontSize(9);
    var lab = doc.splitTextToSize('Recomendar mantenimientos preventivos en función de las hs de uso (EJ: Regular Válvula, Remp. Damper, control de reductor, Remp. bomba de agua + termostatos, control de hidrostático, etc)', W - 4);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
    var rec = s(d.mantenimientos) ? doc.splitTextToSize(s(d.mantenimientos), W - 4) : [];
    var disponible = 268 - y - lab.length * 3.9 - 3;
    var tam = 9.5;
    while (rec.length * tam * 0.45 > disponible && tam > 6.5) { tam -= 0.5; doc.setFontSize(tam); rec = doc.splitTextToSize(s(d.mantenimientos), W - 4); }
    var altoRec = 2.5 + lab.length * 3.9 + (rec.length ? rec.length * tam * 0.45 + 1.5 : 0);
    celda(doc, X0, y, W, altoRec);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    lab.forEach(function (l, i) { doc.text(l, X0 + 1.9, y + 4 + i * 3.9); });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(tam);
    rec.forEach(function (l, i) { doc.text(l, X0 + 1.9, y + 4.2 + lab.length * 3.9 + i * tam * 0.45); });
    doc.setFont('helvetica', 'normal');

    // ---------- Página 2
    doc.addPage(); fondo(doc);
    doc.setFontSize(13); doc.text('Pre Orden de Reparación', 43, 47.8);
    cajaDocumento(doc, 129, 35.5, 'F8.2-20', 'Evo:02', '25/04/2024', '2 de 2');
    var A = 17.5, B = 180; y = 58;
    y += banda(doc, A, B, y, 'A Completar por Servicio Técnico', H);
    celda(doc, A, y, B, H); doc.setFontSize(10); doc.text('Trabajos a presupuestar:', A + 1.6, y + H - 1.6); y += H;
    doc.setFont('helvetica', 'bold');
    var fzt = 10, trab;
    do { doc.setFontSize(fzt); trab = doc.splitTextToSize(s(d.trabajos), B - 4); fzt -= 0.5; } while (trab.length * (fzt + 0.5) * 0.43 > 6 * H && fzt >= 6);
    var pasoT = trab.length > 6 ? (6 * H) / trab.length : H;
    if (trab.length > 6) celda(doc, A, y, B, 6 * H); else for (i = 0; i < 6; i++) celda(doc, A, y + i * H, B, H);
    trab.forEach(function (l, k) { doc.text(l, A + 1.9, y + (k + 1) * pasoT - (pasoT > 4 ? 1.6 : 0.8)); });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); y += 6 * H;
    var XT = A + 98.6;
    celda(doc, A, y, XT - A, H); celda(doc, XT, y, A + B - XT, H);
    doc.text('Técnico:', A + 1.6, y + H - 1.6);
    doc.text('Horas totales a presupuestar:', XT + 1.6, y + H - 1.6);
    doc.setFont('helvetica', 'bold');
    doc.text(s(d.tecnicoTrabajo), A + 1.6 + doc.getTextWidth('Técnico:') + 3, y + H - 1.6);
    doc.text(s(d.horasPresupuesto), XT + 1.6 + doc.getTextWidth('Horas totales a presupuestar:') + 3, y + H - 1.6);
    doc.setFont('helvetica', 'normal'); y += H;
    var XA = A + 70.6;
    celda(doc, A, y, XA - A, H * 3, GRIS_CLARO);
    doc.text('Datos a corroborar por el', A + 1.6, y + 7); doc.text('Administrativo:', A + 1.6, y + 11.8);
    ['¿Tiene PMP Obligatorios pendientes?', '¿Tiene PowerGard?', 'N°CPRES:'].forEach(function (t, k) {
      celda(doc, XA, y + k * H, A + B - XA, H); doc.text(t, XA + 1.6, y + k * H + H - 1.6);
    });
    y += H * 3;
    celda(doc, A, y, XA - A, H, GRIS); celda(doc, XA, y, A + B - XA, H, GRIS);
    doc.text('Repuestos a presupuestar', A + (XA - A) / 2, y + H - 1.6, { align: 'center' });
    doc.text('Disponibilidad', XA + (A + B - XA) / 2, y + H - 1.6, { align: 'center' });
    y += H;
    var cols = [10.8, 28.8, 31].concat([13.675, 13.675, 13.675, 13.675, 13.675, 13.675, 13.675, 13.675]);
    var heads = ['Cant', 'Código', 'Reemplazo', 'RT', 'LC', 'CM', 'AM', 'VME', 'VMA', 'RC', 'FAB'];
    var reps = (d.repuestos || []).filter(function (r) { return s(r.cant) || s(r.codigo) || s(r.reemplazo); });
    var Hr = 5.1;
    for (var r = -1; r < 19; r++) {
      var cx = A;
      for (var c = 0; c < cols.length; c++) {
        celda(doc, cx, y, cols[c], r < 0 ? H : Hr);
        if (r < 0) doc.text(heads[c], cx + cols[c] / 2, y + H - 1.6, { align: 'center' });
        else if (reps[r] && c < 3) {
          doc.setFontSize(8.5);
          var v = [s(reps[r].cant), s(reps[r].codigo), s(reps[r].reemplazo)][c];
          fitText(doc, v, cx + 1, y + Hr - 1.4, cols[c] - 2, 8.5);
          doc.setFontSize(10);
        }
        cx += cols[c];
      }
      y += r < 0 ? H : Hr;
    }
    doc.setFontSize(7.5);
    doc.text('Responsable del Relevamiento:', 105, y + 3.5, { align: 'center' });
    doc.text('_ _ _' + s(d.responsable).toUpperCase() + ' _ _ _', 105, y + 7.6, { align: 'center' });
    return doc;
  }

  function fitText(doc, txt, x, y, maxW, size) {
    if (!txt) return;
    var sz = size;
    doc.setFontSize(sz);
    while (doc.getTextWidth(txt) > maxW && sz > 6) { sz -= 0.5; doc.setFontSize(sz); }
    doc.text(txt, x, y);
    doc.setFontSize(size);
  }

  /* ================= DESCRIPCIÓN DE TAREAS ================= */
  function lineasDe(doc, items, ancho, corto) {
    var out = [];
    (items || []).forEach(function (it) {
      var t = s(it.texto); if (!t) return;
      var partes = doc.splitTextToSize(t, ancho);
      partes.forEach(function (p, i) {
        out.push({ fecha: i === 0 ? fmtFecha(it.fecha, true) : '', texto: p, horas: i === 0 ? s(it.horas) : '' });
      });
    });
    return out;
  }

  function tareas(jsPDF, d) {
    var doc = nuevoDoc(jsPDF);
    var L = 8.5, R = 198.5, CF = 16, CH = 15, CD = R - L - CF - CH;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
    var diag = lineasDe(doc, d.diagnostico, CD - 3);
    var tar = lineasDe(doc, d.tareas, CD - 3);
    // Reparto: diag 3 renglones en pág 1 (sobrante pasa al inicio de pág 2), tareas 11 en pág 1, 22 por página siguiente
    var diag1 = diag.slice(0, 3), diagExtra = diag.slice(3);
    var tar1 = tar.slice(0, 11), resto = [];
    if (diagExtra.length) { resto.push({ fecha: '', texto: 'Diagnóstico (continuación):', horas: '', neg: true }); resto = resto.concat(diagExtra); }
    resto = resto.concat(tar.slice(11));
    // Siempre 2 páginas: si no entra todo, los renglones de la página 2 se achican para que entre
    var total = 2;
    var filas2 = Math.max(22, resto.length);
    var alto2 = Math.min(6.6, 145.2 / filas2);
    var fuente2 = Math.min(9.5, Math.max(6, alto2 * 1.45));

    // ---------- Página 1
    fondo(doc);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5);
    doc.text('Descripción de Tareas', 38.6, 40.2); doc.text('Taller', 38.6, 46.8);
    cajaDocumento(doc, 128.9, 39.8, 'F8.2-08B', 'Evo:05', '22/01/2025', '1 de 2', true);
    doc.setFontSize(9.5); doc.text('Nº OS:', 8.8, 59.4);
    doc.setFont('helvetica', 'normal');
    if (s(d.nroOS)) doc.text(s(d.nroOS), 22, 58.9);
    doc.line(21.5, 60.2, 36.5, 60.2);

    var info = [
      ['Cliente:', s(d.cliente), 'Tipo de maquina', s(d.tipoMaquina)],
      ['Modelo', s(d.modelo), 'Año:', s(d.anio)],
      ['Fecha de Ingreso:', fmtFecha(d.fechaIngreso), 'N° Serie Chasis:', s(d.serieChasis)],
      ['Fecha de Salida:', fmtFecha(d.fechaSalida), 'N° Serie Motor:', s(d.serieMotor) || DASH],
      ['Horas de Motor:', s(d.horasMotor), 'Nombre Técnico:', s(d.tecnico)],
      ['Horas de Trilla:', s(d.horasTrilla), '', '']
    ];
    var xs = [9.5, 46, 103, 141, 198], y = 65, Hh = 5.1;
    info.forEach(function (f) {
      for (var c = 0; c < 4; c++) {
        var lbl = c % 2 === 0;
        celda(doc, xs[c], y, xs[c + 1] - xs[c], Hh, lbl ? GRIS_CLARO : null);
        doc.setFont('helvetica', lbl ? 'bold' : 'normal'); doc.setFontSize(lbl ? 7.5 : 9);
        if (f[c]) fitText(doc, f[c], xs[c] + 1.3, y + Hh - 1.4, xs[c + 1] - xs[c] - 2.4, lbl ? 7.5 : 9);
      }
      y += Hh;
    });
    // Datos agronómicos (se deja en blanco)
    y = 106; var ag = [8.5, 87, 105, 124];
    [['Datos Agronómicos', 'Acepta', 'No Acepta'], ['Descarga de Datos Agronómicos', '', ''], ['Carga de Datos al Centro de Operaciones', '', '']].forEach(function (f, k) {
      for (var c = 0; c < 3; c++) {
        celda(doc, ag[c], y, ag[c + 1] - ag[c], 4.6, k === 0 && c === 0 ? GRIS_CLARO : null);
        doc.setFont('helvetica', 'bold'); doc.setFontSize(7);
        if (f[c]) doc.text(f[c], c === 0 ? ag[c] + 0.8 : (ag[c] + ag[c + 1]) / 2, y + 3.4, c === 0 ? {} : { align: 'center' });
      }
      y += 4.6;
    });
    doc.setFont('times', 'normal'); doc.setFontSize(9);
    doc.text(doc.splitTextToSize('En el caso de acepta es obligatoria la firma del contrato de la confidencialidad de datos (Excepto los que poseen paquetes de monitoreo)', 185), 8.8, 127.4);
    // tabla diag + tareas
    function encabezado(yy, titulo) {
      celda(doc, L, yy, CF, 5.6, GRIS_CLARO); celda(doc, L + CF, yy, CD, 5.6, GRIS_CLARO); celda(doc, L + CF + CD, yy, CH, 5.6, GRIS_CLARO);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
      doc.text('Fecha', L + CF / 2, yy + 4, { align: 'center' });
      doc.text(titulo, L + CF + CD / 2, yy + 4, { align: 'center' });
      doc.text('Horas', L + CF + CD + CH / 2, yy + 4, { align: 'center' });
      return 5.6;
    }
    function renglon(yy, ln, Hr, fz) {
      fz = fz || 9.5;
      celda(doc, L, yy, CF, Hr); celda(doc, L + CF, yy, CD, Hr); celda(doc, L + CF + CD, yy, CH, Hr);
      if (ln) {
        var base = yy + Hr - Math.max(1, Hr * 0.3);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(Math.min(8.5, fz));
        if (ln.fecha) doc.text(ln.fecha, L + CF / 2, base, { align: 'center' });
        if (ln.horas) doc.text(ln.horas, L + CF + CD + CH / 2, base, { align: 'center' });
        doc.setFont('helvetica', ln.neg ? 'bold' : 'normal');
        fitText(doc, ln.texto, L + CF + 1.6, base, CD - 3, fz);
      }
      return Hr;
    }
    y = 137.5;
    y += encabezado(y, 'Diagnostico');
    for (var i = 0; i < 3; i++) y += renglon(y, diag1[i], 6.6);
    y += encabezado(y, 'Descripción de Tarea');
    for (i = 0; i < 11; i++) y += renglon(y, tar1[i], 6.6);
    firmas(doc, 257, s(d.tecnico));

    // ---------- Página 2
    doc.addPage(); fondo(doc);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5);
    doc.text('Descripción de', 46.6, 47.9); doc.text('Tareas', 46.6, 54.5);
    cajaDocumento(doc, 128.9, 47.6, 'F8.2-08', 'Evo:05', '22/01/2025', '2 de 2', true);
    y = 68.5;
    y += encabezado(y, 'Descripción de Tarea');
    for (i = 0; i < filas2; i++) y += renglon(y, resto[i], alto2, fuente2);
    celda(doc, L, y, CF, 6.6); celda(doc, L + CF, y, CD, 6.6); celda(doc, L + CF + CD, y, CH, 6.6);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    var lbl = 'Hay Sobrante de Repuestos / Herramientas Especiales?  ';
    doc.text(lbl, L + CF + 1.6, y + 4.6);
    opciones(doc, L + CF + 1.6 + doc.getTextWidth(lbl), y + 4.6, ['SI', 'NO'], d.sobrante, '   //   ');
    y += 6.6;
    renglon(y, null, 6.6);
    firmas(doc, 259.6, s(d.tecnico));
    return doc;
  }

  function firmas(doc, y, tecnico) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    if (tecnico) doc.text(tecnico, 44.4, y - 1.5, { align: 'center' });
    doc.setLineDashPattern([0.4, 0.6], 0);
    doc.line(19.9, y + 2.4, 68.9, y + 2.4);
    doc.line(122.2, y + 2.4, 177.5, y + 2.4);
    doc.setLineDashPattern([], 0);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5);
    doc.text('Firma y aclaración por parte del Técnico', 19.9, y + 5.8);
    doc.text('Firma Responsable de Control y Liberación', 122.2, y + 5.8);
  }

  return { preOrden: preOrden, tareas: tareas, fmtFecha: fmtFecha };
})();
if (typeof module !== 'undefined') module.exports = PDFGEN;
