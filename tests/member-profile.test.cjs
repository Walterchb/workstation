'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
global.window=globalThis;
require('../assets/model');
require('../assets/ui');
require('../assets/member-profile');
const {yearData,intensity,avatar}=window.JMemberProfile;

test('el mapa limita su año al corte de Lima y conserva el 29 de febrero',()=>{
  const data=yearData(2024,'2024-03-01',[
    {date:'2023-12-31',count:4},{date:'2024-02-29',count:7},{date:'2024-03-01',count:2},
    {date:'2024-03-02',count:3},{date:'2024-02-30',count:99},{date:'2024-01-07',count:0}
  ]);
  assert.equal(data.total,9);
  assert.equal(data.counts.size,2);
  assert.equal(data.counts.get('2024-02-29'),7);
  assert.equal(data.through,'2024-03-01');
  assert.equal(yearData(2024,'2026-01-07',[]).through,'2024-12-31');
});
test('la escala de intensidad permanece comparable entre personas y años',()=>{
  assert.deepEqual([0,1,2,3,4,6,7,20].map(intensity),[0,1,2,2,3,3,4,4]);
});
test('las iniciales respetan apellidos y nombres y la foto admite el formato de Workance',()=>{
  assert.match(avatar({name:'DE LA CRUZ, ÁNGELA',photo:'https://no-cargar.invalid/avatar'}),/>DÁ</);
  assert.doesNotMatch(avatar({name:'Integrante',photo:'javascript:alert(1)'}),/<img/);
  assert.match(avatar({name:'<&',photo:''}),/&lt;/);
});

test('el perfil marca los días de ausencia por año independientemente de la intensidad y conserva el turno',()=>{
  const periods=[{from:'2023-12-29',to:'2024-01-02',kind:'vacation'},
    {from:'2024-02-29',to:'2024-02-29',kind:'half',slot:'pm'},
    {from:'2024-12-31',to:'2025-01-01',kind:'leave'}];
  const data=yearData(2024,'2024-03-01',[{date:'2024-02-29',count:2}],periods);
  assert.deepEqual([...data.byDay.keys()],['2024-01-01','2024-01-02','2024-02-29','2024-12-31']);
  assert.deepEqual(data.byDay.get('2024-02-29'),['Medio día libre · tarde']);
  assert.deepEqual(data.byDay.get('2024-12-31'),['Licencia']);
  assert.equal(data.counts.get('2024-02-29'),2);
  assert.equal(data.total,2);
});
