'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'../assets/collaboration.js'),'utf8');

function client(request) {
  let owner='ana';
  const events=[];
  const window={JModel:{id:randomUUID},JStore:{activeOwner:()=>owner,teamsRequest:request,spaceRequest:request},dispatchEvent:event=>events.push(event)};
  vm.runInNewContext(source,{window,CustomEvent:class {constructor(type,{detail}) {Object.assign(this,{type,detail});}}});
  return {app:window.JCollab,events,login:id=>{owner=id;window.JCollab.reset();}};
}
const index = userId => ({userId,teams:[],invitations:[]});

test('Comparte lecturas del catálogo y permite revalidar inmediatamente',async()=>{
  let calls=0;
  const {app}=client(async()=>{calls++;return index('ana');});
  const pair=await Promise.all([app.loadIndex(),app.loadIndex()]);
  assert.equal(calls,1);
  assert.equal(pair[0].userId,'ana');
  await app.loadIndex();
  assert.equal(calls,1);
  await app.loadIndex({refresh:true});
  assert.equal(calls,2);
});

test('Descarta una lectura tardía al cambiar de cuenta',async()=>{
  let done;
  const {app,login}=client(()=>new Promise(resolve=>{done=resolve;}));
  const stale=app.loadIndex();
  login('luis'); done(index('ana'));
  await assert.rejects(stale);
});

test('Tras una respuesta perdida, reintentar una actualización firmada reutiliza su operación',async()=>{
  const calls=[];
  const {app,events}=client(async(action,args)=>{
    calls.push(args.operationId);
    if (calls.length===1) throw Object.assign(new Error('sin conexión'),{code:'NETWORK'});
    return {id:'comentario'};
  });
  const args={teamId:'tesoreria',recordId:'registro',text:'Recibimos el borrador.'};
  await assert.rejects(app.run('comment',args));
  await app.run('comment',args);
  assert.equal(calls[0],calls[1]);
  assert.equal(events.length,1);
  assert.equal(events[0].type,'workance:teams-changed');
  assert.ok(!JSON.stringify(events[0].detail).includes(args.text));
});

test('Una mutación invalida la lectura abierta sin mostrar el equipo anterior',async()=>{
  let finish,n=0;
  const {app}=client(async(action)=>{
    if(action==='leave') return {ok:true};
    if (++n===1) return new Promise(resolve=>{finish=resolve;});
    return index('ana');
  });
  const initial=app.loadIndex();
  await app.run('leave',{teamId:'anterior'});
  finish({...index('ana'),teams:[{id:'anterior'}]});
  assert.equal((await initial).teams.length,0);
  assert.equal(n,2);
});


test('Reutiliza la vista del mismo filtro sólo después de autorización y comprobación de revisión',async()=>{
  let seen=[],removed=false;
  const {app}=client(async(action,args)=>{
    seen.push([action,args.from,args.ifRevision]);
    if (removed) throw Object.assign(new Error('Sin acceso'),{code:'ACCESS'});
    return args.ifRevision===7 ? {id:'t',revision:7,unchanged:true} :
      {id:'t',name:'Tesorería',role:'member',revision:7,members:[],goals:[],records:[{id:args.from}]};
  });
  const args={from:'2026-12-01',to:'2026-12-04'};
  const initial=await app.readView('t','agenda',args);
  assert.equal(await app.readView('t','agenda',args),initial);
  const other=await app.readView('t','agenda',{...args,from:'2026-11-01'});
  assert.notEqual(other,initial);
  removed=true;
  await assert.rejects(app.readView('t','agenda',args),/Sin acceso/);
  assert.deepEqual(seen.map(([,from,rev])=>[from,rev]),[['2026-12-01',undefined],['2026-12-01',7],['2026-11-01',undefined],['2026-12-01',7]]);
});
