import {planningRows} from './context.mjs';
import {availabilityEvidence} from './availability-context.mjs';

const fold=value=>String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const otherSpace=/\b(?:equipos?|integrantes?|miembros?|colegas?|companeros?|compartid[oa]s?|otros usuarios|espacio de)\b/;
const ambiguousTime=/\b(?:ayer|anteayer|manana|lunes|martes|miercoles|jueves|viernes|sabado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|fechas?|dias?|semanas?|mes(?:es)?|anos?|trimestres?|semestres?|quincenas?|periodo|rango|jornadas?|al corte|a partir de|entre|desde|hasta|compar\w*|hace|\d{1,4})\b/;
const askReturn=/\b(?:retom\w*|reincorpor\w*|pon(?:er)?me al dia|volvi|regrese|al volver|al regresar|a la vuelta|despues de (?:mis |las )?(?:vacaciones|licencia))\b/;
const askReview=/\b(?:pendientes?|qued[oae] por (?:hacer|cerrar|enviar|resolver)|sigue[n]? abiert[oa]s?|(?:que|quien) me (?:falta|debe)|sin resolver|sin respuesta|que dejo (?:listo|encargado)|dejar (?:listo|encargado))\b/;
const askExchange=/\b(?:pedimos|pedi|pidieron|pediste|solicite|solicitamos|solicitaron|envie|enviamos|enviaron|remitimos|remiti|me (?:debe|deben|respondio|contestaron)|nos deben|le debemos|respondieron|respondio|recibi|recibimos|nos falta recibir)\b/;
const askProgress=/\b(?:evolucion\w*|como (?:avanza\w*|va|viene|quedo|sigue)|que (?:avanzamos|avance|avanzo|avances hubo|cambio en|cambio con)|historial de|en que (?:quedo|quedamos|estado esta))\b/;
const leave=/\b(?:vacaciones|licencia|ausencia)\b/;
const ignoreWords=new Set([
  'al el la los las en de con por entre que se del para un una tu mi mis su sus me nos yo quien quienes como donde cuando cual cuales ya si aun todavia hay va hoy ultima ultimo actual ahora',
  'pendiente pendientes tengo tenemos trabajo despues antes debo deberia quedo sobre falta informacion otra otros otro le les lo eso ver puedo podria dar diga detalle dame haz hazme necesito quiero ayuda ayudame favor',
  'sin registrado registros actividades actividad objetivo objetivos tareas tarea area subarea persona respuesta respuestas tras avance avances estamos seguimos resumen todos todo esos esas esto estas esa ese este esta estos respecto',
  'cargo cierre cerrar vez vacaciones licencia ausencia volver regreso vuelva abierta abiertas abierto abiertos cuenta asuntos asunto tema temas paso pasos siguiente proximo proximos seguimiento dejar hacer revisa revisame revisar vuelta',
  'estoy estado hicieron queda estan tienen tuve tuvieron mas lista listo listas listos ha han hemos he falta dar depende terceros aclarame puedo vista filtro filtros seleccionado seleccionada',
  'agenda segun volvi recibidas solicitudes mientras durante ultimas ultimos reciente recientes dieron respondidas volver'
].join(' ').split(' '));
const actionWord=/^(?:retom|solicit|pedim|pedi|pidier|envi|respondi|respond|recibi|deb|esper|actualiz|entreg|evoluci|remiti|termin|cumpl|resolv|cubr|reincorpor|regres|prioriz|planifi|prepar|continu|encarg|avanz|necesit|recomiend|recomend|organiz|revisar|sigu|qued|retorn|trabaj|contest|resuelt|recuerd|bloquead)/;

function focusTerms(text) {
  return [...new Set(text.split(' ').filter(word=>word.length>1 && !ignoreWords.has(word) && !actionWord.test(word)))].slice(0,10);
}

