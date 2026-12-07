'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/model.js');
require('../assets/team-model.js');
require('../assets/mentions.js');

test('reutilizar distingue homónimos y conserva solamente las menciones del texto trasladado', () => {
  const day = '2026-11-24', next = '2026-11-25';
  const state = JModel.empty();
  function add(kind,name,areaId) {
    return JTeamModel.save(state,kind,null,{name,areaId});
  }
  const areaA = add('area','Asesoría'), areaB = add('area','Contabilidad');
  const anaA = add('person','Ana',areaA), anaB = add('person','Ana',areaB);
  const activity = person => JModel.task({
    date:day, title:'Pedir el informe', context:'Solicitado a @Ana', comment:'Copié a @Asesoría',
    mentions:[
      {field:'context',kind:'person',id:person,label:'Ana',start:13,end:17},
      {field:'comment',kind:'area',id:areaA,label:'Asesoría',start:8,end:17}
    ]
  });
  state.tasks.push(activity(anaA),activity(anaB),activity(anaA));
  const options = JModel.reusableActivities(state,day,next);
  assert.deepEqual(options.map(item=>!!item.reason),[false,false,true]);
  const selected = new Set(state.tasks.map(row=>row.id));
  assert.equal(JModel.reuseActivities(state,day,next,selected),2);
  const copied = state.tasks.filter(row=>row.date===next);
  assert.deepEqual(copied.map(row=>row.mentions.map(ref=>[ref.field,ref.id])),[[['context',anaA]],[['context',anaB]]]);
  assert.ok(copied.every(row=>row.comment===''));
  assert.notEqual(copied[0].mentions[0], state.tasks[0].mentions[0]);
  assert.equal(JModel.reuseActivities(state,day,next,selected),0);
  assert.doesNotThrow(()=>JModel.validate(state));
});

require('../assets/sheet-model.js');

function projection(id,threadId,goalId,date,patch = {}) {
  return {id,threadId,goalId,sourceId:'personal-'+id,authorId:'walter',authorName:'Walter',kind:'activity',linked:true,
    data:JModel.task({title:'Conciliar posiciones',date,comment:'Entregué el extracto',context:'En revisión',
      done:true,status:'Culminado',segments:[{start:'09:00',end:'09:30'},{start:'13:00',end:'14:00'}]}),...patch};
}

test('la selección de equipo conserva hilos homónimos y reúne los tramos e historial de cada hilo', () => {
  const team = {id:'tesoreria',records:[
    projection('anterior','control','g1','2026-12-01'),
    projection('reciente','control','g1','2026-12-03'),
    projection('otro','contrato','g2','2026-12-02'),
    projection('propio','tercero','g3','2026-12-04',{authorId:'ana'}),
    projection('retirado','pasado','g2','2026-12-03',{linked:false}),
    projection('nota','nota','g2','2026-12-03',{kind:'note'}),
  ]};
  const selected = JSheetModel.reusableTeamRecords(team,'ana',[]);
  assert.deepEqual(selected.map(x=>[x.activity.id,x.activity.segments.length,x.reason]),[['reciente',2,''],['otro',2,'']]);
  const otherTeam = JModel.task({share:{teamId:'legal',threadId:'control'}});
  const continued = JModel.task({share:{teamId:team.id,threadId:'contrato'}});
  assert.deepEqual(JSheetModel.reusableTeamRecords(team,'ana',[otherTeam,continued]).map(x=>!!x.reason),[false,true]);
  team.records.push(projection('raiz','control','g1','2026-12-03',{authorId:'ana'}));
  const rootRow=JModel.task({id:'personal-raiz',share:{teamId:team.id}});
  assert.equal(!!JSheetModel.reusableTeamRecords(team,'ana',[rootRow])[0].reason,true);
});

