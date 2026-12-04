import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createHandler as modular} from '../supabase/functions/workhub-chat/index.ts';
import {createHandler as editor} from '../instalacion/workhub-chat/index.ts';
import {personalMention} from '../supabase/functions/workhub-chat/selected-mentions.mjs';
const goal={id:'g1',title:'Objetivo homónimo',description:'ficha correcta'}, person={id:'p1',name:'Ana',areaId:'a',archived:false,email:'privado@local',detail:'atributo privado'};
const doc={goals:[goal,{id:'g2',title:goal.title}],team:{areas:[{id:'a',name:'Tesorería'}],people:[person,{...person,id:'p2'}]},
  tasks:['1','2'].map((n,i)=>({id:'r'+n,title:'Actividad homónima',goalId:'g'+n,date:'2026-03-0'+n,
    comment:'A @Ana, '+(i?'incorrecta':'solicitado')+' '+n,mentions:[{id:'p'+n,kind:'person',label:'Ana',field:'comment',areaId:'a',start:2,end:6}]}))};
const team='22000000-0000-4000-8000-000000000001',member='11000000-0000-4000-8000-000000000001',
  row='44000000-0000-4000-8000-000000000001',source={id:row,type:'task'},today='2026-03-08';
const env={SUPABASE_URL:'https://fixture.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',OPENAI_API_KEY:'fixture-provider'};
const done=text=>({type:'message',content:[{type:'output_text',text}]});
function run(handler,payload,openai,options={}) {
  const membership={id:team,name:'Equipo',members:[{id:member,name:'Ana'}],role:'member',goals:[],records:[],revision:4};
  const requests=[];
  const fn=handler({env:key=>env[key],now:()=>new Date(today+'T18:00:00Z'),fetch:async(url,init)=>{
    const body=init.body && JSON.parse(init.body);
    if (url.endsWith('/auth/v1/user')) return Response.json({id:member,role:'authenticated'});
    if (url.endsWith('/jornada_leer')) {assert.equal(payload.team,undefined);return Response.json({document:options.document || doc,revision:1});}
    if (url.endsWith('/workance_space')) {
      assert.equal(init.headers.Authorization,'Bearer fixture');
      if (body.p_action==='meta') return Response.json(membership);
      assert.equal(body.p_action,'refs');assert.deepEqual(body.p_args.references,[source]);
      return Response.json({...membership,records:[{id:row,kind:'activity',authorId:member,authorName:'Ana',
        data:{title:'Reporte',date:'2026-03-04',comment:'Solo este registro',privateKey:'nunca'}}]});
    }
    if (url.endsWith('/workance_chat_mentions')) {
      requests.push(body);
      return options.denied ? new Response('',{status:403}):Response.json(options.missing?[]:[
        {kind:'activity',id:row,label:'Reporte',detail:'',revision:4,total:1,references:[source]}]);
    }
    assert.equal(url,'https://api.openai.com/v1/responses');
    return Response.json({status:'completed',output:[openai(body,requests)]});
  }});
  return fn(new Request('https://local.test/',{method:'POST',headers:{Authorization:'Bearer fixture','Content-Type':'application/json'},body:JSON.stringify(payload)}));
}
test('el contexto personal elige personas y objetivos por identidad dentro del ámbito y del período',()=>{
  for (const [kind,id] of [['activity','r1'],['goal','g1'],['person','p1']]) {
    const data=personalMention(doc,{kind,id},{scope:'all',today,period:{},offset:0});
    assert.deepEqual(data.records.map(r=>r.id),['r1']); assert.equal(data.total,1);
    assert.doesNotMatch(JSON.stringify(data),/incorrecta|privado@local|atributo privado/);
    assert.equal(personalMention(doc,{kind,id},{scope:'notes',today,period:{},offset:0}),undefined);
    assert.equal(personalMention(doc,{kind,id},{scope:'all',today,period:{from:'2026-03-02'},offset:0}).total,0);
  }
});
for (const [format,handler] of [['modular',modular],['panel',editor]]) {
  test(format+' revisa la mención en la agenda autenticada y cita la fila elegida, sin cruzar homónimos',async()=>{
    const res=await run(handler,{message:'¿Qué se solicitó a @Ana?',mentions:[{kind:'person',id:'p1'}]},body=>{
      const evidence=JSON.stringify(body.input);
      assert.match(evidence,/solicitado 1/);assert.doesNotMatch(evidence,/incorrecta|atributo privado|privado@local/);
      return done('Se solicitó el documento [1].');
    });
    assert.equal(res.status,200);
    assert.deepEqual((await res.json()).sources.map(s=>s.id),['r1']);
  });
  test(format+' conserva el aislamiento del equipo y verifica las referencias de cada mención elegida',async()=>{
    const payload={team:{teamId:team},message:'¿Qué se avanzó en //Reporte?',mentions:[{kind:'activity',id:row}]};
    const res=await run(handler,payload,(body,calls)=>{
      assert.equal(calls.length,1);assert.equal(calls[0].p_args.teamId,team);
      assert.match(JSON.stringify(body.input),/Solo este registro/);
      assert.doesNotMatch(JSON.stringify(body.input),/nunca|privado@local/);
      return done('Avance [1].');
    });
    assert.equal(res.status,200);assert.equal((await res.json()).sources[0].id,row);
    const missing=await run(handler,payload,body=>{assert.match(JSON.stringify(body.input),/disponible.*false/);return done('Referencia no disponible.');},{missing:true});
    assert.equal(missing.status,200);
    const denied=await run(handler,payload,()=>assert.fail('No debe llamar a OpenAI con acceso revocado'),{denied:true});assert.equal(denied.status,403);
  });
}
test('la herramienta de menciones pagina por índice sin abrir otro objetivo o traspasar el corte',async()=>{
  let round=0;
  const res=await run(modular,{message:'¿Qué pasó hasta 2026-03-01 en /Objetivo homónimo?',mentions:[{kind:'goal',id:'g1'}]},body=>{
    if (++round===1) return {type:'function_call',call_id:'aux',name:'leer_mencion',arguments:JSON.stringify({indice:1,offset:0,from:'2026-03-01',to:'2026-04-01'})};
    const out=JSON.parse(body.input.at(-1).output)[0];assert.equal(out.totalRegistros,1);assert.equal(out.registros[0].comment,'A @Ana, solicitado 1');
    return done('Revisado [1].');
  });
  assert.equal(res.status,200);assert.equal(round,2);
});

