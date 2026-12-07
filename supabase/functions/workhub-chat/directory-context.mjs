// Read-only directory lookup. Instantiate once per authenticated chat request.
const dirString = value => typeof value === 'string' ? value.trim() : '';
const dirList = value => Array.isArray(value) ? value : [];
const dirKindOrder = ['area','subarea','person','member'];
const dirWords = value => dirString(value).normalize('NFD').replace(/\p{M}/gu,'').toLocaleLowerCase('es-PE')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const dirEmail = value => {
  const email=dirString(value).toLowerCase();
  return email.length<=254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : '';
};
const dirHasName = item => item && dirString(item.id) && dirString(item.name);
const dirCompare = (a,b) => a.localeCompare(b,'es-PE') || (a<b?-1:a>b?1:0);

function directoryTermsMatch(text,fields) {
  const terms=dirWords(text).split(' ').filter(Boolean);
  if (!terms.length) return !dirString(text);
  const words=dirWords(fields.filter(Boolean).join(' ')).split(' ');
  return terms.every(term=>words.some(word=>word===term || (term.length>=3 && word.startsWith(term))));
}
function directoryFilter(needle,id,name) {
  return !needle || needle===id || directoryTermsMatch(needle,[name]);
}
function checkedDirectory(result,field,identity,expected) {
  if (!result || result[identity]!==expected || !Array.isArray(result[field])) throw new Error('Directorio no disponible.');
  return result[field];
}
function localAreaGroups(team) {
  const subs=new Map(), people=new Map();
  function byArea(index,item) {
    if (!dirHasName(item)) return;
    if (!index.has(item.areaId)) index.set(item.areaId,[]);
    index.get(item.areaId).push(item);
  }
  for (const item of dirList(team?.subareas)) byArea(subs,item);
  for (const item of dirList(team?.people)) byArea(people,item);
  return dirList(team?.areas).filter(dirHasName).map(area=>({area,subareas:subs.get(area.id)||[],people:people.get(area.id)||[]}));
}
function directoryRoster(members) {
  const byEmail=new Map();
  const rows=[];
  for (const m of members.filter(dirHasName)) {
    const email=dirEmail(m.email);
    if (email) byEmail.set(email,byEmail.has(email)?null:m.id);
    rows.push({kind:'member',id:m.id,accountId:m.id,name:m.name,teamRole:m.role==='admin'?'Administrador':'Miembro',
      email,origin:'team',archived:false});
  }
  return {rows,byEmail};
}
function flattenDirectory(groups,roster,opts) {
  const rows=[];
  for (const group of groups) {
    const {area}=group;
    if (!dirHasName(area) || (group.origin!=='personal' && !dirString(group.ownerId))) continue;
    const key=id=>group.origin==='personal'?id:JSON.stringify([group.ownerId,id]);
    const areaId=key(area.id);
    const scope=area.scope==='external'?'external':'internal';
    const source={origin:group.origin,scope,area:area.name,areaId,...(group.ownerName?{ownerName:group.ownerName}:{}),
      ...(group.teamNames?.length?{teamNames:group.teamNames}:{})};
    const branchPeople=new Map(), subareas=new Map(), contacts=[];
    for (const sub of dirList(group.subareas)) {
      if (!dirHasName(sub) || sub.areaId!==area.id) continue;
      subareas.set(sub.id,sub);
    }
    for (const p of dirList(group.people)) {
      if (!dirHasName(p) || p.areaId!==area.id) continue;
      const sub=p.subareaId && subareas.get(p.subareaId);
      if (p.subareaId && !sub) continue;
      const archived=!!(area.archived || sub?.archived || p.archived);
      if (archived && !opts.includeArchived) continue;
      const email=dirEmail(p.email), accountId=email && roster?.byEmail.get(email);
      if (opts.memberId && accountId!==opts.memberId) continue;
      if (sub) branchPeople.set(sub.id,1+(branchPeople.get(sub.id)||0));
      contacts.push({...source,kind:'person',id:key(p.id),name:p.name,archived,
        ...(sub?{subarea:sub.name,subareaId:key(sub.id)}:{}),...(dirString(p.role)?{role:p.role}:{}),
        ...(accountId?{accountId}:{}),email,detail:dirString(p.detail)});
    }
    const branches=[];
    for (const sub of subareas.values()) {
      const archived=!!(area.archived || sub.archived);
      const people=branchPeople.get(sub.id)||0;
      if ((archived && !opts.includeArchived) || (opts.memberId && !people)) continue;
      branches.push({...source,kind:'subarea',id:key(sub.id),name:sub.name,subarea:sub.name,subareaId:key(sub.id),archived,people});
    }
    if ((!area.archived || opts.includeArchived) && (!opts.memberId || contacts.length)) {
      rows.push({...source,kind:'area',id:areaId,name:area.name,archived:!!area.archived,subareas:branches.length,people:contacts.length});
    }
    for (const row of branches) rows.push(row);
    for (const row of contacts) rows.push(row);
  }
  return rows;
}
function directoryPage(rows,options) {
  const {kind='all',text='',area='',subarea='',offset=0,contact=false,scope=''}=options;
  const selected=rows.filter(r=>(kind==='all' || r.kind===kind) && (!scope || r.scope===scope) &&
    directoryFilter(area,r.areaId,r.area) && directoryFilter(subarea,r.subareaId,r.subarea) &&
    (!text || r.id===text || r.accountId===text ||
      directoryTermsMatch(text,[r.name,r.area,r.subarea,r.role,r.teamRole,r.detail,r.email])));
  const counts={area:0,subarea:0,person:0,member:0}, duplicates=new Map();
  for (const r of selected) {
    counts[r.kind]++;
    const key=r.kind+':'+dirWords(r.name);
    duplicates.set(key,1+(duplicates.get(key)||0));
  }
  const rank=r=>!text?0:r.id===text || r.accountId===text || dirWords(r.name)===dirWords(text)?0:
    directoryTermsMatch(text,[r.name])?1:2;
  selected.sort((a,b)=>rank(a)-rank(b) || dirKindOrder.indexOf(a.kind)-dirKindOrder.indexOf(b.kind) ||
    dirCompare(a.name,b.name) || dirCompare(a.id,b.id));
  const start=Number.isSafeInteger(offset) && offset>=0?offset:0;
  const output=selected.slice(start,start+18).map(row=>{
    const {email,detail,...item}=row;
    if (duplicates.get(row.kind+':'+dirWords(row.name))>1) item.sameName=true;
    if (contact && email) item.email=email;
    if (detail && (contact || (text && directoryTermsMatch(text,[detail])))) {
      item.detail=detail.slice(0,1000);
      if (detail.length>1000) {
        const index=detail.toLowerCase().indexOf(text.toLowerCase());
        if (text && index>=960) item.detail=detail.slice(Math.max(0,index-120),Math.max(0,index-120)+1000);
        item.detailTruncated=true;
      }
    }
    return item;
  });
  return {total:selected.length,counts,rows:output,nextOffset:start+output.length<selected.length?start+output.length:null};
}

