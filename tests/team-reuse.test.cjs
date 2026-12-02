'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/model.js');
require('../assets/team-model.js');
require('../assets/mentions.js');

test('reutilizar distingue homónimos y conserva solamente las menciones del texto trasladado', () => {
  const day = '2026-11-24', next = '2026-11-25';
  const state = JModel.empty();
  function add(kind,name,areaId) {
    return JTeamModel.save(state,kind,null,{name,areaId});
  }
  const areaA = add('area','Asesoría'), areaB = add('area','Contabilidad');
  const anaA = add('person','Ana',areaA), anaB = add('person','Ana',areaB);
  const activity = person => JModel.task({
    date:day, title:'Pedir el informe', context:'Solicitado a @Ana', comment:'Copié a @Asesoría',
    mentions:[
      {field:'context',kind:'person',id:person,label:'Ana',start:13,end:17},
      {field:'comment',kind:'area',id:areaA,label:'Asesoría',start:8,end:17}
    ]
  });
  state.tasks.push(activity(anaA),activity(anaB),activity(anaA));
  const options = JModel.reusableActivities(state,day,next);
  assert.deepEqual(options.map(item=>!!item.reason),[false,false,true]);
  const selected = new Set(state.tasks.map(row=>row.id));
  assert.equal(JModel.reuseActivities(state,day,next,selected),2);
  const copied = state.tasks.filter(row=>row.date===next);
  assert.deepEqual(copied.map(row=>row.mentions.map(ref=>[ref.field,ref.id])),[[['context',anaA]],[['context',anaB]]]);
  assert.ok(copied.every(row=>row.comment===''));
  assert.notEqual(copied[0].mentions[0], state.tasks[0].mentions[0]);
  assert.equal(JModel.reuseActivities(state,day,next,selected),0);
  assert.doesNotThrow(()=>JModel.validate(state));
});
