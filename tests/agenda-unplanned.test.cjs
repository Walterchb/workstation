const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function openAgenda(space,editable=true,overrides={}) {
  const date = '2026-05-11';
  const env = {document:{addEventListener() {}}, Intl, Date};
  env.window = env;
  for (const name of ['model','ui','team-agenda','mentions','activity-detail','agenda']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets',name+'.js'),'utf8'),env);
  }
  env.JTimeline = {track:()=>'', bind() {}};
  let week;
  env.JWeek = {range:()=>({start:date,end:'2026-05-17'}),render:(_,data)=>{week=data;}};
  const handlers = {};
  const panel = {getBoundingClientRect:()=>({top:0}),querySelector:()=>null};
  const view = {dataset:{},addEventListener:(key,fn)=>{handlers[key]=fn;},
    querySelector:s=>s==='.jd-filter-slot' ? {addEventListener() {}} : s==='.jd-activities' ? panel : null};
  const el = {querySelector:s=>s==='.jd-view' ? view : null};
  const entry = (id,extra={})=>({id,title:id,date,kind:'activity',origin:'Imprevista',status:'Pendiente',
    context:'',comment:'',segments:[],goalId:'a',...extra});
  const state = {goals:[{id:'a',title:'Uno'},{id:'b',title:'Dos'}],tasks:[
    entry('con-hora',{segments:[{start:'09:00',end:'09:15'},{start:'11:00',end:'11:30'}]}),
    entry('sin-hora',{goalId:'b',status:'En proceso',done:true}),entry('tarea-planificada',{origin:'Planificada',status:'Culminado'}),
    entry('almuerzo',{kind:'space',goalId:''}),entry('dia-siguiente',{date:'2026-05-12'})
  ],...overrides};
  const ctx = {date,state,space,canEdit:()=>editable,user:{id:'uno'},icon:()=>'',render:()=>env.JAgenda.render(el,{...ctx})};
  ctx.render();
  const modeHost = {querySelector:()=>({}),querySelectorAll:()=>[]};
  env.JAgenda.renderModes(modeHost,ctx);
  return {
    detail(id,segment=0) {
      const close={focus(){}};
      const dialog={setAttribute(){},addEventListener(){},contains:()=>false,showModal(){},
        querySelector:key=>key==='[data-from-week]'?null:close};
      env.document.createElement=()=>dialog;
      env.document.body={append(){}};
      const button={matches:s=>s==='[data-jd-detail]',dataset:{id,segment:String(segment),place:'list'}};
      handlers.click({target:{closest:()=>button}});
      return dialog.innerHTML;
    },
    html:()=>el.innerHTML,
    ids:()=>Array.from(el.innerHTML.matchAll(/data-jd-detail data-id="([^"]+)"/g),m=>m[1]),
    toggle:()=>handlers.click({target:{closest:()=>({matches:s=>s==='[data-jd-unplanned]'})}}),
    filter:(name,value)=>handlers.change({target:{value,matches:s=>s==='[data-jd-'+name+'-filter]'}}),
    clear:()=>handlers.click({target:{closest:()=>({matches:s=>s==='[data-jd-clear-filters]'})}}),
    mode:jdMode=>modeHost.onclick({target:{closest:()=>({dataset:{jdMode},focus() {}})}}),
    account:()=>{ctx.user={id:'dos'};ctx.render();},week:()=>week
  };
}

test('Imprevistas filtra filas sin hora y tramos en Horario y Lista sin duplicar el contador',()=>{
  const a=openAgenda();
  assert.match(a.html(),/data-jd-unplanned aria-pressed="false"/);
  a.toggle();
  assert.match(a.html(),/data-jd-unplanned aria-pressed="true"/);
  assert.deepEqual(a.ids(),['con-hora','con-hora','sin-hora']);
  assert.match(a.html(),/>2 de 4 registros</);
  assert.match(a.html(),/>2 tramos</);
  assert.match(a.html(),/>1 sin horario</);
  assert.doesNotMatch(a.html(),/class="jd-hatch-key"/);
  a.mode('list');
  assert.deepEqual(a.ids(),['con-hora','con-hora','sin-hora']);
  a.filter('status','En proceso'); a.filter('goal','b');
  assert.deepEqual(a.ids(),['sin-hora']);
  assert.match(a.html(),/>1 de 4 registros</);
  a.filter('goal','a');
  assert.deepEqual(a.ids(),[]);
  assert.match(a.html(),/Ninguna actividad coincide/);
  a.clear();
  assert.match(a.html(),/data-jd-unplanned aria-pressed="false"/);
  assert.deepEqual(a.ids(),['con-hora','con-hora','sin-hora','tarea-planificada','almuerzo']);
});

test('Semana comparte el filtro Imprevistas, combina objetivo y estado, y lo limpia al cambiar de cuenta',()=>{
  const a=openAgenda();
  a.toggle(); a.mode('week');
  assert.match(a.html(),/data-jd-unplanned aria-pressed="true"/);
  assert.equal(a.week().filtered,true);
  assert.deepEqual(Array.from(a.week().visibleWeekTasks,row=>row.id),['con-hora','sin-hora','dia-siguiente']);
  a.filter('goal','b'); a.filter('status','En proceso');
  assert.deepEqual(Array.from(a.week().visibleWeekTasks,row=>row.id),['sin-hora']);
  a.clear();
  assert.equal(a.week().filtered,false);
  assert.equal(a.week().visibleWeekTasks.length,5);
  a.toggle();
  a.mode('calendar');
  assert.match(a.html(),/data-jd-unplanned aria-pressed="true"/);
  a.toggle();
  assert.match(a.html(),/class="jd-hatch-key"/);
  a.toggle(); a.account();
  assert.match(a.html(),/data-jd-unplanned aria-pressed="false"/);
  assert.equal(a.ids().length,5);
});


