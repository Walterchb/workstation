/* El texto de la actividad sigue siendo texto normal. Las referencias elegidas conservan el ID y la etiqueta de ese día. */
(() => {
  'use strict';
  const fields = ['context','comment'];
  const word = /[\p{L}\p{M}\p{N}_]/u;
  const fold = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').trim().replace(/\s+/g,' ');
  let listNumber = 0;

  function validRef(text, ref) {
    return typeof text === 'string' && ref && fields.includes(ref.field) && ['area','person'].includes(ref.kind) &&
      typeof ref.id === 'string' && !!ref.id && typeof ref.label === 'string' && !!ref.label &&
      Number.isInteger(ref.start) && Number.isInteger(ref.end) && ref.start >= 0 && ref.end <= text.length &&
      ref.end === ref.start + 1 + ref.label.length && text.slice(ref.start,ref.end) === '@'+ref.label &&
      !word.test(text.slice(0,ref.start).slice(-1)) && !word.test(text.slice(ref.end,ref.end+1));
  }

  function cleanTask(task) {
    if (!Object.hasOwn(task,'mentions')) return task;
    const refs = task.kind !== 'space' && Array.isArray(task.mentions)
      ? task.mentions.filter(ref => validRef(task[ref?.field],ref)) : [];
    if (refs.length) task.mentions = refs;
    else delete task.mentions;
    return task;
  }

  function forField(task, field) {
    if (task.kind === 'space' || !fields.includes(field) || !Array.isArray(task.mentions)) return [];
    return task.mentions.filter(ref => ref?.field === field && validRef(task[field],ref))
      .sort((a,b)=>a.start-b.start);
  }

  function copy(from, to) {
    const shared = fields.filter(field => from[field] === to[field]);
    const refs = (to.mentions || []).filter(ref => !shared.includes(ref.field));
    for (const ref of from.mentions || []) {
      if (shared.includes(ref.field) && validRef(from[ref.field],ref)) refs.push({...ref});
    }
    if (refs.length) to.mentions = refs;
    else delete to.mentions;
    return cleanTask(to);
  }

  function trimTask(task) {
    for (const field of fields) {
      const raw = task[field];
      const leading = raw.length - raw.trimStart().length;
      if (leading && task.mentions) task.mentions = task.mentions.map(ref => ref.field === field ?
        {...ref,start:ref.start-leading,end:ref.end-leading} : ref);
      task[field] = raw.trim();
    }
    return cleanTask(task);
  }

  // Utilizar la selección anterior evita confundir dos personas homónimas si se borra una de las etiquetas.
  function rebase(refs, field, previous, next, selection) {
    if (!refs.length) return refs;
    let left = 0, suffix = 0;
    const limit = Math.min(previous.length,next.length,selection?.start ?? Infinity);
    while (left < limit && previous[left] === next[left]) left++;
    const tail = Math.min(previous.length-left,next.length-left,selection ? previous.length-selection.end : Infinity);
    while (suffix < tail && previous[previous.length-1-suffix] === next[next.length-1-suffix]) suffix++;
    const end = previous.length - suffix, delta = next.length-previous.length;
    const result = [];
    for (const ref of refs) {
      if (ref.field !== field) { result.push(ref); continue; }
      if (!validRef(previous,ref)) continue;
      const keep = ref.end <= left ? ref : ref.start >= end ? {...ref,start:ref.start+delta,end:ref.end+delta} : null;
      if (keep && validRef(next,keep)) result.push(keep);
    }
    return result;
  }

  function token(text, start, end) {
    if (start !== end || !start) return null;
    const at = text.lastIndexOf('@', start-1);
    if (at < 0 || (at && !/[\s(\[{¡¿:;,“‘«]/u.test(text[at-1]))) return null;
    const query = text.slice(at+1,start);
    if (/[@\r\n]/u.test(query) || /^\s/u.test(query)) return null;
    return {start:at,end:start,query};
  }

  function matches(entries, query) {
    const normalized = fold(query), terms = normalized.split(' ').filter(Boolean);
    return entries.filter(entry => {
      const haystack = fold(entry.name+' '+(entry.areaName || ''));
      return !entry.archived && terms.every(term => haystack.includes(term));
    }).sort((a,b) => Number(fold(b.name).startsWith(normalized)) - Number(fold(a.name).startsWith(normalized)) ||
      a.name.localeCompare(b.name,'es') || (a.areaName || '').localeCompare(b.areaName || '','es'));
  }

  function bind(dialog, opts) {
    const list = document.createElement('div');
    list.id = 'equipo-menciones-' + (++listNumber);
    list.className = 'jmention-list';
    list.dataset.mentionList = '';
    list.setAttribute('role','listbox');
    list.setAttribute('aria-label','Personas y áreas');
    list.hidden = true;
    dialog.append(list);
    let fieldNode = null, choices = [], selected = 0, applying = false;
    const before = new WeakMap(), previous = new WeakMap();

    function close() {
      if (fieldNode) {
        fieldNode.removeAttribute('aria-activedescendant');
        fieldNode.removeAttribute('aria-controls');
      }
      fieldNode = null;
      choices = [];
      list.hidden = true;
    }

    function position() {
      if (!fieldNode || !fieldNode.isConnected) { close(); return; }
      const cell = fieldNode.getBoundingClientRect(), host = dialog.getBoundingClientRect(), vp = window.visualViewport;
      const top = Math.max(vp?.offsetTop || 0,host.top)+5;
      const bottom = Math.min(vp ? vp.height + vp.offsetTop : innerHeight,host.bottom)-5;
      if (cell.bottom <= top || cell.top >= bottom || cell.left >= host.right || cell.right <= host.left) { close(); return; }
      const width = Math.min(Math.max(cell.width,260),host.width-12,360);
      list.style.width = width+'px';
      list.style.left = Math.min(Math.max(cell.left,host.left+6),host.right-width-6)+'px';
      const below = bottom-cell.bottom-3, above = cell.top-top-3;
      const up = below < Math.min(list.scrollHeight,170) && above > below;
      list.style.maxHeight = Math.max(0,Math.min(260,up ? above : below))+'px';
      list.style.top = (up ? cell.top-3-list.offsetHeight : cell.bottom+3)+'px';
    }

    function highlight(index) {
      list.children[selected]?.setAttribute('aria-selected','false');
      selected = index;
      const active = list.children[index];
      active.setAttribute('aria-selected','true');
      fieldNode.setAttribute('aria-activedescendant',active.id);
      if (index) active.scrollIntoView({block:'nearest'});
      else list.scrollTop = 0;
    }

    function show(node) {
      close();
      if (!opts.field(node) || node.readOnly || node.disabled) return;
      const t = token(node.value,node.selectionStart,node.selectionEnd);
      if (!t) return;
      const refs = opts.read(node) || [];
      if (refs.some(ref => ref.field === opts.field(node) && ref.start === t.start && validRef(node.value,ref))) return;
      const entries = window.JTeamModel.entries(opts.state());
      choices = matches(entries,t.query);
      if (!choices.length && /[\s.,:;!?]/u.test(t.query)) return;
      fieldNode = node;
      list.hidden = false;
      node.setAttribute('aria-autocomplete','list');
      node.setAttribute('aria-controls',list.id);
      if (!choices.length) {
        const empty = document.createElement('div');
        empty.setAttribute('role','option');
        empty.setAttribute('aria-disabled','true');
        empty.textContent = entries.length ? 'Sin coincidencias en Equipo.' : 'Agrega un área o una persona en Equipo para poder mencionarla.';
        list.replaceChildren(empty);
        position();
        return;
      }
      list.replaceChildren(...choices.map((entry,index) => {
        const row = document.createElement('div');
        row.id = list.id+'-'+index;
        row.setAttribute('role','option');
        row.setAttribute('aria-selected','false');
        row.dataset.mentionIndex = String(index);
        row.dataset.mentionKind = entry.kind;
        row.dataset.mentionId = entry.id;
        const name = document.createElement('strong'), hint = document.createElement('small');
        name.textContent = entry.name;
        hint.textContent = entry.kind === 'area' ? 'Área' : 'Persona · '+entry.areaName;
        row.append(name,hint);
        return row;
      }));
      highlight(0);
      position();
    }

    function choose(index) {
      const node = fieldNode, entry = choices[index];
      if (!node || !entry) return;
      const field = opts.field(node), t = token(node.value,node.selectionStart,node.selectionEnd);
      close();
      if (!field || !t) return;
      const old = node.value, tail = old.slice(t.end);
      const label = '@'+entry.name;
      const gap = !tail || word.test(tail[0]) ? ' ' : '';
      if (node.maxLength >= 0 && old.length - (t.end-t.start) + label.length > node.maxLength) return;
      const insert = node.maxLength >= 0 && old.length - (t.end-t.start) + label.length === node.maxLength ? label : label+gap;
      node.setRangeText(insert,t.start,t.end,'end');
      const refs = rebase(opts.read(node) || [],field,old,node.value,t);
      const ref = {field,kind:entry.kind,id:entry.id,label:entry.name,start:t.start,end:t.start+label.length};
      if (entry.kind === 'person') Object.assign(ref,{areaId:entry.areaId,areaName:entry.areaName});
      refs.push(ref);
      opts.write(node,refs);
      previous.set(node,node.value);
      before.delete(node);
      node.focus({preventScroll:true});
      applying = true;
      try { node.dispatchEvent(new Event('input',{bubbles:true})); }
      finally { applying = false; }
    }

    dialog.addEventListener('focusin',e => { if (opts.field(e.target)) previous.set(e.target,e.target.value); });
    dialog.addEventListener('beforeinput',e => {
      const node = e.target;
      if (opts.field(node)) before.set(node,{text:node.value,start:node.selectionStart,end:node.selectionEnd});
    },true);
    dialog.addEventListener('input',e => {
      if (applying) return;
      const node = e.target, field = opts.field(node);
      if (!field) { close(); return; }
      const saved = before.get(node);
      before.delete(node);
      const was = saved?.text ?? previous.get(node);
      const refs = opts.read(node) || [];
      if (was !== undefined && refs.some(ref => ref.field===field)) opts.write(node,rebase(refs,field,was,node.value,saved));
      previous.set(node,node.value);
      if (!e.isComposing) show(node);
      else close();
    },true);
    dialog.addEventListener('compositionend',e => { if (opts.field(e.target)) show(e.target); });
    dialog.addEventListener('keydown',e => {
      if (!fieldNode || e.target!==fieldNode || e.isComposing || e.keyCode===229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!choices.length && e.key !== 'Escape') { if (e.key === 'Enter' || e.key === 'Tab') close(); return; }
      if (e.key === 'ArrowDown') highlight(Math.min(choices.length-1,selected+1));
      else if (e.key === 'ArrowUp') highlight(Math.max(0,selected-1));
      else if (e.key === 'Enter' || e.key === 'Tab') choose(selected);
      else if (e.key === 'Escape') close();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },true);
    dialog.addEventListener('keyup',e => {
      if (e.target === fieldNode && ['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) show(e.target);
    });
    dialog.addEventListener('focusout',e => { if (e.target === fieldNode) close(); });
    dialog.addEventListener('pointerdown',e => { if (!list.contains(e.target)) close(); });
    list.addEventListener('mousedown',e => e.preventDefault());
    list.addEventListener('click',e => {
      const row = e.target.closest('[data-mention-index]');
      if (row) choose(Number(row.dataset.mentionIndex));
    });
    dialog.addEventListener('scroll',e => { if (fieldNode && e.target !== list) position(); },true);
    window.addEventListener('resize',position);
    window.visualViewport?.addEventListener('resize',position);
    window.visualViewport?.addEventListener('scroll',position);
    function destroy() {
      close();
      window.removeEventListener('resize',position);
      window.visualViewport?.removeEventListener('resize',position);
      window.visualViewport?.removeEventListener('scroll',position);
    }
    dialog.addEventListener('close',destroy,{once:true});
    return {close,destroy};
  }

  globalThis.JMentions = Object.freeze({bind,cleanTask,forField,trimTask,copy,rebase,token,matches});
})();
