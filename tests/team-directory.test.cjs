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

test('las áreas antiguas aparecen en Internas sin escribir, y los cargos y tipos viajan en el directorio', () => {
  const state = JModel.empty();
  state.team = {areas:[{id:'a',name:'Legal',archived:false}],people:[{id:'p',name:'Ana',archived:false,areaId:'a'}]};
  const original = JSON.stringify(state);
  M.validate(state);
  assert.equal(M.resolve(state,'area','a').scope,'internal');
  assert.equal(M.resolve(state,'person','p').scope,'internal');
  assert.equal(JSON.stringify(state),original);
  const outside = M.save(state,'area',null,{name:'Legal',scope:'external'});
  const outsidePerson = M.save(state,'person',null,{name:'Ana',areaId:outside,role:'  Asesora   legal '});
  let entry = M.resolve(state,'person',outsidePerson);
  assert.deepEqual([entry.scope,entry.role,entry.areaName],['external','Asesora legal','Legal']);
  const snapshot = JSON.stringify(state);
  assert.throws(()=>M.save(state,'area',outside,{name:'LEGAL',scope:'internal'}),/área con ese nombre/);
  assert.throws(()=>M.save(state,'area',outside,{name:'LEGAL',scope:'otra'}),/interna o externa/);
  assert.throws(()=>M.save(state,'person',outsidePerson,{name:'Ana',areaId:outside,role:'a'.repeat(101)}),/cargo/);
  assert.equal(JSON.stringify(state),snapshot);
  M.save(state,'person',outsidePerson,{name:'Ana León',areaId:'a'});
  entry = M.resolve(state,'person',outsidePerson);
  assert.deepEqual([entry.scope,entry.role],['internal','Asesora legal']);
  M.save(state,'person',outsidePerson,{name:'Ana León',areaId:outside,role:'  '});
  assert.equal(M.resolve(state,'person',outsidePerson).role,undefined);
  M.save(state,'area',outside,{name:'Auditoría',scope:'internal'});
  assert.deepEqual([M.resolve(state,'person',outsidePerson).areaName,M.resolve(state,'person',outsidePerson).scope],['Auditoría','internal']);
});

test('el bloque Áreas abre un directorio accesible en lectura, con nombres y cargos escapados', () => {
  const state = JModel.empty();
  const area = M.save(state,'area',null,{name:'Mercado & Trading'});
  const extArea = M.save(state,'area',null,{name:'Asesoría externa',scope:'external'});
  M.save(state,'person',null,{name:'Ana <Gómez>',areaId:area,role:'Jefa <senior>'});
  M.save(state,'person',null,{name:'Camila León',areaId:extArea});
  const stage = {querySelector:()=>null};
  let next;
  const ctx = {state,canEdit:()=>false,navigate:key=>{next=key;}};
  JTeam.render(stage,ctx);
  assert.match(stage.innerHTML,/data-team-open-areas/);
  assert.doesNotMatch(stage.innerHTML,/Ana|Asesoría|data-team-area=/);
  stage.onclick({target:{closest:()=>({})}});
  assert.equal(next,'teamAreas');
  JTeam.renderDirectory(stage,ctx);
  assert.match(stage.innerHTML,/Mercado &amp; Trading/);
  assert.match(stage.innerHTML,/Ana &lt;Gómez&gt;/);
  assert.match(stage.innerHTML,/Jefa &lt;senior&gt;/);
  assert.doesNotMatch(stage.innerHTML,/Camila/);
  assert.doesNotMatch(stage.innerHTML,/data-team-(add|edit)-/);
  const click = (attribute,value)=>stage.onclick({target:{closest:()=>({hasAttribute:key=>key===attribute,dataset:{teamScope:value}})}});
  click('data-team-scope','external');
  assert.match(stage.innerHTML,/Camila León/);
  assert.doesNotMatch(stage.innerHTML,/Trading/);
  click('data-team-back');
  assert.equal(next,'team');
});

test('el directorio compartido separa autores con ID coincidentes, usa solo datos del equipo y permite filtrar en lectura', async () => {
  const hooks = {};
  window.addEventListener = (event,callback)=>{ hooks[event]=callback; };
  require('../assets/shared-areas');
  const cards = ['Autor 1','Autor <2>'].map((ownerName,index)=>({
    ownerId:'owner-'+index,ownerName,area:{id:'a',name:'Legal',scope:'internal',archived:false},
    subareas:[{id:'s',areaId:'a',name:'Normativa',archived:false}],
    people:[{id:'p',name:'Persona '+index,email:'persona'+index+'@example.invalid',detail:'Anotación trazable'+index,areaId:'a',subareaId:'s',archived:false}]
  }));
  const filters = new Map();
  const input = key => ({
    value:key==='[data-team-status]'?'active':'',hidden:false,focus(){},
    addEventListener(event,cb){ this.trigger=cb; }
  });
  let host;
  global.document={createElement:()=>({
    isConnected:true,innerHTML:'',
    querySelector(key){
      if (!this.innerHTML.includes('data-team-results')) return null;
      if (key==='[data-team-status]' || key.includes('aria-pressed')) return null;
      if (!filters.has(key)) filters.set(key,input(key));
      return filters.get(key);
    }
  }),activeElement:null};
  const stage={replaceChildren(child){host=child;child.parentElement=this;}};
  const reads=[];
  window.JStore={teamAreaRequest:async(action,args)=>{
    reads.push([action,args]);return {id:'equipo',name:'Equipo',revision:1,areas:cards};
  }};
  const ctx={space:{id:'equipo',name:'Equipo'},user:{id:'yo'},canEdit:()=>true,
    state:{team:{areas:[{name:'Área privada'}],people:[]}},isCurrentSpace:()=>true,navigate(){}};
  await JSharedAreas.render(stage,ctx);
  assert.deepEqual(reads,[['list',{teamId:'equipo'}]]);
  assert.equal((host.innerHTML.match(/<h3>Legal<\/h3>/g) || []).length,1);
  assert.match(host.innerHTML,/1 área · 2 personas/);
  assert.match(host.innerHTML,/Compartida por Autor &lt;2&gt;/);
  assert.match(host.innerHTML,/persona0@example.invalid/);
  assert.match(host.innerHTML,/persona1@example.invalid/);
  assert.doesNotMatch(host.innerHTML,/Área privada|data-team-(edit-|add-|share-|status)/);
  assert.equal(new Set([...host.innerHTML.matchAll(/data-team-area="([^"]+)"/g)].map(m=>m[1])).size,2);
  const inputBox=host.querySelector('[data-team-query]');
  inputBox.value='trazable1';inputBox.trigger();
  const result=host.querySelector('[data-team-results]').innerHTML;
  assert.match(result,/Persona 1/);assert.doesNotMatch(result,/Persona 0/);
  JSharedAreas.leave();
});

test('el nombre del área compartida admite espacios y tildes, conservando la eñe y números distintos', () => {
  assert.equal(M.areaNameKey('  REVISIÓN  de  Áreas '),M.areaNameKey('Revisio\u0301n de Areas'));
  assert.notEqual(M.areaNameKey('Peña'),M.areaNameKey('Pena'));
  assert.notEqual(M.areaNameKey('Mesa 01'),M.areaNameKey('Mesa 1'));
});
