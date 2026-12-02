'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
global.window=globalThis;
require('../assets/ui');
require('../assets/model');
require('../assets/mentions');
require('../assets/team-insights');
require('../assets/insights');

const a='analista', b='segunda', u='anterior', goalId='contratos';
const week={from:'2026-11-23',to:'2026-11-29'};
const people=[{id:a,name:'Ana'},{id:b,name:'Blanca'}];
function activity(id,author,overrides={},rest={}) {
  return {id,sourceId:'source-'+id,authorId:author,authorName:people.find(p=>p.id===author)?.name || 'Exintegrante',
    updates:[],kind:'activity',threadId:id,goalId,data:JModel.task({title:'Revisión',date:week.from,
      segments:[{start:'09:00',end:'09:30'}],...overrides}),...rest};
}
function update(id,authorId,text,createdAt) {
  return {id,authorId,authorName:people.find(p=>p.id===authorId)?.name || 'Exintegrante',createdAt,text};
}
function fixture() {
  const first=activity('primera',a,{comment:'Solicité el borrador.'});
  const second=activity('segunda',b,{title:'Respuesta sobre el contrato',date:'2026-11-24',
    comment:'Envié observaciones.',done:true},{threadId:first.id,sourceId:first.sourceId});
  const homonym=activity('otro',b,{date:'2026-11-25',comment:'Consulta distinta.',segments:[]});
  const space=activity('pausa',b,{title:'Almuerzo',kind:'space',segments:[{start:'13:00',end:'14:00'}]},{goalId:null});
  const old=activity('vieja',u,{date:'2026-11-20',comment:'Texto de otro período'},{updates:[
    update('firmada',a,'Ya llegó la respuesta.','2026-11-27T00:01:00Z'),
    update('posterior',b,'Confirmación posterior','2026-11-30T05:01:00Z')]});
  const note={kind:'note',id:'nota',authorId:b,authorName:'Blanca',goalId,assigneeId:a,updates:[],
    data:{title:'Comprobar envío',reviewDate:'2026-11-25',body:'Contenido de referencia',lane:'waiting'}};
  return {id:'equipo',name:'Tesorería',members:people,goals:[{id:goalId,title:'Contrato'}],records:[first,second,homonym,space,old,note,first]};
}

test('El alcance del equipo distingue IDs compartidos y autores, tramos y notas, y el seguimiento explícito',()=>{
  const team=fixture();
  const state=JTeamInsights.summarize(team,week);
  assert.equal(state.activities,3);
  assert.equal(state.activityMinutes,60);
  assert.equal(state.spaceMinutes,60);
  assert.equal(state.checked,1);
  assert.equal(state.updates,1);
  assert.equal(state.notes.length,1);
  assert.equal(state.threads.length,3);
  const thread=state.threads.find(t=>t.id==='activity:primera').entries;
  assert.deepEqual(thread.map(e=>[e.sourceId,e.author]),[['primera','Ana'],['segunda','Blanca']]);
  assert.ok(state.threads.find(t=>t.id==='activity:otro'));
  assert.equal(state.threads.find(t=>t.id==='activity:vieja').entries[0].date,'2026-11-26');
  assert.ok(JTeamInsights.members(team).some(p=>p.id===u));
});

test('Un integrante ve sus tramos, sus actualizaciones sobre otra fila y sus notas de revisión sin atribuirle trabajo de sus colegas',()=>{
  const state=JTeamInsights.summarize(fixture(),week,{memberId:a,goalId});
  assert.deepEqual([state.activities,state.activityMinutes,state.spaceMinutes,state.checked,state.updates],[1,30,0,0,1]);
  assert.equal(state.notes[0].responsible,'Ana');
  assert.deepEqual(state.threads.flatMap(t=>t.entries).map(e=>e.author),['Ana','Ana']);
  const report=JInsights.makeTeamReport(fixture(),{memberId:a,goalId},week,'week',true);
  assert.match(report.periodLabel,/Tesorería · Ana · Contrato/);
  assert.doesNotMatch(JSON.stringify(report),/Envié observaciones|Confirmación posterior|Texto de otro período/);
});

test('El informe conserva ambas menciones y su posición en contexto y comentario y todas las actualizaciones firmadas',()=>{
  const team=fixture(),row=team.records[0];
  row.data.context='  Revisé con @Ana. ';
  row.data.comment='  Aviso a @Mesa de control. '+'Texto '.repeat(65);
  row.data.mentions=[{id:'a',field:'context',kind:'person',start:13,end:17,label:'Ana'},
    {id:'m',field:'comment',kind:'subarea',start:10,end:26,label:'Mesa de control'}];
  for(const m of row.data.mentions){
    m.start=row.data[m.field].indexOf('@');
    m.end=m.start+1+m.label.length;
  }
  row.updates=Array.from({length:10},(_,i)=>update('u'+i,a,'Actualización '+i,
    '2026-11-23T'+String(i+5).padStart(2,'0')+':15:00Z'));
  for (const period of ['day','week','month','custom']){
    const brief=JInsights.makeTeamReport(team,{},week,period,false);
    const full=JInsights.makeTeamReport(team,{},week,period,true);
    assert.ok(brief.abbreviatedComments);
    assert.ok(brief.sections[0].rows.length<=8);
    assert.equal(full.sections[0].rows.length,14);
    assert.match(full.footnote,/«Hecho»/);
    const i=full.sections[0].rows.findIndex(r=>r[2].includes('Contexto ·'));
    assert.ok(i>=0);
    const cell=full.sections[0].rows[i][2];
    assert.equal(cell,'Contexto · '+row.data.context.trim()+'\nComentario · '+row.data.comment.trim());
    const refs=full.sections[0].mentions[i];
    assert.deepEqual(refs.map(r=>r.kind),['person','subarea']);
    for(const ref of refs) assert.equal(cell.slice(ref.start,ref.end),'@'+ref.label);
    assert.doesNotMatch(JSON.stringify(full),/Confirmación posterior|Texto de otro período/);
  }
});

test('Una selección sin datos compartidos no formula conclusiones ni reporta entregas',()=>{
  const report=JInsights.makeTeamReport(fixture(),{}, {from:'2015-01-01',to:'2015-01-01'},'day');
  assert.equal(report.sections.length,0);
  assert.match(report.takeaway,/Sin registros compartidos/);
  assert.equal(report.metrics[0].value,'0 min');
});
