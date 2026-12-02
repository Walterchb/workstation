/* Los equipos se leen con la sesión actual. El canal sólo avisa que hay cambios. */
(() => {
  'use strict';
  const pending = new Map(), uncertain = new Map(), views = new Map(), watchers = new Map();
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
    uncertain.clear(); views.clear(); catalog=null;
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
    pending.clear(); views.clear(); catalog=null;
    const detail = {action, teamId:args.teamId || '', recordId:args.recordId || ''};
    window.dispatchEvent(new CustomEvent('workance:teams-changed',{detail}));
    if (!remote && owner) {
      try { channel?.postMessage({owner,...detail}); } catch { /* Una pestaña que se cierra no invalida el guardado. */ }
    }
  }

  if (channel) channel.onmessage = ({data}) => {
    if (data?.owner && data.owner === store.activeOwner()) announce(data.action,data,true);
  };

  function read(action,teamId = '',options = {}) {
    const user = account(), started = generation, key = action + '/' + teamId;
    if (action==='index' && !options.refresh && catalog?.expires>Date.now()) return Promise.resolve(catalog.data);
    if (pending.has(key)) return pending.get(key);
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
      if (action==='index') catalog={data:result,expires:Date.now()+25000};
      return result;
    }).finally(() => { if (pending.get(key) === flight) pending.delete(key); });
    pending.set(key,flight);
    return flight;
  }


  function readView(teamId,action,params={}) {
    const user=account(), started=generation, key=JSON.stringify([teamId,action,params]);
    if (pending.has(key)) return pending.get(key);
    const cached=views.get(key), args={...params,teamId};
    // La revisión local nunca otorga acceso: aun en un acierto del caché el servidor valida la membresía.
    if (cached) args.ifRevision=cached.revision;
    const flight=store.spaceRequest(action,args).then(data=>{
      if (account()!==user) throw new Error('Cambió la cuenta activa.');
      if (started!==generation) return readView(teamId,action,params);
      if (data?.id!==teamId || data.revision==null) throw new Error('El servidor devolvió un espacio incompleto.');
      if (action==='revision') return data;
      if (data.unchanged && cached && cached.revision===data.revision) return cached;
      if (!Array.isArray(data.records) || !Array.isArray(data.goals) || !Array.isArray(data.members)) throw new Error('No se pudo leer la vista del espacio.');
      views.delete(key); views.set(key,data);
      if (views.size>16) views.delete(views.keys().next().value);
      return data;
    }).catch(error=>{
      if (['AUTH','ACCESS'].includes(error.code)) {views.clear();catalog=null;}
      throw error;
    }).finally(()=>{if (pending.get(key)===flight) pending.delete(key);});
    pending.set(key,flight);
    return flight;
  }

  function watchRevision(teamId,onChange,onAccessLost,initialRevision) {
    account();
    let observer=watchers.get(teamId);
    if (!observer) {
      const subs=new Set();
      let timer,checking=false,again=false,active=true;
      const check=async()=>{
        if (!active || document.hidden) return;
        if (checking) {again=true;return;}
        checking=true;
        try {
          const data=await readView(teamId,'revision');
          if (!active) return;
          for (const sub of subs) {
            const previous=sub.rev;sub.rev=data.revision;
            if (previous!=null && previous!==sub.rev) sub.change?.(sub.rev);
          }
        } catch(error) {
          if (active && ['AUTH','ACCESS'].includes(error.code)) {
            const list=[...subs];stop();
            for (const sub of list) sub.lost?.(error);
          }
        } finally {checking=false;if (again && active){again=false;void check();}}
      };
      function changed(event) { if (!event.detail?.teamId || event.detail.teamId===teamId) void check(); }
      function stop() {
        active=false; subs.clear(); clearInterval(timer);watchers.delete(teamId);
        document.removeEventListener('visibilitychange',check);window.removeEventListener('focus',check);
        window.removeEventListener('workance:teams-changed',changed);
      }
      document.addEventListener('visibilitychange',check);window.addEventListener('focus',check);
      window.addEventListener('workance:teams-changed',changed);
      timer=setInterval(check,35000);observer={subs,stop,check};watchers.set(teamId,observer);
    }
    const sub={rev:initialRevision,change:onChange,lost:onAccessLost};
    observer.subs.add(sub);
    if (initialRevision==null) void observer.check();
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
    loadCatalog:options => read('index','',options),
    loadTeam:teamId => read('team',teamId),
    run:(action,args)=>mutate(false,action,args),
    runSpace:(action,args)=>mutate(true,action,args),readView,watchRevision,reset,
    agendaChanged:() => { if (store.activeOwner()) { account(); announce('agenda',{}); } }
  });
})();
