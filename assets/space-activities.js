/* Consulta de actividades y objetivos del equipo. El historial se comparte desde Personal. */
(() => {
  'use strict';
  const esc = text => window.JUI.esc(String(text ?? ''));
  const model = () => window.JModel;
  const titleKey = text => String(text).normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('es-PE');
  let agenda=null, objectives=null, memberId='', memberTeam='', currentBulk=null;
  const active = ctx => !ctx.isCurrentSpace || ctx.isCurrentSpace();
  const option = (id,name,selected) => '<option value="'+esc(id)+'"'+(id===selected?' selected':'')+'>'+esc(name)+'</option>';
  const navigationRead = {preferCache:true};
  const daysLabel = date => model().formatDate(date,{day:'numeric',month:'short',year:'numeric'});
  const clock = row => (row.segments || []).map(segment=>segment.start+'–'+(segment.end||'sin cierre')).join(' · ');
  function authorList(team) {
    const members=new Map(team.members.map(person=>[person.id,person.name]));
    for (const row of team.records) if (!members.has(row.authorId)) members.set(row.authorId,row.authorName);
    return [...members].sort(([idA,nameA],[idB,nameB])=>window.JTeamAgenda.compareMembers({id:idA,name:nameA},{id:idB,name:nameB}));
  }
  function asTask(row,names) {
    return {...row.data,id:row.id,goalId:row.goalId || '',workspaceAuthor:names.get(row.authorId) || row.authorName || 'Integrante',
      segments:row.data.segments || [],workspaceAuthorId:row.authorId,workspaceSourceId:row.sourceId};
  }
  function notice(node,ctx,error,retry) {
    node.replaceChildren();
    const panel=document.createElement('div');
    panel.className='wsa-notice';
    panel.setAttribute('role','status');
    panel.append(document.createTextNode(error?.message || 'No se pudo abrir esta vista del equipo.'));
    const button=document.createElement('button');
    button.type='button';button.className='btn ghost';button.textContent='Reintentar';button.onclick=()=>{ if(active(ctx)) retry(); };
    panel.append(button);node.append(panel);
  }
  function loading(el,text) {
    const host=document.createElement('div');host.className='wsa-view';
    const status=document.createElement('p');status.className='wsa-loading';status.setAttribute('role','status');status.textContent=text;
    host.append(status);el.replaceChildren(host);return host;
  }
  function rangeFor(ctx) {
    if (window.JAgenda.getMode()==='week') {
      const {start,end}=window.JWeek.range(ctx.date);return {from:start,to:end};
    }
    return {from:ctx.date,to:ctx.date};
  }
  function readAgendaWeek(ctx) {
    const {start,end}=window.JWeek.range(ctx.date);
    return window.JCollab.readView(ctx.space.id,'agenda',{from:start,to:end},navigationRead);
  }
  function drawAgenda(view) {
    const {ctx,host,team,tasks}=view;
    if (!host.isConnected || !active(ctx) || !team) return;
    const people=view.people;
    if (memberTeam!==team.id || !people.some(([id])=>id===memberId)) memberId='';
    memberTeam=team.id;
    if (!view.body) {
      host.innerHTML='<div class="wsa-controls"><small class="wsa-scope-hint">Las actividades se actualizan desde Personal.</small><label>Integrante <select data-wsa-member></select></label></div><div class="wsa-agenda"></div>';
      view.body=host.querySelector('.wsa-agenda');
    }
    const members=host.querySelector('[data-wsa-member]');
    if (!members.options.length) members.innerHTML=option('','Todos',memberId)+people.map(([id,name])=>option(id,name,memberId)).join('');
    members.value=memberId;
    members.onchange=()=>{memberId=members.value;drawAgenda(view);};
    const visible=memberId?tasks.filter(task=>task.workspaceAuthorId===memberId):tasks;
    window.JAgenda.render(view.body,{...ctx,state:{version:1,goals:team.goals,tasks:visible},
      openSharedRecord:id=>window.JWorkgroups.openRecord(ctx,team.id,id),
      render:()=>{const now=rangeFor(ctx); if (view.range.from===now.from && view.range.to===now.to) drawAgenda(view);else ctx.render();}});
  }
  function revealSearchResult(view,id) {
    if (agenda!==view || !view.host.isConnected || view.ctx.isCurrentPage?.()===false || !active(view.ctx)) return;
    if (!window.JAgenda.revealSearchTask(id,view.body)) view.ctx.toast('La actividad ya no está disponible en esta jornada del equipo.');
  }

  function openSearchTask(id,day,ctx) {
    memberId='';
    window.JAgenda.openSearchDay(day,ctx);
    const view=agenda;
    if (!view || view.ctx.space.id!==ctx.space.id || view.ctx.date!==day) return;
    if (view.team) revealSearchResult(view,id);
    else view.searchRecordId=id;
  }

  async function renderAgenda(el,ctx) {
    const range=rangeFor(ctx), id=ctx.space.id;
    const key=JSON.stringify([ctx.user?.id,id,range.from,range.to]);
    if (agenda?.key===key && agenda.host.parentElement===el && agenda.host.isConnected) {
      agenda.ctx=ctx;
      if (agenda.team) drawAgenda(agenda);
      return;
    }
    const view={ctx,range,key,host:loading(el,'Cargando actividades del equipo…'),tasks:[]};
    agenda=view;
    try {
      const week=await readAgendaWeek(ctx);
      if (agenda!==view || !view.host.isConnected || !active(ctx)) return;
      const records=week.records.filter(row=>row.kind==='activity' && row.data.date>=range.from && row.data.date<=range.to);
      view.team=week;view.people=authorList({...week,records});
      const names=new Map(view.people);
      view.tasks=records.map(row=>asTask(row,names));
      drawAgenda(view);
      if (view.searchRecordId) revealSearchResult(view,view.searchRecordId);
      window.dispatchEvent(new Event('workance:calendar-markers'));
    } catch(err) {
      if (agenda===view && view.host.isConnected && active(ctx)) {
        agenda=null;notice(view.host,ctx,err,ctx.render);
      }
    }
  }
  function threadInfo(records) {
    const threads=new Map();
    for (const row of records) {
      const key=row.threadId || row.id;
      if (!threads.has(key)) threads.set(key,{key,origin:row,creatorId:null,contributorIds:[],linkedIds:[],linkable:false});
      const thread=threads.get(key);
      if (row.id===key) {
        thread.creatorId=row.authorId;
        thread.origin=row;
      } else if (thread.origin.id!==key && row.data.date<thread.origin.data.date) thread.origin=row;
      if (row.authorId && !thread.contributorIds.includes(row.authorId)) thread.contributorIds.push(row.authorId);
      if (row.linked!==false) thread.linkable=true;
    }
    return threads;
  }

  function activitySharing(info,key,viewerId) {
    const group=info.groups.get(key);
    if (!group) return null;
    const threads=group.keys.map(id=>info.threads.get(id));
    const creators=new Set(), contributors=new Set(), linked=new Set();
    for (const thread of threads) {
      if (thread.creatorId) creators.add(thread.creatorId);
      for (const id of thread.contributorIds) contributors.add(id);
      for (const id of thread.linkedIds) linked.add(id);
    }
    const available=threads.filter(thread=>thread.linkable && !thread.linkedIds.includes(viewerId));
    return {title:group.title,threads,creators,contributors,linked,available};
  }

  function memberRoles(memberId,sharing) {
    const roles=[];
    if (sharing.threads.length===1 && sharing.creators.has(memberId)) roles.push('Creó la actividad');
    else if (sharing.contributors.has(memberId) || sharing.creators.has(memberId)) roles.push('Registró avances');
    if (sharing.linked.has(memberId)) roles.push('En su espacio personal');
    return roles;
  }

  function avatar(view,person,reason='') {
    const name=person.name || 'Integrante';
    const parts=name.split(name.includes(',') ? ',' : /\s+/).map(part=>part.trim()).filter(Boolean);
    const initials=parts.slice(0,2).map(word=>Array.from(word)[0]).join('').toLocaleUpperCase('es-PE');
    const image=view.photos.get(person.id);
    const label=[name,reason].filter(Boolean).join(' · ');
    return '<button type="button" class="wsa-person-avatar" data-team-person="'+esc(person.id)+'" title="'+esc(label)+
      '" aria-label="'+esc('Ver perfil de '+label)+'"><span aria-hidden="true">'+esc(initials || '·')+'</span>'+
      (image ? '<i aria-hidden="true" style="background-image:var(--wsa-photo-'+image+')"></i>' : '')+'</button>';
  }

  function showAudience(view,info,key,trigger) {
    const sharing=activitySharing(info,key,view.ctx.user?.id);
    if (!sharing || !info.pane.isConnected || !active(view.ctx)) return;
    const box=document.createElement('dialog');
    box.className='wsa-audience';box.setAttribute('aria-label','Compartido con '+view.teamName);
    box.innerHTML='<header><div><h2>Compartido con '+esc(view.teamName)+'</h2><p>'+esc(sharing.title)+'</p></div>'+
      '<button type="button" class="icon-btn" data-audience-close aria-label="Cerrar">'+view.ctx.icon('x',17)+'</button></header>'+
      '<ul>'+info.people.filter(person=>person.active!==false).map(person=>{
        const roles=memberRoles(person.id,sharing);
        return '<li>'+avatar(view,person)+'<div><strong>'+esc(person.name)+'</strong><small>'+esc(roles.join(' · ') || 'Puede ver la actividad')+'</small></div></li>';
      }).join('')+'</ul>';
    box.querySelector('[data-audience-close]').onclick=()=>box.close();
    box.addEventListener('close',()=>{box.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});},{once:true});
    info.pane.append(box);box.showModal();
  }

  function updateActivityLinks(view,info) {
    for (const button of info.pane.querySelectorAll('button[data-use-team-activity]')) {
      const sharing=activitySharing(info,button.dataset.useTeamActivity,view.ctx.user?.id);
      if (!sharing) continue;
      const mine=info.confirmed && sharing.linked.has(view.ctx.user?.id);
      const canLink=sharing.available.length>0;
      button.disabled=Boolean(!canLink || !info.confirmed || view.pendingThread);
      button.textContent=!info.confirmed ? (info.unavailable?'Sin verificar':'Consultando…') :
        mine ? (canLink?'En mi Personal · vincular otro':'En mi Personal') : canLink?'Vincular a Personal':'Histórico';
      button.classList.toggle('is-linked',mine);
      button.title=!info.confirmed ? button.textContent : canLink ? 'Vincular un registro de esta actividad con tu espacio personal' :
        mine ? 'Ya tienes esta actividad en tu espacio personal' : 'La actividad de origen se desvinculó del equipo';
    }
  }

  function drawSharing(view,info) {
    const peopleById=new Map(info.people.map(person=>[person.id,person]));
    const members=info.people.filter(person=>person.active!==false);
    for (const cell of info.pane.querySelectorAll('[data-share-activity]')) {
      const key=cell.dataset.shareActivity, sharing=activitySharing(info,key,view.ctx.user?.id);
      if (!sharing) continue;
      const author=sharing.threads.length===1 && peopleById.get(sharing.threads[0].creatorId);
      const byline=cell.closest('summary').querySelector('[data-thread-author]');
      if (author) byline.textContent='Creada por '+author.name+(author.active===false?' · Exintegrante':'');
      else {
        const names=[...sharing.contributors].map(id=>peopleById.get(id)?.name).filter(Boolean);
        byline.textContent=names.length ? 'Avances de '+names.slice(0,2).join(names.length>2?', ':' y ')+(names.length>2?' y '+(names.length-2)+' más':'') : '';
        byline.title=names.join(', ');
      }
      const facesById=new Map();
      for (const id of [...sharing.creators,...sharing.contributors,view.ctx.user?.id]) {
        const person=peopleById.get(id);
        if (person && person.active!==false) facesById.set(id,person);
        if (facesById.size===3) break;
      }
      for (const person of members) {
        if (facesById.size===3) break;
        facesById.set(person.id,person);
      }
      const faces=[...facesById.values()].map(person=>avatar(view,person,memberRoles(person.id,sharing).join(' · '))).join('');
      const more=members.length>3 ? '<button type="button" class="wsa-person-more" data-team-share-more="'+esc(key)+
        '" aria-label="'+esc('Ver los '+members.length+' integrantes con acceso')+'">+'+(members.length-3)+'</button>' : '';
      cell.innerHTML='<span class="wsa-share-faces" aria-label="'+esc('Visible para '+view.teamName)+'">'+faces+more+'</span>'+
        (view.ctx.useTeamActivity ? '<button type="button" class="wsa-link-activity" data-use-team-activity="'+esc(key)+'"></button>' : '');
    }
    updateActivityLinks(view,info);
  }

  async function loadSharing(view,info) {
    const current=()=>objectives===view && view.panels.get(info.goalId)===info && info.pane.isConnected && active(view.ctx);
    if (!current()) return;
    try {
      const data=await window.JStore.teamPeopleRequest('participants',{teamId:view.id,goalId:info.goalId,photoRevision:view.photoRevision});
      if (!current()) return;
      if (data.teamId!==view.id || data.goalId!==info.goalId || data.viewerId!==view.ctx.user?.id || !Array.isArray(data.members) ||
          !Array.isArray(data.threads)) throw new Error('Respuesta incompleta.');
      if (view.photoRevision!=null && Number(data.revision)<Number(view.photoRevision)) throw new Error('El directorio cambió.');
      if (data.photosIncluded!==false) {
        for (const person of data.members) {
          if (person.photo && model().validProfilePhoto(person.photo)) {
            const index=view.photos.get(person.id) || ++view.photoCount;
            view.photos.set(person.id,index);
            view.host.style.setProperty('--wsa-photo-'+index,'url("'+person.photo+'")');
          } else if (view.photos.has(person.id)) {
            view.host.style.removeProperty('--wsa-photo-'+view.photos.get(person.id));view.photos.delete(person.id);
          }
        }
        view.photoRevision=data.revision;
      }
      info.people=data.members;
      const fresh=new Map(data.threads.map(thread=>[thread.threadId,thread]));
      for (const [key,thread] of info.threads) {
        const remote=fresh.get(key);
        if (remote) Object.assign(thread,remote);
        else thread.linkable=false;
      }
      info.confirmed=true;
      info.unavailable=false;
      info.pane.querySelector('.wsa-share-warning')?.remove();
      drawSharing(view,info);
    } catch(error) {
      if (!current()) return;
      if (error.code==='ACCESS' || error.code==='AUTH' || [401,403].includes(error.status)) {
        delete info.pane.dataset.loaded;
        notice(info.pane,view.ctx,error,()=>view.ctx.render());
        return;
      }
      info.unavailable=true;updateActivityLinks(view,info);
      if (info.pane.querySelector('.wsa-share-warning')) return;
      const message=document.createElement('p');
      message.className='wsa-share-warning';message.setAttribute('role','status');
      message.innerHTML='No se pudieron verificar los vínculos personales. <button type="button">Reintentar</button>';
      message.querySelector('button').onclick=()=>{message.remove();void loadSharing(view,info);};
      info.pane.append(message);
    }
  }

  function chooseOrigin(view,info,sharing,trigger) {
    const box=document.createElement('dialog');
    box.className='wsa-audience wsa-origins';
    box.setAttribute('aria-label','Elegir registro para vincular');
    const options=sharing.available.slice().sort((a,b)=>b.origin.data.date.localeCompare(a.origin.data.date) || a.key.localeCompare(b.key));
    box.innerHTML='<header><div><h2>¿Qué registro quieres vincular?</h2><p>'+esc(sharing.title)+'</p></div>'+
      '<button type="button" class="icon-btn" data-cancel aria-label="Cerrar">'+view.ctx.icon('x',17)+'</button></header><ul>'+
      options.map(({key,origin})=>{
        const data=origin.data;
        const label=[daysLabel(data.date),origin.authorName,clock(data)].filter(Boolean).join(' · ');
        return '<li><button type="button" data-origin="'+esc(key)+'"><strong>'+esc(label)+'</strong>'+
          (data.context || data.comment ? '<small>'+esc(data.context || data.comment)+'</small>' : '')+'</button></li>';
      }).join('')+'</ul>';
    box.onclick=event=>{
      const choice=event.target.closest('button');
      if (choice) box.close(choice.dataset.origin || '');
    };
    const result=new Promise(resolve=>box.addEventListener('close',()=>{
      box.remove();if(trigger.isConnected)trigger.focus({preventScroll:true});
      resolve(box.returnValue || null);
    },{once:true}));
    info.pane.append(box);box.showModal();
    return result;
  }

  function attachSharing(view,pane,result,goalId,rows,activities) {
    const people=new Map(result.members.map(member=>[member.id,member]));
    for (const row of rows) if (!people.has(row.authorId)) people.set(row.authorId,{id:row.authorId,name:row.authorName,active:false});
    const groups=new Map();
    for (const [key,group] of activities) {
      const keys=new Set(group.records.map(({record})=>record.workspaceThread || record.id));
      groups.set(key,{title:group.title,keys:[...keys]});
    }
    const info={pane,goalId,groups,people:[...people.values()],threads:threadInfo(rows),confirmed:false};
    view.panels.set(goalId,info);
    drawSharing(view,info);
    pane.onclick=async event=>{
      const button=event.target.closest('button');
      if (!button || !pane.contains(button) || !active(view.ctx)) return;
      if (button.hasAttribute('data-team-person')) {
        event.preventDefault();
        window.JMemberProfile.open(view.ctx,view.id,button.dataset.teamPerson,button);
      } else if (button.hasAttribute('data-team-share-more')) {
        event.preventDefault();showAudience(view,info,button.dataset.teamShareMore,button);
      } else if (button.hasAttribute('data-use-team-activity')) {
        event.preventDefault();
        if (button.disabled || view.pendingThread) return;
        const sharing=activitySharing(info,button.dataset.useTeamActivity,view.ctx.user.id);
        if (!info.confirmed || !sharing?.available.length) return;
        const key=sharing.available.length===1 ? sharing.available[0].key : await chooseOrigin(view,info,sharing,button);
        if (!key || objectives!==view || view.pendingThread || !pane.isConnected || !active(view.ctx)) return;
        const thread=info.threads.get(key);
        if (!thread?.linkable || thread.linkedIds.includes(view.ctx.user.id)) return;
        view.pendingThread=key;updateActivityLinks(view,info);
        try {
          const saved=await view.ctx.useTeamActivity(goalId,key);
          if (saved && pane.isConnected && active(view.ctx)) {
            const linked=info.threads.get(key).linkedIds;
            if (!linked.includes(view.ctx.user.id)) linked.push(view.ctx.user.id);
          }
        } finally {
          view.pendingThread=null;
          if (pane.isConnected && active(view.ctx)) drawSharing(view,info);
        }
      }
    };
    void loadSharing(view,info);
  }

  function updateGoalLinks(view) {
    if (!view.ctx.useTeamGoal || !view.goals) return;
    for (const button of view.host.querySelectorAll('[data-use-team-goal]')) {
      const goal=view.goals.get(button.dataset.useTeamGoal);
      const match=model().teamGoalMatch(view.ctx.state,view.id,goal);
      const labels={new:'Usar en Personal',match:'Vincular con mi objetivo',linked:'Vinculado a Personal',
        ambiguous:'Revisar homónimos',conflict:'Otro vínculo en Personal'};
      button.textContent=labels[match.status];
      button.disabled=Boolean(view.pendingGoal) || !['new','match'].includes(match.status);
      button.title=match.status==='match' ? 'Vincular con «'+match.goal.title+'» de tu agenda personal' :
        match.status==='ambiguous' || match.status==='conflict' ? 'Abre tu objetivo en Personal para revisar el vínculo con este equipo.' : button.textContent;
    }
  }

  async function useGoalInPersonal(ctx,teamId,goalId) {
    const live=()=>ctx.isCurrentPage?.()!==false && active(ctx) && (!ctx.space?.id || ctx.space.id===teamId);
    if (!live()) return;
    if (ctx.canEdit?.()===false) {
      ctx.requestLinkEdit?.(()=>{ if (live() && ctx.canEdit?.()) void useGoalInPersonal(ctx,teamId,goalId); });
      return;
    }
    try {
      const team=await window.JCollab.readView(teamId,'meta',{});
      if (!live() || ctx.canEdit?.()===false) return;
      const goal=team.id===teamId && team.goals.find(item=>item.id===goalId);
      if (!goal) throw new Error('Este objetivo ya no está disponible en el equipo.');
      const saved=await ctx.mutate(state=>model().useTeamGoal(state,teamId,goal));
      if (saved && live()) ctx.toast('Objetivo vinculado a Personal.');
      return Boolean(saved);
    } catch(error) { if (live()) ctx.toast(error.message || 'No se pudo vincular el objetivo.'); }
  }

  async function renderGoals(el,ctx) {
    const id=ctx.space.id;
    const previous=objectives?.id===id && objectives.host.parentElement===el && objectives.host.isConnected ? objectives : null;
    if (previous && !previous.stale) {
      objectives.ctx=ctx;
      updateGoalLinks(objectives);
      for (const info of objectives.panels.values()) updateActivityLinks(objectives,info);
      return;
    }
    const reopen=new Map();
    if (previous) for (const item of previous.host.querySelectorAll('[data-wsa-goal][open]')) {
      reopen.set(item.dataset.wsaGoal,new Set([...item.querySelectorAll('[data-activity-history][open]')].map(row=>row.dataset.activityHistory)));
    }
    const view={id,ctx,host:loading(el,'Cargando objetivos del equipo…'),panels:new Map(),photos:new Map(),photoCount:0};objectives=view;
    try {
      const team=await window.JCollab.readView(id,'goals',{},navigationRead);
      if (objectives!==view || !view.host.isConnected || !active(ctx)) return;
      view.teamName=team.name;
      view.goals=new Map(team.goals.map(goal=>[goal.id,goal]));
      const directory=team.goals.map(goal=>{
        const count=Number(goal.count || 0);
        const accent=/^#[0-9a-f]{6}$/i.test(goal.color || '') ? goal.color : '#667b87';
        const item=`<details class="wsa-goal" data-wsa-goal="${esc(goal.id)}"><summary>
          ${ctx.icon('chevron-right',15)}<span class="ji-dot" style="--ji-color:${accent}" aria-hidden="true"></span>
          <strong>${esc(goal.title)}</strong><span class="ji-goal-count">${count} ${count===1?'registro':'registros'}</span>
          </summary><div class="wsa-goal-history"></div></details>`;
        return ctx.useTeamGoal ? '<div class="wsa-preview-goal">'+item+
          '<button class="btn ghost wsa-use-goal" type="button" data-use-team-goal="'+esc(goal.id)+'"></button></div>' : item;
      }).join('');
      view.host.innerHTML='<div class="ji-page ji-goal-directory"><header class="ji-head"><div><h1>Objetivos generales</h1><p>'+esc(team.name)+'</p></div></header>'+
        '<section class="panel ji-directory-panel wsa-goals">'+(directory || '<div class="ji-no-goals"><h2>Aún no hay objetivos compartidos con este equipo</h2></div>')+'</section></div>';
      updateGoalLinks(view);
      for (const button of view.host.querySelectorAll('[data-use-team-goal]')) {
        button.onclick=async ()=>{
          if (button.disabled || !active(view.ctx)) return;
          view.pendingGoal=true; updateGoalLinks(view);
          try { await view.ctx.useTeamGoal(button.dataset.useTeamGoal); }
          finally {
            view.pendingGoal=false;
            if (view.host.isConnected && active(view.ctx)) updateGoalLinks(view);
          }
        };
      }
      for (const details of view.host.querySelectorAll('[data-wsa-goal]')) {
        const pane=details.querySelector('.wsa-goal-history');
        async function show() {
          if (!details.open || pane.dataset.loaded) return;
          pane.dataset.loaded='loading';pane.textContent='Cargando actividades…';
          try {
            const result=await window.JCollab.readView(id,'goals',{goalId:details.dataset.wsaGoal},navigationRead);
            if (objectives!==view || !active(ctx) || !details.isConnected) return;
            const goalId=details.dataset.wsaGoal, goal=team.goals.find(item=>item.id===goalId);
            const rows=result.records.filter(row=>row.kind==='activity' && row.data.kind!=='space' && row.goalId===goalId);
            const tasks=rows.map(window.JInsights.sharedGoalTask);
            const activities=window.JInsights.renderSharedGoalHistory(pane,goal,tasks,{...view.ctx,teamSharing:true});
            for (const row of pane.querySelectorAll('[data-activity-history]')) {
              if (reopen.get(goalId)?.has(row.dataset.activityHistory)) row.open=true;
            }
            if (rows.length) attachSharing(view,pane,result,goalId,rows,activities);
            const unlink=view.ctx.teamCatalogPreview ? null : window.JTeamUnlink;
            if (unlink?.canGoal(view.ctx,id,goalId,result.records)) {
              const button=document.createElement('button');
              button.type='button';button.className='ji-goal-sheet-link';button.setAttribute('data-unlink-goal','');
              button.textContent='Desvincular mis aportes';
              button.onclick=()=>unlink.goal(view.ctx,id,goalId,()=>{},result.records);
              pane.querySelector('.wsa-goal-actions').append(button);
            }
            const retireLabel=unlink?.retireGoalLabel?.(view.ctx,result,goalId);
            if (retireLabel) {
              const button=document.createElement('button');
              button.type='button';button.className='ji-goal-sheet-link';button.textContent=retireLabel;
              button.setAttribute('data-retire-goal','');
              button.onclick=()=>unlink.retireGoal(view.ctx,result,goalId);
              pane.querySelector('.wsa-goal-actions').append(button);
            }
            pane.dataset.loaded='true';
          } catch(error) { if(objectives===view && pane.isConnected && active(ctx)){delete pane.dataset.loaded;notice(pane,ctx,error,show);} }
        }
        details.addEventListener('toggle',show);
        if (reopen.has(details.dataset.wsaGoal)) details.open=true;
      }
    } catch(error) {if(objectives===view && view.host.isConnected && active(ctx)){objectives=null;notice(view.host,ctx,error,ctx.render);}}
  }
  function historyRows(state,goalId,key) {
    return state.tasks.filter(row=>row.kind!=='space' && row.goalId===goalId && (!key || titleKey(row.title)===key))
      .sort((a,b)=>a.date.localeCompare(b.date) || (a.segments[0]?.start || '24:00').localeCompare(b.segments[0]?.start || '24:00'));
  }
  function shareStatus(row,teamId,goalId) {
    const share=row.share;
    if (!share) return 'new';
    if (share.teamId!==teamId) return 'other';
    if (!share.goalId) return 'link';
    return share.goalId===goalId ? 'already' : 'different';
  }
  const available = status => status==='new' || status==='link';
  function applyHistory(state,goalId,teamId,targetId,chosen) {
    const goal=state.goals.find(g=>g.id===goalId);
    if (!goal) throw new Error('Ya no se encuentra el objetivo personal.');
    const byId=new Map(state.tasks.map(row=>[row.id,row]));
    for (const before of chosen) {
      const row=byId.get(before.id);
      if (!row || row.goalId!==goalId || row.kind==='space') throw new Error('El historial cambió. Revisa de nuevo los registros antes de compartir.');
      const previous={...before};delete previous.share;
      const current={...row};delete current.share;
      if (JSON.stringify(previous)!==JSON.stringify(current) || !['new','link','already'].includes(shareStatus(row,teamId,targetId))) {
        throw new Error('El historial cambió. Revisa de nuevo los registros antes de compartir.');
      }
    }
    for (const before of chosen) {
      const row=byId.get(before.id);
      row.share={...row.share,teamId,goalId:targetId};
    }
    goal.workspaceLinks={...goal.workspaceLinks,[teamId]:targetId};
  }
  async function shareGoal(ctx,goalId,key='') {
    if (ctx.space?.id || ctx.canEdit?.()===false || !active(ctx) || currentBulk?.open) return;
    const goal=ctx.state.goals.find(g=>g.id===goalId); if (!goal) return;
    const rows=historyRows(ctx.state,goalId,key);
    const box=document.createElement('dialog');box.className='wsa-modal';box.dataset.editDialog='';
    box.setAttribute('aria-labelledby','wsa-share-title');currentBulk=box;
    box.innerHTML='<form><header><div><h2 id="wsa-share-title">'+(key?'Compartir actividad e historial':'Compartir objetivo e historial')+'</h2>'+
      '<p>'+esc(key?(rows[0]?.title||goal.title):goal.title)+'</p></div><button type="button" class="icon-btn" data-wsa-close aria-label="Cerrar">'+ctx.icon('x',18)+'</button></header>'+
      '<div class="wsa-bulk-body"><div class="wsa-fields"><label>Equipo<select data-wsa-team disabled></select></label><label>Objetivo del equipo<select data-wsa-target disabled></select></label>'+
      '<label>Historial<select data-wsa-period><option value="all">Todas las fechas</option><option value="range">Rango de fechas</option></select></label></div>'+
      '<div class="wsa-fields" data-wsa-range hidden><label>Desde<input type="date" data-wsa-from></label><label>Hasta<input type="date" data-wsa-to></label></div>'+
      '<div class="wsa-preview" data-wsa-preview></div></div><footer><p role="status" data-wsa-status>Cargando equipos…</p><button class="btn primary" type="submit" disabled>Compartir</button></footer></form>';
    document.body.append(box);box.showModal();box.addEventListener('close',()=>{box.remove();if(currentBulk===box)currentBulk=null;},{once:true});
    const elem=name=>box.querySelector('[data-wsa-'+name+']'), teamField=elem('team'), target=elem('target'), preview=elem('preview');
    const status=elem('status'), submit=box.querySelector('[type=submit]'), form=box.querySelector('form');
    const from=elem('from'),to=elem('to'), range=elem('range');
    from.value=rows[0]?.date || ctx.date; to.value=rows.at(-1)?.date || ctx.date;
    let gen=0,meta=null,busy=false,selected=[],excluded=new Set(), visibleDays=new Map(), totals={};
    function selectionChanged(day) {
      selected=[];
      for (const [date,items] of visibleDays) {
        const eligible=items.filter(item=>item.selectable);
        const included=eligible.filter(({row})=>!excluded.has(row.id));
        selected.push(...included.map(({row})=>row));
        if (!day || day===date) {
          const box=preview.querySelector('[data-wsa-day="'+date+'"]');
          box.indeterminate=included.length>0 && included.length<eligible.length;
          box.checked=Boolean(eligible.length && eligible.length===included.length);
        }
      }
      status.textContent=[selected.length+' seleccionadas',totals.already?totals.already+' ya compartidas':'',totals.other?totals.other+' de otro equipo':'',totals.different?totals.different+' de otro objetivo':''].filter(Boolean).join(' · ');
      submit.disabled=busy || Boolean(key && !selected.length);
      submit.textContent=selected.length ? 'Compartir ('+selected.length+')':'Vincular objetivo';
    }
    const isLive=()=>box.open&&active(ctx);
    elem('close').onclick=()=>{if(!busy)box.close();};
    box.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    function previewRows() {
      selected=[];visibleDays=new Map();totals={};
      if (!meta) {preview.innerHTML='';submit.disabled=true;return;}
      if (target.dataset.requiresChoice==='true' && !target.value) {
        preview.textContent='Hay más de un objetivo del equipo con un nombre equivalente. Selecciona el que corresponde.';
        status.textContent='';submit.disabled=true;return;
      }
      const interval=elem('period').value==='range';range.hidden=!interval;
      if (interval && (!from.value || !to.value || from.value>to.value)) {
        preview.textContent='Selecciona un rango de fechas válido.';submit.disabled=true;status.textContent='';return;
      }
      const days=new Map(),cnt={new:0,link:0,already:0,other:0,different:0};
      for (const row of rows) {
        if (interval && (row.date<from.value || row.date>to.value)) continue;
        const state=shareStatus(row,meta.id,target.value);cnt[state]++;
        const selectable=available(state);
        if (!days.has(row.date)) days.set(row.date,[]);
        days.get(row.date).push({row,state,selectable});
      }
      const titles={new:'Para compartir',link:'Para vincular al objetivo',already:'Ya compartida',other:'Pertenece a otro equipo',different:'Otro objetivo del equipo'};
      preview.innerHTML=[...days].map(([day,items])=>{
        const selectable=items.filter(item=>item.selectable);
        return '<section><label class="wsa-date"><input type="checkbox" data-wsa-day="'+day+'"'+(!selectable.length?' disabled':selectable.every(({row})=>!excluded.has(row.id))?' checked':'')+'><strong>'+esc(daysLabel(day))+'</strong></label>'+
          items.map(({row,state,selectable})=>'<label class="wsa-bulk-row"><input type="checkbox" data-wsa-id="'+esc(row.id)+'"'+(selectable?(excluded.has(row.id)?'':' checked'):' disabled')+'><span><strong>'+esc(row.title)+'</strong><small>'+esc(clock(row)||'Sin horario')+' · '+titles[state]+'</small>'+
            (row.context?'<span>'+window.JMentions.render(row,'context')+'</span>':'')+(row.comment?'<span class="wsa-row-comment">'+window.JMentions.render(row,'comment')+'</span>':'')+'</span></label>').join('')+'</section>';
      }).join('') || '<p class="wsa-empty">No hay registros en estas fechas.</p>';
      visibleDays=days;totals=cnt;selectionChanged();
    }
    async function loadTeam() {
      const token=++gen;meta=null;excluded.clear();previewRows();target.disabled=true;target.innerHTML='';
      if (!teamField.value) {status.textContent='Elige un equipo.';return;}
      status.textContent='Cargando objetivos…';
      try {
        const result=await window.JCollab.readView(teamField.value,'meta',{});
        if (token!==gen || !isLive()) return;
        meta=result;
        const matches=result.goals.filter(g=>model().goalNameKey(g.title)===model().goalNameKey(goal.title));
        const suggested=result.goals.find(g=>g.id===goal.workspaceLinks?.[result.id]) || (matches.length===1 ? matches[0] : null);
        const choose=matches.length>1 && !suggested;
        target.innerHTML=(choose ? option('','Selecciona el objetivo que corresponde','') : '')+
          result.goals.map(g=>option(g.id,g.title,suggested?.id)).join('')+
          (!matches.length?option('','Crear «'+goal.title+'»',suggested?.id || ''):'');
        target.dataset.requiresChoice=String(choose);
        target.value=suggested?.id || '';target.disabled=false;previewRows();
      } catch(error) {if(token===gen && isLive())status.textContent=error.message;}
    }
    teamField.onchange=loadTeam; target.onchange=()=>{excluded.clear();previewRows();};
    elem('period').onchange=previewRows;from.onchange=to.onchange=previewRows;
    preview.onchange=e=>{
      const id=e.target.dataset.wsaId,day=e.target.dataset.wsaDay;
      if (!id && !day) return;
      const section=e.target.closest('section');
      const date=section.querySelector('[data-wsa-day]').dataset.wsaDay;
      const change=checkbox=>{
        if(e.target.checked)excluded.delete(checkbox.dataset.wsaId);else excluded.add(checkbox.dataset.wsaId);
        checkbox.checked=e.target.checked;
      };
      if (day) section.querySelectorAll('[data-wsa-id]:not(:disabled)').forEach(change);
      else change(e.target);
      selectionChanged(date);
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if (busy || !meta || submit.disabled || !isLive() || ctx.canEdit?.()===false) return;
      busy=true;form.inert=true;submit.disabled=true;const chosen=[...selected], teamId=meta.id;
      try {
        const teamGoal=target.value || (await window.JCollab.runSpace('linkGoal',{teamId,title:goal.title,color:goal.color})).id;
        if (!isLive()) return;
        const saved=await ctx.mutate(state=>applyHistory(state,goalId,teamId,teamGoal,chosen));
        if (!saved) {
          status.textContent='El objetivo ya está disponible en '+meta.name+'. Falta confirmar el vínculo con tu historial. Puedes reintentar sin duplicarlo.';
          return;
        }
        ctx.toast(chosen.length?'Historial compartido con '+meta.name+'.':'Objetivo vinculado con '+meta.name+'.');box.close();
      } catch(error) {if(isLive())status.textContent=error.message;}
      finally {busy=false;form.inert=false;if(isLive())submit.disabled=false;}
    };
    try {
      const index=await window.JCollab.loadIndex();
      if(!isLive())return;
      teamField.innerHTML=option('','Selecciona un equipo','')+index.teams.map(t=>option(t.id,t.name,'')).join('');
      teamField.disabled=!index.teams.length;
      if(index.teams.length===1)teamField.value=index.teams[0].id;
      if(index.teams.length) await loadTeam();else status.textContent='Crea un equipo o acepta una invitación en Mis equipos.';
    } catch(error) {if(isLive())status.textContent=error.message;}
  }
  function reset() {
    agenda=null;objectives=null;memberTeam='';memberId='';
    if(currentBulk?.open)currentBulk.close();
  }
  function invalidate(e) {
    const view=agenda?.host.isConnected?agenda:objectives?.host.isConnected?objectives:null;
    if(!view || !active(view.ctx) || (e.detail?.teamId && e.detail.teamId!==view.ctx.space.id))return;
    if (view===objectives) view.stale=true;
    else agenda=null;
    view.ctx.render();
  }
  window.addEventListener?.('workance:space-data-changed',invalidate);
  window.JSpaceActivities=Object.freeze({renderAgenda,openSearchTask,renderGoals,useGoalInPersonal,shareGoal,historyRows,applyHistory,shareStatus,
    prefetchAgenda:ctx=>ctx.space?.id && active(ctx) ? readAgendaWeek(ctx) : Promise.resolve(),
    visibleTasks:id=>agenda?.ctx.space.id===id ? agenda.tasks : [],reset});
})();
