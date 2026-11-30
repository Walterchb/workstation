const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function monthlyCalendar() {
  const env = {Date,Intl};
  env.window = env;
  for (const script of ['ui','model','calendar-model','work-calendar']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets',script+'.js'),'utf8'),env);
  }
  env.JCalendarDay = {render() {}};
  const state = env.JModel.empty();
  const date = '2028-03-01';
  state.calendars = [{id:'work',name:'Workhub',color:'#224466'},{id:'personal',name:'Personal',color:'#774444'}];
  state.eventCategories=[{id:'revisar',name:'Revisar',color:'#993322'}];
  // El encuentro de día completo continúa el día 2; los demás llegan desordenados.
  function event(id,start,changes={}) {
    return {id,title:id,calendarId:'work',kind:'meeting',allDay:false,startDate:date,endDate:date,
      startTime:start,endTime:'22:00',categoryId:'revisar',...changes};
  }
  state.events=[
    event('tarde','16:00'), event('todo','',{allDay:true,endDate:'2028-03-02',endTime:''}),
    event('personal','07:00',{calendarId:'personal'}), event('temprano','08:00'),
    event('otros','10:00',{categoryId:''}),event('dos','11:00',{startDate:'2028-03-02',endDate:'2028-03-02'})
  ];
  const view={querySelector:()=>null};
  const heading={focus(){this.focused=true;},scrollIntoView(){this.scrolled=true;}};
  const stage={
    querySelector:selector=>selector==='.wc-month-agenda h2' ? heading : view,
    querySelectorAll:()=>[]
  };
  const ctx={state,date,user:{id:'uno'},canEdit:()=>false,render:()=>env.JWorkCalendar.render(stage,ctx),
    setDate(next){this.date=next;this.render();}};
  ctx.render();
  function click(attribute,dataset={},cellDate) {
    const button={hasAttribute:key=>key===attribute,dataset};
    const cell=cellDate && {dataset:{wcDay:cellDate}};
    view.onclick({target:{closest:selector=>selector==='button' ? button : cell}});
  }
  function category(value) {
    view.onchange({target:{hasAttribute:key=>key==='data-wc-category-filter',dataset:{wcCategoryFilter:value}}});
  }
  function cell(date) {
    return stage.innerHTML.split('data-wc-day="'+date+'">')[1].split('</div></div>')[0];
  }
  function records(markup) {
    return Array.from(markup.matchAll(/data-wc-event="([^"]+)"/g),match=>match[1]);
  }
  return {stage,ctx,click,category,cell,records,heading};
}

test('Mes contraído aplica el límite por día después de filtrar y conserva la agenda completa',()=>{
  const {stage,ctx,click,category,cell,records,heading}=monthlyCalendar();
  const date='2028-03-01', agenda=()=>stage.innerHTML.split('aria-label="Agenda del día"')[1].split('</section>')[0];
  assert.match(stage.innerHTML,/data-wc-month-expand aria-expanded="false" aria-controls="wc-month-grid"/);
  assert.ok(stage.innerHTML.indexOf('data-wc-month-expand') < stage.innerHTML.indexOf('class="wc-modes"'));
  assert.deepEqual(records(cell(date)),['todo','temprano']);
  assert.match(cell(date),/\+2 más<\/button>/);
  assert.deepEqual(records(cell('2028-03-02')),['todo','dos']);
  assert.doesNotMatch(cell('2028-03-02'),/data-wc-more=/);
  assert.deepEqual(records(agenda()),['todo','temprano','otros','tarde']);
  ctx.setDate('2028-03-02');
  click('data-wc-more',{wcMore:date},date);
  assert.equal(ctx.date,date);
  assert.ok(heading.focused && heading.scrolled);
  assert.match(cell(date),/\+2 más/);
  category('revisar');
  assert.match(cell(date),/\+1 más/);
  assert.deepEqual(records(agenda()),['todo','temprano','tarde']);
});

test('la expansión se conserva al navegar, no aparece en Día y se restablece por cuenta',()=>{
  const {stage,ctx,click,cell,category,records}=monthlyCalendar();
  const date='2028-03-01';
  click('data-wc-month-expand');
  assert.match(stage.innerHTML,/data-wc-month-expand aria-expanded="true"/);
  assert.doesNotMatch(cell(date),/data-wc-more=/);
  assert.deepEqual(records(cell(date)),['todo','temprano','otros','tarde']);
  ctx.setDate('2028-04-01');
  click('data-wc-mode',{wcMode:'day'});
  assert.doesNotMatch(stage.innerHTML,/data-wc-month-expand/);
  click('data-wc-mode',{wcMode:'month'});
  ctx.setDate(date);
  category('revisar');
  assert.deepEqual(records(cell(date)),['todo','temprano','tarde']);
  click('data-wc-month-expand');
  assert.match(cell(date),/\+1 más/);
  click('data-wc-month-expand');
  ctx.user={id:'dos'};
  ctx.render();
  assert.match(cell(date),/\+2 más/);
});
