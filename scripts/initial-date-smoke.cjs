const assert = require('node:assert/strict');
const { seedLegacyAudit } = require('./full-audit-smoke.cjs');

exports.runInitialDateSmoke = async function(page, {width, theme}) {
    await seedLegacyAudit(page);
    const activate = section => page.evaluate(s => window.lifecycle_controller.activateSection(s+'-section'), section);
    const newCard = page.locator('.runtime-new-card:visible');
    const form = page.locator('#custom-tracker-form');
    const date = form.locator('#custom-tracker-initial-date');
    const save = form.locator('[type=submit]');
    const history = name => page.evaluate(name => {
        const app = window.lifecycle_controller;
        const cards = app.customTrackers.registry.trackers.filter(t => t.name === name);
        return cards.map(t => app.customTrackers.getHistory(t.id).map(value =>
            new Date(value).toLocaleDateString('sv-SE')));
    }, name);
    const reload = async () => {
        await page.evaluate(()=>window.lifecycle_controller.auth.flushPendingKeySync(true));
        await page.reload({waitUntil:'networkidle'});
        await page.waitForFunction(()=>window.lifecycle_controller?.auth?.readyUserId);
    };
    const openDate = async editor => {
        const panel = editor.locator('.initial-card-date');
        assert.equal(await panel.getAttribute('open'), null);
        await panel.locator('summary').click();
        assert.equal(await panel.locator('input[type=date]').inputValue(), '');
        assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    };
    await activate('higiene');
    await page.locator('#tabs-container [data-category=tecnologia]').click();
    await newCard.click();
    await form.locator('#custom-tracker-name').fill('Filtro local');
    await form.locator('#custom-tracker-interval').fill('180');
    await openDate(form);
    await date.fill('2099-10-14');
    await save.click();
    assert.deepEqual(await history('Filtro local'), []);
    await form.locator('#custom-tracker-form-error').waitFor();
    await date.fill('2026-10-14');
    await form.locator('.initial-card-date summary').click();
    assert.match(await form.locator('.initial-card-date summary').innerText(), /14\/10\/2026/);
    await save.click();
    await form.waitFor({state:'hidden'});
    await reload();
    const card = page.locator('#higiene-section article.custom-tracker-card').filter({hasText:'Filtro local'});
    await card.waitFor();
    assert.deepEqual(await history('Filtro local'), [['2026-10-14']]);
    assert.match(await card.innerText(), /12 abr/i);
    await card.locator('summary').click();
    await card.locator('[data-custom-runtime-action=edit-config]').click();
    await form.waitFor();
    assert.equal(await form.locator('.initial-card-date').isVisible(), false);
    await save.click();
    await form.waitFor({state:'hidden'});
    assert.deepEqual(await history('Filtro local'), [['2026-10-14']]);
    await page.evaluate(()=>window.lifecycle_controller.openProfileTab('seguimientos'));
    for (const [type,name] of [['routine','Sin inicio'],['medical','Control local'],['medical-study','Estudio local']]) {
        await page.locator('#btn-new-custom-tracker').click();
        await form.locator('#custom-tracker-template').selectOption('state-reminder');
        assert.equal(await form.locator('.initial-card-date').isVisible(),false);
        if(type!=='routine') await page.locator('#custom-tracker-section').selectOption('health');
        await form.locator('#custom-tracker-template').selectOption(type);
        await form.locator('#custom-tracker-name').fill(name);
        await openDate(form);
        if (type!=='routine') await date.fill('2024-02-29');
        if(type==='medical') {
            await date.evaluate(el=>el.scrollIntoView({block:'center'}));
            await page.screenshot({path:'.tmp-sb/ui-smoke/'+width+'-'+theme+'-initial.png'});
        }
        await save.click();
        await form.waitFor({state:'hidden'});
        assert.deepEqual(await history(name),[type==='routine'?[]:['2024-02-29']]);
    }
    await activate('vehiculo');
    const editor = page.locator('#vehicle-card-form');
    const vehicleDate = page.locator('#vehicle-card-initial-date');
    const vehicleSave = editor.locator('[type=submit]');
    await page.locator('[data-vehicle-tab=maint]').click();
    await newCard.click();
    await page.locator('#vehicle-card-name').fill('Servicio local');
    await page.locator('#vehicle-card-interval-km').fill('10000');
    await openDate(editor);
    await vehicleDate.fill('2025-05-02');
    await vehicleSave.click();
    await page.locator('#vehicle-card-form-error').waitFor();
    await page.locator('#vehicle-card-initial-km').fill('102000');
    await vehicleSave.click();
    await editor.waitFor({state:'hidden'});
    await page.locator('[data-vehicle-tab=docs]').click();
    await newCard.click();
    await page.locator('#vehicle-card-name').fill('Documento a futuro');
    await page.locator('#vehicle-card-warning-days').fill('10');
    await openDate(editor);
    await vehicleDate.fill('2099-12-01');
    await vehicleSave.click();
    await editor.waitFor({state:'hidden'});
    await reload();
    assert.deepEqual(await history('Estudio local'),[['2024-02-29']]);
    assert.deepEqual(await page.evaluate(()=>{
        const app=window.lifecycle_controller, v=app.vehicle.cards;
        const id=app.customTrackers.registry.trackers.find(t=>t.name==='Estudio local').id;
        return [app.health.getStudyEntries(id).map(e=>e.date),...['Servicio local','Documento a futuro'].map(name=>
            v.catalog.cards.filter(c=>c.name===name).flatMap(c=>v.getRecords(c.id).map(r=>[r.date,r.km??null])))];
    }),[['2024-02-29'],[['2025-05-02',102000]],[['2099-12-01',null]]]);
};
