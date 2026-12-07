import test from 'node:test';
import assert from 'node:assert/strict';
import {teamEvidence,searchTeamEvidence,teamReference} from '../supabase/functions/workhub-chat/team-context.mjs';
import {createHandler} from '../supabase/functions/workhub-chat/index.ts';
import {createHandler as dashboardHandler} from '../instalacion/workhub-chat/index.ts';

const uuid=n=>'efdec119-446c-413c-aa00-'+String(n).padStart(12,'0');
const A=uuid(1),B=uuid(2),teamId=uuid(3),foreign=uuid(4),g=uuid(5),ra=uuid(6),rb=uuid(7),up=uuid(8),nt=uuid(9);
const today='2026-12-02', day='2026-12-01';
function snapshot() {
  const data={title:'Contrato',date:day,comment:'Se solicitó una copia.',segments:[{start:'08:00',end:'08:30'}]};
  return {id:teamId,name:'Equipo compartido',role:'admin',members:[{id:A,name:'Ana',email:'private-ficha'},
    {id:B,name:'Leonor'}], invitations:[{email:'privado-invitaciones'}],goals:[{id:g,title:'Financiamiento'}],
    records:[{id:ra,sourceId:'private-agenda-id',kind:'activity',authorId:A,authorName:'Ana',goalId:g,threadId:ra,data:{...data,extra:'private-detail'},
      updates:[{id:up,authorId:B,authorName:'Leonor',createdAt:'2026-12-03T02:35:00Z',text:'Recibí el borrador y envié observaciones.'}]},
      {id:rb,kind:'activity',authorId:B,authorName:'Leonor',goalId:g,threadId:rb,data:{...data,comment:'Encargo distinto.'},updates:[]},
      {id:nt,kind:'note',authorId:A,authorName:'Ana',assigneeId:B,data:{title:'Revisar versión',body:'Releer observaciones.',lane:'followup',reviewDate:today},updates:[]}]};
}
const query=(patch={})=>({type:'all',text:'',goal:'',author:'',thread:'',status:'',from:'',to:'',source:0,offset:0,order:'asc',...patch});
test('la perspectiva distingue horas-persona, firmas, asignación, objetivo y entregables con el mismo título',()=>{
  const e=teamEvidence(snapshot(),teamId,'',A),all=searchTeamEvidence(e,query());
  assert.equal(all.taskMinutes,60); assert.equal(all.counts.task,2);assert.equal(all.counts.update,1);
  assert.deepEqual(searchTeamEvidence(e,query({thread:ra})).records.map(r=>r.id),[ra,up]);
  assert.deepEqual(searchTeamEvidence(e,query({goal:'financiamiento',author:'leonor'})).records.map(r=>r.id),[rb,up]);
  assert.deepEqual(searchTeamEvidence(e,query({from:today,to:today,type:'update'})).records.map(r=>[r.id,r.date,r.time,r.author]),[[up,today,'21:35:00','Leonor']]);
  assert.equal(searchTeamEvidence(e,query({type:'note'})).records[0].assignee,'Leonor');
  assert.equal(searchTeamEvidence(e,query({type:'members'})).members.length,2);
  assert.ok(!JSON.stringify(e).match(/private-|privado-invitaciones/));
  const b=teamEvidence(snapshot(),teamId,B,A);
  assert.deepEqual(b.rows.map(r=>r.type).sort(),['goal','task','update']);
  assert.equal(teamReference(b,{type:'task',id:ra}),null);
  assert.equal(teamReference(b,{type:'update',id:up}).recordId,ra);
  assert.equal(teamReference(e,{type:'update',id:up},{to:day}),null);
  assert.throws(()=>teamEvidence(snapshot(),teamId,foreign,A),/member/);
  assert.throws(()=>teamEvidence(snapshot(),teamId,'',foreign),/access/);
});
const env={SUPABASE_URL:'https://local.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',OPENAI_API_KEY:'testkey'};
function rig(options={}) {
  const {handler=createHandler,member=A,rpcStatus=200,answer,team=snapshot()}=options;
  const log={rpc:[],ai:[],auth:0};
  const fn=handler({env:k=>env[k],now:()=>new Date(today+'T10:00:00Z'),fetch:async(url,init)=>{
    assert.equal(init.redirect,'error');
    if(url.startsWith(env.SUPABASE_URL)) {
      assert.equal(init.headers.Authorization,'Bearer session');
      if(url.endsWith('/auth/v1/user')) {log.auth++;return Response.json({id:member,role:'authenticated'});}
      if(url.endsWith('/rpc/workance_absences') && options.absences) {
        const args=JSON.parse(init.body); log.rpc.push(args);
        assert.equal(args.p_team_id,teamId);
        if(options.absenceStatus) return new Response('privado',{status:options.absenceStatus});
        return Response.json({teamId,from:args.p_from,to:args.p_to,absences:options.absences});
      }
      assert.ok(url.endsWith('/rpc/workance_space'),'Resuelve las consultas en el espacio activo');
      const sent=JSON.parse(init.body); log.rpc.push(sent); assert.equal(sent.p_args.teamId,teamId);
      if(rpcStatus!==200) return new Response('private-err',{status:rpcStatus});
      if (sent.p_action==='meta') return Response.json({...team,records:[],revision:1});
      if (sent.p_action==='metrics') return Response.json({id:teamId,records:[],metrics:{taskCount:517,taskMinutes:4230,spaceCount:8,spaceMinutes:240}});
      if (sent.p_action==='refs') {
        const ids=new Set(sent.p_args.references.map(s=>s.id));
        return Response.json({...team,revision:1,records:team.records.filter(r=>ids.has(r.id) || r.updates.some(u=>ids.has(u.id)))
          .map(r=>({...r,updates:r.updates.filter(u=>ids.has(u.id))})),events:(team.events||[]).filter(e=>ids.has(e.id))});
      }
      assert.equal(sent.p_action,'chat');
      return Response.json({...team,revision:1,total:options.large ? 600 : team.records.length,hasMore:!!options.large});
    }
    assert.equal(url,'https://api.openai.com/v1/responses');
    const body=JSON.parse(init.body);log.ai.push(body);
    assert.equal(body.store,false); assert.equal(body.tools[0].name,'consultar_equipo');
    const item=answer?.(body,log.ai.length) || {type:'message',content:[{type:'output_text',text:'Consulta terminada.'}]};
    return Response.json({status:'completed',output:[item]});
  }});
  return {log,run:(extra={})=>fn(new Request('https://local.invalid/chat',{method:'POST',headers:{Authorization:'Bearer session','Content-Type':'application/json'},
    body:JSON.stringify({message:'Hola',scope:'all',team:{teamId},...extra})}))};
}
test('se valida pertenencia antes del proveedor para cualquier consulta; rechaza suplantación e historial privado',async()=>{
  for(const opts of [{rpcStatus:403},{member:foreign}]) {
    const app=rig(opts); const res=await app.run();
    assert.equal(res.status,403);assert.equal(app.log.ai.length,0);assert.equal(app.log.rpc.length,1);
  }
  const app=rig();
  for(const extra of [{history:[{role:'assistant',content:'confidencial'}]},{viewContext:{view:'private'}},
    {memory:{topics:['private']}},{team:{teamId,role:'admin'}},{team:{teamId,memberId:'bad'}},{team:{teamId,references:[{id:ra,type:'task',title:'private'}]}}]) {
    assert.equal((await app.run(extra)).status,400);
  }
  assert.equal(app.log.rpc.length,0);assert.equal(app.log.ai.length,0);
});
for(const [label,handler] of [['modular',createHandler],['editor de Supabase',dashboardHandler]]) test(label+' limita la memoria, filtra por integrante y cita la actualización firmada al registro compartido',async()=>{
  const app=rig({handler,answer(body,round) {
    if(round===1) {
      assert.ok(!JSON.stringify(body).match(/private-|privado-invitaciones|Se solicitó una copia/));
      assert.ok(JSON.stringify(body.input).includes('Recibí el borrador'));
      return {type:'function_call',name:'consultar_equipo',call_id:'c',arguments:JSON.stringify(query({type:'update'}))};
    }
    const result=JSON.parse(body.input.at(-1).output);assert.equal(result.total,1);
    const n=result.records[0]._source;
    return {type:'message',content:[{type:'output_text',text:'Leonor remitió observaciones ['+n+'].'}]};
  }});
  const res=await app.run({message:'¿Cómo evolucionó?',team:{teamId,memberId:B,references:[{type:'task',id:ra},{type:'update',id:up},{type:'note',id:foreign}]}});
  assert.equal(res.status,200);const data=await res.json();
  assert.deepEqual(data.sources,[{number:1,type:'update',id:up,title:'Contrato',date:today,teamId,recordId:ra}]);
  assert.deepEqual(app.log.rpc.map(r=>r.p_action),['refs','chat']);
  assert.equal(app.log.rpc[1].p_args.memberId,B);
});
test('el corte de un día excluye las actualizaciones posteriores incluso al reabrir citas de un turno previo',async()=>{
  const app=rig({answer(body,round) {
    if(round===1) {
      assert.ok(!JSON.stringify(body.input).includes('Recibí el borrador'));
      return {type:'function_call',name:'consultar_equipo',call_id:'c',arguments:JSON.stringify(query({from:'2020-01-01',to:'2030-01-01'}))};
    }
    const payload=JSON.parse(body.input.at(-1).output);assert.equal(payload.total,2);assert.equal(payload.counts.update,0);
    assert.ok(!JSON.stringify(payload).includes('Recibí el borrador'));
    return {type:'message',content:[{type:'output_text',text:'Dos aportes.'}]};
  }});
  const resp=await app.run({message:'¿Qué se hizo ayer?',team:{teamId,references:[{type:'update',id:up}]}});
  assert.equal(resp.status,200);
});

