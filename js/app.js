/* Planillas de Servicio — app independiente (PWA). Datos locales, IA con clave propia. */
(function () {
'use strict';
const VERSION = '2.9.1';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hoy = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
const ls = { get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } }, set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} } };
const toast = t => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => el.hidden = true, 3200); };
const confirmar = (titulo, texto, si, no) => new Promise(res => { $('#cfT').textContent = titulo; $('#cfX').textContent = texto; $('#cfSi').textContent = si || 'Sí'; $('#cfNo').textContent = no || 'Cancelar'; $('#mConf').hidden = false; $('#cfSi').onclick = () => { $('#mConf').hidden = true; res(true); }; $('#cfNo').onclick = () => { $('#mConf').hidden = true; res(false); }; });
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/* ---------- Almacenamiento local (IndexedDB, con respaldo en localStorage) ---------- */
const STORE = (() => {
  const mem = {}, subs = {};
  let idb = null;
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const mapa = col => (mem[col] = mem[col] || new Map());
  const snap = col => ({ docs: [...mapa(col)].map(([id, v]) => ({ id, exists: true, data: () => v })) });
  const avisar = col => (subs[col] || []).forEach(cb => { try { cb(snap(col)); } catch (e) { console.error(e); } });
  function abrir() {
    return new Promise(res => {
      try {
        const r = indexedDB.open('planillas-servicio', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null);
      } catch (e) { res(null); }
    });
  }
  async function cargar() {
    idb = await abrir();
    if (!idb) { const all = ls.get('kv_respaldo') || {}; Object.keys(all).forEach(k => { const [c, i] = k.split('|'); mapa(c).set(i, all[k]); }); return; }
    await new Promise(res => {
      const rq = idb.transaction('kv').objectStore('kv').openCursor();
      rq.onsuccess = () => { const c = rq.result; if (c) { const [col, id] = String(c.key).split('|'); mapa(col).set(id, c.value); c.continue(); } else res(); };
      rq.onerror = () => res();
    });
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  }
  async function escribir(col, id, val) {
    if (val == null) mapa(col).delete(id); else mapa(col).set(id, JSON.parse(JSON.stringify(val)));
    const key = col + '|' + id;
    if (idb) {
      await new Promise((res, rej) => {
        const tx = idb.transaction('kv', 'readwrite'), st = tx.objectStore('kv');
        if (val == null) st.delete(key); else st.put(mapa(col).get(id), key);
        tx.oncomplete = res; tx.onerror = () => rej({ code: 'error_guardado' }); tx.onabort = () => rej({ code: 'quota_exceeded' });
      });
    } else {
      const all = ls.get('kv_respaldo') || {}; if (val == null) delete all[key]; else all[key] = val; ls.set('kv_respaldo', all);
    }
    avisar(col);
  }
  async function escribirVarios(col, pares) {
    pares.forEach(([id, v]) => mapa(col).set(id, JSON.parse(JSON.stringify(v))));
    if (idb) {
      await new Promise((res, rej) => {
        const tx = idb.transaction('kv', 'readwrite'), st = tx.objectStore('kv');
        pares.forEach(([id]) => st.put(mapa(col).get(id), col + '|' + id));
        tx.oncomplete = res; tx.onerror = () => rej({ code: 'error_guardado' }); tx.onabort = () => rej({ code: 'quota_exceeded' });
      });
    } else { const all = ls.get('kv_respaldo') || {}; pares.forEach(([id]) => all[col + '|' + id] = mapa(col).get(id)); ls.set('kv_respaldo', all); }
    avisar(col);
  }
  const todos = col => [...mapa(col)].map(([id, v]) => Object.assign({ id }, v));
  const sub = (col, cb) => { (subs[col] = subs[col] || []).push(cb); cb(snap(col)); };
  const api = {
    collection(col) {
      const q = {
        doc(id) { id = id || uid(); return { id, set: b => escribir(col, id, b), delete: () => escribir(col, id, null) }; },
        orderBy() { return q; }, limit() { return q; },
        onSnapshot(cb) { sub(col, cb); return () => {}; }
      };
      return q;
    },
    doc(path) { const [col, id] = path.split('/'); return { id, set: b => escribir(col, id, b), delete: () => escribir(col, id, null) }; }
  };
  return { cargar, escribir, escribirVarios, todos, sub, api };
})();

/* ---------- Descargas ---------- */
const DESCARGAS = {
  async save(o) {
    const url = URL.createObjectURL(o.data instanceof Blob ? o.data : new Blob([o.data]));
    const a = document.createElement('a'); a.href = url; a.download = o.filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return { status: 'saved' };
  }
};

/* ---------- Dictado (Web Speech API) ---------- */
const DICTADO = (() => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  let rec = null, activo = false, alTerminar = null;
  const cb = { p() {}, f() {}, s() {} };
  function crear() {
    rec = new SR(); rec.lang = 'es-AR'; rec.continuous = true; rec.interimResults = true;
    rec.onresult = e => {
      let parcial = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) { const t = r[0].transcript.trim(); if (t) cb.f({ text: t }); } else parcial += r[0].transcript;
      }
      cb.p({ text: parcial });
    };
    rec.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { activo = false; toast('Sin permiso de micrófono. Habilitalo en el navegador o escribí.'); }
      else if (e.error === 'network') { activo = false; toast('El dictado necesita internet.'); }
    };
    rec.onend = () => {
      if (activo) { try { rec.start(); return; } catch (x) {} }
      activo = false; cb.s({ state: 'idle' }); if (alTerminar) { alTerminar(); alTerminar = null; }
    };
  }
  return {
    onPartial(f) { cb.p = f; }, onFinal(f) { cb.f = f; }, onState(f) { cb.s = f; },
    start() { if (!rec) crear(); activo = true; try { rec.start(); } catch (e) {} cb.s({ state: 'listening' }); return Promise.resolve(); },
    stop() { activo = false; return new Promise(res => { alTerminar = res; try { rec.stop(); } catch (e) { res(); } setTimeout(res, 1500); }); }
  };
})();

/* ---------- Compartir ---------- */
function puedeCompartir() {
  try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] })); } catch (e) { return false; }
}

const DB = STORE.api, DOWN = DESCARGAS, DICT = DICTADO;
let CLIENTES = [], COORDS = [], PLANILLAS = [], TECNICOS = ['Pablo Ortiz', 'Mauricio Tomas'];
let tecnico = ls.get('tecnico') || 'Pablo Ortiz';
let vista = 'preorden';
const NOMBRE = { preorden: 'Pre Orden de Reparación', tareas: 'Descripción de Tareas' };

/* ---------- Esquemas ---------- */
const SINO = ['SI', 'NO'];
const ESQ = {
  preorden: [
    { t: 'Datos del cliente', f: [
      { k: 'razonSocial', l: 'Razón social (buscá el cliente)', cli: 1, req: 1, full: 1 }, { k: 'contacto', l: 'Contacto' }, { k: 'telefono', l: 'Teléfono' },
      { k: 'modelo', l: 'Modelo', req: 1, h: 'Ej. 7M 230' }, { k: 'serie', l: 'N° de serie', req: 1 }, { k: 'horasMotor', l: 'Horas de motor', req: 1 },
      { k: 'fecha', l: 'Fecha', type: 'date', req: 1 }, { k: 'responsable', l: 'Responsable del relevamiento' } ] },
    { t: 'Relevamiento del desperfecto', f: [
      { k: 'maquinaParada', l: '¿La máquina está parada?', type: 'seg', ops: SINO, req: 1 },
      { k: 'falla', l: 'Descripción de la falla', type: 'area', full: 1, req: 1, h: 'Con las mismas palabras del cliente' },
      { k: 'codigoDiagnostico', l: '¿Tiene un código de diagnóstico?' }, { k: 'condiciones', l: '¿Bajo qué condiciones ocurre?' },
      { k: 'cultivoTarea', l: '¿Qué cultivo o tarea estaba realizando?' },
      { k: 'tipoFalla', l: '¿Qué tipo de falla es?', type: 'seg', ops: ['INTERMITENTE', 'PERMANENTE'] },
      { k: 'primeraVez', l: '¿1° vez que ocurre?', type: 'seg', ops: SINO }, { k: 'prueba', l: '¿Se realizó alguna prueba?' } ] },
    { t: 'Relevamiento del lugar (visita a campo)', f: [
      { k: 'ubicacion', l: '¿Dónde se encuentra?' }, { k: 'km', l: 'Distancia (km)', h: 'Km hasta la máquina, para que el coordinador presupueste el traslado', num: 1 }, { k: 'electricidad', l: '¿Tiene electricidad o instalaciones?' } ] },
    { t: 'Posventa proactiva', f: [
      { k: 'monitoreo', l: '¿Tiene paquete de monitoreo?', type: 'seg', ops: SINO }, { k: 'ultimoService', l: '¿Se le realizó el último service?' },
      { k: 'componentesActualizados', l: '¿Se actualizaron componentes últimamente?', type: 'seg', ops: SINO },
      { k: 'otraMaquinaJD', l: '¿Tiene otra máquina JD en el lugar?' },
      { k: 'mantenimientos', l: 'Mantenimientos preventivos recomendados', type: 'area', full: 1, sug: 1 } ] },
    { t: 'Página 2 · A completar por Servicio Técnico', f: [
      { k: 'trabajos', l: 'Trabajos a presupuestar', type: 'area', full: 1 }, { k: 'tecnicoTrabajo', l: 'Técnico' },
      { k: 'horasPresupuesto', l: 'Horas totales a presupuestar', req: 1, num: 1 }, { k: 'repuestos', l: 'Repuestos a presupuestar', type: 'rep', full: 1, h: 'La disponibilidad por sucursal la completa el técnico que va.' } ] }
  ],
  tareas: [
    { t: 'Encabezado', f: [
      { k: 'cliente', l: 'Cliente (buscá por nombre, apellido o serie)', cli: 1, req: 1, full: 1 }, { k: 'tipoMaquina', l: 'Tipo de máquina', list: 'tiposMaq', req: 1 },
      { k: 'modelo', l: 'Modelo', req: 1 }, { k: 'anio', l: 'Año' }, { k: 'serieChasis', l: 'N° serie chasis', req: 1 }, { k: 'serieMotor', l: 'N° serie motor' },
      { k: 'horasMotor', l: 'Horas de motor' }, { k: 'horasTrilla', l: 'Horas de trilla', h: 'Solo cosechadoras' },
      { k: 'fechaIngreso', l: 'Fecha de ingreso', type: 'date', req: 1 }, { k: 'fechaSalida', l: 'Fecha de salida', type: 'date', req: 1 },
      { k: 'tecnico', l: 'Nombre técnico' }, { k: 'nroOS', l: 'N° OS', h: 'Se completa cuando el sistema lo asigna' } ] },
    { t: 'Diagnóstico (opcional)', f: [{ k: 'diagnostico', l: '', type: 'rows', full: 1, h: 'No es obligatorio: completalo a mano solo si hubo un diagnóstico.' }] },
    { t: 'Descripción de tarea', f: [{ k: 'tareas', l: '', type: 'rows', full: 1, req: 1, h: 'El primer renglón lleva fecha y horas; los siguientes, el detalle de cada paso.' }] },
    { t: 'Cierre', f: [{ k: 'sobrante', l: '¿Hay sobrante de repuestos / herramientas especiales?', type: 'seg', ops: SINO }] }
  ]
};

/* ---------- Estado del editor ---------- */
function nuevo(tipo) {
  const d = tipo === 'preorden'
    ? { fecha: hoy(), responsable: tecnico, tecnicoTrabajo: tecnico, repuestos: [] }
    : { fechaIngreso: hoy(), fechaSalida: hoy(), tecnico: tecnico, diagnostico: [], tareas: [{ fecha: hoy(), texto: '', horas: '' }] };
  return { id: null, tipo, d, sucursal: '', estado: 'borrador', faltantes: [], sugerencias: [], mantSug: [], dictado: '', guardado: false };
}
const ED = { preorden: ls.get('borrador_preorden') || nuevo('preorden'), tareas: ls.get('borrador_tareas') || nuevo('tareas') };
const ed = () => ED[vista];
const guardarBorrador = () => { ls.set('borrador_preorden', ED.preorden); ls.set('borrador_tareas', ED.tareas); };

