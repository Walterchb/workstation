/* Las actividades se eligen por objetivo y título. El ID de una fila permite volver a localizar el grupo. */
(() => {
  'use strict';
  const fold = value => String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').trim();
  const scopes = {person:['tasks','all'],activity:['tasks','all'],goal:['goals','tasks','all']};
  const supports=(scope,kind)=>Boolean(scopes[kind]?.includes(scope));
  function activityOptions(state) {
    const goals=new Map(state.goals.map(g=>[g.id,g.title]));
    const groups=new Map(), names=new Map();
    for (const task of state.tasks) {
      if (task.kind==='space' || !task.title || !task.id) continue;
      const name=window.JModel.activityTitleKey(task.title);
      if (!name) continue;
      const goalId=task.goalId || '', key=JSON.stringify([goalId,name]), date=task.date || '';
      const existing=groups.get(key);
      if (!existing) {
        groups.set(key,{anchor:task,date,name,goalId});
        names.set(name,(names.get(name) || 0)+1);
      } else {
        if (date>existing.date) existing.date=date;
        const first=existing.anchor;
        if (date<(first.date || '') || (date===(first.date || '') && task.id<first.id)) existing.anchor=task;
      }
    }
    return [...groups.values()].map(({anchor,date,name,goalId})=>({
      id:'group:'+anchor.id,label:anchor.title.trim().replace(/\s+/g,' '),date,
      detail:names.get(name)>1 ? goals.get(goalId) || 'Sin objetivo' : ''
    }));
  }
  function personal(state,kind,query) {
    const terms=fold(query).split(/\s+/).filter(Boolean);
    const options=kind==='person' ? window.JTeamModel.entries(state).filter(e=>e.kind==='person')
      .map(p=>({id:p.id,label:p.name,detail:[p.role,p.subareaName,p.areaName].filter(Boolean).join(' · ')})) :
      kind==='goal' ? state.goals.map(g=>({id:g.id,label:g.title,detail:g.status || ''})) :
      activityOptions(state);
    return options.filter(p=>terms.every(word=>fold(p.label+' '+p.detail).includes(word)))
      .sort((a,b)=>Number(fold(b.label)===fold(query))-Number(fold(a.label)===fold(query)) ||
        Number(fold(b.label).startsWith(fold(query)))-Number(fold(a.label).startsWith(fold(query))) ||
        String(b.date||'').localeCompare(String(a.date||'')) || a.label.localeCompare(b.label,'es') || a.id.localeCompare(b.id))
      .slice(0,12).map(({id,label,detail})=>({kind,id,label,detail}));
  }
  async function search({ctx,teamId,memberId,scope='all',kind,query=''}) {
    if (!scopes[kind] || !ctx.user?.id || ctx.isCurrentSpace?.()===false || (ctx.space?.id || '')!==(teamId || '')) return [];
    if (!teamId) return supports(scope,kind)?personal(ctx.state,kind,query):[];
    const rows=await window.JStore.chatMentionRequest('search',{teamId,kind,query:query.slice(0,160),...(memberId?{memberId}:{})});
    return ctx.isCurrentSpace?.()!==false && Array.isArray(rows)?rows.map(({id,label,detail})=>({kind,id,label,detail})):[];
  }
  window.JChatReferenceData=Object.freeze({search,supports});
})();
