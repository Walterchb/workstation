'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
require('../assets/mentions.js');
global.window=globalThis;
require('../assets/ui.js');
const ui=window.JUI;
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

test('el selector distingue homónimos por cargo, área y procedencia', () => {
  const entries = [
    {kind:'person',id:'ext',name:'Ana Pérez',areaName:'Legal',scope:'external',role:'Socia'},
    {kind:'person',id:'int',name:'Ana Pérez',areaName:'Legal',scope:'internal',role:'Abogada'},
    {kind:'area',id:'areaext',name:'Legal',scope:'external'}
  ];
  assert.deepEqual(matches(entries,'Ana Pérez').map(x=>x.id), ['int','ext']);
  assert.deepEqual(matches(entries,'legal socia').map(x=>x.id), ['ext']);
  assert.deepEqual(matches(entries,'ana interna').map(x=>x.id), ['int']);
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

function picker() {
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
  window.JUI=ui;
  return {dialog,node,emit};
}

test('el desplegable escribe texto y conserva la identidad seleccionada aunque haya dos personas con igual nombre', () => {
  const {dialog,node,emit}=picker();
  const people=[
    {id:'p1',kind:'person',name:'Ana',areaName:'Legal',areaId:'a1'},
    {id:'p2',kind:'person',name:'Ana',areaName:'Riesgos',areaId:'a2',subareaId:'sub2',subareaName:'Crédito',role:'Analista'}
  ];
  window.JTeamModel={entries:()=>people};
  let refs=[]; node.value='Hola '; node.selectionStart=node.selectionEnd=5;
  const menu=bind(dialog,{field:n=>n===node?'comment':null,state:()=>({}),read:()=>refs,write:(_,v)=>{refs=v;}});
  emit('focusin'); emit('beforeinput'); node.setRangeText('@A',5,5); emit('input');
  const choices=dialog.children[0].children;
  assert.deepEqual(choices.map(row=>row.dataset.mentionId),['p1','p2']);
  assert.deepEqual(choices[0].children[1].children.map(el=>el.textContent),['Ana']);
  assert.deepEqual(choices[1].children[1].children.map(el=>el.textContent),['Ana','Analista']);
  assert.ok(choices.every(row=>row.children[2].textContent === 'Persona' && row.children[0].innerHTML.includes('<svg')));
  emit('keydown',{key:'ArrowDown'});emit('keydown',{key:'Enter'});
  assert.equal(node.value,'Hola @Ana ');
  assert.deepEqual(refs,[{field:'comment',kind:'person',id:'p2',label:'Ana',start:5,end:9,areaId:'a2',areaName:'Riesgos',subareaId:'sub2',subareaName:'Crédito',role:'Analista'}]);

  people.push({kind:'subarea',id:'sub2',name:'Crédito',areaId:'a2',areaName:'Riesgos'},
    {kind:'subarea',id:'sub3',name:'Crédito',areaId:'a3',areaName:'Consultoría',scope:'external'});
  emit('beforeinput'); node.setRangeText('@Créd',10,10); emit('input');
  const teams=dialog.children[0].children;
  assert.deepEqual(teams.map(row=>row.dataset.mentionId),['sub3','sub2','p2']);
  assert.equal(teams[0].children[2].textContent,'Subárea');
  assert.equal(teams[0].children[1].children[1].textContent,'Consultoría (externa)');
  emit('keydown',{key:'Enter'});
  assert.deepEqual(refs[1],{field:'comment',kind:'subarea',id:'sub3',label:'Crédito',start:10,end:18,areaId:'a3',areaName:'Consultoría'});
  menu.destroy();
});

test('el editor combina el directorio propio y las áreas compartidas por membresía y descarta respuestas obsoletas', async () => {
  const {dialog,node,emit}=picker();
  require('../assets/team-model');
  window.JTeamModel=globalThis.JTeamModel;
  require('../assets/shared-areas');
  const local={team:{areas:[{id:'a',name:'Legal'}],people:[]}};
  let user='colega';
  const pending=[];
  window.JStore={activeOwner:()=>user,teamAreaRequest(action,args) {
    assert.equal(action,'mention-catalog');assert.deepEqual(args,{});
    return new Promise((resolve,reject)=>pending.push({resolve,reject}));
  }};
  const source={ownerId:'walter',ownerName:'Walter',teamNames:['Finanzas','Riesgos'],
    area:{id:'a',name:'Legal'},subareas:[{id:'s',areaId:'a',name:'Contratos'}],
    people:[{id:'p',areaId:'a',subareaId:'s',name:'Ana',role:'Abogada'}]};
  const catalog={userId:user,areas:[source,{...source,ownerId:user}]};
  const ids=()=>dialog.children[0].children.map(row=>row.dataset.mentionId);
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  const type=value=>{
    emit('beforeinput');node.setRangeText(value,node.selectionStart,node.selectionEnd);emit('input');
  };
  let refs=[];
  node.value='';node.selectionStart=node.selectionEnd=0;
  const menu=bind(dialog,{field:n=>n===node?'comment':null,state:()=>local,read:()=>refs,write:(_,v)=>{refs=v;}});
  try {
    assert.equal(pending.length,0);
    type('@');
    assert.deepEqual(ids(),['a']);
    type('A');type('n');
    assert.equal(pending.length,1);
    pending.shift().resolve(catalog);await tick();
    const key=id=>JSON.stringify(['walter',id]);
    assert.deepEqual(ids(),[key('p'),key('s'),key('a')]);
    assert.deepEqual(dialog.children[0].children[0].children[1].children.map(el=>el.textContent),['Ana','Abogada']);
    emit('keydown',{key:'Enter'});
    assert.deepEqual(refs,[{field:'comment',kind:'person',id:key('p'),label:'Ana',start:0,end:4,
      areaId:key('a'),areaName:'Legal',subareaId:key('s'),subareaName:'Contratos',role:'Abogada'}]);
    assert.match(globalThis.JMentions.render({comment:node.value,mentions:refs},'comment'),/>@Ana<\/mark>/);
    type('@');
    window.dispatchEvent(new Event('workance:teams-changed'));
    assert.equal(pending.length,2);
    pending.pop().resolve({userId:user,areas:[]});await tick();
    pending.pop().resolve(catalog);await tick();
    assert.deepEqual(ids(),['a']);
    emit('keydown',{key:'Escape'});
    type(' ');type('@');
    pending.shift().reject(new Error('Sin red'));await tick();
    assert.deepEqual(ids(),['a']);
    emit('keydown',{key:'Escape'});
    type(' ');type('@');
    user='otra-cuenta';
    pending.shift().resolve(catalog);await tick();
    assert.equal(dialog.children[0].hidden,true);
    assert.equal(local.team.areas.length,1);
  } finally {menu.destroy();}
});

test('los distintivos colorean sólo los rangos enlazados y escapan contenido, atributos y texto sin enlazar', () => {
  const context = '@Ana > @Legal, @Ana y <em>texto</em>';
  const refs = [mention('person','p1','Ana',0), mention('area','a1','Legal',7)];
  const task = {context,mentions:[{...refs[0], areaName:'Legal',role:'Abogada" >'}, refs[1], refs[1], mention('area','no','Falsa',2)]};
  const html = globalThis.JMentions.render(task,'context');
  assert.match(html,/data-mention-kind="person"[^>]*aria-description="Abogada&quot; &gt;"/);
  assert.doesNotMatch(html,/ title=/);
  assert.match(globalThis.JMentions.render({context:'@Ana',mentions:[{...refs[0],areaName:'Legal'}]},'context'),/aria-description="Persona"/);
  assert.match(html,/data-mention-kind="area"[^>]*>@Legal<\/mark>, @Ana y &lt;em&gt;texto&lt;\/em&gt;/);
  assert.equal((html.match(/<mark /g)||[]).length,2);
  assert.equal(globalThis.JMentions.render({...task,kind:'space'},'context'),'@Ana &gt; @Legal, @Ana y &lt;em&gt;texto&lt;/em&gt;');
});

test('los rangos nativos siguen la edición y se liberan al redibujar o cerrar el editor', () => {
  const registry = new Map();
  Object.assign(window,{CSS:{highlights:registry},Highlight:Set});
  const dialog = new EventTarget();
  dialog.append=()=>{};
  const node = {tagName:'TEXTAREA', value:'Para @Ana y @Mesa', isConnected:true,
    createValueRange(start,end){ return {start,end,disconnect(){this.closed=true;}}; }};
  let refs = [mention('person','p','Ana',5,'comment'),mention('subarea','s','Mesa',12,'comment')];
  const menu = bind(dialog,{field:()=> 'comment',read:()=>refs});
  menu.refresh(node);
  const a=[...registry.get('wm-mention-person')][0], team=[...registry.get('wm-mention-subarea')][0];
  assert.deepEqual([a.start,a.end,team.start,team.end],[5,9,12,17]);
  menu.refresh(node);
  assert.equal(registry.get('wm-mention-person').size,1);

  const next='🗂️ '+node.value;
  refs=rebase(refs,'comment',node.value,next,{start:0,end:0});
  node.value=next;
  menu.refresh(node);
  assert.ok(a.closed && team.closed);
  const moved=[...registry.get('wm-mention-subarea')][0];
  assert.equal(node.value.slice(moved.start,moved.end),'@Mesa');
  node.isConnected=false;
  menu.prune();
  assert.ok(moved.closed);
  assert.equal(registry.size,0);
  node.isConnected=true;
  menu.refresh(node);
  menu.destroy();
  assert.equal(registry.size,0);
});

test('un motor que rechaza el segundo rango continúa con el espejo sin dejar un resaltado parcial', () => {
  class Element extends EventTarget {
    constructor(){super();this.style={};this.dataset={};this.classList=new Set();this.classList.remove=this.classList.delete;}
    append(){} after(sibling){this.sibling=sibling;} remove(){this.removed=true;} setAttribute(){}
    getBoundingClientRect(){return {top:0,left:0,width:250,height:55};}
  }
  global.document={createElement:()=>new Element()};
  global.getComputedStyle=()=>({});
  let count=0;
  class PartialHighlight extends Set {
    add(range){if (++count===2) throw new TypeError(); return super.add(range);}
  }
  const registry=new Map();
  Object.assign(window,{CSS:{highlights:registry},Highlight:PartialHighlight});
  const dialog=new Element(), node=new Element();
  const ranges=[];
  Object.assign(node,{tagName:'TEXTAREA',value:'@Ana @Mesa',parentElement:new Element(),clientWidth:250,clientHeight:55,
    createValueRange(){const range={disconnect(){this.closed=true;}};ranges.push(range);return range;}});
  const menu=bind(dialog,{field:()=> 'comment', read:()=>[mention('person','p','Ana',0,'comment'),mention('subarea','s','Mesa',5,'comment')]});
  menu.refresh(node);
  assert.equal(registry.size,0);
  assert.ok(ranges.length===2 && ranges.every(range=>range.closed));
  assert.equal(node.sibling.className,'jmention-mirror');
  menu.refresh(node);
  assert.equal(count,2);
  menu.destroy();
  assert.ok(node.sibling.removed);
});

test('Cerrar el chat sobre el editor libera solo sus rangos y conserva las menciones de la celda', () => {
  const registry=new Map();
  Object.assign(window,{CSS:{highlights:registry},Highlight:Set});
  const refs=[{kind:'person',start:0,end:4}];
  const textarea=()=>({tagName:'TEXTAREA',value:'@Ana',isConnected:true,
    createValueRange(start,end) { return {start,end,disconnect(){this.closed=true;}}; }});
  const cell=textarea(), message=textarea();
  const sheet=globalThis.JMentions.textHighlighter(new EventTarget());
  const chat=globalThis.JMentions.textHighlighter(new EventTarget());
  const paint=()=>{throw Error('El navegador admite rangos nativos.');};
  try {
    sheet.paint(cell,refs,paint);
    chat.paint(message,refs,paint);
    const [cellRange,chatRange]=registry.get('wm-mention-person');
    assert.equal(registry.get('wm-mention-person').size,2);
    chat.destroy();
    chat.paint(message,refs,paint);
    assert.deepEqual([...registry.get('wm-mention-person')],[cellRange]);
    assert.equal(chatRange.closed,true);
  } finally {
    chat.destroy();
    sheet.destroy();
  }
  assert.equal(registry.size,0);
});
