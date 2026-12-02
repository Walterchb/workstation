'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/model');
require('../assets/ui');
require('../assets/team-model');
require('../assets/team');
const M = globalThis.JTeamModel;

test('las cuentas anteriores abren un directorio vacío sin cambios hasta guardar', () => {
  const state = JModel.empty();
  const baseline = JSON.stringify(state);
  M.validate(state);
  assert.deepEqual(M.entries(state),[]);
  assert.equal(JSON.stringify(state),baseline);
  const id = M.save(state,'area',null,{name:'  Mesa   de  Créditos  '});
  assert.equal(M.resolve(state,'area',id).name,'Mesa de Créditos');
  const saved = JSON.stringify(state);
  assert.throws(()=>M.save(state,'area',null,{name:' MESA DE CREDITOS '}),/existe un área/);
  assert.equal(JSON.stringify(state),saved);
});

test('cada persona conserva su identidad, incluso si hay homónimos en otras áreas', () => {
  const state = JModel.empty();
  const legal = M.save(state,'area',null,{name:'Legal'});
  const risks = M.save(state,'area',null,{name:'Riesgos'});
  const first = M.save(state,'person',null,{name:'Ana Díaz',areaId:legal});
  const second = M.save(state,'person',null,{name:'Ana Díaz',areaId:risks});
  assert.notEqual(first,second);
  assert.equal(M.resolve(state,'person',first).areaName,'Legal');
  assert.throws(()=>M.save(state,'person',first,{name:'Ana Díaz',areaId:risks}),/en esta área/);
  assert.throws(()=>M.save(state,'person',null,{name:'Hola',areaId:'missing'}),/área activa/);
  const mentions = [{kind:'person',id:first,label:'Ana Díaz',areaName:'Legal',areaId:legal}];
  state.tasks.push({mentions});
  M.save(state,'area',legal,{name:'Asesoría Legal'});
  M.save(state,'person',first,{name:'Ana Vega',areaId:risks});
  assert.equal(M.resolve(state,'person',first).name,'Ana Vega');
  assert.equal(M.resolve(state,'person',first).areaName,'Riesgos');
  assert.deepEqual(state.tasks[0].mentions,[{kind:'person',id:first,label:'Ana Díaz',areaName:'Legal',areaId:legal}]);
});

test('archivar un área suspende sus sugerencias sin cambiar el estado individual de las personas', () => {
  const state = JModel.empty();
  const area = M.save(state,'area',null,{name:'Riesgos'});
  const active = M.save(state,'person',null,{name:'Sara',areaId:area});
  const retired = M.save(state,'person',null,{name:'Carmen',areaId:area});
  M.setArchived(state,'person',retired,true);
  M.setArchived(state,'area',area,true);
  assert.deepEqual(M.entries(state),[]);
  assert.ok(M.resolve(state,'person',active).archived);
  assert.throws(()=>M.setArchived(state,'person',retired,false),/Reactiva el área/);
  assert.throws(()=>M.save(state,'person',null,{name:'Ana',areaId:area}),/área activa/);
  M.setArchived(state,'area',area,false);
  assert.deepEqual(M.entries(state).map(item=>item.id),[area,active]);
  assert.ok(M.resolve(state,'person',retired).archived);
  assert.throws(()=>M.save(state,'person',null,{name:'Carmen',areaId:area}),/archivadas/);
});

test('la vista en modo lectura permite consultar la lista y escapa el contenido de los nombres', () => {
  const state = JModel.empty();
  const area = M.save(state,'area',null,{name:'Mercado & Trading'});
  M.save(state,'person',null,{name:'Ana <Gómez>',areaId:area});
  const stage = {querySelector:()=>null};
  JTeam.render(stage,{state,canEdit:()=>false});
  assert.match(stage.innerHTML,/Mercado &amp; Trading/);
  assert.match(stage.innerHTML,/Ana &lt;Gómez&gt;/);
  assert.doesNotMatch(stage.innerHTML,/data-team-(add|edit)-/);
});
