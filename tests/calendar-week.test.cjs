const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const browser = vm.createContext({Intl, Date});
browser.window=browser;
for (const script of ['ui','model','calendar-model','calendar-day','calendar-week']) {
  const file=path.join(__dirname,'../assets',script+'.js');
  vm.runInContext(fs.readFileSync(file,'utf8'),browser,{filename:file});
}
const {JCalendarWeek:week,JCalendarDay:day,JCalendarModel:calendar}=browser;
test('la semana contiene todos los días de lunes a domingo, incluso si cruza de año o febrero bisiesto',()=>{
  assert.deepEqual(Array.from(week.days('2027-01-03')),['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02','2027-01-03']);
  assert.deepEqual({...week.range('2024-02-29')},{start:'2024-02-26',end:'2024-03-03'});
  assert.equal(week.shift('2027-01-03',1),'2027-01-10');
  assert.equal(week.shift('2027-01-04',-1),'2026-12-28');
});
test('la primera y última semana respetan las fechas permitidas por el editor',()=>{
  assert.equal(week.range('0001-01-01').start,'0001-01-01');
  assert.equal(week.shift('0001-01-01',-1),'');
  assert.equal(week.range('9999-12-31').end,'9999-12-31');
  assert.equal(week.shift('9999-12-26',1),'9999-12-31');
  assert.equal(week.shift('9999-12-31',1),'');
  assert.equal(week.days('9999-12-31').filter(Boolean).length,5);
});
test('Semana y Día comparten la distribución de tramos, los cruces de medianoche y la hora de creación',()=>{
  const dayKey='2027-01-03';
  const overnight={title:'Reunión',startDate:'2027-01-02',endDate:dayKey,startTime:'23:00',endTime:'00:30'};
  const next={title:'Seguimiento',startDate:dayKey,endDate:dayKey,startTime:'00:15',endTime:''};
  const entries=day.placeEvents([overnight,next].filter(e=>calendar.occursOn(e,dayKey)),dayKey);
  assert.deepEqual(Array.from(entries,i=>[i.start,i.end,i.column,i.columns]),[[0,30,0,2],[15,15,1,2]]);
  assert.equal(calendar.occursOn({...overnight,endTime:'00:00'},dayKey),false);
  assert.deepEqual({...day.slotDefaults(dayKey,1410)},{startDate:dayKey,endDate:'2027-01-04',startTime:'23:30',endTime:'00:30',allDay:false});
});

test('los bloques cortos consecutivos usan todo su carril y terminan en el minuto que figura en el horario',()=>{
  const date='2027-01-03';
  const make=(title,startTime,endTime,endDate=date)=>({id:title,title,startDate:date,endDate,startTime,endTime});
  const events=[make('Cita corta','09:00','09:05'),make('Segunda','09:05','09:15'),
    make('Tercera','09:15','09:16'),make('Cierre','23:59','00:00','2027-01-04')];
  const items=Array.from(day.placeEvents(events.reverse(),date));
  assert.deepEqual(items.map(i=>[i.start,i.end,i.column,i.columns]),[
    [540,545,0,1],[545,555,0,1],[555,556,0,1],[1439,1440,0,1]
  ]);
  const markup=day.eventButton(items.at(-1),date,{},new Map());
  assert.match(markup,/23:59 – 24:00/);
  const [top,height]=markup.match(/top:([\d.]+)%;height:([\d.]+)%/).slice(1).map(Number);
  assert.ok(Math.abs(top*1440/100-1439)<1e-9 && Math.abs(height*1440/100-1)<1e-9);
  const overlap=Array.from(day.placeEvents([make('Inicio','09:00','09:05'),make('Cruce','09:04','09:10'),
    make('Continuación','09:05','09:06'),make('Después','09:10','09:11')],date));
  assert.deepEqual(overlap.map(i=>[i.column,i.columns]),[[0,2],[1,2],[0,2],[0,1]]);
});

test('un tramo sin fin marca solo el inicio y su área de clic respeta los vecinos y la medianoche',()=>{
  const date='2027-01-03';
  const make=(startTime,endTime)=>({id:startTime+endTime,title:'Actividad',startDate:date,endDate:date,startTime,endTime});
  const [first,point,last]=Array.from(day.placeEvents([
    make('10:00','10:20'),make('10:20',''),make('10:22','10:45')],date));
  assert.equal(first.columns,1); assert.equal(last.columns,1);
  assert.deepEqual([point.start,point.end,point.columns,point.pointBefore,point.pointAfter],[620,620,1,0,2]);
  const html=day.eventButton(point,date,{},new Map());
  assert.match(html,/wd-block wd-point/);
  assert.match(html,/height:0%/);
  assert.match(html,/<button[^>]*aria-label="[^"]*10:20 · sin hora de fin/);
  const lastMinute=day.placeEvents([make('23:59','')],date)[0];
  assert.deepEqual([lastMinute.start,lastMinute.end,lastMinute.pointAfter],[1439,1439,1]);
  const sameStart=Array.from(day.placeEvents([make('10:20',''),make('10:20','10:25')],date));
  assert.equal(sameStart[0].columns,2); assert.notEqual(sameStart[0].column,sameStart[1].column);
});
