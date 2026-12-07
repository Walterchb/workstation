'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/model.js');
require('../assets/sheet-model.js');
require('../assets/activity-suggest.js');
require('../assets/personal-team-links.js');

const team = 'team-A', goal = {id:'goal-A', title:'Emisión', color:'#112233'};
const original = {kind:'activity', linked:true, id:'record-A', threadId:'thread-A', goalId:goal.id, sourceId:'local-A',authorId:'colleague',
  data:{title:'Revisar contrato', context:'Correcciones antiguas',comment:'Información del otro integrante',status:'Culminado', done:true,
    segments:[{start:'08:00',end:'09:00'}]}};

test('vincular no crea jornadas, duplicados ni avances, y dos hilos homónimos conservan identidades separadas', () => {
  const state = JModel.empty();
  const add = (row,teamId=team,shared=goal) => JModel.linkTeamActivity(state,teamId,'Bonos',shared,row);
  const first = add(original);
  assert.equal(first,add(original));
  const other = {...original,id:'record-B',threadId:'thread-B'};
  add(other);
  assert.equal(state.tasks.length,0);
  assert.equal(state.goals.length,1);
  assert.deepEqual(JModel.linkedActivities(first).map(ref=>ref.threadId),['thread-A','thread-B']);
  assert.deepEqual(new Set(Object.keys(first.activityLinks[0])),new Set(['linkId','teamId','goalId','threadId','title','teamName']));
  assert.equal(JModel.hasTeamActivityLink(state,team,goal.id,original.threadId),true);
  assert.equal(JModel.hasTeamActivityLink(state,'other',goal.id,original.threadId),false);
  assert.equal(JModel.hasTeamActivityLink(state,team,'other',original.threadId),false);
  assert.doesNotThrow(()=>JModel.validate(JSON.parse(JSON.stringify(state))));
  assert.equal(JActivitySuggest.matches(JActivitySuggest.history(state),'contrato').length,2);
  delete first.workspaceLinks[team];
  assert.equal(JModel.hasTeamActivityLink(state,team,goal.id,original.threadId),false);
  assert.equal(JActivitySuggest.history(state).length,0);
});

test('el registro original propio se reconoce por su fuente autorizada, nunca por su título', () => {
  const state=JModel.empty();
  state.tasks.push(JModel.task({id:'local-A',title:original.data.title,share:{teamId:team,goalId:goal.id}}));
  assert.equal(JModel.hasTeamActivityLink(state,team,goal.id,original.threadId),false);
  assert.equal(JModel.hasTeamActivityLink(state,team,goal.id,original.threadId,['local-A']),true);
  assert.equal(JModel.hasTeamActivityLink(state,'another-team',goal.id,original.threadId,['local-A']),false);
});

test('la continuación se resuelve por actividad vigente y se abre como trabajo nuevo del usuario', async () => {
  const state=JModel.empty();
  const personal=JModel.linkTeamActivity(state,team,'Bonos',goal,original);
  const ctx={state,date:'2026-12-07',canEdit:()=>true};
  const link=personal.activityLinks[0];
  const current={...original,data:{...original.data,title:'Revisar contrato final'}};
  JStoreStub(current);
  const row=await JPersonalTeamLinks.continuation(ctx,link);
  assert.equal(row.goalId,personal.id);
  assert.equal(row.title,current.data.title);
  assert.notEqual(row.id,original.sourceId);
  assert.deepEqual(row.share,{teamId:team,goalId:goal.id,threadId:original.threadId});
  assert.deepEqual([row.status,row.done,row.context,row.comment,row.segments],['Pendiente',false,'','',[]]);
  assert.equal(state.tasks.length,0);
  JStoreStub({...original,linked:false});
  await assert.rejects(JPersonalTeamLinks.continuation(ctx,link),/ya no está disponible/);
  JStoreStub({...original,threadId:'different'});
  await assert.rejects(JPersonalTeamLinks.continuation(ctx,link),/ya no está disponible/);
});

function JStoreStub(record) {
  global.JStore={teamPeopleRequest:async (action,params)=>{
    assert.equal(action,'thread');
    assert.deepEqual(params,{teamId:team,goalId:goal.id,threadId:original.threadId});
    return {teamId:team,teamName:'Bonos',goal,record};
  }};
}

test('una consulta que termina tras dejar el equipo no modifica el documento personal', async () => {
  const state=JModel.empty(); let resolve, open=true;
  global.JStore={teamPeopleRequest:()=>new Promise(r=>{resolve=r;})};
  const actions=JPersonalTeamLinks.actions({state,isCurrentPage:()=>open,canEdit:()=>true,
    mutate:()=>assert.fail('No debe guardarse con un contexto antiguo')},team);
  const result=actions.useTeamActivity(goal.id,original.threadId);
  open=false;
  resolve({teamId:team,teamName:'Bonos',goal,record:original});
  assert.equal(await result,false);
  assert.deepEqual(state,JModel.empty());
});

test('vincular desde el móvil espera confirmación de la edición', async () => {
  let edit=false, proceed; const state=JModel.empty();
  JStoreStub(original);
  const ctx={state,space:{id:team},isCurrentPage:()=>true,canEdit:()=>edit,
    requestLinkEdit:fn=>{proceed=fn;},mutate:async fn=>{fn(state);return true;},toast:()=>{}};
  const actions=JPersonalTeamLinks.actions(ctx,team);
  assert.equal(await actions.useTeamActivity(goal.id,original.threadId),false);
  assert.deepEqual(state,JModel.empty());
  edit=true;proceed();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.goals[0].activityLinks.length,1);
  assert.equal(state.tasks.length,0);
});

test('quitar vínculo repetido tras salir del equipo conserva el objetivo, otros hilos y el trabajo personal', () => {
  const state=JModel.empty();
  const first=JModel.linkTeamActivity(state,team,'Bonos',goal,original);
  JModel.linkTeamActivity(state,team,'Bonos',goal,{...original,id:'b',threadId:'other-thread'});
  const target={...first.activityLinks[0]}, remaining={...first.activityLinks[1]};
  state.tasks.push(JModel.task({id:'my-row',title:'Mi aporte',goalId:first.id,share:{teamId:team,goalId:goal.id,threadId:original.threadId}}));
  delete first.workspaceLinks[team];
  assert.equal(JModel.removeTeamActivityLink(state,first.id,target),true);
  assert.equal(JModel.removeTeamActivityLink(state,first.id,target),false);
  assert.deepEqual(first.activityLinks,[remaining]);
  assert.equal(state.goals[0].id,first.id);
  assert.equal(state.tasks[0].id,'my-row');
  assert.equal(JModel.hasTeamActivityLink(state,team,goal.id,original.threadId),true);
  assert.equal(JModel.removeTeamActivityLink(state,first.id,remaining),true);
  assert.equal(first.activityLinks,undefined);
});

test('un nuevo vínculo después del reingreso renueva su identidad y descarta una baja antigua', () => {
  const state=JModel.empty();
  const personal=JModel.linkTeamActivity(state,team,'Bonos',goal,original);
  const stale=personal.activityLinks[0];
  JModel.linkTeamActivity(state,team,'Bonos',goal,original,{previous:stale.linkId});
  const fresh=personal.activityLinks[0];
  assert.notEqual(fresh.linkId,stale.linkId);
  assert.equal(JModel.removeTeamActivityLink(state,personal.id,stale),false);
  JModel.linkTeamActivity(state,team,'Bonos',goal,original,{previous:stale.linkId});
  assert.deepEqual(personal.activityLinks,[fresh]);
});