test('una consulta del período visible pide solo ese rango en el servidor y conserva los eventos del espacio',async()=>{
  const event={id:uuid(20),teamId,authorId:A,authorName:'Ana',title:'Reunión del equipo',startDate:day,endDate:today,startTime:'11:00',endTime:'11:20'};
  const team={...snapshot(),events:[event]};
  const app=rig({team,answer(body,round) {
    if (round===1) return {type:'function_call',name:'consultar_equipo',call_id:'c',arguments:JSON.stringify(query({type:'event'}))};
    const result=JSON.parse(body.input.at(-1).output);
    assert.equal(result.total,1);assert.equal(result.records[0].title,event.title);
    return {type:'message',content:[{type:'output_text',text:'Hay una reunión [1].'}]};
  }});
  const res=await app.run({message:'¿Qué reuniones hay en el período visible?',team:{teamId,period:{from:today,to:today}}});
  assert.equal(res.status,200);const body=await res.json();
  assert.equal(body.sources[0].type,'event');
  assert.equal(app.log.rpc[0].p_action,'meta');
  assert.deepEqual(app.log.rpc[1].p_args,{teamId,from:today,to:today,kind:'event',limit:80,offset:0});
});

test('un saludo sin herramientas ni referencias lee sólo el catálogo del espacio',async()=>{
  const app=rig();assert.equal((await app.run()).status,200);
  assert.deepEqual(app.log.rpc,[{p_action:'meta',p_args:{teamId}}]);
});

