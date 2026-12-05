/* Planillas de Servicio — app independiente (PWA). Datos locales, IA con clave propia. */
(function () {
'use strict';
const VERSION = '1.2.0';

const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hoy = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
const ls = { get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } }, set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} } };
const toast = t => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => el.hidden = true, 3200); };
const confirmar = (titulo, texto) => new Promise(res => { $('#cfT').textContent = titulo; $('#cfX').textContent = texto; $('#mConf').hidden = false; $('#cfSi').onclick = () => { $('#mConf').hidden = true; res(true); }; $('#cfNo').onclick = () => { $('#mConf').hidden = true; res(false); }; });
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

/* ---------- IA: API de Anthropic con la clave del usuario ---------- */
const MODELO_DEF = 'claude-sonnet-5-5';
function parseJSON(t) {
  try { return JSON.parse(t); } catch (e) {}
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/); if (m) { try { return JSON.parse(m[1]); } catch (e) {} }
  const ia = [t.indexOf('{'), t.indexOf('[')].filter(i => i >= 0), a = ia.length ? Math.min(...ia) : -1, b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
  throw { code: 'invalid_json' };
}
const IA = {
  async json(input, opts) {
    opts = opts || {};
    const key = (ls.get('apiKey') || '').trim();
    if (!key) throw { code: 'sin_clave' };
    if (!navigator.onLine) throw { code: 'sin_red' };
    let r;
    try {
      r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: opts.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: ls.get('apiModelo') || MODELO_DEF, max_tokens: opts.max || 4096, messages: [{ role: 'user', content: input + '\n\nRespondé únicamente con el JSON pedido, sin texto antes ni después.' }] })
      });
    } catch (e) { if (e && e.name === 'AbortError') throw { code: 'cancelled' }; throw { code: 'sin_red' }; }
    if (r.status === 401 || r.status === 403) throw { code: 'clave_invalida' };
    if (r.status === 429) throw { code: 'rate_limited' };
    if (r.status === 404) throw { code: 'modelo' };
    if (!r.ok) { const t = await r.text().catch(() => ''); if (/credit|balance|billing|spend/i.test(t)) throw { code: 'sin_saldo' }; if (/model/i.test(t)) throw { code: 'modelo' }; throw { code: 'upstream_error' }; }
    const j = await r.json();
    const text = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    return parseJSON(text);
  }
};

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

const DB = STORE.api, SAMPLE = IA, DOWN = DESCARGAS, DICT = DICTADO;
let CLIENTES = [], COORDS = [], PLANILLAS = [], TECNICOS = ['Pablo Ortiz', 'Mauricio Tomas'];
let tecnico = ls.get('tecnico') || 'Pablo Ortiz';
let vista = 'preorden';
const NOMBRE = { preorden: 'Pre Orden de Reparación', tareas: 'Descripción de Tareas' };

