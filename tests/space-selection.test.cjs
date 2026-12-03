'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/spaces.js'),'utf8');

function load(read,overrides={}) {
  let lost, stopCount=0; const events=[], names=[];
  const node={textContent:'',innerHTML:'',hidden:false,setAttribute(){},focus(){},replaceChildren(){},querySelector:()=>null,contains:()=>false};
  const doc={addEventListener(){},querySelector:()=>null};
  const root={querySelector:()=>node};
  const window={dispatchEvent:e=>events.push(e),JUI:{icon:()=>'',esc:x=>x},JCollab:{
    readView:read,watchRevision:(_id,_changed,onLost)=>{lost=onLost;return ()=>stopCount++;},...overrides
  }};
  vm.runInNewContext(source,{window,document:doc,CustomEvent:class{constructor(type,{detail}) {Object.assign(this,{type,detail});}}});
  const w=window.JSpaces;
  w.reset('ana');
  w.mount(root,{canSwitch:()=>true,notify(){},onSelect:()=>names.push(w.current().name)});
  return {w,events,names,lost:err=>lost(err),stopped:()=>stopCount};
}
test('El espacio se valida con una lectura liviana y la revocación lo reemplaza por Personal',async()=>{
  const log=[]; const f=load(async (id,action)=>{log.push(action);return {id,name:'Finanzas',role:'member',revision:1};});
  await f.w.select('f');
  assert.deepEqual(log,['revision']);assert.equal(f.w.current().name,'Finanzas');
  f.lost({status:403});
  assert.deepEqual(f.names,['Finanzas','Personal']);assert.equal(f.w.current().id,'');assert.equal(f.stopped(),1);
});
test('Una respuesta atrasada de selección nunca reemplaza una selección posterior',async()=>{
  let complete;
  const f=load(async(id)=>id==='a'?new Promise(resolve=>{complete=resolve;}):{id,name:'B',revision:2});
  const a=f.w.select('a');await f.w.select('b');complete({id:'a',name:'A'});await a;
  assert.equal(f.w.current().id,'b');assert.deepEqual(f.names,['B']);
});
test('Una sesión nueva descarta las respuestas pendientes de la cuenta anterior',async()=>{
  let complete; const f=load(()=>new Promise(resolve=>{complete=resolve;}));
  const flight=f.w.select('a');f.w.reset('luis');complete({id:'a',name:'A'});await flight;
  assert.equal(f.w.current().id,'');assert.equal(f.events.length,0);
});
test('Si se deniega acceso al nuevo espacio, se conserva el espacio activo',async()=>{
  const f=load(async id=>{if(id==='extra')throw Error('Sin acceso');return {id,name:'Equipo',revision:1};});
  await f.w.select('f');await f.w.select('extra');assert.equal(f.w.current().id,'f');assert.equal(f.stopped(),0);
});

test('abrir un selector reciente no espera a la red y entrar aún verifica la membresía',async()=>{
  const calls=[];
  const f=load(async(id,action)=>{calls.push(action);throw new Error('Ya no es integrante');},{
    peekCatalog:()=>({teams:[{id:'f',name:'Finanzas',role:'member',revision:2}]}),
    loadCatalog:()=>{throw Error('El menú ya tiene el catálogo vigente');}
  });
  await f.w.openMenu();
  assert.deepEqual(calls,[]);
  await f.w.select('f');
  assert.deepEqual(calls,['revision']);assert.equal(f.w.current().id,'');
});

test('la membresía recién recibida del servidor evita una segunda consulta en el mismo menú',async()=>{
  let snapshot=null;
  const calls=[];
  const row={id:'f',name:'Finanzas',role:'member',revision:2};
  const f=load(async(id,action)=>{calls.push(action);return row;},{
    peekCatalog:()=>snapshot,
    loadCatalog:async options=>{assert.equal(options.refresh,true);calls.push('catalog');return snapshot={teams:[row]};}
  });
  await f.w.openMenu();await f.w.select('f');
  assert.deepEqual(calls,['catalog']);assert.equal(f.w.current().id,'f');
  await f.w.select('');await f.w.openMenu();await f.w.select('f');
  assert.deepEqual(calls,['catalog','revision']);
});