function groupFixture() {
  const tasks=Array.from({length:13},(_,i)=>({id:'a'+String(i+1).padStart(2,'0'),
    date:'2026-02-'+String(i+1).padStart(2,'0'),goalId:'first',title:i===0?'Revisión mensual':' REVISIO\u0301N  mensual ',
    context:'Contexto privado de la fila',comment:'Avance '+(i+1),segments:[]}));
  tasks.push({...tasks[0],id:'homonym',goalId:'second'}, {...tasks[0],id:'accent',title:'Revision mensual'},
    {...tasks[0],id:'space',kind:'space'}, {...tasks[0],id:'unique',title:'Entrega'});
  return {tasks,goals:[{id:'first',title:'Tesorería'},{id:'second',title:'Gerencia'}]};
}
test('el selector personal aplica la misma identidad que Objetivos antes de limitar coincidencias',async()=>{
  const browser=vm.createContext({});
  vm.runInContext('window=globalThis',browser);
  for (const script of ['model.js','chat-reference-data.js']) {
    vm.runInContext(readFileSync(new URL('../assets/'+script,import.meta.url),'utf8'),browser);
  }
  const ctx={user:{id:'demo'},state:groupFixture()};
  const rows=await browser.JChatReferenceData.search({ctx,kind:'activity',query:'revision'});
  assert.equal(rows.length,3);
  assert.deepEqual([...rows].map(item=>item.detail).sort(),['','Gerencia','Tesorería']);
  assert.equal(rows.find(row=>row.id==='group:a01').label,'Revisión mensual');
  const single=await browser.JChatReferenceData.search({ctx,kind:'activity',query:'entrega'});
  assert.equal(single[0].detail,'');
  assert.doesNotMatch(JSON.stringify(rows),/Contexto privado|2026-02|Avance/);
});
test('la mención agrupada conserva su alcance por objetivo, título, período y paginación',()=>{
  const document=groupFixture(),ref={kind:'activity',id:'group:a01'};
  const opts={scope:'tasks',today,period:{from:'2026-02-02',to:'2026-02-12'},offset:0};
  const first=personalMention(document,ref,opts), next=personalMention(document,ref,{...opts,offset:first.records.length});
  assert.equal(first.total,11);
  assert.deepEqual([...first.records,...next.records].map(r=>r.id),Array.from({length:11},(_,i)=>'a'+String(12-i).padStart(2,'0')));
  for (const task of document.tasks) if (/^a\d+$/.test(task.id)) task.title='Título corregido';
  assert.equal(personalMention(document,ref,opts).label,'Título corregido');
  assert.equal(personalMention(document,ref,opts).total,11);
  assert.equal(personalMention(document,{kind:'activity',id:'group:missing'},opts),undefined);
  assert.equal(personalMention(document,ref,{...opts,scope:'notes'}),undefined);
});
for (const [format,handler] of [['modular',modular],['panel',editor]]) {
  test(format+' recupera más de una jornada al consultar una actividad sin confundir objetivos',async()=>{
    const response=await run(handler,{message:'¿Cómo evolucionó //Revisión mensual?',mentions:[{kind:'activity',id:'group:a01'}]},body=>{
      const prompt=JSON.stringify(body.input); assert.match(prompt,/Avance 13/);assert.match(prompt,/Avance 12/);
      assert.match(prompt,/totalRegistros.{1,6}13/); return done('El último avance corresponde a la jornada 13 [1].');
    },{document:groupFixture()});
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).sources.map(s=>s.id),['a13']);
  });
}
