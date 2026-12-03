import {
    STAGES,
    FIELDS,
    defaults,
    validPlan,
    phases,
    newRun,
    clock,
    cardioCue,
    changeRun,
    validRun,
    timeText,
    sessionRecord,
    validCardioRecord,
} from '../cardio-utils.mjs';
import { getLocalISODate } from '../utils.js';
import { escapeHtml } from '../text-utils.mjs';

const pace = (n) => String(n).replace('.', ',');
const button = (action, label, primary = false) =>
    `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'}" data-cardio-action="${action}">${label}</button>`;
const signalNotes = {
    fifteen: [700],
    five: [950, 950],
    mobility: [440],
    warm: [440, 510],
    brisk: [490, 565],
    ramp: [560, 660],
    work: [680, 860],
    recovery: [550, 370],
    cool: [490, 390, 310],
    end: [660, 825, 990],
};
const settingGroups = [
    ['Calentamiento', 'Hacé movilidad fuera de la cinta. Después caminá suave, caminá más rápido y acercate de a poco al trote.', ['mobility', 'easy', 'easySpeed', 'brisk', 'briskSpeed', 'ramp', 'rampSpeed']],
    ['Tandas', 'Cada tanda combina un tramo de trote o carrera y una caminata para recuperar el aire.', ['rounds', 'work', 'speed', 'recovery', 'walkSpeed']],
    ['Vuelta a la calma', 'Al terminar la última tanda, caminá suave para cerrar la sesión.', ['cool', 'coolSpeed']],
];
function duration(seconds) {
    const min = Math.floor(seconds / 60), sec = seconds % 60;
    return [min && min + ' min', sec && sec + ' s'].filter(Boolean).join(' ');
}
const help = {
    mobility: 'Tobillos, cadera, sentadillas suaves y elevaciones de talones.',
    warm: 'Empezá caminando con comodidad.',
    brisk: 'Subí la velocidad de a poco.',
    ramp: 'Acercate a la velocidad indicada solo si te resulta cómoda.',
    work: 'Ajustá la cinta según tu esfuerzo.',
    recovery: 'Volvé a caminar y recuperá la respiración.',
    cool: 'Bajá la velocidad gradualmente.',
};
const volumeOptions = [
    [0, 'Sin sonido'],
    [30, 'Suave'],
    [60, 'Medio'],
    [90, 'Alto'],
];

export function cardioHistoryHtml(record) {
    if (!validCardioRecord(record)) return '<p>El detalle de esta sesión no está disponible.</p>';
    const { plan, elapsedMs, reason, rpe, discomfort, skips } = record;
    return `<div class="cardio-history"><strong>${STAGES[plan.stage].name} · ${timeText(elapsedMs)}</strong>
        <p>${reason === 'manual' ? 'Finalización manual' : 'Plan terminado'}${skips ? ' · Fases saltadas: ' + skips : ''}</p>
        <p>Plan elegido: ${plan.rounds} × ${timeText(plan.work * 1000)} a ${pace(plan.speed)} km/h · recuperación de ${timeText(plan.recovery * 1000)} a ${pace(plan.walkSpeed)} km/h · inclinación ${pace(plan.incline)} %.</p>
        ${rpe ? '<p>Esfuerzo: ' + rpe + '/10</p>' : ''}
        ${discomfort ? '<p>Molestias: ' + escapeHtml(discomfort) + '</p>' : ''}</div>`;
}

