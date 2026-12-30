import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAnalysisIntent,buildAnalysisContext} from '../supabase/functions/workhub-chat/analysis-context.mjs';

const today='2027-02-10';
const goal={id:'g',title:'Compra de activos'};
function entry(id,date,fields={}) {
  return {id,date,title:'Revisión de contrato',goalId:goal.id,status:'Culminado',done:true,segments:[{start:'09:00',end:'09:45'}],...fields};
}
function ask(doc,text,options={}) {
  const sources=[];
  const intent=resolveAnalysisIntent(text,{today});
  assert.ok(intent,text);
  const result=buildAnalysisContext(doc,{...intent,scope:'all',...options},row=>{
    const {id,...data}=row;
    sources.push(id);
    return {...data,_source:sources.length};
  });
  return {result,sources};
}

test('mantiene los límites de ámbito y deja al buscador habitual los rangos explícitos o ambiguos',()=>{
  for(const text of ['Compara mis pendientes del 05/02 con los de ayer', '¿Qué ocurrió en junio y qué tengo pendiente?',
    '¿Qué le pedimos al equipo?', '¿Qué le pedimos a Legal entre 2026-01-06 y 2026-01-08?',
    'Reformula este mensaje: quedaron pendientes tres llamadas.', '¿Estuvo de vacaciones Ana?', '¿Cómo va?']) {
    assert.equal(resolveAnalysisIntent(text,{today}),null,text);
  }
  const history=[{role:'user',content:'¿Qué tiene pendiente mi equipo?'},{role:'assistant',content:'Revisa cuentas.'}];
  assert.equal(resolveAnalysisIntent('¿Y qué falta retomar?',{today,history}),null);
  const doc={goals:[goal],tasks:[entry('privada',today)]};
  assert.equal(ask(doc,'¿Qué tengo pendiente?',{scope:'notes'}).result,null);
  assert.deepEqual(ask(doc,'¿Qué tengo pendiente con estos filtros?',{selection:{kind:'agenda',goalId:'otro'}}).sources,[]);
});

test('recupera el pedido por el área anotada en una mención y la respuesta posterior sin etiqueta',()=>{
  const comment='Se pidió el visto bueno a @Rosa.',start=comment.indexOf('@Rosa');
  const doc={goals:[goal,{id:'sin-vinculo',title:'Otro frente'}],
    team:{areas:[{id:'a',name:'Asesoría Legal'}],people:[{id:'p',name:'Rosa',areaId:'a',email:'nunca@ejemplo.test'}]},
    tasks:[entry('respondida','2027-02-09',{comment:'Llegó el visto bueno. Falta la firma.',context:'Ajuste final'}),
      entry('distinta','2027-02-09',{goalId:'sin-vinculo',comment:'Se cerró un asunto ajeno.'}),
      entry('proyeccion','2027-02-11',{comment:'Firma de mañana.'}),
      entry('solicitud','2026-08-04',{comment,context:'Nueva versión',mentions:[
        {kind:'person',field:'comment',id:'p',areaId:'a',areaName:'Legal',start,end:start+5,label:'Rosa'}]})]};
  const {result,sources}=ask(doc,'¿Qué le pedimos a Legal y qué respondió?');
  assert.deepEqual(sources,['solicitud','respondida']);
  assert.deepEqual(result.records.map(r=>r._source),[1,2]);
  assert.equal(result.records[0].mentions[0].area,'Legal');
  assert.match(result.records[1].comment,/Falta la firma/);
  assert.doesNotMatch(JSON.stringify(result),/nunca@|asunto ajeno|Firma de mañana/);
});

test('el regreso usa jornadas anteriores a una ausencia larga y conserva lo realmente registrado durante ese período',()=>{
  const doc={goals:[goal],vacations:[{from:'2026-11-01',to:'2027-02-08',detail:'reservado'}],
    tasks:[entry('antes','2026-10-29',{comment:'Solicité conformidad.'}),
      entry('durante','2026-12-01',{comment:'Recibí conformidad parcial.'}),
      entry('hoy',today,{comment:'Pendiente verificar un punto.'}),
      entry('futuro','2027-02-11',{comment:'Envío confirmado.'}),entry('espacio',today,{kind:'space'})]};
  const {result,sources}=ask(doc,'¿Qué me falta retomar hoy después de mis vacaciones?');
  assert.deepEqual(sources,['antes','durante','hoy']);
  assert.equal(result.ausenciaDePerfil.hasta,'2027-02-08');
  assert.equal(result.to,today);
  assert.doesNotMatch(JSON.stringify(result),/reservado|Envío confirmado/);
});

test('la hora ordena un mismo día aunque las filas estén invertidas; el orden incierto queda advertido',()=>{
  const first=entry('primera',today,{comment:'Pendiente la aprobación.'});
  const last=entry('segunda',today,{segments:[{start:'13:30',end:'14:15'}],comment:'Llegó la aprobación.'});
  const question='¿Cómo va el contrato?';
  const {result,sources}=ask({goals:[goal],tasks:[last,first,first]},question);
  assert.deepEqual(sources,['primera','segunda']);
  assert.equal(result.records.some(r=>r.ordenIntradiaSinConfirmar),false);
  for (const segments of [[],[{start:'09:30',end:'10:00'}],[{start:'08:45',end:''}]]) {
    const uncertain=ask({goals:[goal],tasks:[{...last,segments},first]},question);
    assert(uncertain.result.records.every(r=>r.ordenIntradiaSinConfirmar));
  }
});

test('no pierde la última respuesta breve en un historial largo y señala el recorte',()=>{
  const rows=Array.from({length:85},(_,index)=>entry('r'+index,
    new Date(Date.UTC(2026,0,index+1)).toISOString().slice(0,10),
    {comment:index===0?'Solicitamos a Auditoría los anexos.':'Seguimiento '+index+'x'.repeat(2500)}));
  rows.push(entry('final',today,{comment:'Llegaron los anexos.'}));
  const {result,sources}=ask({goals:[goal],tasks:rows},'¿Qué le pedimos a Auditoría y qué respondió?');
  assert(sources.includes('r0'));
  assert.equal(sources.at(-1),'final');
  assert(result.coverage.omitidos>0);
  assert.equal(result.coverage.omitidos+result.records.length,rows.length);
  assert(result.records.some(r=>r.excerptFields?.includes('comment')));
  assert(JSON.stringify(result).length<18000);
});

test('al preparar la salida identifica la siguiente ausencia y diferencia una solicitud de un bloque cerrado',()=>{
  const doc={goals:[goal],vacations:[{from:'2026-11-10',to:'2026-11-15'},{from:'2027-02-15',to:'2027-02-20'}],
    tasks:[entry('x',today,{comment:'Se solicitó una respuesta y quedó en espera.'})]};
  const {result}=ask(doc,'¿Qué debería dejar listo antes de mis vacaciones?');
  assert.equal(result.ausenciaDePerfil.desde,'2027-02-15');
  assert.equal(result.records[0].status,'Culminado');
  assert.match(result.records[0].comment,/en espera/);
  assert.equal(ask(doc,'¿Quién me debe información?').sources.length,1);
  assert.equal(ask(doc,'¿Qué le solicité a otra entidad inexistente?').sources.length,0);
});
