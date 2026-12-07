/* Títulos del historial personal y de las actividades compartidas con la cuenta abierta. */
(() => {
  'use strict';
  const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('es').trim().replace(/\s+/g,' ');
  let nextListId = 0;

  function history(state) {
    const model = globalThis.JModel;
    const goals = new Map(state.goals.map(goal => [goal.id,goal.title]));
    const categories = new Set(model.categoryOptions(state).map(item => item.title));
    const fallback = model.defaultCategory(state);
    const linked = state.goals.flatMap(goal => model.linkedActivities(goal).filter(link=>!link.meeting).map(link => ({
      search:normalize(link.title),link,goal:goal.title,details:{title:link.title},
    })));
    const sharedKey = (share, title) => JSON.stringify([share.teamId,share.goalId,share.threadId,title]);
    const linksBySource = new Set(linked.map(item => sharedKey(item.link,item.search)));
    const unique = new Map();
    for (const task of state.tasks) {
      const title = (task.title || '').trim();
      if (!title || task.kind === 'space' || task.meeting) continue;
      const search = normalize(title);
      const goalId = goals.has(task.goalId) ? task.goalId : '';
      if (task.share && linksBySource.has(sharedKey(task.share,search))) continue;
      const category = categories.has(task.category) ? task.category : fallback;
      const priority = model.priorities.includes(task.priority) ? task.priority : 'Media';
      const origin = model.origins.includes(task.origin) ? task.origin : 'Planificada';
      const key = JSON.stringify([search,goalId,category,priority,origin]);
      if (unique.has(key) && unique.get(key).date > task.date) continue;
      unique.set(key,{search,date:task.date,goal:goals.get(goalId) || 'Sin objetivo',
        details:{title,goalId,category,priority,origin}});
    }
    return linked.concat(Array.from(unique.values()).sort((a,b) => b.date.localeCompare(a.date)));
  }

  function matches(items, value) {
    const query = normalize(value);
    if (!query) return [];
    const words = query.split(' ');
    const exact = [], prefix = [], other = [];
    for (const item of items) {
      if (item.search === query) {
        exact.push(item);
        if (exact.length === 8) break;
      } else if (item.search.startsWith(query)) {
        if (prefix.length < 8) prefix.push(item);
      } else if (other.length < 8 && words.every(word => item.search.includes(word))) other.push(item);
    }
    return exact.concat(prefix,other).slice(0,8);
  }

  function withSharedTitles(personal, titles) {
    const seen = new Set(personal.map(item => item.search));
    const shared = [];
    for (const title of titles) {
      if (typeof title !== 'string') continue;
      const search = normalize(title);
      if (!search || seen.has(search)) continue;
      seen.add(search);
      shared.push({search,shared:true,details:{title:title.trim()}});
    }
    return personal.concat(shared);
  }

  function bind(dialog, state, eligible, apply, ctx) {
    let items, input = null, found = [], active = -1, generation = 0, timer;
    const owner = ctx?.user?.id;
    const canReadShared = () => owner && !ctx.space?.id && ctx.isCurrentSpace?.() !== false &&
      globalThis.JStore?.activeOwner?.() === owner;
    const list = document.createElement('div');
    list.id = 'activity-suggestions-' + (++nextListId);
    list.className = 'activity-suggestions';
    list.setAttribute('role','listbox');
    list.setAttribute('aria-label','Actividades registradas');
    list.hidden = true;
    dialog.appendChild(list);

    function close() {
      generation++;
      clearTimeout(timer);
      found = [];
      if (input) {
        input.setAttribute('aria-expanded','false');
        input.removeAttribute('aria-activedescendant');
      }
      input = null;
      active = -1;
      list.hidden = true;
    }

    function position() {
      if (!input || list.hidden) return;
      if (!input.isConnected) { close(); return; }
      const rect = input.getBoundingClientRect(), box = dialog.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = Math.max(box.top,viewport?.offsetTop || 0) + 5;
      const bottom = Math.min(box.bottom,viewport ? viewport.height + viewport.offsetTop : window.innerHeight) - 5;
      if (rect.bottom <= top || rect.top >= bottom) { close(); return; }
      const below = bottom - rect.bottom - 4;
      const above = rect.top - top - 4;
      const upwards = below < Math.min(list.scrollHeight,190) && above > below;
      const width = Math.min(Math.max(rect.width,310),box.width - 12);
      list.style.width = width + 'px';
      list.style.left = Math.min(Math.max(rect.left,box.left + 6),box.right - width - 6) + 'px';
      list.style.maxHeight = Math.max(0,Math.min(275,upwards ? above : below)) + 'px';
      list.style.top = (upwards ? rect.top - 4 - list.offsetHeight : rect.bottom + 4) + 'px';
    }

    function prepare(field) {
      field.setAttribute('role','combobox');
      field.setAttribute('aria-autocomplete','list');
      field.setAttribute('aria-controls',list.id);
      field.setAttribute('aria-expanded','false');
    }

    function render(results) {
      const selected = found[active];
      found = results;
      active = selected ? found.indexOf(selected) : -1;
      if (!found.length) return;
      list.replaceChildren(...found.map((item,index) => {
        const option = document.createElement('div');
        option.id = list.id + '-' + index;
        option.dataset.indexOption = String(index);
        option.setAttribute('role','option');
        option.setAttribute('aria-selected',String(index === active));
        const name = document.createElement('strong'), details = document.createElement('small');
        name.textContent = item.details.title;
        details.textContent = item.link ? ['Vinculada',item.link.teamName,item.goal].filter(Boolean).join(' · ') :
          item.shared ? 'Actividad compartida con tu equipo' : [item.goal,item.details.category,'Prioridad ' + item.details.priority.toLocaleLowerCase('es'),item.details.origin].join(' · ');
        option.append(name,details);
        return option;
      }));
      if (active < 0) {
        list.scrollTop = 0;
        input.removeAttribute('aria-activedescendant');
      } else {
        input.setAttribute('aria-activedescendant',list.children[active].id);
      }
      list.hidden = false;
      input.setAttribute('aria-expanded','true');
      position();
    }

    function update(field) {
      close();
      if (!eligible(field) || !field.value.trim()) return;
      items ??= history(typeof state === 'function' ? state() : state);
      input = field;
      prepare(field);
      const query = field.value, ticket = generation;
      render(matches(items,query));
      if (!canReadShared() || query.length > 256) return;
      timer = setTimeout(async () => {
        if (!canReadShared()) return;
        let titles;
        try { titles = await globalThis.JStore.suggestActivityTitles(owner,query); }
        catch { return; } // El historial personal está disponible durante fallos de conexión.
        if (ticket !== generation || input !== field || field.value !== query || !field.isConnected ||
            !eligible(field) || !canReadShared() || !titles.length) return;
        render(matches(withSharedTitles(items,titles),query));
      },200);
    }

    async function choose(index) {
      const field = input, item = found[index];
      close();
      if (!field || !item || !eligible(field)) return;
      if (!item.link) {
        if (!item.shared || canReadShared()) apply(field,item.details);
        return;
      }
      if (!canReadShared()) return;
      const request = generation, previous = field.value;
      try {
        const row = await window.JPersonalTeamLinks.continuation(ctx,item.link);
        if (!row || generation !== request || !field.isConnected || field.value !== previous || !eligible(field) || !canReadShared()) return;
        const {title,goalId,share,category,priority,origin} = row;
        apply(field,{title,goalId,share,category,priority,origin});
      } catch (error) {
        if (generation === request && canReadShared()) ctx.toast?.(error.message || 'No se pudo consultar la actividad vinculada.');
      }
    }

    dialog.addEventListener('focusin', event => {
      if (!eligible(event.target)) return;
      items = null;
      prepare(event.target);
    });
    dialog.addEventListener('focusout', event => { if (input === event.target) close(); });
    dialog.addEventListener('input', event => { if (!event.isComposing) update(event.target); });
    dialog.addEventListener('compositionend', event => update(event.target));
    dialog.addEventListener('pointerdown', event => {
      if (input && event.target !== input && !list.contains(event.target)) close();
    });
    // Conservar el foco del campo hasta el clic, también al tocar una opción en el móvil.
    list.addEventListener('mousedown', event => event.preventDefault());
    list.addEventListener('click', event => {
      const option = event.target.closest('[role="option"]');
      if (option) choose(Number(option.dataset.indexOption));
    });
    dialog.addEventListener('keydown', event => {
      if (event.target !== input || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (list.hidden) {
        if (['Tab','Enter','Escape'].includes(event.key)) close();
        return;
      }
      if (event.key === 'Escape') close();
      else if (event.key === 'Enter' && active >= 0) choose(active);
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const previous = list.children[active];
        if (previous) previous.setAttribute('aria-selected','false');
        active = event.key === 'ArrowDown' ? Math.min(active+1,found.length-1) : (active < 0 ? found.length-1 : Math.max(0,active-1));
        const option = list.children[active];
        option.setAttribute('aria-selected','true');
        input.setAttribute('aria-activedescendant',option.id);
        option.scrollIntoView({block:'nearest'});
      } else { if (event.key === 'Tab' || event.key === 'Enter') close(); return; }
      event.preventDefault();
      event.stopImmediatePropagation();
    },true);
    dialog.addEventListener('scroll',event => { if (event.target !== list) position(); },true);
    const onVisibility = () => { if (document.hidden) close(); };
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('workance:teams-changed',close);
    window.addEventListener('resize',position);
    window.visualViewport?.addEventListener('resize',position);
    window.visualViewport?.addEventListener('scroll',position);
    dialog.addEventListener('close',() => {
      close();
      document.removeEventListener('visibilitychange',onVisibility);
      window.removeEventListener('workance:teams-changed',close);
      window.removeEventListener('resize',position);
      window.visualViewport?.removeEventListener('resize',position);
      window.visualViewport?.removeEventListener('scroll',position);
    },{once:true});
    return {close};
  }

  globalThis.JActivitySuggest = {history,matches,withSharedTitles,bind};
})();