test('La agenda de equipo ofrece filtros y abre detalles sin ningún control de escritura',()=>{
  const group=openAgenda({id:'mesa'});
  for (const mode of ['calendar','list','week']) {
    group.mode(mode);
    assert.doesNotMatch(group.html(),/data-edit-day|data-jd-field=/);
    assert.match(group.html(),/data-jd-unplanned/);
    if (mode!=='week') assert.match(group.html(),/data-jd-detail/);
  }
  const personal=openAgenda({id:''});
  personal.mode('list');
  assert.match(personal.html(),/data-edit-day/);
  assert.match(personal.html(),/data-jd-field="status"/);
});

test('Lista de equipo conserva los tres distintivos de estado y el check Hecho accesible y estático',()=>{
  const team=openAgenda({id:'mesa'});
  team.mode('list');
  assert.match(team.html(),/<span class="jd-status-readonly" data-status="Pendiente">Pendiente<\/span>/);
  assert.match(team.html(),/<span class="jd-status-readonly" data-status="En proceso">En proceso<\/span>/);
  assert.match(team.html(),/<span class="jd-status-readonly" data-status="Culminado">Culminado<\/span>/);
  assert.match(team.html(),/role="checkbox" aria-readonly="true" aria-checked="true" aria-label="Hecho: sin-hora"/);
  assert.match(team.html(),/role="checkbox" aria-readonly="true" aria-checked="false" aria-label="Hecho: con-hora, tramo 1"/);
  assert.doesNotMatch(team.html(),/data-jd-field=/);
  const personal=openAgenda({id:''});
  personal.mode('list');
  assert.match(personal.html(),/<select class="jd-status-input" data-jd-field="status"/);
  assert.match(personal.html(),/<input type="checkbox" data-jd-field="done"[^>]*aria-label="Hecho: sin-hora" checked/);
});


test('la ficha personal muestra el tramo elegido, los demás tramos, el total y los controles según el permiso',()=>{
  const personal=openAgenda();
  personal.mode('list');
  const html=personal.detail('con-hora',2);
  assert.match(html,/<tr aria-current="true"><td>11:00<small[^>]*>Tramo 2 de 2/);
  assert.match(html,/Total de tramos con cierre<\/th><td>45 min/);
  assert.match(html,/class="wg-record-evidence"/);
  assert.match(html,/data-jd-field="status" data-id="con-hora" data-segment="2" data-place="detail"/);
  assert.match(html,/data-jd-field="done"/);
  assert.match(html,/data-edit-this/);
  assert.doesNotMatch(html,/<(?:select|input|button)[^>]* disabled/);
  const read=openAgenda(undefined,false);
  const locked=read.detail('sin-hora');
  assert.match(locked,/Sin horario/);
  assert.match(locked,/<select[^>]*data-jd-field="status"[^>]*disabled/);
  assert.match(locked,/<input[^>]*data-jd-field="done"[^>]*disabled/);
  assert.match(locked,/<button[^>]*data-edit-this disabled/);
  assert.doesNotMatch(locked,/Tramos registrados/);
});

test('Horario y Lista distinguen vacaciones sin tareas y conservan registros y dedicación si los hay',()=>{
  const vacations=[{id:'descanso',from:'2026-05-09',to:'2026-05-11'}];
  const empty=openAgenda(undefined,true,{tasks:[],vacations});
  const occupied=openAgenda(undefined,true,{vacations});
  const group=openAgenda({id:'mesa'},true,{tasks:[],vacations});
  for (const mode of ['calendar','list']) {
    empty.mode(mode);occupied.mode(mode);group.mode(mode);
    assert.match(empty.html(),/data-jd-vacation[^>]*><strong>Vacaciones/);
    assert.match(empty.html(),/9.*may.*2026 – 11.*may.*2026/);
    assert.match(empty.html(),/>0 registros</);
    assert.doesNotMatch(empty.html(),/Aún no hay|Inicio de jornada|data-jd-scale|Cumplimiento del plan/);
    assert.match(empty.html(),/data-edit-day/);
    assert.match(occupied.html(),/>Vacaciones</);
    assert.match(occupied.html(),/>45 min</);
    assert.match(occupied.html(),/>4 registros</);
    assert.doesNotMatch(group.html(),/Vacaciones|data-jd-vacation/);
  }
});

test('Un medio día libre mantiene la jornada visible y una licencia completa identifica el período',()=>{
  const date='2026-05-11', withType=(kind,slot)=>openAgenda(undefined,true,{tasks:[],vacations:[{id:'libre',kind,slot,from:date,to:date}]});
  const half=withType('half','pm'), leave=withType('leave');
  assert.match(half.html(),/Medio día libre · tarde/);
  assert.match(half.html(),/class="jd-overview"/);
  assert.match(leave.html(),/data-jd-vacation[^>]*><strong>Licencia/);
  assert.doesNotMatch(leave.html(),/class="jd-overview"/);
});
