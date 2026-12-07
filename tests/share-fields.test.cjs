'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.window = globalThis;
require('../assets/model.js');
require('../assets/sheet-model.js');
require('../assets/share-fields.js');

const share = {teamId:'team-1',goalId:'team-goal',threadId:'thread-original'};
const fixture = () => JModel.task({title:'Revisar el informe',date:'2026-11-24',share:{...share}});

test('El equipo y la continuidad quedan en la fila guardada, incluidos deshacer y rehacer', () => {
  const original = fixture(), state = {...JModel.empty(),tasks:[original]};
  const draft = JSheetModel.createDraft(state,original.date);
  const history = JSheetModel.createHistory(draft.rows);
  JShareFields.applyShare(draft.rows[0],{teamId:'team-2'});
  history.record(draft.rows,{}, {});
  assert.deepEqual(history.undo().rows[0].share,share);
  assert.deepEqual(history.redo().rows[0].share,{teamId:'team-2'});
  JSheetModel.applyDay(state,draft);
  assert.deepEqual(state.tasks[0].share,{teamId:'team-2'});
  JShareFields.applyShare(state.tasks[0],undefined);
  assert.equal(Object.hasOwn(state.tasks[0],'share'),false);
});

test('Reutilizar días, insertar planes y duplicar filas vuelven a Solo yo', () => {
  const row = fixture(), state = {...JModel.empty(),tasks:[row]};
  const date = '2026-11-25', draft = JSheetModel.createDraft(state,date);
  assert.equal(JSheetModel.newRow(draft,row).share,undefined);
  JSheetModel.insertPlan(draft,0,[row]);
  assert.equal(draft.rows[0].share,undefined);
  assert.equal(JModel.reuseActivities(state,row.date,date,new Set([row.id])),1);
  assert.equal(state.tasks[1].share,undefined);
  assert.deepEqual(state.tasks[0].share,share);
});

test('La validación admite agendas previas y distingue espacios, responsables y vínculos', () => {
  assert.doesNotThrow(() => JModel.validate(JModel.empty()));
  const row = fixture(), state = {...JModel.empty(), tasks:[row],notes:[{
    id:'n',title:'Pendiente',body:'',topic:'',reviewDate:'',lane:'waiting',share:{teamId:'t',assigneeId:'a'}
  }]};
  assert.doesNotThrow(() => JModel.validate(state));
  state.notes[0].share.threadId = 't1';
  assert.throws(() => JModel.validate(state),/continuar/);
  delete state.notes[0].share.threadId;
  row.kind = 'space';
  assert.throws(() => JModel.validate(state),/compartir/);
  JShareFields.applyShare(row,share);
  assert.equal(row.share,undefined);
  assert.doesNotThrow(() => JModel.validate(state));
});

test('Continuar muestra títulos únicos del objetivo elegido y preserva la identidad de un enlace existente', () => {
  const row=(id,threadId,date,patch={})=>({id,sourceId:'source-'+id,authorId:'ana',kind:'activity',goalId:'g',
    threadId,data:{title:'Cerrar   informe',date,segments:[]},...patch});
  const team={records:[
    row('r1','first','2026-11-22',{sourceId:'self'}),
    row('r2','second','2026-11-23',{sourceId:'self',authorId:'luis'}),
    row('r3','third','2026-11-24',{data:{title:' CERRAR INFORME ',date:'2026-11-24'}}),
    row('r4','hidden','2026-11-27',{linked:false}),
    row('r5','other','2026-11-28',{goalId:'otro'}),
    row('r6','space','2026-11-29',{data:{kind:'space',title:'Almuerzo',date:'2026-11-29'}}),
    row('r7','note','2026-11-29',{kind:'note'}),
    row('r8','renamed','2026-11-20',{data:{title:'Nombre anterior',date:'2026-11-20'}}),
    row('r9','renamed','2026-11-21',{data:{title:'Entrega',date:'2026-11-21'}}),
    row('r10','mine-only','2026-11-24',{sourceId:'self',data:{title:'La propia fila',date:'2026-11-24'}})
  ]};
  assert.deepEqual(JShareFields.threads(team,'self','ana','g'),[
    {id:'third',title:'CERRAR INFORME'},{id:'renamed',title:'Entrega'}
  ]);
  assert.equal(JShareFields.threads(team,'self','ana','g','second')[0].id,'second');
  team.records.push(row('edited','second','2026-11-30',{sourceId:'self',data:{title:'Título personal de esta fila',date:'2026-11-30'}}));
  assert.deepEqual(JShareFields.threads(team,'self','ana','g','second')[0],{id:'second',title:'Cerrar informe'});
  assert.equal(JShareFields.threads(team,'self','ana','g','first')[0].id,'first');
  assert.deepEqual(JShareFields.threads(team,'self','ana','otro'),[{id:'other',title:'Cerrar informe'}]);
  assert.deepEqual(JShareFields.threads(team,'self','ana',''),[]);
  assert.deepEqual(JShareFields.changeGoal(share,share.goalId),share);
  assert.deepEqual(JShareFields.changeGoal(share,'nuevo'),{teamId:share.teamId,goalId:'nuevo'});
  assert.deepEqual(JShareFields.changeGoal(share,''),{teamId:share.teamId});
});