/* ---------- Render del formulario ---------- */
function campo(f, d) {
  const v = d[f.k];
  const falta = f.req && esVacio(v) ? ' falta' : '';
  const lab = f.l ? `<label for="f_${f.k}">${esc(f.l)}</label>` : '';
  const hint = f.h ? `<span class="hint">${esc(f.h)}</span>` : '';
  let inner = '';
  if (f.type === 'seg') inner = `<div class="seg" data-k="${f.k}">${f.ops.map(o => `<button type="button" data-o="${o}" aria-pressed="${v === o}">${o}</button>`).join('')}</div>`;
  else if (f.type === 'area') inner = `<textarea id="f_${f.k}" data-k="${f.k}">${esc(v)}</textarea>`;
  else if (f.type === 'rows' || f.type === 'rep') inner = `<div class="rows${f.type === 'rep' ? ' rep' : ''}" data-rows="${f.k}"></div><div class="bar"><button class="btn sm" type="button" data-add="${f.k}">Agregar renglón</button></div>`;
  else inner = `<input id="f_${f.k}" data-k="${f.k}" type="${f.type === 'date' ? 'date' : 'text'}"${f.num ? ' inputmode="decimal"' : ''} value="${esc(v)}" ${f.cli ? 'autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="sugCli" placeholder="Escribí nombre, apellido, localidad o N° de serie"' : ''} ${f.list ? `list="${f.list}"` : ''}>`;
  let extra = '';
  if (f.cli) extra = `<div class="sugcli" id="sugCli" role="listbox" hidden></div><div id="maqChips"></div>`;
  if (f.sug) extra = `<div class="bar"><button class="btn sm" type="button" id="btnMant">Elegir de la lista</button></div><div class="sugs" id="mantSug"></div>`;
  return `<div class="f${f.full ? ' full' : ''}${falta}" data-c="${f.k}">${lab}${inner}${hint}${extra}</div>`;
}
const esVacio = v => v == null || (Array.isArray(v) ? !v.some(r => r && String(r.texto || r.codigo || '').trim()) : String(v).trim() === '');

