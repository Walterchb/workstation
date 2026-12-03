'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function load(module,window) {
  window.window=window;
  if(module==='space-activities')load('team-agenda',window);
  vm.runInNewContext(readFileSync(path.join(__dirname,'../assets/'+module+'.js'),'utf8'),window);
  return window;
}

function node() {
  const children=new Map();
  return {isConnected:true,options:[],setAttribute(){},append(){},
    replaceChildren(child){if(this.child)this.child.isConnected=false;this.child=child;child.parentElement=this;},
    querySelector(key){if(!children.has(key))children.set(key,node());return children.get(key);}
  };
}

test('Agenda diaria comparte la petición semanal con precarga y pinta solo el día más reciente',async()=>{
  const reads=[],draws=[];
  const stage=node();
  const {JSpaceActivities}=load('space-activities',{
    JUI:{esc:String},JModel:{},JWeek:{range:()=>({start:'2026-11-30',end:'2026-12-06'})},
    JAgenda:{getMode:()=>'list',render(el,ctx){draws.push({el,tasks:ctx.state.tasks});}},
    JCollab:{readView(id,action,params,options){
      return new Promise(resolve=>reads.push({id,action,params,options,resolve}));
    }},document:{createElement:node},Event,dispatchEvent(){}
  });
  const ctx=d=>({date:d,space:{id:'t'},user:{id:'u'},isCurrentSpace:()=>true});
  const a='2026-12-01', b='2026-12-02';
  const prefetch=JSpaceActivities.prefetchAgenda(ctx(a));
  const first=JSpaceActivities.renderAgenda(stage,ctx(a));
  const second=JSpaceActivities.renderAgenda(stage,ctx(b));
  assert.ok(reads.every(r=>r.id==='t' && r.action==='agenda' && r.params.from==='2026-11-30' && r.params.to==='2026-12-06' && r.options.preferCache));
  const records=[a,b].map(date=>({id:date,kind:'activity',authorId:'ex-'+date,authorName:date,data:{date,title:date}}));
  const result={id:'t',goals:[],members:[],records};
  reads[2].resolve(result);await second;
  reads[1].resolve(result);reads[0].resolve(result);await Promise.all([first,prefetch]);
  assert.equal(draws.length,1);
  assert.deepEqual(Array.from(draws[0].tasks,t=>t.date),[b]);
  const choices=stage.child.querySelector('[data-wsa-member]').innerHTML;
  assert.ok(choices.includes('ex-'+b) && !choices.includes('ex-'+a));
});

test('Precargar Calendario solo lee Actividades cuando están visibles y omite espacios inactivos',async()=>{
  const calls=[];
  const {JSpaceOrganizer}=load('space-organizer',{
    JCalendarModel:{},JWorkCalendar:{period:ctx=>({from:'2026-11-30',to:'2026-12-06',activities:ctx.activities})},
    JCollab:{readCalendarRange(id,range,opts){calls.push(['cal',id,opts.preferCache]);return {};},
      readView(id,action,range,opts){calls.push([action,id,opts.preferCache]);return {};}},
    addEventListener(){}
  });
  const ctx={space:{id:'a'}};
  await JSpaceOrganizer.prefetchCalendar(ctx);
  await JSpaceOrganizer.prefetchCalendar({...ctx,activities:true});
  await JSpaceOrganizer.prefetchCalendar({...ctx,isCurrentSpace:()=>false});
  await JSpaceOrganizer.prefetchCalendar({space:{id:''}});
  assert.deepEqual(calls,[['cal','a',true],['cal','a',true],['agenda','a',true]]);
});
