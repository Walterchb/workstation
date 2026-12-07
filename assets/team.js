/* Configuración de las referencias a áreas y personas de la cuenta. */
(() => {
  'use strict';
  const M = window.JTeamModel;
  const {esc,icon} = window.JUI;
  const order = new Intl.Collator('es-PE',{sensitivity:'base',numeric:true});
  const byName = (left,right) => order.compare(left.name,right.name);
  const editable = ctx => ctx.canEdit?.() !== false;
  const groups = {internal:'Áreas internas',external:'Áreas externas'};

  const types = {
    area:{single:'área',edit:'Editar área',add:'Nueva área',article:'el área'},
    subarea:{single:'subárea',edit:'Editar subárea',add:'Nueva subárea',article:'la subárea'},
    person:{single:'persona',edit:'Editar persona',add:'Agregar persona',article:'la persona'}
  };

  function suggestSharedAreas(dialog,ctx) {
    const hint=dialog.querySelector('[data-area-name-hint]');
    if (!hint || !ctx.showCatalogTeam || !ctx.user?.id || !window.JStore?.teamAreaRequest) return;
    const {name,scope}=dialog.querySelector('form').elements;
    const current=()=>dialog.open && ctx.isCurrentPage?.()!==false && window.JStore.activeOwner()===ctx.user.id;
    let available=[];
    function suggest() {
      if (!current()) {hint.hidden=true;return;}
      const key=M.areaNameKey(name.value);
      const teams=new Map(available.filter(area=>area.scope===scope.value && M.areaNameKey(area.name)===key)
        .map(area=>[area.teamId,area.teamName]));
      hint.hidden=!teams.size;
      hint.replaceChildren();
      if (!teams.size) return;
      const label=document.createElement('span');
      label.textContent='Ya hay un área compartida con este nombre. Puedes mencionarla con @.';
      hint.append(label);
      for (const [id,team] of teams) {
        const button=document.createElement('button');
        button.type='button';button.className='btn';button.textContent='Ver en '+team;
        button.onclick=()=>{if(current()) {dialog.close();ctx.showCatalogTeam(id);}};
        hint.append(button);
      }
    }
    name.addEventListener('input',suggest);
    scope.addEventListener('change',suggest);
    window.JStore.teamAreaRequest('area-names',{}).then(catalog=>{
      if (!current() || catalog?.userId!==ctx.user.id || !Array.isArray(catalog.areas)) return;
      available=catalog.areas; suggest();
    }).catch(()=>{ /* El directorio personal funciona también sin la consulta al equipo. */ });
  }

  function openForm(stage,ctx,kind,entry,initialAreaId,scope,trigger,initialSubareaId) {
    if (!editable(ctx) || document.querySelector('dialog[data-team-dialog][open]')) return;
    const isArea = kind === 'area', isPerson = kind === 'person', type = types[kind];
    const {areas,subareas = []} = M.directory(ctx.state);
    const parent = !isArea && areas.find(area => area.id === (entry?.areaId || initialAreaId));
    const parentSub = isPerson && subareas.find(subarea=>subarea.id === entry?.subareaId);
    const title = entry ? type.edit : type.add;
    const choices = areas.filter(area => !area.archived || area.id === entry?.areaId).sort(byName);
    function subareaOptions(areaId,selected) {
      return '<option value="">Sin subárea</option>'+subareas.filter(subarea=>subarea.areaId===areaId &&
        (!subarea.archived || subarea.id===entry?.subareaId)).sort(byName).map(subarea=>
        '<option value="'+esc(subarea.id)+'"'+(subarea.id===selected?' selected':'')+'>'+esc(subarea.name)+(subarea.archived?' (archivada)':'')+'</option>').join('');
    }
    let formArea;
    if (isArea) {
      formArea = '<label class="jcat-field">Tipo de área<select name="scope">'+
        [['internal','Interna'],['external','Externa']].map(([value,label]) =>
          '<option value="'+value+'"'+(value===scope?' selected':'')+'>'+label+'</option>').join('')+'</select></label>' + (!entry ? '<div data-area-name-hint class="jt-name-hint" role="status" hidden></div>' : '');
    } else if (isPerson) {
      formArea = '<label class="jcat-field"><span>Cargo <span class="jt-optional">(opcional)</span></span><input name="role" autocomplete="off" maxlength="'+M.MAX_NAME+'" value="'+esc(entry?.role || '')+'"></label>'+
        '<label class="jcat-field"><span>Correo de Workance <span class="jt-optional">(opcional)</span></span><input type="email" name="email" autocomplete="off" maxlength="254" value="'+esc(entry?.email || '')+'"></label>'+
        '<label class="jcat-field">Área<select name="areaId" required>'+Object.entries(groups).map(([value,label]) => {
          const items = choices.filter(area=>M.scopeOf(area)===value);
          return items.length ? '<optgroup label="'+label+'">'+items.map(area=>
            '<option value="'+esc(area.id)+'"'+(area.id===parent?.id?' selected':'')+'>'+esc(area.name)+(area.archived?' (archivada)':'')+'</option>').join('')+'</optgroup>' : '';
        }).join('')+'</select></label>'+
        '<label class="jcat-field">Subárea<select name="subareaId">'+subareaOptions(parent?.id,entry?.subareaId || initialSubareaId)+'</select></label>'+
        '<label class="jcat-field"><span>Detalle <span class="jt-optional">(opcional)</span></span><textarea rows="3" name="detail">'+esc(entry?.detail || '')+'</textarea></label>';
    } else {
      formArea = '<p class="jt-parent-area">Área · '+esc(parent.name)+'</p>';
    }
    const canArchive = !!entry && (!entry.archived || (!parent?.archived && !parentSub?.archived));
    const archiveAction = entry?.archived ? 'Reactivar' : 'Archivar';
    const dialog = document.createElement('dialog');
    dialog.className = 'jcat-dialog jt-dialog';
    dialog.setAttribute('data-edit-dialog','');
    dialog.setAttribute('data-team-dialog','');
    dialog.setAttribute('aria-labelledby','jt-form-heading');
    dialog.innerHTML = '<form><header><h2 id="jt-form-heading">'+title+'</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar">'+icon('x',18)+'</button></header>'+
      '<div class="jcat-body"><div class="jt-fields"><label class="jcat-field">'+(isArea?'Nombre del área':isPerson?'Nombre de la persona':'Nombre de la subárea')+
      '<input name="name" required autocomplete="off" maxlength="'+M.MAX_NAME+'" value="'+esc(entry?.name || '')+'"></label>'+formArea+'</div>'+
      '<div data-archive-prompt hidden><strong></strong><p id="jt-decision-text"></p>'+
      (isArea && entry ? '<label class="jcat-field" data-type-word hidden>Escribe BORRAR para confirmar<input data-team-delete-word autocomplete="off" spellcheck="false" aria-describedby="jt-decision-text"></label>' : '')+
      '</div><p class="jcat-error" data-error role="alert" hidden></p></div>'+
      '<footer>'+(entry ? '<div class="jt-entry-actions">'+(canArchive?'<button type="button" class="jt-archive" data-team-archive>'+archiveAction+'</button>':'')+
        '<button type="button" class="jt-delete-action" data-team-delete>Eliminar</button></div>' : '')+
      '<button type="button" class="btn" data-cancel>Cancelar</button><button type="submit" class="btn primary" data-save>Guardar</button>'+
      '<button type="button" class="btn primary" data-team-confirm hidden>'+archiveAction+'</button></footer></form>';
    const form = dialog.querySelector('form');
    if (isPerson) form.elements.areaId.addEventListener('change',()=> {
      form.elements.subareaId.innerHTML = subareaOptions(form.elements.areaId.value,'');
    });
    const fields = form.querySelector('.jt-fields'), prompt = form.querySelector('[data-archive-prompt]');
    const save = form.querySelector('[data-save]'), archive = form.querySelector('[data-team-archive]');
    const actions = form.querySelector('.jt-entry-actions'), remove = form.querySelector('[data-team-delete]');
    const word = form.querySelector('[data-team-delete-word]'), wordLabel = form.querySelector('[data-type-word]');
    const cancel = form.querySelector('[data-cancel]');
    const confirm = form.querySelector('[data-team-confirm]'), error = form.querySelector('[data-error]');
    let busy = false;
    let operation = 'save', confirmedMembers, confirmedSubareas;
    let targetId = entry?.id, targetScope = scope;
    function close() {if (!busy) dialog.close();}
    form.querySelector('[data-close]').onclick = close;
    function editView() {
      const returnTo = operation === 'remove' ? remove : archive;
      operation = 'save';
      fields.hidden = false; prompt.hidden = true; save.hidden = false; confirm.hidden = true;
      if (actions) actions.hidden = false;
      confirm.removeAttribute('data-team-confirm-delete');
      error.hidden = true;
      (returnTo || form.elements.name).focus();
    }
    cancel.onclick = () => {if (!prompt.hidden) editView(); else close();};
    function ask(next) {
      if (busy || !editable(ctx)) return;
      operation = next;
      const deleting = next === 'remove', typed = deleting && isArea;
      fields.hidden = true; prompt.hidden = false; save.hidden = true; actions.hidden = true;
      confirm.hidden = false; error.hidden = true;
      confirm.textContent = deleting ? 'Eliminar '+type.single : archiveAction;
      confirm.toggleAttribute('data-team-confirm-delete',deleting);
      confirm.disabled = typed;
      if (word) {wordLabel.hidden = !typed; word.value = '';}
      const title = prompt.querySelector('strong'), description = prompt.querySelector('p');
      if (deleting) {
        title.textContent = '¿Eliminar '+(isPerson?'a':type.article)+' «'+entry.name+'»?';
        let impact;
        if (isArea) {
          confirmedMembers = M.areaMemberIds(ctx.state,entry.id);
          confirmedSubareas = M.areaSubareaIds(ctx.state,entry.id);
          const count = confirmedMembers.length, subs = confirmedSubareas.length;
          const archived = M.directory(ctx.state).people.filter(p=>p.areaId===entry.id && p.archived).length;
          impact = 'Se eliminará esta área '+(M.scopeOf(entry)==='external'?'externa':'interna')+
            (count?' junto con '+count+(count===1?' persona registrada':' personas registradas')+(archived?' ('+archived+(archived===1?' archivada)':' archivadas)'):''):', que no tiene personas registradas')+
            (subs?'. También se eliminarán sus subáreas ('+subs+')':'')+'.';
        } else if (isPerson) {
          impact = 'Se eliminará a esta persona del directorio.';
        } else {
          confirmedMembers = M.subareaMemberIds(ctx.state,entry.id);
          impact = 'Se eliminará la subárea. Sus integrantes ('+confirmedMembers.length+') seguirán en '+parent.name+', asignados directamente al área.';
        }
        description.textContent = impact+(isArea?' Se retirará de los equipos con los que la compartiste.':'')+' Las menciones a las entradas eliminadas quedarán como texto. Esta eliminación es permanente.';
        (typed ? word : cancel).focus();
      } else {
        title.textContent = '¿'+archiveAction+' «'+entry.name+'»?';
        const group = isArea ? 'El área y sus integrantes' : 'La subárea y sus integrantes';
        description.textContent = entry.archived
          ? (isPerson ? 'La persona volverá a aparecer al escribir @.' : group+' volverán a sugerirse al escribir @ según su estado.')
          : (isPerson ? 'La persona dejará de sugerirse en las nuevas menciones.' : group+' dejarán de sugerirse en las nuevas menciones.')+' Las referencias anteriores se conservarán.';
        if (isArea && !entry.archived) description.textContent += ' También se retirará de los equipos con los que la compartiste.';
        confirm.focus();
      }
    }
    if (archive) archive.onclick = () => ask('archive');
    if (remove) remove.onclick = () => ask('remove');
    if (word) word.oninput = () => { confirm.disabled = word.value !== 'BORRAR'; };
    dialog.addEventListener('cancel',event=>{if (busy) event.preventDefault();});
    dialog.addEventListener('close',()=>{
      dialog.remove();
      const scopeButton = stage.querySelector('[data-team-scope="'+targetScope+'"]');
      if (scopeButton && scopeButton.getAttribute('aria-pressed')==='false') scopeButton.click();
      const selector = '[data-team-edit-'+kind+']';
      const current = [...stage.querySelectorAll(selector)].find(node => node.getAttribute(selector.slice(1,-1)) === targetId);
      (current || (trigger.isConnected ? trigger : stage.querySelector('[data-team-add-area]')))?.focus({preventScroll:true});
    },{once:true});
    async function persist() {
      if (busy || !editable(ctx)) return;
      if (operation === 'remove' && isArea && word.value !== 'BORRAR') return;
      const values = {name:form.elements.name.value,areaId:form.elements.areaId?.value || parent?.id,scope:form.elements.scope?.value,role:form.elements.role?.value,
        subareaId:form.elements.subareaId?.value,detail:form.elements.detail?.value,email:form.elements.email?.value};
      const apply = state => {
        if (entry) {
          const list = M.directory(state)[isArea?'areas':isPerson?'people':'subareas'] || [];
          const current = list.find(item => item.id === entry.id);
          if (!current || ['name','archived','areaId','scope','role','detail','email','subareaId'].some(key => current[key] !== entry[key])) {
            throw new Error('Esta entrada cambió. Vuelve a abrirla antes de guardar.');
          }
        }
        if (operation === 'remove') M.remove(state,kind,entry.id,confirmedMembers,confirmedSubareas);
        else if (operation === 'archive') M.setArchived(state,kind,entry.id,!entry.archived);
        else targetId = M.save(state,kind,entry?.id,values);
      };
      try {
        apply({...ctx.state});
        busy = true; form.inert = true; form.setAttribute('aria-busy','true'); error.hidden = true;
        if (await ctx.mutate(apply)) {
          if (operation === 'save') targetScope = isArea ? values.scope : M.scopeOf(areas.find(area=>area.id===values.areaId));
          dialog.close();
          ctx.toast(operation === 'archive' ? (entry.archived?'Entrada reactivada.':'Entrada archivada.') :
            type.single[0].toLocaleUpperCase('es')+type.single.slice(1)+(operation==='remove'?' eliminada.':' guardada.'));
        } else throw new Error('No se guardó el cambio. Tus datos siguen en el formulario.');
      } catch (err) {
        error.textContent = err.message || 'No se pudo guardar la entrada.'; error.hidden = false;
      } finally {
        busy = false; form.inert = false; form.removeAttribute('aria-busy');
      }
    }
    form.onsubmit = event=>{event.preventDefault(); if (operation === 'save') persist();};
    confirm.onclick = () => { if (operation !== 'save') persist(); };
    document.body.append(dialog); dialog.showModal(); form.elements.name.focus();
    if (isArea && !entry) suggestSharedAreas(dialog,ctx);
  }

  function render(stage,ctx) {
    const active = M.entries(ctx.state);
    const areaCount = active.filter(entry=>entry.kind==='area').length;
    const peopleCount = active.filter(entry=>entry.kind==='person').length;
    stage.innerHTML = '<div class="jt-view"><header class="jt-head"><h1>Equipo</h1></header>'+
      '<div class="jt-catalog"><button class="panel jt-block" type="button" data-team-open-groups>'+
      '<span class="jt-block-icon">'+icon('team',23)+'</span><span class="jt-block-text"><strong>Mis equipos</strong><small data-team-groups-summary>Integrantes, objetivos y trabajo compartido</small></span>'+icon('chevron-right',16)+'</button>'+
      '<button class="panel jt-block" type="button" data-team-open-areas>'+
      '<span class="jt-block-icon">'+icon('org-chart',23)+'</span><span class="jt-block-text"><strong>Áreas</strong>'+
      '<small>'+areaCount+(areaCount===1?' área':' áreas')+' · '+peopleCount+(peopleCount===1?' persona':' personas')+'</small></span>'+
      icon('chevron-right',16)+'</button></div></div>';
    const summary=stage.querySelector('[data-team-groups-summary]');
    if(summary && window.JCollab) Promise.resolve().then(()=>window.JCollab.loadIndex()).then(({teams,invitations})=>{
      if(!summary.isConnected || (!teams.length && !invitations.length))return;
      const count=teams.length+(teams.length===1?' equipo':' equipos');
      summary.textContent=count+(invitations.length?' · '+invitations.length+(invitations.length===1?' invitación pendiente':' invitaciones pendientes'):'');
      if(invitations.length)summary.classList.add('jt-pending-invites');
    }).catch(()=>{ /* El acceso al directorio también funciona sin colaboración. */ });
    stage.onclick = event => {
      if (event.target.closest('[data-team-open-areas]')) ctx.navigate('teamAreas');
      else if (event.target.closest('[data-team-open-groups]')) ctx.navigate('teamGroups');
    };
  }

  function renderDirectory(stage,ctx,scope) {
    const shared=Boolean(ctx.space?.id);
    const previousScope = stage.querySelector('[data-team-scope][aria-pressed="true"]')?.dataset.teamScope;
    const {areas,people,subareas = []} = M.directory(ctx.state);
    const hasInternal=areas.some(area=>M.scopeOf(area)==='internal');
    scope ||= previousScope || (shared && areas.length && !hasInternal ? 'external' : 'internal');
    const canEdit = !shared && editable(ctx);
    const areasById = new Map(areas.map(area=>[area.id,area]));
    const subsById = new Map(subareas.map(subarea=>[subarea.id,subarea]));
    const peopleById = new Map(people.map(person=>[person.id,person]));
    const scoped = areas.filter(area=>M.scopeOf(area)===scope).sort(byName);
    const members = new Map(scoped.map(area=>[area.id,[]]));
    for (const person of people) members.get(person.areaId)?.push(person);
    for (const list of members.values()) list.sort(byName);
    const areaSubs = new Map(scoped.map(area=>[area.id,[]]));
    for (const subarea of subareas) areaSubs.get(subarea.areaId)?.push(subarea);
    for (const list of areaSubs.values()) list.sort(byName);
    // Un nombre ocupa una sola fila de directorio. Cada fuente histórica conserva su ID y sus contactos.
    const bucketKey=area=>shared ? M.areaNameKey(area.name) : area.id;
    const buckets=new Map();
    for (const area of scoped) {
      const key=bucketKey(area);
      if (!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key).push(area);
    }
    const previousArea = stage.querySelector('[data-team-area-filter]')?.value;
    const filters = {
      query:stage.querySelector('[data-team-query]')?.value || '',
      area:previousScope === scope && buckets.has(previousArea) ? previousArea : '',
      status:stage.querySelector('[data-team-status]')?.value || 'active'
    };
    const fold = text => text.normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es-PE');
    const acceptsStatus = archived => filters.status==='all' || (filters.status==='archived')===archived;
    function personRow(person) {
      const contents = icon('user',15)+'<span class="jt-person-text"><span>'+esc(person.name)+'</span>'+(person.role?'<small>'+esc(person.role)+'</small>':'')+(shared && person.email?'<small>'+esc(person.email)+'</small>':'')+(person.detail ? '<span class="jt-person-detail">'+esc(person.detail)+'</span>' : '')+'</span>'+(person.archived?'<small>Archivada</small>':'');
      if (!canEdit) return '<li><span class="jt-person">'+contents+'</span></li>';
      return '<li><button type="button" class="jt-person" aria-label="Editar a '+esc(person.name)+'" data-team-edit-person="'+esc(person.id)+'">'+contents+icon('pencil',12)+'</button></li>';
    }
    function personList(rows) {
      return '<ul class="jt-people">'+rows.map(personRow).join('')+'</ul>';
    }
    function subareaBlock(area,subarea,rows) {
      return '<section class="jt-subarea" data-team-subarea="'+esc(subarea.id)+'"><div class="jt-subarea-head"><h4>'+esc(subarea.name)+'</h4>'+
        (subarea.archived?'<small class="jt-flag">Archivada</small>':'')+
        (canEdit?'<div class="jt-actions">'+(!subarea.archived&&!area.archived?'<button type="button" class="jt-add" data-team-add-person="'+esc(area.id)+'" data-subarea-id="'+esc(subarea.id)+'">'+icon('plus',14)+' Persona</button>':'')+
          '<button type="button" class="icon-btn jt-edit" data-team-edit-subarea="'+esc(subarea.id)+'" aria-label="Editar subárea '+esc(subarea.name)+'">'+icon('pencil',14)+'</button></div>':'')+
        '</div>'+(rows.length?personList(rows):'')+'</section>';
    }
    function areaBlock(area,rows,children,grouped) {
      const contacts=(rows.length?personList(rows):'')+children.join('')+
        (!rows.length && !children.length?'<p class="jt-no-people">Sin personas visibles en esta área.</p>':'');
      if (grouped) return '<section class="jt-area-source" data-team-area="'+esc(area.id)+'"><h4 class="jt-area-owner">Compartida por '+
        esc(area.ownerName)+'</h4>'+contacts+'</section>';
      return '<article class="jt-area" data-team-area="'+esc(area.id)+'"><div class="jt-area-head"><h3>'+esc(area.name)+'</h3>'+
        (shared && area.ownerName?'<small class="jt-area-owner">Compartida por '+esc(area.ownerName)+'</small>':'')+
        (area.archived?'<small class="jt-flag">Archivada</small>':'')+
        (canEdit?'<div class="jt-actions">'+(!area.archived?'<button type="button" class="jt-add" data-team-share-area="'+esc(area.id)+'" aria-label="Compartir '+esc(area.name)+' con equipos">'+icon('team',15)+' Compartir</button>'+
        '<button type="button" class="jt-add" data-team-add-subarea="'+esc(area.id)+'">'+icon('plus',15)+' Subárea</button>'+
        '<button type="button" class="jt-add" data-team-add-person="'+esc(area.id)+'">'+icon('plus',15)+' Persona</button>':'')+
        '<button type="button" class="icon-btn jt-edit" data-team-edit-area="'+esc(area.id)+'" title="Editar área" aria-label="Editar área '+esc(area.name)+'">'+icon('pencil',15)+'</button></div>':'')+
        '</div>'+contacts+'</article>';
    }
    function results() {
      const terms = fold(filters.query.trim()).split(/\s+/).filter(Boolean);
      const matches = text => terms.every(term=>text.includes(term));
      const byGroup = new Map();
      let peopleCount = 0;
      for (const area of scoped) {
        const key=bucketKey(area);
        if (filters.area && filters.area !== key) continue;
        const name = fold([area.name,shared && area.ownerName].filter(Boolean).join(' '));
        const matchedPeople = new Map();
        for (const person of members.get(area.id)) {
          const subarea = subsById.get(person.subareaId);
          const content = [name,subarea?.name,person.name,person.role,person.email,person.detail].filter(Boolean).join(' ');
          if (!acceptsStatus(area.archived || subarea?.archived || person.archived) || !matches(fold(content))) continue;
          const key = person.subareaId || '';
          if (!matchedPeople.has(key)) matchedPeople.set(key,[]);
          matchedPeople.get(key).push(person);
          peopleCount++;
        }
        const children = [];
        for (const subarea of areaSubs.get(area.id)) {
          const rows = matchedPeople.get(subarea.id) || [];
          if (rows.length || (acceptsStatus(area.archived || subarea.archived) && matches(name+' '+fold(subarea.name)))) {
            children.push(subareaBlock(area,subarea,rows));
          }
        }
        const direct = matchedPeople.get('') || [];
        if (direct.length || children.length || (acceptsStatus(area.archived) && matches(name))) {
          if (!byGroup.has(key)) byGroup.set(key,[]);
          byGroup.get(key).push(areaBlock(area,direct,children,buckets.get(key).length>1));
        }
      }
      const articles=Array.from(byGroup,([key,parts])=>buckets.get(key).length===1 ? parts[0] :
        '<article class="jt-area"><div class="jt-area-head"><h3>'+esc(buckets.get(key)[0].name)+'</h3></div>'+parts.join('')+'</article>');
      const filtered = !!(filters.query || filters.area || filters.status!=='active');
      const count = articles.length+(articles.length===1?' área':' áreas')+' · '+peopleCount+(peopleCount===1?' persona':' personas');
      const empty = !scoped.length ? 'Aún no hay '+groups[scope].toLocaleLowerCase('es-PE')+(shared?' compartidas con este equipo':' registradas') :
        !filtered ? 'No hay áreas activas en este grupo' : 'Sin coincidencias con estos filtros';
      return {html:articles.join('') || '<div class="jt-empty"><strong>'+empty+'</strong></div>',count,filtered};
    }
    const initial = results();
    const statusChoices = [['active','Activos'],['archived','Archivados'],['all','Todos']];
    stage.innerHTML = '<div class="jt-view"><button type="button" class="jt-back" data-team-back>'+icon('chevron-left',15)+' Volver a Equipo</button>'+
      '<header class="jt-head jt-directory-head"><div><h1>Áreas</h1>'+(shared?'<small class="wg-sub">'+esc(ctx.space.name)+' · Directorio compartido</small>':'')+'</div>'+
      (canEdit?'<button class="btn primary" type="button" data-team-add-area>'+icon('plus',16)+' Nueva área</button>':'')+'</header>'+
      '<section class="panel jt-panel" aria-label="'+groups[scope]+'"><div class="jt-sections" role="group" aria-label="Tipo de área">'+
      Object.entries(groups).map(([value,label])=>'<button type="button" data-team-scope="'+value+'" aria-pressed="'+(value===scope)+'">'+label+'</button>').join('')+'</div>'+
      '<div class="jt-filters'+(shared?' jt-shared-filters':'')+'" role="search" aria-label="Buscar y filtrar el directorio"><label class="jt-query"><span class="jt-label">Buscar</span><span class="jt-search-box">'+icon('search',16)+
      '<input type="search" data-team-query placeholder="Área, subárea, persona, cargo o detalle" value="'+esc(filters.query)+'" autocomplete="off"></span></label>'+
      '<label><span class="jt-label">Área</span><select data-team-area-filter><option value="">Todas las áreas</option>'+Array.from(buckets,([key,areas])=>
        '<option value="'+esc(key)+'"'+(filters.area===key?' selected':'')+'>'+esc(areas[0].name)+'</option>').join('')+'</select></label>'+
      (shared?'':'<label><span class="jt-label">Estado</span><select data-team-status>'+statusChoices.map(([key,text])=>
        '<option value="'+key+'"'+(filters.status===key?' selected':'')+'>'+text+'</option>').join('')+'</select></label>')+'</div>'+
      '<div class="jt-filter-summary"><span role="status" data-team-count>'+initial.count+'</span><button type="button" data-team-reset'+(initial.filtered?'':' hidden')+'>Limpiar filtros</button></div>'+
      '<div data-team-results>'+initial.html+'</div></section></div>';
    const input = stage.querySelector('[data-team-query]');
    const areaFilter = stage.querySelector('[data-team-area-filter]');
    const statusFilter = stage.querySelector('[data-team-status]');
    function updateResults() {
      filters.query = input.value;
      filters.area = areaFilter.value;
      filters.status = statusFilter?.value || 'active';
      const next = results();
      stage.querySelector('[data-team-results]').innerHTML = next.html;
      stage.querySelector('[data-team-count]').textContent = next.count;
      stage.querySelector('[data-team-reset]').hidden = !next.filtered;
    }
    input?.addEventListener('input', updateResults);
    areaFilter?.addEventListener('change', updateResults);
    statusFilter?.addEventListener('change', updateResults);
    stage.onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-team-reset')) {
        input.value=''; areaFilter.value=''; if (statusFilter) statusFilter.value='active';
        updateResults(); input.focus({preventScroll:true}); return;
      }
      if (button.hasAttribute('data-team-back')) {
        ctx.navigate('team');
        stage.querySelector('[data-team-open-areas]')?.focus({preventScroll:true});
        return;
      }
      if (button.hasAttribute('data-team-scope')) {
        const value = button.dataset.teamScope;
        if (value!==scope) {
          renderDirectory(stage,ctx,value);
          stage.querySelector('[data-team-scope="'+value+'"]')?.focus({preventScroll:true});
        }
        return;
      }
      if (shared || !editable(ctx)) return;
      if (button.hasAttribute('data-team-share-area')) window.JSharedAreas.open(ctx,areasById.get(button.dataset.teamShareArea),button);
      else if (button.hasAttribute('data-team-add-area')) openForm(stage,ctx,'area',null,'',scope,button);
      else if (button.hasAttribute('data-team-add-subarea')) openForm(stage,ctx,'subarea',null,button.dataset.teamAddSubarea,scope,button);
      else if (button.hasAttribute('data-team-add-person')) openForm(stage,ctx,'person',null,button.dataset.teamAddPerson,scope,button,button.dataset.subareaId);
      else if (button.hasAttribute('data-team-edit-subarea')) openForm(stage,ctx,'subarea',subsById.get(button.dataset.teamEditSubarea),'',scope,button);
      else if (button.hasAttribute('data-team-edit-area')) openForm(stage,ctx,'area',areasById.get(button.dataset.teamEditArea),'',scope,button);
      else if (button.hasAttribute('data-team-edit-person')) openForm(stage,ctx,'person',peopleById.get(button.dataset.teamEditPerson),'',scope,button);
    };
  }
  window.JTeam = {render,renderDirectory};
})();