test('Las lecturas se comparten dentro de un editor y un fallo permite reintentar', async () => {
  let fail = true, calls = 0;
  const index = {userId:'me',teams:[]};
  window.JCollab = {
    async loadIndex(){calls++; return index;},
    async readView(id,action,args){
      assert.equal(action,args.goalId ? 'goals' : 'meta');
      calls++; if(fail) throw Error('Sin conexión'); return {id};
    }
  };
  const session = JShareFields.createSession();
  const indices = await Promise.all([session.index(),session.index()]);
  assert.deepEqual(indices,[index,index]);
  assert.equal(calls,1);
  await assert.rejects(session.team('t'),/conexión/);
  fail = false;
  assert.deepEqual(await session.team('t'), {id:'t'});
  assert.deepEqual(await session.team('t'), {id:'t'});
  assert.equal(calls,3);
  const goalReads=await Promise.all([session.goal('t','g'),session.goal('t','g')]);
  assert.deepEqual(goalReads,[{id:'t'},{id:'t'}]);
  assert.equal(calls,4);
  await session.goal('t','another'); await session.goal('other','g');
  assert.equal(calls,6);
});

test('Retirar, reasignar o borrar protege actualizaciones de compañeros sin confundir IDs de origen entre autores', async () => {
  const original = fixture(), other = {...original,share:{teamId:'another'}};
  let teamReads = 0, isMember = true;
  const records = [{kind:'activity',sourceId:original.id,authorId:'otherAuthor',updates:[{authorId:'third'}]},
    {kind:'activity',sourceId:original.id,authorId:'author',updates:[{authorId:'peer'}]}];
  const session = {async index(){return {userId:'author',teams:isMember ? [{id:share.teamId}]:[]};},
    async record(){teamReads++; return {records};}};
  await JShareFields.verifyRelease([original],[{...original,title:'Corregido'}],'activity',session);
  assert.equal(teamReads,0);
  for (const next of [[],[other],[{id:original.id}]]) {
    await assert.rejects(JShareFields.verifyRelease([original],next,'activity',session),/actualizaciones firmadas/);
  }
  records[1].updates[0].authorId = 'author';
  await JShareFields.verifyRelease([original],[],'activity',session);
  records[1].updates[0].authorId = 'peer';
  records[1].linked = false;
  await JShareFields.verifyRelease([original],[],'activity',session);
  records[1].linked = true;
  isMember = false;
  await JShareFields.verifyRelease([original],[],'activity',session);
});

function mockFields(t) {
  class Element {
    constructor(){this.children=[]; this.dataset={}; this.classList={add(){}}; this.isConnected=true;}
    replaceChildren(...children){this.children=children;}
    append(...children){this.children.push(...children);}
    add(option){this.children.push(option);}
    focus(){}
    set textContent(s){this.children=s?[s]:[];}
    get textContent(){return this.children.map(c=>c.textContent||c).join('');}
  }
  const originalGlobals = {document:global.document,Option:global.Option};
  global.document = {createElement:() => new Element()};
  global.Option = class {constructor(title,id){this.title=title; this.value=id;}};
  const teamInput = new Element(), options = new Element(), help = new Element(), host = new Element();
  host.querySelector = selector => ({'[data-wshare-team]':teamInput,'.wshare-more':options,'.wshare-help':help})[selector];
  t.after(()=>Object.assign(global,originalGlobals));
  return {teamInput,options,help,host};
}

