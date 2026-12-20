const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const express = require('express');
const { chromium } = require(process.env.LIFECYCLE_PLAYWRIGHT_MODULE || 'playwright');
const { installFakeCloud } = require('./qa-cloud.cjs');

// Freeze only the workout timestamp. Browser tasks, visibility events and Web Locks stay live.
function installDevices({ supported }) {
    window.qaNow = Number(sessionStorage.getItem('cardio-qa-now')) || Date.now();
    Date.now = () => window.qaNow;
    window.qaAdvance = ms => {
        window.qaNow += ms;
        sessionStorage.setItem('cardio-qa-now', String(window.qaNow));
    };
    window.qaSounds = [];
    window.qaLocks = [];
    const NativeAudio = window.AudioContext;
    const Audio = supported && class extends NativeAudio {
        createOscillator() {
            const oscillator = super.createOscillator();
            const start = oscillator.start.bind(oscillator);
            oscillator.start = t => { window.qaSounds.push(oscillator.frequency.value); start(t); };
            return oscillator;
        }
    };
    Object.defineProperty(window, 'AudioContext', {value: Audio || undefined});
    Object.defineProperty(window, 'webkitAudioContext', {value: undefined});
    Object.defineProperty(navigator, 'wakeLock', {value: supported ? {
        request: async () => {
            const token = new EventTarget();
            token.release = async () => { token.released = true; token.dispatchEvent(new Event('release')); };
            window.qaLocks.push(token);
            return token;
        }
    } : undefined});
}

