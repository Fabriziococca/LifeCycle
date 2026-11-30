import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUsageReport,validSample,localDay } from '../usage-diagnostic.mjs';
import { retainPublishedControls } from '../scripts/usage-inventory.mjs';
const sample={stream:'12345678-1234-4000-9000-012345678901',day:'2026-11-29',device:'pc',revision:1,counters:[['quick:open_nutrition','hoy-section',1,1]]};
test('Previously published controls remain in the shared allowlist after a release',()=>{
    const current={navigation:'Navegación actual'};
    retainPublishedControls(current,{old:'Acceso anterior',navigation:'Nombre anterior'});
    assert.deepEqual(current,{old:'Acceso anterior',navigation:'Navegación actual'});
});
test('Only catalogued counters and entry points cross the diagnostic boundary',()=>{
    assert.equal(validSample(sample),true);
    for(const row of [['nombre de cliente','nav',1,1],['ui:more','consulta privada',1,1],['ui:more','nav',-1,1],['ui:more','nav',0,0],['ui:more','nav',1,1,'texto']]) assert.equal(validSample({...sample,counters:[row]}),false);
    assert.equal(validSample({...sample,counters:[...sample.counters,...sample.counters]}),false);
    assert.equal(localDay(new Date('2026-11-30T01:30:00Z')),'2026-11-29');
});
test('An unused lock is preserved and a hidden control remains inconclusive',()=>{
    const report=buildUsageReport([sample,{...sample,device:'mobile'}]);
    const find=key=>report.find(x=>x.control===key && x.dispositivo==='todos');
    assert.equal(find('id:privacy-lock-btn').lectura,'Conservar por decisión personal');
    assert.equal(find('quick:open_nutrition').dias_usado,1);
    assert.equal(find('quick:open_nutrition').usos,2);
    assert.equal(find('ui:collapse').lectura,'Sin oportunidad registrada');
});
