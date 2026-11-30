'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/ui');
require('../assets/model');
require('../assets/insights');

const model = globalThis.JModel;
const insights = globalThis.JInsights;
function goal(id, extra = {}) {
  return {id, title:id, description:'', color:'#087F79', status:'En curso', result:'', achievedOn:'', ...extra};
}
function fixture() {
  return {
    ...model.empty(),
    goals:[goal('compartido'), goal('sin-historial'), goal('inferido'), goal('explicito',{categoryId:'mercados'})],
    tasks:[
      model.task({id:'uno', title:'Mismo título', goalId:'compartido', category:'Control de gestión'}),
      model.task({id:'dos', title:'Mismo título', goalId:'compartido', category:'Mercado de capitales'}),
      model.task({id:'tres', title:'Seguimiento', goalId:'inferido', category:'Control de gestión'}),
      model.task({id:'cuatro', title:'Revisión', goalId:'explicito', category:'Coordinación'}),
      model.task({id:'cinco', title:'Almuerzo', kind:'space'})
    ]
  };
}
function screen(state, goalId) {
  const actions = new Map();
  const el = {
    querySelector: selector => ({addEventListener: (type, fn) => actions.set(selector,fn)}),
    querySelectorAll: () => []
  };
  let taskDefaults;
  const ctx = {state, icon:()=>'', navigate:()=>{}, openTask:(_id,defaults) => { taskDefaults = defaults; }};
  insights.reset();
  if (goalId) insights.openGoal(goalId,ctx);
  insights.render(el,ctx,'goals');
  return {html:el.innerHTML, newTask() { actions.get('[data-create-task]')(); return taskDefaults; }};
}
function groupRows(html) {
  return Array.from(html.matchAll(/<section class="ji-goal-section"><h2>([\s\S]*?)<\/h2>([\s\S]*?)<\/section>/g),
    ([,heading,cards]) => [heading.replace(/<[^>]*>/g,''), [...cards.matchAll(/data-goal="([^"]+)"/g)].map(match=>match[1])]);
}

test('La jerarquía conserva cada objetivo una sola vez al abrir datos antiguos, sin escribir sobre ellos', () => {
  const state = fixture();
  const original = JSON.stringify(state);
  const {html} = screen(state);
  assert.deepEqual(groupRows(html),[
    ['Control de gestión',['inferido']], ['Mercado de capitales',['explicito']],
    ['Varias categorías',['compartido']], ['Sin categoría',['sin-historial']]
  ]);
  assert.match(html,/4 objetivos generales/);
  assert.match(html,/Control de gestión · Mercado de capitales/);
  assert.match(html,/2 actividades/);
  assert.equal(JSON.stringify(state),original);
  assert.equal(screen(state,'inferido').newTask().category,'Control de gestión');
  assert.equal(screen(state,'compartido').newTask().category,undefined);
  assert.equal(screen(state,'sin-historial').newTask().category,undefined);
});

test('El vínculo por ID sobrevive al cambio de nombre y al archivo, y respeta la categoría propia de la actividad', () => {
  const state = fixture();
  const renamed = 'Financiamiento & deuda';
  model.saveCategory(state,'mercados',{title:renamed,color:'#123456'});
  const active = screen(state,'explicito');
  assert.deepEqual(active.newTask(),{goalId:'explicito',category:renamed});
  assert.match(active.html,/Financiamiento &amp; deuda/);
  assert.match(active.html,/Coordinación · Pendiente/);
  model.setCategoryArchived(state,'mercados',true,'gestion',true);
  const archived = screen(state,'explicito');
  assert.match(archived.html,/Financiamiento &amp; deuda \(archivada\)/);
  assert.equal(archived.newTask().category,undefined);
  assert.equal(state.goals.find(g=>g.id==='explicito').categoryId,'mercados');
  assert.equal(state.tasks.find(t=>t.goalId==='explicito').category,'Coordinación');
  assert.equal(groupRows(screen(state).html).flatMap(([,rows])=>rows).length,4);
  assert.doesNotThrow(() => model.validate(state));
});