/* ---------- Esquemas ---------- */
const SINO = ['SI', 'NO'];
const ESQ = {
  preorden: [
    { t: 'Datos del cliente', f: [
      { k: 'razonSocial', l: 'Razón social', cli: 1, req: 1 }, { k: 'contacto', l: 'Contacto' }, { k: 'telefono', l: 'Teléfono' },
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
      { k: 'ubicacion', l: '¿Dónde se encuentra?' }, { k: 'electricidad', l: '¿Tiene electricidad o instalaciones?' } ] },
    { t: 'Posventa proactiva', f: [
      { k: 'monitoreo', l: '¿Tiene paquete de monitoreo?', type: 'seg', ops: SINO }, { k: 'ultimoService', l: '¿Se le realizó el último service?' },
      { k: 'componentesActualizados', l: '¿Se actualizaron componentes últimamente?', type: 'seg', ops: SINO },
      { k: 'otraMaquinaJD', l: '¿Tiene otra máquina JD en el lugar?' },
      { k: 'mantenimientos', l: 'Mantenimientos preventivos recomendados', type: 'area', full: 1, sug: 1 } ] },
    { t: 'Página 2 · A completar por Servicio Técnico', f: [
      { k: 'trabajos', l: 'Trabajos a presupuestar', type: 'area', full: 1 }, { k: 'tecnicoTrabajo', l: 'Técnico' },
      { k: 'horasPresupuesto', l: 'Horas totales a presupuestar' }, { k: 'repuestos', l: 'Repuestos a presupuestar', type: 'rep', full: 1, h: 'La disponibilidad por sucursal la completa el técnico que va.' } ] }
  ],
  tareas: [
    { t: 'Encabezado', f: [
      { k: 'cliente', l: 'Cliente', cli: 1, req: 1 }, { k: 'tipoMaquina', l: 'Tipo de máquina', list: 'tiposMaq', req: 1 },
      { k: 'modelo', l: 'Modelo', req: 1 }, { k: 'anio', l: 'Año' }, { k: 'serieChasis', l: 'N° serie chasis', req: 1 }, { k: 'serieMotor', l: 'N° serie motor' },
      { k: 'horasMotor', l: 'Horas de motor' }, { k: 'horasTrilla', l: 'Horas de trilla', h: 'Solo cosechadoras' },
      { k: 'fechaIngreso', l: 'Fecha de ingreso', type: 'date', req: 1 }, { k: 'fechaSalida', l: 'Fecha de salida', type: 'date', req: 1 },
      { k: 'tecnico', l: 'Nombre técnico' }, { k: 'nroOS', l: 'N° OS', h: 'Se completa cuando el sistema lo asigna' } ] },
    { t: 'Diagnóstico', f: [{ k: 'diagnostico', l: '', type: 'rows', full: 1, h: 'Opcional: solo si hubo diagnóstico.' }] },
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
  else inner = `<input id="f_${f.k}" data-k="${f.k}" type="${f.type === 'date' ? 'date' : 'text'}" value="${esc(v)}" ${f.cli ? 'list="dlClientes" autocomplete="off"' : ''} ${f.list ? `list="${f.list}"` : ''}>`;
  let extra = '';
  if (f.cli) extra = `<div class="chips" id="maqChips"></div>`;
  if (f.sug) extra = `<div class="bar"><button class="btn sm" type="button" id="btnMant">Sugerir según modelo y horas</button></div><div class="sugs" id="mantSug"></div>`;
  return `<div class="f${f.full ? ' full' : ''}${falta}" data-c="${f.k}">${lab}${inner}${hint}${extra}</div>`;
}
const esVacio = v => v == null || (Array.isArray(v) ? !v.some(r => r && String(r.texto || r.codigo || '').trim()) : String(v).trim() === '');

function renderForm() {
  const e = ed();
  $('#edTitulo').textContent = (e.id ? 'Editando: ' : 'Nueva ') + (vista === 'preorden' ? 'pre-orden de reparación' : 'descripción de tareas');
  $('#edAyuda').textContent = 'Te voy preguntando de a un dato. También podés contarme todo de una vez.';
  $('#btnPulir').hidden = vista !== 'tareas';
  $('#dictado').value = e.dictado || '';
  $('#formulario').innerHTML = ESQ[vista].map(s => `<div class="card"><h3>${esc(s.t)}</h3><div class="grid">${s.f.map(f => campo(f, e.d)).join('')}</div></div>`).join('')
    + `<datalist id="dlClientes">${CLIENTES.map(c => `<option value="${esc(c.nombre)}">`).join('')}</datalist>`
    + `<datalist id="tiposMaq">${['Tractor', 'Cosechadora', 'Pulverizadora', 'Sembradora', 'Picadora', 'Plataforma'].map(t => `<option value="${t}">`).join('')}</datalist>`;
  document.querySelectorAll('[data-rows]').forEach(renderRows);
  renderMaqChips(); renderMantSug(); renderRevision(); renderInfo(); renderChat();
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
  const c = clientePorNombre(vista === 'preorden' ? ed().d.razonSocial : ed().d.cliente);
  box.innerHTML = c && (c.maquinas || []).length ? `<span class="hint" style="width:100%">Máquinas de ${esc(c.nombre)}:</span>` + c.maquinas.map((m, i) => `<button type="button" class="chip" data-maq="${i}">${esc([m.tipo, m.modelo, m.alias && m.alias !== m.serieChasis ? '“' + m.alias + '”' : '', m.serieChasis].filter(Boolean).join(' · '))}</button>`).join('') : '';
}
function renderMantSug() {
  const box = $('#mantSug'); if (!box) return;
  const e = ed();
  box.innerHTML = (e.mantSug || []).length ? `<p class="hint">Sugerencias para confirmar. Marcá las que van y tocá “Agregar”.</p>` + e.mantSug.map((m, i) => `<label><input type="checkbox" data-ms="${i}"><span>${esc(m)}</span></label>`).join('') + `<div class="bar"><button class="btn sm pri" type="button" id="mantAdd">Agregar marcadas</button><button class="btn sm" type="button" id="mantNo">Descartar</button></div>` : '';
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
  return out;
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
    if (t.dataset.k === 'razonSocial' || t.dataset.k === 'cliente') { autocompletarCliente(t.value); renderMaqChips(); }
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
  if (t.dataset.maq != null) { usarMaquina(+t.dataset.maq); return; }
  if (t.id === 'btnMant') { sugerirMant(); return; }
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

/* ---------- IA ---------- */
function lineaCliente(c) {
  return `${c.nombre} | ${c.contacto || ''} | ${c.telefono || ''} | ${c.ubicacion || ''} | ` + (c.maquinas || []).map(m => [m.tipo, m.marca && m.marca !== 'John Deere' ? m.marca : '', m.modelo, m.anio, 'serie ' + (m.serieChasis || '?'), m.alias ? 'alias "' + m.alias + '"' : '', m.serieMotor ? 'motor ' + m.serieMotor : '', m.horasMotor ? m.horasMotor + ' hs' : '', m.monitoreo ? 'monitoreo ' + m.monitoreo : '', m.conectividad ? '[' + m.conectividad + ']' : '', m.emparejados ? '{' + m.emparejados + '}' : ''].filter(Boolean).join(' ')).join(' ; ');
}
const PALABRAS_VACIAS = new Set('para que con del los las una uno por como esta este hoy ayer cliente maquina tractor cosechadora pulverizadora sembradora hice hizo trabajo remoto servicio hola bueno dale srl sociedad anonima hnos'.split(' '));
function candidatos(texto, max) {
  const e = ed(), actual = clientePorNombre(e.tipo === 'preorden' ? e.d.razonSocial : e.d.cliente);
  const toks = [...new Set(norm(texto).split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !PALABRAS_VACIAS.has(t)))];
  const puntaje = c => {
    if (!toks.length) return 0;
    const nom = norm(c.nombre), resto = norm((c.ubicacion || '') + ' ' + (c.maquinas || []).map(m => [m.alias, m.serieChasis, m.modelo].join(' ')).join(' '));
    let p = 0;
    for (const t of toks) { if (nom.includes(t)) p += t.length >= 5 ? 4 : 2; else if (resto.includes(t)) p += /\d/.test(t) ? 3 : 1; }
    return p;
  };
  const lista = CLIENTES.map(c => [puntaje(c), c]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, max || 25).map(x => x[1]);
  if (actual && !lista.includes(actual)) lista.unshift(actual);
  if (!lista.length) { const rec = [...new Set(PLANILLAS.map(p => p.cliente))].map(n => clientePorNombre(n)).filter(Boolean).slice(0, 8); return rec; }
  return lista;
}
function resumenClientes(texto) {
  const l = candidatos(texto || '');
  return l.map(lineaCliente).join('\n').slice(0, 40000);
}
function prompt(dictado, pulir) {
  const e = ed();
  const comun = `Sos el asistente de ${tecnico}, técnico de soporte remoto de Sala Hnos. (concesionario John Deere y PLA en Argentina). Trabaja con tractores, cosechadoras, pulverizadoras y sembradoras John Deere y PLA, muchas veces en forma remota (Operations Center, JDLink, Service ADVISOR Remote) y a veces sin ninguna aplicación (por ejemplo, calibraciones guiadas por teléfono).
Hoy es ${hoy()}. Las fechas van en formato AAAA-MM-DD.
Planilla: "${NOMBRE[vista]}".
Datos ya cargados (JSON): ${JSON.stringify(e.d)}
Clientes conocidos (nombre | contacto | teléfono | ubicación | máquinas):
${CLIENTES.length ? '(Base de ' + CLIENTES.length + ' clientes; se muestran los que coinciden con lo dictado.)\n' + (resumenClientes(dictado + ' ' + (e.chat || []).slice(-6).map(m => m.t).join(' ')) || '(ninguno coincide con lo dictado: puede ser un cliente nuevo o un nombre mal reconocido; preguntá)') : '(todavía no hay clientes cargados)'}
Sucursales con coordinador: ${COORDS.map(c => c.codigo + ' = ' + c.sucursal).join(', ') || '(sin cargar)'}
${pulir ? 'No hay dictado nuevo: revisá la planilla y mejorá la redacción sin cambiar el contenido.' : 'Dictado del técnico:\n"""' + dictado + '"""'}

Reglas generales:
- No inventes datos. Si algo no se dijo y no está en los clientes conocidos, dejalo "" (o null en las opciones).
- Mantené los datos ya cargados salvo que el dictado los corrija. Devolvé la planilla completa actualizada en "campos".
- Si el cliente coincide con uno conocido, usá su nombre exacto y completá contacto, teléfono, modelo y serie desde ahí cuando se pueda identificar la máquina.
- Español rioplatense, prolijo, con mayúscula inicial y acentos correctos. Modelos John Deere como se escriben (7M 230, S760, R4045, 8R 370).
- "sucursal": código de la sucursal si se menciona o se deduce con seguridad; si no, "".
- "faltantes": datos importantes que faltan (nombres cortos). "sugerencias": hasta 3 mejoras concretas para que la planilla le sirva más al coordinador (sin repetir los faltantes).`;
  if (vista === 'preorden') return comun + `
Reglas de esta planilla:
- "falla": con las mismas palabras del cliente (si es cita textual, entre comillas); solo corregí ortografía y puntuación.
- Preguntas cortas (una línea). maquinaParada, primeraVez, monitoreo, componentesActualizados: "SI", "NO" o null. tipoFalla: "INTERMITENTE", "PERMANENTE" o null.
- "trabajos": qué hay que presupuestar, redacción técnica prolija. "horasPresupuesto": solo número si se dijo.
- "repuestos": solo si se mencionaron, [{cant, codigo, reemplazo}].
- "mantenimientosSugeridos": de 3 a 6 mantenimientos preventivos que convendría recomendar al cliente según modelo y horas de motor (por ejemplo regulación de válvulas, reemplazo de damper, control de reductores, bomba de agua + termostatos, control de hidrostático, cambios de aceite y filtros por intervalo). Cada uno corto. Son sugerencias para que el técnico confirme; NO los pongas en "campos.mantenimientos" salvo que el dictado los pida.
Respondé solo JSON:
{"campos":{"razonSocial":"","contacto":"","telefono":"","horasMotor":"","modelo":"","serie":"","fecha":"","responsable":"","maquinaParada":null,"falla":"","codigoDiagnostico":"","condiciones":"","cultivoTarea":"","tipoFalla":null,"primeraVez":null,"prueba":"","ubicacion":"","electricidad":"","monitoreo":null,"ultimoService":"","componentesActualizados":null,"otraMaquinaJD":"","mantenimientos":"","trabajos":"","tecnicoTrabajo":"","horasPresupuesto":"","repuestos":[]},"sucursal":"","mantenimientosSugeridos":[],"faltantes":[],"sugerencias":[]}`;
  return comun + `
Reglas de esta planilla:
- "tareas": detallado y prolijo, con terminología técnica correcta. El primer renglón es el título del servicio (ej. "Servicio remoto para calibración de apero") con fecha y horas totales (ej. "2 hs"). Los siguientes renglones, uno por paso, sin fecha ni horas, con el resultado entre paréntesis cuando corresponda, ej. "(OK)". Cada renglón de 95 caracteres como máximo. No agregues pasos que no se hicieron; sí podés ordenarlos y precisar términos (configuración, calibración, actualización de software, verificación).
- "diagnostico": solo si se dictó una causa o un diagnóstico; si no, []. Mismo formato de renglones.
- En trabajos remotos, fechaIngreso y fechaSalida son la fecha del trabajo.
- tipoMaquina: Tractor, Cosechadora, Pulverizadora, Sembradora, Picadora o Plataforma. horasTrilla solo en cosechadoras.
- sobrante: "SI", "NO" o null.
- "tecnico": ${tecnico}, salvo que se diga otro.
Respondé solo JSON:
{"campos":{"cliente":"","tipoMaquina":"","modelo":"","anio":"","serieChasis":"","serieMotor":"","horasMotor":"","horasTrilla":"","fechaIngreso":"","fechaSalida":"","tecnico":"","nroOS":"","diagnostico":[{"fecha":"","texto":"","horas":""}],"tareas":[{"fecha":"","texto":"","horas":""}],"sobrante":null},"sucursal":"","faltantes":[],"sugerencias":[]}`;
}
let iaCtl = null;
async function completar(pulir) {
  const dictado = $('#dictado').value.trim();
  if (!pulir && !dictado) { toast('Primero dictá o escribí algo.'); return; }
  if (DICT && $('#btnMic').classList.contains('on')) await DICT.stop().catch(() => {});
  const v = vista, e = ed();
  setIA(true, pulir ? 'Puliendo la redacción…' : 'Completando la planilla…');
  iaCtl = new AbortController();
  try {
    const r = await SAMPLE.json(prompt(dictado, pulir), { signal: iaCtl.signal, cache: false });
    if (!r || typeof r !== 'object' || !r.campos) throw { code: 'invalid_json' };
    aplicar(e, r.campos);
    if (r.sucursal && COORDS.some(c => c.codigo === r.sucursal)) e.sucursal = r.sucursal;
    e.faltantes = Array.isArray(r.faltantes) ? r.faltantes.map(String).slice(0, 8) : [];
    e.sugerencias = Array.isArray(r.sugerencias) ? r.sugerencias.map(String).slice(0, 3) : [];
    if (Array.isArray(r.mantenimientosSugeridos) && r.mantenimientosSugeridos.length) e.mantSug = r.mantenimientosSugeridos.map(String).slice(0, 6);
    e.guardado = false;
    if (vista === v) renderForm();
    guardarBorrador();
    setIA(false, 'Listo. Revisá los datos antes de enviar.');
  } catch (err) { setIA(false, mensajeError(err)); }
}
function aplicar(e, c) {
  Object.keys(c).forEach(k => {
    const v = c[k];
    if (Array.isArray(v)) {
      const lim = v.filter(r => r && typeof r === 'object').map(r => k === 'repuestos' ? { cant: String(r.cant ?? ''), codigo: String(r.codigo ?? ''), reemplazo: String(r.reemplazo ?? '') } : { fecha: String(r.fecha ?? ''), texto: String(r.texto ?? ''), horas: String(r.horas ?? '') }).filter(r => (r.texto || r.codigo || '').trim());
      if (lim.length || k === 'diagnostico') e.d[k] = lim;
    } else if (v != null && String(v).trim() !== '') e.d[k] = String(v);
  });
}
function mensajeError(err) {
  const c = err && err.code;
  if (c === 'cancelled') return 'Cancelado.';
  if (c === 'sin_clave') return 'Falta la clave de API: cargala en Ajustes.';
  if (c === 'clave_invalida') return 'La clave de API no es válida. Revisala en Ajustes.';
  if (c === 'sin_saldo') return 'La cuenta de Anthropic no tiene saldo o llegó al límite de gasto.';
  if (c === 'modelo') return 'El modelo elegido no está disponible. Cambialo en Ajustes.';
  if (c === 'sin_red') return 'Sin internet: la IA necesita conexión. Podés completar a mano.';
  if (c === 'rate_limited') return 'Demasiados pedidos seguidos. Probá en un rato.';
  if (c === 'invalid_json') return 'La respuesta vino mal armada. Probá de nuevo.';
  return 'No se pudo completar. Probá de nuevo.';
}
function setIA(on, txt) { $('#btnIA').disabled = on; $('#btnPulir').disabled = on; $('#estadoIA').textContent = txt || ''; }
$('#btnPulir').addEventListener('click', () => completar(true));
/* ---------- Asistente conversacional ---------- */
const nombreCorto = () => tecnico.split(' ')[0];
function saludo(tipo, d) {
  const cli = d && (tipo === 'preorden' ? d.razonSocial : d.cliente);
  if (cli) return { r: 'ag', t: `Tengo abierta la planilla de ${cli}. ¿Qué querés agregar o cambiar?`, o: [] };
  const recientes = [...new Set(PLANILLAS.map(p => p.cliente).filter(Boolean))].slice(0, 4);
  return {
    r: 'ag',
    t: tipo === 'preorden'
      ? `Hola ${nombreCorto()}. ¿Para qué cliente es la pre-orden?`
      : `Hola ${nombreCorto()}. ¿A qué cliente le hiciste el trabajo?`,
    o: recientes
  };
}
function asegurarChat(e) { if (!Array.isArray(e.chat) || !e.chat.length) e.chat = [saludo(e.tipo, e.d)]; }

function renderChat() {
  const e = ed(); asegurarChat(e);
  const box = $('#chat');
  box.innerHTML = e.chat.map(m => `<div class="msg ${m.r === 'yo' ? 'yo' : 'ag'}">${esc(m.t)}</div>`).join('')
    + (pensando ? '<div class="msg ag pensando"><span></span><span></span><span></span></div>' : '');
  const ult = e.chat[e.chat.length - 1];
  $('#rapidas').innerHTML = !pensando && ult && ult.r === 'ag' && (ult.o || []).length
    ? ult.o.map(o => `<button type="button" class="chip" data-rap="${esc(o)}">${esc(o)}</button>`).join('') : '';
  box.scrollTop = box.scrollHeight;
}
let pensando = false;
$('#rapidas').addEventListener('click', ev => { const b = ev.target.closest('[data-rap]'); if (b) conversar(b.dataset.rap); });

function historial(e) {
  return e.chat.slice(-14).map(m => (m.r === 'yo' ? 'Técnico: ' : 'Asistente: ') + m.t).join('\n');
}
function promptChat(texto) {
  const e = ed();
  let p = prompt(texto, false);
  p = p.replace('Dictado del técnico:\n"""' + texto + '"""', 'Charla hasta ahora:\n' + historial(e) + '\n\nÚltimo mensaje del técnico (lo nuevo):\n"""' + texto + '"""');
  const orden = vista === 'preorden'
    ? 'cliente; máquina (modelo y N° de serie); horas de motor; qué le pasa según el cliente; si la máquina está parada; código de diagnóstico; bajo qué condiciones ocurre y qué tarea hacía; si es intermitente o permanente y si es la primera vez; si se hizo alguna prueba; dónde está la máquina; trabajos a presupuestar y horas estimadas; sucursal a la que va'
    : 'cliente; máquina (tipo, modelo y N° de serie); fecha y horas trabajadas; qué se hizo, paso a paso; causa o diagnóstico, si lo hubo; resultado final de cada verificación; sucursal a la que va';
  const modo = `
Modo conversación:
- Estás completando la planilla charlando con el técnico, que te habla por voz desde el campo o el taller. El dictado puede traer errores de reconocimiento de voz: interpretá con criterio (nombres de clientes, modelos, números de serie).
- Base de clientes: si el cliente coincide con uno conocido (aunque lo nombre distinto o mal dictado), usá su nombre exacto y completá todo lo que haya en la base (contacto, teléfono, ubicación, máquina, serie, horas). Si tiene una sola máquina, asumila y decilo. Si tiene varias, preguntá cuál nombrándolas. Si no está en la base, decí que es un cliente nuevo que se va a guardar y pedí lo que falte.
- "mensaje": tu respuesta, corta (1 a 3 oraciones), en tono de compañero de trabajo. Primero confirmá en pocas palabras lo que cargaste. Después hacé UNA sola pregunta por el próximo dato importante que falte, en este orden: ${orden}. No preguntes lo que ya está cargado. Si ya está todo lo importante, decí que la planilla está lista para revisar y enviar, y ofrecé una mejora concreta si la hay.
- Redacción: lo que el técnico describe de trabajos y diagnósticos pasalo a lenguaje técnico, detallado y prolijo, con la terminología correcta de John Deere (calibración, configuración, actualización de software, verificación funcional, valores, códigos). Nunca inventes pasos, valores ni resultados: si falta un dato técnico que haría la planilla más completa (versión de software, código de falla, valor de calibración, resultado de una prueba), preguntalo.
- "opciones": hasta 4 respuestas rápidas cortas cuando la pregunta sea cerrada (ej. ["SI","NO"], nombres de máquinas o de sucursales); si no, [].`;
  return p.replace('Respondé solo JSON:\n{', modo + '\nRespondé solo JSON:\n{"mensaje":"","opciones":[],');
}

async function conversar(texto) {
  texto = String(texto || '').trim();
  if (!texto || pensando) return;
  if (DICT && $('#btnMic').classList.contains('on')) await DICT.stop().catch(() => {});
  clearTimeout(tAuto);
  const v = vista, e = ed(); asegurarChat(e);
  e.chat.push({ r: 'yo', t: texto });
  e.dictado = ''; $('#dictado').value = ''; $('#parcial').textContent = '';
  pensando = true; renderChat(); setIA(true, '');
  try {
    const r = await SAMPLE.json(promptChat(texto), { cache: false });
    if (!r || typeof r !== 'object' || !r.campos) throw { code: 'invalid_json' };
    aplicar(e, r.campos);
    if (r.sucursal && COORDS.some(c => c.codigo === r.sucursal)) e.sucursal = r.sucursal;
    e.faltantes = Array.isArray(r.faltantes) ? r.faltantes.map(String).slice(0, 8) : [];
    e.sugerencias = Array.isArray(r.sugerencias) ? r.sugerencias.map(String).slice(0, 3) : [];
    if (Array.isArray(r.mantenimientosSugeridos) && r.mantenimientosSugeridos.length) e.mantSug = r.mantenimientosSugeridos.map(String).slice(0, 6);
    const msj = String(r.mensaje || 'Listo, cargado.');
    e.chat.push({ r: 'ag', t: msj, o: Array.isArray(r.opciones) ? r.opciones.map(String).slice(0, 4) : [] });
    e.guardado = false; pensando = false; setIA(false, '');
    if (vista === v) renderForm(); else renderChat();
    guardarBorrador();
    responderEnVoz(msj);
  } catch (err) {
    pensando = false;
    const m = mensajeError(err);
    e.chat.push({ r: 'ag', t: m + (err && err.code === 'sin_clave' ? '' : ' Lo que dijiste quedó en la charla; podés repetirlo o tocar Enviar de nuevo.'), o: [] });
    if (err && err.code !== 'sin_clave') { e.dictado = texto; $('#dictado').value = texto; }
    setIA(false, ''); renderChat(); guardarBorrador();
  }
}

/* Voz del asistente y modo manos libres */
let tAuto = null;
const opt = { voz: ls.get('optVoz') === true, manos: ls.get('optManos') === true };
$('#optVoz').checked = opt.voz; $('#optManos').checked = opt.manos;
$('#optVoz').addEventListener('change', ev => { opt.voz = ev.target.checked; ls.set('optVoz', opt.voz); if (!opt.voz && 'speechSynthesis' in window) speechSynthesis.cancel(); });
$('#optManos').addEventListener('change', ev => {
  opt.manos = ev.target.checked; ls.set('optManos', opt.manos);
  if (opt.manos && !DICT) { toast('Este navegador no tiene dictado por voz. Usá Chrome o Edge.'); ev.target.checked = opt.manos = false; return; }
  if (opt.manos) { toast('Manos libres: hablá y hacé una pausa; se envía solo.'); escuchar(); }
});
if (!('speechSynthesis' in window)) $('#optVoz').closest('label').hidden = true;
if (!DICT) $('#optManos').closest('label').hidden = true;
function vozEs() {
  const vs = speechSynthesis.getVoices();
  return vs.find(v => /es[-_]AR/i.test(v.lang)) || vs.find(v => /es[-_](US|MX|419)/i.test(v.lang)) || vs.find(v => /^es/i.test(v.lang)) || null;
}
function responderEnVoz(t) {
  if (opt.voz && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t); u.lang = 'es-AR'; const v = vozEs(); if (v) u.voice = v; u.rate = 1.05;
    u.onend = u.onerror = () => { if (opt.manos) escuchar(); };
    speechSynthesis.speak(u);
  } else if (opt.manos) escuchar();
}
function escuchar() {
  if (!DICT || $('#btnMic').classList.contains('on') || pensando) return;
  DICT.start().catch(() => {});
}
function programarEnvio() {
  if (!opt.manos) return;
  clearTimeout(tAuto);
  tAuto = setTimeout(() => { const t = $('#dictado').value.trim(); if (t) conversar(t); }, 2300);
}
$('#btnIA').addEventListener('click', () => conversar($('#dictado').value));
$('#dictado').addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); conversar($('#dictado').value); } });

