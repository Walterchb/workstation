import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler as modular} from '../supabase/functions/workhub-chat/index.ts';
import {createHandler as standalone} from '../instalacion/workhub-chat/index.ts';

const id=n=>'daee926a-a3e0-4bc1-b0d0-'+String(n).padStart(12,'0');
const uid=id(1),group=id(2),other=id(3);
const service={SUPABASE_URL:'https://fixture.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test',OPENAI_API_KEY:'fake',OPENAI_MODEL:'gpt-4.1-mini'};
const task=(n,date,comment)=>({id:id(n),date,title:'Entrega del padrón',status:'Culminado',comment,segments:[{start:'13:00',end:'13:30'}]});
const document={goals:[],vacations:[{kind:'vacation',from:'2026-11-01',to:'2026-12-27'}],
  tasks:[task(5,'2026-10-30','Solicité a Legal el visto bueno del padrón.'),
    task(6,'2026-12-29','Recibí la conformidad. Falta remitir la versión final.'),
    task(7,'2027-01-04','Este dato es futuro y privado.')],profile:{note:'código reservado'}};
const usage={input_tokens:1000,input_tokens_details:{cached_tokens:100},output_tokens:100,output_tokens_details:{reasoning_tokens:60}};
const finish=(text='Respuesta de prueba')=>Response.json({status:'completed',usage,output:[{type:'message',content:[{type:'output_text',text}]}]});
const call=(data={})=>Response.json({status:'completed',usage,output:[{type:'function_call',call_id:'read',name:'consultar',
  arguments:JSON.stringify({type:'task',text:'',from:'',to:'',order:'desc',source:0,offset:0,status:'',...data})}]});

function harness(handler,provider) {
  const rounds=[],reads=[];
  const fn=handler({env:key=>service[key],now:()=>new Date('2026-12-30T16:00:00Z'),fetch:async(url,init)=>{
    if(url.endsWith('/auth/v1/user'))return Response.json({id:uid,role:'authenticated'});
    const body=JSON.parse(init.body);
    if(url==='https://api.openai.com/v1/responses') {
      rounds.push(body);
      return provider(body,rounds.length);
    }
    assert.equal(init.headers.Authorization,'Bearer caller');
    reads.push({url,body});
    if(url.endsWith('/rpc/jornada_leer'))return Response.json({revision:1,document});
    if(url.endsWith('/rpc/workance_absences')) {
      return Response.json({teamId:group,from:body.p_from,to:body.p_to,absences:[{userId:uid,...document.vacations[0]}]});
    }
    if(url.endsWith('/rpc/workance_space')) {
      const shared={id:group,name:'Operaciones',role:'member',goals:[],members:[{id:uid,name:'Alicia'},{id:other,name:'Sonia'}],revision:2};
      return Response.json({...shared,records:body.p_action==='meta'?[]:[
        {id:id(15),authorId:other,kind:'activity',data:task(15,'2026-12-12','Sonia envió la nueva versión.')},
        {id:id(16),authorId:other,kind:'activity',data:task(16,'2026-12-29','Evento posterior al periodo.')}]});
    }
    throw Error('unexpected RPC');
  }});
  return {rounds,reads,run:(body,stream=false,headers={})=>fn(new Request(service.SUPABASE_URL+'/functions/v1/workhub-chat',{method:'POST',
    headers:{Authorization:'Bearer caller','Content-Type':'application/json',Accept:stream?'application/x-ndjson':'application/json',...headers},body:JSON.stringify(body)}))};
}

