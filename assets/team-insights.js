/* El informe del equipo usa exclusivamente las filas compartidas que devuelve su consulta autorizada. */
(() => {
  'use strict';

  const cmp = (left,right) => left.localeCompare(right,'es');
  const model = () => window.JModel;

  function members(team) {
    const people = new Map(team.members.map(person=>[person.id,person.name]));
    for (const record of team.records) {
      if (!people.has(record.authorId)) people.set(record.authorId,record.authorName);
      for (const update of record.updates || []) {
        if (!people.has(update.authorId)) people.set(update.authorId,update.authorName);
      }
    }
    return [...people].map(([id,name])=>({id,name:name || 'Integrante'})).sort((a,b)=>cmp(a.name,b.name));
  }

  function activityText(data) {
    let text='';
    const mentions=[];
    for (const field of ['context','comment']) {
      const raw=data[field];
      if (typeof raw!=='string' || !raw.trim()) continue;
      if (text) text+='\n';
      if (typeof data.context==='string' && data.context.trim() && typeof data.comment==='string' && data.comment.trim()) text+=field==='context' ? 'Contexto · ' : 'Comentario · ';
      const offset=text.length-(raw.length-raw.trimStart().length);
      for (const ref of window.JMentions?.forField(data,field) || []) {
        mentions.push({...ref, field:'comment', start:offset+ref.start, end:offset+ref.end});
      }
      text+=raw.trim();
    }
    return {text,mentions};
  }

  function summarize(team, range, scope={}) {
    const people=members(team);
    const personName=new Map(people.map(p=>[p.id,p.name]));
    const goalName=new Map(team.goals.map(g=>[g.id,g.title]));
    const byGoal=new Map(), byPerson=new Map(), groups=new Map();
    const seenRecords=new Set(), seenUpdates=new Set(), notes=[], noteMembers=new Set();
    let activityMinutes=0, spaceMinutes=0, activities=0, spaces=0, checked=0, updates=0;
    const inRange=date=>date && date>=range.from && date<=range.to;
    const includePerson=id=>!scope.memberId || scope.memberId===id;
    function contributor(id) {
      if (!byPerson.has(id)) byPerson.set(id,{id,name:personName.get(id) || 'Integrante',activities:0,minutes:0,spaceMinutes:0,updates:0});
      return byPerson.get(id);
    }
    function evidence(record,entry) {
      const groupId=record.kind==='note' ? 'note:'+record.id : 'activity:'+(record.threadId || record.id);
      if (!groups.has(groupId)) groups.set(groupId,{id:groupId,entries:[]});
      groups.get(groupId).entries.push({...entry,sourceId:record.id,title:record.data.title,goal:goalName.get(record.goalId) || 'Sin objetivo de equipo'});
    }
    for (const record of team.records) {
      if (seenRecords.has(record.id) || (scope.goalId && record.goalId!==scope.goalId)) continue;
      seenRecords.add(record.id);
      const data=record.data;
      if (record.kind==='activity' && inRange(data.date) && includePerson(record.authorId)) {
        const person=contributor(record.authorId);
        const minutes=model().minutes(data);
        if (data.kind==='space') {
          spaces++;
          spaceMinutes+=minutes;
          person.spaceMinutes+=minutes;
        } else {
          activities++;
          if (data.done) checked++;
          person.activities++;
          person.minutes+=minutes;
          activityMinutes+=minutes;
          const id=record.goalId || '';
          if (!byGoal.has(id)) byGoal.set(id,{id,title:goalName.get(id) || 'Sin objetivo de equipo',activities:0,minutes:0,stages:new Map()});
          const goal=byGoal.get(id);
          goal.activities++;
          goal.minutes+=minutes;
          if (model().statuses.includes(data.status)) goal.stages.set(data.status,(goal.stages.get(data.status)||0)+1);
          const detail=activityText(data);
          if (detail.text) {
            const time=data.segments.map(s=>s.start).sort()[0] || '';
            evidence(record,{...detail,id:record.id,date:data.date,time,authorId:person.id,
              author:record.authorName || person.name,type:'Actividad',sortAt:time});
          }
        }
      }
      if (record.kind==='note' && inRange(data.reviewDate) && (includePerson(record.authorId) || scope.memberId===record.assigneeId)) {
        noteMembers.add(record.authorId);
        if (record.assigneeId) noteMembers.add(record.assigneeId);
        notes.push({date:data.reviewDate,title:data.title,sourceId:record.id,author:record.authorName || personName.get(record.authorId) || 'Integrante',
          goal:goalName.get(record.goalId) || '',responsible:personName.get(record.assigneeId) || ''});
      }
      for (const update of record.updates || []) {
        if (seenUpdates.has(update.id) || !includePerson(update.authorId) || !update.text?.trim()) continue;
        const moment=new Date(update.createdAt);
        if (!Number.isFinite(moment.valueOf())) continue;
        const date=model().today(moment);
        if (!inRange(date)) continue;
        seenUpdates.add(update.id);
        const person=contributor(update.authorId);
        person.updates++;
        updates++;
        const time=model().timeNow(moment);
        evidence(record,{id:update.id,date,time,sortAt:time+':'+String(moment.getUTCSeconds()).padStart(2,'0')+String(moment.getUTCMilliseconds()).padStart(3,'0'),
          authorId:person.id,author:update.authorName || person.name,type:record.kind==='note'?'Actualización de nota':'Actualización firmada',text:update.text,mentions:[]});
      }
    }
    const chron=(a,b)=>cmp(a.date,b.date) || cmp(a.sortAt,b.sortAt) || cmp(a.id,b.id);
    const threads=[...groups.values()];
    for (const group of threads) group.entries.sort(chron);
    threads.sort((a,b)=>chron(b.entries.at(-1),a.entries.at(-1)));
    notes.sort((a,b)=>cmp(a.date,b.date)||cmp(a.title,b.title));
    const currentMembers=new Map(team.members.filter(person=>person.active!==false).map(person=>[person.id,person.name]));
    const absences=(team.absences || []).filter(p=>currentMembers.has(p.userId) && includePerson(p.userId) &&
      (!scope.goalId || scope.memberId || byPerson.has(p.userId) || noteMembers.has(p.userId)))
      .map(p=>({...p,name:currentMembers.get(p.userId) || p.name || 'Integrante'}));
    return {teamId:team.id,name:team.name,range,absences,memberName:scope.memberId ? personName.get(scope.memberId) || 'Integrante seleccionado' : '',
      goalName:scope.goalId ? goalName.get(scope.goalId) || 'Objetivo seleccionado' : '',
      activities,spaces,checked,updates,activityMinutes,spaceMinutes,threads,notes,
      byGoal:[...byGoal.values()].sort((a,b)=>b.minutes-a.minutes||cmp(a.title,b.title)),
      byPerson:[...byPerson.values()].sort((a,b)=>b.minutes-a.minutes||cmp(a.name,b.name))};
  }

  window.JTeamInsights=Object.freeze({summarize,members});
})();