function renderForm() {
  const e = ed();
  $('#edTitulo').textContent = (e.id ? 'Editando: ' : 'Nueva ') + (vista === 'preorden' ? 'pre-orden de reparación' : 'descripción de tareas');
  $('#edAyuda').textContent = vista === 'preorden'
    ? 'Dictá los trabajos a presupuestar. "Mejorar y pasar" los deja en lenguaje técnico, uno por renglón, en Trabajos a presupuestar. El desperfecto y el resto los completás abajo.'
    : 'Dictá lo que hiciste. "Mejorar y pasar" lo redacta técnico y detallado, un paso por renglón, en Descripción de tarea. El resto lo completás abajo.';
  renderDestino();
  $('#dictado').value = e.dictado || '';
  $('#formulario').innerHTML = ESQ[vista].map(s => `<div class="card"><h3>${esc(s.t)}</h3><div class="grid">${s.f.map(f => campo(f, e.d)).join('')}</div></div>`).join('')
    + `<datalist id="dlClientes">${CLIENTES.map(c => `<option value="${esc(c.nombre)}">`).join('')}</datalist>`
    + `<datalist id="tiposMaq">${['Tractor', 'Cosechadora', 'Pulverizadora', 'Sembradora', 'Picadora', 'Plataforma'].map(t => `<option value="${t}">`).join('')}</datalist>`;
  document.querySelectorAll('[data-rows]').forEach(renderRows);
  renderMaqChips(); renderMantSug(); renderRevision(); renderInfo();
}
function renderRows(box) {
  const k = box.dataset.rows, arr = ed().d[k] || [];
  box.innerHTML = arr.map((r, i) => k === 'repuestos'
    ? `<div class="r"><input data-i="${i}" data-f="cant" placeholder="Cant" value="${esc(r.cant)}"><input data-i="${i}" data-f="codigo" placeholder="Código" value="${esc(r.codigo)}"><input data-i="${i}" data-f="reemplazo" placeholder="Reemplazo" value="${esc(r.reemplazo)}"><button class="x" type="button" data-del="${i}" aria-label="Quitar">×</button></div>`
    : `<div class="r"><input type="date" data-i="${i}" data-f="fecha" value="${esc(r.fecha)}" aria-label="Fecha"><textarea data-i="${i}" data-f="texto" placeholder="${k === 'tareas' ? 'Tarea realizada' : 'Diagnóstico'}">${esc(r.texto)}</textarea><input data-i="${i}" data-f="horas" placeholder="Horas" value="${esc(r.horas)}" aria-label="Horas"><button class="x" type="button" data-del="${i}" aria-label="Quitar">×</button></div>`).join('')
    || `<p class="hint">Sin renglones.</p>`;
}
function renderMaqChips() {
  const box = $('#maqChips'); if (!box) return;
  const e = ed(), c = clientePorNombre(vista === 'preorden' ? e.d.razonSocial : e.d.cliente);
  if (!c || !(c.maquinas || []).length) { box.innerHTML = ''; return; }
  const serieActual = norm(vista === 'preorden' ? e.d.serie : e.d.serieChasis);
  box.innerHTML = `<p class="hint" style="margin:10px 0 6px">¿A qué equipo de <b>${esc(c.nombre)}</b> se le hizo el servicio? (${c.maquinas.length})</p><div class="maqs">`
    + c.maquinas.map((m, i) => `<button type="button" class="maq${serieActual && norm(m.serieChasis) === serieActual ? ' sel' : ''}" data-maq="${i}"><b>${esc([m.tipo, m.modelo].filter(Boolean).join(' · ') || 'Equipo')}</b>${m.alias && m.alias !== m.serieChasis ? `<span>“${esc(m.alias)}”</span>` : ''}<small>${esc([m.serieChasis, m.anio].filter(Boolean).join(' · '))}</small></button>`).join('') + '</div>';
}
/* Buscador de clientes: por nombre, apellido, localidad, apodo o N° de serie */
let sugLista = [], sugIdx = -1;
function buscarClientes(q) {
  const toks = norm(q).split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  const res = [];
  for (const c of CLIENTES) {
    const nom = norm(c.nombre), extra = norm((c.ubicacion || '') + ' ' + (c.maquinas || []).map(m => [m.alias, m.serieChasis, m.modelo].join(' ')).join(' '));
    let p = 0, ok = true, maq = -1;
    for (const t of toks) {
      if (nom.split(/[^a-z0-9]+/).some(w => w.startsWith(t))) p += 3;
      else if (nom.includes(t)) p += 2;
      else if (extra.includes(t)) {
        p += 1;
        if (t.length >= 5) { const k = (c.maquinas || []).findIndex(m => norm(m.serieChasis).includes(t) || norm(m.alias).includes(t)); if (k >= 0) maq = k; }
      } else { ok = false; break; }
    }
    if (ok) res.push({ c, p, maq });
  }
  return res.sort((a, b) => b.p - a.p || a.c.nombre.localeCompare(b.c.nombre)).slice(0, 12);
}
function renderSugerencias(q) {
  const box = $('#sugCli'); if (!box) return;
  sugLista = buscarClientes(q); sugIdx = sugLista.length ? 0 : -1;
  if (!String(q).trim()) { box.hidden = true; return; }
  box.innerHTML = sugLista.length
    ? sugLista.map((r, i) => { const ms = r.c.maquinas || []; const m = r.maq >= 0 ? ms[r.maq] : null;
        return `<div class="op${i === sugIdx ? ' act' : ''}" role="option" data-sug="${i}"><b>${esc(r.c.nombre)}</b><span>${esc(r.c.ubicacion || '')}${ms.length ? ' · ' + ms.length + (ms.length === 1 ? ' equipo' : ' equipos') : ''}</span>${m ? `<small>Equipo: ${esc([m.modelo, m.alias, m.serieChasis].filter(Boolean).join(' · '))}</small>` : `<small>${esc(ms.slice(0, 3).map(x => x.modelo).filter(Boolean).join(', '))}${ms.length > 3 ? '…' : ''}</small>`}</div>`; }).join('')
    : `<div class="op vacio">${CLIENTES.length ? 'No encontré ese cliente. Si es nuevo, seguí escribiendo y se guarda al guardar la planilla.' : 'La base de clientes está vacía: importala en Ajustes → Importar copia.'}</div>`;
  box.hidden = false;
}
function marcarSug() { document.querySelectorAll('#sugCli .op[data-sug]').forEach((o, i) => o.classList.toggle('act', i === sugIdx)); const a = document.querySelector('#sugCli .op.act'); if (a) a.scrollIntoView({ block: 'nearest' }); }
function elegirCliente(i) {
  const r = sugLista[i]; if (!r) return;
  const e = ed(), k = vista === 'preorden' ? 'razonSocial' : 'cliente';
  e.d[k] = r.c.nombre; $('#sugCli').hidden = true;
  if (vista === 'preorden') { e.d.contacto = e.d.contacto || r.c.contacto || ''; e.d.telefono = e.d.telefono || r.c.telefono || ''; e.d.ubicacion = e.d.ubicacion || r.c.ubicacion || ''; }
  if (r.maq >= 0) { usarMaquina(r.maq, r.c); toast('Cliente y equipo cargados.'); return; }
  if ((r.c.maquinas || []).length === 1) { usarMaquina(0, r.c); toast('Cliente y equipo cargados.'); return; }
  renderForm(); cambio();
  const mb = $('#maqChips'); if (mb && mb.innerHTML) mb.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
$('#formulario').addEventListener('keydown', ev => {
  const t = ev.target; if (!(t.dataset.k === 'razonSocial' || t.dataset.k === 'cliente')) return;
  const box = $('#sugCli'); if (!box || box.hidden || !sugLista.length) return;
  if (ev.key === 'ArrowDown') { ev.preventDefault(); sugIdx = Math.min(sugLista.length - 1, sugIdx + 1); marcarSug(); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); sugIdx = Math.max(0, sugIdx - 1); marcarSug(); }
  else if (ev.key === 'Enter') { ev.preventDefault(); elegirCliente(sugIdx); }
  else if (ev.key === 'Escape') { box.hidden = true; }
});
$('#formulario').addEventListener('mousedown', ev => { const o = ev.target.closest('[data-sug]'); if (o) { ev.preventDefault(); elegirCliente(+o.dataset.sug); } });
$('#formulario').addEventListener('focusout', ev => { if (ev.target.dataset && (ev.target.dataset.k === 'razonSocial' || ev.target.dataset.k === 'cliente')) setTimeout(() => { const b = $('#sugCli'); if (b) b.hidden = true; }, 150); });
$('#formulario').addEventListener('focusin', ev => { const t = ev.target; if (t.dataset && (t.dataset.k === 'razonSocial' || t.dataset.k === 'cliente') && t.value && !clientePorNombre(t.value)) renderSugerencias(t.value); });
function renderMantSug() {
  const box = $('#mantSug'); if (!box) return;
  const e = ed();
  box.innerHTML = (e.mantSug || []).length ? `<p class="hint">Marcá los que correspondan según las horas de uso y tocá “Agregar”.</p>` + e.mantSug.map((m, i) => `<label><input type="checkbox" data-ms="${i}"><span>${esc(m)}</span></label>`).join('') + `<div class="bar"><button class="btn sm pri" type="button" id="mantAdd">Agregar marcadas</button><button class="btn sm" type="button" id="mantNo">Descartar</button></div>` : '';
}
function renderRevision() {
  const e = ed(), faltan = camposFaltantes(), extra = (e.faltantes || []).filter(x => !faltan.includes(x));
  const todos = faltan.concat(extra);
  $('#revision').hidden = !todos.length && !(e.sugerencias || []).length;
  $('#revFaltan').innerHTML = todos.length ? `<p style="margin:0"><b>Falta completar:</b> ${todos.map(esc).join(', ')}</p>` : '<p style="margin:0">Están todos los datos principales.</p>';
  $('#revSug').innerHTML = (e.sugerencias || []).length ? `<p style="margin:10px 0 0"><b>Sugerencias:</b></p><ul>${e.sugerencias.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : '';
}
function camposFaltantes() {
  const d = ed().d, out = [];
  ESQ[vista].forEach(s => s.f.forEach(f => { if (f.req && esVacio(d[f.k])) out.push(f.l || s.t); }));
  if (vista === 'tareas' && !horasTotales(d)) out.push('Horas trabajadas');
  return out;
}
/* Alerta obligatoria de horas antes de guardar, descargar o enviar */
function faltanHoras(e) { return e.tipo === 'preorden' ? !/\d/.test(String(e.d.horasPresupuesto || '')) : !horasTotales(e.d); }
async function chequearHoras(e) {
  if (!faltanHoras(e)) return true;
  const pre = e.tipo === 'preorden';
  const seguir = await confirmar('Faltan las horas',
    pre ? 'No cargaste las horas totales a presupuestar. El coordinador las necesita para armar el presupuesto.'
        : 'No cargaste las horas en las que se realizó el trabajo. Van en la columna "Horas" de la Descripción de tarea y se usan para facturar.',
    'Seguir sin horas', 'Cargar las horas');
  if (seguir) return true;
  const campo = pre ? $('#f_horasPresupuesto') : (document.querySelector('[data-rows="tareas"] input[data-f="horas"]') || $('#dHoras'));
  if (campo) { campo.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => campo.focus(), 350); campo.closest('.f, .r')?.classList.add('falta'); }
  return false;
}
function renderInfo() {
  const e = ED[vista]; if (!e) return;
  $('#accInfo').textContent = e.guardado ? (e.estado === 'enviado' ? 'Guardada · enviada' : 'Guardada') : 'Cambios sin guardar';
}

/* ---------- Eventos del formulario ---------- */
const form = $('#formulario');
form.addEventListener('input', ev => {
  const t = ev.target, e = ed();
  if (t.dataset.k) {
    e.d[t.dataset.k] = t.value;
    if (t.dataset.k === 'razonSocial' || t.dataset.k === 'cliente') { renderSugerencias(t.value); autocompletarCliente(t.value); renderMaqChips(); }
  } else if (t.dataset.f) {
    const k = t.closest('[data-rows]').dataset.rows;
    e.d[k][+t.dataset.i][t.dataset.f] = t.value;
  } else return;
  const fc = t.closest('.f'); if (fc && fc.classList.contains('falta') && !esVacio(e.d[fc.dataset.c])) fc.classList.remove('falta');
  cambio();
});
form.addEventListener('click', ev => {
  const t = ev.target, e = ed();
  const seg = t.closest('.seg button');
  if (seg) { const k = seg.parentElement.dataset.k; e.d[k] = e.d[k] === seg.dataset.o ? '' : seg.dataset.o; seg.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', e.d[k] === b.dataset.o)); cambio(); return; }
  if (t.dataset.add) { const k = t.dataset.add; e.d[k] = e.d[k] || []; e.d[k].push(k === 'repuestos' ? { cant: '', codigo: '', reemplazo: '' } : { fecha: '', texto: '', horas: '' }); renderRows(form.querySelector(`[data-rows="${k}"]`)); cambio(); return; }
  if (t.dataset.del != null) { const k = t.closest('[data-rows]').dataset.rows; e.d[k].splice(+t.dataset.del, 1); renderRows(form.querySelector(`[data-rows="${k}"]`)); cambio(); return; }
  const mq = t.closest("[data-maq]"); if (mq) { usarMaquina(+mq.dataset.maq); return; }
  if (t.id === 'btnMant') { e.mantSug = MANT_LISTA.slice(); renderMantSug(); return; }
  if (t.id === 'mantAdd') { const sel = [...form.querySelectorAll('[data-ms]:checked')].map(c => e.mantSug[+c.dataset.ms]); if (sel.length) { e.d.mantenimientos = [e.d.mantenimientos, sel.join('; ')].filter(x => x && x.trim()).join('; '); e.mantSug = []; renderForm(); cambio(); } return; }
  if (t.id === 'mantNo') { e.mantSug = []; renderMantSug(); guardarBorrador(); }
});
function cambio() { ed().guardado = false; renderInfo(); renderRevisionSoon(); guardarBorrador(); }
let revT; const renderRevisionSoon = () => { clearTimeout(revT); revT = setTimeout(renderRevision, 400); };
$('#dictado').addEventListener('input', ev => { ed().dictado = ev.target.value; guardarBorrador(); });

function clientePorNombre(n) { const k = norm(n); return k ? CLIENTES.find(c => norm(c.nombre) === k) : null; }
function autocompletarCliente(nombre) {
  const c = clientePorNombre(nombre), d = ed().d; if (!c) return;
  if (vista === 'preorden') { if (!d.contacto) d.contacto = c.contacto || ''; if (!d.telefono) d.telefono = c.telefono || ''; if (!d.ubicacion) d.ubicacion = c.ubicacion || ''; }
  if ((c.maquinas || []).length === 1 && !(vista === 'preorden' ? d.serie : d.serieChasis)) { usarMaquina(0, c); return; }
  ['contacto', 'telefono', 'ubicacion'].forEach(k => { const el = $('#f_' + k); if (el && !el.value) el.value = d[k] || ''; });
}
function usarMaquina(i, c) {
  const e = ed(); c = c || clientePorNombre(vista === 'preorden' ? e.d.razonSocial : e.d.cliente); const m = c && c.maquinas[i]; if (!m) return;
  if (vista === 'preorden') Object.assign(e.d, { modelo: m.modelo || '', serie: m.serieChasis || '', horasMotor: e.d.horasMotor || m.horasMotor || '', monitoreo: e.d.monitoreo || m.monitoreo || '' });
  else Object.assign(e.d, { tipoMaquina: m.tipo || '', modelo: m.modelo || '', anio: m.anio || '', serieChasis: m.serieChasis || '', serieMotor: m.serieMotor || '', horasMotor: e.d.horasMotor || m.horasMotor || '' });
  renderForm(); cambio();
}

/* ---------- Dictado ---------- */
$('#btnMic').addEventListener('click', () => {
  if (!DICT) return;
  if ($('#btnMic').classList.contains('on')) { DICT.stop().catch(() => {}); return; }
  DICT.start().catch(e => { if (e && e.code === 'not_granted') { $('#btnMic').hidden = true; toast('Sin permiso de micrófono: podés escribir o usar el dictado del teclado.'); } });
});

/* ---------- Mejorador de texto (sin IA, funciona offline y gratis) ---------- */
const MEJORA = (() => {
  // Términos técnicos y marcas bien escritos
  const TERMINOS = [
    [/\b(jota\s*de\s*link|jd\s*link|jdlink|jay\s*di\s*link)\b/gi, 'JDLink'],
    [/\boperations?\s*cent(er|ers|re)\b|\bcentro de operaciones\b/gi, 'Operations Center'],
    [/\bservice\s*advisor(\s*remote)?\b/gi, m => /remote/i.test(m) ? 'Service ADVISOR Remote' : 'Service ADVISOR'],
    [/\bstar\s*fire\b|\bstarfire\b/gi, 'StarFire'],
    [/\bauto\s*trac?k?\b/gi, 'AutoTrac'],
    [/\bauto\s*path\b/gi, 'AutoPath'],
    [/\bsection\s*control\b/gi, 'Section Control'],
    [/\bi\s*tec\b/gi, 'iTEC'],
    [/\b(gs|g)\s*([345])\b/gi, (m, a, n) => a.toUpperCase() + n],
    [/\bsf\s*(\d{1,4})\b/gi, (m, n) => 'SF' + n],
    [/\b(rtk|gps|ecu|dtc|can|pto|tdp|hmi|vin|pin)\b/gi, m => m.toUpperCase()],
    [/\bjohn\s*deere\b/gi, 'John Deere'],
    [/\bpla\b/g, 'PLA'],
    [/\bwi\s*fi\b/gi, 'Wi-Fi'],
    [/\bsoftware\b|\bsoftuer\b/gi, 'software'],
    [/\bfirmware\b/gi, 'firmware'],
    [/\bvalor\s+c\b/gi, 'valor C'],
    [/\bdisplay\b/gi, 'display'],
    [/\b(\d+)\s*r\s*(\d{3})\b/gi, (m, a, b) => a + 'R ' + b],
    [/\b(\d+)\s*m\s*(\d{3})\b/gi, (m, a, b) => a + 'M ' + b],
  ];
  // Unidades después de números
  const UNIDADES = [
    [/(\d+(?:[.,]\d+)?)\s*(centímetros|centimetros)\b/gi, '$1 cm'],
    [/(\d+(?:[.,]\d+)?)\s*(milímetros|milimetros)\b/gi, '$1 mm'],
    [/(\d+(?:[.,]\d+)?)\s*(metros)\b/gi, '$1 m'],
    [/(\d+(?:[.,]\d+)?)\s*(kilómetros por hora|kilometros por hora)\b/gi, '$1 km/h'],
    [/(\d+(?:[.,]\d+)?)\s*(horas)\b/gi, '$1 hs'],
    [/(\d+(?:[.,]\d+)?)\s*(minutos)\b/gi, '$1 min'],
    [/(\d+(?:[.,]\d+)?)\s*(por ciento)\b/gi, '$1 %'],
    [/(\d+(?:[.,]\d+)?)\s*(grados)\b/gi, '$1°'],
    [/(\d+(?:[.,]\d+)?)\s*(litros)\b/gi, '$1 l'],
    [/(\d+(?:[.,]\d+)?)\s*(bar|psi|rpm)\b/gi, (m, n, u) => n + ' ' + u.toLowerCase()],
    [/(\d+)\s+coma\s+(\d+)/gi, '$1,$2'],
  ];
  // Acentos frecuentes que se pierden al escribir rápido
  const ACENTOS = {
    calibracion: 'calibración', configuracion: 'configuración', actualizacion: 'actualización', revision: 'revisión',
    verificacion: 'verificación', instalacion: 'instalación', regulacion: 'regulación', creacion: 'creación', medicion: 'medición',
    transmision: 'transmisión', presion: 'presión', direccion: 'dirección', funcion: 'función', conexion: 'conexión',
    hidraulico: 'hidráulico', hidraulica: 'hidráulica', electrico: 'eléctrico', electrica: 'eléctrica', tecnico: 'técnico',
    maquina: 'máquina', maquinas: 'máquinas', valvula: 'válvula', valvulas: 'válvulas', modulo: 'módulo', codigo: 'código',
    codigos: 'códigos', diagnostico: 'diagnóstico', numero: 'número', bateria: 'batería', camara: 'cámara', velocidad: 'velocidad',
    senal: 'señal', antena: 'antena', ultimo: 'último', ultima: 'última', tambien: 'también', despues: 'después', rapido: 'rápido',
    lineas: 'líneas', linea: 'línea', automatico: 'automático', automatica: 'automática', electronica: 'electrónica', termico: 'térmico',
    cabezal: 'cabezal', arnes: 'arnés', compresor: 'compresor', cilindro: 'cilindro', diferencial: 'diferencial', bomba: 'bomba', inyeccion: 'inyección', aleron: 'alerón', cosechadora: 'cosechadora', embrague: 'embrague', camion: 'camión', pantalla: 'pantalla', solucion: 'solución', operacion: 'operación',
    reparacion: 'reparación', prediccion: 'predicción', compensacion: 'compensación', sincronizacion: 'sincronización', posicion: 'posición',
  };
  // Verbo dictado (lo que hice) → sustantivo técnico para la planilla
  const VERBOS = [
    [/^(le\s+)?(calibr(é|e|amos|ó|o))(?![\wáéíóúñ])/i, 'Calibración de'], [/^(hice|se hizo|realicé|realice)\s+(la|una)\s+calibraci[oó]n\s+(de|del)?/i, 'Calibración de'],
    [/^(le\s+)?(configur(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Configuración de'], [/^(le\s+)?(actualic(é|e)|actualizamos|actualizó)(?![\wáéíóúñ])/i, 'Actualización de'],
    [/^(le\s+)?(revis(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Revisión de'], [/^(le\s+)?(verifiqu(é|e)|verificamos|verificó|chequ(é|e)|chequeé|chequeamos)(?![\wáéíóúñ])/i, 'Verificación de'],
    [/^(le\s+)?(control(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Control de'], [/^(le\s+)?(cambi(é|e|amos|ó)|reemplac(é|e)|reemplazamos)(?![\wáéíóúñ])/i, 'Reemplazo de'],
    [/^(le\s+)?(cre(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Creación de'], [/^(le\s+)?(cargu(é|e)|cargamos|cargó)(?![\wáéíóúñ])/i, 'Carga de'],
    [/^(le\s+)?(borr(é|e|amos|ó)|elimin(é|e|amos))(?![\wáéíóúñ])/i, 'Eliminación de'], [/^(le\s+)?(rese?te(é|e|amos)|reinici(é|e|amos))(?![\wáéíóúñ])/i, 'Reinicio de'],
    [/^(le\s+)?(ajust(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Ajuste de'], [/^(le\s+)?(regul(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Regulación de'],
    [/^(le\s+)?(instal(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Instalación de'], [/^(le\s+)?(activ(é|e|amos|ó)|habilit(é|e|amos))(?![\wáéíóúñ])/i, 'Activación de'],
    [/^(le\s+)?(desactiv(é|e|amos)|deshabilit(é|e|amos))(?![\wáéíóúñ])/i, 'Desactivación de'], [/^(le\s+)?(prob(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Prueba de'],
    [/^(le\s+)?(limpi(é|e|amos|ó))(?![\wáéíóúñ])/i, 'Limpieza de'], [/^(le\s+)?(diagnostiqu(é|e)|diagnosticamos)(?![\wáéíóúñ])/i, 'Diagnóstico de'],
    [/^(le\s+)?(med(í|i)|medimos)(?![\wáéíóúñ])/i, 'Medición de'], [/^(le\s+)?(program(é|e|amos))(?![\wáéíóúñ])/i, 'Programación de'],
    [/^(le\s+)?(conect(é|e|amos))(?![\wáéíóúñ])/i, 'Conexión de'], [/^(le\s+)?(emparej(é|e|amos))(?![\wáéíóúñ])/i, 'Emparejamiento de'],
    [/^(le\s+)?(descargu(é|e)|descargamos)(?![\wáéíóúñ])/i, 'Descarga de'], [/^(le\s+)?(transfer(í|i)|transferimos|pas(é|e)\s+(los|las|el|la))(?![\wáéíóúñ])/i, 'Transferencia de'],
    [/^(le\s+)?(asign(é|e|amos))(?![\wáéíóúñ])/i, 'Asignación de'], [/^(le\s+)?(capacit(é|e|amos)|expliqu(é|e)|le\s+ense(ñ|n)(é|e))(?![\wáéíóúñ])/i, 'Capacitación al operario sobre'],
    [/^(le\s+)?(ingres(é|e|amos))(?![\wáéíóúñ])/i, 'Ingreso de'], [/^(le\s+)?(desbloqu(é|e)|desbloqueamos)(?![\wáéíóúñ])/i, 'Desbloqueo de'],
    [/^(le\s+)?(sincronic(é|e)|sincronizamos)(?![\wáéíóúñ])/i, 'Sincronización de'], [/^(le\s+)?(armé|arme|armamos)(?![\wáéíóúñ])/i, 'Armado de'],
  ];
  // Infinitivos (lo que hay que hacer, típico de la pre-orden) → sustantivo técnico
  [['revisar', 'Revisión de'], ['verificar|chequear', 'Verificación de'], ['controlar', 'Control de'], ['cambiar|reemplazar', 'Reemplazo de'], ['calibrar', 'Calibración de'],
   ['configurar', 'Configuración de'], ['actualizar', 'Actualización de'], ['diagnosticar', 'Diagnóstico de'], ['medir', 'Medición de'], ['ajustar', 'Ajuste de'],
   ['regular', 'Regulación de'], ['instalar', 'Instalación de'], ['limpiar', 'Limpieza de'], ['probar', 'Prueba de'], ['cargar', 'Carga de'], ['crear', 'Creación de'],
   ['activar|habilitar', 'Activación de'], ['reparar|repar[eé]|reparamos', 'Reparación de'], ['desarmar|desarm[eé]', 'Desarme de'], ['engrasar|engras[eé]|lubricar|lubriqu[eé]', 'Lubricación de'],
   ['soldar|sold[eé]', 'Soldadura de'], ['inspeccionar|inspeccion[eé]', 'Inspección de'], ['relevar|relev[eé]', 'Relevamiento de'], ['le[ií]|le[ií]mos|leer', 'Lectura de'], ['descargar', 'Descarga de'], ['transferir', 'Transferencia de']
  ].forEach(([v, sus]) => VERBOS.push([new RegExp('^(?:hay que\\s+|se debe\\s+|tiene que\\s+|habr[ií]a que\\s+)?(?:' + v + ')(?![\\wáéíóúñ])', 'i'), sus]));
  // Detalle técnico que se agrega a cada paso según de qué se trata (no inventa valores ni resultados)
  const DETALLE = [
    [/creaci[oó]n de(l)? (un |una )?(apero|implemento)/i, ' en el display, cargando sus dimensiones y configuración de trabajo'],
    [/calibraci[oó]n.*(espaciamiento|pasadas|solap)/i, ' para eliminar solapes y faltantes'],
    [/(calibraci[oó]n|configuraci[oó]n).*(tcm|receptor|antena|starfire|sf\d)/i, ' (compensación de terreno y posición del receptor)'],
    [/(calibraci[oó]n|configuraci[oó]n).*(autotrac|piloto|guiado)/i, ' y verificación del seguimiento de línea en campo'],
    [/(verificaci[oó]n|control|revisi[oó]n).*(se[ñn]al|rtk|correcci[oó]n|starfire)/i, ', controlando la calidad y estabilidad de la corrección'],
    [/actualizaci[oó]n.*(software|firmware|versi[oó]n)/i, ' y verificación de la versión instalada'],
    [/licencia/i, ' y comprobación de su funcionamiento en el display'],
    [/(transferencia|carga|env[ií]o|descarga|sincronizaci[oó]n).*(lote|l[ií]mite|gu[ií]a|prescripci|archivo|dato|mapa)/i, s => /operations/i.test(s) ? '' : ' entre Operations Center y el display'],
    [/(diagn[oó]stico|revisi[oó]n|lectura|verificaci[oó]n).*(c[oó]digo|dtc)/i, ' y análisis de la causa'],
    [/(verificaci[oó]n|prueba|control|revisi[oó]n) de(l)? (funcionamiento|operaci[oó]n)/i, ' en campo junto al operario'],
    [/capacitaci[oó]n al (operario|cliente|productor|maquinista)/i, ' para su correcta operación'],
    [/(section control|corte por secci[oó]n|secciones)/i, ', verificando el corte y la superposición de secciones'],
    [/(dosis|densidad|semilla)/i, ' según los parámetros indicados por el productor'],
    [/(caudal|boquilla|presi[oó]n de trabajo|pulverizaci[oó]n)/i, ' y control de la aplicación'],
    [/(rendimiento|humedad)/i, ' para el correcto registro de datos de cosecha'],
    [/(jdlink|m[oó]dem|conectividad)/i, ' y verificación de la conexión con Operations Center'],
    [/(reinicio|reset)/i, ' y comprobación posterior del sistema'],
  ];
  function detallar(lineas, modo) {
    let out = lineas.map(l => {
      const ok = / \((OK|pendiente)\)$/.exec(l), base = ok ? l.slice(0, ok.index) : l;
      if (base.length > 110) return l;
      for (const [re, suf] of DETALLE) if (re.test(base)) { const x = typeof suf === 'function' ? suf(base) : suf; return x && !base.toLowerCase().includes(x.trim().toLowerCase().slice(0, 18)) ? base + x + (ok ? ok[0] : '') : l; }
      return l;
    });
    if (modo === 'tareas' && out.length) {
      if (!/^(servicio|asistencia|visita|atenci[oó]n)/i.test(out[0])) out.unshift('Servicio de asistencia técnica remota');
      if (out.length >= 3 && out.some(l => / \(OK\)$/.test(l)) && !out.some(l => /pendiente|operativ/i.test(l))) out.push('Equipo verificado y operativo al finalizar el servicio (OK)');
    }
    return out;
  }
  const RESULTADO_OK = /\s*[,.]?\s*(y\s+)?(qued[oó]|anda|funciona|est[aá]|sali[oó])\s+(bien|ok|joya|perfecto|10|diez|funcionando|andando)\b\.?|\s*[,.]?\s*(todo\s+)?(ok|okey|okay)\s*\.?$/i;
  const VERBO_SUELTO = '(?:le\\s+)?(?:calibr|configur|actualic|actualiz|revis|verifiqu|verific|chequ|control|cambi|reemplac|reemplaz|cre|cargu|carg|borr|elimin|rese?te|reinici|ajust|regul|instal|activ|habilit|desactiv|prob|limpi|diagnostiqu|med|program|conect|emparej|descargu|transfer|asign|expliqu|capacit|ingres|desbloqu|sincronic|arm)(?:é|e|amos|ó|í|ar|er|ir)(?![\\wáéíóúñ])';
  const CORTE_VERBO = new RegExp('\\s*(?:,|;|\\by\\b)\\s+(?=' + VERBO_SUELTO + ')', 'i');
  const ESPECIALES = [
    [/^(hice|hicimos|se hizo|realic[eé])\s+(un\s+|el\s+)?servicio\b/i, 'Servicio'],
    [/^(le\s+)?(expliqu[eé]|ense[ñn][eé]|mostr[eé])\s+al\s+(operario|cliente|productor|maquinista)\s+(c[oó]mo|a)\s+(usar|utilizar|manejar|operar)\s+/i, (m, a, b, q) => 'Capacitación al ' + q.toLowerCase() + ' sobre el uso de '],
    [/^(le\s+)?(expliqu[eé]|ense[ñn][eé]|mostr[eé])\s+al\s+(operario|cliente|productor|maquinista)\s+/i, (m, a, b, q) => 'Capacitación al ' + q.toLowerCase() + ' sobre '],
  ];
  const INFINITIVOS = [[/\bpara\s+calibrar\b/gi, 'para calibración de'], [/\bpara\s+configurar\b/gi, 'para configuración de'], [/\bpara\s+actualizar\b/gi, 'para actualización de'], [/\bpara\s+revisar\b/gi, 'para revisión de'], [/\bpara\s+diagnosticar\b/gi, 'para diagnóstico de'], [/\bpara\s+verificar\b/gi, 'para verificación de']];
  const MULETILLAS = /\b(eh+|em+|este|bueno|o sea|digamos|tipo que|viste|che|dale)\b[,]?\s*/gi;
  const CONECTORES_INICIO = /^(y\s+)?(despu[eé]s|luego|entonces|tambi[eé]n|adem[aá]s|y|que|bueno|primero|por [uú]ltimo|al final|finalmente)\s*[,]?\s+/i;

  function comandosDeVoz(t) {
    t = t.replace(/(\d+)\s+coma\s+(\d+)/gi, '$1,$2');
    return t.replace(/\s*\b(punto y aparte|nueva l[ií]nea|nuevo rengl[oó]n|siguiente rengl[oó]n|rengl[oó]n)\b\s*/gi, '\n')
      .replace(/\s*\bpunto\b\s*/gi, '. ').replace(/\s*\bcoma\b\s*/gi, ', ')
      .replace(/\s*\babrir par[eé]ntesis\b\s*/gi, ' (').replace(/\s*\bcerrar par[eé]ntesis\b\s*/gi, ') ');
  }
  function aplicarListas(t) {
    TERMINOS.forEach(([re, r]) => t = t.replace(re, r));
    UNIDADES.forEach(([re, r]) => t = t.replace(re, r));
    t = t.replace(/\b[a-záéíóúñ]+\b/gi, w => { const k = w.toLowerCase(); const a = ACENTOS[k]; if (!a) return w; return w[0] === w[0].toUpperCase() ? a[0].toUpperCase() + a.slice(1) : a; });
    return t;
  }
  const limpiar = t => t.replace(MULETILLAS, '').replace(/\s+([,.;:)])/g, '$1').replace(/\(\s+/g, '(').replace(/([,.;:])(?=\S)/g, (m, p, i, s) => /\d/.test(s[i - 1]) && /\d/.test(s[i + 1]) ? m : m + ' ').replace(/[ \t]{2,}/g, ' ').trim();
  const mayus = t => t ? t[0].toUpperCase() + t.slice(1) : t;

  /* Texto corrido (falla del cliente, condiciones…): solo prolijo, respeta las palabras */
  function prolijo(texto) {
    let t = limpiar(aplicarListas(comandosDeVoz(String(texto || ''))));
    t = t.split(/\n+/).map(p => p.split(/(?<=[.!?])\s+/).map(o => mayus(o.trim())).join(' ')).map(p => /[.!?)"]$/.test(p) || !p ? p : p + '.').join('\n');
    return t.trim();
  }

  /* Trabajos: un paso por renglón, en lenguaje técnico */
  function pasos(texto) {
    let t = limpiar(aplicarListas(comandosDeVoz(String(texto || ''))));
    let partes = t.split(/\n+|(?<=[.;])\s+|\s*,?\s+(?:y\s+)?(?:despu[eé]s|luego|y\s+tambi[eé]n|adem[aá]s|y\s+por\s+[uú]ltimo|por\s+[uú]ltimo|finalmente)\s*,?\s+/i).flatMap(x => x.split(CORTE_VERBO));
    return partes.map(p => {
      let s = p.trim().replace(/[.;]+$/, '');
      for (let k = 0; k < 3; k++) s = s.replace(CONECTORES_INICIO, '');
      if (!s) return '';
      let res = '';
      if (RESULTADO_OK.test(s)) { s = s.replace(RESULTADO_OK, ''); res = ' (OK)'; }
      let hecho = false;
      for (const [re, r] of ESPECIALES) if (re.test(s)) { s = s.replace(re, r); hecho = true; break; }
      INFINITIVOS.forEach(([re, r]) => s = s.replace(re, r));
      if (!hecho) for (const [re, sust] of VERBOS) {
        if (re.test(s)) {
          s = s.replace(re, sust + ' ').replace(/\s+de\s+(el|los|la|las)\b/i, (m, a) => a.toLowerCase() === 'el' ? ' del' : ' de ' + a.toLowerCase()).replace(/\bde\s+de\b/i, 'de').replace(/\bdel\s+de\b/i, 'del');
          break;
        }
      }
      s = s.replace(/\bde\s+el\b/gi, 'del').replace(/\bde\s+(un|una)\s+/gi, 'de $1 ').replace(/\s{2,}/g, ' ').trim();
      return s ? mayus(s) + res : '';
    }).filter(Boolean);
  }
  return { prolijo, pasos, detallar };
})();

/* ---------- Dictado → planilla ---------- */
const MANT_LISTA = ['Regulación de válvulas', 'Reemplazo de damper', 'Control de reductores finales', 'Reemplazo de bomba de agua y termostatos', 'Control de hidrostático', 'Cambio de aceite y filtros de motor', 'Cambio de filtros de combustible', 'Cambio de filtro de aire', 'Cambio de aceite de transmisión e hidráulico', 'Control y reemplazo de refrigerante', 'Control de correas y tensores', 'Limpieza de radiadores', 'Actualización de software de controladores'];
const DESTINOS = {
  preorden: [{ k: 'trabajos', l: 'Trabajos a presupuestar', modo: 'pasos' }],
  tareas: [{ k: 'tareas', l: 'Descripción de tarea', modo: 'filas' }]
};
let deshacer = null;
function destinoActual() { const e = ed(), l = DESTINOS[vista]; return l.find(x => x.k === e.destino) || l[0]; }
function renderDestino() {
  const d = destinoActual();
  $('#destino').hidden = DESTINOS[vista].length < 2;
  $('#destino').innerHTML = '<span class="hint" style="width:100%;margin:0">¿Dónde va lo que dictás?</span>' + DESTINOS[vista].map(x => `<button type="button" data-dest="${x.k}" aria-pressed="${x.k === d.k}">${esc(x.l)}</button>`).join('');
  $('#dHorasBox').hidden = d.modo !== 'filas';
  $('#btnDeshacer').hidden = !(deshacer && deshacer.vista === vista);
}
$('#destino').addEventListener('click', ev => { const b = ev.target.closest('[data-dest]'); if (!b) return; ed().destino = b.dataset.dest; guardarBorrador(); renderDestino(); });
function mejorarYPasar() {
  const texto = $('#dictado').value.trim();
  if (!texto) { toast('Primero dictá o escribí algo.'); return; }
  if (DICT && $('#btnMic').classList.contains('on')) DICT.stop().catch(() => {});
  const e = ed(), dst = destinoActual();
  deshacer = { vista, d: JSON.parse(JSON.stringify(e.d)), dictado: texto };
  if (dst.modo === 'prolijo') {
    const t = MEJORA.prolijo(texto);
    e.d[dst.k] = [String(e.d[dst.k] || '').trim(), t].filter(Boolean).join(' ');
  } else if (dst.modo === 'pasos') {
    const t = MEJORA.detallar(MEJORA.pasos(texto), 'trabajos').join('\n');
    e.d[dst.k] = [String(e.d[dst.k] || '').trim(), t].filter(Boolean).join('\n');
  } else {
    const previasHay = (e.d[dst.k] || []).some(r => String(r.texto || '').trim());
    const lineas = MEJORA.detallar(MEJORA.pasos(texto), previasHay ? 'agregar' : 'tareas');
    const previas = (e.d[dst.k] || []).filter(r => String(r.texto || '').trim());
    const horas = $('#dHoras').value.trim();
    const nuevas = lineas.map((l, i) => ({ fecha: !previas.length && i === 0 ? (e.d.fechaIngreso || hoy()) : '', texto: l, horas: !previas.length && i === 0 && horas ? (/[a-z]/i.test(horas) ? horas : horas + ' hs') : '' }));
    e.d[dst.k] = previas.concat(nuevas);
    $('#dHoras').value = '';
  }
  e.dictado = ''; $('#dictado').value = '';
  e.guardado = false; renderForm(); guardarBorrador();
  const campo = document.querySelector(`[data-c="${dst.k}"]`); if (campo) campo.scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('#estadoIA').textContent = 'Pasado a "' + dst.l + '". Revisalo abajo; podés editarlo a mano.';
}
$('#btnIA').addEventListener('click', mejorarYPasar);
$('#btnDeshacer').addEventListener('click', () => {
  if (!deshacer || deshacer.vista !== vista) return;
  const e = ed(); e.d = deshacer.d; e.dictado = deshacer.dictado; deshacer = null;
  renderForm(); $('#dictado').value = e.dictado; guardarBorrador(); $('#estadoIA').textContent = 'Deshecho: volvió el texto original.';
});

/* ---------- PDF ---------- */
function nombreArchivo(e) {
  const d = e.d, limpio = s => norm(s).replace(/[^a-z0-9]+/gi, ' ').trim().split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  return e.tipo === 'preorden'
    ? `PreOrden_${limpio(d.razonSocial) || 'Cliente'}_${limpio(d.modelo).toUpperCase() || 'Maquina'}_${d.fecha || hoy()}.pdf`
    : `DescripcionTareas_${limpio(d.cliente) || 'Cliente'}_${limpio(d.modelo).toUpperCase() || 'Maquina'}_${d.fechaIngreso || hoy()}.pdf`;
}
function generarPDF(e) {
  const J = window.jspdf && window.jspdf.jsPDF;
  if (!J) throw new Error('jsPDF');
  const doc = e.tipo === 'preorden' ? PDFGEN.preOrden(J, e.d) : PDFGEN.tareas(J, e.d);
  return doc.output('blob');
}
async function descargar(e) {
    let blob; try { blob = generarPDF(e); } catch (x) { toast('No se pudo armar el PDF. Recargá la página.'); return false; }
  try { await DOWN.save({ filename: nombreArchivo(e), data: blob }); toast('PDF descargado: ' + nombreArchivo(e)); return true; }
  catch (x) { if (x && x.code === 'declined') toast('Descarga cancelada.'); else if (x && x.code === 'rate_limited') toast('Esperá un momento y probá de nuevo.'); else toast('No se pudo descargar en esta vista.'); return false; }
}
$('#btnPDF').addEventListener('click', async () => { const e = ed(); if (!(await chequearHoras(e))) return; await guardar(e, true); descargar(e); });

/* ---------- Guardar ---------- */
function resumenDoc(e) {
  const d = e.d;
  return e.tipo === 'preorden'
    ? { cliente: d.razonSocial || '', modelo: d.modelo || '', serie: d.serie || '', fecha: d.fecha || '', tecnico: d.responsable || tecnico, os: '' }
    : { cliente: d.cliente || '', modelo: d.modelo || '', serie: d.serieChasis || '', fecha: d.fechaIngreso || '', tecnico: d.tecnico || tecnico, os: d.nroOS || '', horas: horasTotales(d) };
}
function horasTotales(d) { return (d.tareas || []).concat(d.diagnostico || []).reduce((a, r) => { const n = parseFloat(String(r.horas || '').replace(',', '.')); return a + (isNaN(n) ? 0 : n); }, 0); }
async function guardar(e, silencioso) {
    try {
    const ref = e.id ? DB.collection('planillas').doc(e.id) : DB.collection('planillas').doc();
    const ahora = new Date().toISOString();
    const prev = PLANILLAS.find(p => p.id === ref.id);
    await ref.set(Object.assign({ tipo: e.tipo, datos: JSON.parse(JSON.stringify(e.d)), sucursal: e.sucursal || '', estado: e.estado || 'borrador', enviadoA: e.enviadoA || '', enviadoEl: e.enviadoEl || '', creado: (prev && prev.creado) || ahora, actualizado: ahora }, resumenDoc(e)));
    e.id = ref.id; e.guardado = true; guardarBorrador(); renderInfo();
    await upsertCliente(e);
    if (!silencioso) toast('Planilla guardada.');
    return true;
  } catch (x) { toast(x && x.code === 'invalid_argument' ? 'No tenés permiso para guardar en esta app.' : x && x.code === 'quota_exceeded' ? 'La base está llena: borrá planillas viejas.' : 'No se pudo guardar. Probá de nuevo.'); return false; }
}
async function upsertCliente(e) {
  const d = e.d, nombre = String((e.tipo === 'preorden' ? d.razonSocial : d.cliente) || '').trim(); if (!nombre) return;
  const c = clientePorNombre(nombre);
  const maq = e.tipo === 'preorden' ? { modelo: d.modelo || '', serieChasis: d.serie || '', horasMotor: d.horasMotor || '', monitoreo: d.monitoreo || '' }
    : { tipo: d.tipoMaquina || '', modelo: d.modelo || '', anio: d.anio || '', serieChasis: d.serieChasis || '', serieMotor: d.serieMotor || '', horasMotor: d.horasMotor || '' };
  const body = c ? JSON.parse(JSON.stringify(c)) : { nombre, contacto: '', telefono: '', ubicacion: '', maquinas: [] };
  delete body.id;
  if (e.tipo === 'preorden') { if (d.contacto) body.contacto = d.contacto; if (d.telefono) body.telefono = d.telefono; if (d.ubicacion) body.ubicacion = d.ubicacion; }
  body.maquinas = body.maquinas || [];
  if (maq.serieChasis || maq.modelo) {
    const i = body.maquinas.findIndex(m => maq.serieChasis ? norm(m.serieChasis) === norm(maq.serieChasis) : !m.serieChasis && norm(m.modelo) === norm(maq.modelo));
    if (i >= 0) { Object.keys(maq).forEach(k => { if (maq[k]) body.maquinas[i][k] = maq[k]; }); } else body.maquinas.push(maq);
  }
  const antes = c ? JSON.stringify(Object.assign({}, c, { id: undefined })) : '';
  if (antes === JSON.stringify(Object.assign({}, body, { id: undefined }))) return;
  body.actualizado = new Date().toISOString();
  await (c ? DB.collection('clientes').doc(c.id) : DB.collection('clientes').doc()).set(body).catch(() => {});
}
$('#btnGuardar').addEventListener('click', async () => { const e = ed(); if (!(await chequearHoras(e))) return; guardar(e); });
function planillaVacia(e) {
  const base = nuevo(e.tipo).d;
  const limpio = d => JSON.stringify(Object.keys(d).sort().filter(k => !esVacio(d[k]) && !['fecha', 'fechaIngreso', 'fechaSalida', 'responsable', 'tecnicoTrabajo', 'tecnico'].includes(k)).map(k => [k, d[k]]));
  return !String(e.dictado || '').trim() && limpio(e.d) === limpio(base);
}
$('#btnNuevo').addEventListener('click', async () => {
  const e = ed(), nombre = vista === 'preorden' ? 'pre-orden' : 'descripción de tareas';
  if (!planillaVacia(e)) {
    const ok = e.guardado
      ? await confirmar('Reiniciar la planilla', `Esta ${nombre} ya está guardada en el Historial y no se pierde. Se limpia la pantalla para empezar una nueva.`)
      : await confirmar('Reiniciar la planilla', `Se borran todos los datos de esta ${nombre} que no guardaste. Lo que está en el Historial no se toca.`);
    if (!ok) return;
  }
  if (DICT && $('#btnMic').classList.contains('on')) await DICT.stop().catch(() => {});
  ED[vista] = nuevo(vista); deshacer = null; guardarBorrador();
  $('#dictado').value = ''; $('#parcial').textContent = ''; $('#estadoIA').textContent = '';
  renderForm(); window.scrollTo({ top: 0, behavior: 'smooth' }); toast('Planilla nueva, en blanco.');
});

/* ---------- Enviar ---------- */
function mensajeWA(e, coord) {
  const d = e.d, hola = 'Hola' + (coord && coord.nombre ? ' ' + coord.nombre.split(' ')[0] : '') + ', ';
  if (e.tipo === 'preorden') return hola + `te paso la Pre Orden de Reparación de ${d.razonSocial || '(cliente)'} – ${[d.modelo, d.serie].filter(Boolean).join(' N° serie ')}${d.horasMotor ? ', ' + d.horasMotor + ' hs de motor' : ''}.\nMáquina parada: ${d.maquinaParada || 'sin dato'}.${d.ubicacion || d.km ? '\nUbicación: ' + [d.ubicacion, d.km ? d.km.replace(/\s*km\s*$/i, '') + ' km' : ''].filter(Boolean).join(' – ') + '.' : ''}${d.horasPresupuesto ? '\nHoras a presupuestar: ' + d.horasPresupuesto + '.' : ''}\nTe adjunto el PDF para que coordines técnico y turno.\nGracias, ${d.responsable || tecnico}.`;
  const h = horasTotales(d);
  return hola + `te paso la Descripción de Tareas del servicio${/remot/i.test(JSON.stringify(d.tareas || [])) ? ' remoto' : ''} a ${d.cliente || '(cliente)'} – ${[d.modelo, d.serieChasis].filter(Boolean).join(' N° serie ')}, del ${PDFGEN.fmtFecha(d.fechaIngreso)}${h ? ', ' + String(h).replace('.', ',') + ' hs' : ''}${d.nroOS ? ' (OS ' + d.nroOS + ')' : ''}, para facturar al cliente.\nTe adjunto el PDF.\nGracias, ${d.tecnico || tecnico}.`;
}
function armarEnvio() {
  const e = ed(), c = COORDS.find(x => x.codigo === $('#eSuc').value);
  e.sucursal = $('#eSuc').value;
  $('#eCoord').textContent = c ? `Coordinador: ${c.nombre || 'sin nombre'} · ${c.telefono || 'sin teléfono'}` : COORDS.length ? 'Elegí la sucursal.' : 'Todavía no cargaste coordinadores (pestaña Ajustes).';
  if (!e.msjEditado) $('#eMsj').value = mensajeWA(e, c); else $('#eMsj').value = e.msj || '';
  $('#eConMsj').checked = ls.get('conMensaje') !== false;
  $('#eMsjBox').hidden = !$('#eConMsj').checked;
  actualizarLinkWA();
}
const textoEnvio = () => $('#eConMsj').checked ? $('#eMsj').value.trim() : '';
function actualizarLinkWA() {
  const c = COORDS.find(x => x.codigo === $('#eSuc').value), tel = c ? String(c.telefono || '').replace(/\D/g, '') : '';
  const t = textoEnvio(), a = $('#eWa'); a.href = 'https://wa.me/' + tel + (t ? '?text=' + encodeURIComponent(t) : '');
  $('#eTel').textContent = tel ? '' : 'Sin número cargado: WhatsApp te va a pedir elegir el chat.';
}
$('#btnEnviar').addEventListener('click', async () => {
  const e = ed();
  if (!(await chequearHoras(e))) return;
  const f = camposFaltantes().filter(x => x !== 'Horas trabajadas' && x !== 'Horas totales a presupuestar');
  if (f.length && !(await confirmar('Faltan datos', 'Todavía falta: ' + f.join(', ') + '. ¿Querés enviarla igual?'))) return;
  await guardar(e, true);
  $('#eSuc').innerHTML = `<option value="">— Elegir sucursal —</option>` + COORDS.map(c => `<option value="${esc(c.codigo)}">${esc(c.codigo + ' · ' + c.sucursal)}</option>`).join('');
  $('#eSuc').value = e.sucursal || ls.get('ultimaSucursal') || '';
  $('#eDescOk').textContent = '';
  const puede = puedeCompartir();
  $('#eCompartir').hidden = !puede; $('#eManual').hidden = puede && matchMedia('(pointer: coarse)').matches;
  armarEnvio(); $('#mEnviar').hidden = false;
});
$('#eSuc').addEventListener('change', () => { ls.set('ultimaSucursal', $('#eSuc').value); armarEnvio(); });
$('#eMsj').addEventListener('input', () => { const e = ed(); e.msj = $('#eMsj').value; e.msjEditado = true; guardarBorrador(); actualizarLinkWA(); });
$('#eConMsj').addEventListener('change', () => { ls.set('conMensaje', $('#eConMsj').checked); $('#eMsjBox').hidden = !$('#eConMsj').checked; actualizarLinkWA(); });
$('#eMsjReset').addEventListener('click', () => { const e = ed(); e.msjEditado = false; e.msj = ''; guardarBorrador(); armarEnvio(); });
$('#eDesc').addEventListener('click', async () => { if (await descargar(ed())) $('#eDescOk').textContent = 'Descargado: ' + nombreArchivo(ed()); });
$('#eListo').addEventListener('click', async () => {
  const e = ed(), c = COORDS.find(x => x.codigo === $('#eSuc').value);
  e.estado = 'enviado'; e.enviadoA = c ? c.codigo + ' · ' + (c.nombre || '') : ''; e.enviadoEl = new Date().toISOString();
  $('#mEnviar').hidden = true; await guardar(e, true); toast('Marcada como enviada.'); renderInfo();
});
$('#eCerrar').addEventListener('click', () => $('#mEnviar').hidden = true);

/* ---------- Historial ---------- */
function renderHistorial() {
  const q = norm($('#hBuscar').value), tp = $('#hTipo').value, tc = $('#hTec').value;
  const lista = PLANILLAS.filter(p => (!tp || p.tipo === tp) && (!tc || p.tecnico === tc) && (!q || norm([p.cliente, p.modelo, p.serie, p.os, p.sucursal].join(' ')).includes(q)));
  $('#hBody').innerHTML = lista.map(p => `<tr><td data-l="Fecha">${esc(PDFGEN.fmtFecha(p.fecha))}</td><td data-l="Planilla">${p.tipo === 'preorden' ? 'Pre-orden' : 'Desc. tareas'}${p.os ? ' · OS ' + esc(p.os) : ''}</td><td data-l="Cliente">${esc(p.cliente)}</td><td data-l="Máquina">${esc([p.modelo, p.serie].filter(Boolean).join(' · '))}</td><td data-l="Técnico">${esc(p.tecnico)}</td><td data-l="Estado"><span class="tag${p.estado === 'enviado' ? ' env' : ''}">${p.estado === 'enviado' ? 'Enviada' : 'Borrador'}</span>${p.horas ? ' ' + esc(String(p.horas).replace('.', ',')) + ' hs' : ''}</td><td data-l=""><div class="seg"><button class="btn sm" data-abrir="${esc(p.id)}">Abrir</button><button class="btn sm" data-pdf="${esc(p.id)}">PDF</button><button class="btn sm" data-dup="${esc(p.id)}">Duplicar</button><button class="btn sm" data-borrar="${esc(p.id)}">Borrar</button></div></td></tr>`).join('')
    || `<tr><td colspan="7" class="vacio">${PLANILLAS.length ? 'Nada coincide con la búsqueda.' : 'Todavía no hay planillas guardadas.'}</td></tr>`;
  const mes = hoy().slice(0, 7), delMes = PLANILLAS.filter(p => (p.fecha || '').startsWith(mes));
  const porTec = {}; delMes.filter(p => p.tipo === 'tareas').forEach(p => porTec[p.tecnico] = (porTec[p.tecnico] || 0) + (p.horas || 0));
  $('#kpis').innerHTML = `<div class="kpi"><b>${delMes.filter(p => p.tipo === 'preorden').length}</b><span>Pre-órdenes este mes</span></div><div class="kpi"><b>${delMes.filter(p => p.tipo === 'tareas').length}</b><span>Descripciones de tareas este mes</span></div>`
    + Object.keys(porTec).map(t => `<div class="kpi"><b>${esc(String(Math.round(porTec[t] * 10) / 10).replace('.', ','))} hs</b><span>Horas cargadas este mes · ${esc(t)}</span></div>`).join('')
    + `<div class="kpi"><b>${PLANILLAS.filter(p => p.estado !== 'enviado').length}</b><span>Sin enviar</span></div>`;
  $('#hTec').innerHTML = `<option value="">Todos los técnicos</option>` + TECNICOS.map(t => `<option ${t === tc ? 'selected' : ''}>${esc(t)}</option>`).join('');
}
['#hBuscar', '#hTipo', '#hTec'].forEach(s => $(s).addEventListener('input', renderHistorial));
function desdePlanilla(p, copia) {
  const e = nuevo(p.tipo);
  Object.assign(e, { id: copia ? null : p.id, d: JSON.parse(JSON.stringify(p.datos || {})), sucursal: p.sucursal || '', estado: copia ? 'borrador' : p.estado, enviadoA: copia ? '' : p.enviadoA, guardado: !copia });
  if (copia) { if (p.tipo === 'preorden') e.d.fecha = hoy(); else { e.d.fechaIngreso = e.d.fechaSalida = hoy(); e.d.nroOS = ''; (e.d.tareas || []).forEach((r, i) => r.fecha = i === 0 ? hoy() : r.fecha && hoy()); } }
  return e;
}
$('#hBody').addEventListener('click', async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  const id = b.dataset.abrir || b.dataset.pdf || b.dataset.dup || b.dataset.borrar, p = PLANILLAS.find(x => x.id === id); if (!p) return;
  if (b.dataset.abrir || b.dataset.dup) {
    const cur = ED[p.tipo];
    if (!cur.guardado && cur.dictado && !(await confirmar('Reemplazar el borrador', 'La planilla que estabas armando tiene cambios sin guardar. ¿La reemplazo?'))) return;
    ED[p.tipo] = desdePlanilla(p, !!b.dataset.dup); guardarBorrador(); ir(p.tipo);
  } else if (b.dataset.pdf) descargar(desdePlanilla(p, false));
  else if (b.dataset.borrar && await confirmar('¿Borrar la planilla?', `${p.tipo === 'preorden' ? 'Pre-orden' : 'Descripción de tareas'} de ${p.cliente || 'sin cliente'}. No se puede deshacer.`)) {
    DB.collection('planillas').doc(id).delete().then(() => toast('Planilla borrada.')).catch(() => toast('No se pudo borrar.'));
  }
});

/* ---------- Clientes ---------- */
let cEdit = null;
function renderClientes() {
  const q = norm($('#cBuscar').value);
  const todosCli = CLIENTES.filter(c => !q || norm(c.nombre + ' ' + (c.ubicacion || '') + ' ' + (c.maquinas || []).map(m => m.modelo + ' ' + m.serieChasis + ' ' + (m.alias || '')).join(' ')).includes(q)), lista = todosCli.slice(0, 150);
  $('#cBody').innerHTML = lista.map(c => `<tr><td data-l="Cliente"><b>${esc(c.nombre)}</b></td><td data-l="Contacto">${esc([c.contacto, c.telefono].filter(Boolean).join(' · '))}</td><td data-l="Ubicación">${esc(c.ubicacion)}</td><td data-l="Máquinas">${(c.maquinas || []).map(m => esc([m.tipo, m.modelo, m.serieChasis, m.horasMotor ? m.horasMotor + ' hs' : ''].filter(Boolean).join(' · '))).join('<br>')}</td><td data-l=""><button class="btn sm" data-cedit="${esc(c.id)}">Editar</button></td></tr>`).join('')
    + (todosCli.length > lista.length ? `<tr><td colspan="5" class="vacio">Se muestran 150 de ${todosCli.length} clientes. Buscá por nombre, localidad, modelo o serie.</td></tr>` : '')
    || `<tr><td colspan="5" class="vacio">${CLIENTES.length ? 'Nada coincide.' : 'Todavía no hay clientes. Se cargan solos al guardar planillas, o importando una copia de seguridad.'}</td></tr>`;
  renderCEdit();
}
function renderCEdit() {
  const box = $('#cEdit'); if (!cEdit) { box.innerHTML = ''; return; }
  const c = cEdit;
  box.innerHTML = `<div class="card"><h3>${c.id ? 'Editar cliente' : 'Nuevo cliente'}</h3><div class="grid">${[['nombre', 'Razón social'], ['contacto', 'Contacto'], ['telefono', 'Teléfono'], ['ubicacion', 'Ubicación']].map(([k, l]) => `<div class="f"><label>${l}</label><input data-ck="${k}" value="${esc(c[k])}"></div>`).join('')}</div>
  <h3 style="margin-top:14px">Máquinas</h3><div class="rows" id="cMaqs">${(c.maquinas || []).map((m, i) => `<div class="grid" style="margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--line)">${[['tipo', 'Tipo'], ['modelo', 'Modelo'], ['anio', 'Año'], ['serieChasis', 'Serie chasis'], ['serieMotor', 'Serie motor'], ['horasMotor', 'Horas motor']].map(([k, l]) => `<div class="f"><label>${l}</label><input data-mi="${i}" data-mk="${k}" value="${esc(m[k])}" ${k === 'tipo' ? 'list="tiposMaq2"' : ''}></div>`).join('')}<div class="f"><label>&nbsp;</label><button class="btn sm" data-mdel="${i}">Quitar máquina</button></div></div>`).join('')}</div>
  <datalist id="tiposMaq2">${['Tractor', 'Cosechadora', 'Pulverizadora', 'Sembradora', 'Picadora', 'Plataforma'].map(t => `<option value="${t}">`).join('')}</datalist>
  <div class="bar"><button class="btn" id="cMaqAdd">Agregar máquina</button><button class="btn pri" id="cGuardar">Guardar cliente</button>${c.id ? '<button class="btn" id="cBorrar">Borrar cliente</button>' : ''}<button class="btn" id="cCancel">Cancelar</button></div></div>`;
}
$('#cBuscar').addEventListener('input', renderClientes);
$('#cNuevo').addEventListener('click', () => { cEdit = { nombre: '', contacto: '', telefono: '', ubicacion: '', maquinas: [] }; renderCEdit(); });
$('#cBody').addEventListener('click', ev => { const id = ev.target.dataset.cedit; if (!id) return; cEdit = JSON.parse(JSON.stringify(CLIENTES.find(c => c.id === id))); renderCEdit(); window.scrollTo({ top: 0 }); });
$('#cEdit').addEventListener('input', ev => { const t = ev.target; if (t.dataset.ck) cEdit[t.dataset.ck] = t.value; if (t.dataset.mk) cEdit.maquinas[+t.dataset.mi][t.dataset.mk] = t.value; });
$('#cEdit').addEventListener('click', async ev => {
  const t = ev.target;
  if (t.id === 'cMaqAdd') { cEdit.maquinas.push({ tipo: '', modelo: '', anio: '', serieChasis: '', serieMotor: '', horasMotor: '' }); renderCEdit(); }
  if (t.dataset.mdel != null) { cEdit.maquinas.splice(+t.dataset.mdel, 1); renderCEdit(); }
  if (t.id === 'cCancel') { cEdit = null; renderCEdit(); }
  if (t.id === 'cGuardar') {
    if (!cEdit.nombre.trim()) { toast('Falta la razón social.'); return; }
    const body = JSON.parse(JSON.stringify(cEdit)); const id = body.id; delete body.id; body.actualizado = new Date().toISOString();
    try { await (id ? DB.collection('clientes').doc(id) : DB.collection('clientes').doc()).set(body); cEdit = null; renderCEdit(); toast('Cliente guardado.'); } catch (x) { toast('No se pudo guardar.'); }
  }
  if (t.id === 'cBorrar' && await confirmar('¿Borrar el cliente?', cEdit.nombre + ' y sus máquinas. Las planillas guardadas no se borran.')) {
    DB.collection('clientes').doc(cEdit.id).delete().then(() => { cEdit = null; renderCEdit(); toast('Cliente borrado.'); }).catch(() => toast('No se pudo borrar.'));
  }
});

/* ---------- Ajustes ---------- */
let coordEd = [];
function renderAjustes() {
  coordEd = COORDS.map(c => ({ id: c.id, codigo: c.codigo || '', sucursal: c.sucursal || '', nombre: c.nombre || '', telefono: c.telefono || '' }));
  if (!coordEd.length) coordEd = ['RT', 'LC', 'CM', 'AM', 'VME', 'VMA', 'RC', 'FAB'].map(c => ({ codigo: c, sucursal: '', nombre: '', telefono: '' }));
  renderCoordRows();
  $('#tecLista').value = TECNICOS.join('\n');
}
function renderCoordRows() {
  const ph = { codigo: 'Código', sucursal: 'Sucursal', nombre: 'Coordinador', telefono: 'WhatsApp' };
  $('#coordRows').innerHTML = `<div class="coord cab"><span>Código</span><span>Sucursal</span><span>Coordinador</span><span>WhatsApp</span><span></span></div>`
    + coordEd.map((c, i) => `<div class="coord">${['codigo', 'sucursal', 'nombre', 'telefono'].map(k => `<input data-ci="${i}" data-cf="${k}" value="${esc(c[k])}" placeholder="${ph[k]}" aria-label="${ph[k]}" ${k === 'telefono' ? 'inputmode="tel"' : ''}>`).join('')}<button class="x" data-cdel="${i}" aria-label="Quitar">×</button></div>`).join('');
}
$('#coordRows').addEventListener('input', ev => { const t = ev.target; if (t.dataset.cf) coordEd[+t.dataset.ci][t.dataset.cf] = t.value; });
$('#coordRows').addEventListener('click', ev => { if (ev.target.dataset.cdel != null) { coordEd.splice(+ev.target.dataset.cdel, 1); renderCoordRows(); } });
$('#coordAdd').addEventListener('click', () => { coordEd.push({ codigo: '', sucursal: '', nombre: '', telefono: '' }); renderCoordRows(); });
$('#coordSave').addEventListener('click', async () => {
  try {
    const ids = new Set();
    for (const c of coordEd.filter(c => c.codigo.trim())) {
      const id = c.id || 'suc-' + norm(c.codigo).replace(/[^a-z0-9]/g, '');
      ids.add(id);
      const prev = COORDS.find(x => x.id === id);
      const body = { codigo: c.codigo.trim().toUpperCase(), sucursal: c.sucursal.trim(), nombre: c.nombre.trim(), telefono: c.telefono.trim() };
      if (!prev || ['codigo', 'sucursal', 'nombre', 'telefono'].some(k => (prev[k] || '') !== body[k])) await DB.collection('coordinadores').doc(id).set(body);
    }
    for (const c of COORDS) if (!ids.has(c.id)) await DB.collection('coordinadores').doc(c.id).delete();
    toast('Coordinadores guardados.');
  } catch (x) { toast('No se pudo guardar.'); }
});
$('#tecSave').addEventListener('click', async () => {
  const lista = $('#tecLista').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (!lista.length) { toast('Poné al menos un técnico.'); return; }
  try { await DB.doc('config/general').set({ tecnicos: lista }); toast('Técnicos guardados.'); } catch (x) { toast('No se pudo guardar.'); }
});

/* ---------- Técnico ---------- */
function renderTecnicos() {
  if (!TECNICOS.includes(tecnico)) tecnico = TECNICOS[0];
  $('#selTec').innerHTML = TECNICOS.map(t => `<option ${t === tecnico ? 'selected' : ''}>${esc(t)}</option>`).join('');
}
$('#selTec').addEventListener('change', ev => {
  tecnico = ev.target.value; ls.set('tecnico', tecnico);
  ['preorden', 'tareas'].forEach(t => { const e = ED[t]; if (!e.guardado && !e.id) { if (t === 'preorden') { e.d.responsable = tecnico; e.d.tecnicoTrabajo = tecnico; } else e.d.tecnico = tecnico; } });
  if (vista === 'preorden' || vista === 'tareas') renderForm();
});

/* ---------- Navegación ---------- */
function ir(v) {
  vista = v;
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.v === v));
  const editor = v === 'preorden' || v === 'tareas';
  $('#v-editor').hidden = !editor; $('#acciones').hidden = !editor;
  $('#v-historial').hidden = v !== 'historial'; $('#v-clientes').hidden = v !== 'clientes'; $('#v-ajustes').hidden = v !== 'ajustes';
  if (editor) renderForm(); else if (v === 'historial') renderHistorial(); else if (v === 'clientes') renderClientes(); else renderAjustes();
  cambiarFondo();
  if (location.hash.slice(1) !== v) history.replaceState(null, '', '#' + v);
}
$('#tabs').addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) ir(b.dataset.v); });
window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h && h !== vista && document.querySelector(`#tabs [data-v="${h}"]`)) ir(h); });

/* ---------- Arranque ---------- */


/* ---------- Compartir PDF (celular: directo a WhatsApp) ---------- */
$('#eShare').addEventListener('click', async () => {
  const e = ed();
  let file;
  try { file = new File([generarPDF(e)], nombreArchivo(e), { type: 'application/pdf' }); } catch (x) { toast('No se pudo armar el PDF.'); return; }
  const texto = textoEnvio();
  if (texto) { try { await navigator.clipboard.writeText(texto); } catch (x) {} }
  try { await navigator.share(texto ? { files: [file], text: texto } : { files: [file] }); toast('Listo. Si lo mandaste, marcala como enviada.'); }
  catch (x) { if (x && x.name !== 'AbortError') toast('No se pudo compartir. Probá con Descargar PDF.'); }
});

/* ---------- Copia de seguridad ---------- */
/* Importar directo el Excel de Equipo exportado de Operations Center */
function cargarScript(src) { return new Promise((res, rej) => { if (window.XLSX) return res(); const sc = document.createElement('script'); sc.src = src; sc.onload = res; sc.onerror = () => rej({ msg: 'No se pudo cargar el lector de Excel. Probá con internet.' }); document.head.appendChild(sc); }); }
async function desdeExcelOC(f) {
  await cargarScript('vendor/xlsx.full.min.js');
  const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
  const hoja = wb.Sheets['Máquinas'] || wb.Sheets[wb.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json(hoja, { defval: '', raw: false });
  if (!filas.length || !('Nombre de organización' in filas[0]) || !('Número de serie' in filas[0])) throw { msg: 'Ese Excel no es el de Equipo de Operations Center.' };
  const c = v => { v = String(v ?? '').trim(); return v === '---' ? '' : v; };
  const emp = {};
  const he = wb.Sheets['Emparejamientos'];
  if (he) for (const r of XLSX.utils.sheet_to_json(he, { defval: '', raw: false })) {
    const sn = c(r['Número de serie de emparejamiento']); if (!sn) continue;
    let t = [c(r['Tipo']), c(r['Modelo'])].filter(Boolean).join(' '); const sw = c(r['Versión de software']); if (sw) t += ' (sw ' + sw + ')';
    (emp[sn] = emp[sn] || []); if (t && !emp[sn].includes(t)) emp[sn].push(t);
  }
  const tipos = { 'Otra': '', 'Cosechadora de caña de azúcar': 'Cosechadora de caña', 'Cosechadora de forraje': 'Picadora' };
  const titulo = t => t.toLowerCase().replace(/(^|\s)\S/g, m => m.toUpperCase());
  const ahora = new Date().toISOString(), cli = {};
  for (const r of filas) {
    const oid = c(r['Identificador de organización']); if (!oid) continue;
    const k = 'oc-' + oid;
    if (!cli[k]) cli[k] = { id: k, nombre: c(r['Nombre de organización']), contacto: '', telefono: '', ubicacion: titulo(c(r['Ciudad de la organización'])), orgId: oid, maquinas: [], origen: 'Operations Center', actualizado: ahora, _vistos: {} };
    const serie = c(r['Número de serie']).replace(/^\*+|\*+$/g, ''), alias = c(r['Alías']).replace(/^\*+|\*+$/g, '');
    const clave = (serie || alias || c(r['Modelo'])).toUpperCase(); if (cli[k]._vistos[clave]) continue; cli[k]._vistos[clave] = 1;
    const marca = c(r['Marca']), tipo = c(r['Tipo']);
    cli[k].maquinas.push({ tipo: tipo in tipos ? tipos[tipo] : tipo, marca: marca === 'JOHN DEERE' ? 'John Deere' : titulo(marca), modelo: c(r['Modelo']), anio: c(r['Año']), serieChasis: serie, serieMotor: '', horasMotor: '',
      alias: alias && alias !== serie ? alias : '', conectividad: [c(r['Tipo de conectividad']), c(r['Estado de conexión'])].filter(Boolean).join(' · '), emparejados: (emp[c(r['Número de serie'])] || []).slice(0, 4).join('; ') });
  }
  const clientes = Object.values(cli).map(x => { delete x._vistos; return x; });
  // Conservar contacto, teléfono y horas ya cargados a mano
  const previos = new Map(STORE.todos('clientes').map(x => [x.id, x]));
  clientes.forEach(x => { const p = previos.get(x.id); if (!p) return; ['contacto', 'telefono'].forEach(k => { if (p[k]) x[k] = p[k]; }); (p.maquinas || []).forEach(pm => { const m = x.maquinas.find(m => m.serieChasis && m.serieChasis === pm.serieChasis); if (m) { if (pm.horasMotor) m.horasMotor = pm.horasMotor; if (pm.serieMotor) m.serieMotor = pm.serieMotor; } }); });
  return { app: 'planillas-servicio', version: 1, exportado: ahora, clientes, coordinadores: [], planillas: [], config: [] };
}

$('#bkExp').addEventListener('click', async () => {
  const data = { app: 'planillas-servicio', version: 1, exportado: new Date().toISOString(), clientes: STORE.todos('clientes'), coordinadores: STORE.todos('coordinadores'), planillas: STORE.todos('planillas'), config: STORE.todos('config') };
  await DESCARGAS.save({ filename: 'Copia_Planillas_' + hoy() + '.json', data: new Blob([JSON.stringify(data)], { type: 'application/json' }) });
  ls.set('ultimaCopia', hoy()); $('#bkEstado').textContent = `Copia exportada: ${data.planillas.length} planillas, ${data.clientes.length} clientes.`; revisarCopia();
});
$('#bkImp').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  let data;
  const cab = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  if (cab[0] === 0x50 && cab[1] === 0x4B) {
    // Excel exportado de Operations Center (Configuración → Equipo → Exportar)
    $('#bkEstado').textContent = 'Leyendo el Excel de Operations Center…';
    try { data = await desdeExcelOC(f); } catch (x) { $('#bkEstado').textContent = ''; toast(x && x.msg ? x.msg : 'No pude leer ese Excel.'); return; }
  } else {
    try { data = JSON.parse((await f.text()).replace(/^\uFEFF/, '')); } catch (x) { $('#bkEstado').textContent = '“' + f.name + '” no es una copia de la app ni un Excel de Operations Center.'; toast('Ese archivo no sirve para importar.'); return; }
  }
  if (!data || data.app !== 'planillas-servicio') { toast('El archivo no es una copia de esta app.'); return; }
  let n = 0;
  for (const col of ['clientes', 'coordinadores', 'planillas', 'config']) {
    const actuales = new Map(STORE.todos(col).map(x => [x.id, x]));
    const nuevos = [];
    for (const item of (data[col] || [])) {
      if (!item || !item.id) continue;
      const prev = actuales.get(item.id);
      if (prev && (prev.actualizado || '') >= (item.actualizado || '') && col !== 'config') continue;
      const body = Object.assign({}, item); delete body.id;
      nuevos.push([String(item.id), body]);
    }
    if (nuevos.length) { $('#bkEstado').textContent = 'Importando ' + nuevos.length + ' ' + col + '…'; await STORE.escribirVarios(col, nuevos); n += nuevos.length; }
  }
  $('#bkEstado').textContent = n ? `Importado: ${n} registros nuevos o actualizados.` : 'No había nada nuevo para importar.';
});
function revisarCopia() {
  const ult = ls.get('ultimaCopia'), n = STORE.todos('planillas').length;
  const dias = ult ? (Date.now() - new Date(ult + 'T12:00:00').getTime()) / 864e5 : 999;
  if (n >= 5 && dias > 14) aviso('Hace ' + (ult ? Math.floor(dias) + ' días' : 'mucho') + ' que no exportás una copia de seguridad. Ajustes → Exportar copia.', true);
  else if ($('#aviso').textContent.startsWith('Hace')) $('#aviso').hidden = true;
}

