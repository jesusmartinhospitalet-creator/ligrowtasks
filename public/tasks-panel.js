/* Gestión de tareas (vista Resumen de cada cliente): lista limpia + panel de detalle lateral.
 * Mantiene los datos y funciones de siempre (updateTaskField, toggleChkItem, addChkItem, addLinkItem…)
 * y añade adjuntos reales (PDF / imágenes con vista previa) además de los enlaces. */
(function () {
  'use strict';

  const esc = (s) => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const STATUSES = ['Sin empezar', 'Trabajando', 'Esperando feedback', 'Listo'];
  const PRIOS = ['Alta', 'Media', 'Baja'];
  const MAX_FILE = 1.5 * 1024 * 1024; // el espacio del cliente se sincroniza en una sola petición (límite de Vercel ≈ 4,5 MB)
  const MAX_TOTAL = 3.2 * 1024 * 1024;

  const PATHS = {
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    cal: '<rect x="3" y="4.5" width="18" height="16" rx="2.5"/><path d="M3 9.5h18M8 3v3M16 3v3"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5M3 17.5l9 5 9-5" opacity=".55"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
    clip: '<path d="m21 11-9 9a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.8-2.8l8.3-8.3"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12M9 7V4h6v3"/>',
    more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
    send: '<path d="m4 12 16-8-6 16-2.5-6.5L4 12Z"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>',
    card: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M8 4v16"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5"/>'
  };
  const ico = (n, s) => '<svg class="tkp-i" width="' + (s || 16) + '" height="' + (s || 16) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATHS[n] + '</svg>';

  const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '-');
  const isISO = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const today = () => new Date().toISOString().slice(0, 10);
  const findProj = (pid) => DATA.find((x) => x.id === pid);
  const findTask = (p, code) => (p && p.tasks || []).find((x) => x.code === code || x.id === code);
  const dueLabel = (t) => {
    if (isISO(t.due)) { const d = new Date(t.due + 'T00:00'); return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', ''); }
    return t.due || '';
  };
  const isOverdue = (t) => t.status !== 'Listo' && isISO(t.due) && t.due < today();
  const initial = (n) => String(n || '?').trim().charAt(0).toUpperCase();

  // ── Estado de selección ───────────────────────────────────────────────────────────────────
  function selection(p, tasks) {
    const cur = S.tkSel;
    if (cur && cur.pid === p.id) {
      if (cur.code === null) return null;
      const t = tasks.find((x) => x.code === cur.code || x.id === cur.code);
      if (t) return t;
    }
    // En pantallas estrechas el panel es un cajón que tapa la lista: solo se abre si se pide
    if (window.innerWidth <= 1280) return null;
    return tasks.find((x) => x.status !== 'Listo') || tasks[0] || null;
  }

  // Conserva el scroll de la página y del panel al redibujar
  function keep(fn) {
    const ct = document.querySelector('.ct');
    const side = document.querySelector('.tkp-side');
    const top = ct ? ct.scrollTop : 0;
    const sideTop = side ? side.scrollTop : 0;
    const out = fn();
    const ct2 = document.querySelector('.ct');
    if (ct2) ct2.scrollTop = top;
    const side2 = document.querySelector('.tkp-side');
    if (side2) side2.scrollTop = sideTop;
    return out;
  }
  function refocus(id) {
    setTimeout(() => { const el = document.getElementById(id); if (el) { el.focus(); try { const v = el.value; el.setSelectionRange(v.length, v.length); } catch (e) { /* input sin selección */ } } }, 20);
  }
  const who = () => (S.currentUser && S.currentUser.name ? S.currentUser.name.replace(/\s*\(Admin\)/i, '').trim() : (S.defaultUser || 'Usuario'));

  function owners(p) {
    const set = new Set();
    DATA.filter((x) => x.type === 'cliente').forEach((c) => (c.tasks || []).forEach((t) => t.owner && set.add(t.owner)));
    if (p.responsable) set.add(p.responsable);
    if (S.defaultUser) set.add(S.defaultUser);
    return [...set];
  }

  // ── Recursos: archivos adjuntos y enlaces ───────────────────────────────────────────────────
  function kindOf(f) {
    const h = String(f.href || f.url || '');
    const n = String(f.name || f.label || '').toLowerCase();
    if (/^data:image\//i.test(h) || /\.(png|jpe?g|gif|webp|svg|avif)(\?|#|$)/i.test(h) || /\.(png|jpe?g|gif|webp|svg|avif)$/.test(n)) return 'image';
    if (/^data:application\/pdf/i.test(h) || /\.pdf(\?|#|$)/i.test(h) || /\.pdf$/.test(n)) return 'pdf';
    return 'link';
  }
  const hrefOf = (f) => String(f.href || f.url || '');
  const hasTarget = (f) => { const h = hrefOf(f); return h && h !== '#'; };
  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

  function resourceRow(pid, code, kind, f, idx) {
    const k = kindOf(f);
    const name = f.name || f.label || hrefOf(f) || 'Recurso';
    const h = hrefOf(f);
    const isData = /^data:/i.test(h);
    const thumb = k === 'image' && h && h !== '#' ? '<span class="tkp-th img"><img src="' + esc(h) + '" alt="" loading="lazy"></span>'
      : k === 'pdf' ? '<span class="tkp-th pdf">PDF</span>'
      : '<span class="tkp-th lnk">' + ico(kind === 'files' ? 'file' : 'link', 16) + '</span>';
    const sub = isData ? (f.size ? fmtSize(f.size) : 'Adjunto') : (h && h !== '#' ? h.replace(/^https?:\/\//, '').split('/')[0] : 'Sin enlace');
    const previewable = hasTarget(f) && (k === 'image' || k === 'pdf');
    const main = previewable ? 'tkpPreview(\'' + pid + '\',\'' + code + '\',\'' + kind + '\',' + idx + ')' : (hasTarget(f) ? 'tkpOpen(\'' + pid + '\',\'' + code + '\',\'' + kind + '\',' + idx + ')' : '');
    return '<div class="tkp-res">' +
      '<button type="button" class="tkp-res-main"' + (main ? ' onclick="' + main + '"' : ' disabled') + ' title="' + (previewable ? 'Previsualizar' : 'Abrir') + '">' + thumb +
      '<span class="tkp-res-t"><b>' + esc(name) + '</b><small>' + esc(sub) + '</small></span></button>' +
      '<div class="tkp-res-a">' +
      (previewable ? '<button type="button" class="tkp-ib" title="Previsualizar" onclick="tkpPreview(\'' + pid + '\',\'' + code + '\',\'' + kind + '\',' + idx + ')">' + ico('eye', 15) + '</button>' : '') +
      (hasTarget(f) ? '<button type="button" class="tkp-ib" title="Abrir en una pestaña nueva" onclick="tkpOpen(\'' + pid + '\',\'' + code + '\',\'' + kind + '\',' + idx + ')">' + ico('ext', 15) + '</button>' : '') +
      '<button type="button" class="tkp-ib danger" title="Quitar" onclick="tkpRemoveRes(\'' + pid + '\',\'' + code + '\',\'' + kind + '\',' + idx + ')">' + ico('trash', 15) + '</button>' +
      '</div></div>';
  }

  // ── Panel de detalle ────────────────────────────────────────────────────────────────────────
  function panel(p, t) {
    const pid = esc(p.id), code = esc(t.code || t.id);
    const st = t.status;
    const cl = t.checklist || [];
    const done = cl.filter((c) => c.done).length;
    const pct = cl.length ? Math.round((done / cl.length) * 100) : 0;
    const files = t.files || [];
    const links = t.links || [];
    const resCount = files.length + links.length;
    const comments = t.comments || [];
    const prio = t.priority || t.pri || 'Media';
    const own = owners(p);
    if (t.owner && !own.includes(t.owner)) own.push(t.owner);
    const opt = (v, cur) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>';

    return '' +
      '<div class="tkp-ph">' +
        '<input class="tkp-title-in" value="' + esc(t.title || t.name) + '" aria-label="Título de la tarea" onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'title\',this.value)">' +
        '<button type="button" class="tkp-x" onclick="tkpClose()" title="Cerrar" aria-label="Cerrar">' + ico('x', 18) + '</button>' +
      '</div>' +
      '<div class="tkp-ph2">' +
        '<label class="tkp-pill st-' + slug(st) + '"><i></i>' + esc(st) + '<select onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'status\',this.value)" aria-label="Estado">' + STATUSES.map((v) => opt(v, st)).join('') + '</select></label>' +
        '<span class="tkp-code">' + esc(t.code || '') + '</span>' +
      '</div>' +
      '<div class="tkp-props">' +
        '<div class="tkp-prop">' + ico('layers', 18) + '<div><label>Proyecto</label><input value="' + esc(t.project || '') + '" placeholder="Sin proyecto" onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'project\',this.value)"></div></div>' +
        '<div class="tkp-prop">' + ico('user', 18) + '<div><label>Responsable</label><select onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'owner\',this.value)">' + own.map((v) => opt(v, t.owner)).join('') + '</select></div></div>' +
        '<div class="tkp-prop">' + ico('cal', 18) + '<div><label>Vencimiento</label>' +
          '<input type="date" value="' + (isISO(t.due) ? esc(t.due) : '') + '" onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'due\',this.value)">' +
          (!isISO(t.due) && t.due ? '<small class="tkp-hint">Ahora: ' + esc(t.due) + '</small>' : '') + '</div></div>' +
        '<div class="tkp-prop">' + ico('flag', 18) + '<div><label>Prioridad</label><select class="prio-' + slug(prio) + '" onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'priority\',this.value)">' + PRIOS.map((v) => opt(v, prio)).join('') + '</select></div></div>' +
      '</div>' +

      '<section class="tkp-sec"><h4>Descripción</h4>' +
        '<textarea class="tkp-desc" rows="3" placeholder="Explica el objetivo y los detalles de esta tarea." onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'description\',this.value)">' + esc(t.description || t.desc || '') + '</textarea></section>' +

      '<section class="tkp-sec"><h4>Checklist' + (cl.length ? '<span class="tkp-n">' + done + ' de ' + cl.length + '</span>' : '') + '</h4>' +
        (cl.length ? '<div class="tkp-bar"><i style="width:' + pct + '%"></i></div>' : '') +
        '<div class="tkp-chk-list">' + cl.map((c, i) =>
          '<div class="tkp-chk' + (c.done ? ' done' : '') + '">' +
            '<button type="button" class="tkp-box' + (c.done ? ' on' : '') + '" onclick="tkpChk(\'' + pid + '\',\'' + code + '\',' + i + ')" aria-label="Marcar">' + (c.done ? ico('check', 13) : '') + '</button>' +
            '<span onclick="tkpChk(\'' + pid + '\',\'' + code + '\',' + i + ')">' + esc(c.text) + '</span>' +
            '<button type="button" class="tkp-ib danger sm" title="Quitar" onclick="tkpDelChk(\'' + pid + '\',\'' + code + '\',' + i + ')">' + ico('x', 13) + '</button>' +
          '</div>').join('') + '</div>' +
        '<div class="tkp-add"><input id="chk-in-' + code + '" placeholder="Añadir elemento…" onkeydown="if(event.key===\'Enter\'){tkpAddChk(\'' + pid + '\',\'' + code + '\')}"><button type="button" class="tkp-ib solid" onclick="tkpAddChk(\'' + pid + '\',\'' + code + '\')" title="Añadir">' + ico('plus', 16) + '</button></div>' +
      '</section>' +

      '<section class="tkp-sec"><h4>Recursos' + (resCount ? '<span class="tkp-n">' + resCount + '</span>' : '') + '</h4>' +
        (resCount ? '<div class="tkp-res-list">' + files.map((f, i) => resourceRow(p.id, t.code || t.id, 'files', f, i)).join('') + links.map((l, i) => resourceRow(p.id, t.code || t.id, 'links', l, i)).join('') + '</div>'
                  : '<div class="tkp-empty">Aún no hay enlaces ni archivos en esta tarea.</div>') +
        '<div class="tkp-res-add">' +
          '<label class="tkp-btn" title="PDF o imágenes (máx. 1,5 MB cada uno); si pesa más, añádelo como enlace de Drive">' + ico('clip', 15) + 'Adjuntar archivo<input type="file" multiple accept="application/pdf,image/*,.pdf" hidden onchange="tkpAttach(\'' + pid + '\',\'' + code + '\',this)"></label>' +
          '<button type="button" class="tkp-btn" onclick="tkpToggleLink()">' + ico('link', 15) + 'Añadir enlace</button>' +
        '</div>' +
        '<div class="tkp-link-form' + (S.tkLinkOpen ? ' open' : '') + '" id="tkp-link-form">' +
          '<input id="lnk-n-' + code + '" placeholder="Nombre (opcional)">' +
          '<input id="lnk-h-' + code + '" placeholder="https://… (Drive, Figma, web, imagen o PDF)" onkeydown="if(event.key===\'Enter\'){tkpAddLink(\'' + pid + '\',\'' + code + '\')}">' +
          '<button type="button" class="tkp-btn pri" onclick="tkpAddLink(\'' + pid + '\',\'' + code + '\')">Guardar enlace</button>' +
        '</div>' +
      '</section>' +

      '<section class="tkp-sec"><h4>Comentarios' + (comments.length ? '<span class="tkp-n">' + comments.length + '</span>' : '') + '</h4>' +
        (comments.length ? '<div class="tkp-cm-list">' + comments.map((c) => '<div class="tkp-cm"><span class="tkp-av sm">' + esc(initial(c.author)) + '</span><div><b>' + esc(c.author || '') + '</b><small>' + esc(c.date || '') + '</small><p>' + esc(c.text) + '</p></div></div>').join('') + '</div>' : '') +
      '</section>' +
      '<div class="tkp-cm-in">' + ico('chat', 17) + '<input id="tkp-cm-in" placeholder="Escribe un comentario…" onkeydown="if(event.key===\'Enter\'){tkpComment(\'' + pid + '\',\'' + code + '\')}"><button type="button" class="tkp-ib solid" onclick="tkpComment(\'' + pid + '\',\'' + code + '\')" title="Enviar">' + ico('send', 15) + '</button></div>';
  }

  // ── Lista ───────────────────────────────────────────────────────────────────────────────────
  function row(p, t, selId) {
    const pid = esc(p.id), code = esc(t.code || t.id);
    const done = t.status === 'Listo';
    const cl = t.checklist || [];
    const clDone = cl.filter((c) => c.done).length;
    const nres = (t.files || []).length + (t.links || []).length;
    const meta = [];
    if (cl.length) meta.push('<span title="Checklist">' + clDone + '/' + cl.length + '</span>');
    if (nres) meta.push('<span title="Recursos">' + ico('clip', 11) + nres + '</span>');
    if ((t.comments || []).length) meta.push('<span title="Comentarios">' + ico('chat', 11) + t.comments.length + '</span>');
    return '<div class="tkp-row' + (selId === (t.code || t.id) ? ' sel' : '') + (done ? ' done' : '') + '" onclick="tkpSelect(\'' + pid + '\',\'' + code + '\')">' +
      '<button type="button" class="tkp-box lg' + (done ? ' on' : '') + '" onclick="event.stopPropagation();tkpToggleDone(\'' + pid + '\',\'' + code + '\')" title="' + (done ? 'Reabrir tarea' : 'Marcar como completada') + '" aria-label="Completar">' + (done ? ico('check', 14) : '') + '</button>' +
      '<div class="tkp-name"><span class="tkp-name-t" title="' + esc(t.title || t.name) + '">' + esc(t.title || t.name) + '</span>' + (meta.length ? '<span class="tkp-meta">' + meta.join('') + '</span>' : '') + '</div>' +
      '<div class="tkp-own"><span class="tkp-av">' + esc(initial(t.owner)) + '</span><span>' + esc(t.owner || '') + '</span></div>' +
      '<div class="tkp-due' + (isOverdue(t) ? ' late' : '') + '">' + ico('cal', 14) + '<span>' + esc(dueLabel(t) || '—') + '</span></div>' +
      '<div class="tkp-stc" onclick="event.stopPropagation()"><label class="tkp-pill st-' + slug(t.status) + '"><i></i>' + esc(t.status) + '<select onchange="tkpSet(\'' + pid + '\',\'' + code + '\',\'status\',this.value)" aria-label="Estado">' + STATUSES.map((v) => '<option' + (v === t.status ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label></div>' +
      '<div class="tkp-more-w" onclick="event.stopPropagation()"><button type="button" class="tkp-ib" onclick="tkpMenu(event)" title="Más acciones" aria-label="Más acciones">' + ico('more', 17) + '</button>' +
        '<div class="tkp-menu"><button type="button" onclick="tkpCard(\'' + pid + '\',\'' + code + '\')">' + ico('card', 15) + 'Abrir como tarjeta</button>' +
        '<button type="button" class="danger" onclick="tkpDelete(\'' + pid + '\',\'' + code + '\')">' + ico('trash', 15) + 'Eliminar tarea</button></div></div>' +
    '</div>';
  }

  window.ligrowTasksView = function (p, docsHtml) {
    const tasks = (p.tasks || []).map((t, i) => normTask(t, i, p));
    const pending = tasks.filter((t) => t.status !== 'Listo');
    const done = tasks.filter((t) => t.status === 'Listo');
    const sel = selection(p, tasks);
    const selId = sel ? (sel.code || sel.id) : null;
    const count = (s) => tasks.filter((t) => t.status === s).length;
    const pills = [['Sin empezar', 'Pendientes'], ['Trabajando', 'En curso'], ['Esperando feedback', 'Esperando cliente']]
      .filter(([s]) => count(s)).map(([s, l]) => '<span class="tkp-cnt st-' + slug(s) + '"><i></i>' + count(s) + ' ' + l + '</span>').join('');

    const card = '<div class="tkp-card">' +
      '<div class="tkp-card-h"><div class="tkp-card-t"><span class="tkp-ci">' + ico('check', 18) + '</span><h3>Tareas</h3>' + pills + '</div>' +
      '<button type="button" class="tkp-new" onclick="openNewTask()">' + ico('plus', 16) + 'Crear tarea</button></div>' +
      (tasks.length ? '<div class="tkp-list"><div class="tkp-head"><span></span><span>Tarea</span><span>Responsable</span><span>Fecha</span><span>Estado</span><span></span></div>' +
        (pending.length ? pending.map((t) => row(p, t, selId)).join('') : '<div class="tkp-empty pad">No hay tareas pendientes. 🎉</div>') + '</div>'
        : '<div class="tkp-empty pad">Este cliente aún no tiene tareas.<br><button type="button" class="tkp-new" style="margin-top:12px" onclick="openNewTask()">' + ico('plus', 16) + 'Crear la primera tarea</button></div>') +
      '</div>';

    const doneBlock = done.length ? '<details class="tkp-done"' + (S.tkDoneOpen ? ' open' : '') + ' ontoggle="S.tkDoneOpen=this.open">' +
      '<summary><span class="tkp-ci ok">' + ico('check', 18) + '</span><b>Completadas</b><span class="tkp-n ok">' + done.length + '</span><span class="tkp-chev">▾</span></summary>' +
      '<div class="tkp-list">' + done.map((t) => row(p, t, selId)).join('') + '</div></details>' : '';

    const side = sel ? '<div class="tkp-backdrop" onclick="tkpClose()"></div><aside class="tkp-side" aria-label="Detalle de la tarea">' + panel(p, sel) + '</aside>' : '';
    return '<div class="tkp' + (sel ? ' has-panel' : '') + '"><div class="tkp-main">' + card + doneBlock + (docsHtml || '') + '</div>' + side + '</div>';
  };

  // ── Acciones ────────────────────────────────────────────────────────────────────────────────
  const act = (pid, code) => { const p = findProj(pid); const t = findTask(p, code); if (t) normTask(t, 0, p); return { p, t }; };
  const after = (details) => { if (details) save(details); };

  window.tkpSelect = function (pid, code) {
    keep(() => { S.tkSel = { pid, code }; S.tkLinkOpen = false; render(); });
  };
  window.tkpClose = function () { keep(() => { S.tkSel = { pid: S.tkSel ? S.tkSel.pid : (S.proj && S.proj.id), code: null }; render(); }); };
  window.tkpSet = function (pid, code, field, val) {
    if (field === 'title' && !String(val).trim()) { keep(render); return; }
    keep(() => updateTaskField(pid, code, field, typeof val === 'string' ? val.trim() : val));
  };
  window.tkpToggleDone = function (pid, code) {
    const { t } = act(pid, code); if (!t) return;
    keep(() => updateTaskField(pid, code, 'status', t.status === 'Listo' ? 'Sin empezar' : 'Listo'));
  };
  window.tkpChk = function (pid, code, i) { keep(() => toggleChkItem(pid, code, i)); };
  window.tkpDelChk = function (pid, code, i) { keep(() => deleteChkItem(pid, code, i)); };
  window.tkpAddChk = function (pid, code) {
    const el = document.getElementById('chk-in-' + code);
    if (!el || !el.value.trim()) return;
    keep(() => addTaskChkItem(pid, code));
    refocus('chk-in-' + code);
  };
  window.tkpToggleLink = function () {
    S.tkLinkOpen = !S.tkLinkOpen;
    const f = document.getElementById('tkp-link-form');
    if (f) { f.classList.toggle('open', S.tkLinkOpen); const i = f.querySelector('input'); if (S.tkLinkOpen && i) i.focus(); }
  };
  window.tkpAddLink = function (pid, code) {
    const h = document.getElementById('lnk-h-' + code);
    let v = h ? h.value.trim() : '';
    if (!v) { if (h) h.focus(); return; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) { v = 'https://' + v; h.value = v; }
    S.tkLinkOpen = false;
    keep(() => addLinkItem(pid, code));
  };

  function dataBytes(p) {
    let n = 0;
    (p.tasks || []).forEach((t) => (t.files || []).forEach((f) => { if (/^data:/i.test(f.href || '')) n += f.href.length * 0.75; }));
    (p.docs || []).forEach((d) => { if (/^data:/i.test(d.href || '')) n += d.href.length * 0.75; });
    return n;
  }
  const readData = (file) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(r.error); r.readAsDataURL(file); });

  window.tkpAttach = async function (pid, code, input) {
    const files = Array.from(input.files || []);
    input.value = '';
    const { p, t } = act(pid, code);
    if (!t || !files.length) return;
    const added = [], skipped = [];
    let used = dataBytes(p);
    for (const f of files) {
      const okType = /^image\//.test(f.type) || f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
      if (!okType) { skipped.push(f.name + ' (solo PDF o imágenes; para otros formatos usa un enlace)'); continue; }
      if (f.size > MAX_FILE) { skipped.push(f.name + ' (' + fmtSize(f.size) + ' > 1,5 MB; añádelo como enlace de Drive)'); continue; }
      if (used + f.size > MAX_TOTAL) { skipped.push(f.name + ' (este cliente ya acumula muchos adjuntos; usa enlaces)'); continue; }
      try {
        const data = await readData(f);
        t.files.push({ id: 'f_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7), name: f.name, href: data, type: 'file', mime: f.type || 'application/pdf', size: f.size, createdAt: new Date().toISOString() });
        used += f.size; added.push(f.name);
      } catch (e) { skipped.push(f.name + ' (no se pudo leer)'); }
    }
    if (added.length) {
      keep(() => { save({ action: 'Archivo adjunto', summary: who() + ' adjuntó ' + added.join(', ') + ' a ' + (t.code || '') + '', taskCode: t.code, taskName: t.name || t.title, status: t.status }); render(); });
    }
    if (skipped.length) alert('No se han adjuntado:\n• ' + skipped.join('\n• '));
  };

  const resOf = (pid, code, kind, idx) => { const { t } = act(pid, code); return t && t[kind] ? t[kind][idx] : null; };
  window.tkpPreview = function (pid, code, kind, idx) {
    const f = resOf(pid, code, kind, idx); if (!f) return;
    const k = kindOf(f);
    openDocViewer(f.name || f.label || 'Documento', hrefOf(f), k === 'image' ? 'image' : 'pdf', '');
  };
  window.tkpOpen = function (pid, code, kind, idx) {
    const f = resOf(pid, code, kind, idx); if (!f) return;
    const h = hrefOf(f);
    if (/^data:/i.test(h) && typeof ligrowOpenData === 'function') return ligrowOpenData(h);
    window.open(h, '_blank', 'noopener');
  };
  window.tkpRemoveRes = function (pid, code, kind, idx) {
    const f = resOf(pid, code, kind, idx); if (!f) return;
    if (!confirm('¿Quitar «' + (f.name || f.label || 'este recurso') + '» de la tarea?')) return;
    keep(() => (kind === 'files' ? deleteFileItem(pid, code, idx) : deleteLinkItem(pid, code, idx)));
  };
  window.tkpComment = function (pid, code) {
    const el = document.getElementById('tkp-cm-in');
    const txt = el ? el.value.trim() : '';
    if (!txt) return;
    const { t } = act(pid, code); if (!t) return;
    const now = new Date();
    t.comments.push({ author: S.defaultUser || who(), text: txt, date: 'Hoy a las ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0') });
    keep(() => { save({ action: 'Comentario', summary: who() + ' comentó en ' + (t.code || ''), taskCode: t.code, taskName: t.name || t.title, status: t.status }); render(); });
    refocus('tkp-cm-in');
  };
  window.tkpMenu = function (ev) {
    ev.stopPropagation();
    const m = ev.currentTarget.parentElement.querySelector('.tkp-menu');
    const open = m.classList.contains('open');
    document.querySelectorAll('.tkp-menu.open').forEach((x) => x.classList.remove('open'));
    if (!open) m.classList.add('open');
  };
  document.addEventListener('click', () => document.querySelectorAll('.tkp-menu.open').forEach((x) => x.classList.remove('open')));
  window.tkpCard = function (pid, code) { openTaskDetail(pid, code); };
  window.tkpDelete = function (pid, code) {
    const { t } = act(pid, code);
    if (!t || !confirm('¿Eliminar la tarea «' + (t.title || t.name) + '»? No se puede deshacer.')) return;
    if (S.tkSel && S.tkSel.code === code) S.tkSel = null;
    keep(() => deleteTask(pid, code));
  };

  // Abre un archivo guardado como data: URL (los navegadores bloquean abrirlos directamente)
  window.ligrowOpenData = function (dataUrl) {
    try {
      const [head, body] = dataUrl.split(',');
      const mime = (head.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
      const bin = atob(body);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      window.open(URL.createObjectURL(new Blob([arr], { type: mime })), '_blank', 'noopener');
    } catch (e) { alert('No se pudo abrir el archivo.'); }
  };

  // El primer dibujado ocurre antes de cargar este archivo: se repite para que ya salga el diseño nuevo
  try { if (typeof render === 'function' && S && S.proj && S.proj.type === 'cliente') render(); } catch (e) { /* nada que redibujar todavía */ }
})();