test('elegir una jornada antigua muestra sólo ese día, incluso cuando el mismo hilo continúa al día siguiente', () => {
  const day = '2025-06-18', next = '2025-06-19';
  const team = {id:'tesoreria',records:[
    projection('antes','control','g1','2025-06-17'),
    projection('elegida','control','g1',day),
    projection('posterior','control','g1',next),
    projection('otro-dia','contrato','g2',next)
  ]};
  const idsOn = selected => JSheetModel.reusableTeamRecords(team,'ana',[],selected).map(item => item.record.id);
  assert.deepEqual(idsOn(day),['elegida']);
  assert.deepEqual(idsOn(next).sort(),['otro-dia','posterior']);
  assert.deepEqual(idsOn('2024-02-29'),[]);
});

test('continuar crea una fila nueva validable, asigna solo vínculos de objetivo explícitos y no hereda el avance del compañero', () => {
  const state = JModel.empty(), team = 'tesoreria', date='2026-12-04';
  const record = projection('publicado','hilo','objetivo-equipo','2026-12-03');
  record.data.meeting = true; record.data.priority = 'Alta'; record.data.origin='Imprevista';
  record.data.category='Categoría ajena';
  state.goals.push({id:'personal',title:'Mismo título',color:'#abcdef',status:'En curso',description:'',result:'',achievedOn:''});
  const original = JSON.stringify(record);
  const fresh = JSheetModel.continueTeamRecord(state,date,team,record);
  assert.notEqual(fresh.id,record.sourceId);
  assert.deepEqual([fresh.title,fresh.goalId,fresh.date,fresh.meeting,fresh.priority,fresh.category],
    [record.data.title,'',date,true,'Alta',JModel.defaultCategory(state)]);
  assert.deepEqual([fresh.context,fresh.comment,fresh.segments,fresh.done,fresh.status,fresh.origin,fresh.mentions],
    ['','',[],false,'Pendiente','Planificada',undefined]);
  assert.deepEqual(fresh.share,{teamId:team,threadId:'hilo',goalId:'objetivo-equipo'});
  assert.deepEqual(state.tasks,[]);
  state.tasks.push(fresh);
  assert.doesNotThrow(()=>JModel.validate(state));
  state.goals[0].workspaceLinks={[team]:record.goalId};
  assert.equal(JSheetModel.continueTeamRecord(state,date,team,record).goalId,'personal');
  state.goals.push({...state.goals[0],id:'tambien'});
  assert.equal(JSheetModel.continueTeamRecord(state,date,team,record).goalId,'');
  assert.equal(JSON.stringify(record),original);
  const noGoal = JSheetModel.continueTeamRecord(state,date,team,{...record,threadId:null,goalId:null});
  assert.deepEqual(noGoal.share,{teamId:team,threadId:record.id});
});

test('buscar en Mi historial encuentra jornadas anteriores por título, contexto, comentario y fecha desde una sola cuenta',()=>{
  const rows=[
    {id:'uno',title:'Revisión de emisión',date:'2025-12-30',context:'Respuesta del área legal',comment:'Versión aprobada'},
    {id:'dos',title:'Otro',date:'2025-12-30',context:'',comment:'La emisión quedó aprobada'},
    {id:'tres',title:'Entrega',date:'2026-01-02',context:'Emisión de bonos',comment:'Aprobada'},
    {id:'hoy',title:'Emisión aprobada',date:'2026-01-03'},
    {id:'futuro',title:'Emisión aprobada',date:'2026-01-04'}
  ];
  const original=JSON.stringify(rows), index=JSheetModel.personalReuseIndex(rows,'2026-01-03');
  const find=query=>JSheetModel.searchReuseIndex(index,query);
  const response=find('  EMISION aprobada ');
  assert.deepEqual([...response.ids],['uno','dos','tres']);
  assert.deepEqual([...response.dates],[['2025-12-30',2],['2026-01-02',1]]);
  assert.deepEqual([...find('legal version').ids],['uno']);
  assert.deepEqual([...find('2/1/2026').ids],['tres']);
  assert.deepEqual([...find('02/01/2026').ids],['tres']);
  assert.equal(find('  ').dates.size,0);
  assert.equal(find('inexistente').ids.size,0);
  assert.equal(JSON.stringify(rows),original);
});
