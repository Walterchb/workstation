import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceContext,workspaceIntent} from '../supabase/functions/workhub-chat/workspace-context.mjs';

const me='00', first='01', second='02', invited='03';
const member=(id,name,role='member')=>({id,name,role,email:'privado@example.test',photo:'no enviar imagen'});
const table=[
  {id:first,name:'Tesorería',role:'admin',members:[member(me,'RUIZ, MARÍA','admin'),member('11','TORRES, ANA'),member('12','LEÓN, ROSA MARÍA')]},
  {id:second,name:'Operaciones',role:'member',members:[member(me,'RUIZ, MARÍA'),member('11','TORRES, ANA'),member('13','LUNA, ROSA MARÍA'),member('14','TORRES, DIANA')]}
];
function setup(options={}) {
  const calls=[];
  const rpc=async (name,{p_action:action,p_args:args})=>{
    calls.push({name,action,args});
    assert.equal(name,'workance_space');
    if (action==='catalog') return {userId:me,teams:table.map(({id,name,role})=>({id,name,role})),invitations:[{teamId:invited,teamName:'Privado'}]};
    assert.equal(action,'meta');
    const team=table.find(t=>t.id===args.teamId);
    assert.ok(team,'ninguna consulta fuera del catálogo');
    return {...team,invitations:[{email:'no-compartir@example.test'}],records:[{title:'no-cargar-registros'}],goals:[{title:'no-cargar-objetivos'}]};
  };
  return {ctx:createWorkspaceContext({viewerId:me,rpc,...options}),calls};
}
test('explorar desde Personal sólo expone equipos vigentes y pide elegir si hay varios, sin leer sus integrantes',async()=>{
  const {ctx,calls}=setup();
  const list=await ctx.list();
  assert.deepEqual(list.teams,table.map(({id,name,role})=>({id,name,role})));
  const result=await ctx.resolve({team:'mi equipo'});
  assert.deepEqual(result.choices,table.map(({id,name})=>({id,name})));
  assert.equal(result.status,'ambiguous');
  assert.equal((await ctx.resolve({team:invited})).status,'not_found');
  assert.equal((await ctx.resolve({team:'Privado'})).status,'not_found');
  assert.deepEqual(calls.map(c=>c.action),['catalog']);
});
test('la búsqueda cruza orden y tildes del nombre, distingue identidades y reconoce una misma cuenta en dos equipos',async()=>{
  const {ctx,calls}=setup();
  const ana=await ctx.resolve({person:'Ana Torres'});
  assert.deepEqual(ana.member,{id:'11',name:'TORRES, ANA'});
  assert.deepEqual(ana.teams.map(t=>t.id),[first,second]);
  const homonyms=await ctx.resolve({person:'Rosa Maria'});
  assert.equal(homonyms.status,'ambiguous');
  assert.deepEqual(homonyms.choices.map(c=>c.teams.map(t=>t.name)),[['Tesorería'],['Operaciones']]);
  const rosa=await ctx.resolve({team:'equipo de tesoreria',person:'rosa'});
  assert.equal(rosa.member.id,'12');
  assert.doesNotMatch(JSON.stringify([ana,homonyms,rosa]),/privado@example|no-compartir|no-cargar|no enviar/);
  assert.equal(calls.length,3,'dos metadatos y un catálogo durante toda la consulta');
});
test('un filtro de integrante o equipo no puede ampliarse pidiendo otro equipo, todos o una persona distinta',async()=>{
  const {ctx,calls}=setup({currentTeamId:first,currentMemberId:'12',currentMeta:table[0]});
  const answer=await ctx.resolve({all:true});
  assert.equal(answer.member.id,'12');
  assert.deepEqual(answer.teams[0].members.map(m=>m.id),['12']);
  assert.equal((await ctx.resolve({person:'Ana'})).status,'not_found');
  assert.equal((await ctx.resolve({team:second})).status,'not_found');
  assert.equal(calls.length,0);
});
test('un catálogo de otro usuario o un detalle donde falta la cuenta actual no se utiliza',async()=>{
  const catalog=createWorkspaceContext({viewerId:me,rpc:async()=>({userId:'otro',teams:table})});
  await assert.rejects(catalog.list(),/membership/);
  const stale=createWorkspaceContext({viewerId:me,currentTeamId:first,rpc:async()=>({...table[0],members:[member('otro','RUIZ, OTRO')]})});
  await assert.rejects(stale.resolve(),/membership/);
});
test('todos los espacios y @me se resuelven al solicitarlo y un contacto del directorio no se trata como integrante',async()=>{
  const {ctx}=setup();
  assert.equal((await ctx.resolve({person:'@me'})).status,'ambiguous');
  const all=await ctx.resolve({all:true,person:'@me'});
  assert.equal(all.member.id,me);
  assert.equal(all.teams.length,2);
  const contact=await ctx.resolve({person:'Alfonso Externo'});
  assert.equal(contact.status,'not_found');
  assert.match(contact.reason,/directorio/);
});
test('pistas distinguen las vacaciones personales, colectivas y una consulta sobre las propias membresías',()=>{
  assert.equal(workspaceIntent('¿Cuándo son mis próximas vacaciones?').team,false);
  assert.equal(workspaceIntent('¿Quién vuelve de vacaciones?').team,true);
  assert.equal(workspaceIntent('¿Quién está disponible para el viernes?').team,true);
  assert.equal(workspaceIntent('¿De qué equipos soy integrante?').listTeams,true);
  assert.equal(workspaceIntent('Compara los pendientes de todos mis equipos').allTeams,true);
  assert.equal(workspaceIntent('¿Cuándo son las vacaciones de Lucía?').team,true);
});
