/* El texto de la actividad sigue siendo texto normal. Las referencias elegidas conservan el ID y la etiqueta de ese día. */
(() => {
  'use strict';
  const fields = ['context','comment'];
  const word = /[\p{L}\p{M}\p{N}_]/u;
  const fold = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').trim().replace(/\s+/g,' ');
  let listNumber = 0;

  function validRef(text, ref) {
    return typeof text === 'string' && ref && fields.includes(ref.field) && ['area','subarea','person'].includes(ref.kind) &&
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
    const refs = task.mentions.filter(ref => ref?.field === field && validRef(task[field],ref)).sort((a,b)=>a.start-b.start);
    let end = 0;
    return refs.filter(ref => {
      if (ref.start < end) return false;
      end = ref.end;
      return true;
    });
  }

  function badgeText(ref) {
    if (ref.kind === 'area') return 'Área';
    return ref.kind === 'person' ? (ref.role || 'Persona') : ['Subárea',ref.areaName].filter(Boolean).join(' · ');
  }

  // Los offsets corresponden al texto original. Un @ escrito a mano puede coincidir con un nombre real.
  function render(task, field, card) {
    const text = task[field] || '', esc = window.JUI.esc;
    let html = '', end = 0;
    for (const ref of forField(task,field)) {
      if (ref.start < end) continue;
      const hint = esc(badgeText(ref));
      let attributes='';
      if (card) {
        const owner=card.owner || task.workspaceAuthorId || '', team=card.team || '';
        attributes=(card.inButton?'':' tabindex="0"')+' title="" data-mention-ref="'+esc(ref.id)+'"'+
          (owner?' data-mention-owner="'+esc(owner)+'"':'')+(team?' data-mention-team="'+esc(team)+'"':'');
      }
      html += esc(text.slice(end,ref.start))+'<mark class="jmention-tag" data-mention-kind="'+ref.kind+
        '" aria-description="'+hint+'"'+attributes+'>'+esc(text.slice(ref.start,ref.end))+'</mark>';
      end = ref.end;
    }
    return html+esc(text.slice(end));
  }

  function copyTextLayout(node, layer) {
    const style = getComputedStyle(node);
    for (const prop of ['fontFamily','fontSize','fontWeight','fontStyle','fontStretch','fontVariant','fontKerning',
      'fontFeatureSettings','fontVariationSettings','lineHeight','letterSpacing','wordSpacing','textIndent',
      'textAlign','textTransform','direction','tabSize','wordBreak','hyphens','textRendering','paddingTop',
      'paddingRight','paddingBottom','paddingLeft']) layer.style[prop] = style[prop];
    // El ajuste está en el editor interno del textarea. El estilo del elemento exterior
    // puede indicar “normal” aunque el navegador esté conservando espacios y saltos de línea.
    layer.style.whiteSpace = node.wrap === 'off' ? 'pre' : 'pre-wrap';
    layer.style.overflowWrap = node.wrap === 'off' ? 'normal' : 'break-word';
    layer.style.unicodeBidi = 'plaintext';
  }

  function viewportSize(node,box,dimension) {
    // clientWidth descuenta la barra nativa pero está redondeado. Recuperar la
    // fracción evita que una palabra al borde salte a otra línea en una sola capa.
    return (dimension === 'width' ? node.clientWidth : node.clientHeight) + box[dimension] - Math.round(box[dimension]);
  }

  // Mide la línea de escritura, incluso si la celda autoajustada es más alta que la pantalla.
  function caretBox(node, cell) {
    if (node.tagName !== 'TEXTAREA') return cell;
    if (typeof node.createValueRange === 'function') {
      let caret;
      try {
        caret = node.createValueRange(node.selectionEnd,node.selectionEnd);
        const bounds = caret.getBoundingClientRect?.();
        if (bounds?.height) return bounds;
      } catch { /* Algunos motores sólo implementan parte de la API de rangos. */ }
      finally { caret?.disconnect?.(); }
    }
    const measure = document.createElement('div'), point = document.createElement('span');
    measure.className = 'jmention-measure';
    measure.setAttribute('aria-hidden','true');
    copyTextLayout(node,measure);
    measure.style.width = viewportSize(node,cell,'width')+'px';
    measure.style.top = cell.top+node.clientTop-node.scrollTop+'px';
    measure.style.left = cell.left+node.clientLeft-node.scrollLeft+'px';
    const split = node.selectionEnd;
    point.textContent = '\u200b';
    measure.append(node.value.slice(0,split),point,node.value.slice(split));
    node.closest('dialog').append(measure);
    const rect = point.getBoundingClientRect();
    measure.remove();
    return rect;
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
      const scope = entry.scope === 'external' ? 'externa' : 'interna';
      const haystack = fold([entry.name,entry.areaName,entry.subareaName,entry.role,scope,entry.ownerName,...(entry.teamNames || [])].filter(Boolean).join(' '));
      return !entry.archived && terms.every(term => haystack.includes(term));
    }).sort((a,b) => Number(fold(b.name).startsWith(normalized)) - Number(fold(a.name).startsWith(normalized)) ||
      a.name.localeCompare(b.name,'es') || (a.areaName || '').localeCompare(b.areaName || '','es') ||
      Number(a.scope === 'external') - Number(b.scope === 'external'));
  }

  // Actividades y Chat resaltan los mismos rangos del textarea sin sustituir su control nativo.
  function textHighlighter(container,onResize) {
    let disposed = false;
    const painted = new Map(), useMirror = new WeakSet();
    const registry = window.CSS?.highlights;
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
      for (const {target} of entries) {
        if (target.isConnected) fitMirror(target);
        else clearPaint(target);
      }
      onResize?.();
    }) : null;

    function clearPaint(node) {
      const paint = painted.get(node);
      if (!paint) return;
      if (paint.ranges) {
        for (const {group,range,registered} of paint.ranges) {
          const highlight = registry.get(group);
          if (registered) highlight?.delete(range);
          if (highlight?.size === 0) registry.delete(group);
          range.disconnect?.();
        }
      } else {
        resize?.unobserve(node);
        paint.mirror.remove();
        node.parentElement?.classList.remove('jmention-host');
      }
      painted.delete(node);
    }

    function syncScroll(node,paint) {
      // El scroll del espejo nunca puede quedar limitado por su propio scrollHeight.
      paint.content.style.transform = 'translate('+(-node.scrollLeft)+'px,'+(-node.scrollTop)+'px)';
    }

    function fitMirror(node) {
      const paint = painted.get(node);
      if (!paint?.mirror) return;
      const {mirror,content} = paint;
      const parent = node.parentElement, box = node.getBoundingClientRect(), host = parent.getBoundingClientRect();
      copyTextLayout(node,content);
      mirror.style.width = viewportSize(node,box,'width')+'px';
      mirror.style.height = viewportSize(node,box,'height')+'px';
      mirror.style.left = (box.left-host.left-parent.clientLeft+parent.scrollLeft+node.clientLeft)+'px';
      mirror.style.top = (box.top-host.top-parent.clientTop+parent.scrollTop+node.clientTop)+'px';
      syncScroll(node,paint);
    }

    function paintRanges(node,refs,markup) {
      if (disposed || node.tagName !== 'TEXTAREA') return;
      if (!refs.length) { clearPaint(node); return; }
      let paint = painted.get(node);
      if (!useMirror.has(node) && registry && window.Highlight && typeof node.createValueRange === 'function') {
        // El propio motor pinta estos offsets dentro del control, incluso si la palabra
        // cambia de línea, aparece una barra o cambia la fuente mientras se escribe.
        const key = refs.map(ref=>ref.kind+':'+ref.start+':'+ref.end).join('|');
        if (paint?.key === key && paint.value === node.value) return;
        clearPaint(node);
        const ranges = [];
        painted.set(node,{key,value:node.value,ranges});
        try {
          for (const ref of refs) {
            const group = 'wm-mention-'+ref.kind;
            const range = node.createValueRange(ref.start,ref.end);
            const item = {group,range,registered:false};
            ranges.push(item);
            if (!registry.has(group)) registry.set(group,new window.Highlight());
            registry.get(group).add(range);
            item.registered = true;
          }
          return;
        } catch {
          clearPaint(node);
          useMirror.add(node);
          paint = null;
        }
      }
      if (!paint) {
        const mirror = document.createElement('span'), content = document.createElement('span');
        mirror.className = 'jmention-mirror';
        content.className = 'jmention-content';
        mirror.setAttribute('aria-hidden','true');
        mirror.append(content);
        node.parentElement.classList.add('jmention-host');
        node.after(mirror);
        paint = {mirror,content};
        painted.set(node,paint);
        resize?.observe(node);
      }
      const html = markup();
      if (paint.markup !== html) {
        paint.content.innerHTML = html;
        paint.markup = html;
      }
      fitMirror(node);
    }

    function prune() {
      for (const node of painted.keys()) if (!node.isConnected) clearPaint(node);
    }

    function scroll(event) {
      const paint = painted.get(event.target);
      if (paint?.mirror) syncScroll(event.target,paint);
    }
    function reflow() {
      for (const [node,paint] of painted) if (paint.mirror) fitMirror(node);
      onResize?.();
    }
    container.addEventListener('scroll',scroll,true);
    document.fonts?.addEventListener('loadingdone',reflow);
    window.addEventListener('resize',reflow);
    function destroy() {
      disposed = true;
      resize?.disconnect();
      for (const node of painted.keys()) clearPaint(node);
      container.removeEventListener('scroll',scroll,true);
      document.fonts?.removeEventListener('loadingdone',reflow);
      window.removeEventListener('resize',reflow);
    }
    return {paint:paintRanges,prune,destroy};
  }

  // Compara el contenido, no el cursor: una extensión puede situarlo al final
  // de toda la celda, incluso si sustituyó (c) en mitad de la primera línea.
  function literalChange(previous, text) {
    if (!previous || previous === text || !text.includes('©')) return;
    let at = 0;
    while (at < text.length && previous[at] === text[at]) at++;
    if (text[at] !== '©') return;
    const typed = previous.slice(at,at+3).match(/^\([cC]\)?/)?.[0];
    if (!typed) return;
    const tail = previous.slice(at+typed.length);
    const end = text[at+1] === '\ufe0f' ? at+2 : at+1;
    const rest = text.slice(end);
    if (!rest.endsWith(tail) || !/^[\s.,;:!?]*$/.test(rest.slice(0,rest.length-tail.length))) return;
    return {at,end,literal:typed.slice(0,2)+')'};
  }

  function restoreLiteral(node, change) {
    const {at,end,literal} = change;
    const moveToEnd = node.selectionStart === end && node.selectionEnd === end;
    node.setRangeText(literal,at,end,moveToEnd ? 'end' : 'preserve');
  }

  function bind(dialog, opts) {
    const list = document.createElement('div');
    list.id = 'equipo-menciones-' + (++listNumber);
    list.className = 'jmention-list';
    list.dataset.mentionList = '';
    list.setAttribute('role','listbox');
    list.setAttribute('aria-label','Personas, áreas y subáreas');
    list.hidden = true;
    dialog.append(list);
    let fieldNode = null, choices = [], selected = 0, applying = false, lookup = null;
    const owner = window.JStore?.activeOwner?.();
    const personal = () => owner && owner === window.JStore?.activeOwner?.() && !window.JSpaces?.current()?.id;
    const before = new WeakMap(), previous = new WeakMap();
    // Algunos correctores borran el atajo con varios retrocesos y recién
    // después insertan el símbolo. Mantener la última escritura por casilla.
    const recentLiteral = new WeakMap();
    const textField = node => node.tagName === 'TEXTAREA' &&
      (node.getAttribute?.('autocorrect') === 'off' || opts.field(node));

    // Completar el literal dentro del editor evita que el cierre nativo dispare
    // el atajo del corrector. La hoja sigue recibiendo una edición de texto.
    function closeLiteral(event) {
      const node = event.target;
      if (!event.cancelable || event.defaultPrevented || event.isComposing ||
          !textField(node) || node.readOnly || node.disabled) return false;
      const pos = node.selectionStart;
      if (pos !== node.selectionEnd || pos < 2 || !/^\([cC]$/.test(node.value.slice(pos-2,pos))) return false;
      if (node.maxLength >= 0 && node.value.length >= node.maxLength) return false;
      event.preventDefault();
      event.stopPropagation();
      before.set(node,{text:node.value,start:pos,end:pos});
      node.setRangeText(')',pos,pos,'end');
      node.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:')'}));
      return true;
    }

    function protectLiteral(node,event,was,selection) {
      const type = event.inputType || '';
      const recent = recentLiteral.get(node);
      const fresh = recent && Date.now() - recent.time < 1500;
      const end = node.selectionStart;
      const selected = selection && selection.start !== selection.end;
      // Algunos expansores borran «(c» antes de que llegue el cierre o los
      // tres caracteres tras escribirlo y pegan el símbolo en el mismo punto.
      if (fresh && type === 'deleteContentBackward' && !selected && was?.length === node.value.length+1 &&
          end === recent.end-recent.erased-1 && was === node.value.slice(0,end)+was[end]+node.value.slice(end)) {
        recent.erased++;
      }
      const automaticPaste = type === 'insertFromPaste' && !selected && fresh &&
        /^\([cC]\)?$/.test(recent.text.slice(recent.end-recent.erased,recent.end)) &&
        was === recent.text.slice(0,recent.end-recent.erased)+recent.text.slice(recent.end);
      if (!automaticPaste && /^(?:insertFrom|history|deleteByCut|deleteByDrag)/.test(type)) {
        recentLiteral.delete(node);
        return;
      }
      const explicit = type === 'insertText' && selected;
      const change = (fresh && literalChange(recent.text,node.value)) ||
        (!explicit && (literalChange(was,node.value) || literalChange(previous.get(node),node.value)));
      if (change) {
        restoreLiteral(node,change);
        recentLiteral.delete(node);
        return true;
      }
      const justTyped = was && node.value.length === was.length+1 &&
        /\([cC]\)?$/.test(node.value.slice(Math.max(0,end-3),end));
      if (justTyped) {
        recentLiteral.set(node,{text:node.value,time:Date.now(),end,erased:0});
      } else if (type.startsWith('delete') && !fresh && /\([cC]\)?/.test(was)) {
        recentLiteral.set(node,{text:was,time:Date.now(),end,erased:0});
      }
    }

    // Los cambios directos de valor pueden no producir un evento input.
    // Notificar la corrección al borrador y los rangos antes de guardar.
    function flushText(node) {
      if (!textField(node) || !previous.has(node) || previous.get(node) === node.value) return;
      if (protectLiteral(node,{},previous.get(node))) {
        before.delete(node);
        node.dispatchEvent(new Event('input',{bubbles:true}));
      }
    }

    const colors = textHighlighter(dialog,() => { if (fieldNode) position(); });

    function refresh(node) {
      if (node.tagName !== 'TEXTAREA') return;
      if (node.readOnly) {
        before.delete(node);
        recentLiteral.delete(node);
        previous.set(node,node.value);
      }
      const field = opts.field(node);
      const task = field && {[field]:node.value, mentions:opts.read(node)};
      colors.paint(node,task ? forField(task,field) : [],() => render(task,field));
    }

    function close() {
      if (fieldNode) {
        fieldNode.removeAttribute('aria-activedescendant');
        fieldNode.removeAttribute('aria-controls');
      }
      fieldNode = null;
      lookup = null;
      choices = [];
      list.hidden = true;
      list.textContent = '';
    }

    function position() {
      if (!fieldNode || !fieldNode.isConnected) { close(); return; }
      const cell = fieldNode.getBoundingClientRect(), host = dialog.getBoundingClientRect(), vp = window.visualViewport;
      const top = Math.max(vp?.offsetTop || 0,host.top)+5;
      const bottom = Math.min(vp ? vp.height + vp.offsetTop : innerHeight,host.bottom)-5;
      const clip = fieldNode.closest?.('.jsheet-scroll, .je-body')?.getBoundingClientRect() || host;
      const visibleTop = Math.max(top,cell.top,clip.top), visibleBottom = Math.min(bottom,cell.bottom,clip.bottom);
      if (visibleTop >= visibleBottom || cell.left >= clip.right || cell.right <= clip.left) { close(); return; }
      const caret = caretBox(fieldNode,cell);
      const anchorTop = Math.min(visibleBottom,Math.max(visibleTop,caret.top));
      const anchorBottom = Math.min(visibleBottom,Math.max(visibleTop,caret.bottom));
      const width = Math.min(Math.max(cell.width,285),host.width-12,360);
      list.style.width = width+'px';
      list.style.left = Math.min(Math.max(cell.left,host.left+6),host.right-width-6)+'px';
      const below = bottom-anchorBottom-5, above = anchorTop-top-5;
      const up = below < Math.min(list.scrollHeight,170) && above > below;
      list.style.maxHeight = Math.max(0,Math.min(280,up ? above : below))+'px';
      list.style.top = (up ? anchorTop-5-list.offsetHeight : anchorBottom+5)+'px';
    }

    function highlight(index) {
      list.children[selected]?.setAttribute('aria-selected','false');
      selected = index;
      const active = list.children[index];
      active.setAttribute('aria-selected','true');
      fieldNode.setAttribute('aria-activedescendant',active.id);
      if (!index) list.scrollTop = 0;
      else if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
      else if (active.offsetTop+active.offsetHeight > list.scrollTop+list.clientHeight) {
        list.scrollTop = active.offsetTop+active.offsetHeight-list.clientHeight;
      }
    }

    function loadShared(node,start) {
      const request = {start,status:'loading',entries:[],time:Date.now()};
      lookup = request;
      window.JSharedAreas.mentionEntries(owner).then(entries => {
        request.entries = entries;
        request.status = 'ready';
      },() => { request.status = 'error'; }).then(() => {
        if (lookup !== request || fieldNode !== node) return;
        if (!node.isConnected || !personal()) { close(); return; }
        request.time = Date.now();
        show(node);
      });
    }

    function show(node) {
      if (!opts.field(node) || node.readOnly || node.disabled) { close(); return; }
      const t = token(node.value,node.selectionStart,node.selectionEnd);
      if (!t) { close(); return; }
      const refs = opts.read(node) || [];
      if (refs.some(ref => ref.field === opts.field(node) && ref.start === t.start && validRef(node.value,ref))) { close(); return; }
      if (fieldNode && fieldNode !== node) close();
      const activeChoice = lookup?.query === t.query ? lookup.highlighted : null;
      if (personal() && window.JSharedAreas?.mentionEntries && window.navigator?.onLine !== false) {
        if (!lookup || lookup.start !== t.start || (lookup.status !== 'loading' && Date.now()-lookup.time > 30000)) loadShared(node,t.start);
        lookup.query = t.query;
        lookup.highlighted = activeChoice;
      } else lookup = null;
      const entries = window.JTeamModel.entries(opts.state()).concat(lookup?.entries || []);
      choices = matches(entries,t.query);
      if (!choices.length && lookup?.status !== 'loading' && /[\s.,:;!?]/u.test(t.query)) { close(); return; }
      fieldNode = node;
      list.hidden = false;
      node.setAttribute('aria-autocomplete','list');
      node.setAttribute('aria-controls',list.id);
      if (!choices.length) {
        const empty = document.createElement('div');
        empty.setAttribute('role','option');
        empty.setAttribute('aria-disabled','true');
        empty.textContent = lookup?.status === 'loading' ? 'Buscando en las áreas compartidas…' :
          lookup?.status === 'error' || (personal() && window.navigator?.onLine === false) ? 'Sin coincidencias personales. Las áreas compartidas no están disponibles.' :
          entries.length ? 'Sin coincidencias en tus áreas.' : 'Aún no hay áreas o personas disponibles para mencionar.';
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
        const glyph = document.createElement('span'), copy = document.createElement('span');
        const name = document.createElement('strong'), type = document.createElement('span');
        glyph.className = 'jmention-glyph';
        glyph.setAttribute('aria-hidden','true');
        glyph.innerHTML = window.JUI.icon(entry.kind === 'area' ? 'building' : entry.kind === 'subarea' ? 'org-chart' : 'user',15);
        name.textContent = entry.name;
        type.className = 'jmention-type';
        type.textContent = entry.kind === 'area' ? (entry.scope === 'external' ? 'Área externa' : 'Área interna') : entry.kind === 'subarea' ? 'Subárea' : 'Persona';
        copy.className = 'jmention-choice';
        copy.append(name);
        let detail = entry.role;
        if (entry.kind !== 'person') {
          const parent = entry.kind === 'subarea' && entry.areaName;
          const area = parent && entry.scope === 'external' ? parent+' (externa)' : parent;
          detail = [area,entry.teamNames?.join(', '),entry.ownerName].filter(Boolean).join(' · ');
        }
        if (detail) {
          const secondary = document.createElement('small');
          secondary.textContent = detail;
          copy.append(secondary);
        }
        row.append(glyph,copy,type);
        return row;
      }));
      const index = activeChoice ? choices.findIndex(item => item.kind === activeChoice.kind && item.id === activeChoice.id) : -1;
      highlight(Math.max(index,0));
      position();
    }

    function choose(index) {
      const node = fieldNode, entry = choices[index];
      if (!node || !entry) return;
      if (entry.teamNames && (!personal() || window.navigator?.onLine === false || !lookup || Date.now()-lookup.time > 30000)) {
        revalidate();
        return;
      }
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
      if (entry.kind !== 'area') Object.assign(ref,{areaId:entry.areaId,areaName:entry.areaName});
      if (entry.kind === 'person' && entry.role) ref.role = entry.role;
      if (entry.kind === 'person' && entry.subareaId) Object.assign(ref,{subareaId:entry.subareaId,subareaName:entry.subareaName});
      refs.push(ref);
      opts.write(node,refs);
      previous.set(node,node.value);
      refresh(node);
      before.delete(node);
      node.focus({preventScroll:true});
      applying = true;
      try { node.dispatchEvent(new Event('input',{bubbles:true})); }
      finally { applying = false; }
    }

    dialog.addEventListener('focusin',e => {
      const node=e.target;
      if (textField(node) || opts.field(node)) {
        flushText(node);
        previous.set(node,node.value);
      }
    });
    dialog.addEventListener('change',e => flushText(e.target),true);
    dialog.addEventListener('beforeinput',e => {
      const node = e.target;
      if (e.inputType === 'insertText' && e.data === ')' && closeLiteral(e)) return;
      if (textField(node) || opts.field(node)) {
        if (!e.isComposing) flushText(node);
        before.set(node,{text:node.value,start:node.selectionStart,end:node.selectionEnd});
      }
    },true);
    dialog.addEventListener('input',e => {
      if (applying) return;
      const node = e.target, field = opts.field(node);
      if (!field && !textField(node)) { close(); return; }
      const saved = before.get(node);
      before.delete(node);
      const was = saved?.text ?? previous.get(node);
      const restored = protectLiteral(node,e,was,saved);
      previous.set(node,node.value);
      if (!field) { close(); return; }
      const refs = opts.read(node) || [];
      if (was !== undefined && refs.some(ref => ref.field===field)) {
        opts.write(node,rebase(refs,field,was,node.value,restored ? undefined : saved));
      }
      refresh(node);
      if (!e.isComposing) show(node);
      else close();
    },true);
    dialog.addEventListener('compositionend',e => {
      flushText(e.target);
      if (opts.field(e.target)) show(e.target);
    });
    dialog.addEventListener('keydown',e => {
      if (e.key === ')' && !e.metaKey && !e.ctrlKey && !e.altKey && closeLiteral(e)) return;
      if (!fieldNode || e.target!==fieldNode || e.isComposing || e.keyCode===229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (!choices.length && e.key !== 'Escape') { if (e.key === 'Enter' || e.key === 'Tab') close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const step = e.key === 'ArrowDown' ? 1 : -1;
        highlight(Math.min(choices.length-1,Math.max(0,selected+step)));
        if (lookup) lookup.highlighted = choices[selected];
      }
      else if (e.key === 'Enter' || e.key === 'Tab') choose(selected);
      else if (e.key === 'Escape') close();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },true);
    dialog.addEventListener('keyup',e => {
      if (!e.isComposing) flushText(e.target);
      if (e.target === fieldNode && ['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) show(e.target);
    });
    dialog.addEventListener('focusout',e => {
      flushText(e.target);
      if (e.target === fieldNode) close();
    });
    dialog.addEventListener('pointerdown',e => { if (!list.contains(e.target)) close(); });
    list.addEventListener('mousedown',e => e.preventDefault());
    list.addEventListener('click',e => {
      const row = e.target.closest('[data-mention-index]');
      if (row) choose(Number(row.dataset.mentionIndex));
    });
    dialog.addEventListener('scroll',e => {
      if (fieldNode && (e.target === fieldNode || e.target.contains?.(fieldNode))) position();
    },true);
    window.visualViewport?.addEventListener('resize',position);
    window.visualViewport?.addEventListener('scroll',position);
    function revalidate() {
      lookup = null;
      if (fieldNode) show(fieldNode);
    }
    const updates = ['workance:teams-changed','workance:space-data-changed','online','offline'];
    for (const event of updates) window.addEventListener(event,revalidate);
    window.addEventListener('workance:space-changed',close);
    function destroy() {
      close();
      colors.destroy();
      for (const event of updates) window.removeEventListener(event,revalidate);
      window.removeEventListener('workance:space-changed',close);
      window.visualViewport?.removeEventListener('resize',position);
      window.visualViewport?.removeEventListener('scroll',position);
    }
    dialog.addEventListener('close',destroy,{once:true});
    return {close,refresh,flushText,prune:colors.prune,destroy};
  }

  globalThis.JMentions = Object.freeze({bind,textHighlighter,render,cleanTask,forField,trimTask,copy,rebase,token,matches});
})();
