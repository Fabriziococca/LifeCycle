const assert = require('node:assert/strict');
const { seedLegacyAudit } = require('./full-audit-smoke.cjs');

exports.runShortcutsSmoke = async function(page, { width, theme }) {
    await seedLegacyAudit(page);
    const activate = key => page.evaluate(key => window.lifecycle_controller.activateSection(key + '-section'), key);
    const shot = label => page.screenshot({path: `.tmp-sb/ui-smoke/${width}-${theme}-${label}.png`, animations:'disabled'});
    const tools = page.locator('#header-tools-btn');
    const bell = page.locator('#notification-bell-btn');
    const panel = page.locator('#notification-dropdown-panel');
    const history = () => page.evaluate(() => {
        const app = window.lifecycle_controller;
        return JSON.stringify([app.customTrackers.registry.histories, app.vehicle.cards.catalog.records, localStorage.getItem('lensStock')]);
    });
    await activate('higiene');
    await page.evaluate(() => window.scrollTo(0,0));
    assert.equal(await page.locator('#global-search-btn').isVisible(), false);
    await tools.press('Enter');
    await page.locator('#global-quick-task-btn:focus').waitFor();
    await shot('tools');
    await page.keyboard.press('Escape');
    await page.locator('#header-tools-btn:focus').waitFor();
    await tools.click();
    await page.locator('#global-search-btn').click();
    await page.locator('#global-search-input:focus').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#header-tools-btn:focus').waitFor();
    await page.keyboard.press('Control+k');
    await page.locator('#global-search-input:focus').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#header-tools-btn:focus').waitFor();
    await page.keyboard.press('Alt+n');
    await page.locator('#tareas-task-text:focus').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#tareas-task-modal').waitFor({state:'hidden'});
    const before = await history();
    const create = page.locator('.runtime-new-card:visible');
    assert.equal(await page.locator('[data-custom-bulk-action="enter"]:visible').count(),0);
    await page.locator('[data-category=cargas]').click();
    assert.equal(await create.count(),0);
    for (const [module,section,subsection] of [
        ['cuidado','grooming','mantenimiento'],['lentes','lenses','insumos'],['salud','health','controles'],
        ['higiene','hygiene','tecnologia'],['higiene','hygiene','cuidado_personal'],['higiene','hygiene','dormitorio_bano']
    ]) {
        await activate(module);
        if (section === 'hygiene') await page.locator(`#tabs-container [data-category="${subsection}"]`).click();
        if (section === 'health') await page.evaluate(() => window.lifecycle_controller.appointments.activate('controls'));
        await create.click();
        assert.equal(await page.locator('#custom-tracker-section').inputValue(),section);
        assert.equal(await page.locator('#custom-tracker-subsection').inputValue(),subsection);
        await page.locator('#custom-tracker-name').fill('Prueba local');
        if (subsection !== 'dormitorio_bano') {
            await page.keyboard.press('Escape');
            await page.locator('#custom-tracker-form').waitFor({state:'hidden'});
            assert.equal(await history(),before);
        }
    }
    await page.locator('#custom-tracker-form [type=submit]').click();
    await page.locator('#custom-tracker-form').waitFor({state:'hidden'});
    await page.locator('article.custom-tracker-card').filter({hasText:'Prueba local'}).waitFor();
    await page.evaluate(()=>window.lifecycle_controller.auth.flushPendingKeySync(true));
    await page.reload({waitUntil:'networkidle'});
    await page.waitForFunction(()=>window.lifecycle_controller?.auth?.readyUserId);
    await page.locator('#higiene-section article.custom-tracker-card').filter({hasText:'Prueba local'}).waitFor();
    await page.evaluate(() => window.scrollTo(0,0));
    await shot('hygiene');
    await activate('vehiculo');
    for (const tab of ['maint','docs','issues']) {
        await page.locator(`[data-vehicle-tab="${tab}"]`).click();
        if (tab === 'issues') { assert.equal(await create.count(),0); continue; }
        await create.click();
        assert.equal(await page.locator('#vehicle-card-type').inputValue(),tab === 'docs'?'document':'maintenance');
        assert.equal(await page.locator('#vehicle-card-section').inputValue(),tab === 'docs'?'documents':'maintenance');
        if (tab === 'docs') {
            await page.locator('#vehicle-card-name').fill('Documento local');
            await page.locator('#vehicle-card-warning-days').fill('14');
            await page.locator('#vehicle-card-form [type=submit]').click();
            await page.locator('#vehicle-docs-content article').filter({hasText:'Documento local'}).waitFor();
            await page.evaluate(()=>window.lifecycle_controller.auth.flushPendingKeySync(true));
            await page.reload({waitUntil:'networkidle'});
            await page.locator('#vehicle-docs-content article').filter({hasText:'Documento local'}).waitFor();
        } else await page.locator('[data-vehicle-editor-action="close"]').first().click();
    }
    // Age real synthetic histories to exercise all three destinations regardless of today's date.
    await page.evaluate(() => {
        const app = window.lifecycle_controller;
        for (const t of app.customTrackers.registry.trackers) {
            if (t.section==='lenses' || t.section==='hygiene' && t.subsection==='tecnologia') {
                app.customTrackers.registry.histories[t.id]=['2020-01-01T12:00:00.000Z'];
            }
        }
        app.vehicle.cards.catalog.records.vc_washer[0].date='2020-01-01';
        app.vehicle.cards.catalog.records.vc_vtv[0].date='2020-01-01';
    });
    const unchanged = await history();
    const row = text => panel.locator('.notification-item').filter({hasText:text});
    await tools.click();
    await bell.click();
    assert.equal(await page.locator('#header-tools-panel').isVisible(),false);
    await shot('bell');
    assert.equal(await panel.locator('[data-critical-action=open]').count(),await panel.locator('.notification-item').count());
    assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().left>=0),true);
    assert.equal(await row('VTV').locator('[data-critical-action=complete]').count(),0);
    assert.equal(await row('Limpiavidrios').locator('[data-critical-action=complete]').count(),1);
    const tech = await page.evaluate(()=>window.lifecycle_controller.customTrackers.registry.trackers.find(t=>t.section==='hygiene'&&t.subsection==='tecnologia'&&!t.paused&&!t.archived&&t.template!=='state-reminder'));
    for (const [name,selector] of [
        ['VTV','#doc-card-vtv'],['Limpiavidrios','#fluid-card-sapito'],
        ['Lentes de Contacto','#lentes-section [data-tracker-id="trk_lenses_lenses"]'],
        [tech.name,`#higiene-section [data-tracker-id="${tech.id}"]`]
    ]) {
        if (!await panel.isVisible()) await bell.click();
        await row(name).locator('[data-critical-action=open]').click();
        await page.locator(selector+'.highlight-target-pulse').first().waitFor();
        assert.equal(await panel.isVisible(),false);
        assert.equal(await history(),unchanged);
    }
    await bell.click();
    await row('Lentes de Contacto').locator('[data-critical-action=complete]').click();
    assert.equal(await row('Lentes de Contacto').count(),0);
    assert.equal(await page.evaluate(()=>window.lifecycle_controller.customTrackers.getHistory('trk_lenses_lenses').length),2);
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(),false);
};
