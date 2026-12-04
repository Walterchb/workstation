const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const code=fs.readFileSync(path.join(__dirname,'../assets/chat-mentions.js'),'utf8');
const ui={esc:value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')};
function load() {
  const window={JUI:ui};
  vm.runInNewContext(code,{window});
  return window.JChatMentions;
}
const api=load();
const plain=value=>JSON.parse(JSON.stringify(value));
const atEnd=value=>api.trigger(value,value.length,value.length);
const person={kind:'person',label:'Ana',id:'p1',detail:'Control'};
const goal={kind:'goal',label:'Cierre',id:'g1'};
test('los tres símbolos solo inician opciones en un límite de palabra y respetan la selección',()=>{
  assert.equal(atEnd('¿@')?.kind,'person');
  assert.equal(atEnd('sobre /control de gestión')?.query,'control de gestión');
  assert.equal(atEnd('y //')?.kind,'activity');
  for (const text of ['ella@empresa.com','https://ejemplo.pe','8/2','8 / 2','8 /','hola / ', '@Ana\n','¿hoy?']) assert.equal(atEnd(text),null,text);
  assert.equal(api.trigger('es @Ana',3,7),null);
  assert.deepEqual(plain(api.trigger('¿@Andrea recibió?',4,4)),{kind:'person',query:'An',start:1,end:8});
});

test('seleccionar solo sustituye el token, y conserva la pregunta que sigue y el ID original',()=>{
  const value='¿@Ana lo recibió?';
  const result=api.insert(value,[],api.trigger(value,3,3),{...person,label:'Ana María'},3000);
  assert.equal(result.value,'¿@Ana María lo recibió?');
  assert.equal(result.value.slice(result.caret),'lo recibió?');
  assert.deepEqual(plain(api.keys(result.refs)),[{kind:'person',id:'p1'}]);
  assert.equal(api.trigger(result.value,6,6,result.refs),null);
  const second=api.insert(result.value+' /',result.refs,atEnd(result.value+' /'),goal,3000);
  const prepended='Consulta '+second.value;
  assert.deepEqual(plain(api.keys(api.rebase(second.value,prepended,second.refs))),[{kind:'person',id:'p1'},{kind:'goal',id:'g1'}]);
  const edited=prepended.replace('Ana María','Ana José');
  const refs=api.rebase(prepended,edited,api.rebase(second.value,prepended,second.refs));
  assert.deepEqual(plain(api.keys(refs)),[{kind:'goal',id:'g1'}]);
});
test('si hay dos personas homónimas, eliminar la primera conserva la identidad de la segunda',()=>{
  const value='@Ana @Ana';
  const refs=[{...person,start:0,end:4},{...person,id:'p2',start:5,end:9}];
  for (const selection of [{start:0,end:5},{start:5,end:5,type:'deleteWordBackward'}]) {
    const edited=api.rebase(value,'@Ana',refs,selection);
    assert.deepEqual(plain(api.keys(edited)),[{kind:'person',id:'p2'}]);
    assert.equal(edited[0].start,0);
  }
  assert.deepEqual(plain(api.keys(api.rebase(value,'@Ana',refs,{start:4,end:9}))),[{kind:'person',id:'p1'}]);
  assert.equal(api.rebase('@Ana','@Anabel',[refs[0]]).length,0);
});
test('el límite cuenta IDs distintos; el texto, los títulos y los detalles se escapan al mostrarlos',()=>{
  let value='',refs=[];
  for(let i=0;i<8;i++){
    value+='@';const picked=api.insert(value,refs,atEnd(value),{...person,id:'p'+i},3000);
    ({value,refs}=picked);
  }
  assert.equal(api.insert(value+'@',refs,atEnd(value+'@'),{...person,id:'p9'},3000),null);
  assert.equal(api.insert(value+'@',refs,atEnd(value+'@'),person,3000),null);
  assert.equal(api.insert('@',[],atEnd('@'),person,3),null);
  const title='<Ejemplo>';
  const selected=api.insert('/ ',[],{start:0,end:1,kind:'goal'},{...goal,label:title,detail:'"texto"'},3000);
  assert.match(api.markup(selected.value,selected.refs),/&lt;Ejemplo&gt;/);
  assert.doesNotMatch(api.markup(selected.value,selected.refs),/<Ejemplo>|title=""texto""/);
});

test('cada referencia elegida aparece una sola vez al escribir y enviar, incluso tras dictar texto',()=>{
  for (const [sign,option] of [['@',person],['/',goal],['//',{kind:'activity',id:'a1',label:'Revisar cartera'}]]) {
    const first=api.insert(sign,[],atEnd(sign),option,3000);
    const dictated=first.value+'para mañana';
    const refs=api.rebase(first.value,dictated,first.refs);
    const retry=dictated+' '+sign;
    assert.equal(api.insert(retry,refs,atEnd(retry),option,3000),null);
    const distinct=api.insert(retry,refs,atEnd(retry),{...option,id:'different'},3000);
    assert.deepEqual(plain(api.keys(distinct.refs)),[{kind:option.kind,id:option.id},{kind:option.kind,id:'different'}]);
    assert.equal(dictated,sign+option.label+' para mañana');
    const html=api.markup(dictated,refs);
    assert.equal(html.replace(/<[^>]+>/g,''),dictated);
    assert.equal((html.match(/<mark /g)||[]).length,1);
    assert.ok(html.includes('<mark class="jmention-tag" data-mention-kind="'+option.kind+'"'));
    assert.deepEqual(plain(api.keys(api.rebase(dictated,sign,refs))),[]);
    assert.ok(api.insert(sign,[],atEnd(sign),option,3000));
  }
});
