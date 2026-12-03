'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/model.js');
require('../assets/activity-suggest.js');
const {history,matches} = globalThis.JActivitySuggest;
const model = globalThis.JModel;

test('El título puede coincidir sin tildes e identificar variantes del detalle de fila',() => {
  const state = model.empty();
  state.goals = [{id:'a',title:'Mercados'},{id:'b',title:'Proyectos'}];
  const common = {date:'2026-04-24',title:'Revisión de términos',goalId:'a',priority:'Alta',origin:'Imprevista',
    category:'Coordinación',done:true,status:'Culminado',segments:[{start:'11:00',end:'12:00'}],context:'origen',comment:'privado'};
  state.tasks = [model.task(common),model.task({...common,date:'2026-03-01',context:'otro'}),
    model.task({...common,goalId:'b'}),model.task({...common,kind:'space'}),model.task({...common,title:'Preparar revisión de términos'})];
  const results = matches(history(state),'revision de ter');
  assert.equal(results.length,3);
  assert.deepEqual(results.map(x=>x.goal),['Mercados','Proyectos','Mercados']);
  assert.equal(results[0].date,'2026-04-24');
  assert.deepEqual(results[0].details,{title:common.title,goalId:'a',category:'Coordinación',priority:'Alta',origin:'Imprevista'});
  assert.equal(matches(history(state),'TÉRMINOS rev').length,3);
  assert.deepEqual(matches(history(state),' '),[]);
});

test('Cada cuenta aporta su propio historial y al reutilizar sólo se aplican valores disponibles',() => {
  const state = model.empty();
  state.categories = model.categoryList(state).map(item=>({...item,archived:item.title==='Coordinación'}));
  state.tasks = [model.task({title:'Compilar',goalId:'borrado',category:'Coordinación'})];
  assert.deepEqual(history(state)[0].details,{title:'Compilar',goalId:'',category:model.defaultCategory(state),priority:'Media',origin:'Planificada'});
  assert.deepEqual(matches(history(model.empty()),'Compilar'),[]);
  assert.equal(state.tasks[0].category,'Coordinación');
});

test('Reutilizar ofrece reuniones y distingue una actividad homónima; el autocompletado omite la reunión',() => {
  const state = model.empty(), from = '2026-01-05', to = '2026-01-06';
  const meeting = model.task({date:from,title:'Seguimiento',comment:'Se acordó el plazo',segments:[{start:'10:00',end:'10:25'}]});
  model.setMeeting(meeting,true);
  const ordinary = model.task({date:from,title:'Seguimiento'});
  const onlyMeeting = model.task({date:from,title:'Comité extraordinario',meeting:true});
  state.tasks = [meeting,ordinary,onlyMeeting,model.task({date:to,title:'Seguimiento',meeting:true})];
  assert.doesNotThrow(()=>model.validate(state));
  assert.deepEqual(history(state).map(item=>[item.details.title,item.date]),[['Seguimiento',from]]);
  const options = model.reusableActivities(state,from,to);
  assert.deepEqual(options.map(item=>[item.activity.id,item.reason]),[
    [meeting.id,'Ya está en esta jornada'],[ordinary.id,''],[onlyMeeting.id,'']
  ]);
  const selected = new Set([onlyMeeting.id,meeting.id,ordinary.id]);
  assert.equal(model.reuseActivities(state,from,to,selected),2);
  const copy = state.tasks.find(item=>item.date===to && item.title===onlyMeeting.title);
  assert.equal(copy.meeting,true);
  assert.notEqual(copy.id,onlyMeeting.id);
  assert.equal(model.reuseActivities(state,from,to,selected),0);
  assert.deepEqual(matches(history(state),'Comité'),[]);
  assert.equal(model.minutes(meeting),25);
  assert.equal(meeting.comment,'Se acordó el plazo');
  model.setMeeting(onlyMeeting,false);
  assert.equal(Object.hasOwn(onlyMeeting,'meeting'),false);
  assert.equal(matches(history(state),'Comité')[0].details.title,'Comité extraordinario');
});

test('En personal, cada título de equipos aporta solo el título y el historial propio tiene preferencia', () => {
  const state = model.empty();
  state.tasks = [model.task({title:'Revisión   de contratos',priority:'Alta'})];
  const personal = history(state);
  const result = JActivitySuggest.withSharedTitles(personal,[
    'revision de CONTRATOS','Revisión de riesgo','revision DE  riesgo',null,{title:'Dato no válido'}
  ]);
  assert.equal(result.length,2);
  const [own,shared] = matches(result,'revision de');
  assert.equal(own,personal[0]);
  assert.deepEqual(shared.details,{title:'Revisión de riesgo'});
  assert.equal(shared.shared,true);
  const draft = {context:'Mi contexto',comment:'Mi avance',segments:[{start:'08:00',end:'08:30'}],goalId:'mio',priority:'Baja'};
  assert.deepEqual({...draft,...shared.details},{...draft,title:'Revisión de riesgo'});
  assert.equal(personal.length,1);
});

test('La coincidencia exacta de un equipo aparece aunque haya ocho prefijos personales', () => {
  const state = model.empty();
  state.tasks = Array.from({length:8},(_,i) => model.task({title:'Cierre de reporte '+i}));
  const items = JActivitySuggest.withSharedTitles(history(state),['Cierre']);
  assert.deepEqual(matches(items,'cierre')[0].details,{title:'Cierre'});
});
