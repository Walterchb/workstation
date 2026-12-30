'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function editor(field, initial, refs=[]) {
  const listeners = {};
  const dialog = {
    append() {},
    addEventListener(type, handler) { listeners[type] = handler; }
  };
  const runtime = {
    Event,
    InputEvent:class extends Event {
      constructor(type,options) { super(type,options);this.inputType=options.inputType;this.data=options.data; }
    },
    window: {addEventListener() {}, CSS:{highlights:new Map()}, Highlight:Set},
    document: {createElement:()=>({dataset:{},setAttribute() {},addEventListener() {}})}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/mentions.js'),'utf8'),runtime);
  const node = {
    tagName:'TEXTAREA',value:initial,selectionStart:initial.length,selectionEnd:initial.length,
    dispatchEvent(event) { listeners[event.type]({target:node,inputType:event.inputType,data:event.data}); },
    createValueRange() { return {disconnect() {}}; },
    setRangeText(value, start, end, mode) {
      assert.equal(mode,this.selectionStart===end?'end':'preserve');
      this.value=this.value.slice(0,start)+value+this.value.slice(end);
      this.selectionStart+=value.length-(end-start);
      this.selectionEnd=this.selectionStart;
    }
  };
  const menu=runtime.JMentions.bind(dialog,{field:()=>field,read:()=>refs,write:(_,next)=>{refs=next;}});
  listeners.focusin({target:node});
  return {node,refs:()=>refs,flush:()=>menu.flushText(node),
    emit:type=>listeners[type]({target:node}),
    close(type) {
      let prevented=false;
      listeners[type]({target:node,cancelable:true,key:')',data:')',inputType:'insertText',
        preventDefault(){prevented=true;},stopPropagation(){}});
      return prevented;
    },
    edit(inputType,value,caret=value.length,from=node.selectionStart,to=from,isComposing=false) {
      const event={target:node,inputType,isComposing};
      node.selectionStart=from; node.selectionEnd=to;
      listeners.beforeinput(event);
      node.value=value;
      node.selectionStart=node.selectionEnd=caret;
      listeners.input(event);
    }};
}

test('intercepta únicamente el cierre de (c) o (C) y respeta la selección y los campos de lectura',()=>{
  for(const type of ['keydown','beforeinput']) {
    for(const field of ['comment','context']) {
      const e=editor(field,'Nota (c con texto');
      e.node.selectionStart=e.node.selectionEnd=7;
      assert.equal(e.close(type),true);
      assert.equal(e.node.value,'Nota (c) con texto');
      assert.equal(e.node.selectionStart,8);
      assert.equal(e.close(type),false);
      const other=editor(field,'(b');
      assert.equal(other.close(type),false);
      const ro=editor(field,'(C');
      ro.node.readOnly=true;
      assert.equal(ro.close(type),false);
      ro.node.readOnly=false;
      assert.equal(ro.close(type),true);
      assert.equal(ro.node.value,'(C)');
      const selected=editor(field,'(c más');
      selected.node.selectionStart=2;
      assert.equal(selected.close(type),false);
    }
  }
});

test('un expansor intercepta el cierre antes del editor, borra dos caracteres y pega el símbolo',()=>{
  const e=editor('context','Nota ');
  e.edit('insertText','Nota (');
  e.edit('insertText','Nota (c');
  e.edit('deleteContentBackward','Nota (');
  e.edit('deleteContentBackward','Nota ');
  e.edit('insertFromPaste','Nota ©');
  assert.equal(e.node.value,'Nota (c)');
});

test('mantiene (c) antes de una mención y conserva el separador añadido por el teclado',()=>{
  const e=editor('context','Ver (c) @Ana',[{field:'context',kind:'person',id:'1',label:'Ana',start:8,end:12}]);
  e.edit('insertReplacementText','Ver ©  @Ana',6,7);
  assert.equal(e.node.value,'Ver (c)  @Ana');
  assert.equal(e.node.selectionStart,8);
  assert.equal(e.refs()[0].start,9);
  assert.equal(e.refs()[0].end,13);
});

test('Comentario conserva minúscula y mayúscula al completar el paréntesis o cambiar un atajo completo',()=>{
  const e=editor('comment','Punto (c');
  e.edit('insertText','Punto ©');
  assert.equal(e.node.value,'Punto (c)');
  e.edit('insertText','Punto (c) y (C)');
  e.edit('insertReplacementText','Punto (c) y ©');
  assert.equal(e.node.value,'Punto (c) y (C)');
  assert.equal(e.node.selectionStart,e.node.value.length);
});

