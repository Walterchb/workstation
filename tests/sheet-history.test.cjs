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
