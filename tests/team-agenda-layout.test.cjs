'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const env = {Intl,Date};
env.window=env;
for (const name of ['ui','mentions','team-agenda']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets',name+'.js'),'utf8'),env);
}
const agenda = env.JTeamAgenda;
const task = (id,author,name,planned=false)=>({id,workspaceAuthorId:author,workspaceAuthor:name,title:id,segments:planned?[]:[{}]});
const entry = (task,start,end,index=1,count=1)=>({task,start,end,index,count,segment:{start:'09:00',end:start===end?'':'10:00'}});
const opts = {hourLabel:String,paint:()=>'color:red',groupFor:()=>null,entryRange:e=>e.start===e.end?'09:00 – sin cierre':'09:00 – 10:00'};

test('Integrantes homónimos mantienen columnas separadas por ID y el mismo eje de minutos',()=>{
  const tasks=[task('Largo','z','De la Peña, Ana'),task('Corto','a','DE LA PEÑA, ANA')];
  const entries=[entry(tasks[0],540,720),entry(tasks[1],540,560)];
  const day=agenda.layout(tasks,entries,false);
  assert.deepEqual(Array.from(day.members,m=>m.id),['a','z']);
  const [short,long]=day.members.map(m=>m.slots[0]);
  assert.equal(short.startLine,long.startLine);
  assert.ok(long.endLine>short.endLine);
  assert.equal(day.ticks.find(t=>t.time===540).line,long.startLine);
  assert.equal(day.ticks.find(t=>t.time===720).line,long.endLine);
  const html=agenda.renderDay(tasks,entries,opts);
  assert.equal((html.match(/class="wta-day-member"/g)||[]).length,2);
  assert.doesNotMatch(html,/data-jd-field|data-edit-day/);
});

test('Tramos cortos contiguos de un integrante son legibles, sin solaparse o cambiar de carril',()=>{
  const row=task('Seguimiento','a','Díaz, José');
  const other=task('Avance','b','Pérez, Luis');
  const intervals=[entry(row,540,541,1,2),entry(row,541,542,2,2),entry(other,540,542)];
  for (const compact of [true,false]) {
    const input=structuredClone(intervals);
    const day=agenda.layout([row,other],input.reverse(),compact);
    const [first,second]=day.members[0].slots;
    assert.match(day.rows,/minmax\([.0-9]+px,auto\)/);
    assert.ok(first.endLine>first.startLine && second.endLine>second.startLine);
    assert.equal(first.endLine,second.startLine);
    assert.equal(first.lane,second.lane);
    assert.equal(day.members[1].slots[0].startLine, first.startLine);
    assert.equal(day.members[1].slots[0].endLine, second.endLine);
    assert.equal(input[0].lane,undefined);
  }
});

test('Solapes del mismo integrante utilizan un subcarril y las marcas sin cierre conservan su dato real',()=>{
  const a=task('Uno','x','X'),b=task('Dos','x','X'),c=task('Aún abierto','x','X');
  const entries=[entry(a,530,610),entry(b,540,560),entry(c,560,560)];
  const day=agenda.layout([a,b,c],entries,false);
  const member=day.members[0];
  assert.equal(member.lanes,2);
  const [background,concurrent,mark]=member.slots;
  assert.notEqual(background.lane,concurrent.lane);
  assert.equal(concurrent.lane,mark.lane);
  assert.ok(mark.endLine>mark.startLine);
  assert.match(agenda.renderDay([a,b,c],entries,opts),/data-start-minute="560" data-end-minute="560"/);
  assert.match(agenda.renderDay([a,b,c],entries,opts),/sin cierre/);
});

test('Sin horario y estado vacío quedan fuera del eje, con acceso de lectura y título escapado',()=>{
  const a=task('<Prueba>','u','A & B',true);
  const html=agenda.renderDay([a],[],opts);
  assert.doesNotMatch(html,/class="wta-day-grid"|<Prueba>/);
  assert.match(html,/Sin horario/);
  assert.match(html,/A &amp; B/);
  assert.match(html,/data-jd-detail data-id="&lt;Prueba&gt;" data-segment="0"/);
  assert.match(agenda.renderDay([],[],{...opts,filtered:true}),/Ninguna actividad coincide/);
});

test('Lista reúne los tramos por identidad, ordena por hora y coloca sin horario al pie de cada integrante',()=>{
  const a=task('Cierre','u','Ana'),b=task('Borrador','u','Ana',true),c=task('Comité','v','José');
  const html=agenda.renderList([c,b,a],[entry(a,620,650,2,2),entry(c,600,615),entry(a,540,575,1,2)],{
    ...opts,columnTitles:()=>'',activityRow:(task,segment)=>'<li>'+task.id+'/'+(segment?.index||0)+'</li>'
  });
  assert.match(html, /data-member-id="u"[\s\S]*Cierre\/1[\s\S]*Cierre\/2[\s\S]*Borrador\/0[\s\S]*data-member-id="v"[\s\S]*Comité\/1/);
  assert.match(html,/2 registros/);
});

test('El horario muestra título, rango y contexto multilínea íntegros en las filas de altura automática',()=>{
  const t=task('Acta','u','Ana');
  t.title='Coordinar y revisar el acta del comité';
  t.context='Continuar el acuerdo del comité.\nSolicitar los tres anexos <finales>.';
  const html=agenda.renderDay([t],[entry(t,540,541)],{...opts,entryRange:()=>'09:00 – 09:01'});
  assert.match(html,/<strong>Coordinar y revisar el acta del comité<\/strong><small>09:00 – 09:01<\/small>/);
  assert.match(html,/<span class="wta-context">Continuar el acuerdo del comité.\nSolicitar los tres anexos &lt;finales&gt;.<\/span>/);
  assert.match(html,/grid-template-rows:minmax\(/);
  assert.match(html,/data-end-minute="541" style="grid-row:2\/3;grid-column:1/);
});