/* ---------- Fondos que van cambiando ---------- */
// Fotos reales. En pantallas horizontales las dos fotos verticales van juntas (de a 2);
// en el celu (vertical) cada una ocupa toda la pantalla.
const FOTOS_HORIZ = ['pareja-cosecha-siembra', 'cosechadora-atardecer', 'tractor-sembradora', 'display-cosecha', 'siembra-camioneta', 'cabina-pulverizadora', 'tractor-camioneta', 'taller'];
const FOTOS_VERT = ['m-cosechadora-tolva', 'm-tractor-7230j', 'cosechadora-atardecer', 'tractor-sembradora', 'display-cosecha', 'siembra-camioneta', 'cabina-pulverizadora', 'tractor-camioneta', 'taller'];
const mqVertical = matchMedia('(orientation: portrait)');
const listaFondos = () => (mqVertical.matches ? FOTOS_VERT : FOTOS_HORIZ).map(n => 'img/fondos/' + n + '.jpg');
let iFondo = Math.floor(Math.random() * 8), capa = 0, tFondo = null;
function cambiarFondo() {
  const lista = listaFondos(), capas = [$('#fondoA'), $('#fondoB')];
  iFondo = (iFondo + 1) % lista.length;
  const url = lista[iFondo], img = new Image();
  const mostrar = () => {
    capa = 1 - capa;
    const nueva = capas[capa], vieja = capas[1 - capa];
    nueva.style.backgroundImage = `url(${url})`;
    nueva.classList.remove('on'); void nueva.offsetWidth; nueva.classList.add('on'); vieja.classList.remove('on');
    new Image().src = lista[(iFondo + 1) % lista.length];
  };
  img.onload = mostrar; img.onerror = mostrar; img.src = url;
  clearTimeout(tFondo); tFondo = setTimeout(cambiarFondo, 15000);
}
try { mqVertical.addEventListener('change', cambiarFondo); } catch (x) {}

