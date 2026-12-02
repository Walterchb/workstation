/* Equipos de la cuenta. Cada lectura y cada cambio se autorizan en el servidor. */
(() => {
  'use strict';
  const {esc, icon} = window.JUI;
  const lanes = window.JModel.noteLanes;
  const roles = {admin:'Administrador',member:'Miembro'};
  const tabs = {activities:'Actividades',notes:'Notas',goals:'Objetivos',members:'Integrantes'};
  const compare = new Intl.Collator('es-PE',{sensitivity:'base',numeric:true}).compare;
  const when = new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',dateStyle:'medium',timeStyle:'short'});
  const watchers=new Set();
  const canEdit = ctx => ctx.canEdit?.() !== false;
  const group = () => window.JCollab;
  const plural = (n, one, many) => n+' '+(n === 1 ? one : many);
  const empty = text => '<p class="wg-empty">'+esc(text)+'</p>';
  const option = (id,label,selected) => '<option value="'+esc(id)+'"'+(id===selected?' selected':'')+'>'+esc(label)+'</option>';
  const field = (label,element) => '<label class="jcat-field">'+esc(label)+element+'</label>';
  const button = (action,label,value='',primary=false) => '<button type="button" class="btn'+(primary?' primary':'')+'" data-wg-action="'+action+'" value="'+esc(value)+'">'+esc(label)+'</button>';
  const back = (label,action) => '<button type="button" class="jt-back" data-wg-action="'+action+'">'+icon('chevron-left',15)+esc(label)+'</button>';
  function stamp(value) {
    const date = new Date(value);
    return value && !Number.isNaN(date.getTime()) ? when.format(date) : '';
  }
  function day(value) {
    return value && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? window.JModel.formatDate(value,{day:'numeric', month:'short',year:'numeric'}) : '';
  }
  function participants(team) {
    const names = new Map(team.records.map(row=>[row.authorId,row.authorName]));
    for (const member of team.members) names.set(member.id,member.name);
    return [...names].sort((a,b)=>compare(a[1],b[1]));
  }
  function title(row) {return row.data?.title || (row.kind==='note'?'Nota':'Actividad');}
  function recordDate(row) {return row.data.date || row.data.reviewDate || '';}
  function sortRecords(a,b) {
    return recordDate(b).localeCompare(recordDate(a)) || compare(title(a),title(b)) || compare(a.authorName,b.authorName);
  }
  function activities(rows) {
    return '<div class="wg-records">'+rows.slice().sort(sortRecords).map(row=>{
      const data=row.data, slots=(data.segments || []).map(s=>s.start+(s.end?'–'+s.end:'')).join(' · ');
      const meta=[day(recordDate(row)),row.authorName,slots].filter(Boolean);
      return '<button class="wg-record" type="button" data-wg-action="record" value="'+esc(row.id)+'"><span class="wg-record-copy"><strong>'+esc(title(row))+'</strong>'+
        '<small>'+esc(meta.join(' · '))+'</small></span>'+(data.status?'<span class="wg-status">'+esc(data.status)+'</span>':'')+icon('chevron-right',15)+'</button>';
    }).join('')+'</div>';
  }
  function noteCard(team,row,editable) {
    const d=row.data;
    const owner=row.assigneeId && team.members.find(m=>m.id===row.assigneeId);
    return '<article class="wg-note" data-wg-note="'+esc(row.id)+'"'+(editable?' draggable="true"':'')+'>'+
      '<button type="button" data-wg-action="record" class="wg-note-open" value="'+esc(row.id)+'"><strong>'+esc(title(row))+'</strong>'+
      (d.body?'<span class="wg-excerpt">'+esc(d.body)+'</span>':'')+'</button><small>'+esc(row.authorName)+'</small>'+
      (owner?'<small>Responsable · '+esc(owner.name)+'</small>':'')+(d.reviewDate?'<small>Revisión · '+esc(day(d.reviewDate))+'</small>':'')+
      (editable?'<label class="wg-move">Mover a<select data-wg-move="'+esc(row.id)+'">'+Object.entries(lanes).map(([id,label])=>option(id,label,d.lane)).join('')+'</select></label>':'')+'</article>';
  }
  function board(team,rows,editable) {
    return '<div class="wg-board">'+Object.entries(lanes).map(([id,label])=>{
      const cards=rows.filter(row=>row.data.lane===id);
      return '<section class="wg-lane" data-wg-lane="'+id+'" aria-label="'+esc(label)+'"><h3>'+esc(label)+' <small>'+cards.length+'</small></h3>'+
        cards.map(row=>noteCard(team,row,editable)).join('')+'</section>';
    }).join('')+'</div>';
  }
  function inviteUrl() {
    const url = new URL(location.href);
    url.search=''; url.hash='equipos'; return url.href;
  }
  function inviteMessage(team) {
    return 'Te invito a '+team.name+' en Workance. Ingresa con la cuenta de este correo y acepta la invitación en Equipo → Mis equipos.\n\n'+inviteUrl();
  }
  function invitationItem(team,inv) {
    const href='mailto:'+encodeURIComponent(inv.email)+'?subject='+encodeURIComponent('Invitación a '+team.name+' en Workance')+'&body='+encodeURIComponent(inviteMessage(team));
    return '<li><div class="wg-person"><strong>'+esc(inv.displayName || inv.email)+'</strong><small>'+esc([inv.displayName?inv.email:'',roles[inv.role]].filter(Boolean).join(' · '))+'</small></div>'+
      '<div class="wg-actions"><a class="wg-link" href="'+esc(href)+'">Abrir correo</a>'+button('copy','Copiar enlace',inv.id)+button('revoke','Revocar',inv.id)+'</div></li>';
  }
  function memberPanel(team,ctx,userId) {
    const admin=team.role==='admin' && canEdit(ctx);
    const adminCount=team.members.filter(m=>m.role==='admin').length;
    const members=team.members.slice().sort((a,b)=>compare(a.name,b.name));
    const lastSelf=team.role==='admin' && adminCount===1;
    return '<section class="panel wg-panel"><div class="wg-panel-head"><h2>Integrantes</h2>'+
      (admin?'<div class="wg-actions">'+button('rename','Renombrar equipo')+button('invite','Invitar persona','',true)+'</div>':'')+'</div><ul class="wg-people">'+members.map(member=>{
        const self=member.id===userId, last=member.role==='admin' && adminCount===1;
        return '<li><span class="wg-person-icon">'+icon('user',17)+'</span><div class="wg-person"><strong>'+esc(member.name)+(self?' <small>(tú)</small>':'')+'</strong><small>'+esc(roles[member.role])+'</small></div>'+
          (admin&&!last?'<div class="wg-actions">'+button('role',member.role==='admin'?'Hacer miembro':'Hacer administrador',member.id)+(!self?button('remove','Retirar',member.id):'')+'</div>':'')+'</li>';
      }).join('')+'</ul></section>'+
      (admin && team.invitations.length?'<section class="panel wg-panel"><div class="wg-panel-head"><h2>Invitaciones pendientes</h2></div><ul class="wg-people">'+team.invitations.map(inv=>invitationItem(team,inv)).join('')+'</ul></section>':'')+
      (canEdit(ctx)?(lastSelf?'<p class="wg-help">Para salir, designa antes a otro administrador.</p>':button('leave','Salir del equipo')):'');
  }
  function goalPanel(team,editable) {
    return '<section class="panel wg-panel"><div class="wg-panel-head"><h2>Objetivos del equipo</h2>'+
      (editable && team.role==='admin'?button('goal','Nuevo objetivo','',true):'')+'</div>'+
      (team.goals.length?'<div class="wg-records">'+team.goals.slice().sort((a,b)=>compare(a.title,b.title)).map(g=>{
        const count=team.records.filter(r=>r.goalId===g.id).length;
        return '<button type="button" class="wg-record" data-wg-action="show-goal" value="'+esc(g.id)+'"><span class="wg-goal-icon">'+icon('target',20)+'</span><span class="wg-record-copy"><strong>'+esc(g.title)+'</strong><small>'+plural(count,'aporte compartido','aportes compartidos')+'</small></span>'+icon('chevron-right',15)+'</button>';
      }).join('')+'</div>':empty('El equipo todavía no tiene objetivos.'))+'</section>';
  }

  function teamContent(team,ui,ctx,userId) {
    const tab=ui.tab, editable=canEdit(ctx);
    const tabBar='<div class="wg-tabs" role="group" aria-label="Vista del equipo">'+Object.entries(tabs).map(([id,label])=>
      '<button type="button" data-wg-action="tab" value="'+id+'" aria-pressed="'+(tab===id)+'">'+label+'</button>').join('')+'</div>';
    let contents;
    if (tab==='members') contents=memberPanel(team,ctx,userId);
    else if (tab==='goals') contents=goalPanel(team,editable);
    else {
      const people=participants(team),goals=team.goals;
      if (!people.some(([id])=>id===ui.member)) ui.member='';
      if (!goals.some(g=>g.id===ui.goal)) ui.goal='';
      const filters='<div class="wg-filters">'+field('Integrante','<select data-wg-filter="member">'+option('','Todos los integrantes',ui.member)+people.map(([id,name])=>option(id,name,ui.member)).join('')+'</select>')+
        field('Objetivo','<select data-wg-filter="goal">'+option('','Todos los objetivos',ui.goal)+goals.map(g=>option(g.id,g.title,ui.goal)).join('')+'</select>')+'</div>';
      const rows=team.records.filter(row=>row.kind===(tab==='notes'?'note':'activity')&&(!ui.member||row.authorId===ui.member)&&(!ui.goal||row.goalId===ui.goal));
      if (tab==='notes') contents=filters+(!rows.length?empty(ui.member||ui.goal?'Ninguna nota coincide con los filtros.':'Comparte una nota desde tu tablero para verla aquí.'):'')+board(team,rows,editable);
      else contents=filters+'<section class="panel wg-panel">'+(rows.length?activities(rows):empty(ui.member||ui.goal?'Ninguna actividad coincide con los filtros.':'Comparte una actividad desde Detalle de fila para iniciar el historial del equipo.'))+'</section>';
    }
    return back('Mis equipos','list')+'<header class="jt-head jt-directory-head"><div><h1>'+esc(team.name)+'</h1><small class="wg-sub">'+esc(roles[team.role])+' · '+plural(team.members.length,'integrante','integrantes')+'</small></div>'+button('refresh','Actualizar')+'</header>'+tabBar+contents;
  }
  function teamsList(idx,ctx) {
    return back('Equipo','home')+'<header class="jt-head jt-directory-head"><h1>Mis equipos</h1><div class="wg-actions">'+button('refresh','Actualizar')+
      (canEdit(ctx)?button('create','Crear equipo','',true):'')+'</div></header>'+
      (idx.invitations.length?'<section class="panel wg-panel"><div class="wg-panel-head"><h2>Invitaciones recibidas</h2></div><ul class="wg-people">'+idx.invitations.map(inv=>
        '<li><div class="wg-person"><strong>'+esc(inv.teamName)+'</strong><small>'+esc(roles[inv.role])+'</small></div>'+(canEdit(ctx)?'<div class="wg-actions">'+button('decline','Rechazar',inv.id)+button('accept','Aceptar',inv.id,true)+'</div>':'')+'</li>').join('')+'</ul></section>':'')+
      '<section class="panel wg-panel"><div class="wg-panel-head"><h2>Equipos a los que pertenezco</h2></div>'+
      (idx.teams.length?'<div class="wg-records">'+idx.teams.map(team=>
        '<button type="button" data-wg-action="team" class="wg-record" value="'+esc(team.id)+'"><span class="wg-goal-icon">'+icon('team',20)+'</span><span class="wg-record-copy"><strong>'+esc(team.name)+'</strong><small>'+esc(roles[team.role])+'</small></span>'+icon('chevron-right',16)+'</button>').join('')+'</div>':empty('Tus equipos aparecerán aquí cuando crees uno o aceptes una invitación.'))+'</section>';
  }

  let dialogNumber=0;
  function modal(heading,editable=false) {
    const box=document.createElement('dialog');
    const headingId='wg-heading-'+(++dialogNumber);
    box.className='jcat-dialog wg-dialog'; box.dataset.wgDialog='';
    if (editable) box.dataset.editDialog='';
    box.setAttribute('aria-labelledby',headingId);
    box.innerHTML='<header><h2 id="'+headingId+'">'+esc(heading)+'</h2><button type="button" class="icon-btn" data-wg-close aria-label="Cerrar">'+icon('x',18)+'</button></header><div class="wg-body"></div>';
    const close=()=>{if(!box.hasAttribute('aria-busy')) box.close();};
    box.querySelector('[data-wg-close]').onclick=close;
    box.addEventListener('cancel',evt=>{if(box.hasAttribute('aria-busy')) evt.preventDefault();});
    box.addEventListener('close',()=>box.remove(),{once:true});
    (document.querySelector('.shell-content') || document.body).append(box); box.showModal();
    return {box,body:box.querySelector('.wg-body'),close};
  }
  function setError(node,message) { node.textContent=message; node.hidden=!message; }
  function formDialog(ctx,heading,fields,submitLabel,apply,onReady) {
    if (!canEdit(ctx)) return;
    const {box,body,close}=modal(heading,true);
    body.innerHTML='<form><div class="wg-fields">'+fields+'<p class="jcat-error" data-wg-error role="alert" hidden></p></div>'+
      '<footer><button type="button" class="btn" data-wg-cancel>Cancelar</button><button type="submit" class="btn primary">'+esc(submitLabel)+'</button></footer></form>';
    const form=body.querySelector('form');
    form.querySelector('[data-wg-cancel]').onclick=close;
    onReady?.(form);
    (form.querySelector('input:not([type=hidden]),select,textarea') || form.querySelector('[data-wg-cancel]')).focus();
    form.onsubmit=async evt=>{
      evt.preventDefault();
      if (!canEdit(ctx)||box.hasAttribute('aria-busy')||!form.reportValidity()) return;
      const input=Object.fromEntries(new FormData(form));
      const error=form.querySelector('[data-wg-error]');
      setError(error,''); form.inert=true; box.setAttribute('aria-busy','true');
      try {await apply(input);box.removeAttribute('aria-busy');box.close();}
      catch(err){setError(error,err.message || 'No se pudo guardar el cambio.');}
      finally{form.inert=false;box.removeAttribute('aria-busy');}
    };
  }

  function contactPicker(ctx,save) {
    const contacts=window.JTeamModel.entries(ctx.state).filter(p=>p.kind==='person').sort((a,b)=>compare(a.name,b.name));
    const names=new Map(contacts.map(p=>[p.id,p]));
    const select=field('Contacto de Áreas','<select name="contact">'+option('','Ingresar correo directamente','')+contacts.map(p=>option(p.id,[p.name,p.areaName,p.subareaName].filter(Boolean).join(' · '),'')).join('')+'</select>');
    const mail=field('Correo de la cuenta Workance','<input type="email" name="email" required maxlength="254" autocomplete="off" placeholder="nombre@empresa.com">');
    const role=field('Rol','<select name="role">'+option('member','Miembro','member')+option('admin','Administrador','member')+'</select>');
    formDialog(ctx,'Invitar persona',select+mail+role+'<p class="wg-help">La invitación aparecerá en Mis equipos cuando la persona ingrese con este correo verificado. Después podrás compartirle el enlace.</p>','Crear invitación',values=>save({
      email:values.email.trim(),role:values.role,displayName:names.get(values.contact)?.name || ''
    }),form=>{form.elements.contact.onchange=()=>{
      const contact=names.get(form.elements.contact.value);
      form.elements.email.value=contact?.email || '';form.elements.email.focus();
    };});
  }

  function reset() {
    for (const stop of [...watchers]) stop();
    document.querySelectorAll('dialog[data-wg-dialog]').forEach(box=>{if(box.open)box.close();box.remove();});
    document.querySelectorAll('.wg-view').forEach(node=>node.remove());
  }
  function observeVisibility(node,refresh) {
    const tick=()=>{if(!node.isConnected){stop();return;}if(!document.hidden) refresh();};
    const interval=window.setInterval(tick,30000);
    function stop() {
      watchers.delete(stop);window.clearInterval(interval);window.removeEventListener('focus',tick);
      document.removeEventListener('visibilitychange',tick);window.removeEventListener('workance:teams-changed',tick);
    }
    window.addEventListener('focus',tick);
    document.addEventListener('visibilitychange',tick);window.addEventListener('workance:teams-changed',tick);
    watchers.add(stop);return stop;
  }
  function readFields(pairs,data) {
    return '<dl class="wg-details">'+pairs.filter(([,content])=>content).map(([label,value,mentionField])=>
      '<div'+(['Contexto','Comentario','Nota'].includes(label)?' class="wg-wide"':'')+'><dt>'+esc(label)+'</dt><dd>'+(mentionField && window.JMentions ? window.JMentions.render(data,mentionField) : esc(value))+'</dd></div>').join('')+'</dl>';
  }
  function detail(team,row) {
    const d=row.data,goal=team.goals.find(g=>g.id===row.goalId),assignee=team.members.find(m=>m.id===row.assigneeId);
    const meta=[['Autor',row.authorName],['Equipo',team.name],['Objetivo',goal?.title]];
    if(row.kind==='note') {
      const mover=typeof row.lastMovedBy==='string' && team.members.find(m=>m.id===row.lastMovedBy);
      meta.push(['Columna',lanes[d.lane]],['Responsable',assignee?.name],['Tema',d.topic],['Revisión',day(d.reviewDate)],
        ['Último movimiento',[row.lastMovedByName||mover?.name,stamp(row.lastMovedAt)].filter(Boolean).join(' · ')],['Nota',d.body]);
    } else {
      meta.push(['Fecha',day(d.date)],['Horario',(d.segments || []).map(s=>s.start+(s.end?'–'+s.end:' (sin cierre)')).join(' · ')],
        ['Estado',d.status],['Hecho',typeof d.done==='boolean'?(d.done?'Sí':'No'):''],['Origen',d.origin],['Prioridad',d.priority],['Categoría',d.category],['Reunión',d.meeting?'Sí':''],['Contexto',d.context,'context'],['Comentario',d.comment,'comment']);
    }
    const related=row.kind==='activity'?team.records.filter(r=>r.kind==='activity' && r.id!==row.id && (r.threadId||r.id)===(row.threadId||row.id)):[];
    const comments=(row.updates || []).slice().sort((a,b)=>String(a.createdAt).localeCompare(String(b.createdAt)));
    return readFields(meta,d)+(related.length?'<section class="wg-related"><h3>Actividades vinculadas</h3>'+activities(related)+'</section>':'')+
      '<section class="wg-updates"><h3>Actualizaciones</h3>'+(comments.length?'<ol>'+comments.map(c=>
        '<li><strong>'+esc(c.authorName)+'</strong> <small>'+esc(stamp(c.createdAt))+'</small><p>'+esc(c.text)+'</p></li>').join('')+'</ol>':
        '<p class="wg-help">Aún no hay actualizaciones firmadas.</p>')+'</section>';
  }
  function accessDetail(ctx,teamId,id,isGoal) {
    if (!teamId || !id) return Promise.resolve(false);
    const {box,body}=modal(isGoal?'Objetivo del equipo':'Registro del equipo');
    if(canEdit(ctx) && !isGoal) box.dataset.editDialog='';
    body.innerHTML='<div class="wg-focus" role="status">Cargando…</div><div data-wg-thread></div>';
    const panel=body.querySelector('.wg-focus'),thread=body.querySelector('[data-wg-thread]');
    let saved='',reading=0,stop=()=>{},active=true,lastTeam,posting=false;
    box.addEventListener('close',()=>{active=false;stop();},{once:true});
    function recordButton(event) {
      const button=event.target.closest('[data-wg-action="record"]');
      if(button) openRecord(ctx,teamId,button.value);
    }
    panel.addEventListener('click',recordButton);
    async function refresh() {
      const request=++reading;
      try {
        const team=await group().loadTeam(teamId);
        if(!active || !box.isConnected || request!==reading) return false;
        const entry=isGoal?team.goals.find(g=>g.id===id):team.records.find(r=>r.id===id);
        if(!entry) throw new Error('Este registro ya no está disponible para tu cuenta.');
        lastTeam=team;thread.inert=false;
        const markup=isGoal?'<p class="wg-sub">'+esc(team.name)+'</p>'+((team.records.some(r=>r.goalId===id))?
          activities(team.records.filter(r=>r.goalId===id)):empty('El equipo todavía no ha vinculado aportes a este objetivo.')):detail(team,entry);
        if(saved!==markup || panel.hasAttribute('role')) {
          panel.innerHTML=markup;saved=markup;panel.removeAttribute('role');
          box.querySelector('h2').textContent=isGoal?entry.title:title(entry);
        }
        if (!isGoal && canEdit(ctx) && !thread.childElementCount) {
          thread.innerHTML='<form class="wg-comment" data-wg-comment-form><label class="jcat-field">Añadir actualización<textarea rows="3" name="text" required maxlength="4000"></textarea></label>'+
            '<p class="jcat-error" role="alert" hidden></p><button type="submit" class="btn primary">Publicar actualización</button></form>';
          const form=thread.querySelector('form'),error=form.querySelector('[role=alert]');
          form.onsubmit=async e=>{
            e.preventDefault();
            const text=form.elements.text.value.trim();
            if(!canEdit(ctx)||!lastTeam||posting||!form.reportValidity()) return;
            if(!text){setError(error,'Escribe una actualización.');return;}
            posting=true;setError(error,'');form.inert=true;box.setAttribute('aria-busy','true');
            try {
              await group().run('comment',{teamId:lastTeam.id,recordId:id,text});
              form.elements.text.value='';await refresh();ctx.toast('Actualización publicada.');
            } catch(err) {setError(error,err.message);await refresh();}
            finally{posting=false;form.inert=false;box.removeAttribute('aria-busy');}
          };
        }
        return true;
      } catch(err) {
        if(!active || !box.isConnected || request!==reading) return false;
        if (err.code==='NETWORK' || err.code==='RATE_LIMIT') {
          lastTeam=null;saved='';thread.inert=true;
          panel.innerHTML='<p class="wg-help" role="status"></p>'+button('retry','Reintentar');
          panel.querySelector('p').textContent=err.message || 'No se pudo actualizar el registro.';
          panel.querySelector('button').onclick=()=>refresh();
          return false;
        }
        active=false;box.close();ctx.toast(err.message || 'No se pudo abrir el registro del equipo.');return false;
      }
    }
    stop=observeVisibility(box,()=>{if(!posting)refresh();});
    return refresh();
  }
  function openRecord(ctx,teamId,recordId) {return accessDetail(ctx,teamId,recordId,false);}
  function openGoal(ctx,teamId,goalId) {return accessDetail(ctx,teamId,goalId,true);}

  function render(stage,ctx) {
    const previous=stage.querySelector('.wg-view');
    const user=ctx.user?.id||'';
    const ui=previous && previous.dataset.user===user?{...previous.dataset}:{id:'',tab:'activities',member:'',goal:''};
    if(!Object.hasOwn(tabs,ui.tab))ui.tab='activities';
    stage.innerHTML='<div class="jt-view wg-view" aria-live="off"><p class="wg-empty" role="status">Cargando equipos…</p></div>';
    const host=stage.querySelector('.wg-view'); host.dataset.user=user;
    let idx=null,team=null,reading=0,working=false,signature='',drag=null;
    function active(){return host.isConnected;}
    function persistView(){for(const name of ['id','tab','member','goal'])host.dataset[name]=ui[name]||'';}
    function paint(){
      if(!active()||!idx)return;
      const old=document.activeElement;
      const keys=['wgAction','wgFilter','wgMove'];
      const key=old && host.contains?.(old) && keys.find(k=>old.dataset[k]);
      const target=key && old.dataset[key], value=old?.value;
      host.innerHTML=team?teamContent(team,ui,ctx,idx.userId):teamsList(idx,ctx);
      persistView();
      if(key) {
        const matching=[...host.querySelectorAll('button,select')].find(node=>
          node.dataset[key]===target && (key!=='wgAction' || node.value===value));
        if(matching) matching.focus({preventScroll:true});
        else {const heading=host.querySelector('h1');heading.tabIndex=-1;heading.focus({preventScroll:true});}
      }
    }
    async function refresh(force=false) {
      const seq=++reading,id=ui.id;
      try {
        const next=await group().loadIndex();
        if(seq!==reading||!active())return;
        const allowed=id && next.teams.some(t=>t.id===id);
        const data=allowed?await group().loadTeam(id):null;
        if(seq!==reading||!active())return;
        if(id && !allowed){ui.id='';ui.member='';ui.goal='';ui.tab='activities';}
        idx=next;team=data;
        const stamp=JSON.stringify([next,data,ui,canEdit(ctx)]);
        if(force||signature!==stamp){signature=stamp;paint();}
      } catch(err) {
        if(seq!==reading||!active())return;
        idx=null;team=null;signature='';
        host.innerHTML=back('Equipo','home')+'<header class="jt-head"><h1>Mis equipos</h1></header><section class="panel wg-panel"><p class="wg-empty" role="status">'+
          esc(err.message || 'No se pudieron cargar tus equipos.')+'</p><div class="wg-retry">'+button('refresh','Reintentar')+'</div></section>';
      }
    }
    async function change(action,args,message) {
      if(working || !canEdit(ctx) || !active()) throw new Error('La edición no está disponible.');
      working=true;host.setAttribute('aria-busy','true');
      try {
        const res=await group().run(action,args);
        if(action==='create' && res?.id) {ui.id=res.id;ui.tab='members';ui.member='';ui.goal='';}
        if(action==='accept' && idx) {ui.id=idx.invitations.find(i=>i.id===args.id)?.teamId || '';ui.tab='activities';}
        if(action==='leave') {ui.id='';ui.member='';ui.goal='';}
        if(message)ctx.toast(message);
        await refresh(true);return res;
      } catch(err){await refresh(true);throw err;}
      finally{working=false;host.removeAttribute('aria-busy');}
    }
    function confirm(title,description,label,handler) {
      formDialog(ctx,title,'<p class="wg-help">'+esc(description)+'</p>',label,handler);
    }
    async function move(recordId,status) {
      const row=team?.records.find(r=>r.id===recordId && r.kind==='note');
      if(!row || !Object.hasOwn(lanes,status) || status===row.data.lane || !canEdit(ctx))return;
      await change('move_note',{teamId:team.id,recordId:row.id,status,version:row.version},'Nota movida.');
    }
    host.addEventListener('change',async e=>{
      const part=e.target.dataset.wgFilter;
      if(part==='member'||part==='goal'){ui[part]=e.target.value;paint();return;}
      if(e.target.dataset.wgMove)try{await move(e.target.dataset.wgMove,e.target.value);}catch(err){ctx.toast(err.message);}
    });
    host.addEventListener('dragstart',e=>{
      const note=e.target.closest('[data-wg-note]');
      if(!note||!canEdit(ctx))return;
      drag=note.dataset.wgNote;
      e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',drag);
    });
    const clearDrag=()=>{drag=null;host.querySelectorAll('.wg-drag-over').forEach(el=>el.classList.remove('wg-drag-over'));};
    host.addEventListener('dragover',e=>{
      const lane=e.target.closest('[data-wg-lane]');
      if(!drag || !lane || !canEdit(ctx))return;
      e.preventDefault();e.dataTransfer.dropEffect='move';
      host.querySelectorAll('.wg-drag-over').forEach(el=>el.classList.remove('wg-drag-over'));lane.classList.add('wg-drag-over');
    });
    host.addEventListener('drop',async e=>{
      const lane=e.target.closest('[data-wg-lane]'),id=drag;clearDrag();
      if(!lane||!id)return;
      e.preventDefault();try{await move(id,lane.dataset.wgLane);}catch(err){ctx.toast(err.message);}
    });
    host.addEventListener('dragend',clearDrag);
    host.addEventListener('click',async event=>{
      const pressed=event.target.closest('[data-wg-action]');
      if(!pressed || working)return;
      const action=pressed.dataset.wgAction,id=pressed.value;
      try {
        if(action==='home'){ctx.navigate('team');return;}
        if(action==='list'||action==='team'){
          ui.id=action==='team'?id:'';ui.tab='activities';ui.member='';ui.goal='';
          await refresh(true);return;
        }
        if(action==='refresh'){await refresh(true);return;}
        if(action==='tab'&&team&&Object.hasOwn(tabs,id)){ui.tab=id;paint();return;}
        if(action==='record'&&team){await openRecord(ctx,team.id,id);return;}
        if(action==='show-goal'&&team){await openGoal(ctx,team.id,id);return;}
        if(!canEdit(ctx)||!idx)return;
        if(action==='create') {
          formDialog(ctx,'Crear equipo',field('Nombre del equipo','<input name="name" required maxlength="120" autocomplete="off">'),'Crear equipo',
            ({name})=>change('create',{name:name.trim()},'Equipo creado.'));
        } else if(action==='accept') await change('accept',{id},'Ya formas parte del equipo.');
        else if(action==='decline') confirm('Rechazar invitación','La invitación se retirará de tu bandeja.','Rechazar',()=>change('decline',{id},'Invitación rechazada.'));
        else if(team) {
          const teamId=team.id;
          if(action==='leave'){
            confirm('Salir de '+team.name,'Tus aportes anteriores conservarán tu nombre. Al salir perderás acceso al equipo.','Salir del equipo',()=>change('leave',{teamId},'Saliste del equipo.'));
            return;
          }
          if(team.role!=='admin')return;
          if(action==='invite') contactPicker(ctx,values=>change('invite',{teamId,...values},'Invitación creada. Puedes compartir el enlace desde Invitaciones pendientes.'));
          else if(action==='rename') formDialog(ctx,'Renombrar equipo',field('Nombre del equipo','<input name="name" value="'+esc(team.name)+'" required maxlength="120">'),'Guardar nombre',
            ({name})=>change('rename',{teamId,name:name.trim()},'Nombre actualizado.'));
          else if(action==='goal') formDialog(ctx,'Nuevo objetivo',field('Nombre del objetivo','<input name="title" maxlength="120" required autocomplete="off">'),'Crear objetivo',
            ({title})=>change('goal',{teamId,title:title.trim()},'Objetivo creado.'));
          else if(action==='role'||action==='remove'){
            const member=team.members.find(m=>m.id===id);if(!member)return;
            const role=member.role==='admin'?'member':'admin';
            if(action==='role') confirm('Cambiar rol de '+member.name,'Su nuevo rol en '+team.name+' será '+roles[role].toLocaleLowerCase('es')+'.','Cambiar rol',
              ()=>change('role',{teamId,userId:id,role},'Rol actualizado.'));
            else confirm('Retirar a '+member.name,'Perderá acceso a '+team.name+'. Sus aportes anteriores conservarán su autoría.','Retirar integrante',
              ()=>change('remove',{teamId,userId:id},'Integrante retirado.'));
          } else if(action==='revoke') confirm('Revocar invitación','La persona ya no podrá aceptar esta invitación.','Revocar',()=>change('revoke',{id},'Invitación revocada.'));
          else if(action==='copy'){
            try {await navigator.clipboard.writeText(inviteUrl());ctx.toast('Enlace copiado.');}
            catch {const {body}=modal('Enlace de invitación');body.innerHTML=field('Copiar enlace','<input class="wg-url" readonly value="'+esc(inviteUrl())+'">');body.querySelector('input').select();}
          }
        }
      } catch(err){ctx.toast(err.message || 'No se pudo completar la acción.');}
    });
    observeVisibility(host,()=>{if(!working && !drag)refresh();});
    return refresh(true);
  }
  window.JWorkgroups={render,openRecord,openGoal,reset};
})();
