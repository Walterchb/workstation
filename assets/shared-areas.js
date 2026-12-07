/* Cada área se mantiene en el directorio personal del autor y se consulta desde sus equipos. */
(() => {
  'use strict';
  const {esc,icon}=window.JUI;
  const sameSpace=ctx=>ctx.isCurrentSpace?.()!==false;
  const ordered=new Intl.Collator('es-PE',{sensitivity:'base',numeric:true});
  let directoryView=null;

  function project(areas) {
    const directory={areas:[],subareas:[],people:[]};
    for (const {ownerId,ownerName,area,subareas,people} of areas) {
      // Los ID personales pueden coincidir entre cuentas que importaron el mismo directorio.
      const key=id=>JSON.stringify([ownerId,id]);
      directory.areas.push({...area,id:key(area.id),ownerName});
      for (const sub of subareas) directory.subareas.push({...sub,id:key(sub.id),areaId:key(area.id)});
      for (const person of people) directory.people.push({...person,id:key(person.id),areaId:key(area.id),
        ...(person.subareaId?{subareaId:key(person.subareaId)}:{})});
    }
    return directory;
  }

  async function mentionEntries(owner) {
    const store=window.JStore;
    if (!owner || owner!==store.activeOwner()) return [];
    const catalog=await store.teamAreaRequest('mention-catalog',{});
    if (owner!==store.activeOwner()) return [];
    if (catalog?.userId!==owner || !Array.isArray(catalog.areas)) throw new Error('No se pudieron consultar las áreas compartidas.');
    const entries=[];
    for (const source of catalog.areas) {
      if (source.ownerId===owner) continue;
      // La misma referencia conserva su identidad aunque el área llegue por otro equipo.
      const team=project([source]);
      for (const entry of window.JTeamModel.entries({team})) {
        entries.push({...entry,ownerName:source.ownerName,teamNames:source.teamNames});
      }
    }
    return entries;
  }

  async function refresh(view) {
    const {ctx,host}=view;
    const pending=++view.sequence;
    const current=()=>directoryView===view && view.sequence===pending && host.isConnected && sameSpace(ctx);
    try {
      const response=await window.JStore.teamAreaRequest('list',{teamId:ctx.space.id});
      if (!current()) return;
      if (response?.id!==ctx.space.id || !Array.isArray(response.areas)) throw new Error('No se pudo cargar el directorio del equipo.');
      if (response.revision===view.revision && host.querySelector('[data-team-results]')) return;
      const search=host.querySelector('[data-team-query]');
      const focused=search && search===document.activeElement;
      const cursor=focused?search.selectionStart:null;
      window.JTeam.renderDirectory(host,{...ctx,space:{...ctx.space,name:response.name},
        state:{team:project(response.areas)},canEdit:()=>false});
      view.revision=response.revision;
      if (focused) {
        const next=host.querySelector('[data-team-query]');
        next.focus({preventScroll:true});
        try { next.setSelectionRange(cursor,cursor); } catch { /* Un buscador puede gestionar su propio cursor. */ }
      }
    } catch(error) {
      if (!current()) return;
      view.revision=null;
      host.innerHTML='<section class="panel jt-directory-notice"><p role="status">'+esc(error.message || 'No se pudo abrir el directorio del equipo.')+
        '</p><button type="button" class="btn" data-areas-retry>Reintentar</button></section>';
      host.onclick=null;
      host.querySelector('button').onclick=()=>void refresh(view);
    }
  }
  function render(stage,ctx) {
    if (!ctx.space?.id) return;
    if (directoryView?.host.parentElement===stage && directoryView.host.isConnected &&
        directoryView.ctx.user?.id===ctx.user?.id && directoryView.ctx.space.id===ctx.space.id) {
      directoryView.ctx=ctx;return;
    }
    const host=document.createElement('div');
    host.innerHTML='<p class="wg-empty" role="status">Cargando áreas compartidas…</p>';
    stage.onclick=null;
    stage.replaceChildren(host);
    directoryView={host,ctx,sequence:0,revision:null};
    return refresh(directoryView);
  }
  window.addEventListener('workance:space-data-changed',event=>{
    const view=directoryView;
    if (view?.host.isConnected && view.ctx.space.id===event.detail?.teamId && sameSpace(view.ctx)) void refresh(view);
  });
  function leave() {directoryView=null;}

  function open(ctx,area,trigger) {
    if (!area || area.archived || ctx.space?.id || ctx.canEdit?.()===false || !sameSpace(ctx) ||
        document.querySelector('dialog[data-area-share][open]')) return;
    const dialog=document.createElement('dialog');
    dialog.className='jcat-dialog jt-dialog jt-share-dialog';
    dialog.dataset.editDialog='';
    dialog.dataset.areaShare='';
    dialog.setAttribute('aria-labelledby','jt-share-title');
    dialog.innerHTML='<form><header><h2 id="jt-share-title">Compartir área</h2><button class="icon-btn" type="button" data-close aria-label="Cerrar">'+icon('x',18)+'</button></header>'+
      '<div class="jcat-body"><div class="jt-share-preview"></div><fieldset class="jt-share-teams" hidden><legend>Equipos con acceso</legend><div></div></fieldset>'+
      '<p role="status" aria-live="polite" class="jt-share-status"></p></div>'+
      '<footer><button type="button" class="btn" data-cancel>Cancelar</button><button class="btn primary" type="submit" disabled>Guardar acceso</button></footer></form>';
    const form=dialog.querySelector('form'), teams=form.querySelector('fieldset'), options=teams.querySelector('div');
    const preview=form.querySelector('.jt-share-preview'), status=form.querySelector('[role=status]'), save=form.querySelector('[type=submit]');
    const live=()=>dialog.open && sameSpace(ctx);
    let prior=[], stamp='', busy=false, retry=false, teamChoices=[];
    const selected=()=>Array.from(options.querySelectorAll('input:checked'),box=>box.value);
    function update() {
      const chosen=new Set(selected());
      const changed=chosen.size!==prior.length || prior.some(id=>!chosen.has(id));
      save.disabled=!changed;
      save.textContent=!chosen.size && prior.length?'Retirar acceso':!prior.length?'Compartir área':'Guardar acceso';
      const withdrawn=teamChoices.filter(t=>prior.includes(t.id) && !chosen.has(t.id));
      status.textContent=withdrawn.length?'Perderán el acceso al guardar: '+withdrawn.map(t=>t.name).join(', ')+'.':'';
    }
    async function load(message='') {
      stamp='';retry=false;teams.hidden=true;options.replaceChildren();
      save.disabled=true;save.textContent='Guardar acceso';status.textContent='Consultando el acceso del área…';
      try {
        const [mine,catalog]=await Promise.all([window.JStore.teamAreaRequest('mine',{areaId:area.id}),window.JCollab.loadIndex({refresh:true})]);
        if (!live()) return;
        if (mine?.area?.id!==area.id || typeof mine.stamp!=='string' || !Array.isArray(mine.teamIds))
          throw new Error('No se pudo verificar el área.');
        prior=mine.teamIds;stamp=mine.stamp;
        teamChoices=catalog.teams.slice().sort((a,b)=>ordered.compare(a.name,b.name));
        const totals=[mine.subareas.length+(mine.subareas.length===1?' subárea':' subáreas'),mine.people.length+
          (mine.people.length===1?' persona':' personas')].join(' · ');
        preview.innerHTML='<strong>'+esc(mine.area.name)+'</strong><small>'+totals+'</small><p>Los equipos seleccionados podrán consultar las subáreas y personas activas, con sus cargos, correos y detalles registrados. También verán las próximas incorporaciones y los cambios que guardes en esta área.</p>';
        teams.hidden=!teamChoices.length;
        options.innerHTML=teamChoices.map(t=>'<label><input type="checkbox" value="'+esc(t.id)+'"'+(prior.includes(t.id)?' checked':'')+'><span>'+esc(t.name)+'</span></label>').join('');
        update();
        status.textContent=message || (teamChoices.length?'':'Aún no perteneces a ningún equipo.');
      } catch(error) {
        if (!live()) return;
        retry=true;status.textContent=error.message || 'No se pudo consultar el área.';
        save.disabled=false;save.textContent='Reintentar';
      }
    }
    const close=()=>{if(!busy)dialog.close();};
    form.querySelector('[data-cancel]').onclick=close;form.querySelector('[data-close]').onclick=close;
    options.onchange=update;
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!live() || busy || ctx.canEdit?.()===false || save.disabled) return;
      if (retry) {void load();return;}
      const teamIds=selected();
      busy=true;form.inert=true;form.setAttribute('aria-busy','true');status.textContent='Guardando acceso…';
      try {
        await window.JStore.teamAreaRequest('save',{areaId:area.id,teamIds,expectedTeamIds:prior,stamp});
        if (!live()) return;
        window.JCollab.agendaChanged('sharedAreas');
        dialog.close();ctx.toast(teamIds.length?'Acceso al área actualizado.':'Acceso al área retirado.');
      } catch(error) {
        if (!live()) return;
        if(error.code==='CONFLICT') await load('El área o sus equipos cambiaron. Revisa la selección antes de confirmar.');
        else status.textContent=error.message || 'No se pudo guardar el acceso.';
      } finally {busy=false;form.inert=false;form.removeAttribute('aria-busy');}
    };
    dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
    dialog.addEventListener('close',()=>{dialog.remove();if(trigger?.isConnected)trigger.focus({preventScroll:true});},{once:true});
    document.body.append(dialog);dialog.showModal();form.querySelector('[data-cancel]').focus();void load();
  }
  window.JSharedAreas=Object.freeze({render,open,leave,mentionEntries});
})();
