/* Navegación, calendario y confirmación de cambios en el espacio personal. */
(() => {
  'use strict';
  const {icon,esc}=window.JUI;
  const model=window.JModel;
  const store=window.JStore;
  const mobileEdit=window.JMobileEdit;
  const root=document.getElementById('root');
  const titles={agenda:'Actividades',calendar:'Calendario',notes:'Notas',goals:'Objetivos',team:'Equipo',teamAreas:'Áreas',teamGroups:'Mis equipos',analysis:'Análisis',chat:'Chat',categories:'Categorías'};
  const parentViews={categories:'goals',teamAreas:'team',teamGroups:'team'};
  let view='agenda', date=model.today(), calendarMonth=date.slice(0,7);
  let session=null, state=null, saving=false, clockHandle;
  const mark='<img src="./assets/icons/mark.svg" width="37" height="37" alt="">';
  let lastChatView = {};
  let renderedRoute = '', bellTimer = null, bellSpace = '';
  const currentSpace = () => window.JSpaces.current();
  const hasTeam = () => !!currentSpace().id;
  const visibleTasks = () => hasTeam() ? (window.JSpaceActivities.visibleTasks(currentSpace().id) || []) : state.tasks;
  function validContext(ctx) { return !!state && ctx.isCurrentSpace(); }
  function refreshBell(force=false) {
    const button=root.querySelector('[data-reviews]');
    if (!button || !state) return;
    if (!hasTeam()) { clearTimeout(bellTimer);bellTimer=null;bellSpace='';window.JReviews.update(button,state,openCalendarEvent);return; }
    // La primera pintura del módulo tiene prioridad sobre los avisos de fondo.
    if (bellSpace!==currentSpace().id && !force) {
      if (!bellTimer) bellTimer=setTimeout(()=>{bellTimer=null;refreshBell(true);},900);
      return;
    }
    clearTimeout(bellTimer);bellTimer=null;bellSpace=currentSpace().id;
    const ctx=getContext();
    window.JSpaceTools.notices(ctx,force).then(data=>{
      if(validContext(ctx)) window.JReviews.update(button,data,ctx.openCalendarEvent);
    }).catch(()=>{if(validContext(ctx)){button.querySelector('span').hidden=true;}});
  }

  let personalRead = null, personalRefreshPending = false;

  function chatView() {
    if (session?.mode !== 'cloud' || !session.user?.id) return {};
    return view === 'chat' ? lastChatView : window.JChatView.read(parentViews[view] === 'team' ? 'team' : view,date,root.querySelector('.stage'),hasTeam()?null:state);
  }
  window.WorkStationChatContext = Object.freeze({get:chatView});

  function resetChat() {
    lastChatView = {};
    window.JChatWidget.reset();
    window.JChat.reset();
  }

  function notify(message,action) {
    // Dentro de un diálogo modal el aviso se mantiene en la capa visible.
    const host=document.querySelector('dialog[open]') || document.getElementById('notices');
    const node=document.createElement('div');
    node.className='notice';
    node.setAttribute('role','status');
    const content=document.createElement('span');
    content.textContent=message;
    node.append(content);
    if(action) {
      const button=document.createElement('button');
      button.textContent=action.label;
      button.onclick=action.run;
      node.append(button);
    } else {
      const close=document.createElement('button');
      close.type='button';
      close.title='Cerrar aviso';
      close.setAttribute('aria-label','Cerrar aviso');
      close.innerHTML=icon('x',14);
      close.onclick=()=>node.remove();
      node.append(close);
    }
    host.append(node);
    if(!action) setTimeout(()=>node.remove(),5500);
  }

  function toggleMenu(open) {
    const rail=root.querySelector('.rail');
    if(!rail) return;
    rail.classList.toggle('is-open',open);
    root.querySelector('.backdrop').classList.toggle('is-open',open);
    const trigger=root.querySelector('.hamburger');
    trigger.setAttribute('aria-expanded',String(open));
    if(open) rail.querySelector('[aria-current=page]')?.focus();
    else if(window.matchMedia('(max-width:860px)').matches) trigger.focus();
  }

  function navigate(next) {
    if(!titles[next])return;
    if(hasTeam() && next==='categories') next='goals';
    if(next==='chat' && view!=='chat') lastChatView=chatView();
    const wasOpen=!!root.querySelector('.rail.is-open');
    if(wasOpen) toggleMenu(false);
    if (view===next && (next==='goals' || next==='teamAreas')) window.JCatalogScope.leave();
    view=next;
    render();
    window.scrollTo(0,0);
    root.querySelector('#main').focus({preventScroll:true});
  }

  function bindNavigation(button) {
    const next=button.dataset.view;
    let timer;
    function cancel() { clearTimeout(timer); }
    function prepare() {
      if (next===view || !hasTeam() || document.hidden || !button.isConnected || navigator.connection?.saveData) return;
      const ctx=getContext(), id=ctx.space.id, display={preferCache:true};
      let request;
      if(next==='agenda') request=window.JSpaceActivities.prefetchAgenda(ctx);
      if(next==='calendar') request=window.JSpaceOrganizer.prefetchCalendar(ctx);
      if(next==='notes' || next==='goals') request=window.JCollab.readView(id,next,{},display);
      if(next==='chat') request=window.JCollab.readView(id,'meta',{},display);
      if(next==='analysis') request=window.JInsights.prefetchAnalysis(ctx);
      // La vista vuelve a leer al abrirse y presenta cualquier error al usuario.
      request?.catch(()=>{});
    }
    function schedule() {
      cancel();
      if(hasTeam()) timer=setTimeout(prepare,90);
    }
    button.onpointerenter=e=>{if(e.pointerType==='mouse')schedule();};
    button.onpointerleave=cancel;
    button.onfocus=schedule;
    button.onblur=cancel;
    button.onclick=()=>{cancel();navigate(next);};
  }

  function setDate(next) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(next))return;
    const test=new Date(next+'T12:00:00Z');
    if(!Number.isFinite(test.getTime())||test.toISOString().slice(0,10)!==next)return;
    date=next;calendarMonth=next.slice(0,7);
    render();
  }

  async function mutate(change) {
    if (!mobileEdit.canEdit()) {
      notify('Estás en modo lectura. Para modificar registros, toca «Lectura» en la barra.');
      return false;
    }
    if(saving) {notify('Hay un cambio guardándose. Inténtalo de nuevo en un momento.');return false;}
    saving=true;
    updateStatus();
    try {
      const copy=JSON.parse(JSON.stringify(state));
      change(copy);
      model.validate(copy);
      await store.save(copy);
      const shared = doc => [doc.tasks,doc.notes || []].map(rows => rows.filter(row => row.share?.teamId));
      const renamed = state.profile?.name !== copy.profile?.name;
      const availabilityChanged = JSON.stringify(state.vacations || []) !== JSON.stringify(copy.vacations || []);
      const changedTeam = renamed || availabilityChanged || JSON.stringify(shared(state)) !== JSON.stringify(shared(copy));
      state=copy;
      if (changedTeam) window.JCollab.agendaChanged(renamed || availabilityChanged ? 'profile' : 'agenda');
      render();
      return true;
    } catch(error) {
      if(error.code==='CONFLICT')notify(error.message,{label:'Recargar',run:()=>location.reload()});
      else if(error.code==='AUTH'){
        session.mode='auth';
        mobileEdit.reset();
        mobileEdit.sync(render);
        resetChat();
        if(view==='chat')render();
        notify(error.message,{label:'Ingresar',run:()=>location.reload()});
      }
      else notify(error.message||'No se pudo guardar el cambio.');
      return false;
    } finally {saving=false;updateStatus();}
  }

  function refreshPersonal() {
    if (personalRead) return personalRead;
    const current = session;
    const idle = () => current === session && session?.mode === 'cloud' && !saving && !document.querySelector('dialog[open]');
    if (!idle()) { personalRefreshPending = true; return Promise.resolve(false); }
    personalRefreshPending = false;
    personalRead = store.refreshAgenda(idle).then(updated => {
      if (updated && current === session) { state=updated; render(); return true; }
      if (!idle()) personalRefreshPending = true;
      return false;
    }).catch(() => false).finally(() => { personalRead = null; });
    return personalRead;
  }

  async function updateTaskField(day,id,field,value) {
    if (hasTeam()) return false;
    const valid=field==='status' ? model.statuses.includes(value) : field==='done' && typeof value==='boolean';
    if(!valid){notify('Revisa el valor seleccionado.');return false;}
    const activity=state.tasks.find(task=>task.date===day && task.id===id);
    if(!activity){notify('La actividad ya no está disponible en esta jornada.');return false;}
    if(activity[field]===value)return true;
    if(field==='status' && value!=='En proceso' && activity.segments.some(segment=>!segment.end)){
      notify('Hay un tramo abierto. Registra su hora de cierre en Editar actividades antes de cambiar el estado.');
      return false;
    }
    return mutate(copy=>{
      const row=copy.tasks.find(task=>task.id===id);
      row[field]=value;
    });
  }

  function openSearch() {
    if(!state || document.querySelector('dialog[open]'))return;
    if (hasTeam()) window.JSpaceTools.search(getContext());
    else window.JSearch.open(getContext());
  }

  function openSearchTask(id) {
    if(!state.tasks.some(task=>task.id===id)){notify('El registro ya no está disponible.');return;}
    view='agenda';
    window.JAgenda.openTaskDetail(id,getContext());
  }

  function openTeamSearchTask(id,day) {
    if (!model.isDate(day)) return window.JWorkgroups.openRecord(getContext(),currentSpace().id,id);
    view='agenda';
    window.JSpaceActivities.openSearchTask(id,day,getContext());
  }

  function openSearchNote(id) {
    if(!state.notes?.some(note=>note.id===id)){notify('La nota ya no está disponible.');return;}
    navigate('notes');
    window.JNotes.open(id,getContext());
  }

  function openCalendarEvent(id) {
    const event=window.JCalendarModel.events(state).find(item=>item.id===id);
    if(!event){notify('El evento ya no está disponible.');return;}
    date=event.startDate;
    calendarMonth=date.slice(0,7);
    navigate('calendar');
    window.JWorkCalendar.openEvent(id,getContext());
  }

  function openChatSource(source,{overDialog=false}={}) {
    if(!state || session?.mode!=='cloud' || !source || typeof source.id!=='string')return;
    const current=currentSpace().id;
    const sharedPreview=!current && !!source.teamId;
    if (current && source.teamId!==current) {notify('La cita corresponde a otro espacio.');return;}
    const ctx=getContext();
    if (sharedPreview) {
      // El detalle consulta el equipo de la fuente con la sesión activa y mantiene abierta la vista personal.
      ctx.space={id:source.teamId};
      ctx.teamCatalogPreview=true;
    }
    if (overDialog || sharedPreview) {
      ctx.canEdit=()=>false;
      ctx.requestLinkEdit=null;
    }
    if (source.teamId) {
      if (source.type === 'event') return window.JSpaceOrganizer.openEvent(source.id,ctx);
      if (source.type === 'goal') return window.JWorkgroups.openGoal(ctx,source.teamId,source.id);
      return window.JWorkgroups.openRecord(ctx,source.teamId,source.recordId || source.id);
    }
    if (overDialog) {
      if (source.type==='note') return window.JNotes.open(source.id,ctx);
      if (source.type==='event') {
        if (!window.JCalendarModel.events(state).some(event=>event.id===source.id)) return notify('El evento ya no está disponible.');
        return window.JWorkCalendar.openEvent(source.id,ctx);
      }
      return window.JInsights.openCitedDetail(source,ctx);
    }
    switch(source.type) {
      case 'task':
      case 'space': return openSearchTask(source.id);
      case 'note': return openSearchNote(source.id);
      case 'event': return openCalendarEvent(source.id);
      case 'goal':
        if(!state.goals.some(goal=>goal.id===source.id)) {notify('El objetivo ya no está disponible.');return;}
        return window.JInsights.openGoal(source.id,getContext());
    }
  }

  async function askChat(payload,signal,onUpdate) {
    const owner=session?.user?.id;
    try {return await store.askChat(payload,signal,onUpdate);}
    catch(error) {
      if(error.code==='CHAT_AUTH' && !signal?.aborted && owner===session?.user?.id) {
        session.mode='auth';
        mobileEdit.reset();
        mobileEdit.sync(render);
        resetChat();
        if(view==='chat')render();
        notify('Tu sesión venció. Vuelve a ingresar para consultar tus registros.',{label:'Ingresar',run:()=>location.reload()});
      }
      throw error;
    }
  }

  function getContext() {
    const day=date, page=view, space=currentSpace(), version=window.JSpaces.version(), user=session?.user;
    const isCurrentSpace=()=>space.id===currentSpace().id && version===window.JSpaces.version() && user===session?.user && session?.mode==='cloud';
    return {state,user,date:day,space,isCurrentSpace,isCurrentPage:()=>isCurrentSpace() && view===page && date===day,canEdit:()=>isCurrentSpace() && mobileEdit.canEdit(),setDate,mutate:change=>isCurrentSpace()?mutate(change):Promise.resolve(false),refreshPersonal,toast:notify,render,icon,navigate,openSearch,openSearchTask:space.id?(id,day)=>isCurrentSpace() && openTeamSearchTask(id,day):openSearchTask,
      requestLinkEdit:resume=>{
        if (!isCurrentSpace() || mobileEdit.canEdit()) return;
        mobileEdit.toggle(()=>{
          render();
          if (isCurrentSpace() && mobileEdit.canEdit()) resume?.();
        });
      },
      openSearchNote:space.id?id=>window.JWorkgroups.openRecord(getContext(),space.id,id):openSearchNote,
      openActivitySheet:id=>{
        if (!isCurrentSpace() || space.id || page !== 'goals' || view !== page || date !== day || !mobileEdit.canEdit()) return;
        const record=state.tasks.find(row=>row.id===id);
        if (!record) return notify('El registro ya no está disponible.');
        const returnFocus=()=>root.querySelector('[data-open-goal-record="'+CSS.escape(id)+'"]') ||
          root.querySelector('[data-goal="'+CSS.escape(record.goalId)+'"]') || root.querySelector('[data-goals-back],[data-goal-category]');
        window.JSheet.open({...getContext(),date:record.date},{taskId:id,mode:'full',returnFocus});
      },
      openCalendarEvent:space.id?(id,day)=>{
        if (!isCurrentSpace()) return;
        if (model.isDate(day)) {
          date=day;calendarMonth=day.slice(0,7);navigate('calendar');
        }
        return window.JSpaceOrganizer.openEvent(id,getContext());
      }:openCalendarEvent,openChatSource,askChat,
      updateTaskField:(id,field,value)=>updateTaskField(day,id,field,value),
      updateTaskFieldForDate:updateTaskField,
      openTask:(id=null,defaults={})=>{
        if (!isCurrentSpace()) return;
        if (space.id) {
          if (id) return window.JWorkgroups.openRecord(getContext(),space.id,id);
          return;
        }
        if (mobileEdit.canEdit()) return window.JEditor.open(id,defaults,getContext());
        if (id) openSearchTask(id);
      }};
  }

  function dateTools() {
    return '<nav class="jd-heading-tools" aria-label="Fecha de la jornada">'+
      '<button class="jd-today" type="button" data-go-today>Ir a hoy</button>'+
      '<div class="jd-date-nav"><button type="button" data-step="-1" aria-label="Día anterior" title="Día anterior">'+icon('chevron-left',16)+'</button>'+
      '<label class="jd-picker">'+icon('calendar',16)+'<span class="date-long"></span><span class="date-short"></span>'+
      '<input type="date" aria-label="Elegir fecha de la jornada"></label>'+
      '<button type="button" data-step="1" aria-label="Día siguiente" title="Día siguiente">'+icon('chevron-right',16)+'</button></div></nav>';
  }

  function weeklyAgenda() {
    return view === 'agenda' && window.JAgenda.getMode() === 'week';
  }

  function updateDateTools() {
    const tools=root.querySelector('.jd-heading-tools');
    tools.hidden=view!=='agenda' && view!=='goals';
    if(tools.hidden)return;
    const week=weeklyAgenda();
    const unit=week?'Semana':'Día';
    const today=model.today();
    let inCurrentPeriod=date===today;
    const fmt=(value,parts)=>model.formatDate(value,parts).replace(/\./g,'');
    let label=model.formatDate(date);
    let short=fmt(date,{day:'numeric',month:'short'});
    let long=fmt(date,{weekday:'short',day:'numeric',month:'short',year:'numeric'});
    if(week) {
      const days=window.JWeek.days(hasTeam()?{tasks:visibleTasks()}:state,date);
      const start=days[0], end=days[days.length-1];
      const sameMonth=start.slice(0,7)===end.slice(0,7);
      const first=fmt(start,sameMonth?{day:'numeric'}:{day:'numeric',month:'short'});
      short=first+' – '+fmt(end,{day:'numeric',month:'short'});
      long=start.slice(0,4)===end.slice(0,4)?short+' '+end.slice(0,4):
        fmt(start,{day:'numeric',month:'short',year:'numeric'})+' – '+fmt(end,{day:'numeric',month:'short',year:'numeric'});
      label='Semana del '+model.formatDate(start)+' al '+model.formatDate(end);
      const bounds=window.JWeek.range(date);
      inCurrentPeriod=today>=bounds.start && today<=bounds.end;
    }
    tools.querySelector('.date-long').textContent=long;
    tools.querySelector('.date-short').textContent=short;
    const input=tools.querySelector('input');
    input.value=date;
    input.setAttribute('aria-label',week?'Elegir una fecha de la semana':'Elegir fecha de la jornada');
    tools.querySelector('.jd-picker').title=label;
    for(const btn of tools.querySelectorAll('[data-step]')) {
      const name=unit+(btn.dataset.step==='-1'?' anterior':' siguiente');
      btn.setAttribute('aria-label',name);
      btn.title=name;
    }
    const todayButton=tools.querySelector('[data-go-today]');
    todayButton.hidden=inCurrentPeriod && view==='agenda';
    todayButton.textContent=week?'Esta semana':'Ir a hoy';
  }

  function showDay(next) {
    if(!next)return;
    view='agenda';
    setDate(next);
    window.scrollTo(0,0);
  }

  function renderCalendar() {
    const section=root.querySelector('.cal-wrap');
    if(!section)return;
    const first=calendarMonth+'-01';
    const firstDay=new Date(first+'T12:00:00Z');
    const blanks=(firstDay.getUTCDay()+6)%7;
    const daysInMonth=new Date(Date.UTC(firstDay.getUTCFullYear(),firstDay.getUTCMonth()+1,0)).getUTCDate();
    const inCalendar=view==='calendar';
    const last=calendarMonth+'-'+String(daysInMonth);
    const events=inCalendar?(hasTeam()?window.JSpaceOrganizer.calendarEvents(currentSpace().id,first,last):window.JPersonalCalendar.visibleEvents(state,first,last)):[];
    const marked=new Set(inCalendar?[]:visibleTasks().map(x=>x.date));
    let body=['L','M','M','J','V','S','D'].map(x=>'<span class="cal-weekday" aria-hidden="true">'+x+'</span>').join('')+'<span></span>'.repeat(blanks);
    const today=model.today();
    for(let d=1;d<=daysInMonth;d++) {
      const day=calendarMonth+'-'+String(d).padStart(2,'0');
      const hasData=inCalendar?events.some(event=>window.JCalendarModel.occursOn(event,day)):marked.has(day);
      const cls='cal-day'+(day===today?' today':'')+(hasData?' has-data':'');
      const label=model.formatDate(day)+(hasData?(inCalendar?', con eventos':', con actividades'):'');
      body+='<button class="'+cls+'" data-day="'+day+'" aria-pressed="'+(date===day)+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+d+'</button>';
    }
    const monthLabel=model.formatDate(first,{month:'long',year:'numeric'});
    section.innerHTML='<div class="cal-top"><h2>'+esc(monthLabel)+'</h2><div class="cal-controls"><button data-month="-1" aria-label="Mes anterior">'+icon('chevron-left',15)+'</button><button data-month="1" aria-label="Mes siguiente">'+icon('chevron-right',15)+'</button></div></div><div class="cal-grid">'+body+'</div>';
    section.onclick=event=>{
      const day=event.target.closest('[data-day]');
      if(day){
        if(root.querySelector('.rail.is-open'))toggleMenu(false);
        if(view==='calendar') setDate(day.dataset.day);
        else {view='agenda';window.JAgenda.openDay(day.dataset.day,getContext());}
        window.scrollTo(0,0);return;
      }
      const month=event.target.closest('[data-month]');
      if(month){
        firstDay.setUTCMonth(firstDay.getUTCMonth()+Number(month.dataset.month));
        calendarMonth=firstDay.toISOString().slice(0,7);renderCalendar();
      }
    };
  }

  function updateStatus() {
    const badge=root.querySelector('.account-mode');
    if(!badge||!session)return;
    badge.textContent=saving?'Guardando…':hasTeam()?'En equipo':'Cuenta privada';
    badge.title='Tus registros se guardan en Supabase';
    const active=visibleTasks().find(t=>t.segments?.some(s=>!s.end));
    const running=root.querySelector('.work-running');
    running.hidden=!active;
    if(active) {
      const s=active.segments.find(s=>!s.end);
      running.innerHTML=icon('timer',15)+'<span>Desde '+esc(s.start)+'</span>';
      running.title='Tramo abierto · '+active.title+' · '+active.date;
    }
  }

  function updateContext(stage) {
    let detail='';
    if(view==='agenda') detail=root.querySelector('#work-modes [data-jd-mode][aria-pressed="true"]')?.textContent.trim();
    if(view==='analysis') detail=stage.querySelector('[data-period][aria-pressed="true"]')?.textContent.trim();
    if(view==='goals') detail=stage.querySelector('.ji-detail-head h1')?.textContent;
    const name=titles[parentViews[view] || view];
    if(parentViews[view]) detail=titles[view];
    const path=root.querySelector('.work-context');
    const separator='<span class="crumb-separator" aria-hidden="true">/</span>';
    path.innerHTML='<span class="crumb-home">Workance</span>'+separator+
      (detail?'<span class="crumb-parent">'+esc(name)+'</span>'+separator:'')+
      '<span class="crumb-current" aria-current="page" title="'+esc(detail||name)+'">'+esc(detail||name)+'</span>';
    document.title=[detail,name,'Workance'].filter(Boolean).join(' · ');
  }

  function render() {
    if(!state||!root.querySelector('.stage'))return;
    mobileEdit.sync(render,!(hasTeam() && (view==='agenda' || view==='goals' || view==='teamAreas')));
    const route=currentSpace().id+'|'+view;
    let el=root.querySelector('.stage');
    if (renderedRoute!==route) {
      window.JCatalogScope.leave();
      window.JSharedAreas.leave();
      window.JPersonalCalendar.leave();
      window.JSpaceOrganizer.leave();
      if (renderedRoute) {const fresh=el.cloneNode(false);el.replaceWith(fresh);el=fresh;}
      renderedRoute=route;
    }
    root.querySelectorAll('[data-view]').forEach(btn=>{
      if(btn.dataset.view===(parentViews[view] || view))btn.setAttribute('aria-current','page');
      else btn.removeAttribute('aria-current');
    });
    el.onclick=null;el.onchange=null;
    if (view !== 'analysis') window.JInsights.leaveAnalysis?.();
    const modes=root.querySelector('#work-modes');
    modes.hidden=view!=='agenda';
    if(!modes.hidden) window.JAgenda.renderModes(modes,getContext());
    if(hasTeam() && view==='agenda') window.JSpaceActivities.renderAgenda(el,getContext());
    else if(hasTeam() && view==='goals') {
      const ctx=getContext();
      window.JSpaceActivities.renderGoals(el,{...ctx,...window.JPersonalTeamLinks.actions(ctx,ctx.space.id)});
    }
    else if(hasTeam() && view==='notes') window.JSpaceOrganizer.renderNotes(el,getContext());
    else if(hasTeam() && view==='calendar') window.JSpaceOrganizer.renderCalendar(el,getContext());
    else if(hasTeam() && view==='teamAreas') window.JSharedAreas.render(el,getContext());
    else if(hasTeam() && view==='team') window.JWorkgroups.render(el,getContext(),currentSpace().id);
    else if(view==='agenda') window.JAgenda.render(el,getContext());
    else if(view==='notes') window.JNotes.render(el,getContext());
    else if(view==='calendar') window.JPersonalCalendar.render(el,getContext());
    else if(view==='chat') window.JChat.render(el,getContext());
    else if(view==='categories') window.JCategories.render(el,getContext());
    else if(view==='team') window.JTeam.render(el,getContext());
    else if(view==='teamAreas' || view==='goals') window.JCatalogScope.render(el,getContext(),view);
    else if(view==='teamGroups') window.JWorkgroups.render(el,getContext());
    else window.JInsights.render(el,getContext(),view);
    if(session?.mode==='cloud') window.JChatWidget.update(view,getContext());
    updateContext(el); renderCalendar(); updateProfile(); updateStatus(); updateDateTools();
    refreshBell();
  }

  function updateProfile() {
    const {name,initials,photo}=window.JProfile.display(state,session.user);
    const trigger=root.querySelector('[data-profile]');
    const avatar=trigger.querySelector('.monogram');
    const label=trigger.querySelector('.usercopy b');
    label.textContent=name;
    trigger.title=name+' · Mi perfil';
    trigger.setAttribute('aria-label','Abrir perfil de '+name);
    if(photo) {
      let img=avatar.querySelector('img');
      if(!img){img=document.createElement('img');img.alt='';avatar.replaceChildren(img);}
      if(img.getAttribute('src')!==photo)img.src=photo;
    } else if(avatar.textContent!==initials||avatar.querySelector('img')) {
      avatar.textContent=initials;
    }
  }

  async function signOut(button) {
    if (saving) {notify('Espera a que termine el guardado.');return;}
    button.disabled=true;
    resetChat();
    try {await store.signOut();location.reload();}
    catch(error){button.disabled=false;notify(error.message);}
  }

  function shell() {
    root.innerHTML='<div class="app-shell"><button type="button" class="backdrop" aria-label="Cerrar navegación"></button><aside id="side-menu" class="rail" aria-label="Menú de Workance">'+
      '<div class="brandbar">'+mark+'<span>Workance</span><button class="close-menu" aria-label="Cerrar menú">'+icon('x')+'</button></div>'+
      '<div class="ws-switch" data-space-switch></div>'+
      '<nav class="rail-nav" aria-label="Vistas principales">'+[['agenda','clipboard'],['calendar','calendar'],['notes','notes-board'],['goals','target'],['team','team'],['analysis','bar-chart'],['chat','sparkles']].map(([v,i])=>'<button data-view="'+v+'">'+icon(i,19)+titles[v]+'</button>').join('')+'</nav>'+
      '<section class="cal-wrap" aria-label="Calendario de jornadas"></section>'+
      '<div class="rail-bottom"><div class="rail-user"><button class="profile-trigger" data-profile type="button" aria-label="Mi perfil" aria-haspopup="dialog"><span class="monogram" aria-hidden="true"></span><span class="usercopy"><b></b><span class="account-mode" role="status"></span></span></button></div></div></aside>'+
      '<div class="shell-content"><header class="workbar"><div class="toolbar-left"><button class="hamburger icon-btn" aria-label="Abrir menú" aria-controls="side-menu" aria-expanded="false">'+icon('menu',20)+'</button><button type="button" class="ws-mobile" data-mobile-space aria-label="Cambiar espacio">Personal</button><nav class="work-context" aria-label="Ubicación actual"></nav></div>'+
      '<div id="work-modes" data-agenda-modes></div><div class="bar-right"><div class="work-quick-actions"><span class="work-running" hidden></span>'+
      '<button class="work-search" data-work-search type="button" aria-label="Buscar en Workance" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k">'+icon('search',16)+'<span>Buscar</span></button>'+
      '<button class="wr-trigger" data-reviews type="button" aria-label="Notificaciones" aria-haspopup="dialog">'+icon('bell',17)+'<span aria-hidden="true" hidden></span></button>'+
      '<button type="button" class="mobile-edit-toggle" data-mobile-edit-toggle hidden></button></div>'+
      dateTools()+'</div></header><main id="main" tabindex="-1" class="stage"></main></div></div>';
    root.querySelector('[data-mobile-edit-toggle]').onclick=()=>mobileEdit.toggle(render);
    window.JSpaces.mount(root.querySelector('[data-space-switch]'),{
      canSwitch:()=>{
        if(saving || document.querySelector('dialog[open]')) {notify('Termina la edición o cierra la ventana para cambiar de espacio.');return false;}
        return true;
      },
      onSelect:()=>{
        for(const d of document.querySelectorAll('dialog[open]')) d.close();
        clearTimeout(bellTimer);bellTimer=null;bellSpace='';
        window.JSpaceTools.reset(); window.JSpaceActivities.reset(); lastChatView={};
        if(view==='categories')view='goals';
        if(view==='teamAreas' || view==='teamGroups')view='team';
        const bell=root.querySelector('[data-reviews] span');
        if(bell)bell.hidden=true;
        if(root.querySelector('.rail.is-open'))toggleMenu(false);
        render();
      }, manage:()=>navigate('teamGroups'),notify
    });
    root.querySelector('[data-mobile-space]').onclick=()=>{toggleMenu(true);window.JSpaces.openMenu();};
    const findButton=root.querySelector('[data-work-search]');
    findButton.title='Buscar ('+(/Mac|iPad|iPhone/.test(navigator.platform||'')?'⌘':'Ctrl')+' + K)';
    findButton.onclick=openSearch;
    const reviews=root.querySelector('[data-reviews]');
    reviews.onclick=async()=>{
      const ctx=getContext();
      if(!ctx.space.id) return window.JReviews.open(reviews,ctx);
      try {
        const current=await window.JSpaceTools.notices(ctx,true);
        if(validContext(ctx))window.JReviews.open(reviews,{...ctx,state:current});
      } catch(error){if(validContext(ctx))notify(error.message);}
    };
    const tools=root.querySelector('.jd-heading-tools');
    tools.querySelectorAll('[data-step]').forEach(button=>button.onclick=()=>showDay(model.shiftDate(date,Number(button.dataset.step)*(weeklyAgenda()?7:1))));
    tools.querySelector('[data-go-today]').onclick=()=>{showDay(model.today());tools.querySelector('input').focus();};
    tools.querySelector('input').onchange=event=>{if(event.target.value)showDay(event.target.value);else updateDateTools();};
    root.querySelector('.hamburger').onclick=()=>toggleMenu(true);
    root.querySelector('.close-menu').onclick=root.querySelector('.backdrop').onclick=()=>toggleMenu(false);
    root.querySelectorAll('[data-view]').forEach(bindNavigation);
    root.querySelector('[data-profile]').onclick=()=>window.JProfile.open({
      ...getContext(),signOut,requestProfileEdit:()=>mobileEdit.toggle(render)
    },session.user);
    render();
    clearTimeout(clockHandle);
    function tick() {
      clockHandle=setTimeout(tick,60000-Date.now()%60000);
      refreshBell();
      if(hasTeam())return;
      if(saving||view!=='agenda'||document.querySelector('dialog[open]'))return;
      const today=model.today();
      const visible=weeklyAgenda()?window.JWeek.days(state,date).includes(today):date===today;
      if(!visible||!state?.tasks.some(t=>t.date===today&&t.segments.some(s=>!s.end)))return;
      const stage=root.querySelector('.stage');
      if(stage.contains(document.activeElement) && document.activeElement.matches('select,input,button,summary'))return;
      window.JAgenda.render(stage,getContext());
    }
    clockHandle=setTimeout(tick,60000-Date.now()%60000);
  }

  const authScreens={
    'email-entry':{title:'Accede a Workance',copy:'',icon:'mail'},
    login:{title:'Iniciar sesión',copy:'Ingresa a tu estación de trabajo.',icon:'lock',action:'Ingresar',busy:'Ingresando…'},
    'profile-setup':{title:'Completa tu perfil',copy:'Ingresa al menos un nombre y un apellido. Así te identificarán tus compañeros en Workance.',icon:'user',action:'Guardar y continuar',busy:'Guardando…'},
    activation:{title:'Crear cuenta',copy:'Elige una contraseña para tu cuenta de Workance. Luego completarás tu perfil y podrás revisar la invitación de tu equipo.',icon:'lock',action:'Crear cuenta',busy:'Creando cuenta…'},
    'activation-error':{title:'Enlace de invitación no disponible',copy:'Pide al administrador de tu equipo que reenvíe la invitación y abre el correo más reciente.',icon:'mail'},
    'invitation-help':{title:'Crear cuenta por invitación',copy:'Abre «Ver invitación» en el correo más reciente que te envió Workance. Si ese enlace te trae de nuevo a Iniciar sesión, pide al administrador de tu equipo que pulse «Reenviar correo» en Mis equipos. El nuevo enlace te permitirá crear tu contraseña.',icon:'mail'},
    forgot:{title:'Recuperar contraseña',copy:'Ingresa el correo que usas en Workance para recibir un enlace de recuperación.',icon:'mail',action:'Enviar enlace',busy:'Enviando enlace…'},
    sent:{title:'Revisa tu correo',copy:'Si hay una cuenta asociada al correo indicado, recibirás un enlace para crear una nueva contraseña. Revisa también tu carpeta de correo no deseado.',icon:'mail'},
    recovery:{title:'Crea una nueva contraseña',copy:'Escribe tu nueva contraseña y confírmala para volver a ingresar.',icon:'lock',action:'Guardar contraseña',busy:'Guardando…'},
    'recovery-error':{title:'Enlace no disponible',copy:'Solicita un nuevo enlace para recuperar el acceso a tu cuenta.',icon:'info'},
    'recovery-retry':{title:'No se pudo verificar el enlace',copy:'Intenta volver a verificar tu enlace de recuperación.',icon:'info'}
  };

  function authPassword(name,label,autocomplete) {
    const id='auth-'+name;
    const description=name==='confirmPassword'?'confirmación de contraseña':label.toLowerCase();
    return '<div class="auth-field"><label for="'+id+'">'+label+'</label><span class="pass-field">'+
      '<input id="'+id+'" name="'+name+'" type="password" autocomplete="'+autocomplete+'" required>'+
      '<button class="icon-btn" type="button" data-auth-toggle="'+description+'" aria-controls="'+id+'" aria-label="Mostrar '+description+'">'+icon('eye',18)+'</button></span></div>';
  }

  function auth(screen='login',email='',notice='') {
    const page=authScreens[screen];
    const login=screen==='login', recovery=screen==='recovery', profileSetup=screen==='profile-setup';
    const activating=screen==='activation', inviteHelp=screen==='invitation-help' || screen==='activation-error';
    const forgot=screen==='forgot', expired=screen==='recovery-error';
    const retry=screen==='recovery-retry', linkProblem=expired||retry;
    const back='<button class="auth-link" type="button" data-auth-back>Volver a iniciar sesión</button>';
    let alternate=back;
    if (login) alternate=location.hash==='#equipos' ? '<button class="auth-link" type="button" data-auth-invite-help>¿Primera vez? Crear cuenta</button>' : '';
    if (profileSetup) alternate='<button class="auth-link" type="button" data-logout>Cerrar sesión</button>';
    let description=page.copy;
    if(screen==='email-entry') description='Confirma que quieres ingresar con la cuenta '+email+'.';
    if((linkProblem||inviteHelp)&&notice)description=notice;
    if(login && location.hash==='#equipos')description='Ingresa con el correo que recibió la invitación para verla en Mis equipos.';
    if(recovery&&email)description='Elige una nueva contraseña para '+email+'.';
    let controls='';
    if(screen==='email-entry') {
      controls='<div class="auth-actions"><p class="auth-err" role="alert" hidden></p>'+
        '<button class="btn primary" type="button" data-email-continue>Continuar con esta cuenta</button>'+
        '<button class="auth-link" type="button" data-auth-back>Usar otra cuenta</button></div>';
    } else if(page.action) {
      controls='<form>'+
        (profileSetup?window.JProfile.identityFields():'')+
        (login||forgot?'<label>Correo electrónico<input name="email" type="email" autocomplete="'+(login?'username':'email')+'" required placeholder="tu@correo.com"></label>':'')+
        (login?authPassword('password','Contraseña','current-password')+'<button class="auth-link" type="button" data-auth-forgot>Olvidé mi contraseña</button>':'')+
        (recovery||activating?authPassword('password',activating?'Contraseña':'Nueva contraseña','new-password')+authPassword('confirmPassword','Confirmar contraseña','new-password'):'')+
        '<p id="auth-error" class="auth-err" role="alert" hidden></p><button class="btn primary" type="submit">'+page.action+'</button></form>'+
        alternate;
    } else if(inviteHelp) {
      controls='<div class="auth-actions"><button class="btn primary" type="button" data-auth-back>Iniciar sesión</button></div>';
    } else {
      controls='<div class="auth-actions">'+(retry?'<button class="btn primary" type="button" data-auth-retry>Reintentar</button>':'')+
        '<button class="'+(retry?'auth-link':'btn primary')+'" type="button" data-auth-forgot>Solicitar otro enlace</button>'+back+'</div>';
    }
    root.innerHTML='<main id="main" class="auth-screen"><header class="auth-brand">'+mark+'<span>Workance</span></header>'+
      '<aside class="auth-banner" aria-label="Presentación de Workance"><div class="banner-body">'+
      '<div class="banner-chart" aria-hidden="true"><i></i><i></i><i></i></div>'+
      '<h2>Eleva tu forma de trabajar.</h2><p>Conecta a tu equipo, tus procesos y tus objetivos en un solo espacio de trabajo inteligente.</p>'+
      '<small>© '+new Date().getFullYear()+' Workance</small></div></aside>'+
      '<section class="auth-main" aria-labelledby="auth-title"><div class="auth-card" data-auth-screen="'+screen+'"><span class="auth-ico">'+icon(page.icon,24)+'</span>'+
      '<h1 id="auth-title" tabindex="-1" aria-describedby="'+(notice&&!linkProblem&&!inviteHelp?'auth-feedback':'auth-copy')+'">'+page.title+'</h1><p id="auth-copy">'+esc(description)+'</p>'+
      (notice&&!linkProblem&&!inviteHelp?'<p id="auth-feedback" class="auth-notice" role="status">'+esc(notice)+'</p>':'')+controls+'</div></section></main>';
    document.title='Workance · '+page.title;
    const card=root.querySelector('.auth-card');
    const form=card.querySelector('form');
    const emailField=form?.elements.email;
    const names=profileSetup ? window.JProfile.bindIdentity(form,session.state.profile || {},()=>{
      form.querySelector('.auth-err').hidden=true;
    }) : null;
    if (profileSetup) {
      const logout=card.querySelector('[data-logout]');
      logout.onclick=()=>signOut(logout);
    }
    if(emailField)emailField.value=email;
    card.querySelector('h1').focus({preventScroll:true});

    const go=destination=>{
      if(recovery||linkProblem)store.cancelPasswordRecovery();
      if(activating||screen==='activation-error')store.cancelInvitation();
      auth(destination,emailField?.value.trim()??email);
    };
    const help=card.querySelector('[data-auth-invite-help]');
    if(help)help.onclick=()=>go('invitation-help');
    const toForgot=card.querySelector('[data-auth-forgot]');
    if(toForgot)toForgot.onclick=()=>go('forgot');
    const toLogin=card.querySelector('[data-auth-back]');
    if(toLogin)toLogin.onclick=()=>go('login');
    const retryLink=card.querySelector('[data-auth-retry]');
    if(retryLink)retryLink.onclick=async()=>{
      if(retryLink.disabled)return;
      card.querySelectorAll('button').forEach(button=>button.disabled=true);
      retryLink.textContent='Verificando…';
      try {accept(await store.boot());}
      catch(error){auth('recovery-retry','',error.message);}
    };
    if(!form)return;
    for(const toggle of form.querySelectorAll('[data-auth-toggle]')) {
      const input=document.getElementById(toggle.getAttribute('aria-controls'));
      const label=toggle.dataset.authToggle;
      toggle.onclick=()=>{
        input.type=input.type==='password'?'text':'password';
        toggle.setAttribute('aria-label',(input.type==='password'?'Mostrar ':'Ocultar ')+label);
      };
    }
    const errorMessage=form.querySelector('.auth-err');
    const confirm=form.elements.confirmPassword;
    if(confirm)form.oninput=()=>{
      if(confirm.hasAttribute('aria-invalid')){
        confirm.removeAttribute('aria-invalid');
        confirm.removeAttribute('aria-describedby');
        errorMessage.hidden=true;
      }
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      const submit=form.querySelector('[type=submit]');
      if(submit.disabled)return;
      const password=form.elements.password?.value;
      if(confirm&&confirm.value!==password) {
        errorMessage.textContent='Las contraseñas deben coincidir.';
        errorMessage.hidden=false;
        confirm.setAttribute('aria-invalid','true');
        confirm.setAttribute('aria-describedby','auth-error');
        confirm.focus();
        return;
      }
      const buttons=card.querySelectorAll('button');
      buttons.forEach(button=>button.disabled=true);
      if (profileSetup) for (const field of [form.elements.givenNames,form.elements.familyNames]) field.readOnly=true;
      submit.textContent=page.busy;
      form.setAttribute('aria-busy','true');
      errorMessage.hidden=true;
      try {
        if(profileSetup) {
          const identity=names.read();
          const opened=await store.completeProfile(session.user.id,identity);
          window.JCollab.agendaChanged('profile');
          accept(opened);
        } else if(login) {
          accept(await store.signIn(emailField.value.trim(),password));
        } else if(activating) {
          accept(await store.activateInvitation(password));
        } else if(forgot) {
          const address=emailField.value.trim();
          await store.requestPasswordReset(address);
          auth('sent',address);
        } else {
          await store.updateRecoveredPassword(password);
          auth('login',email,'Contraseña actualizada. Ya puedes ingresar con tu nueva contraseña.');
        }
      } catch(error) {
        if(profileSetup && error.code==='AUTH') {
          auth('login',session?.user?.email,error.message);
          return;
        }
        if(activating && error.code==='ACCOUNT_READY') {
          auth('login','',error.message);
          return;
        }
        if(activating && error.code==='INVITE_EXPIRED') {
          auth('activation-error','',error.message);
          return;
        }
        if(recovery&&error.code==='RECOVERY_EXPIRED') {
          auth('recovery-error',email,error.message);
          return;
        }
        buttons.forEach(button=>button.disabled=false);
        if (profileSetup) for (const field of [form.elements.givenNames,form.elements.familyNames]) field.readOnly=false;
        submit.textContent=page.action;
        form.removeAttribute('aria-busy');
        errorMessage.textContent=error.message;
        errorMessage.hidden=false;
      }
    };
  }

  function showEmailEntry(opened) {
    auth('email-entry',opened.email);
    const submit=root.querySelector('[data-email-continue]');
    const back=root.querySelector('[data-auth-back]');
    back.onclick=()=>{ opened.dismiss(); auth('login'); };
    submit.onclick=async()=>{
      submit.disabled=true; back.disabled=true;
      submit.textContent='Ingresando…';
      try { accept(await opened.continueSession()); }
      catch(error) {
        if (!submit.isConnected) return;
        const alert=root.querySelector('.auth-err');
        alert.hidden=false; alert.textContent=error.message;
        submit.disabled=false; back.disabled=false; submit.textContent='Reintentar';
      }
    };
  }

  function accept(opened) {
    if(!opened.user || opened.user.id!==session?.user?.id) {
      window.JCatalogScope.leave();
      window.JSpaces.reset(opened.user?.id || null);
      window.JPersonalCalendar.reset();
      window.JSpaceTools.reset();window.JSpaceActivities.reset();window.JSpaceOrganizer.leave();
      renderedRoute='';
      window.JCollab?.reset();
      window.JWorkgroups?.reset?.();
      personalRefreshPending = false;
      resetChat();
      mobileEdit.reset();
      window.JInsights.reset();
    }
    session=opened;
    if(session.mode==='email-entry'){state=null;showEmailEntry(session);return;}
    if(session.mode==='auth'){state=null;auth('login',session.email,session.message);return;}
    if(session.mode==='activation'||session.mode==='activation-error'){
      state=null;auth(session.mode,'',session.message);return;
    }
    if(session.mode==='recovery'||session.mode==='recovery-error'){
      state=null;
      auth(session.retryable?'recovery-retry':session.mode,session.email,session.message);
      return;
    }
    model.validate(session.state);
    if (!model.hasProfileIdentity(session.state.profile)) {
      // Aún no se montan agenda, chat, selector de espacio ni atajos del teclado.
      state=null;auth('profile-setup');return;
    }
    state=session.state;
    if (location.hash === '#equipos') { view='teamGroups'; history.replaceState(history.state,'',location.pathname+location.search); }
    shell();
  }
  async function boot(){
    try{accept(await store.boot());}
    catch(error){
      const configuration=error.code==='CONFIG';
      document.title=(configuration?'Configuración':'Acceso')+' · Workance';
      root.innerHTML='<main id="main" class="boot boot-error">'+mark+'<h1>'+(configuration?'Configura la conexión de Workance':'No se pudo abrir Workance')+'</h1><p role="status"></p><button class="btn primary">Reintentar</button></main>';
      root.querySelector('p').textContent=error.message;
      root.querySelector('button').onclick=()=>configuration?location.reload():boot();
    }
  }
  document.addEventListener('keydown',e=>{
    if(state && (e.ctrlKey||e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase()==='k' && !document.querySelector('dialog[open]')){
      e.preventDefault();
      openSearch();
    }
    if(e.key==='Escape'&&!document.querySelector('dialog[open]')&&root.querySelector('.rail.is-open'))toggleMenu(false);
  });
  document.addEventListener('visibilitychange',()=>{
    const button=root.querySelector('[data-reviews]');
    if(!document.hidden && button && state) refreshBell();
  });
  window.addEventListener('workance:teams-changed',event=>{
    if (state && ['move_note','profile','unlink'].includes(event.detail?.action)) void refreshPersonal();
  });
  document.addEventListener('close',()=>{ if (personalRefreshPending && state) void refreshPersonal(); },true);
  window.addEventListener('hashchange',()=>{
    // Los clientes de correo pueden abrir el enlace sobre una pestaña que ya tenía Workance.
    const fragment=new URLSearchParams(location.hash.slice(1));
    if (fragment.has('activar') || fragment.has('access_token') || fragment.has('error_code') ||
        ['invite','signup','magiclink','email_change','recovery'].includes(fragment.get('type'))) {
      location.reload();
      return;
    }
    if (state && location.hash === '#equipos') {
      history.replaceState(history.state,'',location.pathname+location.search);
      navigate('teamGroups');
    }
  });
  window.addEventListener('workance:calendar-markers',()=>{if(state && (hasTeam() || view==='calendar')){renderCalendar();updateDateTools();updateStatus();}});
  window.addEventListener('workance:space-data-changed',()=>{if(state && hasTeam())refreshBell(true);});
  window.JMentionCard?.bind(()=>state && getContext());
  mobileEdit.connect(render);
  boot();
})();