// Sólo dispara una revisión histórica cuando la pregunta admite un corte implícito a hoy.
// Las comparaciones y períodos pedidos explícitamente conservan sus filtros normales.
export function resolveAnalysisIntent(message,{today,history=[]}={}) {
  const text=fold(message);
  if (!text || !today || otherSpace.test(text) || ambiguousTime.test(text) || /\b(?:redacta\w*|traduce|corrige|reescribe\w*|reformula\w*|define|significa|explicame que es)\b/.test(text)) return null;
  if (/\bhoy\b/.test(text) && !askReturn.test(text)) return null;
  const holiday=leave.test(text);
  let mode;
  if (holiday && /\b(?:antes|dejar|salgo|saldre|delegar|encargar)\b/.test(text) && (askReview.test(text)||/\b(?:que debo|que puedo|como me organizo|que necesito|que he de|que tengo que)\b/.test(text))) mode='handover';
  else if (askReturn.test(text)) mode='return';
  else if (askExchange.test(text)) mode='exchange';
  else if (askReview.test(text)) mode='review';
  else if (askProgress.test(text)) mode='progress';
  if (!mode || holiday && mode!=='return' && mode!=='handover') return null;
  if (holiday && /\b(?:vacaciones|licencia|ausencia) de /.test(text)) return null;
  if (mode==='return' && !holiday && !/\b(?:retom\w*|reincorpor\w*|pon(?:er)?me al dia)\b/.test(text)) return null;
  const terms=focusTerms(text);
  if (mode==='progress' && !terms.length) return null;
  const previous=history.filter(m=>m.role==='user').at(-1);
  if (previous && /^(?:y |entonces |de eso |de estos |de esa |de ese )/.test(text)) {
    const earlier=fold(previous.content);
    if (otherSpace.test(earlier) || ambiguousTime.test(earlier)) return null;
    if (!terms.length) terms.push(...focusTerms(earlier));
  }
  return {mode,today,terms,absence:holiday?(text.includes('licencia')?'leave':text.includes('vacaciones')?'vacation':'all'):'',
    useViewFilters:/\b(?:esta vista|estos filtros|objetivo seleccionado|seleccion actual|lista visible)\b/.test(text)};
}

function profileAnchor(doc,{mode,absence,today}) {
  if (!absence) return;
  const intent={today,kinds:absence==='all'?[]:[absence],...(mode==='handover'?{from:today}:{to:today,order:'desc'})};
  const period=availabilityEvidence(doc.vacations,{intent,limit:1}).periodos[0];
  if (period) return {tipo:period.tipo,desde:period.desde,hasta:period.hasta,situacion:period.situacionAlCorte};
}

function byTime(a,b) {
  return a.date.localeCompare(b.date) || (a.segments[0]?.start || '').localeCompare(b.segments[0]?.start || '') || a.id.localeCompare(b.id);
}
function hasUncertainOrder(rows) {
  let previous;
  for (const row of rows) {
    if (row.date===previous?.date) {
      const end=previous.segments.at(-1)?.end, start=row.segments[0]?.start;
      if (!end || !start || previous.segments.some(s=>!s.end) || end>start) return true;
    }
    previous=row;
  }
  return false;
}
const content=row=>[row.context,row.comment,row.notes].filter(Boolean).join(' ');
const names=ref=>[ref.name,ref.label,ref.areaAtMention,ref.subareaAtMention].filter(Boolean).join(' ');
function relevance(row,terms) {
  if (!terms.length) return 0;
  const identities=new Set(fold((row.mentions || []).map(names).join(' ')).split(' '));
  const subject=new Set(fold(row.goal+' '+row.title).split(' '));
  const text=new Set(fold(content(row)).split(' '));
  return terms.reduce((score,word)=>score+(identities.has(word)?6:subject.has(word)?4:text.has(word)?2:0),0);
}

function compact(row,terms) {
  const item={type:row.type,id:row.id,date:row.date,title:row.title.slice(0,200),status:row.status.slice(0,48),done:row.done};
  if (row.goal) item.goal=row.goal.slice(0,150);
  item.segments=row.segments.slice(0,8);
  const clipped=[];
  for (const [key,limit] of [['comment',600],['context',280],['notes',240]]) {
    const value=row[key];
    if (!value) continue;
    if (value.length<=limit) {item[key]=value;continue;}
    const match=row.mentions?.find(r=>r.field===key && terms.some(t=>fold(names(r)).split(' ').includes(t)));
    if (match) {
      const start=Math.max(0,Math.min(match.start-Math.floor(limit/3),value.length-limit));
      item[key]=(start?'…':'')+value.slice(start,start+limit)+(start+limit<value.length?'…':'');
    } else {
      item[key]=value.slice(0,Math.floor(limit/2))+' … '+value.slice(-Math.ceil(limit/2));
    }
    clipped.push(key);
  }
  if (row.mentions?.length) {
    const refs=row.mentions.filter(ref=>!terms.length || terms.some(t=>fold(names(ref)).split(' ').includes(t)));
    if (refs.length) item.mentions=refs.slice(0,4).map(ref=>({field:ref.field,kind:ref.kind,label:ref.label.slice(0,100),
      area:ref.areaAtMention?.slice(0,100),subarea:ref.subareaAtMention?.slice(0,100)}));
    if (refs.length>4) clipped.push('mentions');
  }
  if (row.segments.length>8) clipped.push('segments');
  if (clipped.length) item.excerptFields=clipped;
  return item;
}

