'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/model');
require('../assets/team-model');
require('../assets/mentions');
const M = globalThis.JTeamModel;

function fixture() {
  const state = JModel.empty();
  const inside = M.save(state,'area',null,{name:'Legal'});
  const outside = M.save(state,'area',null,{name:'Legal',scope:'external'});
  const ana = M.save(state,'person',null,{name:'Ana',areaId:inside});
  const anaOutside = M.save(state,'person',null,{name:'Ana',areaId:outside});
  const retired = M.save(state,'person',null,{name:'Luis',areaId:inside});
  M.setArchived(state,'person',retired,true);
  const moved = M.save(state,'person',null,{name:'Eva',areaId:inside});
  M.save(state,'person',moved,{name:'Eva',areaId:outside});
  const mention = (kind,id,label,start,areaId) => ({field:'comment',kind,id,label,start,end:start+1+label.length,...(areaId?{areaId,areaName:'Legal'}:{})});
  const comment = '@Legal @Legal @Ana @Ana @Luis @Eva';
  const refs = [mention('area',inside,'Legal',0),mention('area',outside,'Legal',7),mention('person',ana,'Ana',14,inside),
    mention('person',anaOutside,'Ana',19,outside),mention('person',retired,'Luis',24,inside),mention('person',moved,'Eva',30,inside)];
  state.tasks = [JModel.task({date:'2026-11-24',title:'Solicitar',comment,mentions:refs}),JModel.task({date:'2026-11-25',title:'Otro',comment:'@Ana',
    mentions:[mention('person',ana,'Ana',0,inside)]})];
  return {state,inside,outside,ana,anaOutside,retired,moved,comment,refs};
}

test('eliminar persona quita sus enlaces de todas las fechas y conserva los homónimos y el texto original', () => {
  const {state,inside,outside,ana,anaOutside,comment,refs} = fixture();
  const old = JSON.stringify(state), before=state.tasks;
  const staged = {...state};
  M.remove(staged,'person',ana);
  assert.equal(JSON.stringify(state),old);
  assert.equal(M.resolve(staged,'person',ana),undefined);
  assert.equal(M.resolve(staged,'person',anaOutside).areaId,outside);
  assert.ok(M.resolve(staged,'area',inside));
  assert.deepEqual(staged.tasks[0].mentions,refs.filter(r=>r.id!==ana));
  assert.equal(staged.tasks[0].comment,comment);
  assert.equal(staged.tasks[1].mentions,undefined);
  assert.equal(staged.tasks[1].comment,before[1].comment);
  const replacement=M.save(staged,'person',null,{name:'Ana',areaId:inside});
  assert.notEqual(replacement,ana);
  assert.deepEqual(JMentions.forField(staged.tasks[1],'comment'),[]);
  assert.throws(()=>M.remove(staged,'person',ana),/no está/);
});

test('eliminar toda el área incluye personas archivadas y conserva las que se trasladaron', () => {
  const {state,inside,outside,ana,anaOutside,retired,moved,comment} = fixture();
  M.setArchived(state,'area',inside,true);
  const ids=M.areaMemberIds(state,inside);
  assert.deepEqual(new Set(ids),new Set([ana,retired]));
  M.remove(state,'area',inside,ids);
  assert.deepEqual(state.team.areas.map(a=>a.id),[outside]);
  assert.deepEqual(new Set(state.team.people.map(p=>p.id)),new Set([anaOutside,moved]));
  const refs=JMentions.forField(state.tasks[0],'comment');
  assert.deepEqual(refs.map(r=>r.id),[outside,anaOutside,moved]);
  assert.ok(!Object.hasOwn(refs[2],'areaId') && !Object.hasOwn(refs[2],'areaName'));
  assert.equal(refs[1].areaId,outside);
  assert.equal(state.tasks[0].comment,comment);
  assert.equal(state.tasks.length,2);
  const recreated=M.save(state,'area',null,{name:'Legal'});
  assert.notEqual(recreated,inside);
  assert.deepEqual(JMentions.forField(state.tasks[0],'comment').map(r=>r.id),[outside,anaOutside,moved]);
  JModel.validate(state);
});

test('un área requiere confirmar las identidades actuales aunque la cantidad de personas no haya cambiado', () => {
  const {state,inside,outside,ana} = fixture();
  const ids=M.areaMemberIds(state,inside);
  M.save(state,'person',ana,{name:'Otra Ana',areaId:outside});
  M.save(state,'person',null,{name:'Ana',areaId:inside});
  const before=JSON.stringify(state);
  assert.throws(()=>M.remove(state,'area',inside,ids),/cambiaron/);
  assert.throws(()=>M.remove(state,'area',inside),/cambiaron/);
  assert.equal(JSON.stringify(state),before);
  const empty=M.save(state,'area',null,{name:'Sin personas'});
  M.remove(state,'area',empty,[]);
  assert.equal(M.resolve(state,'area',empty),undefined);
});
