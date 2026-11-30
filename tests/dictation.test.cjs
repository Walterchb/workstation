'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../assets/dictation.js'),'utf8');

function browser(options = {}) {
  const window = new EventTarget();
  const document = new EventTarget();
  const timers = new Map();
  const sessions = [];
  class Recognition {
    constructor() { sessions.push(this); }
    start() { this.started = true; }
    stop() { this.stopped = true; }
    abort() { this.aborted = true; }
  }
  if (!options.unsupported) window[options.prefixed ? 'webkitSpeechRecognition' : 'SpeechRecognition'] = Recognition;
  window.isSecureContext = options.secure !== false;
  window.navigator = {vendor:options.vendor,platform:options.platform};
  let timer = 0;
  vm.runInNewContext(source, {window, document, queueMicrotask,
    setTimeout(callback, delay) { timers.set(++timer,{callback,delay}); return timer; },
    clearTimeout(id) { timers.delete(id); }
  });
  function dictate() {
    const states = [], texts = [], levels = [], ends = [];
    const session = window.WorkanceDictation.start({
      onState:state => states.push(state), onText:text => texts.push(text), onLevel:level => levels.push(level),
      onEnd:({text,error,cancelled}) => ends.push({text,error,cancelled})
    });
    return {session,states,texts,levels,ends,recognition:sessions.at(-1)};
  }
  function tick(delay) {
    const entry = [...timers.entries()].find(([,t]) => t.delay === delay);
    assert.ok(entry, 'Temporizador de '+delay);
    timers.delete(entry[0]); entry[1].callback();
  }
  return {window,document,dictate,tick,timers,sessions};
}
const flush = () => Promise.resolve();
const result = (...words) => ({results: words.map(transcript => [{transcript}])});

test('Dictado en español por gesto directo, texto provisional que cambia y aceptación explícita',async () => {
  const {dictate,timers} = browser({prefixed:true});
  const {session,recognition,states,texts,levels,ends} = dictate();
  assert.equal(recognition.started,true);
  assert.equal(recognition.lang,'es-PE');
  assert.equal(recognition.interimResults,true);
  assert.equal(recognition.continuous,true);
  assert.deepEqual(states,[]);
  recognition.onstart();
  recognition.onspeechstart();
  recognition.onresult(result('Revisar con Julia'));
  recognition.onresult(result('Revisar con Julio', 'el informe'));
  // El servicio puede retirar la última hipótesis mientras decide el resultado.
  recognition.onresult(result('Revisar con Julio'));
  recognition.onspeechend();
  await flush();
  assert.deepEqual(states,['starting','listening']);
  assert.deepEqual(levels,[1,0]);
  assert.deepEqual(texts,['Revisar con Julia','Revisar con Julio el informe','Revisar con Julio']);
  session.stop();
  assert.equal(recognition.stopped,true);
  recognition.onresult(result('Revisar con Julio', 'el informe', '.'));
  recognition.onend();
  await flush();
  assert.deepEqual(ends,[{text:'Revisar con Julio el informe.',error:'',cancelled:false}]);
  assert.equal(timers.size,0);
});

test('Un cambio de palabras anima la voz aunque no haya eventos de audio',async () => {
  const {dictate,tick} = browser();
  const {session,recognition,levels} = dictate();
  recognition.onstart();
  recognition.onresult(result('Cierra el informe'));
  await flush();
  assert.deepEqual(levels,[1]);
  tick(420);
  await flush();
  assert.deepEqual(levels,[1,0]);
  session.cancel();
});

test('Una sola sesión, cancelación al salir, sin resultados tardíos', async () => {
  const {dictate,document,timers} = browser();
  const first = dictate();
  first.recognition.onresult(result('Descartar'));
  const second = dictate();
  await flush();
  assert.equal(first.recognition.aborted,true);
  assert.deepEqual(first.ends,[{text:'',error:'',cancelled:true}]);
  assert.deepEqual(first.texts,[]);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  second.session.cancel();
  await flush();
  assert.equal(second.recognition.aborted,true);
  assert.deepEqual(second.ends,[{text:'',error:'',cancelled:true}]);
  assert.equal(timers.size,0);
});

test('Permiso denegado, silencio, y recurso ocupado liberan el micrófono y dan una acción',async () => {
  for (const [code,expected] of [['not-allowed',/permiso/],['audio-capture',/micrófono/],['no-speech',/No se detectaron palabras/]]) {
    const {dictate,timers} = browser();
    const {recognition,ends} = dictate();
    recognition.onerror({error:code});
    await flush();
    assert.equal(recognition.aborted,true);
    assert.equal(ends.length,1);
    assert.equal(ends[0].text,'');
    assert.match(ends[0].error,expected);
    assert.equal(timers.size,0);
  }
});

test('Sin soporte y sin HTTPS se informa el motivo antes de solicitar el micrófono',async () => {
  for (const [options,expected] of [[{unsupported:true},/dictado del teclado/],[{secure:false},/HTTPS/]]) {
    const {window,dictate,sessions} = browser(options);
    assert.equal(window.WorkanceDictation.supported(),false);
    const {ends} = dictate();
    await flush();
    assert.equal(sessions.length,0);
    assert.equal(ends.length,1);
    assert.match(ends[0].error,expected);
  }
});

test('El dictado finaliza si el servicio queda pendiente y conserva una transcripción recuperada',async () => {
  const {dictate,tick,timers} = browser();
  const first = dictate();
  tick(60000);
  await flush();
  assert.match(first.ends[0].error,/no inició el dictado/);
  assert.equal(first.recognition.aborted,true);
  const next = dictate();
  next.recognition.onstart();
  next.recognition.onresult(result('Actualizar el prospecto'));
  next.session.stop();
  tick(3500);
  await flush();
  assert.deepEqual(next.ends,[{text:'Actualizar el prospecto',error:'',cancelled:false}]);
  assert.equal(next.recognition.aborted,true);
  assert.equal(timers.size,0);
});

test('Guía contextual del dictado si Safari restringe el servicio o si Windows no ofrece reconocimiento', async () => {
  const apple = browser({prefixed:true,vendor:'Apple Computer, Inc.'}).dictate();
  apple.recognition.onerror({error:'service-not-allowed'});
  const windows = browser({unsupported:true,platform:'Win32'}).dictate();
  await flush();
  assert.match(apple.ends[0].error,/Siri/);
  assert.match(windows.ends[0].error,/Windows \+ H/);
});

test('Un corte de red deja disponible el texto recuperado', async () => {
  const {dictate} = browser();
  const {recognition,ends} = dictate();
  recognition.onresult(result('Conservar este avance'));
  recognition.onerror({error:'network'});
  await flush();
  assert.equal(ends[0].text,'Conservar este avance');
  assert.match(ends[0].error,/conectar/);
  assert.equal(ends[0].cancelled,false);
});