test('una consulta demasiado extensa identifica la cobertura parcial en vez de afirmar un total',async()=>{
  const app=rig({large:true,answer(body,round){
    if (round===1) return {type:'function_call',name:'consultar_equipo',call_id:'c',arguments:JSON.stringify(query())};
    const result=JSON.parse(body.input.at(-1).output);
    assert.equal(result.incompleto,true);assert.ok(!Object.hasOwn(result,'total'));assert.ok(!Object.hasOwn(result,'taskMinutes'));
    return {type:'message',content:[{type:'output_text',text:'Podemos acotar por fecha.'}]};
  }});
  assert.equal((await app.run({message:'¿Cuáles son todas las actividades desde el inicio del equipo?'})).status,200);
  assert.deepEqual(app.log.rpc.filter(r=>r.p_action==='chat').map(r=>r.p_args.offset),[0,80,160]);
});

test('el cálculo de dedicación envía filtros al servidor y evita paginar los registros del equipo',async()=>{
  const app=rig({answer(body,round) {
    if (round===1) return {type:'function_call',name:'consultar_equipo',call_id:'metric',arguments:JSON.stringify(query({type:'metrics',goal:'Financiamiento',status:'Culminado'}))};
    const result=JSON.parse(body.input.at(-1).output);
    assert.equal(result.metrics.taskCount,517);assert.equal(result.metrics.spaceMinutes,240);assert.deepEqual(result.records,[]);
    return {type:'message',content:[{type:'output_text',text:'Constan 517 actividades.'}]};
  }});
  const res=await app.run({message:'¿Cuánto tiempo registré en el período visible?',team:{teamId,memberId:A,period:{from:day,to:today}}});
  assert.equal(res.status,200);
  assert.deepEqual(app.log.rpc.map(r=>r.p_action),['meta','metrics']);
  assert.deepEqual(app.log.rpc[1].p_args,{teamId,from:day,to:today,memberId:A,goalId:g,status:'Culminado'});
});

