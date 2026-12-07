'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
require('../assets/ui');require('../assets/model');require('../assets/team-model');require('../assets/mentions');require('../assets/team-agenda');require('../assets/activity-detail');require('../assets/member-profile');require('../assets/insights');require('../assets/workgroups');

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
  return {stage,host,team,index,calls,click,change,ctx,handlers};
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
  assert.deepEqual(reads,['memberDirectory','goals']);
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
  assert.deepEqual(reads,[['memberDirectory',false],['goals',true]]);
  assert.match(a.host.innerHTML,/Objetivos del equipo/);
  await a.click('refresh');
  assert.deepEqual(reads.slice(2),[['catalog',true],['goals',false]]);
  a.host.isConnected=false;
});

test('Integrantes muestra correo, foto personal validada o iniciales de apellido y nombre',async()=>{
  const a=mount();
  a.team.members[0].name='PÉREZ ROJAS, ANA MARÍA';
  a.team.members[0].email='ana@equipo.invalid';
  a.team.members[0].photo='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAEAAQBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AIf/Z';
  a.team.members[1].name='RAMOS, JOSÉ';
  a.team.members[1].email='josé&trabajo@equipo.invalid';
  a.team.members[1].photo='https://externo.invalid/foto?seguimiento';
  await JWorkgroups.render(a.stage,a.ctx,'team1');
  assert.ok(a.host.innerHTML.includes(a.team.members[0].photo));
  assert.match(a.host.innerHTML,/ana@equipo\.invalid/);
  assert.match(a.host.innerHTML,/josé&amp;trabajo@equipo\.invalid/);
  assert.match(a.host.innerHTML,/>RJ<\/span>/);
  assert.doesNotMatch(a.host.innerHTML,/seguimiento|<img[^>]*https:/);
  let removed=false;
  a.handlers.error({target:{matches:selector=>selector==='.wg-member-avatar img',remove:()=>{removed=true;}}});
  assert.equal(removed,true);
  await a.click('tab','goals');
  assert.doesNotMatch(a.host.innerHTML,/ana@equipo|data:image\/jpeg/);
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

function mockDialogs(t) {
  const originalDocument=global.document;
  let box;
  function node() {
    const children=new Map(), attributes=new Set(),listeners=new Map();
    return {
      dataset:{},isConnected:true,childElementCount:0,innerHTML:'',
      showModal() {this.open=true;},close() {this.open=false;this.isConnected=false;for (const listener of listeners.get('close') || []) listener();},
      addEventListener(name,fn) {if (!listeners.has(name)) listeners.set(name,[]);listeners.get(name).push(fn);},
      clickAction(action){for(const fn of listeners.get('click') || []) fn({target:{closest:()=>({dataset:{wgAction:action}})}});},
      append:noop,remove:noop,
      setAttribute:name=>attributes.add(name),removeAttribute:name=>attributes.delete(name),hasAttribute:name=>attributes.has(name),
      querySelector(selector) {
        if (!children.has(selector)) children.set(selector,node());
        return children.get(selector);
      }
    };
  }
  global.document={...originalDocument,createElement(){box=node();return box;},querySelector:()=>null,body:node()};
  t.after(()=>{global.document=originalDocument;});
  return ()=>box;
}

test('la ficha de actividad distingue estado, Hecho, anotaciones y tiempo cerrado, y preserva la firma de cada actualización',async t=>{
  const a=mount('admin'),current=mockDialogs(t);
  const row=a.team.records[0], d=row.data;
  d.status='Culminado'; d.done=false;d.context='Revisión con @Ana';d.comment='Se revisó <alcance>.\nFalta la firma.';
  d.mentions=[{kind:'person',field:'context',id:'p1',label:'Ana',start:13,end:17}];
  d.segments=[{start:'14:00',end:''},{start:'11:00',end:'12:10'},{start:'09:00',end:'09:30'}];
  d.category='Finanzas';d.origin='Imprevista';d.priority='Alta';d.meeting=true;
  row.updates=[{authorName:'Luis',text:'Segundo & último',createdAt:'2026-12-02T09:00:00-05:00'},
    {authorName:'Ana',text:'Primero',createdAt:'2026-12-02T13:30:00Z'}];
  a.team.related=[{id:'b',kind:'activity',data:{title:'Seguimiento',date:'2026-12-03'}}];
  assert.equal(await JWorkgroups.openRecord(a.ctx,a.team.id,row.id),true);
  const box=current(),body=box.querySelector('.wg-body'),html=body.querySelector('.wg-focus').innerHTML;
  assert.equal(box.dataset.wgKind,'activity');
  assert.equal(box.querySelector('h2').textContent,d.title);
  assert.match(html,/Analista A/);assert.match(html,/Bono &amp; 2/);assert.match(html,/Mercado &amp; Tasas/);
  assert.match(html,/data-status="Culminado"/);assert.match(html,/aria-checked="false"/);
  assert.match(html,/<mark [^>]*data-mention-kind="person"[^>]*>@Ana<\/mark>/);
  assert.match(html,/Se revisó &lt;alcance&gt;\.\nFalta la firma\./);
  for (const fact of ['Finanzas','Imprevista','Alta','Reunión','1 h 40 min','Sin cierre']) assert.ok(html.includes(fact),fact);
  assert.ok(html.indexOf('09:30')<html.indexOf('12:10') && html.indexOf('12:10')<html.indexOf('14:00'));
  assert.ok(html.indexOf('Primero')<html.indexOf('Segundo &amp; último'));assert.match(html,/Actualizaciones firmadas/);
  assert.match(html,/data-wg-action="record" value="b"/);
  assert.equal(body.querySelector('[data-wg-thread]').innerHTML,'');assert.equal(box.dataset.editDialog,undefined);
  assert.doesNotMatch(html,/<(?:select|input|textarea)\b|data-wg-action="unlink"/);box.close();
});

test('sin horario y sin cierre tienen significados distintos, y una nota conserva su formulario',async t=>{
  const a=mount(),current=mockDialogs(t),row=a.team.records[0];
  for(const [segments,text,absent] of [[[],'Sin horario','Tramos registrados'],[[{start:'10:05',end:''}],'Sin tramos cerrados','0 min']]) {
    row.data.segments=segments;
    assert.equal(await JWorkgroups.openRecord(a.ctx,a.team.id,row.id),true);
    const box=current(),html=box.querySelector('.wg-body').querySelector('.wg-focus').innerHTML;
    assert.ok(html.includes(text));assert.ok(!html.includes(absent));assert.match(html,/Sin comentario registrado/);
    assert.match(html,/Hecho<\/dt><dd>Sin registrar/);box.close();
  }
  const note=a.team.records[1];
  assert.equal(await JWorkgroups.openRecord(a.ctx,a.team.id,note.id),true);
  const box=current(),body=box.querySelector('.wg-body');
  assert.equal(box.dataset.wgKind,'note');assert.equal(box.dataset.editDialog,'');
  assert.match(body.querySelector('[data-wg-thread]').innerHTML,/Añadir actualización/);
  assert.doesNotMatch(body.querySelector('.wg-focus').innerHTML,/Tramos registrados|wg-record-overview/);box.close();
});

test('el detalle vuelve a comprobar el permiso para desvincular antes de la acción y se cierra tras el éxito',async t=>{
  const a=mount(),current=mockDialogs(t),row=a.team.records[0],calls=[];
  let permitted=true;
  window.JTeamUnlink={canRecord:()=>permitted,canGoal:()=>permitted,
    record:(ctx,teamId,entry,closed)=>{calls.push(['activity',teamId,entry.id]);closed();},
    goal:(ctx,teamId,id,closed)=>{calls.push(['goal',teamId,id]);closed();}};
  t.after(()=>{delete window.JTeamUnlink;});
  for(const [kind,open,id] of [['activity',JWorkgroups.openRecord,row.id],['goal',JWorkgroups.openGoal,'g']]) {
    assert.equal(await open(a.ctx,a.team.id,id),true);
    const box=current(),panel=box.querySelector('.wg-body').querySelector('.wg-focus');
    assert.match(panel.innerHTML,/data-wg-action="unlink"/);
    permitted=false;panel.clickAction('unlink');assert.equal(box.open,true);
    permitted=true;panel.clickAction('unlink');assert.equal(box.open,false);
    assert.deepEqual(calls.at(-1),[kind,a.team.id,id]);
  }
  assert.equal(calls.length,2);
});

test('la ficha del objetivo reúne los registros compartidos y conserva los enlaces de cada jornada y las notas',async t=>{
  const a=mount(),current=mockDialogs(t),[first,note]=a.team.records;
  a.team.records.push({...first,id:'otro',authorName:'Segunda persona',data:{...first.data,title:'  REGISTRAR   <AVANCE> ',date:'2026-12-03'}});
  note.goalId=first.goalId;
  assert.equal(await JWorkgroups.openGoal(a.ctx,a.team.id,first.goalId),true);
  const box=current(),html=box.querySelector('.wg-body').querySelector('.wg-focus').innerHTML;
  assert.equal((html.match(/class="wg-goal-activity"/g)||[]).length,1);
  assert.match(html,/2 registros/);
  for (const id of [first.id,'otro',note.id]) assert.ok(html.includes('data-wg-action="record" value="'+id+'"'));
  assert.match(html,/Segunda persona/);
  box.close();
});
