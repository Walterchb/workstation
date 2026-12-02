'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
require('../assets/ui');
require('../assets/model');
require('../assets/mentions');
require('../assets/insights');

const date = '2026-11-24';
const range = {from:date,to:date};

function record(comment, refs, extras = {}) {
  const mentions = refs.map(({kind,id,label,at}) => ({
    kind,id,label,field:'comment',start:at,end:at+1+label.length
  }));
  return JModel.task({id:'entry',title:'Avance',date,comment,mentions,...extras});
}

function report(task, period, full) {
  const state = {...JModel.empty(),tasks:[task]};
  return JInsights.makeReport(state,range,period,null,full);
}

// Capture the article supplied to the HTML template used by reportPaper.
function article(doc) {
  const previous = global.document;
  let html;
  global.document = {createElement(tag) {
    assert.equal(tag,'template');
    return {set innerHTML(value) { html = value; },content:{firstElementChild:{}}};
  }};
  try { JInsights.reportPaper(doc); }
  finally {
    if (previous === undefined) delete global.document;
    else global.document = previous;
  }
  return html;
}

test('Las ediciones del informe conservan el enlace elegido en nombres repetidos y texto entre líneas', () => {
  const comment = '  📎 @Riesgos (texto libre) y  @Riesgos.\n\tCon @Mesa & Control, @Mari\u0301a validó el anexo. '+ 'Detalle '.repeat(55);
  const refs = [
    {kind:'area',id:'area',label:'Riesgos',at:comment.lastIndexOf('@Riesgos')},
    {kind:'subarea',id:'sub',label:'Mesa & Control',at:comment.indexOf('@Mesa &')},
    {kind:'person',id:'person',label:'Mari\u0301a',at:comment.indexOf('@Mari')}
  ];
  const task = record(comment,refs);
  const unchanged = structuredClone(task);
  for (const period of ['day','week','month','custom']) {
    for (const full of [false,true]) {
      const doc = report(task,period,full);
      const {rows,mentions} = doc.sections.find(s=>s.kind === 'comments');
      const text = rows[0][2];
      if (full) assert.equal(text,comment.trim());
      else {
        assert.ok(text.endsWith('…'));
        assert.doesNotMatch(text,/\n|\t| {2}/);
      }
      assert.deepEqual(mentions[0].map(ref=>ref.id),['area','sub','person']);
      assert.equal(mentions[0][0].start,text.lastIndexOf('@Riesgos'));
      for (const ref of mentions[0]) assert.equal(text.slice(ref.start,ref.end),'@'+ref.label);
      const html = article(doc);
      assert.equal((html.match(/<mark\b/g) || []).length,3);
      assert.match(html,/@Riesgos \(texto libre\)/);
      assert.match(html,/<mark[^>]+data-mention-kind="area"[^>]*>@Riesgos<\/mark>/);
      assert.match(html,/<mark[^>]+data-mention-kind="subarea"[^>]*>@Mesa &amp; Control<\/mark>/);
      assert.match(html,/<mark[^>]+data-mention-kind="person"[^>]*>@Mari\u0301a<\/mark>/);
      assert.match(doc.footnote,/«Hecho»/);
    }
  }
  assert.deepEqual(task,unchanged);
});

test('Una mención parcialmente visible o posterior al corte sólo se pinta en la edición completa', () => {
  const label = 'NombreMuyLargoSinSeparadoresHastaElFinal';
  const comment = 'A'.repeat(183)+' @'+label+' y @Revisión.';
  const task = record(comment,[
    {kind:'person',id:'p',label,at:comment.indexOf('@'+label)},
    {kind:'subarea',id:'sub',label:'Revisión',at:comment.indexOf('@Revisión')}
  ]);
  const summary = report(task,'week',false), full = report(task,'week',true);
  assert.match(summary.sections[0].rows[0][2],/@NombreMuyLargo[^ ]*…$/);
  assert.deepEqual(summary.sections[0].mentions[0],[]);
  assert.doesNotMatch(article(summary),/<mark\b/);
  assert.deepEqual(full.sections[0].mentions[0].map(ref=>ref.id),['p','sub']);
  assert.equal((article(full).match(/<mark\b/g) || []).length,2);
});

test('Un comentario sin vínculos o con una referencia ya inválida sigue siendo texto libre', () => {
  const task = record('Correo a @Legal. <Borrador>',[]);
  task.mentions = [{kind:'area',id:'a',label:'Legal',field:'comment',start:0,end:6}];
  const html = article(report(task,'day',false));
  assert.doesNotMatch(html,/<mark\b/);
  assert.match(html,/@Legal\. &lt;Borrador&gt;/);
});
