/* Configuración de las referencias a áreas y personas de la cuenta. */
(() => {
  'use strict';
  const M = window.JTeamModel;
  const {esc,icon} = window.JUI;
  const order = new Intl.Collator('es-PE',{sensitivity:'base',numeric:true});
  const byName = (left,right) => order.compare(left.name,right.name);
  const editable = ctx => ctx.canEdit?.() !== false;
  const groups = {internal:'Áreas internas',external:'Áreas externas'};

  function openForm(stage,ctx,kind,entry,initialAreaId,scope,trigger) {
    if (!editable(ctx) || document.querySelector('dialog[data-team-dialog][open]')) return;
    const isArea = kind === 'area';
    const {areas} = M.directory(ctx.state);
    const parent = !isArea && areas.find(area => area.id === (entry?.areaId || initialAreaId));
    const title = isArea ? (entry ? 'Editar área' : 'Nueva área') : (entry ? 'Editar persona' : 'Agregar persona');
    const choices = areas.filter(area => !area.archived || area.id === entry?.areaId).sort(byName);
    const formArea = isArea ? '<label class="jcat-field">Tipo de área<select name="scope">'+
      [['internal','Interna'],['external','Externa']].map(([value,label]) =>
        '<option value="'+value+'"'+(value===scope?' selected':'')+'>'+label+'</option>').join('')+'</select></label>'
      : '<label class="jcat-field"><span>Cargo <span class="jt-optional">(opcional)</span></span><input name="role" autocomplete="off" maxlength="'+M.MAX_NAME+'" value="'+esc(entry?.role || '')+'"></label>'+
        '<label class="jcat-field">Área<select name="areaId" required>'+Object.entries(groups).map(([value,label]) => {
          const items = choices.filter(area=>M.scopeOf(area)===value);
          return items.length ? '<optgroup label="'+label+'">'+items.map(area=>
            '<option value="'+esc(area.id)+'"'+(area.id===parent?.id?' selected':'')+'>'+esc(area.name)+(area.archived?' (archivada)':'')+'</option>').join('')+'</optgroup>' : '';
        }).join('')+'</select></label>';
    const canArchive = !!entry && (!entry.archived || !parent?.archived);
    const archiveAction = entry?.archived ? 'Reactivar' : 'Archivar';
    const dialog = document.createElement('dialog');
    dialog.className = 'jcat-dialog jt-dialog';
    dialog.setAttribute('data-edit-dialog','');
    dialog.setAttribute('data-team-dialog','');
    dialog.setAttribute('aria-labelledby','jt-form-heading');
    dialog.innerHTML = '<form><header><h2 id="jt-form-heading">'+title+'</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar">'+icon('x',18)+'</button></header>'+
      '<div class="jcat-body"><div class="jt-fields"><label class="jcat-field">'+(isArea?'Nombre del área':'Nombre de la persona')+
      '<input name="name" required autocomplete="off" maxlength="'+M.MAX_NAME+'" value="'+esc(entry?.name || '')+'"></label>'+formArea+'</div>'+
      '<div data-archive-prompt hidden><strong></strong><p></p></div><p class="jcat-error" data-error role="alert" hidden></p></div>'+
      '<footer>'+(canArchive?'<button type="button" class="jt-archive" data-team-archive>'+archiveAction+'</button>':'')+
      '<button type="button" class="btn" data-cancel>Cancelar</button><button type="submit" class="btn primary" data-save>Guardar</button>'+
      '<button type="button" class="btn primary" data-team-confirm hidden>'+archiveAction+'</button></footer></form>';
    const form = dialog.querySelector('form');
    const fields = form.querySelector('.jt-fields'), prompt = form.querySelector('[data-archive-prompt]');
    const save = form.querySelector('[data-save]'), archive = form.querySelector('[data-team-archive]');
    const confirm = form.querySelector('[data-team-confirm]'), error = form.querySelector('[data-error]');
    let busy = false;
    let targetId = entry?.id, targetScope = scope;
    function close() {if (!busy) dialog.close();}
    form.querySelector('[data-close]').onclick = close;
    function editView() {
      fields.hidden = false; prompt.hidden = true; save.hidden = false; confirm.hidden = true;
      if (archive) archive.hidden = false;
      error.hidden = true;
      form.elements.name.focus();
    }
    form.querySelector('[data-cancel]').onclick = () => {if (!prompt.hidden) editView(); else close();};
    if (archive) archive.onclick = () => {
      fields.hidden = true; prompt.hidden = false; save.hidden = true; archive.hidden = true; confirm.hidden = false; error.hidden = true;
      prompt.querySelector('strong').textContent = '¿'+archiveAction+' «'+entry.name+'»?';
      prompt.querySelector('p').textContent = entry.archived
        ? (isArea ? 'El área y sus personas activas volverán a aparecer al escribir @.' : 'La persona volverá a aparecer al escribir @.')
        : (isArea ? 'El área y sus personas dejarán de sugerirse en las nuevas menciones. Las referencias anteriores se conservarán.' : 'La persona dejará de sugerirse en las nuevas menciones. Las referencias anteriores se conservarán.');
      confirm.focus();
    };
    dialog.addEventListener('cancel',event=>{if (busy) event.preventDefault();});
    dialog.addEventListener('close',()=>{
      dialog.remove();
      const scopeButton = stage.querySelector('[data-team-scope="'+targetScope+'"]');
      if (scopeButton && scopeButton.getAttribute('aria-pressed')==='false') scopeButton.click();
      const selector = isArea ? '[data-team-edit-area]' : '[data-team-edit-person]';
      const current = [...stage.querySelectorAll(selector)].find(node => node.getAttribute(selector.slice(1,-1)) === targetId);
      (current || (trigger.isConnected ? trigger : stage.querySelector('[data-team-add-area]')))?.focus({preventScroll:true});
    },{once:true});
    async function persist(archiveChange) {
      if (busy || !editable(ctx)) return;
      const values = {name:form.elements.name.value,areaId:form.elements.areaId?.value,scope:form.elements.scope?.value,role:form.elements.role?.value};
      const apply = state => {
        if (entry) {
          const list = M.directory(state)[isArea?'areas':'people'];
          const current = list.find(item => item.id === entry.id);
          if (!current || ['name','archived','areaId','scope','role'].some(key => current[key] !== entry[key])) {
            throw new Error('Esta entrada cambió. Vuelve a abrirla antes de guardar.');
          }
        }
        if (archiveChange) M.setArchived(state,kind,entry.id,!entry.archived);
        else targetId = M.save(state,kind,entry?.id,values);
      };
      try {
        apply({...ctx.state});
        busy = true; form.inert = true; form.setAttribute('aria-busy','true'); error.hidden = true;
        if (await ctx.mutate(apply)) {
          if (!archiveChange) targetScope = isArea ? values.scope : M.scopeOf(areas.find(area=>area.id===values.areaId));
          dialog.close();
          ctx.toast(archiveChange ? (entry.archived?'Entrada reactivada.':'Entrada archivada.') : (isArea?'Área guardada.':'Persona guardada.'));
        } else throw new Error('No se guardó el cambio. Tus datos siguen en el formulario.');
      } catch (err) {
        error.textContent = err.message || 'No se pudo guardar la entrada.'; error.hidden = false;
      } finally {
        busy = false; form.inert = false; form.removeAttribute('aria-busy');
      }
    }
    form.onsubmit = event=>{event.preventDefault(); if (prompt.hidden) persist(false);};
    confirm.onclick = ()=>persist(true);
    document.body.append(dialog); dialog.showModal(); form.elements.name.focus();
  }

  function render(stage,ctx) {
    const {areas,people} = M.directory(ctx.state);
    const activeAreas = new Set(areas.filter(area=>!area.archived).map(area=>area.id));
    const peopleCount = people.filter(person=>!person.archived && activeAreas.has(person.areaId)).length;
    stage.innerHTML = '<div class="jt-view"><header class="jt-head"><h1>Equipo</h1></header>'+
      '<div class="jt-catalog"><button class="panel jt-block" type="button" data-team-open-areas>'+
      '<span class="jt-block-icon">'+icon('building',21)+'</span><span class="jt-block-text"><strong>Otras áreas</strong>'+
      '<small>'+activeAreas.size+(activeAreas.size===1?' área':' áreas')+' · '+peopleCount+(peopleCount===1?' persona':' personas')+'</small></span>'+
      icon('chevron-right',16)+'</button></div></div>';
    stage.onclick = event => {if (event.target.closest('[data-team-open-areas]')) ctx.navigate('teamAreas');};
  }

  function renderDirectory(stage,ctx,scope) {
    scope ||= stage.querySelector('[data-team-scope][aria-pressed="true"]')?.dataset.teamScope || 'internal';
    const showArchived = !!stage.querySelector('[data-team-archived]')?.checked;
    const {areas,people} = M.directory(ctx.state);
    const canEdit = editable(ctx);
    const areasById = new Map(areas.map(area=>[area.id,area]));
    const peopleById = new Map(people.map(person=>[person.id,person]));
    const scoped = areas.filter(area=>M.scopeOf(area)===scope);
    const showArchiveFilter = scoped.some(area=>area.archived) || people.some(person=>person.archived && M.scopeOf(areasById.get(person.areaId))===scope);
    const members = new Map(areas.map(area=>[area.id,[]]));
    for (const person of people) {
      if (showArchived || !person.archived) members.get(person.areaId)?.push(person);
    }
    const visibleAreas = scoped.filter(area=>showArchived || !area.archived).sort(byName);
    function personRow(person) {
      const contents = icon('user',15)+'<span class="jt-person-text"><span>'+esc(person.name)+'</span>'+(person.role?'<small>'+esc(person.role)+'</small>':'')+'</span>'+(person.archived?'<small>Archivada</small>':'');
      if (!canEdit) return '<li><span class="jt-person">'+contents+'</span></li>';
      return '<li><button type="button" class="jt-person" aria-label="Editar a '+esc(person.name)+'" data-team-edit-person="'+esc(person.id)+'">'+contents+icon('pencil',12)+'</button></li>';
    }
    function areaBlock(area) {
      const rows = members.get(area.id).sort(byName);
      return '<article class="jt-area" data-team-area="'+esc(area.id)+'"><div class="jt-area-head"><h3>'+esc(area.name)+'</h3>'+
        (area.archived?'<small class="jt-flag">Archivada</small>':'')+
        (canEdit?'<div class="jt-actions">'+(!area.archived?'<button type="button" class="jt-add" data-team-add-person="'+esc(area.id)+'">'+icon('plus',15)+' Persona</button>':'')+
        '<button type="button" class="icon-btn jt-edit" data-team-edit-area="'+esc(area.id)+'" title="Editar área" aria-label="Editar área '+esc(area.name)+'">'+icon('pencil',15)+'</button></div>':'')+
        '</div>'+(rows.length ? '<ul class="jt-people">'+rows.map(personRow).join('')+'</ul>' : '<p class="jt-no-people">Sin personas visibles en esta área.</p>')+'</article>';
    }
    stage.innerHTML = '<div class="jt-view"><button type="button" class="jt-back" data-team-back>'+icon('chevron-left',15)+' Volver a Equipo</button>'+
      '<header class="jt-head jt-directory-head"><h1>Otras áreas</h1>'+
      (canEdit?'<button class="btn primary" type="button" data-team-add-area>'+icon('plus',16)+' Nueva área</button>':'')+'</header>'+
      '<section class="panel jt-panel" aria-label="'+groups[scope]+'"><div class="jt-sections" role="group" aria-label="Tipo de área">'+
      Object.entries(groups).map(([value,label])=>'<button type="button" data-team-scope="'+value+'" aria-pressed="'+(value===scope)+'">'+label+'</button>').join('')+'</div>'+
      (showArchiveFilter?'<label class="jt-show-archived"><input type="checkbox" data-team-archived'+(showArchived?' checked':'')+'>Mostrar archivados</label>':'')+
      (visibleAreas.length ? visibleAreas.map(areaBlock).join('') :
      '<div class="jt-empty"><strong>'+(scoped.length?'Todas las áreas de este grupo están archivadas':'Aún no hay '+groups[scope].toLocaleLowerCase('es-PE')+' registradas')+'</strong></div>')+'</section></div>';
    stage.onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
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
      if (!editable(ctx)) return;
      if (button.hasAttribute('data-team-add-area')) openForm(stage,ctx,'area',null,'',scope,button);
      else if (button.hasAttribute('data-team-add-person')) openForm(stage,ctx,'person',null,button.dataset.teamAddPerson,scope,button);
      else if (button.hasAttribute('data-team-edit-area')) openForm(stage,ctx,'area',areasById.get(button.dataset.teamEditArea),'',scope,button);
      else if (button.hasAttribute('data-team-edit-person')) openForm(stage,ctx,'person',peopleById.get(button.dataset.teamEditPerson),'',scope,button);
    };
    stage.onchange = event => {
      if (!event.target.matches('[data-team-archived]')) return;
      ctx.render();
      stage.querySelector('[data-team-archived]')?.focus({preventScroll:true});
    };
  }
  window.JTeam = {render,renderDirectory};
})();
