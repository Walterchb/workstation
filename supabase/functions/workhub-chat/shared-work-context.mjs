import {teamEvidence,searchTeamEvidence} from './team-context.mjs';

// All calls use the visitor's bearer token. A directory contact's identity is never an agenda key.
const workKinds=new Set(['all','task','space','goal','event','update','note','metrics','mentions']);
const openState=/^(?:abiert[oa]s?|open)$/i;
const foldWork=value=>String(value||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const unavailableWork=(message,extra={})=>({complete:false,error:message,records:[],...extra});
const pageSize=80;
const maxPages=3;

function resolveWorkGoal(goals,search) {
  const value=foldWork(search);
  const exact=goals.filter(g=>g.id===search || foldWork(g.title)===value);
  const matches=exact.length?exact:goals.filter(g=>foldWork(g.title).includes(value));
  if (matches.length===1) return {id:matches[0].id};
  return {error:matches.length?'Varios objetivos coinciden. Usa el objetivo identificado en el equipo.':'No encontré ese objetivo en el catálogo del equipo.',
    choices:matches.slice(0,12).map(g=>({id:g.id,title:g.title}))};
}
function openWork(row) {
  if (row.type==='task' || row.type==='space') return ['pendiente','en proceso'].includes(foldWork(row.status));
  return row.type==='note' && ['entrada','por revisar','en espera'].includes(foldWork(row.status));
}
function compactWorkRecord(record) {
  const row={...record};
  const clipped=new Set(row.excerptFields||[]);
  for (const key of ['title','description','location','topic','category','author','goal','assignee']) {
    if (row[key]?.length>450) {row[key]=row[key].slice(0,450)+'…';clipped.add(key);}
  }
  if (clipped.size) row.excerptFields=[...clipped];
  return row;
}
const figures=['taskCount','spaceCount','taskMinutes','spaceMinutes'];
function workMetricTotals(metrics) {
  const totals={};
  for (const field of figures) {
    if (!Number.isFinite(metrics?.[field]) || metrics[field]<0) throw new Error('metrics');
    totals[field]=metrics[field];
  }
  return totals;
}
function mergeWorkMetrics(reports) {
  const result=Object.fromEntries(figures.map(key=>[key,0]));
  for (const report of reports) {
    const totals=workMetricTotals(report);
    for (const key of figures) result[key]+=totals[key];
  }
  for (const [group,label] of [['byAuthor','name'],['byGoal','title']]) {
    const groups=new Map();
    for (const report of reports) {
      for (const row of report[group]||[]) {
        const totals=workMetricTotals(row);
        if (!groups.has(row.id)) groups.set(row.id,{id:row.id,[label]:String(row[label]||'').slice(0,200),...totals});
        else for (const key of figures) groups.get(row.id)[key]+=totals[key];
      }
    }
    result[group]=[...groups.values()].slice(0,20);
    result[group+'Omitted']=Math.max(0,groups.size-20);
  }
  return result;
}

const relationWindow=pageSize*maxPages;
const relationCursor=1000;
const relationTypes=new Set(['area','subarea','person']);
const wordCharacter=/[\p{L}\p{N}\p{M}_]/u;

function qualifiedRelation(value,owner='') {
  if (typeof value!=='string' || !value) return '';
  if (value.startsWith('[')) {
    try {
      const pair=JSON.parse(value);
      return Array.isArray(pair) && pair.length===2 && pair.every(id=>typeof id==='string' && id)?JSON.stringify(pair):'';
    } catch {return '';}
  }
  return owner?JSON.stringify([owner,value]):'';
}
function mentionExcerpt(text,start,end) {
  return (start>155?'…':'')+text.slice(Math.max(0,start-155),end+205)+(end+205<text.length?'…':'');
}
function matchWorkRelation(record,entry) {
  if (record.kind!=='activity' || record.data?.kind==='space' || !record.authorId) return null;
  const matches=[];
  const refs=Array.isArray(record.data.mentions)?record.data.mentions:[];
  let direct=false;
  for (const ref of refs) {
    if (!ref || !relationTypes.has(ref.kind) || !['context','comment'].includes(ref.field)) continue;
    const text=record.data[ref.field], label=ref.label;
    if (typeof text!=='string' || typeof label!=='string' || !label || !Number.isInteger(ref.start) || ref.start<0 ||
        ref.end!==ref.start+label.length+1 || text.slice(ref.start,ref.end)!=='@'+label ||
        wordCharacter.test(text.slice(Math.max(0,ref.start-1),ref.start)) || wordCharacter.test(text.slice(ref.end,ref.end+1))) continue;
    const id=qualifiedRelation(ref.id,record.authorId);
    if (!id) continue;
    const owner=JSON.parse(id)[0];
    const same=entry.kind===ref.kind && id===entry.id;
    const atArea=entry.kind==='area' && ref.kind!=='area' && qualifiedRelation(ref.areaId,owner)===entry.id;
    const atSub=entry.kind==='subarea' && ref.kind==='person' && qualifiedRelation(ref.subareaId,owner)===entry.id;
    if (!same && !atArea && !atSub) continue;
    direct=direct||same;
    if (matches.length<4) matches.push({field:ref.field,excerpt:mentionExcerpt(text,ref.start,ref.end),label});
  }
  if (matches.length) return {relation:direct?'directMention':'affiliationAtMention',evidence:matches};
  // An unlinked literal is never substituted for an identity, including a stale offset or a known homonym.
  if (!entry.uniqueName || entry.sameName || refs.length || !entry.name || entry.name.length<3) return null;
  const needle=foldWork(entry.name);
  for (const field of ['context','comment']) {
    const text=record.data[field];
    if (typeof text!=='string') continue;
    // Match on whole tokens, preserve exact positions for excerpts, and skip names that merely prefix another word.
    const tokens=Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu));
    const words=needle.match(/[\p{L}\p{N}]+/gu)||[];
    if (!words.length) continue;
    for (let i=0;i<=tokens.length-words.length;i++) {
      if (!words.every((word,k)=>word===foldWork(tokens[i+k][0]))) continue;
      const first=tokens[i],last=tokens[i+words.length-1];
      return {relation:'unverifiedText',evidence:[{field,excerpt:mentionExcerpt(text,first.index,last.index+last[0].length)}]};
    }
  }
  return null;
}

