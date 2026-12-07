'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const monday = '2026-12-07', saturday = '2026-12-12';
function task(id, member, segments, extra={}) {
  return {id,workspaceAuthorId:member,workspaceAuthor:'ROJAS, ANA',date:monday,kind:'activity',title:id,
    segments:segments.map(([start,end])=>({start,end})),origin:'Planificada',status:'Pendiente',context:'',comment:'',...extra};
}

function week(tasks,spaceId='mesa',vacations=[],date=monday) {
  const opened=[], days=[], env={Date,Intl,document:{addEventListener(){}}};
  env.window=env;
  for (const name of ['model','ui','team-agenda','week','agenda']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets',name+'.js'),'utf8'),env);
  }
  const scroller={}, heads={}, listeners={};
  const mount={contains:()=>true,querySelector:selector=>selector==='.jw-scroller'?scroller:heads};
  const panel={querySelector:()=>null,getBoundingClientRect:()=>({top:0})};
  const controls={addEventListener(){}};
  const view={dataset:{},querySelector:s=>s==='.jd-activities'?panel:s==='.jd-week-host'?mount:controls,
    addEventListener:(name,fn)=>{listeners[name]=fn;}};
  const el={querySelector:s=>s==='.jd-view'?view:null};
  const ctx={space:{id:spaceId},date,state:{goals:[],tasks,vacations},user:{id:'viewer'},icon:()=>'',
    render:()=>env.JAgenda.render(el,ctx),openSharedRecord:id=>opened.push(id),setDate:date=>days.push(date)};
  const bar={querySelector:()=>({}),querySelectorAll:()=>[]};
  env.JAgenda.renderModes(bar,ctx);
  bar.onclick({target:{closest:()=>({dataset:{jdMode:'week'},focus(){}})}});
  return {
    html:()=>mount.innerHTML,opened,days,
    detail:(id,segment)=>mount.onclick({stopPropagation(){},target:{closest:()=>({hasAttribute:k=>k==='data-week-detail',dataset:{id,segment}})}}),
    openDay:day=>mount.onclick({stopPropagation(){},target:{closest:()=>({hasAttribute:k=>k==='data-week-day',dataset:{weekDay:day}})}}),
    unplanned:()=>listeners.click({target:{closest:()=>({matches:s=>s==='[data-jd-unplanned]'})}})
  };
}

test('la semana compartida separa homónimos por cuenta y mantiene los tramos y planes en su fecha',()=>{
  const records=[
    task('posterior','p1',[['10:30','10:45']]),
    task('concurrente','p2',[['09:00','10:00']]),
    task('plan','p1',[]),
    task('varios','p1',[['11:00','11:15'],['09:00','10:00']]),
    task('sábado','p2',[['09:00',''] ],{date:saturday,origin:'Imprevista'})
  ];
  const page=week(records);
  const html=page.html();
  const rows=[...html.matchAll(/<tr data-jw-member="([^"]+)">([\s\S]*?)<\/tr>/g)];
  assert.deepEqual(rows.map(m=>m[1]),['p1','p2']);
  assert.equal((html.match(/<th scope="row">ROJAS, ANA/g)||[]).length,2);
  const ids=row=>[...row.matchAll(/data-week-detail data-id="([^"]+)" data-segment="(\d+)"/g)].map(m=>m[1]+':'+m[2]);
  assert.deepEqual(ids(rows[0][2]),['varios:1','posterior:1','varios:2','plan:0']);
  assert.deepEqual(ids(rows[1][2]),['concurrente:1','sábado:1']);
  assert.match(rows[0][2],/Sin horario/);
  assert.match(rows[1][2],/data-date="2026-12-12"[^]*09:00 – sin cierre/);
  assert.match(html,/Tiempo del equipo<\/dt><dd>2 h 30 min/);
  assert.doesNotMatch(html,/data-week-day="2026-12-13"|jw-slot|data-jd-field/);
  page.detail('varios',2);
  assert.deepEqual(page.opened,['varios']);
  page.unplanned();
  assert.deepEqual(ids(page.html()),['sábado:1']);
  page.openDay(saturday);
  assert.deepEqual(page.days,[saturday]);
});

test('una semana sin coincidencias mantiene los accesos a las fechas y Personal mantiene su eje horario',()=>{
  const rows=[task('Solo programada','p1',[['09:00','09:05']])];
  const page=week(rows);
  page.unplanned();
  assert.match(page.html(),/Ninguna actividad coincide/);
  assert.doesNotMatch(page.html(),/data-week-detail/);
  assert.equal((page.html().match(/data-week-day="/g)||[]).length,5);
  const personal=week(rows,'');
  assert.match(personal.html(),/class="jw-board"/);
  assert.doesNotMatch(personal.html(),/jw-team-matrix|Tiempo del equipo/);
});

test('Semana distingue vacaciones personales entre años, incluye sólo el fin de semana señalado y conserva las horas',()=>{
  const start='2026-12-28',end='2027-01-02';
  const vacations=[{id:'viaje',from:'2026-12-31',to:end}];
  const records=[task('urgente','p1',[['09:00','09:20']],{date:'2027-01-01'})];
  const personal=week(records,'',vacations,start);
  const html=personal.html();
  assert.equal((html.match(/class="jw-vacation"/g)||[]).length,3);
  assert.match(html,/data-date="2027-01-01" data-vacation/);
  assert.match(html,/data-week-detail data-id="urgente"/);
  assert.match(html,/Tiempo registrado<\/dt><dd>20 min/);
  assert.match(html,/Actividades<\/dt><dd>1</);
  assert.match(html,/data-week-day="2027-01-02"/);
  assert.doesNotMatch(html,/data-week-day="2027-01-03"/);
  personal.openDay(end);assert.deepEqual(personal.days,[end]);
  const team=week(records,'mesa',vacations,start);
  assert.doesNotMatch(team.html(),/Vacaciones|data-vacation|data-week-day="2027-01-02"/);
  const empty=week([],'',vacations,start);
  assert.match(empty.html(),/class="jw-vacation"/);
  assert.doesNotMatch(empty.html(),/Esta semana aún no tiene actividades/);
});
