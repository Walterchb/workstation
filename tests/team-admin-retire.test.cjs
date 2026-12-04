'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
global.window=global;
window.addEventListener=()=>{};
require('../assets/team-unlink.js');
const unlink=window.JTeamUnlink;
const ctx={user:{id:'adm'},space:{id:'t'},canEdit:()=>true};
const departed={kind:'activity',id:'r',goalId:'g',authorId:'ex'};
const active={...departed,id:'r2',authorId:'act'};
const team={id:'t',role:'admin',members:[{id:'adm'},{id:'act'}],goals:[{id:'g'}],records:[departed]};

test('la ficha identifica exintegrantes por su identidad y la membresía actual del equipo',()=>{
  assert.equal(unlink.canRetireRecord(ctx,team,departed),true);
  assert.equal(unlink.canRetireRecord(ctx,team,active),false);
  assert.equal(unlink.canRetireRecord(ctx,{...team,role:'member'},departed),false);
  assert.equal(unlink.canRetireRecord({...ctx,space:{id:'otro'}},team,departed),false);
  assert.equal(unlink.canRetireRecord({...ctx,canEdit:()=>false},team,departed),false);
  assert.equal(unlink.canRetireRecord({...ctx,canEdit:()=>false,requestLinkEdit(){}},team,departed),true);
  assert.equal(unlink.canRetireRecord(ctx,team,{...departed,kind:'note'}),false);
});
test('el objetivo muestra la acción administrativa adecuada según sus aportes',()=>{
  assert.equal(unlink.retireGoalLabel(ctx,team,'g'),'Retirar objetivo del equipo');
  assert.equal(unlink.retireGoalLabel(ctx,{...team,records:[]},'g'),'Retirar objetivo del equipo');
  assert.equal(unlink.retireGoalLabel(ctx,{...team,records:[departed,active]},'g'),'Retirar aportes de exintegrantes');
  assert.equal(unlink.retireGoalLabel(ctx,{...team,records:[active]},'g'),'');
  assert.equal(unlink.retireGoalLabel(ctx,team,'otro'),'');
});
