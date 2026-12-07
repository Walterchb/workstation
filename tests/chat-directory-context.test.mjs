import assert from 'node:assert/strict';
import test from 'node:test';
import {createDirectoryReader} from '../supabase/functions/workhub-chat/directory-context.mjs';

const actor='u1',teamId='t1';
function fixture() {
  const area={id:'a',name:'Operaciones',scope:'internal',archived:false};
  const sub={id:'s',name:'Mercado de Capitales',areaId:'a',archived:false};
  const ana={id:'p',name:'Ana Núñez',areaId:'a',subareaId:'s',role:'Coordinadora',email:'ana@empresa.test',detail:'Recibe solicitudes de auditoría.'};
  const teamArea={area,ownerId:'u2',ownerName:'Pérez, Olga',subareas:[sub],people:[ana,
    {...ana,id:'otro',email:'externo@test.test',detail:'Validación contractual.'},
    {id:'t',name:'Jorge Nieto',areaId:'a',role:'Analista'},
    {...ana,id:'old',name:'Archivada',archived:true}]};
  const teamResult={id:teamId,name:'Finanzas',areas:[teamArea]};
  const memberResult={id:teamId,members:[
    {id:'cuenta1',name:'NÚÑEZ, ANA',email:'ANA@EMPRESA.TEST',role:'admin',photo:'IMAGEN PRIVADA'},
    {id:'cuenta2',name:'Nieto, Jorge',email:'jorge@empresa.test',role:'member'}
  ],invitations:[{email:'NO EXPORTAR'}]};
  const personal={team:{areas:[area,{id:'b',name:'Área archivada',archived:true}],subareas:[sub],people:[{...ana,role:'Abogada'},
    {...ana,id:'p2',name:'Descendiente de área archivada',areaId:'b',subareaId:undefined},{...ana,id:'p3',name:'Referencia inválida',subareaId:'faltante'}]}};
  const slim={ownerId:'u2',ownerName:'Pérez, Olga',teamNames:['Finanzas','Segundo equipo'],area,subareas:[sub],
    people:teamArea.people.filter(p=>!p.archived).map(({id,name,areaId,subareaId,role})=>({id,name,areaId,subareaId,role}))};
  const calls=[];
  async function rpc(name,args) {
    const {p_action,p_args}=args; calls.push([name,p_action,p_args]);
    if (p_args.teamId && p_args.teamId!==teamId) throw new Error('No pertenece.');
    if (name==='workance_member_directory') return memberResult;
    if (name==='workance_area_shares' && p_action==='list') return teamResult;
    if (name==='workance_area_shares' && p_action==='mention-catalog') return {userId:actor,areas:[slim]};
    if (name==='workance_mention_area' && p_action==='get') return teamArea;
    throw new Error('RPC inesperada');
  }
  const query=createDirectoryReader({readOwnWorkspace:async()=>personal,rpc,userId:actor});
  return {query,calls,memberResult,teamResult,personal};
}
test('el organigrama deduce descendientes desde las referencias reales y mantiene orígenes y homónimos distintos',async()=>{
  const {query}=fixture();
  const areas=await query({kind:'area',text:'operaciones'});
  assert.equal(areas.total,2);
  assert.deepEqual(areas.rows.map(x=>x.people).sort(),[1,3]);
  assert.deepEqual(new Set(areas.rows.map(x=>x.origin)),new Set(['personal','shared']));
  assert.ok(areas.rows.every(r=>r.sameName));
  const people=await query({kind:'person',area:'opera',subarea:'capitales'});
  assert.deepEqual(people.counts,{area:0,subarea:0,person:3,member:0});
  assert.equal(new Set(people.rows.map(p=>p.id)).size,3);
  assert.ok(people.rows.every(p=>!(p.email || p.detail || p.accountId)));
  const own=await query({kind:'person',source:'own',text:'Auditoria'});
  assert.match(own.rows[0].detail,/auditoría/);
  assert.equal(own.rows[0].role,'Abogada');
  assert.equal((await query({kind:'person',text:'Archivada',source:'own'})).total,0);
  assert.equal((await query({kind:'person',text:'Archivada',source:'own',includeArchived:true})).total,1);
});
test('la ficha compartida desde Personal amplía sólo el contacto elegido y respeta el directorio reducido',async()=>{
  const {query,calls}=fixture();
  const key=JSON.stringify(['u2','p']);
  const result=await query({kind:'person',text:key,contact:true});
  assert.equal(result.rows[0].detail,'Recibe solicitudes de auditoría.');
  assert.equal(result.rows[0].email,undefined);
  assert.deepEqual(calls.find(c=>c[0]==='workance_mention_area')[2],{ownerId:'u2',id:'p',kind:'person'});
  const own=await query({source:'own',kind:'person',text:'NUÑEZ ana',contact:true});
  assert.equal(own.rows[0].email,'ana@empresa.test');
});
test('una subárea informa los contactos y sólo los vínculos verificables con cuentas del equipo',async()=>{
  const {query,calls}=fixture();
  const rows=(await query({teamId,kind:'person',area:'operaciones',subarea:'mercado capitales'})).rows;
  assert.equal(rows.length,2);
  assert.equal(rows.find(p=>p.id.includes('"p"')).accountId,'cuenta1');
  assert.equal(rows.find(p=>p.id.includes('otro')).accountId,undefined);
  assert.ok(rows.every(p=>p.sameName));
  const withNoEmail=await query({teamId,kind:'person',text:'jorge'});
  assert.equal(withNoEmail.rows[0].accountId,undefined);
  const roster=await query({teamId,kind:'member',subarea:'capitales'});
  assert.deepEqual(roster.rows.map(p=>p.accountId),['cuenta1']);
  assert.equal(roster.rows[0].teamRole,'Administrador');
  assert.equal(roster.rows[0].affiliations[0].role,'Coordinadora');
  const members=await query({teamId,kind:'member',text:'Ana Nuñez',contact:true});
  assert.equal(members.rows[0].email,'ana@empresa.test');
  const serialized=JSON.stringify(members);
  assert.doesNotMatch(serialized,/NO EXPORTAR|IMAGEN PRIVADA/);
  assert.equal(calls.filter(c=>c[0]==='workance_member_directory').length,1);
  assert.equal(calls.filter(c=>c[0]==='workance_area_shares').length,1);
  const filtered=await query({teamId,kind:'person',memberId:'cuenta2'});
  assert.equal(filtered.total,0);
  assert.equal((await query({teamId,kind:'area',memberId:'cuenta1'})).rows[0].people,1);
});
test('una identidad ambigua o fuera del equipo no vincula un contacto',async()=>{
  const {query,memberResult}=fixture();
  memberResult.members.push({id:'u3',name:'Otra cuenta',email:'ANA@EMPRESA.TEST'});
  assert.equal((await query({teamId,kind:'person',text:'coordinadora'})).rows.filter(p=>p.accountId).length,0);
  await assert.rejects(query({teamId:'equipo-ajeno',kind:'person'}),/No pertenece/);
  assert.ok((await query({kind:'member'})).needsTeam);
});
test('el listado de áreas no consulta fotos o contactos de las cuentas y no trunca el catálogo sin paginar',async()=>{
  const {query,teamResult,calls}=fixture();
  for (let i=0;i<22;i++) teamResult.areas.push({ownerId:'u2',area:{id:'a'+i,name:'Oficina '+i},people:[],subareas:[]});
  const result=await query({teamId,kind:'area'});
  assert.equal(result.total,23);assert.equal(result.rows.length,18);
  const rest=await query({teamId,kind:'area',offset:result.nextOffset});
  assert.equal(rest.rows.length,5);assert.equal(rest.nextOffset,null);
  assert.equal(new Set([...result.rows,...rest.rows].map(x=>x.id)).size,23);
  assert.deepEqual(calls.map(c=>c[0]),['workance_area_shares']);
});
test('si una respuesta corresponde a otra identidad, la rechaza sin proyectar datos',async()=>{
  const query=createDirectoryReader({readOwnWorkspace:async()=>({}),userId:'me',
    rpc:async()=>({id:'no',userId:'no',areas:[{name:'privado'}],members:[]})});
  await assert.rejects(query({kind:'area'}));
  await assert.rejects(query({teamId:'sí',kind:'member'}));
});
test('el seguimiento en Personal encuentra las menciones compuestas autorizadas, incluso para dos directorios homónimos',async()=>{
  const {query,calls,personal}=fixture();
  const {queryWorkspace}=await import('../supabase/functions/workhub-chat/context.mjs');
  const {personalMention}=await import('../supabase/functions/workhub-chat/selected-mentions.mjs');
  const key=id=>JSON.stringify(['u2',id]);
  const stub=(id,field,mentionId,areaId,subareaId)=>({
    id,title:'Coordinar entrega',kind:'activity',date:'2026-01-06',status:'En proceso',segments:[],[field]:'@Ana remite la información',
    mentions:[{field,kind:'person',id:mentionId,areaId,subareaId,label:'Ana',start:0,end:4}]
  });
  const local=stub('own','context','p','a','s');
  const doc={...personal,tasks:[local],goals:[]};
  assert.equal(await query.prepareMentions(doc),doc);
  assert.equal(calls.length,0);
  const shared=stub('shared','comment',key('p'),key('a'),key('s'));
  const foreign=stub('uncertain','comment',JSON.stringify(['u3','p']),JSON.stringify(['u3','a']),JSON.stringify(['u3','s']));
  const mixed={...personal,tasks:[local,shared,foreign],goals:[]};
  const enhanced=await query.prepareMentions(mixed);
  assert.equal(mixed.team.people.filter(p=>p.id===key('p')).length,0);
  assert.deepEqual(enhanced.team.people.find(p=>p.id===key('p')),{id:key('p'),name:'Ana Núñez',role:'Coordinadora',areaId:key('a'),subareaId:key('s'),archived:false});
  const workspace=queryWorkspace(enhanced,{type:'mentions',text:'Capitales'},'all','2026-01-07');
  assert.deepEqual(new Set(workspace.records.map(r=>r.id)),new Set(['own','shared']));
  const selected=personalMention(enhanced,{kind:'person',id:key('p')},{scope:'all',today:'2026-01-07',period:{},offset:0});
  assert.equal(selected.records[0].id,'shared');
  assert.equal(selected.total,1);
  const fromSelection=await query.prepareMentions(doc,[{kind:'person',id:key('p')}]);
  assert(fromSelection.team.people.some(p=>p.id===key('p')));
  assert.equal(calls.filter(c=>c[0]==='workance_area_shares').length,1);
});