async function sugerirMant() {
  const e = ed(), d = e.d;
  if (!d.modelo) { toast('Cargá el modelo (y si podés, las horas) primero.'); return; }
  const b = $('#btnMant'); b.disabled = true; b.textContent = 'Pensando…';
  try {
    const r = await SAMPLE.json(`Sos técnico de posventa John Deere en Argentina. Para un ${d.modelo} con ${d.horasMotor || 'horas desconocidas'} horas de motor${d.ultimoService ? ' (último service: ' + d.ultimoService + ')' : ''}${d.falla ? ', falla reportada: ' + d.falla : ''}, sugerí de 3 a 6 mantenimientos preventivos que convendría recomendar al cliente en función de las horas de uso (por ejemplo regulación de válvulas, reemplazo de damper, control de reductores, bomba de agua + termostatos, control de hidrostático, cambio de aceites y filtros por intervalo). Cada uno en una frase corta en español rioplatense. Si no conocés el intervalo exacto, no inventes números. Respondé solo un JSON array de strings.`, { cache: false });
    if (Array.isArray(r) && r.length) { e.mantSug = r.map(String).slice(0, 6); renderMantSug(); guardarBorrador(); }
  } catch (err) { toast(mensajeError(err)); }
  b.disabled = false; b.textContent = 'Sugerir según modelo y horas';
}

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
$('#btnPDF').addEventListener('click', async () => { const e = ed(); await guardar(e, true); descargar(e); });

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
  const d = e.d, nombre = (e.tipo === 'preorden' ? d.razonSocial : d.cliente || '').trim(); if (!nombre) return;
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
$('#btnGuardar').addEventListener('click', () => guardar(ed()));
$('#btnNuevo').addEventListener('click', async () => {
  if (!ed().guardado && (ed().dictado || camposFaltantes().length < ESQ[vista].reduce((a, s) => a + s.f.filter(f => f.req).length, 0)) && !(await confirmar('¿Empezar de cero?', 'Hay datos sin guardar en esta planilla. Se van a borrar.'))) return;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  ED[vista] = nuevo(vista); guardarBorrador(); renderForm();
});

