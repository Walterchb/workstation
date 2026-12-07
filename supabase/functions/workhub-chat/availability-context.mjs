// La disponibilidad describe lo declarado en el perfil. Una agenda vacía y un contacto del
// directorio, por sí solos, no aportan evidencia de las vacaciones de un integrante.
const fold=value=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const topic=/\b(?:vacacion(?:es|al(?:es)?)?|licencias?|ausen(?:cias?|tes?|t(?:a|an|ara|aran|aron|aba|aban|o|e|are|amos|arse))|medios? dias? libres?|(?:mananas?|tardes?|dias?) libres?|disponib(?:ilidad|les?)|descanso (?:medico|vacacional)|permiso (?:por|personal|medico)|de baja)\b/;
const follow=/^(?:[¿¡!]\s*)?(?:y\b|tambien\b|cuant[oa]s?\b|quien(?:es)?\b|cuando\b|que fechas?\b|cual(?:es)?\b|hasta cuando\b|desde cuando\b|por la (?:tarde|manana)\b|los de\b|solo\b|entonces\b|el resto\b)/;
const own=/\b(?:mis (?:(?:proxim[oa]s|ultim[oa]s|siguientes|anteriores) )?(?:licencias|ausencias|vacaciones|dias)|mi (?:(?:proxim[oa]|ultim[oa]|siguiente|anterior) )?(?:licencia|permiso|ausencia|periodo vacacional|disponibilidad)|me (?:voy|tomo|ausento|quedan|toca)|tengo|estoy|estuve|estare|salgo|saldre|regreso|regrese|vuelvo|volvere|tomare|yo)\b/;
const teamSubject=/\b(?:equipo|colegas?|companeros?|integrantes?|miembros?|todos|quienes|alguien|cuantas personas|cuantos de|quien (?:esta|estuvo|estara|sal(?:e|dra)|se va|tiene|tendra))\b/;
const dayMillis=86400000;
const valid=value=>{
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const n=Date.parse(value+'T12:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0,10)===value;
};
const add=(s,n)=>new Date(Date.parse(s+'T12:00:00Z')+n*dayMillis).toISOString().slice(0,10);
const date=(year,month,day)=>[String(year).padStart(4,'0'),String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
const weekdays=['domingo','lunes','martes','miercoles','jueves','viernes','sabado'];
const months=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const same=day=>({from:day,to:day});
function monthWindow(year,index) {
  const start=new Date(Date.UTC(year,index,1,12)),end=new Date(Date.UTC(year,index+1,0,12));
  return {from:start.toISOString().slice(0,10),to:end.toISOString().slice(0,10)};
}
function calendarRange(text,today,view) {
  const unknown={dateKnown:false,from:'',to:''};
  const relative=text.replace(/\b(?:(?:por|en|de) la|esta) manana\b/g,'');
  const year=Number(today.slice(0,4)),month=Number(today.slice(5,7)),weekday=new Date(today+'T12:00:00Z').getUTCDay();
  const week=add(today,-((weekday+6)%7));
  const iso=text.match(/\b\d{4}-\d{2}-\d{2}\b/g)||[];
  if (iso.length) {
    if(iso.length>2 || !iso.every(valid) || iso[0]>iso.at(-1)) return unknown;
    if (iso.length===2) return {from:iso[0],to:iso[1]};
    if (/\b(?:desde|a partir de)\s+(?:el\s+)?\d{4}-/.test(text)) return {from:iso[0],to:''};
    if (/\b(?:hasta|antes del?)\s+(?:el\s+)?\d{4}-/.test(text)) return {from:'',to:/\bantes del?\b/.test(text)?add(iso[0],-1):iso[0]};
    return same(iso[0]);
  }
  // Los rangos con fechas parciales o comparaciones múltiples se dejan al modelo y su herramienta.
  if (/\b(?:compar\w*|quincena|trimestre|semestre)\b/.test(text) || /\b\d{1,2}[/-]\d{1,2}\b/.test(text)) return unknown;
  if (/\b(?:vista|periodo|semana|rango) (?:visible|actualmente seleccionado|seleccionad[oa])\b/.test(text)) return view && valid(view.from) && valid(view.to) ? {from:view.from,to:view.to} : unknown;
  const named=text.replace(/\bsetiembre\b/g,'septiembre');
  const found=[...named.matchAll(new RegExp('\\b('+months.join('|')+')\\b','g'))];
  if (found.length) {
    if(found.length>1) return unknown;
    const m=found[0],i=months.indexOf(m[0]), before=named.slice(0,m.index), after=named.slice(m.index+m[0].length);
    const specified=after.match(/^\s+(?:de[l]?\s+)?(\d{4})\b/);
    const yearOf=specified?Number(specified[1]):year+(i+1<month && /\b(?:proximo|que viene)\b/.test(text)?1:0);
    const span=before.match(/\b(?:del?|entre)\s+(\d{1,2})\s+(?:al?|y|hasta el)\s+(\d{1,2})\s+(?:de\s+)?$/);
    const day=before.match(/\b(\d{1,2})\s+(?:de\s+)?$/);
    if(span || day) {
      const start=date(yearOf,i+1,Number(span?span[1]:day[1])),end=date(yearOf,i+1,Number(span?span[2]:day[1]));
      if(!valid(start)||!valid(end)||start>end) return unknown;
      if(!span && /\bdesde(?: el)? \d{1,2}\s+(?:de\s+)?$/.test(before)) return {from:start,to:''};
      if(!span && /\bhasta(?: el)? \d{1,2}\s+(?:de\s+)?$/.test(before)) return {from:'',to:end};
      return {from:start,to:end};
    }
    return monthWindow(yearOf,i);
  }
  const namedUnits=[...text.matchAll(/\b(?:(?:esta?|este|presente|proxim[oa]|siguiente|ultim[oa]|pasad[oa]) (semana|mes|ano)|(semana|mes|ano) (?:actual|pasad[oa]|anterior|que viene|proxim[oa]|siguiente|entrante))\b/g)];
  const namedDay=[...relative.matchAll(new RegExp('\\b('+weekdays.join('|')+')\\b','g'))];
  const previous=/\b(?:pasad[oa]|anterior|ultim[oa])\b/.test(text), next=/\b(?:proxim[oa]|que viene|siguiente|entrante)\b/.test(text);
  if(namedUnits.length>1 || namedDay.length>1) return unknown;
  if(namedUnits.length) {
    const unit=namedUnits[0][1]||namedUnits[0][2], offset=previous?-1:next?1:0;
    if(unit==='semana') {
      const from=add(week,offset*7);
      if(namedDay.length) return same(add(from,(weekdays.indexOf(namedDay[0][0])+6)%7));
      return {from,to:add(from,6)};
    }
    if(namedDay.length) return unknown;
    if(unit==='mes') return monthWindow(year,month-1+offset);
    return {from:date(year+offset,1,1),to:date(year+offset,12,31)};
  }
  const explicitYear=text.match(/\b(?:en|durante|del?|ano) (20\d\d|19\d\d)\b/);
  if(explicitYear) return {from:explicitYear[1]+'-01-01',to:explicitYear[1]+'-12-31'};
  const rolling=text.match(/\b(ultimos?|proximos?|siguientes?) (\d{1,3}) dias?\b/);
  if(rolling && +rolling[2]>0) return rolling[1].startsWith('ultim')?{from:add(today,1-Number(rolling[2])),to:today}:{from:today,to:add(today,Number(rolling[2])-1)};
  const days=[...relative.matchAll(/\b(?:hoy|anteayer|ayer|pasado manana|manana)\b/g)];
  if(days.length) {
    const offset={hoy:0,ayer:-1,anteayer:-2,manana:1,'pasado manana':2};
    if(days.length===1 && !namedDay.length) return same(add(today,offset[days[0][0]]));
    if(days.length===2 && !namedDay.length && /\b(?:hoy y manana|desde ayer hasta hoy)\b/.test(relative)) return {from:add(today,offset[days[0][0]]),to:add(today,offset[days[1][0]])};
    return unknown;
  }
  if(namedDay.length) {
    const delta=(weekdays.indexOf(namedDay[0][0])-weekday+7)%7;
    return same(add(today,previous?(delta || 0)-7:(delta || (next?7:0))));
  }
  if(/\besta (?:manana|tarde)\b/.test(text)) return same(today);
  if(/\b(?:dias?|semanas?|meses?|anos?)\b.{0,15}\b(?:antes|despues)\b|\b(?:hace|dentro de|proximos?|ultimos?)\s+(?:\d+|[a-z]+)\s+(?:dias?|semanas?|meses?|anos?)\b/.test(text)) return unknown;
  return undefined;
}
function inferredRange(text,today) {
  if(/\b(?:cuando (?:son|empieza[n]?|comienza[n]?|termina[n]?|acaba[n]?|salgo|sale[n]?)|(?:que (?:dia|fecha)|de cuando a cuando) (?:son|empieza[n]?|comienza[n]?|termina[n]?|sale[n]?)|cuantos dias faltan)\b/.test(text)) return {from:today,to:''};
  if(/\b(?:proxim[oa]s?|siguientes?|programad[oa]s?|voy a (?:salir|tomar)|me (?:voy|tocan?)|se va|saldran?|saldre|(?:sale|salen|salgo) de vacaciones|estare(?:mos)?|estara[n]?|viene[n]?|por venir|tomare|tendre|tendra[n]?|se (?:ira|tomara)|regres[ao]|vuelv[eo]|retom[ao])\b/.test(text)) return {from:today,to:''};
  if(/\b(?:anteriores?|ultim[oa]s?|tome|estuve|estuvo|estuvieron|tuvieron|tomaron|tuvo|tuve|sali|salio|salieron|pasad[oa]s?|fueron)\b/.test(text)) return {from:'',to:today};
  if(/\b(?:ahora|actualmente|en este momento|sigue(?:n)? (?:de|ausente)|(?:quien(?:es)?|alguien) (?:estan?|anda[n]?)|(?:esta[n]?|estoy|estamos) (?:de |con )?(?:vacacion|licencia|ausente|disponible)|(?:esta[n]?|estoy) .{1,35}\bde (?:vacaciones|licencia))/.test(text)) return same(today);
  return {from:'',to:''};
}
function kindsFor(text) {
  if(/\b(?:disponibilidad|ausencias|ausentes|cualquier ausencia)\b/.test(text) && !/\bsolo\b/.test(text)) return [];
  const result=[];
  if(/\bvacacion(?:es|al(?:es)?)?\b/.test(text)) result.push('vacation');
  if(/\b(?:licencias?|de baja|descanso medico)\b/.test(text)) result.push('leave');
  if(/\b(?:medios? dias?|(?:mananas?|tardes?) libres?)\b/.test(text)) result.push('half');
  return result;
}
const explicitSlot=text=> /\b(?:por|en|de) la manana\b|\b(?:esta|la) manana (?:libre|disponible)\b/.test(text)?'am':/\b(?:por|en|de) la tarde\b|\b(?:esta|la) tarde (?:libre|disponible)\b/.test(text)?'pm':'';
function contentOfPrevious(history) {
  const users=history.filter(entry=>entry.role==='user' && typeof entry.content==='string').slice(-4).map(entry=>entry.content);
  let start=users.length;
  while (start>0) {
    const txt=fold(users[--start]);
    if(topic.test(txt)) return users.slice(start);
    if(!follow.test(txt)) break;
  }
  return [];
}
export function resolveAvailabilityIntent(message,{today,history=[],view}={}) {
  if(!valid(today)) return null;
  const text=fold(message);
  const previous=contentOfPrevious(history), explicit=topic.test(text);
  const follows=!!previous.length && follow.test(text) && (!explicit || /^(?:[¿¡!]\s*)?y\b/.test(text));
  if(!explicit && (!follows || /\b(?:objetivos?|contratos?|facturas?|notas?|comentarios?|subareas?|correos?)\b/.test(text) && !/\b(?:ausent|durante|cubr|reemplaz|respaldo)/.test(text))) return null;
  if(/\blicencias? (?:de (?:software|conducir|funcionamiento|uso)|(?:para |de )?(?:microsoft|oracle|windows|office|sap))\b|\bdisponibilidad (?:de (?:fondos|recursos|divisas)|presupuestal)\b/.test(text) && !/\bvacacion|\bausencia/.test(text)) return null;
  const subjectQuestion=follows?previous.join(' '):'';
  const last=follows?fold(previous.at(-1)):'';
  let range=calendarRange(text,today,view);
  if(range && follows && /\b(?:semana|mes) (?:siguiente|anterior)\b/.test(text)) {
    const previousRange=calendarRange(last,today,view);
    if(previousRange?.from && previousRange.to) {
      const direction=/\banterior\b/.test(text)?-1:1;
      if (/\bsemana\b/.test(text)) {
        const wd=new Date(previousRange.from+'T12:00:00Z').getUTCDay();
        const start=add(previousRange.from,-((wd+6)%7)+direction*7);
        range={from:start,to:add(start,6)};
      } else range=monthWindow(Number(previousRange.from.slice(0,4)),Number(previousRange.from.slice(5,7))-1+direction);
    }
  }
  if(!range && follows) {
    for(const prior of [...previous].reverse()) {
      range=calendarRange(fold(prior),today,view);
      if(range) break;
    }
  }
  range=range || inferredRange(text+' '+last,today);
  const ownHint=own.test(text),teamHint=teamSubject.test(text);
  const kind=kindsFor(text),inheritKind=follows && !topic.test(text);
  return {from:range.from,to:range.to,dateKnown:range.dateKnown!==false,kinds:inheritKind?kindsFor(previous.map(fold).join(' ')):kind,
    slot:explicitSlot(text)||(follows && !topic.test(text)?explicitSlot(last):''),order:!range.from && range.to?'desc':'asc',
    scopeHint:teamHint?'team':ownHint?'personal':(follows && teamSubject.test(last)?'team':follows && own.test(last)?'personal':'unspecified'),
    topic:'availability',today,question:String(message),subjectQuestion,
    saldoNoRegistrado:/\b(?:saldo|acumulad[oa]s?|me corresponden|me (?:quedan|deben)|derecho a|por gozar)\b/.test(text)};
}
const tokens=value=>fold(value).replace(/[^\p{L}\p{N}]+/gu,' ').trim().split(/\s+/).filter(Boolean);
const connectors=new Set(['de','del','la','las','los','y','san','santa','integrante','usuario']);
function findNamed(text,members) {
  const words=new Set(tokens(text));
  const scores=members.map(member=>{
    const parts=[...new Set(tokens(member.name).filter(w=>!connectors.has(w)))];
    const matched=parts.filter(w=>words.has(w));
    return {id:member.id,name:member.name,matched};
  }).filter(m=>m.matched.length);
  const possible=scores.filter(m=>!scores.some(other=>other.matched.length>m.matched.length && m.matched.every(w=>other.matched.includes(w))));
  const ambiguous=possible.filter(m=>possible.some(other=>other.id!==m.id && m.matched.every(w=>other.matched.includes(w))));
  return {ids:possible.filter(m=>!ambiguous.includes(m)).map(m=>m.id),ambiguous:ambiguous.map(({id,name})=>({id,name}))};
}
function unknownPerson(text) {
  const s=fold(text);
  // Si se especifica una persona que no figura entre las cuentas autorizadas no se
  // sustituye por la disponibilidad de quien consulta o por la del equipo entero.
  const query=s.match(/\b(?:vacaciones|licencia|ausencias?|disponibilidad|medio dia libre) (?:de|para) ([@\p{L}][\p{L}.-]*)/u)
    || s.match(/\b(?:esta|estara|estuvo|sale|saldra|se va|vuelve|regresa) ([@\p{L}][\p{L}.-]*) (?:de|a|con|disponible|ausente)\b/u)
    || s.match(/\b(?:vacaciones|licencias?|ausencias?) (?:tiene|tendra|tuvo) ([@\p{L}][\p{L}.-]*)/u)
    || s.match(/^\W*([@\p{L}][\p{L}.-]*) (?:esta|estara|estuvo|sale|saldra|vuelve|tiene|estara|se va)\b/u)
    || s.match(/^\W*y\s+(?:las de\s+|los de\s+)?(@?[\p{L}.-]+)\s*[?!.,]*$/u);
  const skip=new Set(['mi','mis','nuestro','nuestra','nosotros','la','el','los','las','un','una','quien','quienes','alguien','cuantos','cuantas','cuando','que','hoy','ayer','manana','esta','este','todos','equipo','personal','licencia','vacaciones','mediodia','medio','miembro','integrante','enero','disponible','registradas','pendientes','planificadas','programadas','previstas','confirmadas','acumuladas','disponibles',...weekdays,...months]);
  return query && !skip.has(query[1]) ? query[1] : '';
}
export function resolveAvailabilitySubject(intent,{members=[],viewerId,selectedId}={}) {
  const result={ids:[],ambiguous:[],unmatched:'',restricted:false};
  const allowed=members.filter(m=>typeof m?.id==='string' && typeof m?.name==='string');
  const which=text=>{
    const named=findNamed(text,allowed);
    if(named.ids.length || named.ambiguous.length) return {...result,...named};
    if(own.test(fold(text)) && !teamSubject.test(fold(text)) && viewerId && allowed.some(m=>m.id===viewerId)) return {...result,ids:[viewerId]};
    const unknown=unknownPerson(text);
    if(unknown) return {...result,unmatched:unknown};
    return null;
  };
  let match=which(intent.question);
  if(!match && intent.subjectQuestion && !teamSubject.test(fold(intent.question))) match=which(intent.subjectQuestion);
  match=match || result;
  if(selectedId) {
    if(!allowed.some(m=>m.id===selectedId) || match.ids.some(id=>id!==selectedId)) return {...result,restricted:true,unmatched:'integrante fuera de la selección'};
    if(!match.unmatched) return {...result,ids:[selectedId],ambiguous:[],restricted:false};
  }
  return match;
}

function unitsInRange(periods,slot) {
  // Segmentos [inicio,fin) en unidades de media jornada. La unión solo cuenta una vez
  // períodos superpuestos, inclusive vacaciones históricas importadas de otras versiones.
  const ranges=periods.map(p=>{
    const start=Math.floor(Date.parse(p.desdeEnConsulta+'T12:00:00Z')/dayMillis);
    const end=Math.floor(Date.parse(p.hastaEnConsulta+'T12:00:00Z')/dayMillis);
    if(slot) return [start,end+1]; // Se cuenta una franja por cada día distinto.
    return [start*2+(p.franja==='pm'?1:0),(end+1)*2-(p.franja==='am'?1:0)];
  }).sort((a,b)=>a[0]-b[0]);
  let total=0,lastEnd=-Infinity;
  for(const [start,end] of ranges) {
    total+=Math.max(0,end-Math.max(start,lastEnd));lastEnd=Math.max(lastEnd,end);
  }
  return total/2;
}
const labels={vacation:'Vacaciones',leave:'Licencia',half:'Medio día libre'};
export function availabilityEvidence(rows,{intent={},members,ids=[],offset=0,limit=24}={}) {
  const {from='',to='',kinds=[],slot='',order='asc'}=intent;
  const byId=members && new Map(members.map(m=>[m.id,m.name]));
  const wanted=new Set(ids), periods=[],perMember=new Map();
  for(const row of Array.isArray(rows)?rows:[]) {
    if(!row || !valid(row.from) || !valid(row.to) || row.from>row.to || (from && row.to<from) || (to && row.from>to)) continue;
    const kind=row.kind ?? 'vacation',shift=kind==='half'?row.slot:'';
    if(!Object.hasOwn(labels,kind) || (kinds.length && !kinds.includes(kind))) continue;
    if(kind==='half' && (row.from!==row.to || !['am','pm'].includes(shift) || (slot && shift!==slot))) continue;
    const id=byId?row.userId:'';
    if(byId && (!byId.has(id) || (wanted.size && !wanted.has(id)))) continue;
    const period={...(byId?{integranteId:id,integrante:byId.get(id)}:{}),tipo:labels[kind],...(shift?{franja:shift}:{}),
      desde:row.from,hasta:row.to,desdeEnConsulta:from && from>row.from?from:row.from,hastaEnConsulta:to && to<row.to?to:row.to};
    if(valid(intent.today)) {
      const days=(first,last)=>(Date.parse(last+'T12:00:00Z')-Date.parse(first+'T12:00:00Z'))/dayMillis;
      period.situacionAlCorte=intent.today<row.from?'próxima':intent.today>row.to?'terminada':'en curso';
      if(period.situacionAlCorte==='próxima') period.diasParaEmpezar=days(intent.today,row.from);
    }
    periods.push(period);
    if(!perMember.has(id)) perMember.set(id,[]);
    perMember.get(id).push(period);
  }
  periods.sort((a,b)=>(order==='desc'?b.hasta.localeCompare(a.hasta):a.desde.localeCompare(b.desde)) ||
    (a.integrante||'').localeCompare(b.integrante||'') || a.tipo.localeCompare(b.tipo) || (a.franja||'').localeCompare(b.franja||''));
  const size=Math.max(1,Math.min(40,Math.trunc(limit)||24)),start=Math.max(0,Math.trunc(offset)||0),page=periods.slice(start,start+size);
  return {origen:byId?'Perfiles de los integrantes del equipo':'Mi perfil de Workance',from:from || null,to:to || null,
    total:periods.length,...(byId?{integrantesConAusencia:perMember.size}:{}),
    diasCalendarioEquivalentes:[...perMember.values()].reduce((sum,group)=>sum+unitsInRange(group,slot),0),
    unidad:byId?'Días calendario por persona en el intervalo consultado, con medios días de 0,5.':'Días calendario en el intervalo consultado, con medios días de 0,5.',
    periodos:page,nextOffset:start+page.length<periods.length?start+page.length:null,
    interpretacion:'Las fechas de perfil son inclusivas. Sin ausencia registrada no se acredita presencia, disponibilidad para reuniones ni saldo de vacaciones. El directorio de contactos no acredita que alguien tenga una cuenta.'};
}

// Al sumar varios equipos una cuenta puede estar presente en varios. Se desduplican los
// períodos antes de paginar, respetando las cuentas vinculadas/seleccionadas en cada grupo.
export function combinedAvailabilityEvidence(groups,options={}) {
  const members=new Map(),periods=new Map();
  for(const group of groups) {
    const allowed=new Set(group.members.map(member=>member.id));
    const selected=new Set(group.ids||[]);
    for(const member of group.members) if(!selected.size || selected.has(member.id)) members.set(member.id,member);
    for(const row of group.rows) {
      if(!row || !allowed.has(row.userId) || (selected.size && !selected.has(row.userId))) continue;
      const kind=row.kind??'vacation';
      const identity=JSON.stringify([row.userId,kind,kind==='half'?row.slot:'',row.from,row.to]);
      if(!periods.has(identity)) periods.set(identity,row);
    }
  }
  return {...availabilityEvidence([...periods.values()],{...options,members:[...members.values()]}),
    origen:'Perfiles de los equipos consultados (cuentas sin repetir)'};
}
