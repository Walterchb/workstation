/* Contexto entre turnos. La conversación visible y los datos que se envían al modelo son independientes. */
(() => {
  'use strict';
  function contextHistory(t,sourceLabel) {
    let budget = 18000;
    const history = [];
    for (const turn of t.turns.slice(-4).reverse()) {
      // Las respuestas que utilizaron un equipo se reconstruyen con los permisos de este turno.
      if (turn.sharedContext) {
        if (turn.question.length>budget) break;
        history.unshift({role:'user',content:turn.question});
        budget-=turn.question.length;
        continue;
      }
      const names = [...turn.sources].map(([number,source])=>
        '['+number+'] '+sourceLabel(source).slice(0,180)).join('\n').slice(0,1500);
      const notes = names ? '\nRegistros citados\n'+names : '';
      const content = turn.answer.slice(0,6000-notes.length)+notes;
      const pairSize = turn.question.length + content.length;
      if (pairSize > budget) break;
      history.unshift({role:'user', content:turn.question}, {role:'assistant', content});
      budget -= pairSize;
    }
    return history;
  }

  // Los IDs apuntan al registro original aunque haya cambiado su texto. El servidor
  // vuelve a comprobar el acceso y consulta el contenido vigente cuando corresponde.
  function conversationMemory(t, history) {
    const topics = [], sources = [], seen = new Set();
    const compacted = t.turns.slice(0,t.turns.length - history.filter(entry=>entry.role==='user').length).slice(-4);
    const recent = t.turns.slice(compacted.length ? -2 : -6);
    for (const turn of new Set([...compacted,...recent])) {
      const context = turn.viewContext || {};
      const reference = [context.view,context.from,context.to !== context.from ? context.to : ''].filter(Boolean).join(' · ');
      topics.push(((reference ? '('+reference+') ' : '')+turn.question).slice(0,240));
    }
    for (let index = t.turns.length - 1; index >= 0 && sources.length < 12; index--) {
      const turn = t.turns[index];
      if (turn.sharedContext) continue;
      for (const match of turn.answer.matchAll(/\[(\d+)\]/g)) {
        const source = turn.sources.get(Number(match[1]));
        if (!source || source.teamId || source.id.length > 160) continue;
        const key = source.type+'/'+source.id;
        if (seen.has(key)) continue;
        seen.add(key);
        sources.push({type:source.type,id:source.id,title:source.title.slice(0,240)});
        if (sources.length === 12) break;
      }
    }
    return {topics,sources};
  }

  function currentTeamRefs(t,teamId) {
    const unique=new Map();
    for (const turn of t.turns.slice(-3).reverse()) for (const s of turn.sources.values()) {
      if(s.teamId===teamId && !unique.has(s.type+'/'+s.id)) unique.set(s.type+'/'+s.id,{type:s.type,id:s.id});
    }
    return [...unique.values()].slice(0,8);
  }
  function team(thread,teamId) {
    const questions=thread.turns.slice(-4).map(turn=>turn.question.slice(0,600));
    return {references:currentTeamRefs(thread,teamId),...(questions.length?{questions}:{})};
  }

  function personal(thread,sourceLabel) {
    const history=contextHistory(thread,sourceLabel);
    return {history,memory:conversationMemory(thread,history)};
  }

  window.JChatHistory=Object.freeze({team,personal});
})();