/* ---------- Enviar ---------- */
function mensajeWA(e, coord) {
  const d = e.d, hola = 'Hola' + (coord && coord.nombre ? ' ' + coord.nombre.split(' ')[0] : '') + ', ';
  if (e.tipo === 'preorden') return hola + `te paso la Pre Orden de Reparación de ${d.razonSocial || '(cliente)'} – ${[d.modelo, d.serie].filter(Boolean).join(' N° serie ')}${d.horasMotor ? ', ' + d.horasMotor + ' hs de motor' : ''}.\nMáquina parada: ${d.maquinaParada || 'sin dato'}.${d.ubicacion ? '\nUbicación: ' + d.ubicacion + '.' : ''}${d.horasPresupuesto ? '\nHoras a presupuestar: ' + d.horasPresupuesto + '.' : ''}\nTe adjunto el PDF para que coordines técnico y turno.\nGracias, ${d.responsable || tecnico}.`;
  const h = horasTotales(d);
  return hola + `te paso la Descripción de Tareas del servicio${/remot/i.test(JSON.stringify(d.tareas || [])) ? ' remoto' : ''} a ${d.cliente || '(cliente)'} – ${[d.modelo, d.serieChasis].filter(Boolean).join(' N° serie ')}, del ${PDFGEN.fmtFecha(d.fechaIngreso)}${h ? ', ' + String(h).replace('.', ',') + ' hs' : ''}${d.nroOS ? ' (OS ' + d.nroOS + ')' : ''}, para facturar al cliente.\nTe adjunto el PDF.\nGracias, ${d.tecnico || tecnico}.`;
}
function armarEnvio() {
  const e = ed(), c = COORDS.find(x => x.codigo === $('#eSuc').value);
  e.sucursal = $('#eSuc').value;
  $('#eCoord').textContent = c ? `Coordinador: ${c.nombre || 'sin nombre'} · ${c.telefono || 'sin teléfono'}` : COORDS.length ? 'Elegí la sucursal.' : 'Todavía no cargaste coordinadores (pestaña Ajustes).';
  $('#eMsj').value = mensajeWA(e, c);
  actualizarLinkWA();
}
function actualizarLinkWA() {
  const c = COORDS.find(x => x.codigo === $('#eSuc').value), tel = c ? String(c.telefono || '').replace(/\D/g, '') : '';
  const a = $('#eWa'); a.href = 'https://wa.me/' + tel + '?text=' + encodeURIComponent($('#eMsj').value);
  $('#eTel').textContent = tel ? '' : 'Sin número cargado: WhatsApp te va a pedir elegir el chat.';
}
$('#btnEnviar').addEventListener('click', async () => {
  const e = ed(), f = camposFaltantes();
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
$('#eMsj').addEventListener('input', actualizarLinkWA);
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
  $('#apiKey').value = ls.get('apiKey') || ''; $('#apiModelo').value = ls.get('apiModelo') || MODELO_DEF;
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
  const texto = $('#eMsj').value;
  try { await navigator.clipboard.writeText(texto); } catch (x) {}
  try { await navigator.share({ files: [file], text: texto }); toast('Listo. Si lo mandaste, marcala como enviada.'); }
  catch (x) { if (x && x.name !== 'AbortError') toast('No se pudo compartir. Probá con Descargar PDF.'); }
});

