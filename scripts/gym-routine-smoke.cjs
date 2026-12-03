const assert = require('node:assert/strict');

exports.installGymRoutineFixture = function() {
    if (sessionStorage.getItem('qa-cloud-document')) return;
    const initial = [
        {id:21, linkId:'press', day:'Lunes', name:'Press inclinado', series:2, reps:7, weight:35},
        {id:'qa-string', linkId:'lateral', day:'Lunes', name:'Laterales con mancuernas', series:3, reps:10, weight:12.5},
        {id:23, linkId:'lateral', day:'Jueves', name:'Laterales con mancuernas', series:3, reps:10, weight:12.5},
        {id:24, linkId:'press', day:'Jueves', name:'Press inclinado', series:2, reps:7, weight:35},
        {id:25, day:'Miércoles', name:'Prensa', weight:null, reps:null},
        {id:26, day:'Martes', name:'Remo T', weight:0, reps:8},
        {id:27, day:'Viernes', name:'Remo T', weight:0, reps:8}
    ];
    sessionStorage.setItem('qa-cloud-document', JSON.stringify({gym_routine:JSON.stringify(initial)}));
};

exports.runGymRoutineSmoke = async function(page, {width, theme}) {
    await page.evaluate(() => window.lifecycle_controller.activateSection('gym-section'));
    await page.locator('[data-gym-tab="routine"]').click();
    const root = page.locator('#routine-days-container');
    const day = label => root.getByRole('button', {name:label, exact:true});
    const row = text => root.locator('.routine-row').filter({hasText:text});
    const editor = root.locator('#routine-exercise-editor');
    await day('Lunes').click();
    assert.equal(await root.locator('.routine-row').count(), 2);
    assert.equal(await editor.isVisible(), false);
    assert.match(await row('Laterales').innerText(), /12,5 kg/);
    await root.getByLabel('Enfoque del día').fill('Torso');
    await root.getByLabel('Enfoque del día').press('Tab');
    await row('Laterales').click();
    assert.ok(await editor.getByText(/también se aplican al jueves/).isVisible());
    await editor.getByLabel('Peso (kg)').fill('14.25');
    await page.evaluate(() => window.lifecycle_controller.gym.renderRoutine());
    assert.equal(await editor.getByLabel('Peso (kg)').inputValue(), '14.25');
    await day('Miércoles').click();
    await page.getByRole('button',{name:'Seguir editando'}).click();
    assert.equal(await editor.getByLabel('Peso (kg)').inputValue(), '14.25');
    await editor.getByLabel('Ejercicio',{exact:true}).fill('Elevación lateral');
    await editor.getByLabel('Reps',{exact:true}).fill('12');
    await editor.getByRole('button',{name:'Guardar'}).click();
    assert.match(await row('Elevación lateral').innerText(), /3 series · 12 reps · 14,25 kg/);
    await day('Jueves').click();
    assert.equal(await root.getByLabel('Enfoque del día').inputValue(),'Torso');
    assert.match(await row('Elevación lateral').innerText(), /14,25 kg/);
    assert.match(await row('Press inclinado').innerText(), /35 kg/);
    await row('Elevación lateral').click();
    await editor.getByLabel('Series',{exact:true}).fill('7');
    await editor.getByRole('button',{name:'Cancelar'}).click();
    assert.match(await row('Elevación lateral').innerText(), /3 series/);

    await day('Miércoles').click();
    assert.equal(await root.locator('.routine-row').count(),1);
    assert.equal(await row('Prensa').locator('.routine-dose').textContent(),'3 series');
    await root.getByLabel('Nombre del nuevo ejercicio').fill('Estocada QA');
    await root.getByRole('button',{name:'Añadir ejercicio'}).click();
    await row('Estocada QA').click();
    await editor.getByLabel('Series',{exact:true}).fill('0');
    await editor.getByRole('button',{name:'Guardar'}).click();
    assert.equal(await editor.getByLabel('Series',{exact:true}).evaluate(e=>e.validity.rangeUnderflow),true);
    await editor.getByLabel('Series',{exact:true}).fill('4');
    await editor.getByRole('button',{name:'Guardar'}).click();
    await row('Estocada QA').click();
    await editor.getByRole('button',{name:'Eliminar ejercicio'}).click();
    await page.getByRole('button',{name:'Deshacer'}).click();
    assert.match(await row('Estocada QA').innerText(),/4 series/);
    await day('Martes').click();
    await row('Remo T').click();
    await editor.getByLabel('Peso (kg)').fill('60');
    await editor.getByRole('button',{name:'Guardar'}).click();
    await day('Viernes').click();
    assert.match(await row('Remo T').innerText(), /60 kg/);
    await page.waitForFunction(() => JSON.parse(window.qaCloudDocument().gym_routine || '[]').some(ex=>ex.day==='Viernes' && ex.weight===60));
    await page.reload();
    await page.waitForFunction(() => window.lifecycle_controller?.auth?.readyUserId);
    await row('Remo T').waitFor();
    assert.equal(await day('Viernes').getAttribute('aria-pressed'),'true');
    assert.match(await row('Remo T').innerText(), /60 kg/);
    await day('Lunes').click();
    const sizes = await root.evaluate(el => ({
        overflow: el.scrollWidth > el.clientWidth + 1,
        row: el.querySelector('.routine-row').getBoundingClientRect().height,
        days: [...el.querySelectorAll('.routine-week button')].map(b => b.getBoundingClientRect().height)
    }));
    assert.equal(sizes.overflow,false);
    assert.ok(sizes.row >= 44 && sizes.row < 83);
    assert.ok(sizes.days.every(h=>h>=44));
    if (width < 500) {
        await root.scrollIntoViewIfNeeded();
        await page.screenshot({path:'.tmp-sb/ui-smoke/rutina-'+width+'-'+theme+'.png'});
        await row('Elevación lateral').click();
        await page.setViewportSize({width,height:400});
        await editor.getByLabel('Peso (kg)').fill('16');
        await editor.getByRole('button',{name:'Guardar'}).click();
        assert.match(await row('Elevación lateral').innerText(), /16 kg/);
    }
    console.log(JSON.stringify({routine:true,width,theme,rowHeight:sizes.row,pairedEdits:true,reloaded:true}));
};
