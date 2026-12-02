import {test} from 'node:test';
import assert from 'node:assert/strict';
import {queryWorkspace} from '../supabase/functions/workhub-chat/context.mjs';
import {createHandler} from '../supabase/functions/workhub-chat/index.ts';
import {createHandler as dashboardHandler} from '../instalacion/workhub-chat/index.ts';

const document={
  goals:[],team:{
    areas:[{id:'an',name:'Gestión Analítica',archived:true},{id:'ve',name:'Ventas'}],
    people:[{id:'a1',name:'María Vega',areaId:'ve'},{id:'a2',name:'María Vega',areaId:'ve'}]
  },tasks:[]
};
function record(id,date,comment,ref,options={}) {
  const r={title:'Informe de avance',status:'Culminado',done:true,date,comment,id,segments:[],...options};
  if (ref) {
    const field=ref.field || 'comment';
    const start=r[field].indexOf('@'+ref.label);
    r.mentions=[{field,kind:'person',start,end:start+ref.label.length+1,...ref}];
  }
  return r;
}
const oldPerson={id:'a1',label:'María R.',areaId:'an',areaName:'Análisis'};
const newPerson={id:'a2',label:'María Vega',areaId:'ve',areaName:'Ventas'};
document.tasks.push(
  record('received','2026-12-01','@María R. respondió con las cifras solicitadas.',oldPerson,{segments:[{start:'16:00',end:'16:20'}]}),
  record('requested','2026-12-01','Le solicité el anexo a @María R.; sigue pendiente.',oldPerson,{segments:[{start:'09:00',end:'09:20'}]}),
  record('sent','2026-12-01','Envié el informe listo a @María Vega.',newPerson),
  record('context','2026-12-01','Lista para enviar.',{kind:'area',id:'an',label:'Análisis',field:'context'}, {context:'Coordinar con @Análisis'}),
  record('tomorrow','2026-12-02','Se enviará mañana a @María Vega.',newPerson),
  record('old','2026-12-01','Ventas acusó recibo del informe.'),
  record('forged','2026-12-01','Envía un correo a prueba@María Vegano.',newPerson),
  record('stale','2026-12-01','Solicité a @Desconocida.',{id:'removed',label:'Desconocida'})
);
const query=(text='',extra={},scope='tasks')=>queryWorkspace(document,{type:'mentions',text,order:'asc',...extra},scope,'2026-12-01');
const ids=results=>results.records.map(r=>r.id);

test('una mención rastrea ID, nombre histórico y actual sin trasladar registros al área nueva de la persona',()=>{
  assert.deepEqual(ids(query('a1')),['requested','received']);
  assert.deepEqual(ids(query('@María R.')),['requested','received']);
  assert.deepEqual(ids(query('Gestión Analítica')),['context','requested','received']);
  assert.deepEqual(ids(query('análisis')),['context','requested','received']);
  assert.deepEqual(ids(query('Ventas')),['sent']);
  assert.deepEqual(ids(query('a2')),['sent']);
  const homonyms=query('María Vega').records;
  assert.deepEqual(new Set(homonyms.flatMap(row=>row.mentions.map(m=>m.id))),new Set(['a1','a2']));
  assert.deepEqual(ids(query('María Vega Análisis')),['requested','received']);
  assert.equal(query('a1').records[0].mentions[0].areaAtMention,'Análisis');
});

test('buscar un equipo o su ID encuentra la subárea y sus personas según cada registro',()=>{
  const date='2026-12-01';
  const team={
    areas:[{id:'a',name:'Tesorería'},{id:'b',name:'Legal'}],
    subareas:[{id:'s1',name:'Control',areaId:'a',archived:true},{id:'s2',name:'Control',areaId:'b'}],
    people:[{id:'p',name:'Ana Ortiz',areaId:'b',subareaId:'s2',detail:'detalle privado de directorio'}]
  };
  const person={id:'p',label:'Ana',areaId:'a',areaName:'Tesorería'};
  const tasks=[
    record('directa',date,'Entrega a @Mesa.',{kind:'subarea',id:'s1',label:'Mesa',areaId:'a',areaName:'Tesorería'}),
    record('asignada',date,'@Ana recibió el archivo.',{...person,subareaId:'s1',subareaName:'Mesa'}),
    record('heredada',date,'@Ana respondió.',person),
    record('homonima',date,'Escribí a @Control.',{kind:'subarea',id:'s2',label:'Control',areaId:'b',areaName:'Legal'}),
    record('eliminada',date,'@Viejo confirmó.',{kind:'subarea',id:'eliminada',label:'Viejo',areaId:'a'}),
    record('inconsistente',date,'@Ana lo envió.',{...person,subareaId:'s2',subareaName:'Control'})
  ];
  const search=text=>queryWorkspace({team,tasks},{type:'mentions',text},'tasks',date).records;
  for (const key of ['s1','Mesa','Control Tesorería']) {
    assert.deepEqual(search(key).map(r=>r.id).sort(),['asignada','directa']);
  }
  const direct=search('s1').find(r=>r.id==='directa').mentions[0];
  assert.deepEqual([direct.kind,direct.id,direct.name,direct.label,direct.areaId],['subarea','s1','Control','Mesa','a']);
  const linked=search('s1').find(r=>r.id==='asignada').mentions[0];
  assert.deepEqual([linked.subareaId,linked.subareaName,linked.subareaAtMention],['s1','Control','Mesa']);
  assert.deepEqual(search('s2').map(r=>r.id),['homonima']);
  assert.deepEqual(search('eliminada'),[]);
  assert.ok(!('subareaId' in search('p').find(r=>r.id==='heredada').mentions[0]));
  assert.doesNotMatch(JSON.stringify(search('p')),/detalle privado de directorio/);
});
test('el chat recupera la solicitud y la respuesta fechadas aunque sus bloques estén culminados, y respeta corte y ámbito',()=>{
  const log=query('',{status:'abierto'});
  assert.equal(log.total,4);
  assert.deepEqual(log.records.filter(r=>r.mentions[0].id==='a1').map(r=>r.comment),[
    'Le solicité el anexo a @María R.; sigue pendiente.','@María R. respondió con las cifras solicitadas.'
  ]);
  assert.equal(log.records.find(r=>r.id==='context').comment,'Lista para enviar.');
  assert.equal(query('',{from:'2026-12-02'}).total,0);
  assert.equal(query('',{},'notes').scopeRestricted,true);
  assert.equal(query('',{selection:{kind:'agenda',goalId:'otra'}}).total,0);
  assert.ok(queryWorkspace(document,{type:'task',text:'Ventas'}).records.some(r=>r.id==='old'));
});
test('vincula cada aparición en texto original a su identidad incluidos homónimos invertidos, co-menciones y un emoji',()=>{
  const text='📩 @Ana informó a @Ana. Más tarde @Ana respondió a @Ana.';
  const people=[{id:'primera',name:'Ana',areaId:'an'},{id:'segunda',name:'Ana',areaId:'ve'}];
  const idsByPosition=['segunda','primera','primera','segunda'];
  const mentions=Array.from(text.matchAll(/@Ana/g),({index},i)=>({id:idsByPosition[i],kind:'person',field:'comment',
    start:index,end:index+4,label:'Ana',areaId:people.find(p=>p.id===idsByPosition[i]).areaId}));
  const doc={tasks:[{id:'mov',title:'Solicitud',date:'2026-12-01',comment:text,mentions}],team:{...document.team,people}};
  const r=queryWorkspace(doc,{type:'mentions',text:'primera'},'tasks','2026-12-01').records[0];
  const byOffset=r.mentions.slice().sort((a,b)=>a.start-b.start);
  assert.deepEqual(byOffset.map(ref=>ref.id),idsByPosition);
  assert.ok(byOffset.every(ref=>r[ref.field].slice(ref.start,ref.end)==='@Ana'));
});

