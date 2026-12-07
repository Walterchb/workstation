import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAvailabilityIntent,resolveAvailabilitySubject,availabilityEvidence} from '../supabase/functions/workhub-chat/availability-context.mjs';

const today='2026-12-07',viewer='usuario-1';
const members=[{id:viewer,name:'CHÁVEZ, WALTER'},{id:'d',name:'BALBÍN, DIEGO'},{id:'d2',name:'FLORES, DIEGO'},{id:'a',name:'SOTO, ANA'}];
const intent=(message,history=[])=>resolveAvailabilityIntent(message,{today,view:{from:'2026-03-01',to:'2026-03-07'},history:history.map(content=>({role:'user',content}))});
const subject=(message,history=[])=>resolveAvailabilitySubject(intent(message,history),{members,viewerId:viewer});
const windowOf=(q,h)=>{const i=intent(q,h); return [i.from,i.to,i.dateKnown];};

test('las preguntas sobre próximos, anteriores, actualidad o historial abierto no heredan la vista',()=>{
  assert.deepEqual(windowOf('¿Cuándo son mis próximas vacaciones?'),[today,'',true]);
  assert.deepEqual(windowOf('¿Quién sale de vacaciones?'),[today,'',true]);
  assert.deepEqual(windowOf('¿Cuándo son mis vacaciones?'),[today,'',true]);
  assert.deepEqual(windowOf('¿Cuándo fueron mis últimas vacaciones?'),['',today,true]);
  assert.deepEqual(windowOf('¿Quién está de vacaciones ahora?'),[today,today,true]);
  assert.deepEqual(windowOf('¿Qué vacaciones tengo registradas?'),['','',true]);
  assert.deepEqual(windowOf('¿Qué vacaciones hubo en la semana seleccionada?'),['2026-03-01','2026-03-07',true]);
  assert.equal(intent('¿Cuántos días de vacaciones me quedan?').saldoNoRegistrado,true);
});
test('las fechas civiles y franjas se interpretan independientemente y los períodos complejos se pueden precisar',()=>{
  assert.deepEqual(windowOf('Vacaciones del 23 al 29 de noviembre de 2026'),['2026-11-23','2026-11-29',true]);
  assert.deepEqual(windowOf('¿Quién estará de vacaciones la semana que viene?'),['2026-12-14','2026-12-20',true]);
  assert.deepEqual(windowOf('¿Quién tuvo licencias el viernes de la semana pasada?'),['2026-12-04','2026-12-04',true]);
  assert.deepEqual(windowOf('¿Quién tomó vacaciones en marzo de 2027?'),['2027-03-01','2027-03-31',true]);
  assert.deepEqual(windowOf('¿Quién tiene vacaciones en 2027?'),['2027-01-01','2027-12-31',true]);
  assert.deepEqual(windowOf('Ausencias mañana por la mañana'),['2026-12-08','2026-12-08',true]);
  assert.equal(intent('Ausencias mañana por la mañana').slot,'am');
  assert.deepEqual(windowOf('¿Está disponible por la tarde hoy?'),[today,today,true]);
  assert.equal(intent('¿Está disponible por la tarde hoy?').slot,'pm');
  assert.equal(intent('Compara mis vacaciones de la primera quincena de enero y febrero').dateKnown,false);
  assert.equal(intent('¿Quién se ausentó el 2026-02-30?').dateKnown,false);
  assert.equal(intent('Vacaciones el 2026-02-30').dateKnown,false);
});
test('una repregunta conserva el período y sujeto salvo que la persona los cambie',()=>{
  const first='¿Estuvo Diego Balbín de vacaciones en octubre de 2026?';
  assert.deepEqual(subject('¿Y en noviembre?',[first]).ids,['d']);
  assert.deepEqual(windowOf('¿Y en noviembre?',[first]),['2026-11-01','2026-11-30',true]);
  assert.deepEqual(windowOf('¿Y la semana siguiente?',['¿Quién estuvo de vacaciones del 2 al 8 de noviembre?']),['2026-11-09','2026-11-15',true]);
  assert.deepEqual(subject('¿Y Ana?',[first]).ids,['a']);
  assert.deepEqual(subject('¿Cuándo son mis próximas vacaciones?',[first]).ids,[viewer]);
  assert.deepEqual(subject('¿Cuántas personas salen de vacaciones en diciembre?',[first]).ids,[]);
  assert.equal(intent('¿Cuántos contratos tiene el equipo?',[first]),null);
  assert.equal(intent('¿Cuántas licencias para Windows compramos?'),null);
});
test('la búsqueda de cuentas gestiona homónimos, personas ajenas y el integrante seleccionado',()=>{
  assert.deepEqual(subject('¿Cuándo se va de vacaciones Diego Balbin?').ids,['d']);
  assert.deepEqual(subject('¿Y Diego?',['¿Quién salió de vacaciones hoy?']).ambiguous.map(m=>m.id),['d','d2']);
  assert.deepEqual(subject('¿Qué vacaciones tiene Carmen?').unmatched,'carmen');
  assert.deepEqual(subject('¿Qué vacaciones tiene registradas mi equipo?').unmatched,'');
  assert.equal(resolveAvailabilitySubject(intent('¿Qué vacaciones tiene Ana?'),{members,viewerId:viewer,selectedId:'d'}).restricted,true);
  assert.deepEqual(resolveAvailabilitySubject(intent('¿Quién está de vacaciones?'),{members,viewerId:viewer,selectedId:'d'}).ids,['d']);
});
const rows=[
  {userId:'a',from:'2026-12-01',to:'2026-12-09',detail:'información privada'},
  {userId:'a',from:'2026-12-09',to:'2026-12-09',kind:'half',slot:'pm'},
  {userId:'d',from:'2026-12-07',to:'2026-12-07',kind:'half',slot:'am'},
  {userId:'d',from:'2026-12-07',to:'2026-12-07',kind:'half',slot:'pm'},
  {userId:'d2',from:'2026-12-08',to:'2026-12-09',kind:'leave'},
  {userId:'otro',from:'2026-12-07',to:'2026-12-07',kind:'vacation'},
  {userId:'d',from:'2026-12-33',to:'2026-12-33',kind:'leave'}
];
test('las medias jornadas no duplican días, los límites son inclusivos y la página no distorsiona los totales',()=>{
  const result=availabilityEvidence(rows,{intent:intent('Ausencias del 7 al 9 de diciembre'),members,limit:2});
  assert.equal(result.total,5);
  assert.equal(result.integrantesConAusencia,3);
  assert.equal(result.diasCalendarioEquivalentes,6);
  assert.equal(result.nextOffset,2);
  assert.equal(result.periodos[0].desde,'2026-12-01');
  assert.equal(result.periodos[0].desdeEnConsulta,today);
  assert.equal(result.periodos[0].integranteId,'a');
  assert.doesNotMatch(JSON.stringify(result),/información privada|otro/);
  const tarde=availabilityEvidence(rows,{intent:intent('Ausencias hoy por la tarde'),members});
  assert.equal(tarde.diasCalendarioEquivalentes,1);
  assert.deepEqual(tarde.periodos.map(r=>r.integranteId),['a','d']);
  assert.equal(availabilityEvidence(rows,{members:[]}).total,0);
  assert.equal(availabilityEvidence(rows,{intent:intent('Vacaciones en diciembre'),members,ids:['d']}).total,0);
});
test('las fechas legadas siguen disponibles y se evita confundir períodos, días y saldo',()=>{
  const result=availabilityEvidence([{kind:'half',slot:'am',from:today,to:today},{from:'2026-12-10',to:'2026-12-12'},{kind:'half',slot:'am',from:today,to:'2026-12-12'}],{intent:intent('¿Qué ausencias registré?')});
  assert.equal(result.diasCalendarioEquivalentes,3.5);
  assert.equal(result.total,2);
  assert.equal('integranteId' in result.periodos[0],false);
  assert.match(result.interpretacion,/saldo de vacaciones/);
});
test('las métricas transversales cuentan una sola vez la cuenta o la licencia compartida por dos equipos aun en páginas distintas',async()=>{
  const {combinedAvailabilityEvidence}=await import('../supabase/functions/workhub-chat/availability-context.mjs');
  const a=members.find(m=>m.id==='a'), d=members.find(m=>m.id==='d');
  const fixture=[{from:today,to:today,kind:'leave',userId:'a'}, {from:today,to:today,kind:'half',slot:'am',userId:'d'}];
  const result=combinedAvailabilityEvidence([{members:[a],rows:fixture,ids:['a']},{members:[a,d],rows:fixture}],{intent:intent('Ausencias hoy'),limit:1});
  assert.equal(result.total,2);
  assert.equal(result.integrantesConAusencia,2);
  assert.equal(result.diasCalendarioEquivalentes,1.5);
  assert.equal(result.nextOffset,1);
  const scoped=combinedAvailabilityEvidence([{members:[a],ids:['d'],rows:fixture}],{intent:intent('Ausencias hoy')});
  assert.equal(scoped.total,0);
});
