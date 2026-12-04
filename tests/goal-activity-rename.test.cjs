'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/model.js');
const model = globalThis.JModel;
const sourceKey = model.activityTitleKey('Revisión de cartera');

function fixture() {
  const base = {date:'2026-10-01', goalId:'bonos', title:'Revisión de cartera'};
  return {
    goals:[{id:'bonos'},{id:'riesgos'}],
    tasks:[
      model.task({...base, id:'antigua', title:'REVISIO\u0301N   DE CARTERA', context:'Primera lectura', comment:'Enviado',
        share:{teamId:'tesoreria',goalId:'meta',threadId:'hilo'}, segments:[{start:'08:00',end:'08:30'}]}),
      model.task({...base, id:'actual', date:'2026-12-04', meeting:true, segments:[{start:'10:00',end:'10:30'}]}),
      model.task({...base, id:'pendiente', date:'2027-01-10', context:'Programar la revisión'}),
      model.task({...base, id:'otro-objetivo', goalId:'riesgos'}),
      model.task({...base, id:'otra-tilde', title:'Revision de cartera'}),
      model.task({...base, id:'espacio', kind:'space', goalId:''}),
      model.task({...base, id:'destino', title:'Cierre diario'})
    ]
  };
}
const ids = new Set(['antigua','actual','pendiente']);

test('El cambio de nombre personal abarca todas las fechas y las filas sin horario, conservando los datos de cada registro', () => {
  const state = fixture();
  const expected = structuredClone(state);
  for (const record of expected.tasks) if (ids.has(record.id)) record.title = 'Control de cartera';
  model.renameGoalActivity(state,'bonos',sourceKey,' Control de cartera ',ids);
  assert.deepEqual(state,expected);
  assert.deepEqual(model.goalActivityRecords(state,'bonos',model.activityTitleKey('control de cartera')).map(row => row.id),[...ids]);
});

test('Permite corregir solo las mayúsculas o usar un nombre existente exclusivamente en otro objetivo', () => {
  const state = fixture();
  model.renameGoalActivity(state,'bonos',sourceKey,'REVISIÓN DE CARTERA',ids);
  assert.ok(state.tasks.filter(row => ids.has(row.id)).every(row => row.title === 'REVISIÓN DE CARTERA'));
  state.tasks.find(row => row.id === 'otro-objetivo').title = 'Cartera trimestral';
  model.renameGoalActivity(state,'bonos',sourceKey,'Cartera trimestral',ids);
  assert.equal(model.goalActivityRecords(state,'riesgos','cartera trimestral').length,1);
  assert.equal(model.goalActivityRecords(state,'bonos','cartera trimestral').length,3);
});

test('Rechaza un nombre vacío, una colisión incluso con una actividad sin horario y un historial que cambió', () => {
  for (const [title,expected,reason] of [
    ['  ',ids,/Escribe un nombre/],
    [' CIERRE  DIARIO ',ids,/Ya existe otra actividad/],
    ['Cartera',new Set(['actual','antigua']),/historial cambió/],
    ['Cartera',new Set(['antigua','actual','otro-objetivo']),/historial cambió/]
  ]) {
    const state = fixture();
    const before = structuredClone(state);
    assert.throws(() => model.renameGoalActivity(state,'bonos',sourceKey,title,expected),reason);
    assert.deepEqual(state,before);
  }
});
