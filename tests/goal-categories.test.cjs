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
    goals:[
      goal('compartido', {title:'Seguimiento'}),
      goal('sin-historial'),
      goal('inferido', {status:'Alcanzado', result:'Informe entregado', achievedOn:'2026-11-25'}),
      goal('explicito', {title:'Seguimiento', categoryId:'mercados'})
    ],
    tasks:[
      model.task({id:'uno', title:'Mismo título', goalId:'compartido', category:'Control de gestión',
        segments:[{start:'09:00',end:'09:15'},{start:'10:00',end:'10:30'}]}),
      model.task({id:'dos', title:'Mismo título', goalId:'compartido', category:'Mercado de capitales',
        segments:[{start:'11:00',end:'11:15'}]}),
      model.task({id:'tres', title:'Seguimiento', goalId:'inferido', category:'Control de gestión'}),
      model.task({id:'cuatro', title:'Revisión', goalId:'explicito', category:'Coordinación'}),
      model.task({id:'cinco', title:'Almuerzo', kind:'space'})
    ]
  };
}

// Disparar los eventos de los controles registrados en la vista, sin llamar a sus filtros internos.
function screen(state) {
  const controls = new Map();
  function control(key, dataset = {}) {
    if (!controls.has(key)) {
      const listeners = new Map();
      const element = {dataset, focus() {},
        addEventListener(type, listener) { listeners.set(type,listener); },
        fire(type, target = this) {
          assert.ok(listeners.has(type),'Falta el evento '+type+' en '+key);
          listeners.get(type)({target, currentTarget:this});
        }};
      controls.set(key, element);
    }
    return controls.get(key);
  }

  const el = {
    querySelector(selector) { return control(selector); },
    querySelectorAll(selector) {
      const name = {'[data-goal]':'goal', '[data-scope]':'scope'}[selector];
      if (!name) return [];
      const attr = selector.slice(1,-1);
      const matches = this.innerHTML.matchAll(new RegExp(attr+'="([^"]*)"', 'g'));
      return Array.from(matches, ([,value]) => control(attr+'='+value, {[name]:value}));
    }
  };
  let taskDefaults;
  const ctx = {state, icon:()=>'', navigate:()=>{}, openTask:(_id,defaults) => {taskDefaults = defaults;},
    render() { controls.clear(); insights.render(el,ctx,'goals'); }};
  insights.reset();
  ctx.render();

  function click(key) {
    assert.ok(controls.has(key),'Control sin registrar: '+key);
    controls.get(key).fire('click');
  }
  return {
    get html() { return el.innerHTML; },
    rows() {
      return [...el.innerHTML.matchAll(/<tr\b[^>]*data-goal-row="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)];
    },
    ids() { return this.rows().map(([,id])=>id).sort(); },
    select(value) {
      const select = controls.get('[data-goal-category]');
      assert.ok(select);
      select.value = value;
      select.fire('change');
    },
    scope(value) { click('data-scope='+value); },
    open(id) {
      assert.ok(this.ids().includes(id),'El objetivo debe estar visible');
      controls.get('.ji-directory-table').fire('click',{
        closest(selector) { return selector === '[data-goal-row]' ? {dataset:{goalRow:id}} : null; }
      });
    },
    back() { click('[data-goals-back]'); },
    newTask() { click('[data-create-task]'); return taskDefaults; },
    clear() { click('[data-clear-goal-filters]'); },
    render:ctx.render
  };
}

test('La lista conserva los objetivos históricos y homónimos por ID, con una fila por objetivo', () => {
  const state = fixture(), original = JSON.stringify(state);
  const view = screen(state);
  assert.deepEqual(view.ids(),['compartido','explicito','inferido','sin-historial']);
  const titles = view.rows().map(([,id])=>state.goals.find(goal=>goal.id===id).title);
  assert.deepEqual(titles,['inferido','Seguimiento','Seguimiento','sin-historial']);
  const rows = new Map(view.rows().map(([,id,html])=>[id,html]));
  assert.match(rows.get('compartido'),/Control de gestión/);
  assert.match(rows.get('compartido'),/Mercado de capitales/);
  assert.match(rows.get('compartido'),/>1 h</);
  assert.match(rows.get('compartido').replace(/<[^>]*>/g,''),/\b2 actividades\b/);
  assert.match(rows.get('explicito'),/Mercado de capitales/);
  assert.doesNotMatch(rows.get('explicito'),/Coordinación/);
  assert.match(rows.get('sin-historial'),/Sin categoría/);
  assert.equal(JSON.stringify(state),original);
  for (const [id,category] of [['inferido','Control de gestión'], ['compartido',undefined], ['sin-historial',undefined]]) {
    view.open(id);
    assert.equal(view.newTask().category,category);
    view.back();
  }
});

test('Categoría y estado se combinan y volver del detalle recupera la selección', () => {
  const state = fixture();
  const view = screen(state);
  view.select('category:gestion');
  assert.deepEqual(view.ids(),['compartido','inferido']);
  view.scope('En curso');
  assert.deepEqual(view.ids(),['compartido']);
  view.open('compartido');
  assert.match(view.html,/Historial del objetivo/);
  view.back();
  assert.deepEqual(view.ids(),['compartido']);
  view.scope('Alcanzado');
  assert.deepEqual(view.ids(),['inferido']);
  view.select('mixed');
  assert.deepEqual(view.ids(),[]);
  assert.match(view.html,/data-clear-goal-filters/);
  view.clear();
  assert.deepEqual(view.ids(),['compartido','explicito','inferido','sin-historial']);
  view.select('mixed');
  assert.deepEqual(view.ids(),['compartido']);
  view.select('unassigned');
  assert.deepEqual(view.ids(),['sin-historial']);
  insights.reset();
  view.render();
  assert.deepEqual(view.ids(),['compartido','explicito','inferido','sin-historial']);
});

test('Renombrar o archivar respeta los vínculos explícitos y la clasificación propia de cada actividad', () => {
  const state = fixture();
  const renamed = 'Financiamiento & deuda';
  model.saveCategory(state,'mercados',{title:renamed,color:'#123456'});
  const view = screen(state);
  view.select('category:mercados');
  assert.deepEqual(view.ids(),['compartido','explicito']);
  view.open('explicito');
  assert.deepEqual(view.newTask(),{goalId:'explicito',category:renamed});
  assert.match(view.html,/Financiamiento &amp; deuda/);
  assert.match(view.html,/Coordinación · Pendiente/);
  model.setCategoryArchived(state,'mercados',true,'gestion',true);
  view.render();
  assert.match(view.html,/Financiamiento &amp; deuda \(archivada\)/);
  assert.equal(view.newTask().category,undefined);
  view.back();
  assert.deepEqual(view.ids(),['explicito']);
  assert.equal(state.goals.find(g=>g.id==='explicito').categoryId,'mercados');
  assert.equal(state.tasks.find(t=>t.goalId==='explicito').category,'Coordinación');
  assert.doesNotThrow(() => model.validate(state));
});

test('Un historial vacío abre el índice sin escribir en el documento', () => {
  const state = model.empty();
  const view = screen(state);
  assert.deepEqual(view.ids(),[]);
  assert.deepEqual(state,model.empty());
});