test('El selector confirma la retirada, mantiene el borrador al cancelar y guarda solo el equipo elegido', async t => {
  const {teamInput,help,host}=mockFields(t);
  const updates = [], changes = [];
  const session = {async index(){return {userId:'u',teams:[{id:'a',name:'Finanzas'},{id:'b',name:'Control'}]};},
    async team(id){return {id,goals:[],members:[],records:[
      {kind:'activity',id:'r',sourceId:'s',authorId:'u',data:{title:'T',date:'2026-12-01'},updates}]};}};
  session.record=session.team;
  session.goal=async()=>({records:[]});
  JShareFields.bind(host,{kind:'activity',sourceId:'s',share:{teamId:'a',goalId:'g'},originalTeamId:'a',
    onChange:val=>changes.push(val),session});
  await new Promise(setImmediate);
  assert.equal(teamInput.value,'a');
  teamInput.value=''; await teamInput.onchange();
  assert.equal(teamInput.value,'a');
  assert.equal(changes.length,0);
  help.children.find(el=>el?.dataset?.wshareAction==='cancel').onclick();
  await new Promise(setImmediate);
  assert.equal(teamInput.value,'a');
  teamInput.value='b'; await teamInput.onchange();
  help.children.find(el=>el?.dataset?.wshareAction==='confirm').onclick();
  await new Promise(setImmediate);
  assert.deepEqual(changes,[{teamId:'b'}]);
  teamInput.value='a'; await teamInput.onchange(); await new Promise(setImmediate);
  updates.push({authorId:'v'});
  teamInput.value=''; await teamInput.onchange();
  assert.match(help.textContent,/actualizaciones firmadas/);
  assert.equal(teamInput.value,'a');
  assert.deepEqual(changes.at(-1),{teamId:'a'});
});

test('el objetivo controla Continuar y una lectura tardía no mezcla actividades al cambiar de objetivo', async t=>{
  const {options,host}=mockFields(t);
  const wait=()=>new Promise(setImmediate);
  const goals=[{id:'a',title:'Informe'},{id:'b',title:'Emisión'}];
  const reads=[],changes=[];
  const session={async index(){return {userId:'u',teams:[{id:'t',name:'Equipo'}]};},
    async team(){return {id:'t',goals,records:[]};},
    goal(id,goalId){return new Promise(resolve=>reads.push({id,goalId,resolve}));}};
  JShareFields.bind(host,{kind:'activity',sourceId:'personal',share:{teamId:'t'},session,onChange:v=>changes.push(v)});
  await wait();
  const [goal,activity]=options.children.map(label=>label.children.at(-1));
  assert.equal(activity.disabled,true);assert.equal(reads.length,0);
  goal.value='a';goal.onchange();
  goal.value='b';goal.onchange();
  assert.deepEqual(reads.map(r=>r.goalId),['a','b']);
  const row=(id,goalId,title)=>({id,threadId:id,goalId,kind:'activity',data:{title,date:'2026-11-25'}});
  reads[1].resolve({records:[row('b1','b','Validar contrato'),row('b2','b','Validar contrato')]});
  await wait();
  assert.deepEqual(activity.children.map(o=>o.title),['Actividad independiente','Validar contrato']);
  activity.value='b2';activity.onchange();
  reads[0].resolve({records:[row('a1','a','Auditoría')]});await wait();
  assert.deepEqual(activity.children.map(o=>o.title),['Actividad independiente','Validar contrato']);
  assert.deepEqual(changes.at(-1),{teamId:'t',goalId:'b',threadId:'b2'});
  goal.value='a';goal.onchange();
  assert.deepEqual(changes.at(-1),{teamId:'t',goalId:'a'});assert.equal(activity.disabled,true);
  goal.value='';goal.onchange();
  assert.deepEqual(changes.at(-1),{teamId:'t'});assert.equal(activity.disabled,true);
});
