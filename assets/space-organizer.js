/* Calendario y tablero nativos del espacio elegido; las consultas sólo devuelven registros compartidos. */
(() => {
  'use strict';
  let active = null;
  const api = (action,params) => window.JStore.calendarSpaceRequest(action,params);
  const C=window.JCalendarModel;
  const fallbackColor='#52748A';
  const navigationRead={preferCache:true};

  function calendarState(result,activities) {
    return {
      spaceCalendar:true,calendars:[{id:'team',name:result.name,color:fallbackColor}],
      eventCategories:result.categories,events:result.events,
      goals:(activities?.goals || []).map(goal=>({...goal,color:goal.color || fallbackColor})),
      tasks:(activities?.records || []).filter(r=>r.kind==='activity' && r.data.kind!=='space' && r.data.segments?.some(s=>s.start))
        .map(r=>({id:r.id,date:r.data.date,title:r.data.title,context:r.data.context || '',
          goalId:r.goalId || '',kind:'activity',segments:r.data.segments}))
    };
  }

  function noteState(team,userId) {
    const names=new Map(team.members.map(m=>[m.id,m.name]));
    const order=new Map(Object.values(team.noteOrder || {}).flatMap(ids=>ids.map((id,i)=>[id,i])));
    return {notes:team.records.filter(r=>r.kind==='note').map(r=>({
      ...r.data,id:r.id,authorName:r.authorName,assigneeName:names.get(r.assigneeId) || '',
      editable:r.authorId===userId && r.linked!==false,createdAt:r.createdAt || ''
    })).sort((a,b)=>(order.get(a.id) ?? Infinity)-(order.get(b.id) ?? Infinity) ||
      a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))};
  }

  function leave() {
    if(active) active.host.remove();
    active=null;
    document.querySelectorAll('dialog[data-organizer-team]').forEach(d=>{ if (d.open) d.close(); d.remove(); });
  }
  function alive(v) {
    return v===active && v.host.isConnected && v.ctx.isCurrentSpace?.()!==false;
  }
  function scopedDialog(teamId,draw) {
    const existing=new Set(document.querySelectorAll('dialog'));
    draw();
    document.querySelectorAll('dialog').forEach(d=>{ if(!existing.has(d)) d.dataset.organizerTeam=teamId; });
  }
  function drawCalendar(v,notifyMarkers=false) {
    const {ctx,data}=v;
    const teamCtx=eventContext(ctx,v.state,data.calendar.role);
    // Reutiliza los controles y el diseño de Mes, Semana y Día.
    window.JWorkCalendar.render(v.host,teamCtx);
    if(notifyMarkers) window.dispatchEvent(new CustomEvent('workance:calendar-markers',{detail:{teamId:ctx.space.id}}));
  }

  function eventContext(ctx,state,role) {
    const teamId=ctx.space.id;
    return {...ctx,state,space:{...ctx.space,role},canEdit:()=>ctx.isCurrentSpace?.()!==false && ctx.canEdit?.()!==false,
      teamCalendar:async(action,args)=>{
        if(ctx.isCurrentSpace?.()===false || ctx.canEdit?.()===false) return false;
        try {
          await api(action,{teamId,...args});
          if(window.JStore.activeOwner()===ctx.user.id) window.JCollab.invalidateTeam(teamId);
          if(ctx.isCurrentSpace?.()===false) return false;
          if(active?.ctx.space.id===teamId && active.kind==='calendar') await load(active);
          return true;
        } catch(error) { if(ctx.isCurrentSpace?.()!==false) ctx.toast(error.message); return false; }
      },
      findTeamEvents:async q=>{
        const found=await api('search',{teamId,q,limit:20});
        return ctx.isCurrentSpace?.()===false ? [] : found.events;
      },
      openTeamActivity:recordId=>window.JWorkgroups.openRecord(ctx,teamId,recordId),
      tagDialog:d=>{d.dataset.organizerTeam=teamId;ctx.tagDialog?.(d);}
    };
  }

  function drawNotes(v) {
    const {ctx,state,records}=v, team=v.data;
    function editTeamNote(id,lane) {
      const row=records.get(id);
      if(!alive(v) || ctx.canEdit?.()===false || (id && (!row || row.authorId!==ctx.user.id || row.linked===false))) return;
      const source=row?.sourceId;
      const mine=source && ctx.state.notes?.find(n=>n.id===source && n.share?.teamId===team.id);
      if(source && !mine) {ctx.toast('Actualiza tu agenda para editar esta nota.'); return;}
      const own=mine && {...mine,...row.data,share:{teamId:team.id,...(row.goalId?{goalId:row.goalId}:{}),...(row.assigneeId?{assigneeId:row.assigneeId}:{})}};
      const scoped={...ctx,state:{notes:own?[own]:[]},noteTeam:team,mutate:async change=>{
        if(ctx.isCurrentSpace?.()===false || !ctx.canEdit()) return false;
        const ok=await ctx.mutate(change);
        if(ok && active?.kind==='notes' && active.ctx.space.id===team.id) await load(active);
        return ok;
      }};
      scopedDialog(team.id,()=>window.JNotes.open(source || null,scoped,lane));
    }
    async function moveTeamNote(id,status,beforeId) {
      const row=records.get(id);
      if(!alive(v) || !row || ctx.canEdit?.()===false) return false;
      try {
        await api('order_note',{teamId:team.id,recordId:id,status,beforeId,version:row.version});
        if(window.JStore.activeOwner()===ctx.user.id) window.JCollab.invalidateTeam(team.id);
        if(!alive(v)) return false;
        if(row.authorId===ctx.user.id) void ctx.refreshPersonal?.();
        await load(v); return true;
      } catch(error) {if(alive(v)){ctx.toast(error.message);void load(v);}return false;}
    }
    window.JNotes.render(v.host,{...ctx,state,noteTeam:team,editTeamNote,moveTeamNote,
      openTeamNote:id=>window.JWorkgroups.openRecord(ctx,team.id,id),refreshPersonal:null,
      tagDialog:d=>{d.dataset.organizerTeam=team.id;}
    });
  }

  async function readCalendar(ctx,period,options) {
    const {from,to,activities}=period, id=ctx.space.id;
    const [calendar,rows]=await Promise.all([
      window.JCollab.readCalendarRange(id,{from,to},options),
      activities ? window.JCollab.readView(id,'agenda',{from,to},options) : null
    ]);
    return {calendar,activities:rows};
  }
  function calendarFocus(stage,ctx) {
    const origin=document.activeElement;
    if(active?.kind!=='calendar' || active.ctx.space.id!==ctx.space.id || active.host.parentElement!==stage ||
       !active.host.contains(origin)) return null;
    const attribute=['data-wc-mode','data-wc-step','data-wc-number','data-wc-visible','data-wc-date','data-wc-month','data-wc-today']
      .find(name=>origin.hasAttribute(name));
    if(!attribute) return null;
    return {attribute,value:attribute==='data-wc-number'?ctx.date:origin.getAttribute(attribute)};
  }

  async function load(v,options) {
    if(!alive(v)) return;
    const request=++v.sequence;
    v.host.setAttribute('aria-busy','true');
    try {
      const id=v.ctx.space.id;
      let data;
      if(v.kind==='notes') data=await window.JCollab.readView(id,'notes',{},options);
      else data=await readCalendar(v.ctx,v.period,options);
      if(!alive(v) || request!==v.sequence) return;
      v.data=data;
      if(v.kind==='notes') {
        v.state=noteState(data,v.ctx.user.id);
        v.records=new Map(data.records.map(row=>[row.id,row]));
        drawNotes(v);
      } else {
        v.state=calendarState(data.calendar,data.activities);
        drawCalendar(v,true);
        if(v.focus && document.activeElement===document.body) {
          const {attribute,value}=v.focus;
          [...v.host.querySelectorAll('['+attribute+']')].find(el=>el.getAttribute(attribute)===value)?.focus({preventScroll:true});
        }
        v.focus=null;
      }
    } catch(error) {
      if(alive(v) && request===v.sequence) {
        v.data=null; v.state=null;
        v.host.innerHTML='<section class="panel wso-error" role="status"><p></p><button type="button" class="btn">Reintentar</button></section>';
        v.host.querySelector('p').textContent=error.message || 'No se pudo abrir el espacio.';
        v.host.querySelector('button').onclick=()=>load(v);
        if(error.code==='ACCESS'||error.status===403) document.querySelectorAll('dialog[data-organizer-team]').forEach(d=>d.close());
      }
    } finally { if(alive(v) && request===v.sequence) v.host.removeAttribute('aria-busy'); }
  }

  function render(kind,stage,ctx) {
    const period=kind==='calendar'?window.JWorkCalendar.period(ctx):null;
    const key=JSON.stringify([kind,ctx.space.id,ctx.user.id,period]);
    if(active && active.key===key && active.host.parentElement===stage) {
      active.ctx=ctx;
      if(active.data) { if(kind==='calendar') drawCalendar(active); else drawNotes(active); }
      return;
    }
    const focus=kind==='calendar'?calendarFocus(stage,ctx):null;
    const host=document.createElement('div');host.className='wso-content';
    host.setAttribute('role','region');host.setAttribute('aria-label',kind==='notes'?'Notas del equipo':'Calendario del equipo');
    const msg=document.createElement('p');msg.className='wso-loading';msg.setAttribute('role','status');
    msg.textContent=kind==='notes'?'Cargando notas…':'Cargando calendario…';host.append(msg);
    stage.replaceChildren(host);
    active={key,ctx,kind,period,host,focus,sequence:0};
    void load(active,navigationRead);
  }

  async function openEvent(id,ctx) {
    const teamId=ctx.space?.id;
    if(!teamId) return;
    try {
      const result=await api('get',{teamId,id});
      if(ctx.isCurrentSpace?.()===false || ctx.isCurrentPage?.()===false) return;
      const scoped=eventContext(ctx,calendarState(result),result.role);
      scopedDialog(teamId,()=>window.JWorkCalendar.openEvent(id,scoped));
    } catch(error) {if(ctx.isCurrentSpace?.()!==false && ctx.isCurrentPage?.()!==false)ctx.toast(error.message);}
  }
  window.addEventListener('workance:space-data-changed',e=>{
    if(active && alive(active) && e.detail?.teamId===active.ctx.space.id) void load(active);
  });
  window.addEventListener('workance:space-changed',leave);
  window.JSpaceOrganizer=Object.freeze({
    renderCalendar:(el,ctx)=>render('calendar',el,ctx),renderNotes:(el,ctx)=>render('notes',el,ctx),
    prefetchCalendar:ctx=>ctx.space?.id && ctx.isCurrentSpace?.()!==false
      ? readCalendar(ctx,window.JWorkCalendar.period(ctx),navigationRead) : Promise.resolve(),
    calendarEvents:(teamId,from,to)=>active?.kind==='calendar' && active.state && active.ctx.space.id===teamId
       ? window.JWorkCalendar.visibleEvents(active.state,undefined,from,to) : [],openEvent,leave,calendarState,noteState
  });
})();
