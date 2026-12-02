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

test('Continuar distingue aportes homónimos y sugiere el último movimiento de cada vínculo', () => {
  const record = (id,sourceId,authorId,threadId,date) => ({
    id,sourceId,authorId,authorName:authorId,threadId,kind:'activity',goalId:'g',data:{title:'Cierre',date}
  });
  const team = {goals:[{id:'g',title:'Objetivo común'}],records:[
    record('1','s','ana','first','2026-11-23'), record('2','s','luis','second','2026-11-24'),
    record('3','new','diana','second','2026-11-25'), record('4','x','ana','third','2026-11-23'),
    {...record('5','n','luis','n','2026-11-25'),kind:'note'}
  ]};
  assert.deepEqual(JShareFields.threads(team,'s','ana'),[
    {id:'second',title:'Cierre · 2026-11-25 · diana · Objetivo común'},
    {id:'third',title:'Cierre · 2026-11-23 · ana · Objetivo común'}
  ]);
});

test('Las lecturas se comparten dentro de un editor y un fallo permite reintentar', async () => {
  let fail = true, calls = 0;
  const index = {userId:'me',teams:[]};
  window.JCollab = {
    async loadIndex(){calls++; return index;},
    async readView(id,action){assert.equal(action,'threads');calls++; if(fail) throw Error('Sin conexión'); return {id};}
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

test('El selector confirma la retirada, mantiene el borrador al cancelar y guarda solo el equipo elegido', async () => {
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
  const updates = [], changes = [];
  const session = {async index(){return {userId:'u',teams:[{id:'a',name:'Finanzas'},{id:'b',name:'Control'}]};},
    async team(id){return {id,goals:[],members:[],records:[
      {kind:'activity',id:'r',sourceId:'s',authorId:'u',data:{title:'T',date:'2026-12-01'},updates}]};}};
  session.record=session.team;
  try {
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
  } finally {
    Object.assign(global,originalGlobals);
  }
});
