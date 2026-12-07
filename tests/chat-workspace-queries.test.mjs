import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../supabase/functions/workhub-chat/index.ts';

const uuid=n=>'3ec8ed3e-4583-4051-a000-'+String(n).padStart(12,'0');
const viewer=uuid(1),beatriz=uuid(2),aurora=uuid(3),orbita=uuid(4),foreign=uuid(5);
const day='2027-02-10';
const personName='ÁVILA, BEATRIZ';
const env={SUPABASE_URL:'https://project.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',OPENAI_API_KEY:'fixture'};
const areas=[{
  ownerId:beatriz,ownerName:personName,
  area:{id:'res',name:'Investigación',scope:'internal',archived:false},
  subareas:[{id:'n',name:'Mesa Norte',areaId:'res',archived:false}],
  people:[
    {id:'b',name:'Beatriz Ávila',role:'Coordinadora de laboratorio',email:'bea@workance.invalid',areaId:'res',subareaId:'n',archived:false},
    {id:'e',name:'Mara Lozano',role:'Asesora externa',email:'mara@outside.invalid',areaId:'res',subareaId:'n',archived:false}
  ]
}];
const document={
  version:1,profile:{name:'LECTORA, ANA'},tasks:[],goals:[],notes:[{id:'secreto',title:'MARCADOR_PRIVADO_PERSONAL'}],
  vacations:[{id:'legado',from:'2027-04-17',to:'2027-04-25'},{id:'anterior',kind:'leave',from:'2027-01-01',to:'2027-01-01'}],
  team:{areas:[{id:'priv',name:'Laboratorio personal',archived:false}],subareas:[],people:[]}
};
const teams=[{id:aurora,name:'Aurora',role:'member'},{id:orbita,name:'Órbita',role:'member'}];
const myself={id:viewer,name:'LECTORA, ANA',email:'ana@workance.invalid',role:'member'};
const other={id:beatriz,name:personName,email:'bea@workance.invalid',role:'member'};
const records=[{
  id:uuid(7),kind:'activity',authorId:beatriz,authorName:personName,goalId:uuid(8),threadId:uuid(7),updates:[],
  data:{date:day,title:'Validar inventario de reactivos',comment:'Queda pendiente el lote ámbar.',status:'En proceso',segments:[{start:'09:00',end:'09:20'}]}
},{
  id:uuid(9),kind:'activity',authorId:beatriz,authorName:personName,goalId:uuid(8),threadId:uuid(9),updates:[],
  data:{date:day,title:'Seguimiento de revisiones',comment:'A @Mara Lozano le solicité las actas certificadas; sigue pendiente su respuesta.',
    mentions:[{id:'e',kind:'person',areaId:'res',subareaId:'n',label:'Mara Lozano',field:'comment',start:2,end:14}],
    status:'En proceso',segments:[]}
}];
const periods=[{userId:beatriz,name:personName,from:day,to:day,kind:'half',slot:'pm'}];
const meta=id=>({id,name:id===aurora?'Aurora':'Órbita',role:'member',members:id===aurora?[myself,other]:[myself],
  goals:id===aurora?[{id:uuid(8),title:'Acreditación'}]:[],revision:2,records:[],events:[]});
const frame=result=>Response.json({status:'completed',output:[result]});
const answer=text=>({type:'message',role:'assistant',content:[{type:'output_text',text}]});
const q=(op,extra={})=>({op,team:'',kind:'',text:'',person:'',area:'',subarea:'',from:'',to:'',slot:'',offset:0,...extra});
const called=(args,n)=>({type:'function_call',name:'explorar_workance',call_id:'read-'+n,arguments:JSON.stringify(args)});

