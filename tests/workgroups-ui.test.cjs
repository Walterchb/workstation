'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
require('../assets/ui');require('../assets/model');require('../assets/team-model');require('../assets/workgroups');

const noop=()=>{};
global.document={addEventListener:noop,removeEventListener:noop};
window.addEventListener=noop; window.removeEventListener=noop;
const nativeSetInterval=global.setInterval;
global.setInterval=(fn,ms)=>{const timer=nativeSetInterval(fn,ms);timer.unref();return timer;};

function mount(getRole='member',edit=true) {
  const handlers={};
  const host={isConnected:true,dataset:{},innerHTML:'',setAttribute:noop,removeAttribute:noop,addEventListener:(name,fn)=>{handlers[name]=fn;}};
  const stage={querySelector:()=>stage.innerHTML?host:null,innerHTML:''};
  const team={id:'team1',name:'Mercado & Tasas',role:getRole,members:[{id:'owner',name:'Administradora',role:'admin'},{id:'me',name:'Analista A',role:'member'}],
    goals:[{id:'g',title:'Bono & 2'}],invitations:[],records:[
      {id:'r',sourceId:'private-row',kind:'activity',authorId:'me',authorName:'Analista A',data:{title:'Registrar <avance>',date:'2026-12-02',status:'En proceso',segments:[{start:'09:00',end:'10:00'}]},goalId:'g',version:1},
      {id:'n',sourceId:'private-note',kind:'note',authorId:'owner',authorName:'Administradora',data:{title:'Pendiente de firma',lane:'waiting'},version:3}
    ]};
  const index={teams:[{id:'team1',name:team.name,role:getRole}],invitations:[{id:'new',teamId:'team2',teamName:'Operaciones',role:'member'}],userId:'me'};
  const calls=[];
  window.JCollab={loadIndex:async()=>index,loadTeam:async()=>team,run:async (action,args)=>{calls.push([action,args]);}};
  const ctx={user:{id:'me'},canEdit:()=>edit,toast:noop,navigate:noop};
  const click=(action,value)=>handlers.click({target:{closest:()=>({dataset:{wgAction:action},value})}});
  const change=(dataset,value)=>handlers.change({target:{dataset,value}});
  return {stage,host,team,index,calls,click,change,ctx};
}

test('el correo del contacto es opcional, válido y editable sin cambiar su identidad',()=>{
  const s=JModel.empty(),area=JTeamModel.save(s,'area',null,{name:'Finanzas'});
  const id=JTeamModel.save(s,'person',null,{areaId:area,name:'Ana',email:' Ana@Ejemplo.com '});
  assert.equal(JTeamModel.resolve(s,'person',id).email,'ana@ejemplo.com');
  assert.throws(()=>JTeamModel.save(s,'person',id,{areaId:area,name:'Ana',email:'no valido'}));
  assert.equal(JTeamModel.resolve(s,'person',id).email,'ana@ejemplo.com');
  JTeamModel.save(s,'person',id,{areaId:area,name:'Ana',email:''});
  assert.equal(JTeamModel.resolve(s,'person',id).email,undefined);
});

test('mis equipos abre los aportes compartidos y un cambio del equipo llama al RPC con la versión de la tarjeta',async()=>{
  const a=mount();
  await JWorkgroups.render(a.stage,a.ctx);
  assert.match(a.host.innerHTML,/invitaciones recibidas/i);
  assert.match(a.host.innerHTML,/Mercado &amp; Tasas/);
  await a.click('team','team1');
  assert.match(a.host.innerHTML,/Registrar &lt;avance&gt;/);
  assert.doesNotMatch(a.host.innerHTML,/private-row/);
  await a.click('tab','members');
  assert.doesNotMatch(a.host.innerHTML,/data-wg-action="(?:role|remove|invite)"/);
  await a.click('tab','notes');
  assert.match(a.host.innerHTML,/Pendiente de firma/);
  await a.change({wgMove:'n'},'resolved');
  assert.deepEqual(a.calls,[['move_note',{teamId:'team1',recordId:'n',status:'resolved',version:3}]]);
  await a.change({wgFilter:'member'},'me');
  assert.doesNotMatch(a.host.innerHTML,/Pendiente de firma/);
  a.host.isConnected=false;
});

test('el modo lectura conserva el tablero y sus filtros sin controles de mutación',async()=>{
  const a=mount('admin',false);
  await JWorkgroups.render(a.stage,a.ctx);
  assert.doesNotMatch(a.host.innerHTML,/data-wg-action="(?:create|accept)"/);
  await a.click('team','team1');await a.click('tab','notes');
  assert.match(a.host.innerHTML,/Pendiente de firma/);
  assert.doesNotMatch(a.host.innerHTML,/data-wg-move|draggable=/);
  await a.change({wgMove:'n'},'resolved');assert.deepEqual(a.calls,[]);
  await a.click('tab','members');
  assert.match(a.host.innerHTML,/Administradora/);
  assert.doesNotMatch(a.host.innerHTML,/data-wg-action="(?:role|invite|leave|remove)"/);
  a.host.isConnected=false;
});

test('una revalidación luego de la baja retira el contenido del equipo y una respuesta tardía no lo recupera',async()=>{
  const a=mount();
  await JWorkgroups.render(a.stage,a.ctx);await a.click('team','team1');
  let release;
  const original=JCollab.loadTeam;
  JCollab.loadTeam=()=>new Promise(done=>{release=done;});
  const stale=a.click('refresh');
  await new Promise(r=>setImmediate(r));
  a.index.teams=[];JCollab.loadTeam=original;
  await a.click('refresh');release(a.team);await stale;
  assert.doesNotMatch(a.host.innerHTML,/Registrar &lt;avance&gt;|Mercado &amp; Tasas/);
  assert.match(a.host.innerHTML,/Equipos a los que pertenezco/);
  a.host.isConnected=false;
});