export function createSharedWorkReader({rpc,userId}) {
  const snapshots=new Map();
  function read(teamId,action,args={}) {
    const body={p_action:action,p_args:{teamId,...args}};
    const key=JSON.stringify(body);
    if (!snapshots.has(key)) snapshots.set(key,(async()=>{
      const value=await rpc('workance_space',body);
      if (!value || value.id!==teamId || !Array.isArray(value.records)) throw new Error('structure');
      return value;
    })());
    return snapshots.get(key);
  }
  async function readRelations({teamId,memberId,entry,from,to,order,offset,args}) {
    if (!entry || !relationTypes.has(entry.kind) || !qualifiedRelation(entry.id) ||
        entry.origin!=='team') return unavailableWork('Primero identifica la ficha en el directorio compartido de este equipo.');
    const block=Math.floor(offset/relationCursor),pos=offset%relationCursor;
    if (pos>=relationWindow) return unavailableWork('Usa el cursor de continuación devuelto por la consulta.');
    const parts=[];
    let more=true;
    for (let i=0; i<maxPages && more;i++) {
      const page=await read(teamId,'chat',{...args,kind:'activity',limit:pageSize,offset:block*relationWindow+i*pageSize});
      const allowed=teamEvidence(page,teamId,'',userId);
      if (memberId && !allowed.people.some(p=>p.id===memberId)) return unavailableWork('No se encontró el integrante autorizado.');
      if (i && parts[0].revision!==page.revision) return unavailableWork('Los registros cambiaron mientras se consultaban las menciones. Repite la búsqueda.');
      parts.push(page);
      more=page.hasMore===true;
    }
    const relations=new Map(),records=parts.flatMap(p=>p.records);
    for (const item of records) {
      if (!item?.id || (memberId && item.authorId!==memberId) || (from && !(item.data?.date>=from)) || (to && !(item.data?.date<=to))) continue;
      const relation=matchWorkRelation(item,entry);
      if (relation) relations.set(item.id,relation);
    }
    const view=teamEvidence({...parts[0],records,events:[]},teamId,memberId,userId);
    const related=view.rows.filter(row=>row.type==='task' && relations.has(row.id));
    const sample=searchTeamEvidence({...view,rows:related},{type:'task',from,to,order,offset:pos});
    const next=sample.nextOffset!==null?block*relationCursor+sample.nextOffset:more?(block+1)*relationCursor:null;
    const complete=!block && !more;
    const verified=related.filter(r=>relations.get(r.id).relation!=='unverifiedText').length;
    return {teamId,teamName:view.teamName,complete,...(complete?{verified,possibleText:related.length-verified,total:related.length}:{incompleto:true,
        aviso:'La cobertura abarca una parte del historial. Continúa con nextOffset o acota las fechas antes de concluir; los totales de esta ventana no representan todo el equipo.'}),
      ficha:entry.name,tipo:entry.kind,nextOffset:next,
      interpretation:'directMention identifica la ficha; affiliationAtMention procede del área o subárea registrada entonces. unverifiedText es solo una coincidencia posible del nombre. Lee los fragmentos por fecha: una mención o una fila culminada no confirma quién debe algo ni que la solicitud se resolviera.',
      records:sample.records.map(row=>({...compactWorkRecord(row),...relations.get(row.id)}))};
  }
  return async function querySharedWork({teamId,memberId='',kind='all',text='',goal='',from='',to='',status='',order='desc',offset=0,thread='',directoryEntry}) {
    if (!teamId || !workKinds.has(kind) || !Number.isSafeInteger(offset) || offset<0 || (from && to && from>to))
      return unavailableWork('Revisa el equipo, tipo de registro, fechas y página solicitada.');
    const args={};
    if (memberId) args.memberId=memberId;
    if (from) args.from=from;
    if (to) args.to=to;
    if (thread) args.threadId=thread;
    const info={teamId};
    if (kind==='goal' && status) return unavailableWork('El catálogo de objetivos compartidos contiene su nombre. Para conocer el avance consulta las actividades, las notas y las actualizaciones del objetivo.',info);
    const catalogOnly=kind==='goal' && !memberId && !from && !to && !thread;
    if (goal || kind==='metrics' || catalogOnly) {
      const meta=await read(teamId,'meta');
      const view=teamEvidence(meta,teamId,'',userId);
      info.teamName=view.teamName;
      if (memberId && !view.people.some(p=>p.id===memberId)) return unavailableWork('El integrante no pertenece actualmente al equipo.',info);
      if (goal) {
        const match=resolveWorkGoal(meta.goals,goal);
        if (!match.id) return unavailableWork(match.error,{...info,choices:match.choices});
        args.goalId=match.id;
      }
      if (catalogOnly) {
        const result=searchTeamEvidence(view,{type:'goal',text,goal:args.goalId,offset,order});
        return {...result,...info,complete:true,records:result.records.map(compactWorkRecord)};
      }
      if (kind==='metrics') {
        if (text.trim()) return unavailableWork('Usa objetivo, integrante, fechas o estado para calcular métricas. Para búsquedas de texto consulta los registros.',info);
        const statuses=openState.test(status)?['Pendiente','En proceso']:[status];
        const reports=await Promise.all(statuses.map(s=>read(teamId,'metrics',{...args,...(s?{status:s}:{})})));
        if (reports.some(page=>page.revision!=null && page.revision!==meta.revision))
          return unavailableWork('Los registros cambiaron mientras se calcularon las métricas. Vuelve a consultar.',info);
        return {...info,complete:true,records:[],metrics:mergeWorkMetrics(reports.map(r=>r.metrics)),
          unidad:'Registros únicos y minutos-persona de tramos cerrados. Los espacios se contabilizan por separado.'};
      }
    }

    if (kind==='mentions') return readRelations({teamId,memberId,entry:directoryEntry,from,to,order,offset,args});
    if (kind==='task' || kind==='space') args.kind='activity';
    else if (kind==='note' || kind==='event') args.kind=kind;
    if (text && kind!=='goal') args.query=text;
    const parts=[];
    let more=true;
    for (let i=0;i<maxPages && more;i++) {
      const part=await read(teamId,'chat',{...args,limit:pageSize,offset:i*pageSize});
      // Validate the team, membership and shape before using anything from this page.
      const pageView=teamEvidence(part,teamId,'',userId);
      info.teamName=pageView.teamName;
      if (memberId && !pageView.people.some(p=>p.id===memberId)) return unavailableWork('El integrante ya no pertenece al equipo.',info);
      if (i && part.revision!==parts[0].revision) return unavailableWork('La información cambió durante la lectura. Vuelve a consultar.',info);
      parts.push(part);
      const moreRecords=kind!=='event' && part.hasMore===true;
      const moreEvents=(kind==='all' || kind==='event') && (part.events?.length||0)>=pageSize;
      more=moreRecords || moreEvents;
    }
    const records=parts.flatMap(p=>p.records);
    const combined=teamEvidence({...parts[0],records,events:parts.flatMap(p=>p.events||[])},teamId,'',userId);
    let rows=combined.rows;
    if (memberId) {
      const assigned=new Set(records.filter(r=>r.kind==='note' && r.assigneeId===memberId).map(r=>r.id));
      rows=rows.filter(r=>r.authorId===memberId || r.type==='note' && assigned.has(r.id));
    }
    if (memberId || from || to || thread) {
      const goals=new Set(rows.filter(r=>r.type!=='goal' && r.goalId && (!thread || r.threadId===thread) &&
        (!from || (r.endDate||r.date)>=from) && (!to || r.date && r.date<=to)).map(r=>r.goalId));
      rows=[...rows.filter(r=>r.type!=='goal'),...combined.rows.filter(r=>r.type==='goal' && goals.has(r.id))];
    }
    if (openState.test(status)) rows=rows.filter(openWork);
    const query={type:kind,text,status:openState.test(status)?'':status,offset,order:order==='asc'?'asc':'desc',
      ...(kind==='goal'?{}:{thread,from,to})};
    if (args.goalId) rows=rows.filter(r=>r.goalId===args.goalId);
    const result=searchTeamEvidence({...combined,rows},query);
    const sample=result.records.map(compactWorkRecord);
    if (more) return {...info,complete:false,incompleto:true,aviso:'Hay más registros compartidos. Acota el período, objetivo o integrante antes de concluir; usa metrics para totales.',
      records:sample,nextOffset:result.nextOffset};
    return {...result,...info,complete:true,records:sample};
  };
}
