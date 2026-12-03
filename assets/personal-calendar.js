/* Superposición de los calendarios compartidos en Personal. Los registros de equipo nunca se guardan en la agenda privada. */
(() => {
  'use strict';
  const C=window.JCalendarModel;
  let current=null, owner=null;
  const enabled=new Set();
  const calendarId=id=>'source:team:'+id;
  const color='#52748A';

  function alive(v) {
    return current===v && v.stage.isConnected && v.ctx.isCurrentSpace() && window.JStore.activeOwner()===owner;
  }

  function closeTeamDialogs(id) {
    for(const dialog of document.querySelectorAll('dialog[data-personal-team]')) {
      if (!id || dialog.dataset.personalTeam===id) dialog.close();
    }
  }

  function leave() {
    if(!current) return;
    clearInterval(current.timer);
    current=null;
    closeTeamDialogs();
  }

  function reset() {
    leave();enabled.clear();owner=null;
  }

  function remove(v,id) {
    v.teams.delete(id);v.ranges.delete(id);enabled.delete(id);
    closeTeamDialogs(id);
  }

  function project(v) {
    const sharedCalendars=[], sharedEvents=[], sharedCategories=[];
    for(const team of v.teams.values()) {
      const range=v.ranges.get(team.id);
      const calendar={id:calendarId(team.id),name:team.name,color,sourceTeam:team.id,enabled:enabled.has(team.id),
        loading:Boolean(range && !range.data && !range.error)};
      sharedCalendars.push(calendar);
      const result=range?.data;
      if(!calendar.enabled || !result) continue;
      const categoryId=id=>calendar.id+':category:'+id;
      for(const category of result.categories) sharedCategories.push({...category,id:categoryId(category.id),sourceTeam:team.id});
      for(const event of result.events) sharedEvents.push({...event,id:calendar.id+':event:'+event.id,calendarId:calendar.id,
        categoryId:event.categoryId ? categoryId(event.categoryId) : '',sourceEvent:event.id,sourceTeam:team.id});
    }
    const original=v.ctx.state;
    return {...original,calendars:[...C.calendars(original),...sharedCalendars],
      events:[...C.events(original),...sharedEvents],eventCategories:[...C.categories(original),...sharedCategories]};
  }

  function openEvent(v,teamId,id) {
    const team=v.teams.get(teamId);
    if(!team || !enabled.has(teamId) || !alive(v)) return;
    const page=v.ctx;
    const allowed=()=>alive(v) && v.teams.has(teamId) && enabled.has(teamId);
    return window.JSpaceOrganizer.openEvent(id,{...page,space:team,isCurrentSpace:allowed,
      isCurrentPage:()=>allowed() && page.isCurrentPage(),tagDialog:d=>{d.dataset.personalTeam=teamId;}});
  }

  function draw(v,notify=false) {
    if(!alive(v)) return;
    const last=document.activeElement;
    const field=last && v.stage.contains(last) && ['data-wc-team','data-wc-team-week','data-wc-mode','data-wc-step','data-wc-date','data-wc-month','data-wc-number','data-wc-visible','data-wc-category-filter']
      .find(key=>last.hasAttribute(key));
    v.projected=project(v);
    window.JWorkCalendar.render(v.stage,{...v.ctx,state:v.projected,personalState:v.ctx.state,
      teamCalendarNotice:v.catalogError || [...v.ranges.values()].find(range=>range.error)?.error || '',
      retryTeamCalendars:()=>{v.ranges.clear();void catalog(v,true);},
      togglePersonalTeam:(id,on)=>{
        if(!v.teams.has(id) || !alive(v)) return;
        if(on) enabled.add(id);else {enabled.delete(id);v.ranges.delete(id);closeTeamDialogs(id);}
        v.ctx.render();
      },
      openPersonalTeamEvent:(id,eventId)=>openEvent(v,id,eventId)
    });
    if(field && document.activeElement===document.body) {
      [...v.stage.querySelectorAll('['+field+']')].find(el=>el.getAttribute(field)===last.getAttribute(field))?.focus({preventScroll:true});
    }
    if(notify) window.dispatchEvent(new Event('workance:calendar-markers'));
  }

  function fetchRanges(v) {
    if(!alive(v)) return;
    if(window.JWorkCalendar.mode()==='month') {v.ranges.clear();return;}
    const {from,to}=window.JWorkCalendar.period(v.ctx);
    for(const team of v.teams.values()) {
      if(!enabled.has(team.id)) continue;
      const old=v.ranges.get(team.id);
      if(old && old.from<=from && old.to>=to && old.revision===team.revision) continue;
      const next={from,to,revision:team.revision};
      v.ranges.set(team.id,next);
      window.JStore.calendarSpaceRequest('range',{teamId:team.id,from,to}).then(data=>{
        if(!alive(v) || v.ranges.get(team.id)!==next) return;
        if(data?.id!==team.id || !Array.isArray(data.events) || !Array.isArray(data.categories)) throw new Error();
        // Si esta consulta ya vio una revisión nueva, el próximo catálogo no necesita releer el rango.
        if(data.revision!=null && (team.revision==null || +data.revision>=+team.revision)) {
          v.teams.set(team.id,{...v.teams.get(team.id),revision:data.revision});
          next.revision=data.revision;
        }
        next.data=data;
        draw(v,true);
      }).catch(error=>{
        if(!alive(v) || v.ranges.get(team.id)!==next) return;
        if(['ACCESS','AUTH'].includes(error.code) || [401,403].includes(error.status)) remove(v,team.id);
        else next.error='No se pudo cargar el calendario de '+team.name+'.';
        draw(v,true);
      });
    }
  }

  async function catalog(v,strict) {
    const request=++v.catalogRequest;
    try {
      const data=await window.JCollab.loadCatalog({refresh:strict});
      if(!alive(v) || request!==v.catalogRequest) return;
      if(data.userId!==owner) throw new Error();
      const next=new Map(data.teams.map(team=>[team.id,team]));
      for(const id of v.teams.keys()) if(!next.has(id)) remove(v,id);
      for(const id of enabled) if(!next.has(id)) enabled.delete(id);
      // Si los datos y la lista de membresías siguen vigentes, conserva el foco y la posición.
      const changed=v.catalogError || v.teams.size!==next.size || [...next].some(([id,team])=>{
        const prior=v.teams.get(id);
        return !prior || prior.name!==team.name || prior.role!==team.role || prior.revision!==team.revision;
      });
      v.catalogError='';
      v.teams=next;
      fetchRanges(v);
      if(changed || v.projected?.calendars.some(c=>c.sourceTeam && !next.has(c.sourceTeam))) draw(v,true);
    } catch(error) {
      if(!alive(v) || request!==v.catalogRequest) return;
      for(const id of v.teams.keys()) {v.ranges.delete(id);closeTeamDialogs(id);}
      v.teams.clear();
      v.catalogError='No se pudo actualizar la lista de calendarios de equipo.';
      draw(v,true);
    }
  }

  function render(stage,ctx) {
    if(owner!==ctx.user?.id) {reset();owner=ctx.user?.id;}
    if(!owner || !ctx.isCurrentSpace() || window.JStore.activeOwner()!==owner) {
      leave();window.JWorkCalendar.render(stage,ctx);return;
    }
    if(!current || stage!==current.stage) {
      leave();
      const v={stage,ctx,teams:new Map(),ranges:new Map(),catalogRequest:0};
      current=v;
      v.timer=setInterval(()=>{if(!document.hidden && alive(v)) void catalog(v,true);},35000);
      draw(v);
      void catalog(v,false);
    } else {
      current.ctx=ctx;fetchRanges(current);draw(current);
    }
  }

  function refresh() {
    if(current && !document.hidden && alive(current)) void catalog(current,true);
  }
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('workance:teams-changed',refresh);
  window.JPersonalCalendar={render,leave,reset,visibleEvents:(state,from,to)=>
    window.JWorkCalendar.visibleEvents(current && alive(current) && current.ctx.state===state ? current.projected || state : state,undefined,from,to)};
})();
