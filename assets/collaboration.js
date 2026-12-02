/* Los equipos se leen con la sesión actual. El canal sólo avisa que hay cambios. */
(() => {
  'use strict';
  const pending = new Map(), uncertain = new Map();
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
    uncertain.clear();
  }

  function account() {
    const id = store.activeOwner();
    if (id !== owner) { reset(); owner = id; }
    if (!id) throw Object.assign(new Error('Ingresa a Workance para usar Mis equipos.'),{code:'AUTH'});
    return id;
  }

  function announce(action,args,remote = false) {
    generation++;
    pending.clear();
    const detail = {action, teamId:args.teamId || '', recordId:args.recordId || ''};
    window.dispatchEvent(new CustomEvent('workance:teams-changed',{detail}));
    if (!remote && owner) {
      try { channel?.postMessage({owner,...detail}); } catch { /* Una pestaña que se cierra no invalida el guardado. */ }
    }
  }

  if (channel) channel.onmessage = ({data}) => {
    if (data?.owner && data.owner === store.activeOwner()) announce(data.action,data,true);
  };

  function read(action,teamId = '') {
    const user = account(), started = generation, key = action + '/' + teamId;
    if (pending.has(key)) return pending.get(key);
    const flight = store.teamsRequest(action,teamId ? {teamId} : {}).then(result => {
      if (account() !== user) throw new Error('Cambió la cuenta activa.');
      if (started !== generation) return read(action,teamId);
      const valid = action === 'index'
        ? result?.userId === user && Array.isArray(result.teams) && Array.isArray(result.invitations)
        : result?.id === teamId && Array.isArray(result.members) && Array.isArray(result.goals) && Array.isArray(result.records);
      if (!valid) throw new Error('La respuesta de Mis equipos está incompleta. Vuelve a cargar la vista.');
      return result;
    }).finally(() => { if (pending.get(key) === flight) pending.delete(key); });
    pending.set(key,flight);
    return flight;
  }

  async function run(action,args = {}) {
    const user = account();
    const key = JSON.stringify([action,args]);
    // Si se pierde la respuesta se reutiliza el mismo identificador al reintentar.
    const id = uncertain.get(key) || window.JModel.id();
    uncertain.set(key,id);
    try {
      const result=await store.teamsRequest(action,{...args,operationId:id});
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
    loadIndex:() => read('index'),
    loadTeam:teamId => read('team',teamId),
    run,reset,
    agendaChanged:() => { if (store.activeOwner()) { account(); announce('agenda',{}); } }
  });
})();
