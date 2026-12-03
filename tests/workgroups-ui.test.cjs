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
  window.JCollab={loadIndex:async()=>index,readView:async()=>team,watchRevision:()=>()=>{},run:async (action,args)=>{calls.push([action,args]);}};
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

test('Mis equipos gestiona integrantes y objetivos sin descargar el historial de las actividades',async()=>{
  const a=mount(); const reads=[];
  const read=JCollab.readView;
  JCollab.readView=(id,action,args)=>{reads.push(action);return read(id,action,args);};
  await JWorkgroups.render(a.stage,a.ctx);
  assert.match(a.host.innerHTML,/invitaciones recibidas/i);
  await a.click('team','team1');
  assert.match(a.host.innerHTML,/Administradora/);
  assert.doesNotMatch(a.host.innerHTML,/data-wg-action="(?:role|remove|invite)"|Registrar &lt;avance/);
  await a.click('tab','goals');
  assert.match(a.host.innerHTML,/Bono &amp; 2/);
  assert.deepEqual(reads,['meta','goals']);
  a.host.isConnected=false;
});

test('el modo lectura abre el equipo activo directamente y protege sus opciones de administración',async()=>{
  const a=mount('admin',false);
  await JWorkgroups.render(a.stage,a.ctx,'team1');
  assert.match(a.host.innerHTML,/Administradora/);
  assert.doesNotMatch(a.host.innerHTML,/data-wg-action="(?:role|invite|leave|remove|rename)"/);
  a.host.isConnected=false;
});

test('en el espacio activo solo lee el panel; un redibujado conserva la pestaña, y Actualizar vuelve al servidor',async()=>{
  const a=mount('admin'), reads=[];
  a.ctx.space={id:'team1'};
  JCollab.loadIndex=async options=>{reads.push(['catalog',options.refresh]);return a.index;};
  JCollab.readView=async (_id,action,_params,options)=>{reads.push([action,options.preferCache]);return a.team;};
  await JWorkgroups.render(a.stage,a.ctx,'team1');
  await a.click('tab','goals');
  await JWorkgroups.render(a.stage,a.ctx,'team1');
  assert.deepEqual(reads,[['meta',true],['goals',true]]);
  assert.match(a.host.innerHTML,/Objetivos del equipo/);
  await a.click('refresh');
  assert.deepEqual(reads.slice(2),[['catalog',true],['goals',false]]);
  a.host.isConnected=false;
});

test('una revalidación luego de la baja retira el contenido del equipo y una respuesta tardía no lo recupera',async()=>{
  const a=mount();
  await JWorkgroups.render(a.stage,a.ctx);await a.click('team','team1');
  let release;
  const original=JCollab.readView;
  JCollab.readView=()=>new Promise(done=>{release=done;});
  const stale=a.click('refresh');
  await new Promise(r=>setImmediate(r));
  a.index.teams=[];JCollab.readView=original;
  await a.click('refresh');release(a.team);await stale;
  assert.doesNotMatch(a.host.innerHTML,/Registrar &lt;avance&gt;|Mercado &amp; Tasas/);
  assert.match(a.host.innerHTML,/Equipos a los que pertenezco/);
  a.host.isConnected=false;
});

test('Detalle de equipo muestra las firmas previas de la actividad y admite nuevas actualizaciones solo en notas',async()=>{
  const a=mount('admin'), originalDocument=global.document;
  let box;
  function node() {
    const children=new Map(), attributes=new Set();
    return {
      dataset:{},isConnected:true,childElementCount:0,innerHTML:'',
      showModal:noop,addEventListener:noop,append:noop,
      setAttribute:name=>attributes.add(name),removeAttribute:name=>attributes.delete(name),hasAttribute:name=>attributes.has(name),
      querySelector(selector) {
        if (!children.has(selector)) children.set(selector,node());
        return children.get(selector);
      }
    };
  }
  try {
    global.document={...originalDocument,createElement(){box=node();return box;},querySelector:()=>null,body:node()};
    a.team.records[0].updates=[{authorName:'Ana',text:'Comentario histórico',createdAt:'2026-12-01T12:00:00Z'}];
    for(const record of a.team.records) {
      assert.equal(await JWorkgroups.openRecord(a.ctx,a.team.id,record.id),true);
      const body=box.querySelector('.wg-body'), form=body.querySelector('[data-wg-thread]').innerHTML;
      if(record.kind==='activity'){
        assert.match(body.querySelector('.wg-focus').innerHTML,/Comentario histórico/);
        assert.equal(form,'');
        assert.equal(box.dataset.editDialog,undefined);
      }else{
        assert.match(form,/Añadir actualización/);assert.equal(box.dataset.editDialog,'');
      }
    }
  } finally {global.document=originalDocument;}
});