/* ---------- Ajustes: IA ---------- */
$('#apiVer').addEventListener('click', () => { const i = $('#apiKey'); i.type = i.type === 'password' ? 'text' : 'password'; $('#apiVer').textContent = i.type === 'password' ? 'Ver' : 'Ocultar'; });
$('#apiSave').addEventListener('click', () => { ls.set('apiKey', $('#apiKey').value.trim()); ls.set('apiModelo', $('#apiModelo').value.trim() || MODELO_DEF); $('#apiEstado').textContent = 'Guardado en este equipo.'; actualizarIA(); });
$('#apiTest').addEventListener('click', async () => {
  ls.set('apiKey', $('#apiKey').value.trim()); ls.set('apiModelo', $('#apiModelo').value.trim() || MODELO_DEF); actualizarIA();
  $('#apiEstado').textContent = 'Probando…';
  try { const r = await IA.json('Respondé exactamente {"ok": true}', { max: 50 }); $('#apiEstado').textContent = r && r.ok ? 'Conexión OK. La IA está lista.' : 'Respondió, pero raro. Probá igual.'; }
  catch (e) { $('#apiEstado').textContent = mensajeError(e); }
});
function actualizarIA() {
  const hay = !!(ls.get('apiKey') || '').trim();
  $('#estadoIA').textContent = hay ? '' : 'Para autocompletar, cargá la clave de API en Ajustes. Mientras, podés completar a mano.';
}

