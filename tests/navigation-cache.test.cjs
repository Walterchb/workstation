'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../assets/collaboration.js'),'utf8');
const display={preferCache:true};
const week={from:'2026-12-07',to:'2026-12-13'};
const day={from:'2026-12-08',to:'2026-12-08'};

function session() {
  let clock=100000,user='ana';
  let next=null;
  const calls=[], revisions={a:1,b:1}, allowed=new Set(['a','b']);
  const view=(id,rev)=>({id,revision:rev,role:'member',name:id,goals:[],members:[],
    records:[{id:'other',data:{date:'2026-12-07'}},{id:'day',data:{date:'2026-12-08'}}]});
  function request(action,args) {
    const team=args.teamId;
    calls.push({action,args});
    if(next) {const fn=next;next=null;return fn(action,args);}
    if(action==='catalog') return Promise.resolve({userId:user,invitations:[],teams:[...allowed].map(id=>({id,revision:revisions[id]}))});
    if (!allowed.has(team)) return Promise.reject(Object.assign(Error('Acceso revocado'),{code:'ACCESS',status:403}));
    const data=view(team,revisions[team]);
    if (action==='range') return Promise.resolve({id:team,revision:data.revision,categories:[],events:[
      {id:'ends-before',startDate:'2026-12-06',endDate:'2026-12-07'},
      {id:'ongoing',startDate:'2026-12-06',endDate:'2026-12-10'},
      {id:'starts-after',startDate:'2026-12-09',endDate:'2026-12-10'}]});
    if (action==='revision') return Promise.resolve({id:team,revision:data.revision});
    return Promise.resolve(args.ifRevision===data.revision?{id:team,revision:data.revision,unchanged:true}:data);
  }
  class Evt extends Event {constructor(name,{detail}) {super(name);this.detail=detail;}}
  const document=Object.assign(new EventTarget(),{hidden:false});
  const window=Object.assign(new EventTarget(),{JModel:{id:()=>1},JStore:{
    activeOwner:()=>user,teamsRequest:request,spaceRequest:request,calendarSpaceRequest:request}});
  vm.runInNewContext(source,{window,document,CustomEvent:Evt,Date:{now:()=>clock},setInterval:()=>1,clearInterval(){}});
  return {api:window.JCollab,window,document,calls,revisions,allowed,view,
    delay(fn){next=fn;},advance(){clock+=20000;},login(name){user=name;window.JCollab.reset();}};
}

test('Navegar por un espacio validado reutiliza la revisión y limita los datos al período',async()=>{
  const {api,calls}=session();
  const stop=api.watchRevision('a',()=>{},()=>{},1);
  const agenda=await api.readView('a','agenda',week,display);
  assert.equal(await api.readView('a','agenda',week,display),agenda);
  assert.deepEqual((await api.readView('a','agenda',day,display)).records.map(r=>r.id),['day']);
  await api.readView('a','agenda',{...day,memberId:'m'},display);
  const calendar=await api.readCalendarRange('a',week,display);
  assert.equal(await api.readCalendarRange('a',week,display),calendar);
  assert.deepEqual((await api.readCalendarRange('a',day,display)).events.map(e=>e.id),['ongoing']);
  assert.equal(calls.length,3);
  await api.readView('a','agenda',week); // editor y detalles siempre contrastan con el servidor.
  assert.equal(calls.length,4);
  stop();
  await api.readView('a','agenda',week,display);
  assert.equal(calls.length,5);
  assert.equal(calls.at(-1).args.ifRevision,undefined);
});

test('Dos lectores comparten la consulta; una revisión superior observada invalida los otros módulos',async()=>{
  const s=session(), changed=[];
  s.api.watchRevision('a',rev=>changed.push(rev),()=>{},1);
  const [first,second]=await Promise.all([s.api.readView('a','notes',{},display),s.api.readView('a','notes',{},display)]);
  assert.equal(first,second);assert.equal(s.calls.length,1);
  s.revisions.a=2;
  await s.api.loadCatalog();
  assert.deepEqual(changed,[2]);
  assert.equal((await s.api.readView('a','notes',{},display)).revision,2);
  assert.equal(s.calls.length,3);
  assert.equal(s.api.peekCatalog().teams[0].revision,2);
  s.revisions.a=3;
  await s.api.readView('a','revision');
  assert.equal(s.api.peekCatalog(),null);
  assert.deepEqual(changed,[2,3]);
});