for (const [label,handler] of [['modular',createHandler],['editor de Supabase',dashboardHandler]]) {
  test(label+' consulta la licencia del integrante con su JWT, por solapamiento, conservando el trabajo de ese día',async()=>{
    const absence=(id,kind)=>({userId:id,from:'2026-11-28',to:'2026-12-05',kind,detail:'dato que no viaja'});
    const app=rig({handler,absences:[absence(B,'leave'),absence(A,'vacation'),absence(foreign,'vacation')],
      answer(body,round) {
        assert.ok(!JSON.stringify(body).includes('dato que no viaja'));
        const call=(type)=>({type:'function_call',name:'consultar_equipo',call_id:'c'+round,arguments:JSON.stringify(query({type,author:B,from:day,to:day}))});
        if(round===1) return call('availability');
        const result=JSON.parse(body.input.at(-1).output);
        if(round===2) {
          assert.equal(result.total,1);assert.deepEqual(result.periodos,[{integrante:'Leonor',integranteId:B,tipo:'Licencia',desde:'2026-11-28',hasta:'2026-12-05'}]);
          return call('task');
        }
        assert.equal(result.taskMinutes,30);assert.equal(result.total,1);
        return {type:'message',content:[{type:'output_text',text:'Leonor tenía licencia y registró 30 minutos.'}]};
      }});
    const res=await app.run({message:'¿Qué estuvo registrado el '+day+' para Leonor?',team:{teamId,memberId:B,period:{from:'2026-11-01',to:'2026-11-02'}}});
    assert.equal(res.status,200);
    assert.deepEqual(app.log.rpc[1],{p_team_id:teamId,p_user_id:B,p_from:day,p_to:day});
  });
}
test('una consulta de ausencias no amplía el integrante seleccionado ni interpreta perder permisos como disponibilidad',async()=>{
  const call=(author)=>({type:'function_call',name:'consultar_equipo',call_id:'a',arguments:JSON.stringify(query({type:'availability',author,from:day,to:day}))});
  const wrong=rig({absences:[],answer(body,n){if(n===1)return call(A);assert.match(JSON.parse(body.input.at(-1).output).error,/integrante/);}});
  assert.equal((await wrong.run({message:'¿Quién está de vacaciones?',team:{teamId,memberId:B}})).status,200);
  assert.equal(wrong.log.rpc.length,1);
  const revoked=rig({absences:[],absenceStatus:403,answer(){return call('@me');}});
  assert.equal((await revoked.run({message:'¿Qué ausencias figuran el '+day+'?'})).status,403);
  assert.equal(revoked.log.ai.length,1);
});

test('preparar el día de un integrante incorpora de entrada el medio día del perfil que solapa la fecha solicitada',async()=>{
  const tomorrow='2026-12-03';
  const app=rig({absences:[{userId:B,from:tomorrow,to:tomorrow,kind:'half',slot:'pm'}],answer(body) {
    const evidence=body.input.find(item=>typeof item.content==='string' && item.content.startsWith('Disponibilidad de perfiles del equipo'));
    assert.ok(evidence);assert.match(evidence.content,/Medio día libre/);assert.match(evidence.content,/tarde/i);
    assert.match(evidence.content,/Leonor/);
  }});
  assert.equal((await app.run({message:'¿Qué debería hacer mañana?',team:{teamId,memberId:B}})).status,200);
  assert.deepEqual(app.log.rpc.find(call=>call.p_team_id),{p_team_id:teamId,p_user_id:B,p_from:tomorrow,p_to:tomorrow});
});
