'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function app() {
 const ctx={addEventListener(){},JModel:{},JUI:{}};ctx.window=ctx;
 vm.createContext(ctx);
 for(const f of ['calendar-model','space-organizer']) vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/'+f+'.js'),'utf8'),ctx);
 return ctx;
}
test('Mes, Semana y Día del equipo conservan su calendario aun si el espacio se llama Tesorería',()=>{
 const {JSpaceOrganizer:organizer,JCalendarModel:model}=app();
 const state=organizer.calendarState({name:'Tesorería',events:[],categories:[]},{goals:[{id:'g',title:'Revisión'}],records:[
  {id:'compartido',sourceId:'privada',kind:'activity',goalId:'g',data:{kind:'activity',title:'Aplicar revisión',date:'2026-11-25',segments:[{start:'09:00',end:'09:30'}]}},
  {id:'sin-hora',kind:'activity',data:{date:'2026-11-25',segments:[]}},
  {id:'espacio',kind:'activity',data:{kind:'space',date:'2026-11-25',segments:[{start:'12:00',end:'13:00'}]}}
 ]});
 for(const mode of ['month','week','day']) assert.deepEqual(Array.from(model.calendarsForView(state,mode),c=>c.id),['team','source:activities']);
 assert.deepEqual(Array.from(model.activityItems(state),item=>item.sourceTaskId),['compartido']);
 assert.equal(state.tasks.length,1);
 assert.deepEqual(Array.from(model.calendarsForView({calendars:[{id:'mine',name:'Personal'}]},'month')),[]);
});
test('Notas usa los ID públicos para mover tarjetas homónimas y conserva el autor y el orden del tablero',()=>{
 const {JSpaceOrganizer:organizer}=app();
 const team={members:[{id:'yo',name:'Ana'}],noteOrder:{inbox:['second','first']},records:[
   {id:'first',kind:'note',authorId:'yo',authorName:'Ana',sourceId:'n',linked:true,assigneeId:'yo',data:{title:'A',lane:'inbox'}},
   {id:'second',kind:'note',authorId:'otra',authorName:'Luz',sourceId:'n',linked:true,data:{title:'A',lane:'inbox'}},
   {id:'oculta',sourceId:'n',kind:'activity',data:{title:'B'}}
 ]};
 const {notes}=organizer.noteState(team,'yo');
 assert.deepEqual(Array.from(notes,n=>n.id),['second','first']);
 assert.equal(notes[0].editable,false);assert.equal(notes[1].editable,true);assert.equal(notes[1].assigneeName,'Ana');
 team.records[0].linked=false;
 assert.equal(organizer.noteState(team,'yo').notes[1].editable,false);
});
