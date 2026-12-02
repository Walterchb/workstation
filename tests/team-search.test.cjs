'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');

global.window = globalThis;
require('../assets/ui.js');
require('../assets/team-model.js');
require('../assets/team.js');

function directory() {
  const state = {team:{
    areas:[
      {id:'risk',name:'Riesgos',archived:false},
      {id:'legal',name:'Legal',archived:false},
      {id:'prior',name:'Operaciones anteriores',archived:true},
      {id:'ext',name:'Legal',scope:'external',archived:false}
    ],
    subareas:[{id:'subrisk',areaId:'risk',name:'Derivados',archived:false}],
    people:[
      {id:'ana',areaId:'risk',name:'Ana Pérez',role:'Jefa de Crédito',subareaId:'subrisk',detail:'Liquidación interbancaria\nCierre <10:30>',archived:false},
      {id:'beatriz',areaId:'risk',name:'Beatriz',role:'Analista',archived:false},
      {id:'sofia',areaId:'legal',name:'Sofía',role:'Gerente',archived:true},
      {id:'hugo',areaId:'prior',name:'Hugo',archived:false},
      {id:'homonima',areaId:'ext',name:'Ana Pérez',role:'Socia',archived:false}
    ]
  }};
  const controls = new Map();
  const stage = {
    set innerHTML(html) {
      for (const key of ['query','area-filter','status','results','count','reset']) {
        const node = new EventTarget();
        node.value = key==='status'?'active':'';
        node.focus = ()=>{};
        controls.set('[data-team-'+key+']',node);
      }
      this.initial = html;
    },
    querySelector(selector) {return controls.get(selector) || null;}
  };
  JTeam.renderDirectory(stage,{state,canEdit:()=>false});
  return {stage,filter(key,value) {
    const node = stage.querySelector('[data-team-'+key+']');
    node.value=value;
    node.dispatchEvent(new Event(key==='query'?'input':'change'));
    return stage.querySelector('[data-team-results]').innerHTML;
  }};
}

test('el directorio filtra por área, nombre y cargo sin distinguir tildes ni mezclar ámbitos', () => {
  const {stage,filter}=directory();
  const searchNode = stage.querySelector('[data-team-query]');
  let html = filter('query','riesgos PÉREZ credito');
  assert.match(html,/Ana Pérez/);
  assert.doesNotMatch(html,/Beatriz|homonima|Socia/);
  assert.equal(stage.querySelector('[data-team-query]'),searchNode);
  assert.match(filter('area-filter','legal'),/Sin coincidencias/);
  filter('query','');
  html = filter('area-filter','risk');
  assert.match(html,/Riesgos/);
  assert.match(html,/Beatriz/);
  assert.doesNotMatch(html,/Legal/);
});

test('Archivados encuentra personas archivadas en áreas activas y miembros de áreas archivadas', () => {
  const {stage,filter}=directory();
  assert.doesNotMatch(stage.initial,/>Sofía<|>Hugo</);
  let html=filter('status','archived');
  assert.match(html,/>Sofía</);
  assert.match(html,/>Hugo</);
  assert.doesNotMatch(html,/Riesgos|Ana Pérez/);
  html=filter('query','gerente');
  assert.match(html,/Sofía/);
  assert.doesNotMatch(html,/Hugo/);
  filter('status','all');
  filter('query','');
  stage.onclick({target:{closest:()=>({hasAttribute:name=>name==='data-team-reset'})}});
  assert.equal(stage.querySelector('[data-team-status]').value,'active');
  assert.equal(stage.querySelector('[data-team-reset]').hidden,true);
  assert.doesNotMatch(stage.querySelector('[data-team-results]').innerHTML,/Hugo|Sofía/);
});

test('una búsqueda por detalle o subárea recupera la ficha con su jerarquía visible en lectura', () => {
  const {filter} = directory();
  const html = filter('query','liquidacion CIerre');
  assert.match(html,/data-team-area="risk"/);
  assert.match(html,/data-team-subarea="subrisk"/);
  assert.match(html,/Ana Pérez/);
  assert.match(html,/Liquidación interbancaria\nCierre &lt;10:30&gt;/);
  assert.doesNotMatch(html,/Beatriz|Gerente|Socia|data-team-(edit|add)-/);
  const bySubarea = filter('query','derivados');
  assert.match(bySubarea,/Ana Pérez/);
  assert.doesNotMatch(bySubarea,/Beatriz/);
});
