/* Los equipos se leen con la sesión actual. El canal sólo avisa que hay cambios. */
(() => {
  'use strict';
  const pending = new Map(), uncertain = new Map(), views = new Map(), reading = new Map(), watchers = new Map();
  const navigationLease = 15000, maxViews = 24;
  let serial = 0;
  let catalog = null;
  const store = window.JStore;
  let owner = null, generation = 0;
  let channel = null;
  try {
    if (typeof window.BroadcastChannel === 'function') {
      channel = new window.BroadcastChannel('workance:teams:' + window.location.pathname.replace(/index\.html$/i,''));
    }
  } catch { /* En navegación restringida, cada vista sigue revalidando en el servidor. */ }

  function reset() {
    generation++;
    owner = null;
    pending.clear();
    uncertain.clear(); views.clear(); reading.clear(); catalog=null;
    for (const observer of watchers.values()) observer.stop();
  }

  function account() {
    const id = store.activeOwner();
    if (id !== owner) { reset(); owner = id; }
    if (!id) throw Object.assign(new Error('Ingresa a Workance para usar Mis equipos.'),{code:'AUTH'});
    return id;
  }

  function announce(action,args,remote = false) {
    generation++;
    pending.clear(); views.clear(); reading.clear(); catalog=null;
    for (const observer of watchers.values()) observer.expire();
    const detail = {action, teamId:args.teamId || '', recordId:args.recordId || ''};
    window.dispatchEvent(new CustomEvent('workance:teams-changed',{detail}));
    if (!remote && owner) {
      try { channel?.postMessage({owner,...detail}); } catch { /* Una pestaña que se cierra no invalida el guardado. */ }
    }
  }

  if (channel) channel.onmessage = ({data}) => {
    if (data?.owner && data.owner === store.activeOwner()) announce(data.action,data,true);
  };

  function peekCatalog() {
    account();
    return catalog?.expires>Date.now() ? catalog.data : null;
  }

  function read(action,teamId = '',options = {}) {
    const user = account(), started = generation, key = action + '/' + teamId;
    if (action==='index' && !options.refresh && catalog?.expires>Date.now()) return Promise.resolve(catalog.data);
    if (pending.has(key)) return pending.get(key);
    const watched=action==='index' ? [...watchers] : [];
    const issued=++serial, requestedAt=Date.now();
    const fetchData=action==='index' && store.spaceRequest
      ? store.spaceRequest('catalog',{}).catch(error=>{
          if(error.code==='TEAMS_SETUP' || error.code==='SPACES_SETUP') return store.teamsRequest('index',{});
          throw error;
        })
      : store.teamsRequest(action,teamId ? {teamId} : {});
    const flight = fetchData.then(result => {
      if (account() !== user) throw new Error('Cambió la cuenta activa.');
      if (started !== generation) return read(action,teamId,options);
      const valid = action === 'index'
        ? result?.userId === user && Array.isArray(result.teams) && Array.isArray(result.invitations)
        : result?.id === teamId && Array.isArray(result.members) && Array.isArray(result.goals) && Array.isArray(result.records);
      if (!valid) throw new Error('La respuesta de Mis equipos está incompleta. Vuelve a cargar la vista.');
      if (action==='index') {
        catalog={data:result,expires:Date.now()+25000};
        for (const [id,observer] of watched) {
          if (watchers.get(id)!==observer) continue;
          const team=result.teams.find(t=>t.id===id);
          if (team?.revision!=null) observer.validated(team.revision,issued,requestedAt);
          else {observer.expire();void observer.check();}
        }
      }
      return result;
    }).catch(error=>{
      if (owner===user && started===generation && pending.get(key)===flight) handleDenied(teamId,error);
      throw error;
    }).finally(() => { if (pending.get(key) === flight) pending.delete(key); });
    pending.set(key,flight);
    return flight;
  }


  function clearTeam(teamId) {
    for (const [key,row] of views) if (row.teamId===teamId) views.delete(key);
    for (const [key,row] of reading) if (row.teamId===teamId) reading.delete(key);
  }

  function handleDenied(teamId,error) {
    if (!['ACCESS','AUTH'].includes(error.code) && ![401,403].includes(error.status)) return;
    generation++; catalog=null; pending.clear(); reading.clear();
    if (teamId && error.code!=='AUTH' && error.status!==401) {
      clearTeam(teamId); watchers.get(teamId)?.lost(error);
    } else {
      views.clear(); for (const observer of [...watchers.values()]) observer.lost(error);
    }
  }

  const calendarAction='calendar-range';
  function plainRange(params) {
    return Object.keys(params).length===2 && typeof params.from==='string' && typeof params.to==='string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(params.from) && /^\d{4}-\d{2}-\d{2}$/.test(params.to) && params.from<=params.to;
  }

  function cachedNavigation(key,teamId,action,params,revision) {
    const exact=views.get(key);
    if (exact && exact.data.revision===revision) return exact.data;
    if ((action!=='agenda' && action!==calendarAction) || !plainRange(params)) return null;
    for (const entry of views.values()) {
      if (entry.teamId!==teamId || entry.action!==action || entry.data.revision!==revision || !entry.range ||
          entry.range.from>params.from || entry.range.to<params.to) continue;
      const data=entry.data;
      if (action===calendarAction) {
        return {...data,events:data.events.filter(e=>e.startDate<=params.to && e.endDate>=params.from)};
      }
      return {...data,records:data.records.filter(row=>row.data.date>=params.from && row.data.date<=params.to)};
    }
    return null;
  }

  function changedSpace() {
    return Object.assign(new Error('Cambió el espacio activo.'),{code:'SPACE_CHANGED'});
  }

  function readView(teamId,action,params={},options={}) {
    const user=account(), started=generation, observer=watchers.get(teamId);
    const key=JSON.stringify([teamId,action,params]);
    const isCalendar=action===calendarAction;
    const forNavigation=options.preferCache && !options.refresh && observer && action!=='revision';
    if (reading.has(key)) return reading.get(key).flight;
    // Sólo la navegación del espacio abierto puede usar una revisión validada recientemente.
    // Detalles protegidos, edición, exportación y consultas sin esta opción siempre llegan al servidor.
    if (forNavigation && observer.isFresh()) {
      const hit=cachedNavigation(key,teamId,action,params,observer.revision);
      if (hit) return Promise.resolve().then(()=>{
        if (account()!==user || watchers.get(teamId)!==observer) throw changedSpace();
        if (started!==generation || hit.revision!==observer.revision || !observer.isFresh()) return readView(teamId,action,params,options);
        return hit;
      });
    }
    if (forNavigation && isCalendar && !observer.isFresh() &&
        cachedNavigation(key,teamId,action,params,observer.revision)) {
      // El RPC de calendario no implementa ifRevision. Una comprobación ligera evita releer el mismo mes.
      return readView(teamId,'revision').then(()=>{
        if (user!==account() || observer!==watchers.get(teamId)) throw changedSpace();
        const hit=observer.isFresh() && cachedNavigation(key,teamId,action,params,observer.revision);
        return hit || readView(teamId,action,params);
      });
    }
    const cached=views.get(key)?.data, args={...params,teamId};
    if (cached && !isCalendar) args.ifRevision=cached.revision;
    const issued=++serial, requestedAt=Date.now();
    const request=isCalendar ? store.calendarSpaceRequest('range',args) : store.spaceRequest(action,args);
    const flight=request.then(data=>{
      if (account()!==user || (observer && watchers.get(teamId)!==observer)) throw changedSpace();
      if (started!==generation || reading.get(key)?.flight!==flight) return readView(teamId,action,params);
      if (data?.id!==teamId || data.revision==null) throw new Error('El servidor devolvió un espacio incompleto.');
      const current=watchers.get(teamId);
      if (current?.revision!=null && Number(data.revision)<Number(current.revision)) {
        // Otra consulta, catálogo o sondeo ya vio una transacción posterior.
        reading.delete(key); return readView(teamId,action,params);
      }
      if (action==='revision') {current?.validated(data.revision,issued,requestedAt);return data;}
      let result=data;
      if (data.unchanged && cached && cached.revision===data.revision) result=cached;
      else if (isCalendar ? !Array.isArray(data.categories)||!Array.isArray(data.events) :
          !Array.isArray(data.records)||!Array.isArray(data.goals)||!Array.isArray(data.members)) {
        throw new Error('No se pudo leer la vista del espacio.');
      }
      views.delete(key); views.set(key,{teamId,action,data:result,range:plainRange(params)?{from:params.from,to:params.to}:null});
      if (views.size>maxViews) views.delete(views.keys().next().value);
      current?.validated(data.revision,issued,requestedAt);
      return result;
    }).catch(error=>{
      if (owner===user && started===generation && reading.get(key)?.flight===flight) handleDenied(teamId,error);
      throw error;
    }).finally(()=>{if (reading.get(key)?.flight===flight) reading.delete(key);});
    reading.set(key,{teamId,flight});
    return flight;
  }

  function watchRevision(teamId,onChange,onAccessLost,initialRevision) {
    account();
    let observer=watchers.get(teamId);
    if (!observer) {
      const subs=new Set();
      let timer,active=true,expires=0,minIssued=0;
      function expire() {expires=0;minIssued=serial+1;}
      function validated(revision,issued,requestedAt) {
        if (!active || Number(revision)<Number(observer.revision)) return;
        const catalogRow=catalog?.data.teams.find(team=>team.id===teamId);
        if (catalogRow && catalogRow.revision!=null && catalogRow.revision!==revision) catalog=null;
        observer.revision=revision;
        if (issued>=minIssued && !document.hidden) expires=Math.max(expires,requestedAt+navigationLease);
        for (const sub of subs) {
          const previous=sub.rev;sub.rev=revision;
          if (previous!=null && previous!==revision) sub.change?.(revision);
        }
      }
      function check() {
        if (active && !document.hidden) return readView(teamId,'revision').catch(()=>{});
      }
      function resume() {
        expire();
        const prior=reading.has(JSON.stringify([teamId,'revision',{}]));
        const refreshed=check();
        // Una comprobación iniciada antes de volver a la pestaña no renueva el permiso local.
        if (prior && refreshed) void refreshed.then(()=>{if (active && !observer.isFresh()) void check();});
      }
      function changed(event) {if (!event.detail?.teamId || event.detail.teamId===teamId) void check();}
      function stop() {
        active=false;subs.clear();clearInterval(timer);watchers.delete(teamId);clearTeam(teamId);
        document.removeEventListener('visibilitychange',resume);window.removeEventListener('focus',resume);
        window.removeEventListener('workance:teams-changed',changed);
      }
      function lost(error) {
        const listeners=[...subs];stop();
        for (const sub of listeners) sub.lost?.(error);
      }
      observer={subs,stop,check,lost,expire,validated,revision:initialRevision,
        isFresh:()=>active && !document.hidden && expires>Date.now()};
      watchers.set(teamId,observer);
      document.addEventListener('visibilitychange',resume);window.addEventListener('focus',resume);
      window.addEventListener('workance:teams-changed',changed);
      timer=setInterval(check,35000);
    }
    const sub={rev:initialRevision,change:onChange,lost:onAccessLost};
    observer.subs.add(sub);
    if (initialRevision==null || (observer.revision!=null && initialRevision!==observer.revision)) void observer.check();
    return ()=>{observer.subs.delete(sub);if (!observer.subs.size && watchers.get(teamId)===observer) observer.stop();};
  }

  async function mutate(space,action,args = {}) {
    const user = account();
    const key = JSON.stringify([space,action,args]);
    // Si se pierde la respuesta se reutiliza el mismo identificador al reintentar.
    const id = uncertain.get(key) || window.JModel.id();
    uncertain.set(key,id);
    try {
      const send=space ? store.spaceRequest : store.teamsRequest;
      const result=await send(action,{...args,operationId:id});
      if (account() !== user) throw new Error('Cambió la cuenta activa.');
      if (uncertain.get(key) === id) uncertain.delete(key);
      announce(action,args);
      return result;
    } catch (error) {
      if (error.code !== 'NETWORK' && uncertain.get(key) === id) uncertain.delete(key);
      throw error;
    }
  }

  window.JCollab = Object.freeze({
    loadIndex:options => read('index','',options),
    loadCatalog:options => read('index','',options),peekCatalog,
    readCalendarRange:(teamId,range,options)=>readView(teamId,calendarAction,range,options),
    invalidateTeam:teamId=>{account();announce('organizer',{teamId});},
    loadTeam:teamId => read('team',teamId),
    run:(action,args)=>mutate(false,action,args),
    runSpace:(action,args)=>mutate(true,action,args),readView,watchRevision,reset,
    agendaChanged:(action='agenda') => { if (store.activeOwner()) { account(); announce(action,{}); } }
  });
})();
