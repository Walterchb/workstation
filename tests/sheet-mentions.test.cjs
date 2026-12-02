'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/model.js');
require('../assets/mentions.js');
require('../assets/team-model.js');
require('../assets/sheet-model.js');
const model = globalThis.JModel;
const sheet = globalThis.JSheetModel;
const date = '2026-12-01';

function fixtures() {
  const state = model.empty();
  state.team = {areas:[{id:'a',name:'Legal',archived:false}],people:[
    {id:'p',name:'Ana',archived:false,areaId:'a'}
  ]};
  const refs = [
    {field:'context',kind:'area',id:'a',label:'Legal',start:2,end:8},
    {field:'comment',kind:'person',id:'p',label:'Ana',start:2,end:6,areaId:'a',areaName:'Legal'}
  ];
  state.tasks.push(model.task({date,title:'Solicitar',context:'  @Legal',comment:'  @Ana',mentions:refs}));
  return {state,refs,draft:sheet.createDraft(state,date)};
}

test('La hoja conserva espacios y referencias al modificar otros campos o mover la fila', () => {
  const {state,refs,draft} = fixtures();
  sheet.insertRow(draft,1,{title:'Otra actividad'});
  sheet.moveRow(draft,draft.rows[0].id,1);
  sheet.paste(draft,1,1,[['Revisar']]);
  sheet.applyDay(state,draft);
  assert.equal(state.tasks[1].context,'  @Legal');
  assert.deepEqual(state.tasks[1].mentions,refs);
});

test('Pegar texto desde Excel sustituye sólo las referencias del campo sobrescrito', () => {
  const {state,refs,draft} = fixtures();
  // El texto pegado por sí solo no identifica al homónimo elegido anteriormente.
  sheet.pasteTextColumn(draft,0,7,[['  @Ana respondió']]);
  assert.deepEqual(draft.rows[0].mentions,[refs[0]]);
  const before = structuredClone(draft.rows);
  assert.throws(()=>sheet.paste(draft,0,2,[['Otro contexto','marca inválida']]));
  assert.deepEqual(draft.rows,before);
  sheet.applyDay(state,draft);
  assert.deepEqual(state.tasks[0].mentions,[refs[0]]);
  assert.equal(state.tasks[0].comment,'  @Ana respondió');
});

test('Al guardar un espacio o reemplazar el contexto se descartan menciones ya no aplicables', () => {
  for (const kind of ['space','activity']) {
    const {state,refs,draft} = fixtures();
    draft.rows[0].kind=kind;
    if (kind==='activity') draft.rows[0].context='Texto sin referencia';
    sheet.applyDay(state,draft);
    assert.deepEqual(state.tasks[0].mentions,kind==='space' ? undefined : [refs[1]]);
  }
});
