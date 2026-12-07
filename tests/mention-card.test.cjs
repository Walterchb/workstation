'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window=globalThis;
require('../assets/ui.js');
require('../assets/mentions.js');
require('../assets/mention-card.js');
const {identity,areaCard,markup}=JMentionCard;
const tag=data=>({dataset:{mentionRef:'id',mentionKind:'person',...data}});

test('conserva origen por ID, incluso para entradas homónimas y fichas de un equipo abiertas en Personal',()=>{
  assert.deepEqual(identity(tag({}),'viewer',''),{teamId:'',ownerId:'viewer',kind:'person',id:'id'});
  assert.equal(identity(tag({}),'viewer','equipo'),null);
  assert.equal(identity(tag({mentionOwner:'autor'}),'viewer','equipo').ownerId,'autor');
  assert.equal(identity(tag({mentionOwner:'autor',mentionRef:'["directorio","id"]'}),'viewer','equipo').ownerId,'directorio');
  assert.equal(identity(tag({mentionOwner:'autor',mentionTeam:'otro'}),'viewer','equipo'),null);
  assert.equal(identity(tag({mentionOwner:'autor',mentionTeam:'otro'}),'viewer','').teamId,'otro');
});

test('sólo las menciones registradas en vistas de lectura adquieren una ficha',()=>{
  const task={context:'@Ana / @Ana',mentions:[{kind:'person',id:'a"b',label:'Ana',field:'context',start:0,end:4}]};
  const html=JMentions.render(task,'context',true);
  assert.match(html,/data-mention-ref="a&quot;b"/);
  assert.equal(html.match(/data-mention-ref/g).length,1);
  assert.doesNotMatch(JMentions.render(task,'context'),/data-mention-ref/);
  assert.match(JMentions.render({...task,context:'@Sol'},'context',true),/^@Sol$/);
  assert.doesNotMatch(JMentions.render(task,'context',{inButton:true}),/tabindex/);
});

test('el organigrama destaca a la persona correcta por ID y conserva sólo el detalle seleccionado',()=>{
  const data={areas:[{id:'a',name:'Legal',scope:'external'},{id:'b',name:'Legal'}],
    subareas:[{id:'s',name:'Contratos',areaId:'a'},{id:'s2',name:'Archivo',archived:true,areaId:'a'}],
    people:[{id:'p',name:'Ana <P>',areaId:'a',subareaId:'s',role:'Abogada',email:'a@example.invalid',detail:'Contratos & anexos'},
      {id:'q',name:'Ana <P>',areaId:'a',role:'Socia',detail:'Otro detalle'},
      {id:'r',name:'Otra área',areaId:'b'},{id:'h',name:'Nombre archivado',archived:true,areaId:'a'}]};
  const card=areaCard(data,'person','p'),html=markup(card);
  assert.equal(card.tree[0].name,'Contratos');
  assert.deepEqual(card.tree[0].people[0],{name:'Ana <P>',role:'Abogada',selected:true});
  assert.match(html,/Ana &lt;P&gt;/);
  assert.match(html,/Contratos &amp; anexos/);
  assert.match(html,/Socia/);
  assert.doesNotMatch(html,/Ana <P>|example.invalid|Otro detalle|Nombre archivado|Otra área|Archivo/);
  assert.match(markup(areaCard(data,'subarea','s')),/jm-card-branch" data-current/);
  assert.doesNotMatch(markup(areaCard(data,'area','a')),/Contratos &amp; anexos/);
  assert.equal(areaCard(data,'person','desconocido'),null);
});