function scenario(options={}) {
  const reads=[],provider=[],outputs=[];
  const handler=createHandler({env:key=>env[key],now:()=>new Date(day+'T18:30:00Z'),fetch:async(url,init)=>{
    if (url==='https://api.openai.com/v1/responses') {
      const payload=JSON.parse(init.body);
      provider.push(payload);
      if(options.narrow) assert(!payload.tools.some(t=>t.name==='explorar_workance'));
      else assert(payload.tools.some(t=>t.name==='explorar_workance'));
      assert.doesNotMatch(JSON.stringify(payload),/MARCADOR_PRIVADO_PERSONAL|INVITACION_AJENA|SECRETO_BD/);
      const last=payload.input.at(-1);
      if(last?.type==='function_call_output') outputs.push(JSON.parse(last.output));
      const next=options.steps?.[provider.length-1];
      if(options.narrow && next) {
        const allowed={type:'note',text:'vacaciones de Beatriz',from:'',to:'',source:0,status:'',offset:0,order:'relevance'};
        return frame({type:'function_call',name:'consultar',call_id:'notes',arguments:JSON.stringify(allowed)});
      }
      return frame(next?called(next,provider.length):answer('Terminé de consultar los registros disponibles.'));
    }
    assert.equal(init.headers.Authorization,'Bearer fixture-actor');
    if(url.endsWith('/auth/v1/user')) return Response.json({id:viewer,role:'authenticated'});
    const fn=new URL(url).pathname.split('/').at(-1);
    const body=JSON.parse(init.body),action=body.p_action,args=body.p_args || {},teamId=args.teamId || body.p_team_id;
    reads.push({fn,action,args,teamId});
    if(fn==='jornada_leer') return Response.json({document,revision:4});
    if(fn==='workance_space' && action==='catalog') return Response.json({userId:viewer,teams,invitations:[{teamId:foreign,teamName:'INVITACION_AJENA'}]});
    if(fn==='workance_area_shares' && action==='mention-catalog') {
      return Response.json({userId:viewer,areas:areas.map(row=>({...row,teamNames:['Aurora'],people:row.people.map(({email,...otherFields})=>otherFields)}))});
    }
    if(teamId!==aurora && teamId!==orbita) return new Response('SECRETO_BD',{status:403});
    if(options.deny && options.deny===fn) return new Response('SECRETO_BD',{status:403});
    const catalog=meta(teamId);
    if(fn==='workance_space') {
      if(action==='meta' || action==='refs') return Response.json(catalog);
      if(action==='chat') {
        let rows=teamId===aurora && (!args.memberId || args.memberId===beatriz)?records:[];
        if(args.query) rows=rows.filter(row=>JSON.stringify(row.data).toLowerCase().includes(args.query.toLowerCase()));
        return Response.json({...catalog,total:rows.length,hasMore:false,records:rows});
      }
    }
    if(fn==='workance_absences') {
      const rows=teamId===aurora?periods.filter(row=>(!body.p_user_id || body.p_user_id===row.userId) &&
        row.from<=body.p_to && row.to>=body.p_from):[];
      return Response.json({teamId,from:body.p_from,to:body.p_to,absences:rows});
    }
    if(fn==='workance_member_directory') return Response.json({id:teamId,name:catalog.name,members:catalog.members});
    if(fn==='workance_area_shares' && action==='list') return Response.json({id:teamId,name:catalog.name,areas:teamId===aurora?areas:[]});
    throw Error('Unexpected fixture RPC '+fn+'/'+action);
  }});
  return {reads,provider,outputs,ask:fields=>handler(new Request('https://edge.invalid/chat',{
    method:'POST',headers:{Authorization:'Bearer fixture-actor','Content-Type':'application/json'},body:JSON.stringify({scope:'all',...(!fields.team?{sharedHistorySafe:true}:{}),...fields})
  }))};
}

test('desde Personal se puede cruzar un directorio de equipo, un medio día y el comentario de trabajo que dejó esa persona',async()=>{
  const s=scenario({steps:[
    q('directorio',{team:'Aurora',subarea:'Mesa Norte'}),
    q('disponibilidad',{team:'Aurora',person:'Beatriz',from:day,to:day}),
    q('trabajo',{team:'Aurora',kind:'task',person:'Beatriz',from:day,to:day})
  ]});
  const res=await s.ask({message:'En Aurora, ¿quién de Mesa Norte se ausenta esta tarde y qué entrega dejó pendiente?'});
  assert.equal(res.status,200);
  assert.equal(s.outputs.length,3);
  const [directory,availability,work]=s.outputs.map(v=>JSON.stringify(v));
  assert.match(directory,/Beatriz/i);
  assert.match(directory,/Mara Lozano/);
  assert.match(availability,/tarde|\bpm\b/i);
  assert.match(availability,/2027-02-10/);
  assert.match(work,/Queda pendiente el lote ámbar/);
  assert(s.reads.some(r=>r.teamId===aurora && r.fn==='workance_absences'));
  assert(!s.reads.some(r=>r.teamId===orbita && r.fn==='workance_absences'));
});