// Un título dentro de un objetivo sirve para recuperar contexto, nunca prueba por sí
// solo que dos registros correspondan a la misma entrega. La evidencia sigue por fila.
export function buildAnalysisContext(document,options,citeRecord) {
  const {scope='all',today,selection,terms=[],mode}=options;
  if (!['all','tasks'].includes(scope)) return null;
  const anchor=profileAnchor(document,options);
  const tasks=[...planningRows(document,{scope:'tasks',today,to:today,selection,includeMentions:true})]
    .filter(row=>row.type==='task').sort(byTime);
  const days=[...new Set(tasks.map(row=>row.date))];
  const prior=anchor && mode==='return'?days.filter(date=>date<anchor.desde):days;
  const start=prior.slice(-14)[0] || days.slice(-14)[0];
  const groups=new Map();
  for (const row of tasks) {
    const key=JSON.stringify([row.goalId,fold(row.title)||row.id]);
    const group=groups.get(key) || {rows:[],hits:[],score:0};
    group.rows.push(row);
    const match=relevance(row,terms);
    if (match) {group.hits.push(row);group.score=Math.max(group.score,match);}
    groups.set(key,group);
  }
  const targeted=[...groups.values()].some(group=>group.hits.length);
  // Sin un asunto reconocible, buscar antes de la ausencia por jornadas observadas
  // permite atravesar vacaciones largas sin suponer que los días vacíos fueron inactivos.
  const reviewBroad=['review','return','handover'].includes(mode) || (mode==='exchange' && !terms.length);
  const candidates=[];
  for (const group of groups.values()) {
    if (!group.hits.length && (targeted || !reviewBroad)) continue;
    const rows=targeted?group.rows:group.rows.filter(row=>row.date>=start);
    if (!rows.length) continue;
    const latest=rows.at(-1);
    const narrative=rows.filter(row=>row.comment || row.notes || row.context);
    const lastEvidence=narrative.at(-1);
    const open=latest.status==='En proceso' || latest.status==='Pendiente';
    const signals=narrative.filter(row=>/\b(?:solicit\w*|pedim\w*|esper\w*|pendiente\w*|falt\w*|venc\w*|bloque\w*|requier\w*|confirm\w*|recibi\w*|respond\w*|entreg\w*|envi\w*)\b/.test(fold(content(row))));
    const rank=group.score*20 + (signals.length?8:0)+(open?4:0)+(lastEvidence?3:0)+(latest.priority==='Alta'?3:0);
    const pre=anchor && mode==='return' && narrative.filter(row=>row.date<anchor.desde).at(-1);
    const priority=new Set([latest,lastEvidence,group.hits.at(-1),signals.at(-1),pre,group.hits[0],signals[0],rows[0]].filter(Boolean));
    const chosen=[...priority,...narrative.slice().reverse().filter(row=>!priority.has(row))];
    candidates.push({rows,chosen,rank,last:latest.date,uncertain:hasUncertainOrder(rows)});
  }
  candidates.sort((a,b)=>b.rank-a.rank || b.last.localeCompare(a.last));
  const selected=new Map();
  let budget=15000;
  // Evita enviar una solicitud antigua como única señal cuando hay respuesta posterior.
  for(const group of candidates) {
    const bundle=group.chosen.slice(0,6).map(row=>compact(row,terms));
    const size=JSON.stringify(bundle).length;
    if (size>budget || selected.size+bundle.length>36) continue;
    for(const item of bundle) selected.set(item.id,{item,group});
    budget-=size;
  }
  const ordered=[...selected.values()].sort((a,b)=>byTime(a.item,b.item));
  const groupNumbers=new Map();
  const records=ordered.map(({item,group})=>{
    if(!groupNumbers.has(group)) groupNumbers.set(group,groupNumbers.size+1);
    return {...citeRecord(item),grupo:groupNumbers.get(group),...(group.uncertain?{ordenIntradiaSinConfirmar:true}:{})};
  });
  const considered=candidates.reduce((sum,g)=>sum+g.rows.length,0);
  return {scope:'personal',mode,from:(targeted?days[0]:start)||null,to:today,...(anchor?{ausenciaDePerfil:anchor}:{}),
    coverage:{jornadasConsultadas:days.length,coincidenciasYContexto:considered,omitidos:considered-records.length,
      enfoque:targeted?'Coincidencias por tema o mención y otros registros del mismo título y objetivo.':
        reviewBroad?'Muestra por jornadas con actividad, incluidas las anteriores a una ausencia identificada.':'Sin coincidencia clara. Consulta por nombre o tema antes de concluir.'},
    records,lectura:'Cada grupo solo reúne títulos del mismo objetivo. Contrasta asunto, contexto, fecha, horario y comentarios antes de enlazar hitos. Si falta orden, no deduzcas cuál fue el desenlace. Un bloque culminado no demuestra recepción o cierre. Distingue lo solicitado, respondido, entregado y lo que conviene retomar. Amplía extractos por source y busca respuestas sin mención por asunto. No presentes una muestra como lista exhaustiva.'};
}
