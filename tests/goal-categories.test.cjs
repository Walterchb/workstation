'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/ui');
require('../assets/model');
require('../assets/mentions');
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
      model.task({id:'uno', date:'2023-02-06', title:'Mismo título', goalId:'compartido', category:'Control de gestión',
        segments:[{start:'09:00',end:'09:15'},{start:'10:00',end:'10:30'}]}),
      model.task({id:'dos', date:'2023-02-06', title:'Mismo título', goalId:'compartido', category:'Mercado de capitales',
        segments:[{start:'11:00',end:'11:15'}]}),
      model.task({id:'tres', title:'Seguimiento', goalId:'inferido', category:'Control de gestión'}),
      model.task({id:'cuatro', date:'2023-02-07', title:'Revisión', goalId:'explicito', category:'Coordinación', segments:[{start:'10:00',end:'11:00'}]}),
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
      if (selector === '[data-history-for]') {
        const branches = this.innerHTML.split('<section class="ji-activity-browser"').slice(1);
        return branches.map(fragment => {
          const id = /data-history-for="([^"]+)"/.exec(fragment)[1];
          const browser = control('browser='+id, {historyFor:id});
          browser.querySelectorAll = () => [...fragment.matchAll(/<details [^>]*data-activity-history="([^"]+)"([^>]*)>/g)].map(([,key,attrs]) => {
            const details = control('details='+id+':'+key, {activityHistory:key});
            details.isConnected = true;
            details.open = /\bopen\b/.test(attrs);
            const body = control('timeline='+id+':'+key);
            details.querySelector = () => body;
            return details;
          });
          return browser;
        });
      }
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
    expand(id) {
      assert.ok(this.ids().includes(id),'El objetivo debe estar visible');
      controls.get('.ji-directory-table').fire('click',{
        closest(selector) { return selector === '[data-goal-row]' ? {dataset:{goalRow:id}} : null; }
      });
    },
    open(id) {
      if (!controls.has('browser='+id)) this.expand(id);
      controls.get('browser='+id).fire('click',{closest:()=>({
        dataset:{goalDetail:id}, hasAttribute:name=>name==='data-goal-detail'
      })});
    },
    timeline(id,key) {
      const details = control('details='+id+':'+key);
      details.open = true; details.fire('toggle');
      return control('timeline='+id+':'+key).innerHTML;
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
  assert.match(rows.get('compartido').replace(/<[^>]*>/g,''),/\b1 actividad\b/);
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
  assert.match(view.html,/data-history-for="compartido"/);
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
  assert.match(view.timeline('explicito','revisión'),/Coordinación/);
  assert.match(view.html,/data-activity-history="revisión"/);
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


test('Los registros de un título cuentan una vez y conservan sus fechas, comentarios completos y tramos', () => {
  const state = fixture();
  state.tasks[0].title = '  Mismo   título ';
  state.tasks[1].title = 'MISMO TI\u0301TULO';
  state.tasks[0].date = '2026-11-27'; state.tasks[1].date = '2026-11-26';
  state.tasks[0].context = 'Ajuste pendiente';
  state.tasks[0].comment = 'Comentario completo.\nSegunda línea <literal> & final.';
  state.tasks[1].comment = 'Primer envío';
  state.tasks.push(model.task({id:'antes', title:'Mismo título', goalId:'compartido', category:'Mercado de capitales',
    date:'2026-11-27', context:'Revisión',comment:'Otra respuesta', segments:[{start:'08:30',end:'08:45'}]}));
  state.tasks.push(model.task({id:'sin-hora', title:'Mismo título', goalId:'compartido', category:'Mercado de capitales',
    date:'2026-11-27'}));
  state.tasks.push(model.task({id:'otro', title:'Mismo título', goalId:'explicito', category:'Coordinación',
    date:'2026-11-27',comment:'Un comentario de otro objetivo'}));
  const view = screen(state);
  view.expand('compartido');
  assert.match(view.html,/aria-expanded="true"/);
  assert.equal((view.html.match(/<details [^>]*data-activity-history=/g)||[]).length,1);
  assert.match(view.html,/1 actividad · 3 registros/);
  const timeline = view.timeline('compartido','mismo título');
  assert.deepEqual([...timeline.matchAll(/data-history-date="([^"]+)"/g)].map(x=>x[1]),['2026-11-26','2026-11-27']);
  assert.deepEqual([...timeline.matchAll(/data-history-record="([^"]+)"/g)].map(x=>x[1]),['dos','antes','uno']);
  assert.match(timeline,/09:00–09:15 · 10:00–10:30/);
  assert.match(timeline,/Comentario completo\.\nSegunda línea &lt;literal&gt; &amp; final\./);
  assert.match(timeline,/Ajuste pendiente/);
  assert.doesNotMatch(timeline,/Sin horario|data-history-record="sin-hora"/);
  assert.doesNotMatch(timeline,/Un comentario de otro objetivo/);
  view.render();
  assert.match(view.html,/data-activity-history="mismo título" open/);
  view.open('compartido'); view.back();
  assert.match(view.html,/data-activity-history="mismo título" open/);
  insights.reset(); view.render();
  assert.doesNotMatch(view.html,/data-activity-history=/);
});

test('El despliegue de un objetivo sin registros conserva el acceso a su ficha', () => {
  const view = screen(fixture());
  view.expand('sin-historial');
  assert.match(view.html,/no tiene actividades con horario/);
  assert.match(view.html,/data-goal-detail="sin-historial"/);
});

function checkHistory(overrides) {
  const state = {...model.empty(),goals:[goal('pruebas')],tasks:overrides.map((change,i)=>
    model.task({id:'r'+i,title:'Conciliación',date:'2023-01-02',goalId:'pruebas',
      segments:[{start:'09:00',end:'10:00'}],...change}))};
  const original = JSON.stringify(state);
  const view = screen(state);
  view.expand('pruebas');
  const timeline = view.timeline('pruebas','conciliación');
  const handoff = timeline.split('</aside>')[0];
  assert.equal(JSON.stringify(state),original);
  return {view,timeline,handoff};
}

test('Para retomar respalda el último comentario y el próximo paso explícito en su registro', () => {
  const {handoff,timeline} = checkHistory([
    {id:'nuevo',date:'2023-01-03',context:'Control de cifras',comment:'Se recibió el anexo. Siguiente paso: validar a las 10:30.'},
    {id:'viejo',comment:'Para retomar: solicitar el anexo.'},
    {id:'sin-horario',date:'2023-01-04',segments:[],comment:'Próximo paso: romper la secuencia.'}
  ]);
  assert.match(handoff,/Último comentario · [^<]*3 ene[^<]*09:00/);
  assert.match(handoff,/Se recibió el anexo/);
  assert.match(handoff,/data-next-step[^]*validar a las 10:30\./);
  assert.match(handoff,/data-task="nuevo"/);
  assert.doesNotMatch(handoff,/solicitar|romper/);
  assert.doesNotMatch(timeline,/romper|data-history-record="sin-horario"/);
  assert.match(timeline,/Se recibió el anexo\. Siguiente paso: validar a las 10:30\./);
});

test('Un comentario posterior cierra una espera anterior sin reactivarla y respeta la secuencia horaria', () => {
  const {handoff} = checkHistory([
    {id:'luego',segments:[{start:'15:00',end:'16:00'}],comment:'Recibimos el informe y lo enviamos al comité.'},
    {id:'antes',comment:'Queda pendiente la recepción del informe.'}
  ]);
  assert.match(handoff,/Recibimos el informe/);
  assert.doesNotMatch(handoff,/antes|Queda pendiente|data-next-step/);
  for (const text of ['Si se aprueba, falta enviar el documento.', 'Pregunta de Legal: falta confirmar la recepción?', 'No queda pendiente el acta.', 'Pendiente: firmar. Se canceló la firma.']) {
    const {handoff} = checkHistory([{comment:text}]);
    assert.doesNotMatch(handoff,/data-next-step/);
  }
  const {handoff:explicit} = checkHistory([{comment:'Falta confirmar la recepción a las 10:30.'}]);
  assert.match(explicit,/data-next-step[^]*Falta confirmar la recepción a las 10:30\./);
});

test('Tramos intercalados conservan ambas anotaciones y no eligen un supuesto último avance', () => {
  const {handoff,timeline} = checkHistory([
    {id:'comite',comment:'Se solicitó revisión.',segments:[{start:'08:00',end:'09:00'},{start:'14:00',end:'15:00'}]},
    {id:'oficina',comment:'Próximo paso: pedir visto bueno.',segments:[{start:'11:00',end:'12:00'}]}
  ]);
  assert.match(handoff,/Los tramos se intercalan/);
  assert.match(handoff,/Se solicitó revisión/);
  assert.match(handoff,/Próximo paso: pedir visto bueno/);
  assert.doesNotMatch(handoff,/data-next-step|Último comentario/);
  assert.match(timeline,/08:00–09:00 · 14:00–15:00/);
});

test('Un horario futuro se distingue del avance y un tramo abierto conserva la etiqueta sin cierre', () => {
  const tomorrow = model.shiftDate(model.today(),1);
  const {handoff,view,timeline} = checkHistory([
    {id:'hoy',date:'2023-03-20',segments:[{start:'08:00',end:''}],comment:'Se abrió la revisión.'},
    {id:'futuro',date:tomorrow,comment:'Documento previsto',segments:[{start:'13:00',end:'16:00'}]}
  ]);
  assert.match(handoff,/Se abrió la revisión/);
  assert.match(handoff,/Siguiente tramo programado[^]*13:00–16:00/);
  assert.doesNotMatch(handoff,/Documento previsto/);
  assert.match(timeline,/08:00–sin cierre/);
  assert.match(timeline,/class="ji-scheduled">Programado/);
  assert.match(view.rows()[0][2],/>0 min</);
  const futureOnly = checkHistory([{date:tomorrow,comment:'Plan futuro',segments:[{start:'10:00',end:'11:00'}]}]);
  assert.match(futureOnly.handoff,/primer tramo/);
  assert.doesNotMatch(futureOnly.handoff,/Plan futuro|Último comentario/);
});

test('Una última jornada sin comentario conserva las fuentes del comentario y el contexto anteriores', () => {
  const {handoff} = checkHistory([
    {id:'escrito',comment:'Se envió el borrador.'},
    {id:'contexto',date:'2023-01-03',context:'Revisión con Tesorería'},
    {id:'vacio',date:'2023-01-04'}
  ]);
  assert.match(handoff,/Se envió el borrador\.<\/p><button[^>]*data-task="escrito"/);
  assert.match(handoff,/Revisión con Tesorería<\/p><button[^>]*data-task="contexto"/);
  assert.match(handoff,/El registro del [^<]*4 ene[^<]*no tiene contexto ni comentario/);
  assert.doesNotMatch(handoff,/data-next-step/);
});

test('Una acción indicada en el contexto cita su propia fuente aun si el comentario previo pertenece a otro día', () => {
  const {handoff} = checkHistory([
    {id:'comentario',comment:'Se publicó la versión de trabajo.'},
    {id:'referencia',date:'2023-01-03',context:'Próximo paso: revisar la obs. 1.1 con Tesorería.'}
  ]);
  assert.match(handoff,/data-next-step[^]*revisar la obs\. 1\.1 con Tesorería\.<\/p><button[^>]*data-task="referencia"/);
  assert.match(handoff,/Se publicó la versión de trabajo\.<\/p><button[^>]*data-task="comentario"/);
});
