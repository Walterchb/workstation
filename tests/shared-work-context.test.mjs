import test from 'node:test';
import assert from 'node:assert/strict';
import {createSharedWorkReader} from '../supabase/functions/workhub-chat/shared-work-context.mjs';

const team='team-rio',viewer='sol',peer='luna';
const people=[{id:viewer,name:'Sol Rojas'},{id:peer,name:'Luna Rojas'}];
const goals=[{id:'g',title:'Modernización'},{id:'g2',title:'Presupuesto operativo'},{id:'g3',title:'Presupuesto anual'}];
const evidence={id:team,name:'Operaciones',role:'member',revision:9,members:people,goals,
  records:[
    {id:'t',kind:'activity',authorId:peer,goalId:'g',threadId:'h',sourceId:'private-personal-id',data:{title:'Acceso',status:'En proceso',date:'2026-12-01',context:'Se solicitó conformidad.',comment:'Se recibió el avance.',segments:[{start:'09:00',end:'09:30'}]}},
    {id:'x',kind:'activity',authorId:viewer,data:{title:'Archivo',status:'Culminado',date:'2026-12-03'},
      updates:[{id:'u',authorId:peer,createdAt:'2026-12-04T01:00:00Z',text:'Se entregó la copia.'}]},
    {id:'n',kind:'note',authorId:viewer,assigneeId:peer,goalId:'g',data:{title:'Coordinación de acceso',body:'Confirmar el plazo.',lane:'waiting',reviewDate:'2026-12-10'}}],
  events:[{id:'e',authorId:peer,teamId:team,title:'Revisión con Operaciones',startDate:'2026-12-09',endDate:'2026-12-10',description:'S'.repeat(1400)}],
  invitations:[{email:'secret-invitation'}]};
const firstMetrics={taskCount:3,spaceCount:1,taskMinutes:95,spaceMinutes:30,byAuthor:[{id:peer,name:'Luna Rojas',taskCount:3,spaceCount:1,taskMinutes:95,spaceMinutes:30}],byGoal:[]};
function rig(fn) {
  const calls=[];
  const reader=createSharedWorkReader({userId:viewer,rpc:async(name,body)=>{
    assert.equal(name,'workance_space');
    const {p_action:action,p_args:params}=body;
    calls.push({action,...params});
    if (params.teamId!==team) throw new Error('forbidden');
    if (fn) {const value=fn(action,params); if (value!==undefined) return value;}
    if (action==='metrics') return {id:team,revision:9,records:[],metrics:firstMetrics};
    if (action==='meta') return {...evidence,records:[],events:[]};
    assert.equal(action,'chat');
    return {...evidence,hasMore:false};
  }});
  return {read:q=>reader({teamId:team,...q}),calls};
}
test('consulta trabajos por autor y distingue notas asignadas, firmante y duración',async()=>{
  const {read,calls}=rig(), result=await read({kind:'all',memberId:peer});
  assert.equal(result.teamName,'Operaciones');assert.equal(result.complete,true);
  assert.ok(calls.every(c=>c.memberId===peer && c.teamId===team));
  assert.equal(result.taskMinutes,30);
  assert.deepEqual(new Set(result.records.map(r=>r.id)),new Set(['t','n','e','u','g']));
  const note=result.records.find(r=>r.id==='n');
  assert.equal(note.author,'Sol Rojas');assert.equal(note.assignee,'Luna Rojas');
  assert.equal(result.records.find(r=>r.id==='u').date,'2026-12-03');
  assert.deepEqual(result.records.find(r=>r.id==='e').excerptFields,['description']);
  assert.doesNotMatch(JSON.stringify(result),/private-personal-id|secret-invitation/);
  const open=await read({kind:'all',status:'abierto',memberId:peer});
  assert.deepEqual(new Set(open.records.map(r=>r.id)),new Set(['n','t']));
});
test('los objetivos con actividad pueden aparecer sin atribuir una fecha al catálogo',async()=>{
  const {read}=rig();
  const filtered=await read({kind:'goal',memberId:peer,from:'2026-12-01',to:'2026-12-04'});
  assert.equal(filtered.total,1);assert.equal(filtered.records[0].title,'Modernización');
  const empty=await read({kind:'goal',memberId:peer,from:'2026-12-25'});
  assert.equal(empty.total,0);
  const catalog=await read({kind:'goal',text:'presupuesto'});
  assert.equal(catalog.total,2);
  const inferred=await read({kind:'goal',status:'Culminado'});
  assert.equal(inferred.complete,false);assert.match(inferred.error,/avance/);
  const ambiguous=await read({kind:'task',goal:'presupuesto'});
  assert.equal(ambiguous.complete,false);assert.equal(ambiguous.choices.length,2);
});
test('las cifras se calculan con filtros en el servidor y estados abiertos sumados una vez',async()=>{
  const {read,calls}=rig(), res=await read({kind:'metrics',goal:'Modernización',memberId:peer,status:'abierto',from:'2026-10-01'});
  assert.deepEqual(calls.map(c=>c.action),['meta','metrics','metrics']);
  assert.deepEqual(calls.slice(1).map(c=>c.status),['Pendiente','En proceso']);
  assert.ok(calls.slice(1).every(c=>c.goalId==='g' && c.memberId===peer));
  assert.equal(res.metrics.taskCount,6);assert.equal(res.metrics.byAuthor[0].taskMinutes,190);
});
test('los grupos amplios, los cambios concurrentes y las restricciones no se tratan como conjuntos vacíos',async()=>{
  const large=rig(action=>action==='chat'?{...evidence,hasMore:true}:undefined);
  const result=await large.read({kind:'task'});
  assert.equal(result.complete,false);assert.equal(result.incompleto,true);assert.equal(result.total,undefined);
  assert.deepEqual(large.calls.map(c=>c.offset),[0,80,160]);
  const changed=rig((action,args)=>action==='chat'?{...evidence,hasMore:true,revision:args.offset?11:9}:undefined);
  assert.match((await changed.read({kind:'task'})).error,/cambió/);
  const revoked=rig(action=>action==='chat'?{...evidence,members:[people[1]]}:undefined);
  await assert.rejects(revoked.read({kind:'task'}),/access/);
  await assert.rejects(large.read({teamId:'otro',kind:'task'}),/forbidden/);
  const foreign=await large.read({memberId:'contacto-sin-cuenta',kind:'task'});
  assert.equal(foreign.complete,false);assert.ok(foreign.error);assert.deepEqual(foreign.records,[]);
});

