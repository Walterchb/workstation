// Resuelve la selección por ID en el documento autorizado de este turno.
import {queryWorkspace} from './context.mjs';

const mentionActivityKey = title => String(title || '').normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('es-PE');

export function personalMention(document,ref,{scope,today,period,offset}) {
  const {kind,id}=ref, tasks=scope==='tasks' || scope==='all', goals=scope==='goals' || scope==='all';
  const query={...period,offset,order:'desc'}, directory=document.team || {};
  let label, detail='', result, objective;
  if (kind==='activity' && tasks) {
    const grouped=id.startsWith('group:'), anchor=grouped?id.slice(6):id;
    const task=document.tasks.find(r=>r.id===anchor && r.kind!=='space');
    if (!task) return;
    label=task.title;
    if (grouped) {
      const titleKey=mentionActivityKey(task.title), goalId=task.goalId || '';
      const rows=document.tasks.filter(r=>r.kind!=='space' && (r.goalId || '')===goalId && mentionActivityKey(r.title)===titleKey);
      result=queryWorkspace({...document,tasks:rows},{...query,type:'task'},scope,today);
    } else {
      result=queryWorkspace(document,{...query,type:'task',id},scope,today);
    }
  } else if (kind==='person' && tasks) {
    const person=directory.people?.find(r=>r.id===id && !r.archived);
    const area=person && directory.areas?.find(r=>r.id===person.areaId && !r.archived);
    const sub=person?.subareaId && directory.subareas?.find(r=>r.id===person.subareaId && !r.archived && r.areaId===person.areaId);
    if (!area || (person.subareaId && !sub)) return;
    label=person.name;
    detail=[person.role,sub?.name,area.name].filter(Boolean).join(' · ');
    result=queryWorkspace(document,{...query,type:'mentions',mentionPersonId:id},scope,today);
  } else if (kind==='goal' && (goals || tasks)) {
    const goal=document.goals.find(r=>r.id===id);
    if (!goal) return;
    label=goal.title;
    if (goals && !period?.to && !period?.from && offset===0) {
      objective=queryWorkspace(document,{type:'goal',id},scope,today).records[0];
    }
    result=tasks ? queryWorkspace({...document,tasks:document.tasks.filter(r=>r.goalId===id)}, {...query,type:'task'},scope,today) :
      {records:[],total:0};
  } else return;
  return {label,detail,total:result.total,records:result.records,objective};
}