test('las vacaciones personales sin fecha explícita se pueden encontrar aunque la semana visible sea antigua',async()=>{
  const s=scenario({steps:[q('disponibilidad',{kind:'vacation'})]});
  const res=await s.ask({message:'¿Cuándo me toca salir de vacaciones?',viewContext:{view:'Semana',from:'2026-11-23',to:'2026-11-29'}});
  assert.equal(res.status,200);
  assert.match(JSON.stringify(s.outputs[0]),/2027-04-17/);
  assert.match(JSON.stringify(s.outputs[0]),/2027-04-25/);
});

test('el seguimiento del equipo conserva la pregunta de referencia aunque no haya citas y vuelve a consultar los datos',async()=>{
  const anterior='¿Cuál es el cargo de Beatriz Ávila en la subárea Mesa Norte de Investigación?';
  const s=scenario({steps:[q('disponibilidad',{person:'Beatriz',from:day,to:day})]});
  const res=await s.ask({message:'¿Y ella puede revisarlo esta tarde?',team:{teamId:aurora,questions:[anterior]}});
  assert.equal(res.status,200);
  assert(JSON.stringify(s.provider[0].input).includes(anterior));
  assert.match(JSON.stringify(s.outputs),/tarde|\bpm\b/i);
  assert(!s.reads.some(r=>r.fn==='jornada_leer'));
});

test('un equipo vacío no recibe datos personales, de otro equipo o de una invitación pendiente',async()=>{
  const s=scenario({steps:[q('disponibilidad',{from:day,to:day}),q('disponibilidad',{team:'@personal'}),q('directorio',{team:foreign})]});
  const res=await s.ask({message:'Compara las ausencias de hoy con otras áreas.',team:{teamId:orbita}});
  assert.equal(res.status,200);
  assert.equal(s.outputs.length,3);
  assert.doesNotMatch(JSON.stringify(s.outputs),/ÁVILA|Mara Lozano|2027-04-17|INVITACION_AJENA/);
  assert(!s.reads.some(r=>r.fn==='jornada_leer' || r.teamId===aurora || r.teamId===foreign));
  assert(s.reads.some(r=>r.fn==='workance_absences' && r.teamId===orbita));
  assert.notDeepEqual(s.outputs[1],s.outputs[0]);
});

test('un fallo de permisos no se trata como un equipo con cero ausencias confirmadas',async()=>{
  const s=scenario({steps:[q('disponibilidad',{from:day,to:day})],deny:'workance_absences'});
  const res=await s.ask({message:'¿Hay personas con licencia hoy?',team:{teamId:aurora}});
  const text=JSON.stringify(await res.json());
  assert.doesNotMatch(text,/SECRETO_BD/);
  if(res.ok) assert.match(JSON.stringify(s.outputs),/error|acceso|permiso|no se pud|no disponible/i);
  else {
    assert([403,502,503].includes(res.status));
    assert.match(text,/CHAT_ACCESS|CHAT_DATA/);
  }
});

test('un contacto externo aparece en el organigrama pero no se le atribuyen ausencias de otros integrantes',async()=>{
  const s=scenario({steps:[
    q('directorio',{person:'Mara Lozano'}),
    q('disponibilidad',{person:'Mara Lozano',from:day,to:day})
  ]});
  const res=await s.ask({message:'¿Qué hace Mara Lozano y estará disponible para ayudarnos esta tarde?',team:{teamId:aurora}});
  assert.equal(res.status,200);
  assert.match(JSON.stringify(s.outputs[0]),/Asesora externa/i);
  const attendance=JSON.stringify(s.outputs[1]);
  assert.doesNotMatch(attendance,/Medio día libre|ÁVILA, BEATRIZ/);
  assert.match(attendance,/integrante|cuenta|identific|coincid|perfil/i);
});

