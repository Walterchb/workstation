const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const window={};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/chat-history.js'),'utf8'),{window});
const clean=value=>JSON.parse(JSON.stringify(value));
const question=(question,extra={})=>({question,answer:'Resultado',sources:new Map(),...extra});

test('Equipo conserva las últimas preguntas sin citas y referencias verificables del equipo seleccionado',()=>{
  const other={type:'task',id:'otro-registro',title:'Otro equipo',teamId:'otro'};
  const here={type:'task',id:'registro',title:'Dato del equipo',teamId:'mesa'};
  const thread={turns:['fuera','¿Qué áreas hay?','¿Y para operaciones?','x'.repeat(800),'¿Y su licencia?'].map(q=>question(q))};
  thread.turns.at(-1).answer='Dato sensible que cambió';
  thread.turns.at(-1).sources=new Map([[1,other],[2,here]]);
  const context=clean(window.JChatHistory.team(thread,'mesa'));
  assert.deepEqual(context,{questions:['¿Qué áreas hay?','¿Y para operaciones?','x'.repeat(600),'¿Y su licencia?'],
    references:[{type:'task',id:'registro'}]});
  assert.deepEqual(clean(window.JChatHistory.team({turns:[]},'mesa')),{references:[]});
});

test('Personal guarda las preguntas y vuelve a consultar respuestas compartidas, incluso las antiguas, mixtas y sin citas',()=>{
  const secret={type:'task',id:'equipo-restringido',title:'Título compartido',teamId:'team-id'};
  const mine={type:'task',id:'personal-1',title:'Actividad personal'};
  const older=question('¿Quién está ausente?',{sharedContext:true,answer:'Respuesta compartida anterior [1]',sources:new Map([[1,secret]])});
  const turn=question('¿Y qué puede esperar?',{sharedContext:true,answer:'Respuesta compartida derivada'});
  const days=Array.from({length:4},(_,i)=>question('consulta personal '+i,{answer:'Se registró [1]',sources:new Map([[1,mine]])}));
  const mixed=question('¿Qué hicimos ambos?',{sharedContext:true,answer:'Respuesta compartida mixta [1] [2]',sources:new Map([[1,mine],[2,secret]])});
  const data=clean(window.JChatHistory.personal({turns:[older,...days,turn,mixed]},s=>s.title));
  assert.deepEqual(data.history.slice(-2),[{role:'user',content:turn.question},{role:'user',content:mixed.question}]);
  assert.ok(data.history.some(r=>r.role==='assistant' && r.content.includes('Actividad personal')));
  assert.deepEqual(data.memory.sources,[{type:mine.type,id:mine.id,title:mine.title}]);
  assert.ok(data.memory.topics.includes(older.question));
  assert.doesNotMatch(JSON.stringify(data),/Respuesta compartida|equipo-restringido|Título compartido/);
});