export class CardioModule {
    constructor(gym) {
        this.gym = gym;
        this.app = gym.app;
        this.root = document.getElementById('gym-cardio-content');
        if (!this.root) return;
        this.voices = new Set();
        this.onAction = (e) => {
            const el = e.target.closest('[data-cardio-action]');
            if (el) void this.action(el.dataset.cardioAction).catch((err) => this.error(err));
        };
        this.root.addEventListener('click', this.onAction);
        this.root.addEventListener('change', (e) => {
            try {
                this.edit(e.target);
            } catch (err) {
                this.error(err);
            }
        });
        this.root.addEventListener('submit', (e) => {
            e.preventDefault();
        });
        window.addEventListener('lifecycle:auth-ready', () => this.refresh());
        window.addEventListener('storage', (e) => {
            if (e.key === this.key('run') || e.key === null) this.refresh(true);
        });
        document.addEventListener('visibilitychange', () => this.refresh());
        window.addEventListener('pageshow', () => this.refresh());
        window.addEventListener('pagehide', () => this.stopView());
        // Navigation, profile and privacy lock can all cover the timer.
        const observer = new MutationObserver(() => this.refresh());
        for (let el = this.root; el; el = el.parentElement)
            observer.observe(el, { attributes: true, attributeFilter: ['class', 'hidden'] });
    }
    key(part) {
        return 'lc-cardio-v1/' + this.owner + '/' + part;
    }
    read(part) {
        const raw = localStorage.getItem(this.key(part));
        return raw ? JSON.parse(raw) : null;
    }
    write(part, value) {
        if (!this.owner || this.owner !== this.app.auth?.readyUserId)
            throw Error('Esperá a que termine la sincronización.');
        if (value === null) localStorage.removeItem(this.key(part));
        else localStorage.setItem(this.key(part), JSON.stringify(value));
    }
    error(err) {
        this.app.showToast?.(
            err?.name === 'QuotaExceededError'
                ? 'Falta espacio en este dispositivo para guardar el entrenamiento.'
                : err?.message || 'No se pudo guardar el entrenamiento.',
            { tone: 'warning' },
        );
    }
    loadRun() {
        const run = this.read('run');
        if (run !== null && !validRun(run))
            throw Error('No se pudo leer la sesión de cardio guardada en este dispositivo.');
        return run;
    }
    visible() {
        return (
            !!this.owner &&
            this.owner === this.app.auth?.readyUserId &&
            !document.hidden &&
            !document.body.matches('.access-locked,.privacy-locked,.profile-view-active') &&
            this.root.getClientRects().length > 0
        );
    }
    refresh(force = false) {
        const owner = this.app.auth?.readyUserId || null;
        try {
            if (owner !== this.owner) {
                this.stopView();
                this.audio?.close().catch(() => {});
                this.audio = null;
                this.owner = owner;
                this.mode = null;
                this.run = null;
                this.root.replaceChildren();
                if (!owner) return;
                this.prefs = this.read('preferences') || {};
                this.stage = Number.isInteger(this.prefs.stage) && STAGES[this.prefs.stage] ? this.prefs.stage : 0;
                this.arrival = this.prefs.arrival === 'car' ? 'car' : 'walk';
                this.volume = volumeOptions.some(([n]) => n === this.prefs.volume) ? this.prefs.volume : 60;
            }
            if (!this.visible()) {
                this.stopView();
                return;
            }
            if (!this.viewActive || force) {
                this.run = this.loadRun();
                this.viewActive = true;
                this.lastTick = null;
                this.paint(force);
            }
        } catch (err) {
            this.stopView();
            this.mode = null;
            this.root.textContent = 'No se pudo leer la sesión de cardio en este dispositivo.';
            this.error(err);
        }
    }
    stopView() {
        this.viewActive = false;
        this.lastTick = null;
        this.silence();
        clearInterval(this.timer);
        this.timer = null;
        this.setWake(false);
    }
    plan() {
        const saved = this.prefs.plans?.[this.stage + '-' + this.arrival];
        return validPlan(saved) && saved.stage === this.stage && saved.arrival === this.arrival
            ? saved : defaults(this.stage, this.arrival);
    }
    savePrefs(plan) {
        const plans = { ...this.prefs.plans };
        if (plan) plans[plan.stage + '-' + plan.arrival] = plan;
        const next = { stage: this.stage, arrival: this.arrival, volume: this.volume, plans };
        this.write('preferences', next);
        this.prefs = next;
    }
    volumeSelect() {
        return `<label>Volumen de los avisos<select class="text-input" name="volume">${volumeOptions.map(([n, s]) => `<option value="${n}" ${n === this.volume ? 'selected' : ''}>${s}</option>`).join('')}</select></label>`;
    }
    settings() {
        const p = this.plan();
        const field = key => {
            const [label, min, max, step] = FIELDS[key];
            return `<label>${label}<input class="text-input" type="number" required name="${key}" min="${min}" max="${max}" step="${step}" value="${p[key]}"></label>`;
        };
        const groups = settingGroups.map(([title, hint, keys]) =>
            `<fieldset class="cardio-fieldset"><legend>${title}</legend><p>${hint}</p><div class="cardio-grid cardio-fields">${keys.map(field).join('')}</div></fieldset>`).join('');
        this.root.innerHTML = `<div class="card cardio-card">
            <h3>Cardio en cinta</h3>
            <div class="cardio-grid"><label>Etapa<select class="text-input" name="stage">${STAGES.map((s, i) => `<option value="${i}" ${i === p.stage ? 'selected' : ''}>${s.name}</option>`).join('')}</select></label>
            <label>Llegué al gimnasio<select class="text-input" name="arrival"><option value="walk" ${p.arrival === 'walk' ? 'selected' : ''}>Caminando</option><option value="car" ${p.arrival === 'car' ? 'selected' : ''}>En auto</option></select></label></div>
            <div aria-live="polite"><p class="cardio-prescription" data-preview></p><p data-plan-time></p></div>
            ${button('start', 'Iniciar entrenamiento', true)}
            <details><summary>Ajustar cinta e intervalos</summary><div class="cardio-grid cardio-fields">${field('incline')}</div>${groups}
                <button type="button" class="btn btn-secondary" data-cardio-action="restore" hidden>Volver al plan de esta etapa</button></details>
            <details><summary>Sonido y pantalla</summary><div class="cardio-grid">${this.volumeSelect()}${button('test', 'Probar señales')}</div>
            <p>Un tono cuando faltan 15 s, dos cortos cuando faltan 5 s y una melodía al cambiar de fase. Probalo con tu música y tus auriculares. Mantené Cardio abierto para escuchar los avisos.</p><p data-sound-status role="status"></p></details>
            </div><details class="card cardio-guide"><summary>Ver plan completo</summary>
            <h4>Una sesión el fin de semana</h4><p>Musculación de lunes a viernes, con piernas el miércoles. Preferí el domingo, o el sábado si ya te recuperaste. Podés repetir cualquier etapa.</p>
            <h4>Antes de correr</h4><p>A pie: caminá 15–20 min hasta el gimnasio. Hacé 2–3 min de movilidad, 2 min a 4 km/h, 2 min a 5–6 km/h y 4 min de progresión hacia el trote.</p>
            <p>En auto: hacé los mismos 2–3 min de movilidad, 5–7 min a 4–5 km/h, 3 min a 5–6 km/h y 4 min de progresión. Si el trote resulta incómodo, seguí caminando rápido.</p>
            <p>Movilidad: círculos de tobillo, cadera, 10 sentadillas sin peso, 10–15 elevaciones de talones y balanceos suaves.</p>
            ${STAGES.map((s) => `<h4>${s.name}</h4><p>${s.guidance} Esfuerzo orientativo: ${s.effort}/10.</p>`).join('')}
            <h4>Al terminar</h4><p>Caminá 5 min bajando la velocidad. Si volviste a pie, sumá los 15–20 min de regreso fuera del temporizador.</p>
            <h4>Cómo elegir la carga</h4><p>En el trote suave deberías poder conversar. En los intervalos moderados hablar cuesta más y en los intensos salen pocas palabras. Priorizá tu esfuerzo sobre el número de la cinta. La inclinación de referencia es 1 % y podés usar 0 %.</p>
            <p>Avanzá si controlaste la respiración, no hubo dolor localizado y te recuperaste en las siguientes 24–48 h. Cambiá una variable por vez. Si las piernas siguen fatigadas, caminá suave o posponé. Usá el clip de seguridad de la cinta.</p>
            <p>Con dolor localizado o creciente, reducí o suspendé. Ante mareo, dolor de pecho, desmayo o falta de aire desproporcionada, detenete y buscá atención médica.</p>
            <h4>Actividad semanal</h4><p>El plan toma como referencia 7.000–8.000 pasos diarios y 150 min moderados equivalentes por semana. Un minuto vigoroso equivale a dos moderados. Las caminatas rápidas pueden sumar; el temporizador registra duración, sin estimar intensidad real.</p></details>`;
        this.preview(p);
    }
    preview(p) {
        const total = phases(p).reduce((n, s) => n + s.ms, 0);
        const base = defaults(p.stage, p.arrival);
        const modified = Object.keys(FIELDS).some(key => p[key] !== base[key]);
        const activity = p.stage < 2 ? 'trote' : 'carrera';
        this.root.querySelector('[data-preview]').textContent =
            `${p.rounds} ${p.rounds === 1 ? 'tanda' : 'tandas'} de ${duration(p.work)} de ${activity} a ${pace(p.speed)} km/h y ${duration(p.recovery)} caminando a ${pace(p.walkSpeed)} km/h.`;
        this.root.querySelector('[data-plan-time]').textContent =
            `${duration(total / 1000)} en total, con calentamiento y vuelta a la calma. ${modified ? 'Con tus ajustes.' : 'Plan de la etapa.'}`;
        this.root.querySelector('[data-cardio-action="restore"]').hidden = !modified;
    }
    showPlan(p) {
        for (const key of Object.keys(FIELDS)) this.root.querySelector(`[name="${key}"]`).value = p[key];
        this.preview(p);
    }
    formPlan() {
        const p = { stage: this.stage, arrival: this.arrival };
        for (const name of Object.keys(FIELDS)) {
            const input = this.root.querySelector('[name="' + name + '"]');
            if (!input.validity.valid) {
                input.closest('details').open = true;
                input.reportValidity();
                return null;
            }
            p[name] = input.valueAsNumber;
        }
        return p;
    }
    edit(el) {
        if (el.name === 'volume') {
            this.volume = Number(el.value);
            this.silence();
            this.savePrefs();
            if (this.volume && this.mode === 'player') void this.arm();
            return;
        }
        if (el.name === 'stage' || el.name === 'arrival') {
            if (el.name === 'stage') this.stage = Number(el.value);
            else this.arrival = el.value;
            this.savePrefs();
            this.showPlan(this.plan());
            return;
        }
        if (Object.hasOwn(FIELDS, el.name)) {
            const p = this.formPlan();
            if (p && validPlan(p)) {
                this.savePrefs(p);
                this.preview(p);
            }
        }
        if (this.mode === 'review' && ['rpe', 'discomfort'].includes(el.name)) {
            const run = this.loadRun();
            if (run?.id === this.run?.id) {
                run[el.name] = el.value;
                this.write('run', run);
                this.run = run;
            }
        }
    }
    player() {
        this.root.innerHTML = `<section class="card cardio-card cardio-player">
        <header><span data-stage></span><strong data-round></strong></header>
        <h3 data-phase aria-live="polite"></h3><div class="cardio-clock" role="timer" aria-label="Tiempo restante de la fase" data-clock></div>
        <p class="cardio-target" data-target></p><p data-help></p>
        <progress data-progress aria-label="Progreso del entrenamiento"></progress><p data-next></p>
        <div class="cardio-actions">${button('toggle', 'Pausar', true)}${button('skip', 'Saltar fase')}</div>
        <div class="cardio-actions">${button('shorten', '−15 s')}${button('extend', '+15 s')}${button('finish', 'Finalizar')}</div>
        <details><summary>Sonido y pantalla</summary>${this.volumeSelect()}${button('test', 'Probar señales')}<p data-sound-status role="status"></p></details>
        <p class="cardio-device" data-device></p></section>`;
    }
    review(run) {
        this.root.innerHTML = `<div class="card cardio-card"><h3>Resumen de cardio</h3>
        <p>${STAGES[run.plan.stage].name} · ${run.reason === 'manual' ? 'Finalización manual' : 'Plan terminado'}</p>
        <strong class="cardio-result">${timeText(run.elapsed)}</strong><p>Tiempo activo del temporizador · Fases saltadas: ${run.skips}</p>
        <div class="cardio-grid"><label>Esfuerzo percibido (opcional)<select class="text-input" name="rpe"><option value="">Sin registrar</option>${Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}" ${String(run.rpe) === String(i + 1) ? 'selected' : ''}>${i + 1}/10</option>`).join('')}</select></label>
        <label>Molestias (opcional)<input class="text-input" name="discomfort" maxlength="240" value="${escapeHtml(run.discomfort || '')}"></label></div>
        ${button('save', 'Guardar en el historial', true)}${button('discard', 'Descartar sesión')}</div>`;
    }
    paint(force = false) {
        if (!this.visible()) return;
        const now = Date.now(),
            state = this.run ? clock(this.run, now) : null;
        const mode = !state ? 'setup' : state.ended !== null ? 'review' : 'player';
        const changed = mode !== this.mode;
        const cue = !force && state && cardioCue(this.lastTick, state, now);
        if (cue) {
            this.silence();
            this.tone(cue);
        }
        this.lastTick = state ? {
            id: state.id, index: state.index, now, running: state.anchor !== null,
            remaining: mode === 'player' ? state.steps[state.index].ms - state.offset : 0,
        } : null;
        if (changed || force) {
            this.mode = mode;
            if (mode === 'setup') this.settings();
            else if (mode === 'review') this.review(state);
            else this.player();
        }
        if (mode === 'player') {
            const step = state.steps[state.index];
            const text = (name, s) => {
                const el = this.root.querySelector('[data-' + name + ']');
                if (el.textContent === s) return;
                if (el.firstChild?.nodeType === Node.TEXT_NODE) el.firstChild.data = s;
                else el.textContent = s;
            };
            text('stage', STAGES[state.plan.stage].name);
            text('round', step.round ? 'Tanda ' + step.round + ' de ' + state.plan.rounds : '');
            text('phase', step.label);
            text('clock', timeText(step.ms - state.offset));
            text(
                'target',
                step.speed === null
                    ? 'Fuera de la cinta'
                    : (step.kind === 'ramp' ? 'Hasta ' : '') +
                          pace(step.speed) +
                          ' km/h · Incl. ' +
                          pace(state.plan.incline) +
                          ' %',
            );
            text('help', state.anchor === null ? 'En pausa' : help[step.kind]);
            const total = state.steps.reduce((n, s) => n + s.ms, 0);
            const left = state.steps.slice(state.index).reduce((n, s) => n + s.ms, 0) - state.offset;
            const progress = this.root.querySelector('progress');
            progress.max = total;
            progress.value = total - left;
            text(
                'next',
                'Sigue: ' +
                    (state.steps[state.index + 1]?.label || 'Fin de la sesión') +
                    ' · Restan ' +
                    timeText(left),
            );
            const toggle = this.root.querySelector('[data-cardio-action="toggle"]');
            const label = state.anchor === null ? 'Reanudar' : 'Pausar';
            if (toggle.textContent !== label) toggle.textContent = label;
            text('device', this.deviceStatus());
        }
        const running = mode === 'player' && state.anchor !== null;
        this.setWake(running);
        if (running && !this.timer) this.timer = setInterval(() => this.paint(), 250);
        if (!running) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
    async arm() {
        if (!this.volume) return false;
        try {
            const Audio = window.AudioContext || window.webkitAudioContext;
            if (!Audio) return false;
            this.audio ||= new Audio();
            if (this.audio.state !== 'running') await this.audio.resume();
            return this.audio.state === 'running';
        } catch {
            return false;
        }
    }
    silence() {
        for (const osc of this.voices) {
            osc.disconnect();
            osc.stop();
        }
        this.voices.clear();
    }
    tone(kind, delay = 0) {
        if (!this.volume || this.audio?.state !== 'running' || !this.visible()) return;
        const t = this.audio.currentTime + 0.015 + delay;
        const length = kind === 'five' ? 0.12 : kind === 'fifteen' ? 0.30 : 0.22;
        const spacing = kind === 'five' ? 0.20 : 0.28;
        const peak = this.volume / 320;
        signalNotes[kind].forEach((hz, i) => {
            const osc = this.audio.createOscillator(),
                gain = this.audio.createGain(),
                start = t + i * spacing;
            osc.type = 'triangle';
            osc.frequency.value = hz;
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
            gain.gain.setValueAtTime(peak, start + length - 0.04);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
            osc.connect(gain);
            gain.connect(this.audio.destination);
            osc.onended = () => {
                this.voices.delete(osc);
                osc.disconnect();
                gain.disconnect();
            };
            osc.start(start);
            this.voices.add(osc);
            osc.stop(start + length);
        });
    }
    deviceStatus() {
        const sound = !this.volume
            ? 'Sonido apagado'
            : this.audio?.state === 'running'
              ? 'Sonido activo'
              : 'Tocá Probar señales para habilitar el audio';
        return (
            sound +
            ' · ' +
            (this.wake
                ? 'Pantalla encendida'
                : this.wakeWanted
                  ? 'Mantené la pantalla encendida si el teléfono se bloquea'
                  : 'Pantalla en modo normal')
        );
    }
    setWake(wanted) {
        if (!!this.wakeWanted === wanted) return;
        this.wakeWanted = wanted;
        const token = (this.wakeToken = (this.wakeToken || 0) + 1);
        if (!wanted) {
            const lock = this.wake;
            this.wake = null;
            lock?.release().catch(() => {});
            return;
        }
        if (!navigator.wakeLock) return;
        navigator.wakeLock
            .request('screen')
            .then((lock) => {
                if (this.wakeToken !== token || !this.visible()) {
                    void lock.release().catch(() => {});
                    return;
                }
                this.wake = lock;
                lock.addEventListener('release', () => {
                    if (this.wake === lock) this.wake = null;
                });
            })
            .catch(() => {});
    }
    async action(action) {
        if (!this.visible()) return;
        if (action === 'restore' && this.mode === 'setup') {
            const plan = defaults(this.stage, this.arrival);
            this.savePrefs(plan);
            this.root.querySelector('[data-cardio-action="restore"]').closest('details').querySelector('summary').focus();
            this.showPlan(plan);
            return;
        }
        if (action === 'test') {
            const ok = await this.arm();
            if (ok) {
                this.silence();
                this.tone('fifteen');
                this.tone('five', 0.70);
                this.tone('work', 1.40);
                this.tone('end', 2.25);
            }
            const status = this.root.querySelector('[data-sound-status]');
            if (status)
                status.textContent = ok
                    ? 'Prueba de los avisos de 15 s, 5 s, cambio de fase y fin.'
                    : this.volume
                      ? 'Audio no disponible. Seguí las señales en pantalla.'
                      : 'Elegí un volumen para probar los avisos.';
            return;
        }
        const owner = this.owner,
            id = this.run?.id;
        // Keep the intent of the visible control even if another tab pauses first.
        const command = action === 'toggle' ? (this.run?.anchor === null ? 'resume' : 'pause') : action;
        let plan, effort, note;
        if (action === 'start') {
            plan = this.formPlan();
            if (!plan) return;
            this.savePrefs(plan);
        }
        if (action === 'start' || command === 'resume') void this.arm();
        if (
            ['finish', 'discard'].includes(action) &&
            !(await this.app.confirmAction({
                title: action === 'finish' ? '¿Finalizar el cardio?' : '¿Descartar esta sesión?',
                message:
                    action === 'finish'
                        ? 'Vas a poder guardar el tiempo realizado.'
                        : 'La sesión se quitará de este dispositivo.',
                confirmLabel: action === 'finish' ? 'Finalizar' : 'Descartar',
                tone: 'warning',
            }))
        )
            return;
        if (action === 'save') {
            effort = this.root.querySelector('[name=rpe]').value;
            note = this.root.querySelector('[name=discomfort]').value;
        }
        const apply = () => {
            if (owner !== this.app.auth?.readyUserId || !this.visible()) return;
            const saved = this.loadRun();
            if (saved?.id !== id) {
                this.refresh(true);
                return;
            }
            const now = Date.now();
            let next = saved;
            if (action === 'start' && !saved) next = newRun(plan, now);
            else if (!saved) return;
            else if (action === 'save') {
                const state = clock(saved, now);
                const record = sessionRecord(state, getLocalISODate(new Date(state.started)), effort, note);
                const history = JSON.parse(localStorage.getItem('gym_sessions') || '[]');
                if (!history.some((s) => s.id === record.id)) history.unshift(record);
                this.gym.sessions = history;
                this.gym.saveData('gym_sessions');
                next = null;
            } else if (action === 'discard') next = null;
            else next = changeRun(saved, command, now);
            this.write('run', next);
            if (['start', 'pause', 'skip', 'finish', 'discard'].includes(command)) this.silence();
            this.run = next;
            this.lastTick = null;
            this.paint();
            if (action === 'start') this.root.scrollIntoView({ block: 'start' });
            if (action === 'finish') this.tone('end');
            if (action === 'skip' && next)
                this.tone(next.ended !== null ? 'end' : next.steps[next.index].kind);
            if (action === 'save') {
                this.gym.activateGymTab('sessions');
                document.getElementById('sessions-history')?.scrollIntoView({ block: 'center' });
            }
        };
        if (navigator.locks) await navigator.locks.request(this.key('run'), apply);
        else apply();
    }
}
