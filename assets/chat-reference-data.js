/* El selector conserva la identidad de la fila, incluso cuando dos registros comparten título. */
(() => {
  'use strict';
  const fold = value => String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').trim();
  const scopes = {person:['tasks','all'],activity:['tasks','all'],goal:['goals','tasks','all']};
  const supports=(scope,kind)=>Boolean(scopes[kind]?.includes(scope));
  function personal(state,kind,query) {
    const terms=fold(query).split(/\s+/).filter(Boolean);
    const goals=new Map(state.goals.map(g=>[g.id,g.title]));
    const options=kind==='person' ? window.JTeamModel.entries(state).filter(e=>e.kind==='person')
      .map(p=>({id:p.id,label:p.name,detail:[p.role,p.subareaName,p.areaName].filter(Boolean).join(' · ')})) :
      kind==='goal' ? state.goals.map(g=>({id:g.id,label:g.title,detail:g.status || ''})) :
      state.tasks.filter(t=>t.kind!=='space' && t.title).map(t=>({id:t.id,label:t.title,
        detail:[t.date,t.segments?.[0]?.start,goals.get(t.goalId),t.context?.slice(0,75)].filter(Boolean).join(' · '),date:t.date}));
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
