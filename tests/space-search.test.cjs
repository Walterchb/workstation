'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

test('el buscador entrega la fecha al abrir actividades y eventos, y conserva las fichas de notas y objetivos',async()=>{
  const calls=[],nodes=new Map();
  let search,live=true;
  function element(key) {
    if (!nodes.has(key)) nodes.set(key,{value:'',focus(){},replaceChildren(){},innerHTML:''});
    return nodes.get(key);
  }
  const box={setAttribute(){},querySelector:element,showModal(){this.open=true;},close(){this.open=false;},addEventListener(){}};
  const teamId='mesa';
  const env={window:null,document:{createElement:()=>box,body:{append(){}}},setTimeout:fn=>{search=fn;},clearTimeout(){}};
  env.window=env;
  env.JUI={esc:String,icon:()=>''};
  env.JCollab={readView:async(id,action)=>{
    assert.equal(id,teamId);assert.equal(action,'search');
    return {records:[{id:'a',kind:'activity',data:{title:'Entrega',date:'2026-08-23'}},
      {id:'n',kind:'note',data:{title:'Nota'}}],goals:[{id:'g',title:'Objetivo'}]};
  }};
  env.JStore={calendarSpaceRequest:async()=>({events:[{id:'e',title:'Reunión',kind:'meeting',startDate:'2026-08-24'}]})};
  env.JWorkgroups={openRecord:(_ctx,team,id)=>calls.push(['registro',team,id]),openGoal:(_ctx,team,id)=>calls.push(['objetivo',team,id])};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/space-tools.js'),'utf8'),env);
  const ctx={space:{id:teamId,name:'Mesa'},isCurrentSpace:()=>live,
    openSearchTask:(id,date)=>calls.push(['jornada',id,date]),openCalendarEvent:(id,date)=>calls.push(['calendario',id,date])};
  for(const [index,expected] of [[0,['jornada','a','2026-08-23']],[1,['registro',teamId,'n']],[2,['objetivo',teamId,'g']],[3,['calendario','e','2026-08-24']]]) {
    env.JSpaceTools.search(ctx);
    const input=element('input');input.value='entrega';input.oninput();await search();
    const click=()=>element('ul').onclick({target:{closest:()=>({dataset:{row:String(index)}})}});
    live=false;const before=calls.length;click();assert.equal(calls.length,before);
    live=true;click();assert.deepEqual(calls.at(-1),expected);
  }
});
