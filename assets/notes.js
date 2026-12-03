/* Tablero personal. El orden de las notas dentro de cada columna se guarda en el documento de la cuenta. */
(() => {
  'use strict';
  const {esc, icon} = window.JUI;
  const model = window.JModel;
  const lanes = model.noteLanes;
  const limits = model.noteLimits;
  const gripIcon = '<svg aria-hidden="true" focusable="false" viewBox="0 0 16 20" width="16" height="20" fill="currentColor">' +
    '<circle cx="5" cy="4" r="1.6"/><circle cx="11" cy="4" r="1.6"/><circle cx="5" cy="10" r="1.6"/>' +
    '<circle cx="11" cy="10" r="1.6"/><circle cx="5" cy="16" r="1.6"/><circle cx="11" cy="16" r="1.6"/></svg>';
  const laneHints = {
    inbox:'Ideas y recordatorios nuevos',
    followup:'Asuntos que necesitas retomar',
    waiting:'Respuestas o insumos pendientes',
    resolved:'Asuntos que ya atendiste'
  };
  let stopWatching = () => {};

  function labelTeams(root) {
    const labels = root.querySelectorAll('[data-jn-team]');
    if (!labels.length || !window.JCollab) return;
    window.JCollab.loadIndex().then(index => {
      if (!root.isConnected) return;
      const names = new Map(index.teams.map(team => [team.id,team.name]));
      for (const label of labels) label.textContent = names.get(label.dataset.jnTeam) || 'Equipo anterior';
    }).catch(() => {});
  }

  // Un compañero puede mover la tarjeta mientras el tablero del autor está abierto.
  // refreshPersonal compara la revisión de la agenda y conserva los borradores abiertos.
  function watchShared(view, ctx) {
    stopWatching();
    if (!ctx.refreshPersonal || !ctx.state.notes?.some(note => note.share)) return;
    const refresh = () => {
      if (!view.isConnected) { cleanup(); return; }
      if (!document.hidden && !document.querySelector('dialog[open], .jn-dragging')) {
        ctx.refreshPersonal().catch(() => {});
      }
    };
    const timer = setInterval(refresh,30000);
    function cleanup() {
      clearInterval(timer);
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',refresh);
    }
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    stopWatching = cleanup;
    refresh();
  }

  function requireNote(state, id) {
    const note = (state.notes || []).find(item => item.id === id);
    if (!note) throw new Error('La nota ya no está disponible.');
    return note;
  }

  function placeNote(state, id, lane, beforeId) {
    const note = requireNote(state, id);
    const others = state.notes.filter(item => item.id !== id);
    const insertAt = beforeId ? others.findIndex(item => item.id === beforeId && item.lane === lane) : -1;
    if (beforeId && insertAt < 0) throw new Error('La posición elegida cambió. Vuelve a mover la nota.');
    note.lane = lane;
    others.splice(insertAt < 0 ? others.length : insertAt, 0, note);
    state.notes = others;
  }

  function laneOptions(selected) {
    return Object.entries(lanes).map(([id, label]) =>
      '<option value="' + id + '"' + (selected === id ? ' selected' : '') + '>' + label + '</option>'
    ).join('');
  }

  function focusNote(id) {
    const board = document.querySelector('.jn-view');
    if (!board) return;
    const title = Array.from(board.querySelectorAll('[data-jn-open]')).find(button => button.dataset.jnOpen === id);
    (title || board.querySelector('[data-jn-add]'))?.focus();
  }

  let dialogNumber=0;
  function createDialog(title, content, actions, ctx, returnId, readOnly=false) {
    const dialog = document.createElement('dialog');
    dialog.className = 'jn-dialog';
    dialog.setAttribute(readOnly ? 'data-record-detail' : 'data-edit-dialog','');
    const titleId='jn-dialog-title-'+(++dialogNumber);
    dialog.setAttribute('aria-labelledby', titleId);
    dialog.innerHTML = '<form><header><h2 id="'+titleId+'">' + esc(title) + '</h2>' +
      '<button class="icon-btn" type="button" data-close aria-label="Cerrar">' + icon('x',18) + '</button></header>' +
      '<div class="jn-fields">' + content + '</div>' + (actions ? '<footer>' + actions + '</footer>' : '') + '</form>';
    const form = dialog.querySelector('form');
    let busy = false;
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => { dialog.remove(); focusNote(returnId); }, {once:true});
    dialog.querySelectorAll('[data-close]').forEach(button => {
      button.onclick = () => { if (!busy) dialog.close(); };
    });
    async function commit(change, check, write) {
      if (busy || ctx.canEdit?.() === false) return;
      busy = true;
      form.inert = true;
      form.setAttribute('aria-busy','true');
      try {
        if (check) await check();
        if (await (write ? write() : ctx.mutate(change))) dialog.close();
      } catch (error) {
        ctx.toast(error.message || 'No se pudo guardar la nota.');
      } finally {
        busy = false;
        form.inert = false;
        form.removeAttribute('aria-busy');
      }
    }
    ctx.tagDialog?.(dialog);
    document.body.append(dialog);
    dialog.showModal();
    return {dialog, form, commit};
  }

  function open(id, ctx, initialLane = 'inbox') {
    const note = id && (ctx.state.notes || []).find(item => item.id === id);
    if (id && !note) { ctx.toast('La nota ya no está disponible.'); return; }
    if (ctx.canEdit?.() === false) {
      if (!note) return;
      const fields = [['Columna',lanes[note.lane]],['Tema',note.topic],
        ['Fecha de revisión',note.reviewDate && model.formatDate(note.reviewDate,{day:'numeric',month:'long',year:'numeric'})]];
      const details = '<dl class="record-fields">' + fields.filter(([,value])=>value).map(([label,value])=>
        '<div><dt>' + label + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>' +
        (note.body ? '<p class="record-description">' + esc(note.body) + '</p>' : '');
      const visibility = note.share ? '<p class="jn-read-team">Equipo asociado · <strong data-jn-team="' +
        esc(note.share.teamId) + '">Equipo</strong></p>' : '';
      const detail = createDialog(note.title,details+visibility,'',ctx,id,true);
      labelTeams(detail.dialog);
      return;
    }
    const noteId = id || model.id();
    const knownTopics = new Set((ctx.state.notes || []).map(item => item.topic).filter(Boolean));
    const topicOptions = [...knownTopics].sort((a,b) => a.localeCompare(b, 'es')).map(topic => '<option value="' + esc(topic) + '"></option>').join('');
    const fields = '<label>Título<input name="title" maxlength="' + limits.title + '" required autocomplete="off" placeholder="Ej. Confirmar el envío del anexo" value="' + esc(note?.title) + '"></label>' +
      '<label>Detalle<textarea name="body" rows="5" maxlength="' + limits.body + '" placeholder="Anota el contexto o lo que necesitas recordar.">' + esc(note?.body) + '</textarea></label>' +
      '<label>Tema <small>(opcional)</small><input name="topic" list="jn-topics" maxlength="' + limits.topic + '" autocomplete="off" placeholder="Ej. IFC, ROF o comité" value="' + esc(note?.topic) + '"></label><datalist id="jn-topics">' + topicOptions + '</datalist>' +
      '<div class="jn-field-row"><label>Columna<select name="lane">' + laneOptions(note?.lane || initialLane) + '</select></label>' +
      '<label>Fecha de revisión <small>(opcional)</small><input type="date" name="reviewDate" value="' + esc(note?.reviewDate) + '"></label></div>' +
      '<div data-share-fields></div>' +
      (note ? '<div class="jn-remove-prompt" hidden><p>¿Eliminar la nota «' + esc(note.title) + '»?</p>' +
        '<button class="btn" type="button" data-keep>Conservar</button> <button class="btn jn-danger" type="button" data-confirm>Eliminar nota</button></div>' : '');
    const actions = (note ? '<button class="jn-delete" type="button" data-remove>' + icon('trash',16) + 'Eliminar</button>' : '') +
      '<button class="btn" type="button" data-close>Cancelar</button><button class="btn primary" type="submit">Guardar nota</button>';
    const {dialog, form, commit} = createDialog(note ? 'Editar nota' : 'Nueva nota', fields, actions, ctx, noteId);
    let share = note?.share || (ctx.noteTeam ? {teamId:ctx.noteTeam.id} : undefined);
    const sharingSession = window.JShareFields?.createSession();
    const host=dialog.querySelector('[data-share-fields]');
    if(ctx.noteTeam) {
      const team=ctx.noteTeam;
      host.className='wshare';
      host.innerHTML='<strong>'+icon('team',14)+' '+esc(team.name)+'</strong><div class="jn-field-row">'+
        '<label>Objetivo del equipo<select data-note-goal><option value="">Sin objetivo</option></select></label>'+
        '<label>Responsable<select data-note-assignee><option value="">Sin asignar</option></select></label></div>';
      const field=(selector,options,key)=>{
        const el=host.querySelector(selector);
        for(const item of options) el.add(new Option(item.name || item.title,item.id));
        el.value=share[key] || '';
        el.onchange=()=>{share={...share}; if(el.value) share[key]=el.value; else delete share[key];};
      };
      field('[data-note-goal]',team.goals,'goalId'); field('[data-note-assignee]',team.members,'assigneeId');
    } else window.JShareFields?.bind(host, {
      kind:'note', sourceId:noteId, share, session:sharingSession, originalTeamId:share?.teamId,
      onChange:value => { share = value; }
    });
    form.onsubmit = event => {
      event.preventDefault();
      const title = form.elements.title;
      title.value = title.value.trim();
      if (!title.reportValidity()) return;
      const data = {title:title.value, body:form.elements.body.value.trim(), topic:form.elements.topic.value.trim(),
        lane:form.elements.lane.value, reviewDate:form.elements.reviewDate.value};
      commit(state => {
        if (note) {
          const current = requireNote(state, id);
          if (current.lane !== data.lane) placeNote(state, id, data.lane, '');
          Object.assign(current, data);
          window.JShareFields?.applyShare(current,share);
        } else {
          if (!state.notes) state.notes = [];
          const created = {id:noteId, ...data};
          window.JShareFields?.applyShare(created,share);
          state.notes.push(created);
        }
      },note && (() => window.JShareFields?.verifyRelease([note],[{id,share}],'note',sharingSession)));
    };
    if (note) {
      const prompt = dialog.querySelector('.jn-remove-prompt');
      const remove = dialog.querySelector('[data-remove]');
      const keep = dialog.querySelector('[data-keep]');
      const submit = form.querySelector('[type=submit]');
      remove.onclick = () => { prompt.hidden = false; remove.hidden = true; submit.disabled = true; keep.focus(); };
      keep.onclick = () => { prompt.hidden = true; remove.hidden = false; submit.disabled = false; remove.focus(); };
      dialog.querySelector('[data-confirm]').onclick = () => commit(state => {
        requireNote(state, id);
        state.notes = state.notes.filter(item => item.id !== id);
      },() => window.JShareFields?.verifyRelease([note],[],'note',sharingSession));
    }
    form.elements.title.focus();
  }

  function openMove(note, ctx) {
    if (ctx.canEdit?.() === false) return;
    const fields = '<p class="jn-move-title">' + esc(note.title) + '</p><label>Columna de destino<select name="lane">' +
      laneOptions(note.lane) + '</select></label><label>Posición<select name="position"></select></label>';
    const {form, dialog, commit} = createDialog('Mover nota', fields,
      '<button class="btn" type="button" data-close>Cancelar</button><button type="submit" class="btn primary">Mover nota</button>', ctx, note.id);
    const lane = form.elements.lane, position = form.elements.position;
    const next = ctx.state.notes.filter(item => item.lane === note.lane);
    const originalNext = next[next.findIndex(item => item.id === note.id) + 1]?.id || '';
    function updatePositions() {
      const options = ctx.state.notes.filter(item => item.lane === lane.value && item.id !== note.id);
      position.innerHTML = options.map(item => '<option value="' + esc(item.id) + '">Antes de «' + esc(item.title) + '»</option>').join('') +
        '<option value="">' + (options.length ? 'Al final de la columna' : 'Primera nota') + '</option>';
      position.value = lane.value === note.lane ? originalNext : '';
    }
    lane.onchange = updatePositions;
    updatePositions();
    form.onsubmit = event => {
      event.preventDefault();
      if (lane.value === note.lane && position.value === originalNext) dialog.close();
      else if (ctx.moveTeamNote) commit(()=>{},undefined,()=>ctx.moveTeamNote(note.id,lane.value,position.value));
      else commit(state => placeNote(state, note.id, lane.value, position.value));
    };
    lane.focus();
  }

  function reviewDate(note, today) {
    if (!note.reviewDate) return '';
    const formatted = model.formatDate(note.reviewDate, {day:'numeric',month:'short',year:'numeric'});
    const pending = note.lane !== 'resolved';
    const due = pending && note.reviewDate < today;
    const now = pending && note.reviewDate === today;
    const label = due ? 'Revisión pendiente · ' + formatted : now ? 'Revisar hoy' : 'Revisión · ' + formatted;
    return '<time class="jn-date' + (due ? ' overdue' : now ? ' today' : '') + '" datetime="' + esc(note.reviewDate) +
      '" title="' + esc(formatted) + '">' + icon('calendar',13) + esc(label) + '</time>';
  }

  function card(note, today, editable, teamBoard) {
    const title = esc(note.title), id = esc(note.id);
    return '<li class="jn-card" data-jn-id="' + id + '"><div class="jn-card-head">' +
      '<h3><button type="button" data-jn-open="' + id + '" title="' + (editable && !teamBoard?'Editar nota':'Ver nota') + '">' + title + '</button></h3>' +
      (teamBoard && editable && note.editable ? '<button type="button" class="icon-btn jn-edit-own" data-jn-edit="'+id+'" title="Editar mi nota" aria-label="Editar '+title+'">'+icon('pencil',14)+'</button>' : '') +
      (editable ? '<button class="jn-grip" type="button" data-jn-move="' + id + '" aria-label="Mover ' + title + '" title="Arrastrar o elegir columna y posición">' + gripIcon + '<span>Mover</span></button>' : '') + '</div>' +
      (note.body ? '<p class="jn-card-body">' + esc(note.body) + '</p>' : '') +
      (note.topic || note.reviewDate || note.share || teamBoard ? '<div class="jn-card-foot">' +
        (teamBoard ? '<span class="jn-topic" title="Autor">'+icon('user',13)+' '+esc(note.authorName)+'</span>'+
          (note.assigneeName ? '<span class="jn-topic">Responsable · '+esc(note.assigneeName)+'</span>' : '') : '')+
        (note.share && !teamBoard ? '<span class="jn-topic" title="Equipo asociado">' + icon('team',13) +
          '<span data-jn-team="' + esc(note.share.teamId) + '">Equipo</span></span>' : '') +
        (note.topic ? '<span class="jn-topic">' + icon('folder',13) + esc(note.topic) + '</span>' : '') + reviewDate(note,today) + '</div>' : '') + '</li>';
  }

  function bindMove(board, ctx) {
    let gesture = null, lane = null, before = null, after = null, frame = 0;
    let suppressClick = false;

    function clearTarget() {
      lane?.classList.remove('jn-target');
      before?.classList.remove('jn-before');
      after?.classList.remove('jn-after');
      lane = before = after = null;
    }

    function locate(x, y) {
      const destination = document.elementFromPoint(x,y)?.closest('[data-jn-lane]');
      if (!destination || !board.contains(destination)) { clearTarget(); return; }
      const others = [...destination.querySelectorAll('[data-jn-id]')].filter(card => card !== gesture.card);
      const next = others.find(card => {
        const rect = card.getBoundingClientRect();
        return y < rect.top + rect.height / 2;
      }) || null;
      const last = next ? null : others.at(-1) || null;
      if (lane === destination && before === next && after === last) return;
      clearTarget();
      lane = destination; before = next; after = last;
      lane.classList.add('jn-target');
      before?.classList.add('jn-before');
      after?.classList.add('jn-after');
    }

    function clearGesture() {
      if (!gesture) return;
      const {card, preview, capture, pointerId} = gesture;
      gesture = null;
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', release);
      document.removeEventListener('pointercancel', cancelPointer);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('blur', clearGesture);
      if (capture.hasPointerCapture?.(pointerId)) capture.releasePointerCapture(pointerId);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      clearTarget();
      preview?.remove();
      card.classList.remove('jn-dragging');
    }

    function scrollAtEdge() {
      frame = 0;
      if (!gesture?.preview || !board.isConnected) { clearGesture(); return; }
      const y = gesture.y;
      const edge = 48, bottom = window.innerHeight - y;
      const speed = y < edge ? -Math.ceil((edge-y)/3) : bottom < edge ? Math.ceil((edge-bottom)/3) : 0;
      if (speed && y >= 0 && y <= window.innerHeight) {
        const original = window.scrollY;
        window.scrollBy({top:speed, behavior:'instant'});
        locate(gesture.x, y);
        if (original !== window.scrollY) frame = requestAnimationFrame(scrollAtEdge);
      }
    }

    function move(event) {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      if (!board.isConnected || ctx.canEdit?.() === false) {clearGesture(); return;}
      const {clientX:x, clientY:y} = event;
      if (!gesture.preview) {
        if (Math.hypot(x-gesture.x, y-gesture.y) < 5) return;
        const preview = document.createElement('div');
        preview.className = 'jn-drag-preview';
        preview.setAttribute('aria-hidden','true');
        preview.textContent = gesture.card.querySelector('[data-jn-open]').textContent;
        document.body.append(preview);
        gesture.preview = preview;
        gesture.card.classList.add('jn-dragging');
        gesture.capture.setPointerCapture?.(event.pointerId);
        suppressClick = true;
      }
      event.preventDefault();
      gesture.x = x; gesture.y = y;
      const left = Math.max(4, Math.min(x + 14, window.innerWidth - gesture.preview.offsetWidth - 4));
      const top = Math.max(4, Math.min(y + 14, window.innerHeight - gesture.preview.offsetHeight - 4));
      gesture.preview.style.transform = 'translate(' + left + 'px,' + top + 'px)';
      locate(x,y);
      if (!frame) frame = requestAnimationFrame(scrollAtEdge);
    }

    async function release(event) {
      if (!gesture || event.pointerId !== gesture.pointerId) return;
      if (!board.isConnected || ctx.canEdit?.() === false) {clearGesture(); return;}
      if (!gesture.preview) { clearGesture(); return; }
      locate(event.clientX,event.clientY);
      const id = gesture.card.dataset.jnId, destination = lane?.dataset.jnLane, beforeId = before?.dataset.jnId || '';
      clearGesture();
      if (!destination) return;
      const siblings = ctx.state.notes.filter(note => note.lane === destination);
      const current = siblings.findIndex(note => note.id === id);
      if (current >= 0 && (siblings[current+1]?.id || '') === beforeId) return;
      if (await (ctx.moveTeamNote ? ctx.moveTeamNote(id,destination,beforeId) : ctx.mutate(state => placeNote(state,id,destination,beforeId)))) focusNote(id);
    }

    function cancelPointer(event) {
      if (gesture?.pointerId === event.pointerId) clearGesture();
    }
    function escape(event) {
      if (event.key === 'Escape') clearGesture();
    }

    board.addEventListener('pointerdown', event => {
      if (gesture || !event.isPrimary || event.button !== 0 || ctx.canEdit?.() === false) return;
      suppressClick = false;
      const card = event.target.closest('[data-jn-id]');
      if (!card) return;
      const grip = event.target.closest('[data-jn-move]');
      // En teléfonos el cuerpo conserva el desplazamiento vertical. El botón Mover admite arrastre y toque.
      if (event.pointerType === 'touch' && !grip) return;
      gesture = {card, capture:grip || event.target, pointerId:event.pointerId, x:event.clientX, y:event.clientY};
      document.addEventListener('pointermove', move, {passive:false});
      document.addEventListener('pointerup', release);
      document.addEventListener('pointercancel', cancelPointer);
      document.addEventListener('keydown', escape);
      window.addEventListener('blur', clearGesture);
    });
    board.addEventListener('click', event => {
      if (suppressClick && event.detail !== 0) {
        event.preventDefault(); event.stopImmediatePropagation(); return;
      }
      const grip = event.target.closest('[data-jn-move]');
      if (grip) openMove(requireNote(ctx.state,grip.dataset.jnMove),ctx);
    },true);
  }

  function render(stage, ctx) {
    const notes = ctx.state.notes || [], today = model.today();
    const editable = ctx.canEdit?.() !== false;
    const teamBoard=!!ctx.moveTeamNote;
    stage.innerHTML = '<section class="jn-view"><header class="jn-head"><div><h1>Notas</h1><p>'+
      (teamBoard ? esc(ctx.space.name) : 'Guarda recordatorios, consultas y respuestas pendientes.')+'</p></div>' +
      (editable ? '<button class="btn primary" type="button" data-jn-add="inbox">' + icon('plus',17) + 'Nueva nota</button>' : '') + '</header>' +
      '<div class="jn-board" aria-label="Tablero de notas">' +
      Object.entries(lanes).map(([lane, label]) => {
        const items = notes.filter(note => note.lane === lane);
        return '<section class="jn-lane" data-jn-lane="' + lane + '" aria-labelledby="jn-lane-' + lane + '"><header class="jn-lane-head"><div>' +
          '<h2 id="jn-lane-' + lane + '"><i aria-hidden="true"></i>' + label + ' <span class="jn-count" aria-label="' + items.length + (items.length === 1 ? ' nota' : ' notas') + '">' + items.length + '</span></h2>' +
          (editable && items.length ? '<button type="button" data-jn-add="' + lane + '" title="Agregar nota en ' + label + '" aria-label="Agregar nota en ' + label + '">' + icon('plus',16) + '</button>' : '') + '</div>' +
          '<p>' + laneHints[lane] + '</p></header><ol class="jn-stack">' + items.map(item => card(item,today,editable,teamBoard)).join('') + '</ol>' +
          (editable && !items.length ? '<button type="button" class="jn-empty" data-jn-add="' + lane + '">' + icon('plus',14) + 'Agregar nota</button>' : '') + '</section>';
      }).join('') + '</div></section>';
    const view = stage.querySelector('.jn-view');
    if(teamBoard) stopWatching();
    else { labelTeams(view); watchShared(view,ctx); }
    view.onclick = event => {
      const add = event.target.closest('[data-jn-add]');
      if (add) { if (teamBoard) ctx.editTeamNote(null,add.dataset.jnAdd); else open(null,ctx,add.dataset.jnAdd); return; }
      const edit = event.target.closest('[data-jn-edit]');
      if (edit && teamBoard) { ctx.editTeamNote(edit.dataset.jnEdit); return; }
      const title = event.target.closest('[data-jn-open]');
      if (title) { if(teamBoard) ctx.openTeamNote(title.dataset.jnOpen); else open(title.dataset.jnOpen,ctx); }
    };
    if (editable) bindMove(view.querySelector('.jn-board'),ctx);
  }

  window.JNotes = {render, open, lanes};
})();
