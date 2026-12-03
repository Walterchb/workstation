'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function later(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}

function setup() {
  const h={owner:'ana',teams:[{id:'alpha',name:'Tesorería',revision:1},{id:'beta',name:'Workance',revision:1}],calls:[],opened:[],listeners:{},delays:{},draws:[]};
  const view={querySelector:()=>({})},stage={isConnected:true,querySelector:()=>view,querySelectorAll:()=>[],contains:()=>false};
  const dom={addEventListener(){},activeElement:null,body:{},querySelectorAll:()=>[]};
  const env={Intl,Date,document:dom,setInterval:()=>1,clearInterval(){},Event,addEventListener:(type,fn)=>{h.listeners[type]=fn;},dispatchEvent(){}};
  env.window=env;
  function seed(team) {
    return {id:team,revision:h.teams.find(row=>row.id===team)?.revision || 1,
      categories:[{id:'seguimiento',name:'Seguimiento',color:team==='alpha'?'#775588':'#118877'}],
      events:[{id:'same-id',calendarId:'team',categoryId:'seguimiento',title:team+' reunión',
        startDate:'2026-12-02',endDate:'2026-12-02',startTime:'10:00',endTime:'11:00',kind:'meeting',allDay:false}]};
  }
  h.seed=seed;
  env.JStore={activeOwner:()=>h.owner,calendarSpaceRequest:(action,args)=>{
    h.calls.push({action,...args});
    if(h.delays[args.teamId])return h.delays[args.teamId].promise;
    return Promise.resolve(seed(args.teamId));
  }};
  env.JCollab={loadCatalog:async()=>({userId:h.owner,teams:h.teams.map(t=>({...t}))})};
  env.JSpaceOrganizer={openEvent:(id,ctx)=>h.opened.push({id,ctx})};
  for(const file of ['model','ui','calendar-model','work-calendar','personal-calendar']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/'+file+'.js'),'utf8'),env);
  }
  env.JCalendarWeek={days:()=>['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06'],
    render:(_,data)=>h.draws.push(data),disconnect(){},shift:()=>''};
  env.JCalendarDay={render:(_,data)=>h.draws.push(data)};
  const state=env.JModel.empty();
  state.calendars=[{id:'mine',name:'Workance',color:'#000000'}];
  state.events=[{id:'same-id',calendarId:'mine',categoryId:'seguimiento',title:'personal',startDate:'2026-12-02',endDate:'2026-12-02',
    kind:'event',allDay:true,startTime:'',endTime:''}];
  state.eventCategories=[{id:'seguimiento',name:'Seguimiento',color:'#885544'}];
  const ctx={user:{id:h.owner},space:{id:''},date:'2026-12-02',state,isCurrentSpace:()=>true,isCurrentPage:()=>true,
    canEdit:()=>true,render:()=>env.JPersonalCalendar.render(stage,ctx)};
  function click(attr,value) {
    const button={hasAttribute:k=>k===attr,dataset:{wcTeamWeek:value,wcMode:value}};
    view.onclick({target:{closest:k=>k==='button'?button:null}});
  }
  function selectTeam(id,checked) {
    view.onchange({target:{checked,dataset:{wcTeam:id},hasAttribute:k=>k==='data-wc-team'}});
  }
  return {...{ctx,stage,env,click,selectTeam},h};
}

test('Mis calendarios ofrece cada equipo incluso en Mes y solo carga eventos de los equipos activados, conservando la identidad y los datos privados',async()=>{
  const {ctx,stage,env,click,selectTeam,h}=setup();
  const before=JSON.stringify(ctx.state);
  ctx.render();await tick();
  assert.match(stage.innerHTML,/data-wc-team-week="alpha"/);
  assert.match(stage.innerHTML,/data-wc-team-week="beta"/);
  assert.doesNotMatch(stage.innerHTML,/alpha reunión/);
  assert.equal(h.calls.length,0);
  click('data-wc-team-week','alpha');await tick();
  assert.deepEqual(h.calls.map(c=>c.teamId),['alpha']);
  assert.match(stage.innerHTML,/data-wc-team="alpha" checked/);
  assert.match(stage.innerHTML,/data-wc-team="beta"><span>/);
  selectTeam('beta',true);await tick();
  const draw=h.draws.at(-1);
  assert.deepEqual(Array.from(draw.events,e=>e.title).sort(),['alpha reunión','beta reunión','personal']);
  assert.equal(new Set(draw.events.map(e=>e.id)).size,3);
  const event=draw.events.find(e=>e.title==='alpha reunión');
  assert.equal(env.JCalendarModel.eventColor(draw.state,event),'#775588');
  draw.onEdit(event,{});
  assert.equal(h.opened[0].id,'same-id');assert.equal(h.opened[0].ctx.space.id,'alpha');
  assert.equal(h.opened[0].ctx.isCurrentPage(),true);
  click('data-wc-mode','day');await tick();
  assert.equal(h.calls.length,2,'a day inside the loaded week reuses the team range');
  assert.equal(h.draws.at(-1).events.length,3);
  selectTeam('alpha',false);
  assert.equal(h.opened[0].ctx.isCurrentPage(),false);
  assert.equal(h.draws.at(-1).events.length,2);
  click('data-wc-mode','month');
  assert.doesNotMatch(stage.innerHTML,/beta reunión/);
  assert.equal(JSON.stringify(ctx.state),before);
});

test('una baja elimina el calendario, sus datos y una respuesta tardía, y otra cuenta comienza sin equipos seleccionados',async()=>{
  const {ctx,stage,env,click,selectTeam,h}=setup();
  ctx.render();await tick();click('data-wc-team-week','alpha');await tick();
  const delayed=later();h.delays.beta=delayed;selectTeam('beta',true);
  h.teams=[];h.listeners.focus();await tick();
  assert.doesNotMatch(stage.innerHTML,/data-wc-team="(?:alpha|beta)"/);
  assert.deepEqual(Array.from(h.draws.at(-1).events,e=>e.title),['personal']);
  delayed.resolve(h.seed('beta'));await tick();
  assert.deepEqual(Array.from(env.JPersonalCalendar.visibleEvents(ctx.state,'2026-12-02','2026-12-02'),e=>e.title),['personal']);
  h.teams=[{id:'alpha',name:'Área de la otra cuenta',revision:15}];h.owner='bea';ctx.user={id:h.owner};ctx.render();await tick();
  click('data-wc-mode','week');await tick();
  assert.match(stage.innerHTML,/data-wc-team="alpha"><span>/);
  assert.equal(h.calls.length,2);
});

test('al cambiar la revisión, vuelve a leer únicamente los equipos visibles y retira los eventos eliminados',async()=>{
  const {ctx,click,h}=setup();
  ctx.render();await tick();click('data-wc-team-week','alpha');await tick();
  h.listeners.focus();await tick();assert.equal(h.calls.length,1);
  h.delays.alpha=later();h.teams[0].revision++;h.listeners.focus();await tick();
  assert.equal(h.calls.length,2);
  const result=h.seed('alpha');result.events=[];h.delays.alpha.resolve(result);await tick();
  assert.deepEqual(Array.from(h.draws.at(-1).events,e=>e.title),['personal']);
});