test('no altera un © original, escrito o pegado expresamente ni otras correcciones',()=>{
  const e=editor('comment','© Inicio');
  e.edit('insertText','© Inicio ©');
  assert.equal(e.node.value,'© Inicio ©');
  e.edit('insertText','© Inicio © (c)');
  e.edit('insertFromPaste','© Inicio © ©',12,11,14);
  assert.equal(e.node.value,'© Inicio © ©');
  e.edit('insertText','Texto (c)');
  e.edit('insertText','Texto ©',7,6,9);
  assert.equal(e.node.value,'Texto ©');
  e.edit('insertReplacementText','Otro ©');
  assert.equal(e.node.value,'Otro ©');
});

test('recupera una sustitución en varios pasos, aunque el teclado borre letra por letra',()=>{
  for (const field of ['context','comment']) {
    const e=editor(field,'Nota © anterior. (C)');
    for (const suffix of ['(C','(','']) e.edit('deleteContentBackward','Nota © anterior. '+suffix);
    e.edit('insertText','Nota © anterior. © ');
    assert.equal(e.node.value,'Nota © anterior. (C) ');
    assert.equal(e.node.selectionStart,e.node.value.length);
  }
});

test('protege el texto recién escrito cuando el corrector selecciona el atajo y escribe ©',()=>{
  const e=editor('context','Texto (c');
  e.edit('insertText','Texto (c)');
  e.edit('insertText','Texto ©',7,6,9);
  assert.equal(e.node.value,'Texto (c)');
});

test('una extensión puede emitir input sin tipo y mover el cursor al final de la celda',()=>{
  const ref={field:'comment',kind:'person',id:'1',label:'Ana',start:11,end:15};
  const e=editor('comment','Punto (c): @Ana en copia.\n© fuente',[ref]);
  e.node.value='Punto ©: @Ana en copia.\n© fuente';
  e.node.selectionStart=e.node.selectionEnd=e.node.value.length;
  e.emit('input');
  assert.equal(e.node.value,'Punto (c): @Ana en copia.\n© fuente');
  assert.equal(e.refs()[0].start,11);
  assert.equal(e.node.selectionStart,e.node.value.length);
});

test('respeta la mayúscula del atajo durante la composición de texto y con selector emoji',()=>{
  const e=editor('context','Referencia (C');
  e.edit('insertCompositionText','Referencia ©\ufe0f ',14,13,13,true);
  e.emit('compositionend');
  assert.equal(e.node.value,'Referencia (C) ');
});

test('restaura cambios silenciosos al cambiar de celda, al terminar la composición y al guardar',()=>{
  for (const type of ['change','keyup','compositionend','focusout','save']) {
    const e=editor('comment','© anterior (c)');
    e.node.value='© anterior ©';
    e.node.selectionStart=e.node.selectionEnd=e.node.value.length;
    if(type==='save') e.flush();
    else e.emit(type);
    assert.equal(e.node.value,'© anterior (c)',type);
  }
});

test('un pegado explícito o deshacer conserva © incluso cuando se acaba de escribir (c)',()=>{
  for (const type of ['insertFromPaste','insertFromDrop','historyUndo','historyRedo']) {
    const e=editor('comment','Texto (c');
    e.edit('insertText','Texto (c)');
    e.edit(type,'Texto ©',7,6,9);
    e.emit('focusout');
    assert.equal(e.node.value,'Texto ©',type);
  }
});

test('distingue los tres retrocesos del expansor de un pegado en otra posición o de varias palabras',()=>{
  for (const [paste,expected] of [
    ['Nota © al final','Nota (C) al final'],
    ['Nota  al final©','Nota  al final©'],
    ['Nota © fuente al final','Nota © fuente al final']
  ]) {
    const e=editor('context','Nota  al final');
    for (const suffix of ['(','(C','(C)']) {
      e.edit('insertText','Nota '+suffix+' al final',5+suffix.length,4+suffix.length);
    }
    for (const suffix of ['(C','(','']) e.edit('deleteContentBackward','Nota '+suffix+' al final',5+suffix.length);
    e.edit('insertFromPaste',paste,paste.indexOf('©')+1,paste.indexOf('©'));
    assert.equal(e.node.value,expected);
  }
});