test('el contacto sin cuenta se identifica por dueño e id, incluso con homónimos y menciones entre miembros',async()=>{
  const pair=(owner,id)=>JSON.stringify([owner,id]), base={id:pair(peer,'p'),name:'Luz Campos',kind:'person',origin:'team',uniqueName:true};
  function row(id,authorId,comment,ref,date='2026-12-01') {
    return {id,authorId,kind:'activity',data:{title:'Análisis',date,status:'Culminado',comment,
      ...(ref?{mentions:[{kind:'person',field:'comment',start:comment.indexOf('@'),end:comment.indexOf('@')+11,label:'Luz Campos',...ref}]}:{})}};
  }
  const records=[
    row('local',peer,'A @Luz Campos se solicitó el detalle.',{id:'p',areaId:'area',subareaId:'branch'}),
    row('cross',viewer,'@Luz Campos entregó el detalle.',{id:pair(peer,'p'),areaId:pair(peer,'area'),subareaId:pair(peer,'branch')},'2026-12-03'),
    row('homonimo',viewer,'@Luz Campos pidió revisarlo.',{id:'p',areaId:'area',subareaId:'branch'}),
    row('literal',viewer,'Confirmar la llamada con Luz Campos.',null),
    row('mal-offset',viewer,'@Luz Campos escribió.',{id:pair(peer,'p'),end:50}),
    row('distinto',viewer,'Luz Camposano tramitó el pedido.',null),
  ];
  const {read}=rig(()=>({...evidence,records,events:[],hasMore:false}));
  const query={kind:'mentions',directoryEntry:base,order:'asc',status:'abierto'};
  const result=await read(query);
  assert.equal(result.verified,2);assert.equal(result.possibleText,1);
  assert.deepEqual(result.records.map(r=>r.id),['literal','local','cross']);
  assert.equal(result.records[0].relation,'unverifiedText');
  assert.match(result.records.at(-1).evidence[0].excerpt,/entregó/);
  assert.equal(result.records.at(-1).relation,'directMention');
  assert.equal((await read({...query,directoryEntry:{...base,sameName:true}})).possibleText,0);
  const branch=await read({...query,directoryEntry:{...base,kind:'subarea',name:'Norte',id:pair(peer,'branch')}});
  assert.deepEqual(branch.records.map(r=>r.relation),['affiliationAtMention','affiliationAtMention']);
  const onlyByViewer=await read({...query,memberId:viewer,directoryEntry:{...base,sameName:true}});
  assert.deepEqual(onlyByViewer.records.map(r=>r.id),['cross']);
  assert.equal((await read({...query,to:'2026-12-01'})).verified,1);
});

test('la búsqueda por mención avanza a otra ventana sin descartar registros antiguos',async()=>{
  const entry={kind:'area',id:JSON.stringify([viewer,'dir']),name:'Compras',origin:'team'};
  const early={id:'old',kind:'activity',authorId:viewer,data:{title:'Revisión del pedido',date:'2024-01-01',comment:'@Compras contestó.',
    mentions:[{id:'dir',label:'Compras',field:'comment',kind:'area',start:0,end:8}]}};
  const {read,calls}=rig((action,args)=>({...evidence,records:args.offset<240?[]:[early],events:[],hasMore:args.offset<240}));
  const first=await read({kind:'mentions',directoryEntry:entry});
  assert.equal(first.complete,false);assert.equal(first.total,undefined);assert.equal(first.nextOffset,1000);
  const next=await read({kind:'mentions',directoryEntry:entry,offset:first.nextOffset});
  assert.equal(next.records[0].id,'old');assert.equal(next.nextOffset,null);assert.equal(next.complete,false);
  assert.deepEqual(calls.map(c=>c.offset),[0,80,160,240]);
});