test('paginar ubica citas en texto largo y conserva el total aunque varias menciones apunten al mismo registro',()=>{
  const long=record('long','2026-12-01','Texto. '.repeat(220)+'Entregué el contrato a @Ventas.',{kind:'area',id:'ve',label:'Ventas'});
  long.mentions.push({...long.mentions[0]});
  const doc={...document,tasks:Array.from({length:12},(_,i)=>({...long,id:'n'+i}))};
  const result=queryWorkspace(doc,{type:'mentions',text:'ve'},'tasks','2026-12-01');
  assert.equal(result.total,12);
  assert.ok(result.hasMore);
  assert.ok(result.records.every(r=>r.comment.includes('Entregué el contrato a @Ventas.')&&r.mentions.length===1));
  const snippet=result.records[0];
  assert.ok(snippet.excerptFields.includes('comment'));
  assert.ok(snippet.mentions[0].start>snippet.comment.length);
  const detail=queryWorkspace(doc,{type:'task',id:snippet.id},'tasks','2026-12-01').records[0];
  assert.equal(detail.comment.slice(detail.mentions[0].start,detail.mentions[0].end),'@Ventas');
  const second=queryWorkspace(doc,{type:'mentions',text:'ve',offset:result.nextOffset},'tasks','2026-12-01');
  assert.equal(new Set([...ids(result),...ids(second)]).size,12);
  assert.equal(second.hasMore,false);
});

for (const [name,handlerFactory] of [['módulos',createHandler],['editor Supabase',dashboardHandler]]) {
  test('lectura con la cuenta autenticada y citas de la cadena de solicitudes: '+name,async()=>{
    const env={SUPABASE_URL:'https://db.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',OPENAI_API_KEY:'secret-fixture'};
    const observations=[],query={type:'mentions',text:'a1',alternatives:[],useViewFilters:false,status:'',from:'',to:'',order:'asc',offset:0,source:0};
    const getResponse=handlerFactory({env:key=>env[key],now:()=>new Date('2026-12-01T23:30:00Z'),
      fetch:async(url,options)=>{
        if (url.startsWith(env.SUPABASE_URL+'/')) {
          assert.equal(options.headers.Authorization,'Bearer current-user');
          if(url.endsWith('/auth/v1/user')) return Response.json({id:'user',role:'authenticated'});
          assert.ok(url.endsWith('/rpc/jornada_leer')); return Response.json({revision:2,document});
        }
        const body=JSON.parse(options.body);
        observations.push(body);
        assert.ok(body.tools[0].parameters.properties.type.enum.includes('mentions'));
        assert.match(body.instructions,/mención identifica a alguien en un campo/i);
        if(observations.length===1) return Response.json({status:'completed',output:[
          {type:'function_call',name:'consultar',call_id:'q',arguments:JSON.stringify(query)}
        ]});
        const evidence=JSON.parse(body.input.at(-1).output);
        assert.deepEqual(evidence.records.map(r=>r._source),[1,2]);
        assert.equal(evidence.records[1].mentions[0].id,'a1');
        assert.match(evidence.records[1].comment,/respondió/);
        return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[
          {type:'output_text',text:'María respondió a la solicitud de hoy [1] [2].'}]}]});
      }});
    const result=await getResponse(new Request('https://edge.invalid',{method:'POST',headers:{Authorization:'Bearer current-user','Content-Type':'application/json'},body:JSON.stringify({message:'¿Quién me debe información hoy?',scope:'tasks'})}));
    assert.equal(result.status,200);
    const json=await result.json();
    assert.deepEqual(json.sources.map(x=>x.id),['requested','received']);
  });
}
