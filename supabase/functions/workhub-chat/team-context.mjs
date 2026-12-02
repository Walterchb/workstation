// Build the model's read-only view from the membership-checked team RPC.
// Directory cards, emails, invitations and private agenda IDs are never projected.
const str = value => typeof value === 'string' ? value : '';
const norm = value => str(value).normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const byText = (a,b) => a.localeCompare(b,'es');
const noteLane = {inbox:'Entrada',followup:'Por revisar',waiting:'En espera',resolved:'Resueltas'};
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const lima = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit'});
const timeInLima = new Intl.DateTimeFormat('en-GB',{timeZone:'America/Lima',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function updateDay(value) {
  const date = new Date(str(value));
  return Number.isFinite(date.valueOf()) ? lima.format(date) : '';
}
function segmentMinutes(segments) {
  const minute = v => Number(v.slice(0,2))*60 + Number(v.slice(3));
  return segments.reduce((sum,s)=>sum+(s.end ? minute(s.end)-minute(s.start) : 0),0);
}

export function teamEvidence(team,teamId,memberId,viewerId) {
  if (!team || team.id!==teamId || !['member','admin'].includes(team.role) || !Array.isArray(team.members) ||
      !Array.isArray(team.records) || !Array.isArray(team.goals)) throw new Error('structure');
  const members = new Map(team.members.map(m=>[m.id,str(m.name)]));
  if (!members.has(viewerId)) throw new Error('access');
  const goals = new Map(team.goals.map(g=>[g.id,str(g.title)]));
  const rows = [], seen = new Set(), usedGoals = new Set();
  function add(row) {
    const key=row.type+'/'+row.id;
    if (!row.id || !row.title || seen.has(key) || (memberId && row.authorId!==memberId)) return;
    seen.add(key);
    if (row.goalId) usedGoals.add(row.goalId);
    rows.push(row);
  }
  for (const item of team.records) {
    const data=item?.data;
    if (!data || !item.id || !item.authorId || !['activity','note'].includes(item.kind)) continue;
    const title=str(data.title), goalId=goals.has(item.goalId)?item.goalId:'';
    const common={title,goalId,goal:goals.get(goalId)||'',threadId:str(item.threadId),authorId:item.authorId,
      author:str(item.authorName)||members.get(item.authorId)||'Integrante anterior'};
    if (item.kind==='activity') {
      const segments=(Array.isArray(data.segments)?data.segments:[]).filter(s=>s && clock.test(s.start) &&
        (s.end==='' || (clock.test(s.end) && s.end>s.start))).map(s=>({start:s.start,end:s.end})).sort((a,b)=>byText(a.start,b.start));
      add({...common,id:item.id,type:data.kind==='space'?'space':'task',date:isoDay.test(data.date)?data.date:'',
        context:str(data.context),comment:str(data.comment),status:str(data.status),done:typeof data.done==='boolean'?data.done:null,
        segments,minutes:segmentMinutes(segments)});
    } else {
      add({...common,id:item.id,type:'note',date:isoDay.test(data.reviewDate)?data.reviewDate:'',
        body:str(data.body),topic:str(data.topic),status:noteLane[data.lane]||'',assignee:members.get(item.assigneeId)||''});
    }
    for (const update of Array.isArray(item.updates)?item.updates:[]) {
      if (!update?.id || !update.authorId || !str(update.text)) continue;
      const date=updateDay(update.createdAt);
      add({...common,id:update.id,recordId:item.id,type:'update',date,at:str(update.createdAt),
        time:date?timeInLima.format(new Date(update.createdAt)):'',
        parentType:item.kind,authorId:update.authorId,author:str(update.authorName)||members.get(update.authorId)||'Integrante anterior',text:update.text});
    }
  }
  for (const event of Array.isArray(team.events)?team.events:[]) {
    if (!event.id || !event.title || !isoDay.test(event.startDate) || event.teamId!==teamId) continue;
    add({id:event.id,type:'event',title:str(event.title),date:event.startDate,endDate:str(event.endDate)||event.startDate,
      time:str(event.startTime),endTime:str(event.endTime),allDay:event.allDay===true,eventKind:str(event.kind),
      authorId:event.authorId,author:str(event.authorName)||members.get(event.authorId)||'Integrante anterior',
      category:str(event.categoryName),description:str(event.description),location:str(event.location)});
  }
  // Contributions remain attributed to their historical author after a departure.
  const represented=rows.some(row=>row.authorId===memberId);
  if (memberId && !members.has(memberId) && !represented) throw new Error('member');
  for (const [id,title] of goals) if (title && (!memberId || usedGoals.has(id))) rows.push({type:'goal',id,title,goalId:id,goal:title,date:''});
  return {teamId,teamName:str(team.name),viewerId,viewer:members.get(viewerId),memberId:memberId||'',
    memberName:members.get(memberId)||rows.find(r=>r.authorId===memberId)?.author||'',
    people:[...members].filter(([id])=>!memberId || id===memberId).map(([id,name])=>({id,name})),rows};
}

function lookupName(entries,search,label) {
  if (!search) return {};
  const exact=entries.filter(([id,name])=>id===search || norm(name)===norm(search));
  const matches=exact.length ? exact : entries.filter(([,name])=>norm(name).includes(norm(search)));
  if (matches.length===1) return {id:matches[0][0]};
  return {error:matches.length ? 'Hay varias coincidencias de '+label+'. Distingue la identidad o pide aclaración.' : 'Sin coincidencias de '+label+' en esta perspectiva.',
    choices:matches.slice(0,12).map(([id,name])=>({id,name}))};
}
function compact(row,detail) {
  const result={...row}, clipped=[];
  for (const key of ['text','body','context','comment']) {
    const limit=detail?4200:1000;
    if (result[key]?.length>limit) {result[key]=result[key].slice(0,limit)+'…';clipped.push(key);}
  }
  if (row.segments?.length>24) {result.segments=row.segments.slice(0,24);clipped.push('segments');}
  if (clipped.length) result.excerptFields=clipped;
  return result;
}
export function teamReference(evidence,ref,limits,detail=true) {
  const row=evidence.rows.find(r=>r.type===ref.type && r.id===ref.id);
  if (!row || (limits?.from && (!row.date || (row.endDate || row.date)<limits.from)) ||
      (limits?.to && (!row.date || row.date>limits.to))) return null;
  return compact(row,detail);
}
export function searchTeamEvidence(evidence,q) {
  if (q.type==='members') {
    const term=norm(q.author==='@me'?evidence.viewer:q.author||q.text), offset=q.offset||0;
    const people=evidence.people.filter(p=>!term || norm(p.name).includes(term) || norm(p.id)===term);
    return {total:people.length,members:people.slice(offset,offset+25),nextOffset:offset+25<people.length?offset+25:null,records:[]};
  }
  const authors=new Map(evidence.people.map(p=>[p.id,p.name]));
  for (const r of evidence.rows) if (r.authorId) authors.set(r.authorId,r.author);
  const member=lookupName([...authors],q.author==='@me'?evidence.viewerId:q.author,'integrante');
  if (member.error) return {...member,records:[]};
  const goals=evidence.rows.filter(r=>r.type==='goal').map(r=>[r.id,r.title]);
  const goal=lookupName(goals,q.goal,'objetivo');
  if (goal.error) return {...goal,records:[]};
  const terms=norm(q.text).split(' ').filter(Boolean), status=norm(q.status);
  const rows=evidence.rows.filter(r=>{
    if (q.type!=='all' && q.type!==r.type || member.id && member.id!==r.authorId ||
        goal.id && goal.id!==r.goalId || q.thread && q.thread!==r.threadId ||
        q.from && (!r.date || (r.endDate || r.date)<q.from) || q.to && (!r.date || r.date>q.to) ||
        status && norm(r.status)!==status) return false;
    if (!terms.length) return true;
    const hay=norm([r.title,r.author,r.goal,r.text,r.body,r.topic,r.context,r.comment,r.assignee,r.category,r.description,r.location].filter(Boolean).join(' '));
    return terms.every(t=>hay.includes(t));
  }).sort((a,b)=>{
    const seq=byText(a.date,b.date) || byText(a.time||a.segments?.[0]?.start||'',b.time||b.segments?.[0]?.start||'');
    return (q.order==='desc'?-seq:seq)||byText(a.id,b.id);
  });
  const counts={task:0,space:0,note:0,goal:0,update:0,event:0};
  const people=new Map(), objective=new Map();
  for (const r of rows) {
    counts[r.type]++;
    if (r.type==='task' || r.type==='space') {
      const share={author:r.author,authorId:r.authorId};
      if (!people.has(r.authorId)) people.set(r.authorId,{...share,taskMinutes:0,spaceMinutes:0});
      if (!objective.has(r.goalId)) objective.set(r.goalId,{goal:r.goal||'Sin objetivo de equipo',goalId:r.goalId,taskMinutes:0,spaceMinutes:0});
      const key=r.type==='task'?'taskMinutes':'spaceMinutes';
      people.get(r.authorId)[key]+=r.minutes;
      objective.get(r.goalId)[key]+=r.minutes;
    }
  }
  const byAuthor=[...people.values()], byGoal=[...objective.values()];
  const offset=q.offset||0, page=rows.slice(offset,offset+6);
  return {total:rows.length,counts,taskMinutes:byAuthor.reduce((s,a)=>s+a.taskMinutes,0),spaceMinutes:byAuthor.reduce((s,a)=>s+a.spaceMinutes,0),
    byAuthor:byAuthor.slice(0,20),otherAuthors:Math.max(0,byAuthor.length-20),byGoal:byGoal.slice(0,20),otherGoals:Math.max(0,byGoal.length-20),
    nextOffset:offset+page.length<rows.length?offset+page.length:null,records:page.map(r=>compact(r,false))};
}
