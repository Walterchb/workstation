'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../assets/model');
require('../assets/team-model');
const M = globalThis.JTeamModel;

function fixture() {
  const state = JModel.empty();
  const create = (kind,fields) => M.save(state,kind,null,fields);
  const internal = create('area',{name:'Finanzas'});
  const external = create('area',{name:'Finanzas',scope:'external'});
  const team = create('subarea',{name:'Análisis',areaId:internal});
  const otherTeam = create('subarea',{name:'Análisis',areaId:external});
  const detail = 'Coordina liquidaciones.\nTermina el día a las 17:00.';
  const person = create('person',{name:'Mar',role:'Analista',detail,areaId:internal,subareaId:team});
  const other = create('person',{name:'Mar',areaId:external,subareaId:otherTeam});
  return {state,internal,external,team,otherTeam,detail,person,other,create};
}

test('mantiene el detalle y los identificadores al renombrar o archivar, y valida la relación entre área y subárea', () => {
  const {state,internal,external,team,otherTeam,detail,person,create} = fixture();
  const entry = () => M.resolve(state,'person',person);
  assert.deepEqual([entry().detail,entry().subareaName,entry().areaName,entry().scope],[detail,'Análisis','Finanzas','internal']);
  const baseline = JSON.stringify(state);
  assert.throws(()=>create('subarea',{name:'ANALISIS',areaId:internal}),/Ya existe una subárea/);
  assert.throws(()=>M.save(state,'person',person,{name:'Mar',areaId:internal,subareaId:otherTeam}),/subárea activa/);
  assert.equal(JSON.stringify(state),baseline);
  const oldRef = {field:'context',kind:'subarea',id:team,areaId:internal,areaName:'Finanzas',label:'Análisis',start:0,end:9};
  state.tasks.push({context:'@Análisis',mentions:[oldRef]});
  M.save(state,'subarea',team,{name:'Planificación',areaId:internal});
  M.save(state,'person',person,{name:'Mar',areaId:internal,role:'Socia'});
  assert.equal(entry().detail,detail);
  assert.equal(entry().subareaName,'Planificación');
  assert.equal(state.tasks[0].mentions[0],oldRef);
  M.setArchived(state,'subarea',team,true);
  assert.deepEqual(M.entries(state).filter(x=>x.id===person || x.id===team),[]);
  assert.equal(state.team.people.find(p=>p.id===person).archived,false);
  assert.throws(()=>create('person',{name:'Paz',areaId:internal,subareaId:team}),/subárea activa/);
  M.setArchived(state,'area',internal,true);
  assert.throws(()=>M.setArchived(state,'subarea',team,false),/Reactiva el área/);
  M.setArchived(state,'area',internal,false);
  M.setArchived(state,'subarea',team,false);
  assert.equal(entry().archived,false);
  M.save(state,'person',person,{name:'Mar Toledo',areaId:external,detail:'  '});
  assert.equal(entry().detail,undefined);
  assert.equal(entry().subareaId,undefined);
});

test('eliminar una subárea conserva las personas y su detalle, y sólo desvincula las menciones correspondientes', () => {
  const {state,internal,team,otherTeam,person,detail,create} = fixture();
  const members = M.subareaMemberIds(state,team);
  const personRef = {id:person,kind:'person',label:'Mar',areaId:internal,areaName:'Finanzas',subareaId:team,subareaName:'Análisis'};
  const teamRef = {id:team,kind:'subarea',label:'Análisis',areaId:internal};
  const otherRef = {id:otherTeam,kind:'subarea',label:'Análisis'};
  state.tasks.push({comment:'@Mar / @Análisis / @Análisis',mentions:[personRef,teamRef,otherRef]});
  const late = create('person',{name:'Luz',areaId:internal,subareaId:team,detail:'Crédito'});
  assert.throws(()=>M.remove(state,'subarea',team,members),/personas.*cambiaron/);
  const old = JSON.stringify(state);
  const staged = {...state};
  M.remove(staged,'subarea',team,M.subareaMemberIds(state,team));
  assert.equal(JSON.stringify(state),old);
  const direct = M.resolve(staged,'person',person);
  assert.equal(direct.detail,detail);
  assert.equal(direct.subareaId,undefined);
  assert.equal(M.resolve(staged,'person',late).areaId,internal);
  assert.ok(M.resolve(staged,'subarea',otherTeam));
  assert.equal(staged.tasks[0].comment,state.tasks[0].comment);
  const {subareaId,subareaName,...retained} = personRef;
  assert.deepEqual(staged.tasks[0].mentions,[retained,otherRef]);
  assert.notEqual(M.save(staged,'subarea',null,{name:'Análisis',areaId:internal}),team);
  assert.deepEqual(staged.tasks[0].mentions,[retained,otherRef]);
});

test('confirmar una eliminación de área detecta subáreas nuevas aunque no tengan integrantes', () => {
  const {state,internal,external,team,otherTeam,person,other,create} = fixture();
  const members = M.areaMemberIds(state,internal), children = M.areaSubareaIds(state,internal);
  const emptyTeam = create('subarea',{name:'Renta variable',areaId:internal});
  assert.throws(()=>M.remove(state,'area',internal,members,children),/subáreas cambiaron/);
  const transferred = create('person',{name:'Hugo',areaId:internal,subareaId:team});
  M.save(state,'person',transferred,{name:'Hugo',areaId:external,subareaId:otherTeam});
  state.tasks.push({comment:'@Análisis @Hugo',mentions:[
    {id:team,kind:'subarea',label:'Análisis',areaId:internal},
    {id:transferred,kind:'person',label:'Hugo',areaId:internal,areaName:'Finanzas',subareaId:team,subareaName:'Análisis'}
  ]});
  M.remove(state,'area',internal,members,M.areaSubareaIds(state,internal));
  assert.deepEqual([team,emptyTeam].map(id=>M.resolve(state,'subarea',id)),[undefined,undefined]);
  assert.equal(M.resolve(state,'person',person),undefined);
  assert.equal(M.resolve(state,'person',other).subareaId,otherTeam);
  assert.equal(M.resolve(state,'person',transferred).subareaId,otherTeam);
  assert.equal(state.tasks[0].comment,'@Análisis @Hugo');
  assert.deepEqual(state.tasks[0].mentions,[{id:transferred,kind:'person',label:'Hugo'}]);
});
