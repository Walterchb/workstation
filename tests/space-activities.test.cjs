'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');
function api(){
  const env={crypto:webcrypto,Intl,Date};
  env.window=env;
  for(const file of ['model','sheet-model','space-activities'])vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets',file+'.js'),'utf8'),env);
  return {model:env.JModel,sheet:env.JSheetModel,api:env.JSpaceActivities};
}
test('Vista previa incluye registros sin horario y homónimos solo del objetivo solicitado',()=>{
  const {api:A,model:m}=api();
  const tasks=[m.task({goalId:'a',title:'  Informe',date:'2026-12-01',context:'A'}),m.task({goalId:'a',title:'informe',date:'2026-11-30',segments:[{start:'09:00',end:'09:30'}]}),m.task({goalId:'b',title:'Informe'}),m.task({goalId:'a',title:'Sesión'})];
  const chosen=A.historyRows({tasks},'a','informe');
  assert.deepEqual(Array.from(chosen,row=>row.date),['2026-11-30','2026-12-01']);
  const state={goals:[{id:'a'}],tasks:structuredClone(tasks)};
  A.applyHistory(state,'a','equipo','comun',chosen);
  A.applyHistory(state,'a','equipo','comun',chosen);
  assert.equal(state.tasks.length,4);assert.equal(state.tasks.filter(t=>t.share?.goalId==='comun').length,2);
  assert.equal(state.goals[0].workspaceLinks.equipo,'comun');
  assert.equal(state.tasks[0].context,'A');assert.ok(!state.tasks[2].share);
});
test('Un destino distinto o un comentario modificado concurrentemente aborta el lote entero',()=>{
  const {api:A,model:m}=api();
  const input=[m.task({title:'X',goalId:'a'}),m.task({title:'Y',goalId:'a'})];
  for(const edit of [row=>{row.share={teamId:'otro'}},row=>{row.comment='Texto nuevo'},row=>{row.share={teamId:'t',goalId:'objetivo-distinto'}}]){
    const state={goals:[{id:'a'}],tasks:structuredClone(input)};
    edit(state.tasks[1]);assert.throws(()=>A.applyHistory(state,'a','t','g',input));
    assert.ok(!state.tasks[0].share);assert.ok(!state.goals[0].workspaceLinks);
  }
});
test('Lote conserva la continuidad de una fila ya compartida y distingue los otros destinos',()=>{
  const {api:A,model:m}=api(), row=m.task({goalId:'a',title:'Entrega',share:{teamId:'t',threadId:'h'}});
  const state={tasks:[structuredClone(row)],goals:[{id:'a',workspaceLinks:{otro:'destino'}}]};
  assert.equal(A.shareStatus(row,'t','g'),'link');
  A.applyHistory(state,'a','t','g',[row]);
  assert.equal(state.tasks[0].share.threadId,'h');
  assert.equal(A.shareStatus(state.tasks[0],'t','diferente'),'different');
  assert.equal(A.shareStatus(state.tasks[0],'otro','g'),'other');
  assert.equal(A.shareStatus(state.tasks[0],'t','g'),'already');
  assert.equal(state.goals[0].workspaceLinks.otro,'destino');
});
test('El autor actualiza su actividad compartida en Personal y decide qué otras filas comparte',()=>{
  const {sheet:s,model:m}=api();const state=m.empty(), date='2026-12-01',team='equipo';
  const own=m.task({title:'Compartida',date,share:{teamId:team},segments:[{start:'09:00',end:'09:20'}]});
  const personal=m.task({title:'Privada',date});
  const other=m.task({title:'Otro equipo',date,share:{teamId:'otro'}});
  state.tasks=[personal,own,other];const baseline=JSON.stringify([personal,other]);
  const draft=s.createDraft(state,date);
  draft.rows.find(r=>r.id===own.id).comment='Avance';const created=s.insertRow(draft,1,{title:'Nueva'});draft.rows.push(s.newRow(draft));
  assert.equal(s.isUnused(draft,draft.rows.at(-1)),true);
  s.applyDay(state,draft);
  assert.equal(state.tasks.length,4);
  const saved=state.tasks.find(t=>t.id===own.id);assert.equal(saved.comment,'Avance');assert.equal(saved.segments[0].start,'09:00');
  assert.equal(saved.share.teamId,team);assert.equal(state.tasks.find(t=>t.id===created.id).share,undefined);
  assert.equal(JSON.stringify(state.tasks.filter(t=>[personal.id,other.id].includes(t.id))),baseline);
});

test('Los editores de actividades rechazan abrir una hoja en cualquier espacio de equipo',()=>{
  const window={};window.window=window;
  const vm=require('node:vm'), fs=require('node:fs'),path=require('node:path');
  for(const mod of ['editor','sheet']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets',mod+'.js'),'utf8'),window);
  }
  for(const role of ['member','admin']) {
    const ctx={space:{id:'equipo',role},canEdit:()=>true};
    window.JSheet.open(ctx);
    window.JEditor.open(null,{},ctx);
    window.JEditor.open('existente',{},ctx);
  }
});
