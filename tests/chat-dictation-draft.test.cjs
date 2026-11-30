const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname,'../assets/chat-dictation.js'),'utf8');

function composer(value,start,end,limit=3000) {
  const input = {value,selectionStart:start,selectionEnd:end,maxLength:limit,focus(){},
    setSelectionRange(from,to) { this.selectionStart=from; this.selectionEnd=to; }};
  const controls = {textarea:input};
  const form = {isConnected:true,classList:{add(){},remove(){}},addEventListener(){},
    querySelector(s) { return controls[s] ||= {dataset:{},focus(){}}; }};
  let events,stopped=0,cancelled=0,draft=value;
  const window = {WorkanceDictation:{start(handlers) {
    events=handlers;
    return {stop(){stopped++;},cancel(){cancelled++;}};
  }}};
  vm.runInNewContext(code,{window});
  const ui=window.JChatDictation.mount(form,()=>{},text=>{draft=text;});
  const button=s=>controls['['+s+']'];
  return {input,ui,button,get events(){return events;},get draft(){return draft;},
    get stopped(){return stopped;},get cancelled(){return cancelled;},start(){button('data-chat-mic').onclick();}};
}

test('las revisiones provisionales reemplazan la misma selección una sola vez y terminar deja el texto en el borrador',()=>{
  const c=composer('Revisar los datos hoy',8,17);
  c.start(); c.events.onState('listening');
  c.events.onText('bon'); c.events.onText('bonos');
  assert.equal(c.input.value,'Revisar bonos hoy');
  assert.equal(c.draft,'Revisar los datos hoy');
  c.button('data-voice-finish').onclick();
  assert.equal(c.stopped,1);
  c.events.onEnd({text:'bonos nuevos'});
  assert.equal(c.draft,'Revisar bonos nuevos hoy');
  assert.equal(c.input.selectionStart,20);
  assert.equal(c.ui.active,false);
});

test('cancelar conserva el texto y la selección original aunque llegue un resultado anterior',()=>{
  const c=composer('¿Qué sigue?',1,4);
  c.start(); c.events.onText('Cuándo');
  const previous=c.events;
  c.button('data-voice-cancel').onclick();
  assert.equal(c.cancelled,1);
  assert.equal(c.input.value,'¿Qué sigue?');
  assert.deepEqual([c.input.selectionStart,c.input.selectionEnd],[1,4]);
  c.start();
  previous.onEnd({text:'respuesta tardía'});
  assert.equal(c.draft,'¿Qué sigue?');
  c.events.onEnd({error:'Permiso denegado'});
  assert.equal(c.input.value,'¿Qué sigue?');
  assert.equal(c.button('data-voice-feedback').textContent,'Permiso denegado');
});

test('el límite de caracteres protege el sufijo y la parte reconocida se conserva aunque el servicio se interrumpa',()=>{
  const c=composer('Con , hoy.',4,4,12);
  c.start(); c.events.onEnd({text:'Ana María',error:'Se interrumpió el servicio.'});
  assert.equal(c.draft,'Con An, hoy.');
  assert.match(c.button('data-voice-feedback').textContent,/Se interrumpió.*12 caracteres/);
  const emoji=composer('Yo:',3,3,4);
  emoji.start(); emoji.events.onEnd({text:'🙂'});
  assert.equal(emoji.draft,'Yo:');
});