test('El calendario comprueba la revisión cuando vence y conserva los rangos vigentes',async()=>{
  const s=session();
  s.api.watchRevision('a',null,null,1);
  await s.api.readCalendarRange('a',week,display);s.advance();
  await s.api.readCalendarRange('a',day,display);
  assert.deepEqual(s.calls.map(c=>c.action),['range','revision']);
  s.advance();s.revisions.a=2;
  const calendar=await s.api.readCalendarRange('a',week,display);
  assert.equal(calendar.revision,2);
  assert.deepEqual(s.calls.map(c=>c.action),['range','revision','revision','range']);
});

test('Al recuperar el foco se invalida el permiso local; revocar acceso borra la caché y detiene observadores',async()=>{
  const s=session(), lost=[];
  s.api.watchRevision('a',null,e=>lost.push(e.code),1);
  await s.api.readView('a','agenda',week,display);s.allowed.delete('a');
  s.window.dispatchEvent(new Event('focus'));
  await assert.rejects(s.api.readView('a','agenda',week,display));
  assert.deepEqual(lost,['ACCESS']);
  await assert.rejects(s.api.readView('a','agenda',week,display),/Acceso revocado/);
  assert.equal(s.calls.at(-1).args.ifRevision,undefined);
});

test('Una respuesta lenta nunca revierte la revisión del equipo ni rellena datos al cambiar de espacio o cuenta',async()=>{
  const s=session();
  const stop=s.api.watchRevision('a',null,null,1);
  let done;
  s.delay(()=>new Promise(resolve=>{done=resolve;}));
  const slow=s.api.readView('a','notes',{},display);
  s.revisions.a=2;await s.api.readView('a','revision');
  done(s.view('a',1));
  assert.equal((await slow).revision,2);
  s.delay(()=>new Promise(resolve=>{done=resolve;}));
  const leaving=s.api.readCalendarRange('a',week,display);
  stop();s.api.watchRevision('b',null,null,1);
  done({id:'a',revision:2,categories:[],events:[]});
  await assert.rejects(leaving,/espacio/);
  const oldOwner=s.api.readView('b','notes',{},display);
  s.login('beatriz');
  await assert.rejects(oldOwner);
  s.api.watchRevision('b',null,null,1);
  await s.api.readView('b','notes',{},display);
  assert.equal(s.calls.at(-1).args.ifRevision,undefined);
});

test('Una escritura confirmada invalida notas y eventos aunque el cliente todavía vea la misma revisión',async()=>{
  const s=session();s.api.watchRevision('a',null,null,1);
  await s.api.readView('a','notes',{},display);await s.api.readCalendarRange('a',week,display);
  s.api.invalidateTeam('a');
  await s.api.readView('a','notes',{},display);await s.api.readCalendarRange('a',week,display);
  assert.equal(s.calls.filter(c=>c.action==='range').length,2);
  assert.equal(s.calls.filter(c=>c.action==='notes').length,2);
});

test('Cambiar de cuenta o caducar la sesión antes de entregar el resultado impide usar el dato local',async()=>{
  const s=session();
  s.api.watchRevision('a',null,null,1);
  await s.api.readView('a','notes',{},display);
  const warm=s.api.readView('a','notes',{},display);
  s.login('beatriz');
  await assert.rejects(warm);
  const failures=[];
  s.api.watchRevision('a',null,e=>failures.push(e.code),1);
  await s.api.readView('a','notes',{},display);
  s.delay(async()=>{throw Object.assign(Error('Sesión vencida'),{code:'AUTH',status:401});});
  await assert.rejects(s.api.loadCatalog({refresh:true}),/Sesión vencida/);
  assert.deepEqual(failures,['AUTH']);
  assert.equal(s.api.peekCatalog(),null);
});

test('Una validación anterior al cambio de foco no retrasa la detección de una baja',async()=>{
  const s=session(), events=[];
  s.api.watchRevision('a',null,e=>events.push(e.code),1);
  await s.api.readView('a','notes',{},display);
  let resolve;
  s.delay(()=>new Promise(done=>{resolve=done;}));
  const old=s.api.readView('a','revision');
  s.allowed.delete('a');s.window.dispatchEvent(new Event('focus'));
  resolve(s.view('a',1));await old;
  await new Promise(done=>setImmediate(done));
  assert.deepEqual(events,['ACCESS']);
  assert.equal(s.calls.filter(c=>c.action==='revision').length,2);
});
