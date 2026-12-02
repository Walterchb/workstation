'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../assets/mentions.js');
const {token,matches,rebase,copy,cleanTask,trimTask,forField,bind} = globalThis.JMentions;
const mention = (kind,id,label,start,field='context') => ({field,kind,id,label,start,end:start+label.length+1});

test('solo inicia una búsqueda en @ aislada y reconoce nombres compuestos, espacios y tildes', () => {
  const q = text => token(text,text.length,text.length);
  assert.equal(q('correo.persona@ejemplo'),null);
  assert.equal(q('Solicité @Ana\ndatos'),null);
  assert.equal(token('Para @Ana',5,8),null);
  assert.deepEqual(q('📂 (@Comité de Cr'),{start:4,end:17,query:'Comité de Cr'});
  const entries = [
    {kind:'area',name:'Comité de Créditos',id:'creditos',archived:false},
    {kind:'person',name:'José Pérez',areaName:'Fiscal',id:'p1',archived:false},
    {kind:'person',name:'José Pérez',areaName:'Comité de Créditos',id:'p2',archived:false},
    {kind:'person',name:'José Luis',areaName:'Otro',id:'p3',archived:true},
  ];
  assert.deepEqual(matches(entries,'jose cred').map(x=>x.id),['p2']);
  assert.equal(matches(entries,'José Pérez').length,2);
});

test('desplaza referencias únicamente al editar fuera de su texto y mantiene homónimos distintos', () => {
  const original = '@Ana @Ana', first=mention('person','p1','Ana',0), second=mention('person','p2','Ana',5);
  const note = mention('area','legal','Legal',0,'comment');
  assert.deepEqual(rebase([first,second,note],'context',original,'@Ana',{start:0,end:5}),[{...second,start:0,end:4},note]);
  assert.deepEqual(rebase([first,second,note],'context',original,'@Ana',{start:4,end:9}),[first,note]);
  assert.deepEqual(rebase([first],'context','@Ana','@Anaé',{start:4,end:4}),[]);
  assert.deepEqual(rebase([first],'context','@Ana','@Ana?',{start:4,end:4}),[first]);
  assert.deepEqual(rebase([first],'context','@Ana','@Anita',{start:3,end:4}),[]);
  assert.deepEqual(rebase([first],'context','@Ana','@Ana',{start:0,end:4}),[]);
});

test('trim, reutilizar, renombrar y retirar texto mantienen las referencias de cada campo', () => {
  const from = {context:'  Ya consulté a @Sol 😃  ', comment:'@TI!', mentions:[
    {...mention('person','42','Sol',16),areaId:'legal',areaName:'Legal'},
    mention('area','tech','TI',0,'comment')
  ]};
  trimTask(from);
  assert.equal(from.context,'Ya consulté a @Sol 😃');
  assert.deepEqual(forField(from,'context'),[{field:'context',kind:'person',label:'Sol',id:'42',areaId:'legal',areaName:'Legal',start:14,end:18}]);
  const next = copy(from,{context:from.context,comment:''});
  assert.equal(next.mentions.length,1);
  assert.notEqual(next.mentions[0],from.mentions[0]);
  // El nombre y el área de ese día permanecen en el texto y en la referencia, aunque cambie el directorio.
  assert.equal(next.mentions[0].label,'Sol');
  assert.equal(next.mentions[0].areaName,'Legal');
  next.context='Consulté nueva fecha';
  assert.ok(!Object.hasOwn(cleanTask(next),'mentions'));
  assert.ok(!Object.hasOwn(copy(from,{context:'Texto diferente',comment:''}),'mentions'));
  assert.ok(!Object.hasOwn(cleanTask({...from,kind:'space'}),'mentions'));
});

test('el desplegable escribe texto y conserva la identidad seleccionada aunque haya dos personas con igual nombre', () => {
  class Fake extends EventTarget {
    constructor(){ super(); this.dataset={}; this.style={}; this.attrs=new Map();this.children=[];this.hidden=true;this.isConnected=true;this.maxLength=-1;this.scrollHeight=80; }
    setAttribute(k,v){this.attrs.set(k,v);}
    removeAttribute(k){this.attrs.delete(k);}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=nodes;}
    getBoundingClientRect(){return {top:0,left:0,bottom:400,right:400,width:400,height:400};}
    scrollIntoView(){} focus(){}
    setRangeText(s,start,end){this.value=this.value.slice(0,start)+s+this.value.slice(end);this.selectionStart=this.selectionEnd=start+s.length;}
  }
  const dialog = new Fake(), node = new Fake(), listeners = new Map();
  dialog.addEventListener=(k,fn)=>{ const list=listeners.get(k)||[];list.push(fn);listeners.set(k,list);};
  function emit(key,data={}) {for(const fn of listeners.get(key)||[]) fn({target:node,preventDefault(){},stopImmediatePropagation(){},...data});}
  global.document={createElement:()=>new Fake()};
  global.window=new EventTarget();
  global.innerHeight=900;
  const people=[
    {id:'p1',kind:'person',name:'Ana',areaName:'Legal',areaId:'a1'},
    {id:'p2',kind:'person',name:'Ana',areaName:'Riesgos',areaId:'a2'}
  ];
  window.JTeamModel={entries:()=>people};
  let refs=[]; node.value='Hola '; node.selectionStart=node.selectionEnd=5;
  const menu=bind(dialog,{field:n=>n===node?'comment':null,state:()=>({}),read:()=>refs,write:(_,v)=>{refs=v;}});
  emit('focusin'); emit('beforeinput'); node.setRangeText('@A',5,5); emit('input');
  assert.deepEqual(dialog.children[0].children.map(r=>r.dataset.mentionId),['p1','p2']);
  emit('keydown',{key:'ArrowDown'});emit('keydown',{key:'Enter'});
  assert.equal(node.value,'Hola @Ana ');
  assert.deepEqual(refs,[{field:'comment',kind:'person',id:'p2',label:'Ana',start:5,end:9,areaId:'a2',areaName:'Riesgos'}]);
  menu.destroy();
});
