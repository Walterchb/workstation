/* Equipos de la cuenta. Cada lectura y cada cambio se autorizan en el servidor. */
(() => {
  'use strict';
  const {esc, icon} = window.JUI;
  const lanes = window.JModel.noteLanes;
  const roles = {admin:'Administrador',member:'Miembro'};
  const tabs = {members:'Integrantes',goals:'Objetivos'};
  const compare = new Intl.Collator('es-PE',{sensitivity:'base',numeric:true}).compare;
  const when = new Intl.DateTimeFormat('es-PE',{timeZone:'America/Lima',dateStyle:'medium',timeStyle:'short'});
  const watchers=new Set();
  const mounted=new WeakMap();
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
  function inviteUrl() {
    const url = new URL(location.href);
    url.search=''; url.hash='equipos'; return url.href;
  }
  function invitationItem(team,inv) {
    const states={unsent:'Correo pendiente de envío',sending:'Envío en curso',sent:'Correo enviado',failed:'Falló el envío',unconfirmed:'Envío sin confirmar'};
    const state=inv.mailStatus || 'unsent';
    const status=states[state] || states.unsent;
    const send=state==='sending'?'':button('send-invite',state==='sent'||state==='unconfirmed'?'Reenviar correo':state==='failed'?'Reintentar envío':'Enviar correo',inv.id);
    return '<li><div class="wg-person"><strong>'+esc(inv.displayName || inv.email)+'</strong><small>'+esc([inv.displayName?inv.email:'',roles[inv.role]].filter(Boolean).join(' · '))+'</small>'+
      '<small>'+esc(status+(state==='sent'&&inv.sentAt?' · '+stamp(inv.sentAt):''))+'</small></div>'+
      '<div class="wg-actions">'+send+button('copy','Copiar enlace',inv.id)+button('revoke','Revocar',inv.id)+'</div></li>';
  }
  function memberPanel(team,ctx,userId) {
    const admin=team.role==='admin' && canEdit(ctx);
    const adminCount=team.members.filter(m=>m.role==='admin').length;
    const members=team.members.slice().sort((a,b)=>compare(a.name,b.name));
    const lastSelf=team.role==='admin' && adminCount===1;
    return '<section class="panel wg-panel"><div class="wg-panel-head"><h2>Integrantes</h2>'+
      (admin?'<div class="wg-actions">'+button('rename','Renombrar equipo')+button('invite','Invitar persona','',true)+'</div>':'')+'</div><ul class="wg-people">'+members.map(member=>{
        const self=member.id===userId, last=member.role==='admin' && adminCount===1;
        const name=member.name || 'Integrante';
        const parts=name.split(name.includes(',')?',':/\s+/).map(part=>part.trim()).filter(Boolean);
        const initials=parts.slice(0,2).map(part=>Array.from(part)[0]).join('').toLocaleUpperCase('es-PE');
        const photo=member.photo && window.JModel.validProfilePhoto(member.photo)
          ? '<img src="'+esc(member.photo)+'" alt="" loading="lazy" decoding="async">' : '';
        return '<li><span class="wg-member-avatar" aria-hidden="true">'+esc(initials)+photo+'</span><div class="wg-person"><strong>'+esc(name)+(self?' <small>(tú)</small>':'')+'</strong>'+
          (member.email?'<span class="wg-member-email">'+esc(member.email)+'</span>':'')+'<small>'+esc(roles[member.role])+'</small></div>'+
          (admin&&!last?'<div class="wg-actions">'+button('role',member.role==='admin'?'Hacer miembro':'Hacer administrador',member.id)+(!self?button('remove','Retirar',member.id):'')+'</div>':'')+'</li>';
      }).join('')+'</ul></section>'+
      (admin && team.invitations.length?'<section class="panel wg-panel"><div class="wg-panel-head"><h2>Invitaciones pendientes</h2></div><ul class="wg-people">'+team.invitations.map(inv=>invitationItem(team,inv)).join('')+'</ul></section>':'')+
      (canEdit(ctx)?(lastSelf?'<p class="wg-help">Para salir, designa antes a otro administrador.</p>':button('leave','Salir del equipo')):'');
  }
  function goalPanel(team,editable) {
    return '<section class="panel wg-panel"><div class="wg-panel-head"><h2>Objetivos del equipo</h2>'+
      (editable && team.role==='admin'?button('goal','Nuevo objetivo','',true):'')+'</div>'+
      (team.goals.length?'<div class="wg-records">'+team.goals.slice().sort((a,b)=>compare(a.title,b.title)).map(g=>{
        const count=Number(g.count) || 0;
        return '<button type="button" class="wg-record" data-wg-action="show-goal" value="'+esc(g.id)+'"><span class="wg-goal-icon">'+icon('target',20)+'</span><span class="wg-record-copy"><strong>'+esc(g.title)+'</strong><small>'+plural(count,'aporte compartido','aportes compartidos')+'</small></span>'+icon('chevron-right',15)+'</button>';
      }).join('')+'</div>':empty('El equipo todavía no tiene objetivos.'))+'</section>';
  }

  function teamContent(team,ui,ctx,userId) {
    const tab=ui.tab, editable=canEdit(ctx);
    const tabBar='<div class="wg-tabs" role="group" aria-label="Vista del equipo">'+Object.entries(tabs).map(([id,label])=>
      '<button type="button" data-wg-action="tab" value="'+id+'" aria-pressed="'+(tab===id)+'">'+label+'</button>').join('')+
      (ctx.space?.id===team.id?'<button type="button" data-wg-action="areas">Áreas</button>':'')+'</div>';
    const contents=tab==='members'?memberPanel(team,ctx,userId):goalPanel(team,editable);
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
    formDialog(ctx,'Invitar persona',select+mail+role+'<p class="wg-help">Workance enviará la invitación a este correo. La persona podrá aceptarla en Mis equipos con su cuenta verificada.</p>','Invitar',values=>save({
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
  function observeVisibility(node,refresh,teamId,revision) {
    const tick=()=>{if(!node.isConnected){stop();return;}if(!document.hidden) refresh();};
    const detach=typeof MutationObserver==='function' ? new MutationObserver(()=>{if(!node.isConnected)stop();}) : null;
    const unsubscribe=teamId ? group().watchRevision(teamId,tick,tick,revision) : null;
    const interval=teamId ? null : window.setInterval(tick,35000);
    function stop() {
      watchers.delete(stop);detach?.disconnect();unsubscribe?.();window.clearInterval(interval);
      window.removeEventListener('focus',tick);document.removeEventListener('visibilitychange',tick);
      window.removeEventListener('workance:teams-changed',tick);
    }
    if(!teamId){
      window.addEventListener('focus',tick);document.addEventListener('visibilitychange',tick);
      window.addEventListener('workance:teams-changed',tick);
    }
    if(detach && document.body) detach.observe(document.body,{subtree:true,childList:true});
    watchers.add(stop);return stop;
  }
  function timeTable(data) {
    const segments=(data.segments || []).slice().sort((a,b)=>a.start.localeCompare(b.start));
    if (!segments.length) return '<p class="wg-record-unscheduled">'+icon('clock',15)+'Sin horario</p>';
    const {minutes,duration}=window.JModel;
    const total=segments.some(segment=>segment.end)?duration(minutes({segments})):'Sin tramos cerrados';
    return '<table class="ji-record-times"><caption>Tramos registrados</caption><thead><tr><th scope="col">Inicio</th><th scope="col">Cierre</th><th scope="col">Duración</th></tr></thead><tbody>'+
      segments.map(segment=>'<tr><td>'+esc(segment.start)+'</td><td>'+esc(segment.end || 'Sin cierre')+'</td><td>'+
        (segment.end?esc(duration(minutes({segments:[segment]}))):'—')+'</td></tr>').join('')+
      '</tbody><tfoot><tr><th scope="row" colspan="2">Total de tramos con cierre</th><td>'+esc(total)+'</td></tr></tfoot></table>';
  }
  function activityDetail(team,row,goal) {
    const d=row.data;
    const author=team.members.find(member=>member.id===row.authorId)?.name || row.authorName || 'Sin registrar';
    const byline='<div class="wg-record-byline"><span>'+icon('user',15)+'<span class="jd-sr">Autor: </span>'+esc(author)+'</span>'+
      (d.date?'<span>'+icon('calendar',15)+'<time datetime="'+esc(d.date)+'">'+esc(day(d.date))+'</time></span>':'')+
      '<span>'+icon('team',15)+'<span class="jd-sr">Equipo: </span>'+esc(team.name)+'</span></div>';
    const indicators=window.JTeamAgenda.readonlyFields(d);
    const done=typeof d.done==='boolean'?indicators.done+'<span aria-hidden="true">'+(d.done?'Sí':'No')+'</span>':'Sin registrar';
    const color=/^#[a-f0-9]{6}$/i.test(goal?.color)?' style="--wg-goal-color:'+goal.color+'"':'';
    const overview='<dl class="wg-record-overview"><div class="wg-record-goal"'+color+'><dt>Objetivo</dt><dd>'+
      icon('target',16)+esc(goal?.title || 'Sin objetivo de equipo')+'</dd></div><div><dt>Estado</dt><dd>'+(d.status?indicators.status:'Sin registrar')+
      '</dd></div><div><dt>Hecho</dt><dd>'+done+'</dd></div></dl>';
    const annotations=[['context','Contexto','Sin contexto registrado'],['comment','Comentario','Sin comentario registrado']];
    const evidence='<dl class="wg-record-evidence">'+annotations.map(([key,label,missing])=>'<div><dt>'+label+'</dt><dd>'+
      (d[key]?.trim()?(window.JMentions?.render(d,key) ?? esc(d[key])):'<span class="wg-record-missing">'+missing+'</span>')+'</dd></div>').join('')+'</dl>';
    const facts=[['Categoría',d.category],['Origen',d.origin],['Prioridad',d.priority],['Tipo',d.meeting?'Reunión':'']];
    const cells=facts.filter(([,value])=>value).map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value)+'</dd></div>').join('');
    return byline+overview+evidence+(cells?'<dl class="wg-record-classification">'+cells+'</dl>':'')+timeTable(d);
  }
  function detail(team,row) {
    const d=row.data,goal=team.goals.find(g=>g.id===row.goalId);
    let fields;
    if (row.kind==='activity') {
      fields=activityDetail(team,row,goal);
    } else {
      const assignee=team.members.find(m=>m.id===row.assigneeId);
      const mover=team.members.find(m=>m.id===row.lastMovedBy);
      const noteFields=[['Autor',row.authorName],['Equipo',team.name],['Objetivo',goal?.title],['Columna',lanes[d.lane]],
        ['Responsable',assignee?.name],['Tema',d.topic],['Revisión',day(d.reviewDate)],
        ['Último movimiento',[row.lastMovedByName||mover?.name,stamp(row.lastMovedAt)].filter(Boolean).join(' · ')],['Nota',d.body]];
      fields='<dl class="wg-details">'+noteFields.filter(([,value])=>value).map(([label,value])=>
        '<div'+(label==='Nota'?' class="wg-wide"':'')+'><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>';
    }
    const related=team.related || [];
    const comments=(row.updates || []).slice().sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
    if (comments.length || row.kind==='note') {
      fields+='<section class="wg-updates"><h3>'+(row.kind==='activity'?'Actualizaciones firmadas':'Actualizaciones')+'</h3>'+(comments.length?'<ol>'+comments.map(c=>
        '<li><strong>'+esc(c.authorName)+'</strong> <small><time datetime="'+esc(c.createdAt)+'">'+esc(stamp(c.createdAt))+'</time></small><p>'+esc(c.text)+'</p></li>').join('')+'</ol>':
        '<p class="wg-help">Aún no hay actualizaciones firmadas.</p>')+'</section>';
    }
    return fields+(related.length?'<section class="wg-related"><h3>Actividades vinculadas</h3>'+activities(related)+'</section>':'');
  }
  function accessDetail(ctx,teamId,id,isGoal) {
    if (!teamId || !id) return Promise.resolve(false);
    const {box,body}=modal(isGoal?'Objetivo del equipo':'Registro del equipo');
    body.innerHTML='<div class="wg-focus" role="status">Cargando…</div><div data-wg-thread></div>';
    const panel=body.querySelector('.wg-focus'),thread=body.querySelector('[data-wg-thread]');
    let saved='',reading=0,stop=()=>{},active=true,lastTeam,lastEntry,posting=false;
    box.addEventListener('close',()=>{active=false;stop();},{once:true});
    function recordButton(event) {
      const target=event.target.closest('[data-wg-action]');
      if(target?.dataset.wgAction==='record') openRecord(ctx,teamId,target.value);
      if(target?.dataset.wgAction==='retire' && lastTeam && lastEntry) {
        if(isGoal) window.JTeamUnlink?.retireGoal(ctx,lastTeam,id,closeDetail);
        else window.JTeamUnlink?.retireRecord(ctx,lastTeam,lastEntry,closeDetail);
      }
      if(target?.dataset.wgAction==='unlink' && lastTeam && lastEntry) {
        const unlink=window.JTeamUnlink;
        if(isGoal && unlink?.canGoal(ctx,teamId,id,lastTeam.records)) unlink.goal(ctx,teamId,id,closeDetail,lastTeam.records);
        if(!isGoal && lastEntry.kind==='activity' && unlink?.canRecord(ctx,teamId,lastEntry)) unlink.record(ctx,teamId,lastEntry,closeDetail);
      }
    }
    function closeDetail() {
      if (active && box.open) {active=false;box.close();}
    }
    panel.addEventListener('click',recordButton);
    async function refresh() {
      const request=++reading;
      try {
        const team=await group().readView(teamId,isGoal?'goals':'record',isGoal?{goalId:id}:{recordId:id});
        if(!active || !box.isConnected || request!==reading) return false;
        const entry=isGoal?team.goals.find(g=>g.id===id):team.records.find(r=>r.id===id);
        if(!entry) throw new Error('Este registro ya no está disponible para tu cuenta.');
        lastTeam=team;lastEntry=entry;thread.inert=false;
        box.dataset.wgKind=isGoal?'goal':entry.kind;
        box.querySelector('h2').textContent=isGoal?entry.title:title(entry);
        let markup=isGoal?'<p class="wg-sub">'+esc(team.name)+'</p>'+((team.records.some(r=>r.goalId===id))?
          activities(team.records.filter(r=>r.goalId===id)):empty('El equipo todavía no ha vinculado aportes a este objetivo.')):detail(team,entry);
        const unlink=window.JTeamUnlink;
        const retireLabel=isGoal?unlink?.retireGoalLabel?.(ctx,team,id):
          (unlink?.canRetireRecord?.(ctx,team,entry)?'Retirar actividad del equipo':'');
        if (retireLabel) markup+='<div class="wg-record-actions">'+button('retire',retireLabel)+'</div>';
        if (isGoal ? unlink?.canGoal(ctx,teamId,id,team.records) : entry.kind==='activity' && unlink?.canRecord(ctx,teamId,entry)) {
          markup+='<div class="wg-record-actions">'+button('unlink',isGoal?'Desvincular mis aportes':'Desvincular actividad')+'</div>';
        }
        if(saved!==markup || panel.hasAttribute('role')) {
          panel.innerHTML=markup;saved=markup;panel.removeAttribute('role');
        }
        if (!isGoal && entry.kind==='note' && canEdit(ctx) && !thread.childElementCount) {
          box.dataset.editDialog='';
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
          lastTeam=null;lastEntry=null;saved='';thread.inert=true;
          box.querySelector('h2').textContent=isGoal?'Objetivo del equipo':'Registro del equipo';
          panel.innerHTML='<p class="wg-help" role="status"></p>'+button('retry','Reintentar');
          panel.querySelector('p').textContent=err.message || 'No se pudo actualizar el registro.';
          panel.querySelector('button').onclick=()=>refresh();
          return false;
        }
        active=false;box.close();ctx.toast(err.message || 'No se pudo abrir el registro del equipo.');return false;
      }
    }
    return refresh().then(ok=>{if(ok && box.isConnected) stop=observeVisibility(box,()=>{if(!posting)refresh();},teamId,lastTeam.revision);return ok;});
  }
  function openRecord(ctx,teamId,recordId) {return accessDetail(ctx,teamId,recordId,false);}
  function openGoal(ctx,teamId,goalId) {return accessDetail(ctx,teamId,goalId,true);}

  function render(stage,ctx,selectedTeamId) {
    const previous=stage.querySelector('.wg-view');
    const user=ctx.user?.id||'';
    const entry=selectedTeamId || '';
    if(previous && previous.dataset.user===user && previous.dataset.entry===entry && mounted.has(previous)) {
      mounted.get(previous)(ctx);
      return;
    }
    const ui={id:entry,tab:'members'};
    stage.innerHTML='<div class="jt-view wg-view" aria-live="off"><p class="wg-empty" role="status">Cargando equipos…</p></div>';
    const host=stage.querySelector('.wg-view'); host.dataset.user=user;host.dataset.entry=entry;
    host.addEventListener('error',event=>{
      if (event.target.matches?.('.wg-member-avatar img')) event.target.remove();
    },true);
    let idx=null,team=null,reading=0,working=false,painted=null,unwatch=()=>{},observing=null;
    function active(){return host.isConnected && ctx.isCurrentSpace?.()!==false;}
    function persistView(){for(const name of ['id','tab'])host.dataset[name]=ui[name]||'';}
    function paint(){
      const source=team || idx, editable=canEdit(ctx);
      if(!active() || !source || (painted?.source===source && painted.tab===ui.tab && painted.editable===editable)) return;
      painted={source,tab:ui.tab,editable};
      const old=document.activeElement;
      const key=old && host.contains?.(old) && old.dataset.wgAction && 'wgAction';
      const target=key && old.dataset[key], value=old?.value;
      host.innerHTML=team?teamContent(team,ui,ctx,user):teamsList(idx,ctx);
      persistView();
      if(key) {
        const matching=[...host.querySelectorAll('button,select')].find(node=>
          node.dataset[key]===target && (key!=='wgAction' || node.value===value));
        if(matching) matching.focus({preventScroll:true});
        else {const heading=host.querySelector('h1');heading.tabIndex=-1;heading.focus({preventScroll:true});}
      }
    }
    mounted.set(host,newContext=>{ctx=newContext;paint();});
    async function refresh(force=false) {
      const seq=++reading,id=ui.id,tab=ui.tab;
      try {
        // En el espacio seleccionado la consulta de integrantes ya valida el acceso.
        const needIndex=force || !id || (!idx && ctx.space?.id!==id);
        const [next,data]=await Promise.all([
          needIndex?group().loadIndex({refresh:force}):idx,
          // Leemos la ficha al entrar o actualizar: correo y foto de la cuenta pueden cambiar aparte de la revisión del equipo.
          id?group().readView(id,tab==='goals'?'goals':'memberDirectory',{},{preferCache:tab==='goals' && !force}):null
        ]);
        if(seq!==reading||!active())return;
        const allowed=id && (next?next.teams.some(t=>t.id===id):ctx.space?.id===id);
        if(id && !allowed){ui.id='';ui.tab='members';}
        idx=next;team=allowed?data:null;
        const target=team?.id || '';
        if(observing!==target){unwatch();observing=target;unwatch=observeVisibility(host,()=>{if(!working)refresh(true);},target,team?.revision);}
        paint();
      } catch(err) {
        if(seq!==reading||!active())return;
        idx=null;team=null;painted=null;
        if(id && err.code==='ACCESS'){
          host.replaceChildren();
          ui.id='';ui.tab='members';return refresh(true);
        }
        host.innerHTML=back('Equipo','home')+'<header class="jt-head"><h1>Mis equipos</h1></header><section class="panel wg-panel"><p class="wg-empty" role="status">'+
          esc(err.message || 'No se pudieron cargar tus equipos.')+'</p><div class="wg-retry">'+button('refresh','Reintentar')+'</div></section>';
      }
    }
    async function change(action,args,message) {
      if(working || !canEdit(ctx) || !active()) throw new Error('La edición no está disponible.');
      working=true;host.setAttribute('aria-busy','true');
      try {
        const res=await group().run(action,args);
        if(action==='create' && res?.id) {ui.id=res.id;ui.tab='members';}
        if(action==='accept' && idx) {ui.id=idx.invitations.find(i=>i.id===args.id)?.teamId || '';ui.tab='members';}
        if(action==='leave') {ui.id='';}
        if(message)ctx.toast(message);
        await refresh(true);return res;
      } catch(err){await refresh(true);throw err;}
      finally{working=false;host.removeAttribute('aria-busy');}
    }
    async function sendInvitation(args) {
      if(working || !canEdit(ctx) || !active()) throw new Error('La edición no está disponible.');
      working=true;host.setAttribute('aria-busy','true');
      try {
        const result=await window.JStore.sendTeamInvitation(args);
        if(!active())return;
        ctx.toast(result.status==='sent' ? result.reused?'El correo ya se había enviado.':'Correo enviado. La invitación está pendiente de aceptación.' : 'Envío en curso. Puedes consultar el estado en Invitaciones pendientes.');
      } catch(error) {
        if(!active())return;
        if(!error.invitationId)throw error;
        ctx.toast('Invitación pendiente de aceptación. '+error.message);
      } finally {
        working=false;host.removeAttribute('aria-busy');
        if(ctx.isCurrentSpace?.()!==false) group().invalidateTeam?.(args.teamId);
        if(active())await refresh(true);
      }
    }
    function confirm(title,description,label,handler) {
      formDialog(ctx,title,'<p class="wg-help">'+esc(description)+'</p>',label,handler);
    }
    host.addEventListener('click',async event=>{
      const pressed=event.target.closest('[data-wg-action]');
      if(!pressed || working)return;
      const action=pressed.dataset.wgAction,id=pressed.value;
      try {
        if(action==='home'){ctx.navigate('team');return;}
        if(action==='areas' && team && ctx.space?.id===team.id){ctx.navigate('teamAreas');return;}
        if(action==='list'||action==='team'){
          ui.id=action==='team'?id:'';ui.tab='members';
          await refresh();return;
        }
        if(action==='refresh'){await refresh(true);return;}
        if(action==='tab'&&team&&Object.hasOwn(tabs,id)){ui.tab=id;await refresh();return;}
        if(action==='record'&&team){await openRecord(ctx,team.id,id);return;}
        if(action==='show-goal'&&team){await openGoal(ctx,team.id,id);return;}
        if(!canEdit(ctx)||(!idx&&!team))return;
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
          if(action==='invite') contactPicker(ctx,values=>sendInvitation({teamId,...values}));
          else if(action==='send-invite' && team.invitations.some(inv=>inv.id===id)) await sendInvitation({teamId,invitationId:id,resend:true});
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
    return refresh();
  }
  window.JWorkgroups={render,openRecord,openGoal,reset};
})();