/* ---------- Instalar ---------- */
let promptInstalar = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptInstalar = e; $('#btnInstalar').hidden = false; });
$('#btnInstalar').addEventListener('click', async () => { if (!promptInstalar) return; promptInstalar.prompt(); await promptInstalar.userChoice.catch(() => {}); promptInstalar = null; $('#btnInstalar').hidden = true; });
window.addEventListener('appinstalled', () => { $('#btnInstalar').hidden = true; toast('App instalada.'); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('service-worker.js').catch(() => {});

/* ---------- Arranque ---------- */
$('#version').textContent = 'AG SERVICE REMOTO · versión ' + VERSION + ' · los datos quedan solo en este equipo';
if (DICT) {
  $('#btnMic').hidden = false;
  DICT.onPartial(({ text }) => { $('#parcial').textContent = text; });
  DICT.onFinal(({ text }) => { const t = $('#dictado'); t.value = (t.value ? t.value.replace(/\s*$/, ' ') : '') + text; ed().dictado = t.value; $('#parcial').textContent = ''; guardarBorrador(); });
  DICT.onState(({ state }) => { const on = state === 'listening'; $('#btnMic').classList.toggle('on', on); $('#btnMic').lastElementChild.textContent = on ? 'Detener' : 'Dictar'; if (!on) $('#parcial').textContent = ''; });
}
cambiarFondo();
(async () => {
  await STORE.cargar();
  const refrescar = () => { if (vista === 'historial') renderHistorial(); if (vista === 'clientes') renderClientes(); };
  STORE.sub('clientes', s => { CLIENTES = s.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (a.nombre || '').localeCompare(b.nombre || '')); refrescar(); const dl = $('#dlClientes'); if (dl) dl.innerHTML = CLIENTES.map(c => `<option value="${esc(c.nombre)}">`).join(''); });
  STORE.sub('coordinadores', s => { COORDS = s.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (a.codigo || '').localeCompare(b.codigo || '')); if (vista === 'ajustes') renderAjustes(); });
  STORE.sub('planillas', s => { PLANILLAS = s.docs.map(d => Object.assign({ id: d.id }, d.data())).sort((a, b) => (b.actualizado || '').localeCompare(a.actualizado || '')); refrescar(); });
  STORE.sub('config', s => { const g = s.docs.find(d => d.id === 'general'); const t = g && g.data().tecnicos; if (Array.isArray(t) && t.length) { TECNICOS = t.map(String); renderTecnicos(); if (vista === 'ajustes') $('#tecLista').value = TECNICOS.join('\n'); } });
  renderInfo(); revisarCopia();
})();

renderTecnicos();
ir(['preorden', 'tareas', 'historial', 'clientes', 'ajustes'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'preorden');

function aviso(t, w) { const a = $('#aviso'); a.textContent = t; a.classList.toggle('warn', !!w); a.hidden = false; }

})();