/* ---------- Copia de seguridad ---------- */
$('#bkExp').addEventListener('click', async () => {
  const data = { app: 'planillas-servicio', version: 1, exportado: new Date().toISOString(), clientes: STORE.todos('clientes'), coordinadores: STORE.todos('coordinadores'), planillas: STORE.todos('planillas'), config: STORE.todos('config') };
  await DESCARGAS.save({ filename: 'Copia_Planillas_' + hoy() + '.json', data: new Blob([JSON.stringify(data)], { type: 'application/json' }) });
  ls.set('ultimaCopia', hoy()); $('#bkEstado').textContent = `Copia exportada: ${data.planillas.length} planillas, ${data.clientes.length} clientes.`; revisarCopia();
});
$('#bkImp').addEventListener('change', async ev => {
  const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  let data; try { data = JSON.parse(await f.text()); } catch (x) { toast('El archivo no es una copia válida.'); return; }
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
const FONDOS = ['img/fondo-tractor.jpg', 'img/fondo-pulverizadora.jpg', 'img/fondo-cosechadora.jpg', 'img/fondo-lote.jpg'];
let iFondo = Math.floor(Math.random() * FONDOS.length), capa = 0, tFondo = null;
function cambiarFondo() {
  const capas = [$('#fondoA'), $('#fondoB')];
  iFondo = (iFondo + 1) % FONDOS.length; capa = 1 - capa;
  const nueva = capas[capa], vieja = capas[1 - capa];
  nueva.style.backgroundImage = `url(${FONDOS[iFondo]})`;
  nueva.classList.remove('on'); void nueva.offsetWidth; nueva.classList.add('on'); vieja.classList.remove('on');
  clearTimeout(tFondo); tFondo = setTimeout(cambiarFondo, 30000);
}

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
  DICT.onPartial(({ text }) => { $('#parcial').textContent = text; if (text) clearTimeout(tAuto); });
  DICT.onFinal(({ text }) => { const t = $('#dictado'); t.value = (t.value ? t.value.replace(/\s*$/, ' ') : '') + text; ed().dictado = t.value; $('#parcial').textContent = ''; guardarBorrador(); programarEnvio(); });
  DICT.onState(({ state }) => { const on = state === 'listening'; $('#btnMic').classList.toggle('on', on); $('#btnMic').lastElementChild.textContent = on ? 'Detener' : 'Dictar'; if (!on) $('#parcial').textContent = ''; });
}
actualizarIA();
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