async function exercise(browser, url, viewport, supported, theme) {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 900, hasTouch: true, serviceWorkers: 'block' });
    try {
        await context.addInitScript(installDevices, {supported});
        await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2', route =>
            route.fulfill({contentType:'application/javascript', body:'('+installFakeCloud.toString()+')()'}));
        await context.route('**/api/**', route => route.fulfill({json: route.request().url().endsWith('/config') ?
            {supabaseUrl:'https://qa.invalid',supabaseAnonKey:'qa'} : {devices:[],events:[],deliveries:[],entries:[]}}));
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.setDefaultTimeout(8000);
        await page.goto(url);
        await page.waitForFunction(() => window.lifecycle_controller?.auth?.readyUserId);
        await page.evaluate(theme => window.lifecycle_controller.theme.apply(theme), theme);
        await page.locator('#header-tools-btn').click();
        await page.locator('#global-search-btn').click();
        await page.locator('#global-search-input').fill('cinta');
        await page.getByRole('option', {name:/Entrenar cardio/}).click();
        const root = page.locator('#gym-cardio-content');
        const button = name => root.locator('[data-cardio-action="'+name+'"]');
        const field = name => root.locator('[name="'+name+'"]');
        const phase = value => root.locator('[data-phase]').filter({hasText:value}).waitFor();
        const advance = ms => page.evaluate(ms => window.qaAdvance(ms), ms);
        assert.equal(await root.locator('details[open]').count(), 0);
        const startBeforeSettings = await button('start').evaluate(el =>
            Boolean(el.compareDocumentPosition(el.closest('.cardio-card').querySelector('details')) & Node.DOCUMENT_POSITION_FOLLOWING));
        assert.ok(startBeforeSettings);
        await root.locator('summary').filter({hasText:'Ajustar cinta'}).click();
        const presets = [[3,60,8,120], [5,120,8,120], [5,60,9,180], [5,60,10,180]];
        for (const [stage, expected] of presets.entries()) {
            await field('stage').selectOption(String(stage));
            const values = await Promise.all(['rounds','work','speed','recovery'].map(key => field(key).inputValue()));
            assert.deepEqual(values.map(Number), expected);
            assert.ok(await field('rounds').isVisible());
            assert.match(await root.locator('[data-preview]').innerText(), new RegExp(expected[2]+' km/h'));
            assert.match(await root.locator('[data-plan-time]').innerText(), /Plan de la etapa/);
        }
        await field('speed').fill('10.5');
        await field('speed').blur();
        assert.match(await root.locator('[data-plan-time]').innerText(), /Con tus ajustes/);
        await field('arrival').selectOption('car');
        assert.equal(await field('speed').inputValue(), '10');
        await field('arrival').selectOption('walk');
        assert.equal(await field('speed').inputValue(), '10.5');
        await button('restore').click();
        assert.equal(await field('speed').inputValue(), '10');
        assert.ok(await button('restore').isHidden());
        await field('stage').selectOption('2');
        await field('arrival').selectOption('car');
        assert.equal(await field('easy').inputValue(), '300');
        await field('incline').fill('0');
        await field('mobility').fill('17');
        await field('mobility').blur();
        await root.locator('summary').filter({hasText:'Sonido y pantalla'}).click();
        if (supported) {
            // Play a separate silent media stream alongside the cues in real Chrome.
            // Speaker routing and Bluetooth mixing still require a physical device.
            await page.evaluate(() => document.addEventListener('click', () => {
                const ctx = new AudioContext();
                const stream = ctx.createMediaStreamDestination();
                const source = ctx.createConstantSource();
                source.offset.value = 0;
                source.connect(stream);
                source.start();
                const music = new Audio();
                music.srcObject = stream.stream;
                window.qaTestMusic = music;
                void ctx.resume().then(() => music.play());
            }, {once: true}));
        }
        await button('test').click();
        await root.locator('[data-sound-status]').filter({hasText:supported ? 'Prueba' : 'Audio no disponible'}).waitFor();
        if (supported) assert.deepEqual(await page.evaluate(() => window.qaSounds.splice(0)), [700,950,950,680,860,660,825,990]);
        await button('start').click();
        await phase('Movilidad');
        await advance(2000);
        await root.locator('[data-clock]').filter({hasText:/^0:15$/}).waitFor();
        await advance(10000);
        await root.locator('[data-clock]').filter({hasText:/^0:05$/}).waitFor();
        await advance(5000);
        await phase('Caminata fácil');
        assert.match(await root.locator('[data-target]').textContent(), /4 km\/h · Incl\. 0 %/);
        if (supported) {
            await page.waitForFunction(() => window.qaTestMusic?.currentTime > 0 && !window.qaTestMusic.paused);
            assert.deepEqual(await page.evaluate(() => window.qaSounds), [700,950,950,440,510]);
            assert.equal(await page.evaluate(() => window.qaLocks.length), 1);
        }
        const layout = await root.locator('.cardio-player').evaluate(el => ({
            fits: el.scrollWidth <= el.clientWidth + 1,
            clock: parseFloat(getComputedStyle(el.querySelector('[data-clock]')).fontSize),
            buttons: [...el.querySelectorAll('.cardio-actions button')].every(b => b.clientHeight >= 44)
        }));
        assert.ok(layout.fits && layout.clock >= 48 && layout.buttons, JSON.stringify(layout));
        if (process.env.LIFECYCLE_CARDIO_SCREENSHOTS) {
            const dir = path.resolve(__dirname, '../.tmp-sb/cardio-qa');
            await fs.mkdir(dir, {recursive: true});
            await page.screenshot({path: path.join(dir, viewport.width + '-' + theme + '.png')});
        }
        await button('toggle').click();
        await button('toggle').filter({hasText:'Reanudar'}).waitFor();
        if (supported) assert.equal(await page.evaluate(() => window.qaLocks.at(-1).released), true);
        await advance(60000);
        await button('extend').click();
        await root.locator('[data-clock]').filter({hasText:'5:15'}).waitFor();
        await page.reload();
        await button('toggle').filter({hasText:'Reanudar'}).waitFor();
        assert.equal(await root.locator('[data-clock]').textContent(), '5:15');
        await button('shorten').click();
        await root.locator('[data-clock]').filter({hasText:'5:00'}).waitFor();
        await button('toggle').click();
        await button('toggle').filter({hasText:'Pausar'}).waitFor();
        await advance(5000);
        await button('skip').click();
        await phase('Caminata rápida');
        const notes = await page.evaluate(() => window.qaSounds.length);
        await page.evaluate(() => {
            Object.defineProperty(document,'hidden',{value:true,configurable:true});
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await advance(425000);
        await page.evaluate(() => {
            delete document.hidden;
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await phase('Carrera moderada');
        assert.equal(await root.locator('[data-round]').textContent(), 'Tanda 1 de 5');
        assert.equal(await page.evaluate(() => window.qaSounds.length), notes);
        const finish = button('finish');
        await finish.click();
        await page.getByRole('button',{name:'Cancelar',exact:true}).filter({visible:true}).click();
        await phase('Carrera moderada');
        await finish.click();
        await page.getByRole('dialog').getByRole('button',{name:'Finalizar',exact:true}).click();
        await root.getByText(/Tiempo activo del temporizador · Fases saltadas: 1/).waitFor();
        await field('rpe').selectOption('6');
        await field('discomfort').fill('QA <b>literal</b>');
        await button('save').click();
        const history = page.locator('#sessions-history');
        await history.getByText('Molestias: QA <b>literal</b>', {exact:true}).waitFor();
        assert.equal(await history.locator('b').count(), 0);
        await page.waitForFunction(() => JSON.parse(window.qaCloudDocument().gym_sessions || '[]').some(s => s.type === 'cardio'));
        const cardio = await page.evaluate(() => JSON.parse(window.qaCloudDocument().gym_sessions)[0].cardio);
        assert.deepEqual([cardio.elapsedMs,cardio.skips,cardio.plan.stage,cardio.rpe], [447000,1,2,6]);
        await page.reload();
        await history.getByText('Esfuerzo: 6/10').waitFor();
        await page.locator('[data-gym-tab="cardio"]').click();
        assert.equal(await field('stage').inputValue(), '2');
        await button('start').click();
        await phase('Movilidad');
        // Reopening another account in the same browser must never reveal this timer.
        await page.evaluate(() => {
            const auth = window.lifecycle_controller.auth;
            window.qaOriginalUser = auth.readyUserId;
            auth.readyUserId = 'synthetic-other-user';
            window.dispatchEvent(new Event('lifecycle:auth-ready'));
        });
        await button('start').waitFor();
        await page.evaluate(() => {
            window.lifecycle_controller.auth.readyUserId = window.qaOriginalUser;
            window.dispatchEvent(new Event('lifecycle:auth-ready'));
        });
        await phase('Movilidad');
        await advance(86400000);
        await root.getByText('Resumen de cardio').waitFor();
        await button('discard').click();
        await page.getByRole('dialog').getByRole('button',{name:'Descartar',exact:true}).click();
        await button('start').waitFor();
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_sessions')).length), 1);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({viewport,theme,supported,cloudHistory:true,layout}));
    } finally { await context.close(); }
}

(async () => {
    const server = express().use(express.static(path.resolve(__dirname,'..'))).listen(0,'127.0.0.1');
    let browser;
    try {
        browser = await chromium.launch({channel:'chrome',headless:true});
        const url = 'http://127.0.0.1:'+server.address().port;
        await exercise(browser,url,{width:390,height:844},true,'dark');
        await exercise(browser,url,{width:844,height:390},false,'light');
        await exercise(browser,url,{width:1280,height:800},true,'light');
    } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => {console.error(error);process.exitCode=1;});