for(const [version,handler] of [['modular',modular],['instalación',standalone]]) {
  test(version+' entrega una respuesta completa al navegador anterior con selector y admite SSE al actualizar',async()=>{
    for (const model of ['gpt-6.2-sol','gpt-6.3-astra','gpt-6.2-astra-pro']) {
      const headers={Origin:'https://workance.example'};
      for(const sse of [false,true]) {
        const app=harness(handler,(_,n)=>n===1?call():finish('Entrega [1]'));
        const res=await app.run({message:'Busca el padrón',model,viewContext:{}},true,
          sse?{...headers,Accept:'text/event-stream, application/json'}:headers);
        assert.equal(res.status,200);
        assert.equal(res.headers.get('access-control-allow-origin'),'*');
        assert.equal(res.headers.get('content-type').split(';')[0],sse?'text/event-stream':'application/json');
        let answer;
        if(sse) {
          const events=(await res.text()).split('\n\n');
          assert.match(events.shift(),/^:/);
          const data=events.filter(line=>line.startsWith('data: ')).map(line=>JSON.parse(line.slice(6)));
          assert.deepEqual(data.map(row=>row.type),['status','done']);
          answer=data.at(-1);
        } else answer=await res.json();
        assert.equal(answer.answer,'Entrega [1]');
        assert.equal(answer.sources.length,1);
        assert.equal(answer.usage.rounds,2);
        assert.equal(app.rounds.length,2);
        assert.equal(!!app.rounds[1].stream,sse);
      }
    }
  });
  test(version+' transmite por SSE un rechazo explícito sin confundirlo con una caída de red',async()=>{
    const app=harness(handler,()=>Response.json({error:{code:'model_not_found'}},{status:403}));
    const res=await app.run({message:'Hola',model:'gpt-6.3-astra'},true,
      {Origin:'https://workance.example',Accept:'text/event-stream, application/json'});
    const data=(await res.text()).split('\n\n').filter(line=>line.startsWith('data: '));
    assert.equal(data.length,1);
    assert.equal(JSON.parse(data[0].slice(6)).code,'CHAT_MODEL');
    assert.equal(app.rounds.length,1);
  });
  for(const [choice,model,reasoning,total] of [
    ['gpt-6.2-sol','gpt-6.2-sol',{effort:'medium'},0.00562],
    ['gpt-6.3-astra','gpt-6.3-astra',{effort:'high'},0.02248],
    ['gpt-6.2-astra-pro','gpt-6.2-astra',{effort:'high',mode:'pro'},0.02248]
  ]) test(version+' mantiene '+choice+' al buscar y contestar, con los precios efectivos',async()=>{
    const app=harness(handler,(_,n)=>n===1?call():finish('Detalle [1]'));
    const res=await app.run({message:'Busca lo registrado',model:choice},true);
    const events=(await res.text()).trim().split('\n').map(line=>JSON.parse(line));
    const last=events.at(-1);
    assert.equal(last.type,'done');
    assert.equal(last.usage.model,model);
    assert.equal(last.usage.costUsd,total);
    assert.equal(app.rounds.length,2);
    for(const round of app.rounds){
      assert.equal(round.model,model);
      assert.deepEqual(round.reasoning,reasoning);
      assert.equal(round.store,false);
      assert.ok(round.max_output_tokens>=8192);
    }
  });
  test(version+' respeta el modelo configurado en clientes antiguos y rechaza parámetros ajenos',async()=>{
    const app=harness(handler,()=>finish());
    for(const invalid of [{model:'gpt-6.3-astra-pro'},{model:'gpt-6.2-astra',reasoning:{mode:'pro'}},{model:{}},{model:null},{model:'__proto__'}])
      assert.equal((await app.run({message:'Hola',...invalid})).status,400);
    assert.equal(app.rounds.length,0);
    await app.run({message:'Hola'});
    assert.equal(app.rounds[0].model,'gpt-4.1-mini');
    assert.equal(app.rounds[0].reasoning,undefined);
  });
  test(version+' da un error visible ante permisos o modelo no disponible, sin sustituirlo',async()=>{
    const app=harness(handler,()=>Response.json({error:{code:'unsupported_value',param:'reasoning.mode',message:'private text'}},{status:400}));
    const res=await app.run({message:'Hola',model:'gpt-6.2-astra-pro'});
    const body=await res.json();
    assert.equal(body.code,'CHAT_MODEL');
    assert.doesNotMatch(body.message,/private text/);
    assert.equal(app.rounds.length,1);
  });
  test(version+' conserva el costo ante un límite de razonamiento y explica cómo continuar',async()=>{
    const app=harness(handler,()=>Response.json({status:'incomplete',usage,incomplete_details:{reason:'max_output_tokens'},output:[]}));
    const res=await app.run({message:'Hola',model:'gpt-6.3-astra'});
    const body=await res.json();
    assert.equal(body.code,'CHAT_OUTPUT_LIMIT');
    assert.equal(body.usage.costUsd,0.01124);
  });
  test(version+' enlaza una solicitud anterior a la ausencia con la respuesta y permite abrir la fuente previa',async()=>{
    const app=harness(handler,(_,n)=>n===1?call({source:1}):finish('Primera solicitud [1]. Recibida [2].'));
    const res=await app.run({message:'Volví de mis vacaciones, ¿qué debo retomar hoy?',model:'gpt-6.3-astra',sharedHistorySafe:true});
    const body=await res.json();
    const facts=JSON.stringify(app.rounds[0].input);
    assert.match(facts,/Solicité a Legal/);
    assert.match(facts,/Recibí la conformidad/);
    assert.doesNotMatch(facts,/futuro y privado|código reservado/);
    assert.match(app.rounds[1].input.at(-1).output,/Solicité a Legal/);
    assert.deepEqual(body.sources.map(s=>s.date),['2026-10-30','2026-12-29']);
  });
  test(version+' desde Personal delimita el trabajo solicitado al equipo con las fechas de Mi perfil',async()=>{
    const app=harness(handler,()=>finish());
    await app.run({message:'¿Qué avanzó mi equipo durante mis vacaciones?',sharedHistorySafe:true});
    const request=app.rounds[0];
    assert.deepEqual(request.tool_choice,{type:'function',name:'explorar_workance'});
    const inputs=JSON.stringify(request.input);
    assert.match(inputs,/2026-11-01/);
    assert.match(inputs,/2026-12-27/);
    assert.doesNotMatch(inputs,/Solicité a Legal|futuro y privado|código reservado/);
  });
  test(version+' prioriza con la agenda y los antecedentes sin atribuir al usuario las vacaciones de otra persona',async()=>{
    const app=harness(handler,()=>finish());
    await app.run({message:'¿Qué debo retomar hoy según mis pendientes, las respuestas recibidas y mi agenda?'});
    const inputs=JSON.stringify(app.rounds[0].input);
    assert.match(inputs,/Datos de planificación/);
    assert.match(inputs,/Solicité a Legal/);
    assert.match(inputs,/Recibí la conformidad/);
    assert.doesNotMatch(inputs,/futuro y privado|código reservado/);
    await app.run({message:'¿Qué debo retomar después de las vacaciones de Sonia?'});
    assert.doesNotMatch(JSON.stringify(app.rounds[1].input),/2026-11-01|2026-12-27/);
  });
  test(version+' en el equipo verifica la ausencia del usuario y el trabajo de otros dentro del corte',async()=>{
    const app=harness(handler,()=>finish('Sonia envió la nueva versión [1].'));
    const res=await app.run({message:'¿Qué avanzó mi equipo mientras estuve de vacaciones?',model:'gpt-6.2-astra-pro',team:{teamId:group}});
    const body=await res.json();
    assert.equal(app.rounds[0].model,'gpt-6.2-astra');
    assert.deepEqual(app.rounds[0].reasoning,{effort:'high',mode:'pro'});
    const inputs=JSON.stringify(app.rounds[0].input);
    assert.match(inputs,/Sonia envió/);
    assert.doesNotMatch(inputs,/posterior al periodo|código reservado/);
    assert.equal(body.sources[0].teamId,group);
    assert.equal(app.reads.some(r=>r.url.endsWith('jornada_leer')),false);
    assert.equal(app.reads.find(r=>r.url.endsWith('workance_absences')).body.p_user_id,uid);
  });
}
