'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/ui');
require('../assets/model');
require('../assets/mentions');
require('../assets/team-agenda');
require('../assets/activity-detail');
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
function screen(state, actions = {}) {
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
    render() { controls.clear(); insights.render(el,ctx,'goals'); }, ...actions};
  insights.reset();
  ctx.render();

  function click(key) {
    assert.ok(controls.has(key),'Control sin registrar: '+key);
    controls.get(key).fire('click');
  }
  return {
    get html() { return el.innerHTML; },
    showShared(goal,tasks) {
      controls.clear();
      insights.renderSharedGoalHistory(el,goal,tasks,{...ctx,space:{id:'equipo'},canEdit:()=>true});
    },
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
    openRecord(id, recordId) {
      const button = {dataset:{openGoalRecord:recordId}, isConnected:true,
        hasAttribute:name => name==='data-open-goal-record', focus() { this.focused = true; }};
      controls.get('browser='+id).fire('click',{closest:()=>button});
      return button;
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
  assert.doesNotMatch(view.timeline('explicito','revisión'),/Coordinación/);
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
  assert.match(view.html,/1 actividad · 4 registros/);
  const timeline = view.timeline('compartido','mismo título');
  assert.deepEqual([...timeline.matchAll(/data-history-date="([^"]+)"/g)].map(x=>x[1]),['2026-11-26','2026-11-27']);
  assert.deepEqual([...timeline.matchAll(/data-history-record="([^"]+)"/g)].map(x=>x[1]),['dos','antes','uno']);
  assert.match(timeline,/<span>09:00–09:15<\/span><span>10:00–10:30<\/span>/);
  assert.match(timeline,/Comentario completo\.\nSegunda línea &lt;literal&gt; &amp; final\./);
  assert.match(timeline,/Ajuste pendiente/);
  assert.doesNotMatch(timeline,/Sin horario/);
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
  assert.match(view.html,/no tiene actividades registradas/);
  assert.match(view.html,/data-goal-detail="sin-historial"/);
});

function checkHistory(overrides, actions) {
  const state = {...model.empty(),goals:[goal('pruebas')],tasks:overrides.map((change,i)=>
    model.task({id:'r'+i,title:'Conciliación',date:'2023-01-02',goalId:'pruebas',
      segments:[{start:'09:00',end:'10:00'}],...change}))};
  const original = JSON.stringify(state);
  const view = screen(state, actions);
  view.expand('pruebas');
  const timeline = view.timeline('pruebas','conciliación');
  assert.equal(JSON.stringify(state),original);
  return {view,timeline};
}

test('El estado registrado más reciente admite cierres y reaperturas; el check y las fechas futuras son independientes', () => {
  const today = model.today();
  const rows = [
    {date:model.shiftDate(today,1), status:'Pendiente',segments:[]},
    {date:today, status:'Culminado',done:false,segments:[]},
    {date:model.shiftDate(today,-1), status:'En proceso',done:true},
    {date:model.shiftDate(today,-2), status:'Pendiente'},
    {date:today, status:'Pendiente',segments:[]}
  ];
  assert.match(checkHistory(rows).view.html,/data-status="Culminado"/);
  rows[1].status = 'En proceso';
  rows[2].status = 'Culminado';
  assert.match(checkHistory(rows).view.html,/data-status="En proceso"/);
  assert.match(checkHistory([rows[0]]).view.html,/data-status="Programada"/);
});

test('El cierre sin horario actualiza el resumen sin añadir una fecha ni una fila al historial de tramos', () => {
  const {view,timeline} = checkHistory([
    {id:'avance',date:'2023-01-02',status:'En proceso',comment:'Revisamos la primera versión'},
    {id:'cierre',date:'2023-01-03',status:'Culminado',segments:[],comment:'Confirmación final enviada'}
  ]);
  assert.match(view.html,/data-status="Culminado"/);
  assert.match(view.html,/1 actividad · 2 registros/);
  assert.match(view.html,/<time datetime="2023-01-03">/);
  assert.match(timeline,/data-history-record="avance"/);
  assert.match(timeline,/Revisamos la primera versión/);
  assert.doesNotMatch(timeline,/data-history-record="cierre"|2023-01-03|Confirmación final enviada/);
});

test('El pendiente sin horario cuenta como plan aunque coexista con trabajo o sea el último registro de otra jornada', () => {
  const morning = {segments:[{start:'09:00',end:'09:30'}],status:'En proceso'};
  const later = {segments:[{start:'10:00',end:'10:55'}],status:'En proceso'};
  const plan = {segments:[],status:'Pendiente'};
  for (const rows of [[morning,later,plan],[plan,later,morning]]) {
    const {view,timeline} = checkHistory(rows);
    assert.match(view.html,/data-status="En proceso"/);
    assert.match(view.html,/1 actividad · 3 registros/);
    assert.match(view.html,/>1 h 25 min</);
    assert.equal((timeline.match(/data-history-record=/g) || []).length,2);
  }
  const {view} = checkHistory([
    {...later,status:'Culminado'}, {...plan,date:'2023-01-03'}, {...plan,date:'2023-01-04'}
  ]);
  assert.match(view.html,/data-status="Culminado"/);
  assert.match(view.html,/<time datetime="2023-01-04">/);
});

test('Una planificación posterior conserva la fecha del desacuerdo real entre los estados de ejecución', () => {
  const {view} = checkHistory([
    {status:'Culminado',date:'2023-01-17'},
    {status:'En proceso',segments:[],date:'2023-01-17'},
    {status:'Pendiente',segments:[],date:'2023-01-21'}
  ]);
  assert.match(view.html,/data-status="Por confirmar"/);
  assert.match(view.html,/<time datetime="2023-01-21">/);
  const note = view.html.match(/<p class="ji-status-note">([\s\S]*?)<\/p>/)?.[1] || '';
  assert.match(note,/\b17\b/);
  assert.doesNotMatch(note,/\b21\b/);
});

test('Un estado explícito de hoy es vigente antes de su hora, pero un pendiente futuro no anticipa una reapertura ni suma dedicación', t => {
  // En Lima todavía son las 21:30 del día 3; en UTC ya es el día 4.
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-04T02:30:00Z')});
  const today = '2026-12-03', tomorrow = '2026-12-04';
  for (const status of ['Culminado','En proceso']) {
    const rows = [
      {date:today,status,segments:[{start:'22:00',end:'22:30'}]},
      {date:'2026-12-02',status:'Pendiente',segments:[{start:'09:00',end:'09:30'}]},
      {date:today,status:'Pendiente',segments:[{start:'23:00',end:'23:30'}]},
      {date:tomorrow,status:'Culminado',segments:[]}
    ];
    const {view} = checkHistory(rows);
    assert.ok(view.html.includes('data-status="'+status+'"'));
    assert.match(view.rows()[0][2],/>30 min</);
  }
  assert.match(checkHistory([
    {date:today,status:'Pendiente',segments:[{start:'22:00',end:'22:30'}]},
    {date:'2026-12-02',status:'Culminado'}
  ]).view.html,/data-status="Culminado"/);
});

test('Al retomar un registro, su último tramo determina la secuencia de estados; los empates permanecen visibles', () => {
  const first = {status:'Culminado',segments:[{start:'12:00',end:'12:30'},{start:'09:00',end:'09:30'}]};
  const middle = {status:'En proceso',segments:[{start:'10:00',end:'12:00'}]};
  assert.match(checkHistory([first,middle]).view.html,/data-status="Culminado"/);
  assert.match(checkHistory([middle,first]).view.html,/data-status="Culminado"/);
  for (const later of [{segments:[{start:'12:00',end:'12:15'}]},{segments:[{start:'11:00',end:'12:15'}]}]) {
    const history = checkHistory([first,{...later,status:'Pendiente'}]);
    assert.match(history.view.html,/data-status="Por confirmar"/);
    assert.match(history.view.html,/estados distintos/);
    assert.match(checkHistory([first,{...later,status:'Culminado'}]).view.html,/data-status="Culminado"/);
  }
});

test('Un pendiente sin horario conserva su estado y su conteo en el resumen, sin filas ni fechas en el detalle', () => {
  const {view,timeline} = checkHistory([{segments:[],status:'Pendiente',context:'Esperamos las firmas'}]);
  assert.match(view.rows()[0][2],/>0 min</);
  assert.match(view.rows()[0][2],/>1<\/span><span class="ji-mobile-unit"> actividad/);
  assert.match(view.html,/data-status="Pendiente"/);
  assert.match(view.html,/Sin horario/);
  assert.match(timeline,/aún no tiene registros con horario/);
  assert.doesNotMatch(timeline,/Esperamos las firmas|data-history-(record|date|number)|data-open-goal-record/);
  view.open('pruebas');
  assert.match(view.html,/Días con dedicación[\s\S]*?>0</);
});

test('La actividad cerrada conserva las métricas y reserva las anotaciones para el despliegue', () => {
  const {view,timeline} = checkHistory([
    {context:'Conciliación interna',comment:'Recibimos el anexo de Tesorería.'}
  ]);
  assert.doesNotMatch(view.html,/Actividades con horario|Conciliación interna|Recibimos el anexo|ji-activity-peek/);
  assert.doesNotMatch(timeline,/data-handoff|Para retomar|Historial por fecha/);
  assert.match(timeline,/Conciliación interna/);
  assert.match(timeline,/Recibimos el anexo de Tesorería/);
  view.open('pruebas');
  assert.doesNotMatch(view.html,/Actividades con horario|data-handoff|Historial por fecha/);
});

test('La secuencia de filas es continua por actividad y sigue la fecha y primera hora, con un solo número por registro', () => {
  const {timeline} = checkHistory([
    {id:'último',date:'2023-01-04'},
    {id:'intermedio',segments:[{start:'11:00',end:'12:00'}]},
    {id:'primero',segments:[{start:'14:00',end:'15:00'},{start:'07:00',end:'10:00'}]},
    {id:'sin-horario',segments:[]},
    {id:'día-sin-tramos',date:'2023-01-03',segments:[]}
  ]);
  assert.deepEqual([...timeline.matchAll(/data-history-record="([^"]+)">\s*<div class="ji-log-stamp"><span[^>]*data-history-number[^>]*>(\d+)</g)].map(m=>m.slice(1)),
    [['primero','1'],['intermedio','2'],['último','3']]);
  assert.deepEqual([...timeline.matchAll(/<ol start="(\d+)"/g)].map(m=>m[1]),['1','3']);
  assert.deepEqual([...timeline.matchAll(/data-history-date="([^"]+)"/g)].map(m=>m[1]),['2023-01-02','2023-01-04']);
  assert.match(timeline,/<span>07:00–10:00<\/span><span>14:00–15:00<\/span>/);
});

test('El historial resume cada registro con la secuencia y sus horas; los tramos futuros y abiertos no suman dedicación', () => {
  const tomorrow = model.shiftDate(model.today(),1);
  const {view,timeline} = checkHistory([
    {date:'2023-03-20',segments:[{start:'08:00',end:''}],comment:'Se abrió la revisión.',done:true},
    {date:tomorrow,comment:'Documento previsto',segments:[{start:'13:00',end:'16:00'}]}
  ]);
  assert.match(timeline,/08:00–sin cierre/);
  assert.match(timeline,/13:00–16:00/);
  assert.match(timeline,/fa-solid fa-calendar-days/);
  assert.doesNotMatch(timeline,/Estado del registro|Categoría|Hecho|Programado|fa-circle-check|fa-folder|fa-clock/);
  assert.match(timeline,/data-history-number[^>]*>1<\/span>\s*<div class="ji-log-times"[^>]*><span>08:00–sin cierre<\/span>/);
  assert.match(view.rows()[0][2],/>0 min</);
});

test('Abrir registro permite ir a la fila personal y en móvil espera la confirmación sin cerrar la ficha', () => {
  let allowed=true, resume;
  const edited=[];
  const {view} = checkHistory([{id:'sesión',context:'Ver @Ana',comment:'Envío completo.\nSegunda línea <registro>',
    priority:'Alta',origin:'Imprevista',status:'En proceso',done:false,meeting:true,
    mentions:[{field:'context',kind:'person',id:'ana',label:'Ana',start:4,end:8}],
    segments:[{start:'08:00',end:'08:20'},{start:'09:00',end:''}]}],{
      canEdit:()=>allowed, requestLinkEdit:fn=>{resume=fn;}, openActivitySheet:id=>edited.push(id)
    });
  const events = new Map();
  const close = {addEventListener(type,fn){events.set('button:'+type,fn);},focus(){this.focused=true;}};
  const edit = {addEventListener(type,fn){events.set('edit:'+type,fn);}};
  const dialog = {setAttribute(){},showModal(){this.open=true;this.returnValue='';},close(value){this.open=false;this.returnValue=value;events.get('close')();},
    remove(){this.removed=true;},querySelector(selector){return {'[data-close-record]':close,'[data-edit-goal-record]':edit}[selector];},
    addEventListener(type,fn){events.set(type,fn);}};
  const previous = global.document;
  try {
    global.document={createElement(tag){assert.equal(tag,'dialog');return dialog;},body:{appendChild(node){assert.equal(node,dialog);}}};
    const trigger=view.openRecord('pruebas','sesión');
    assert.ok(dialog.open && close.focused);
    for (const name of ['Conciliación','pruebas','Control de gestión','En proceso','Alta','Imprevista','2 de enero',
      '08:20','09:00','Sin cierre','20 min','ID del registro · sesión','aria-checked="false"','Tipo</dt><dd>Reunión',
      'data-mention-kind="person"','Segunda línea &lt;registro&gt;']) assert.ok(dialog.innerHTML.includes(name),name);
    assert.doesNotMatch(dialog.innerHTML,/<(?:form|textarea|input|select)\b|Guardar|contenteditable/i);
    assert.match(dialog.innerHTML,/data-edit-goal-record[^>]*>.*Editar actividades/);
    events.get('button:click')();
    assert.ok(dialog.removed && trigger.focused && !dialog.open);
    assert.deepEqual(edited,[]);
    view.openRecord('pruebas','sesión');
    events.get('edit:click')();
    assert.deepEqual(edited,['sesión']);
    allowed=false;
    view.openRecord('pruebas','sesión');
    events.get('edit:click')();
    assert.ok(dialog.open && typeof resume === 'function');
    resume();
    assert.ok(dialog.open);
    assert.deepEqual(edited,['sesión']);
    allowed=true;
    resume();
    assert.deepEqual(edited,['sesión','sesión']);
    assert.equal(dialog.open,false);
  } finally {
    if (previous) global.document=previous;
    else delete global.document;
  }
});

test('Una cita sobre un formulario muestra la referencia guardada sin navegar ni abrir otro editor', () => {
  const state=fixture();
  const objective=state.goals[0];
  objective.description='Plan aprobado <2026>';
  state.tasks.push(model.task({id:'pausa',kind:'space',title:'Almuerzo',comment:'Comentario registrado',segments:[]}));
  const original=structuredClone(state);
  const boxes=[],messages=[];
  const before=global.document;
  global.document={
    createElement() {
      return {setAttribute(){},showModal(){this.open=true;},addEventListener(){},
        querySelector(){return {addEventListener(){},focus(){}};}};
    },
    body:{appendChild(box){boxes.push(box);}}
  };
  const ctx={state,icon:()=>'',toast:message=>messages.push(message),openActivitySheet:()=>assert.fail('Una cita no edita la jornada')};
  try {
    insights.openCitedDetail({type:'goal',id:objective.id},ctx);
    insights.openCitedDetail({type:'space',id:'pausa'},ctx);
    insights.openCitedDetail({type:'task',id:'eliminada'},ctx);
    assert.equal(boxes.length,2);
    assert.ok(boxes.every(box=>box.open && !/<(?:form|input|select|textarea)\b/i.test(box.innerHTML)));
    assert.ok(boxes.every(box=>!box.innerHTML.includes('data-edit-goal-record')));
    assert.match(boxes[0].innerHTML,/Plan aprobado &lt;2026&gt;/);
    assert.match(boxes[1].innerHTML,/Espacio sin objetivo/);
    assert.match(boxes[1].innerHTML,/Comentario registrado/);
    assert.deepEqual(messages,['El registro ya no está disponible.']);
    assert.deepEqual(state,original);
  } finally {
    if (before) global.document=before;
    else delete global.document;
  }
});

test('Equipo usa el historial de Personal y abre el registro de su autor en modo lectura',t=>{
  const view=screen(fixture()), target=goal('meta');
  const data={goalId:target.id,title:'Conciliación',date:'2023-02-06'};
  const rows=[
    {...data,id:'tarde',status:'Culminado',segments:[{start:'12:00',end:'12:20'}],workspaceAuthor:'DÍAZ, ANA',context:'',comment:'Validado'},
    {...data,id:'temprano',status:'En proceso',segments:[{start:'09:00',end:'09:20'}],workspaceAuthor:'CRUZ, JOSÉ',context:'Cotejar saldos'},
    {...data,id:'sin-horas',status:'Pendiente',segments:[],comment:'Pendiente de programar'}
  ];
  const calls=[];
  const before=globalThis.JWorkgroups;
  globalThis.JWorkgroups={openRecord:(_ctx,team,id)=>calls.push([team,id])};
  t.after(()=>{if(before) globalThis.JWorkgroups=before; else delete globalThis.JWorkgroups;});
  view.showShared(target,rows);
  assert.match(view.html,/class="ji-activity-group"/);
  assert.match(view.html,/3 registros/);
  assert.match(view.html,/data-status="Culminado"/);
  assert.doesNotMatch(view.html,/data-share-goal-history|data-goal-detail/);
  const timeline=view.timeline('meta','conciliación');
  assert.match(timeline,/class="ji-log-evidence"/);
  assert.ok(timeline.indexOf('CRUZ, JOSÉ')<timeline.indexOf('DÍAZ, ANA'));
  assert.match(timeline,/Cotejar saldos/);
  assert.match(timeline,/Sin comentario/);
  assert.match(timeline,/data-wsa-record="tarde"/);
  assert.doesNotMatch(timeline,/data-history-record="sin-horas"|Pendiente de programar/);
  view.openRecord('meta','tarde');
  assert.deepEqual(calls,[['equipo','tarde']]);
});

test('Equipo agrupa como Personal por nombre dentro del objetivo, con estado, tiempos y registros originales',()=>{
  const view=screen(fixture(),{teamSharing:true}), target=goal('mesa');
  const base={goalId:'mesa',title:'Revisión',workspaceAuthor:'DÍAZ, ANA',segments:[],status:'Pendiente'};
  const original={...base,id:'uno',workspaceThread:'origen-a',date:'2023-02-06',context:'Inicio',status:'En proceso',
    segments:[{start:'09:00',end:'09:15'},{start:'11:00',end:'11:30'}]};
  const second={...base,id:'dos',title:' REVISIÓN ',workspaceThread:'origen-b',date:'2023-02-07',
    status:'Culminado',segments:[{start:'12:00',end:'12:20'}],workspaceAuthor:'PÉREZ, SOL',comment:'Entregado'};
  view.showShared(target,[original,second,{...base,id:'tres',date:'2023-02-08'},original,
    {...original,goalId:'otro',id:'otro'},{...original,kind:'space',id:'almuerzo'}]);
  assert.match(view.html,/1 actividad · 3 registros/);
  assert.match(view.html,/1 h 5 min/);
  assert.match(view.html,/data-status="Culminado"/);
  assert.deepEqual([...view.html.matchAll(/data-share-activity="([^"]+)"/g)].map(hit=>hit[1]),['revisión']);
  const timeline=view.timeline('mesa','revisión');
  assert.deepEqual([...timeline.matchAll(/data-history-record="([^"]+)"/g)].map(hit=>hit[1]),['uno','dos']);
  assert.match(timeline,/Inicio/);assert.match(timeline,/Entregado/);assert.match(timeline,/PÉREZ, SOL/);
});

test('un cambio de nombre sigue al hilo real sin arrastrar otra actividad que retuvo el título anterior',()=>{
  const view=screen(fixture(),{teamSharing:true}), target=goal('mesa');
  const base={goalId:'mesa',segments:[],status:'Pendiente',date:'2023-02-06',title:'Borrador'};
  view.showShared(target,[
    {...base,id:'independiente'},{...base,id:'nuevo',workspaceThread:'a',date:'2023-02-07',title:'Entrega'},
    {...base,id:'anterior',workspaceThread:'a'},{...base,id:'continuación',title:'ENTREGA'}
  ]);
  assert.match(view.html,/2 actividades · 4 registros/);
  const rows=[...view.html.matchAll(/data-activity-history="([^"]+)"([\s\S]*?)<\/summary>/g)];
  assert.match(rows.find(row=>row[1]==='entrega')[2],/Registros<\/span><span>3<\/span>/);
  assert.match(rows.find(row=>row[1]==='borrador')[2],/Registros<\/span><span>1<\/span>/);
});
