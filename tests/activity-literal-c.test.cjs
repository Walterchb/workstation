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
    window: {addEventListener() {}, CSS:{highlights:new Map()}, Highlight:Set},
    document: {createElement:()=>({dataset:{},setAttribute() {},addEventListener() {}})}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/mentions.js'),'utf8'),runtime);
  const node = {
    tagName:'TEXTAREA',value:initial,selectionStart:initial.length,selectionEnd:initial.length,
    createValueRange() { return {disconnect() {}}; },
    setRangeText(value, start, end, mode) {
      assert.equal(mode,this.selectionStart===end?'end':'preserve');
      this.value=this.value.slice(0,start)+value+this.value.slice(end);
      this.selectionStart+=value.length-(end-start);
      this.selectionEnd=this.selectionStart;
    }
  };
  runtime.JMentions.bind(dialog,{field:()=>field,read:()=>refs,write:(_,next)=>{refs=next;}});
  listeners.focusin({target:node});
  return {node,refs:()=>refs,
    edit(inputType,value,caret=value.length,from=node.selectionStart,to=from) {
      const event={target:node,inputType};
      node.selectionStart=from; node.selectionEnd=to;
      listeners.beforeinput(event);
      node.value=value;
      node.selectionStart=node.selectionEnd=caret;
      listeners.input(event);
    }};
}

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