test('ante dos equipos posibles presenta los nombres para elegir sin incorporar invitaciones',async()=>{
  const s=scenario({steps:[q('disponibilidad',{team:'@equipo',from:day,to:day})]});
  const res=await s.ask({message:'¿Quién de mi equipo está de licencia hoy?'});
  assert.equal(res.status,200);
  const result=JSON.stringify(s.outputs[0]);
  assert.match(result,/Aurora/);
  assert.match(result,/Órbita/);
  assert.doesNotMatch(result,/INVITACION_AJENA/);
});

test('un cliente personal anterior no puede reenviar respuestas entre espacios al identificador de un equipo',async()=>{
  const s=scenario({steps:[q('disponibilidad',{team:'Aurora',from:day,to:day})]});
  const res=await s.ask({message:'¿Quién sale de vacaciones en mi equipo Aurora?',sharedHistorySafe:undefined,
    history:[{role:'assistant',content:'En un turno anterior hablamos del equipo.'}]});
  assert.equal(res.status,200);
  assert(!s.reads.some(r=>r.fn==='workance_absences'||(r.fn==='workance_space' && r.action==='chat')));
  assert.doesNotMatch(JSON.stringify(s.outputs),/Coordinadora de laboratorio|ÁVILA, BEATRIZ/);
});

test('una consulta limitada a Notas conserva el ámbito ante una lectura de vacaciones de una compañera',async()=>{
  const s=scenario({narrow:true,steps:[q('disponibilidad',{team:'Aurora',person:'Beatriz',from:day,to:day})]});
  const res=await s.ask({message:'¿Constan en mis notas las vacaciones de Beatriz?',scope:'notes'});
  assert.equal(res.status,200);
  assert(!s.reads.some(r=>r.fn==='workance_absences' || r.fn==='workance_member_directory'));
  assert.doesNotMatch(JSON.stringify(s.outputs),/Medio día libre|ÁVILA, BEATRIZ/);
});

test('el cruce directo por subárea conserva los contactos sin cuenta y cuenta solo la ausencia verificable',async()=>{
  const s=scenario({steps:[q('disponibilidad',{team:'Aurora',area:'Investigación',subarea:'Mesa Norte',from:day,to:day,slot:'pm'})]});
  const res=await s.ask({message:'¿Quién podría cubrir la Mesa Norte de Investigación en Aurora durante esta tarde?'});
  assert.equal(res.status,200);
  const data=s.outputs[0];
  assert.equal(data.directorio.cuentasVinculadas,1);
  assert.match(data.interpretacion,/no (?:prueba|acredita|confirma)/i);
  assert.deepEqual(data.directorio.ejemplosSinCuentaVerificada,['Mara Lozano']);
  assert.match(JSON.stringify(data),/Medio d[ií]a libre|tarde|\bpm\b/i);
  assert.equal(s.reads.find(r=>r.fn==='workance_absences')?.teamId,aurora);
});

test('un pedido a una asesora externa conserva el comentario y quién lo registró aunque ella no sea integrante',async()=>{
  const s=scenario({steps:[
    q('directorio',{team:'Aurora',kind:'person',text:'Mara Lozano'}),
    q('trabajo',{team:'Aurora',kind:'mentions',person:'Mara Lozano',from:day,to:day}),
    q('trabajo',{team:'Aurora',kind:'mentions',subarea:'Mesa Norte',from:day,to:day})
  ]});
  const res=await s.ask({message:'¿Qué le solicitamos a la asesora Mara Lozano en Aurora y sabemos si respondió?'});
  assert.equal(res.status,200);
  assert.match(JSON.stringify(s.outputs[0]),/Asesora externa/);
  const work=s.outputs[1].records;
  assert.equal(work.length,1);
  assert.match(work[0].comment,/actas certificadas; sigue pendiente su respuesta/);
  assert.equal(work[0].author,personName);
  assert.match(JSON.stringify(work[0]),/directMention/);
  assert.match(JSON.stringify(s.outputs[2].records),/affiliationAtMention/);
});

test('un identificador de equipo ajeno no llega al proveedor ni revela datos del catálogo',async()=>{
  const s=scenario();
  const res=await s.ask({message:'¿Con quién debo coordinar esta semana?',team:{teamId:foreign}});
  assert.equal(res.status,403);
  assert.equal(s.provider.length,0);
  assert(!s.reads.some(r=>r.fn==='workance_absences'||r.fn==='jornada_leer'));
});