export function createDirectoryReader({readOwnWorkspace,rpc,userId}) {
  const cache=new Map();
  function once(key,read) {
    if (!cache.has(key)) cache.set(key,Promise.resolve().then(read));
    return cache.get(key);
  }
  async function groups(teamId,source) {
    if (teamId) {
      const result=await once('areas:'+teamId,()=>rpc('workance_area_shares',{p_action:'list',p_args:{teamId}}));
      return checkedDirectory(result,'areas','id',teamId).map(group=>({...group,origin:'team',teamNames:[result.name].filter(Boolean)}));
    }
    const own = source==='shared'?[]:once('own',async()=>{
      const doc=await readOwnWorkspace();
      return localAreaGroups(doc?.team).map(group=>({...group,origin:'personal'}));
    });
    const shared = source==='own'?[]:once('shared',async()=>{
      const result=await rpc('workance_area_shares',{p_action:'mention-catalog',p_args:{}});
      return checkedDirectory(result,'areas','userId',userId).filter(group=>group.ownerId!==userId).map(group=>({...group,origin:'shared'}));
    });
    const [a,b]=await Promise.all([own,shared]);
    return a.concat(b);
  }
  async function members(teamId) {
    return once('members:'+teamId,async()=>{
      const result=await rpc('workance_member_directory',{p_action:'memberDirectory',p_args:{teamId}});
      return directoryRoster(checkedDirectory(result,'members','id',teamId));
    });
  }
  async function queryDirectory(options={}) {
    const {teamId='',memberId='',kind='all',contact=false,text='',source='all'}=options;
    if (!dirKindOrder.includes(kind) && kind!=='all') throw new Error('Elige un tipo de entrada del directorio.');
    if (!teamId && (kind==='member' || memberId)) {
      return {total:0,rows:[],nextOffset:null,counts:{member:0},needsTeam:true,
        reason:'Los integrantes tienen una cuenta en un equipo concreto. Elige uno de tus equipos.'};
    }
    const memberArea=kind==='member' && (options.area || options.subarea || options.scope);
    const [catalog,roster]=await Promise.all([
      kind==='member' && !memberArea?[]:groups(teamId,source),
      teamId && (memberId || ['all','person','member'].includes(kind))?members(teamId):null
    ]);
    const rows=flattenDirectory(catalog,roster,options);
    if (roster && (kind==='member' || kind==='all')) {
      const related=new Map();
      if (memberArea) for (const r of rows) {
        if (r.kind!=='person' || !r.accountId || !directoryFilter(options.area,r.areaId,r.area) ||
            !directoryFilter(options.subarea,r.subareaId,r.subarea) || (options.scope && r.scope!==options.scope)) continue;
        if (!related.has(r.accountId)) related.set(r.accountId,[]);
        related.get(r.accountId).push({area:r.area,subarea:r.subarea,role:r.role,directoryId:r.id});
      }
      for (const member of roster.rows) {
        if ((memberId && member.accountId!==memberId) || (memberArea && !related.has(member.id))) continue;
        rows.push(memberArea?{...member,affiliations:related.get(member.id)}:member);
      }
    }
    const page=directoryPage(rows,memberArea?{...options,area:'',subarea:'',scope:''}:options);
    // En Personal la lista compartida omite el detalle privado. La misma ficha
    // de la interfaz puede devolver el detalle permitido de la persona consultada.
    if (!teamId && contact && text && page.total<=3) {
      await Promise.all(page.rows.filter(row=>row.kind==='person' && row.origin==='shared').map(async row=>{
        const [ownerId,id]=JSON.parse(row.id);
        const result=await once('card:'+row.id,()=>rpc('workance_mention_area',{p_action:'get',p_args:{ownerId,id,kind:'person'}}));
        const matchingArea=JSON.stringify([ownerId,result?.area?.id])===row.areaId;
        const p=matchingArea && dirList(result?.people).find(p=>p.id===id && p.areaId===result.area.id);
        if (dirString(p?.detail)) {
          row.detail=p.detail.slice(0,1000);
          if (p.detail.length>1000) row.detailTruncated=true;
        }
      }));
    }
    return {...page,workspace:teamId?'team':'personal',...(teamId?{teamId}:{}),
      ...(!teamId && source!=='own'?{sharedCoverage:'En Personal las fichas compartidas se localizan por nombre, área, subárea o cargo. Para buscar dentro de los detalles o correos compartidos consulta el directorio del equipo correspondiente.'}:{}),
      identityRule:'member identifica una cuenta del equipo. person es una ficha del directorio; accountId solo vincula esa ficha si coincide un correo único del equipo. La falta de vínculo deja la identidad sin confirmar.'};
  }

  queryDirectory.prepareMentions=async (document,selected=[],onShared)=>{
    if (!document) return document;
    const wanted=new Set();
    function consider(value) {
      if (typeof value!=='string' || !value.startsWith('[')) return;
      try {
        const pair=JSON.parse(value);
        if (Array.isArray(pair) && pair.length===2 && pair.every(v=>typeof v==='string' && v.length)) wanted.add(value);
      } catch { /* Las referencias locales antiguas también pueden ser texto literal. */ }
    }
    for (const ref of selected) consider(typeof ref==='string'?ref:ref?.id);
    for (const task of dirList(document.tasks)) for (const ref of dirList(task?.mentions)) {
      consider(ref?.id);consider(ref?.areaId);consider(ref?.subareaId);
    }
    if (!wanted.size) return document;
    onShared?.();
    const catalog=await groups('','shared');
    const team={areas:[...dirList(document.team?.areas)],subareas:[...dirList(document.team?.subareas)],people:[...dirList(document.team?.people)]};
    for (const group of catalog) {
      if (!dirHasName(group.area) || !dirString(group.ownerId)) continue;
      const key=id=>JSON.stringify([group.ownerId,id]);
      const areaId=key(group.area.id), branches=new Set();
      const contacts=[];
      for (const p of dirList(group.people)) {
        if (!dirHasName(p) || p.areaId!==group.area.id || p.archived || !wanted.has(key(p.id))) continue;
        if (p.subareaId) branches.add(key(p.subareaId));
        contacts.push({id:key(p.id),name:p.name,areaId,archived:false,
          ...(p.subareaId?{subareaId:key(p.subareaId)}:{}),...(dirString(p.role)?{role:p.role}:{})});
      }
      const subareas=dirList(group.subareas).filter(sub=>dirHasName(sub) && !sub.archived && sub.areaId===group.area.id &&
        (wanted.has(key(sub.id)) || branches.has(key(sub.id))));
      if (group.area.archived || (!wanted.has(areaId) && !subareas.length && !contacts.length)) continue;
      team.areas.push({id:areaId,name:group.area.name,archived:false});
      for (const sub of subareas) team.subareas.push({id:key(sub.id),name:sub.name,areaId,archived:false});
      const visible=new Set(subareas.map(sub=>key(sub.id)));
      for (const contact of contacts) if (!contact.subareaId || visible.has(contact.subareaId)) team.people.push(contact);
    }
    return {...document,team};
  };
  return queryDirectory;
}
