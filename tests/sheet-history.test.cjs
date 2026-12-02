'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/model.js');
require('../assets/sheet-model.js');
const {createHistory} = globalThis.JSheetModel;
const focus = {id:'a',col:2};

test('Consecutive typed characters undo together and redo to the last caret', () => {
  const rows = [{id:'a',context:'Texto'}], history = createHistory(rows);
  const start = {...focus,caret:[2,2]};
  rows[0].context = 'TeXxto';
  history.record(rows,start,{...focus,caret:[3,3]},'insertText');
  rows[0].context = 'TeXYxto';
  const end = {...focus,caret:[4,4]};
  history.record(rows,{...focus,caret:[3,3]},end,'insertText');
  assert.deepEqual(history.undo(),{rows:[{id:'a',context:'Texto'}],focus:start});
  assert.equal(history.canUndo,false);
  assert.deepEqual(history.redo(),{rows,focus:end});
  assert.equal(history.canRedo,false);
});

test('Restores the original references, rows, order, check and time after deleting or pasting', () => {
  const rows=[{id:'a',context:'@Ana',mentions:[{id:'ana-team2',field:'context',start:0,end:4}],done:true,segments:[{start:'09:10',end:'10:15'}]},{id:'b'}];
  const initial=structuredClone(rows), history=createHistory(rows);
  rows.reverse(); delete rows[1].mentions; rows[1].context='Texto pegado';
  history.record(rows,focus,focus);
  rows.splice(0,1);
  history.record(rows,focus,focus);
  assert.deepEqual(history.undo().rows.map(row=>row.id),['b','a']);
  assert.deepEqual(history.undo().rows,initial);
  assert.equal(history.canRedo,true);
  const alternative=[...initial,{id:'c'}];
  history.record(alternative,focus,focus);
  assert.equal(history.canRedo,false);
  assert.deepEqual(history.undo().rows,initial);
});

test('Esc preserves the redo stack that existed before editing another cell', () => {
  const rows=[{id:'a',context:'A'}], history=createHistory(rows);
  rows[0].context='B'; history.record(rows,focus,focus);
  const original=history.undo().rows, mark=history.mark();
  rows[0].context='C'; history.record(rows,focus,focus,'insertText');
  history.reset(mark);
  history.record(original,focus,focus);
  assert.equal(history.canUndo,false);
  assert.deepEqual(history.redo().rows,[{id:'a',context:'B'}]);
});

test('Suprimir un rango conserva filas y propiedades ajenas; deshacer recupera textos, menciones y horas', () => {
  const sheet=globalThis.JSheetModel;
  const makeRow=id=>({id, title:'Actividad '+id, status:'Culminado', done:true, kind:'activity',
    context:'Con @Legal', comment:'Visto por @Ana', goalId:'g', meeting:true,
    mentions:[{id:'legal',field:'context'},{id:'ana',field:'comment'}],
    segments:[{start:'08:00',end:'09:00'},{start:'12:00',end:'13:00'}]});
  const draft={rows:['a','b','c'].map(makeRow)};
  const initial=structuredClone(draft.rows), history=createHistory(draft.rows);
  sheet.clearCells(draft,{top:0,bottom:1,left:2,right:6});
  history.record(draft.rows,focus,focus);
  for(const row of draft.rows.slice(0,2)){
    assert.equal(row.context,''); assert.equal(row.done,false);
    assert.deepEqual(row.mentions,[{id:'ana',field:'comment'}]);
    assert.deepEqual(row.segments,[{start:'',end:''},{start:'',end:''}]);
    assert.equal(row.comment,'Visto por @Ana'); assert.equal(row.title,'Actividad '+row.id);
    assert.equal(row.goalId,'g'); assert.equal(row.meeting,true);
  }
  assert.deepEqual(draft.rows[2],initial[2]);
  assert.deepEqual(history.undo().rows,initial);
  assert.equal(history.canUndo,false);
  assert.deepEqual(history.redo().rows,draft.rows);
});

test('Suprimir una hora individual respeta el tramo contiguo y la otra hora', () => {
  const sheet=globalThis.JSheetModel;
  const draft={rows:[{id:'a',segments:[{start:'08:00',end:'09:00'},{start:'12:00',end:'13:00'}]}]};
  sheet.clearCells(draft,{top:0,bottom:0,left:5,right:5},1);
  assert.deepEqual(draft.rows[0].segments,[{start:'08:00',end:'09:00'},{start:'12:00',end:''}]);
  sheet.clearCells(draft,{top:0,bottom:0,left:4,right:4},0);
  assert.deepEqual(draft.rows[0].segments,[{start:'',end:'09:00'},{start:'12:00',end:''}]);
});

test('Suprimir Estado vuelve a Pendiente y Duración calculada no modifica la actividad', () => {
  const sheet=globalThis.JSheetModel;
  const draft={rows:[{id:'a',status:'Culminado',segments:[{start:'08:00',end:'09:00'}]}]};
  const original=structuredClone(draft.rows);
  sheet.clearCells(draft,{top:0,bottom:0,left:6,right:6});
  assert.deepEqual(draft.rows,original);
  sheet.clearCells(draft,{top:0,bottom:0,left:0,right:0});
  assert.deepEqual(draft.rows,[{...original[0],status:'Pendiente'}]);
});
