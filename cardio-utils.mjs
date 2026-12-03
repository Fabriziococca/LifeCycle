export const STAGES = [
    {
        name: 'Prueba · Volver a correr',
        work: 60,
        recovery: 120,
        rounds: 3,
        speed: 8,
        effort: '4–5',
        guidance:
            'Opcional. Hacé 3 o 4 tandas de 1 min de trote cómodo a 8–9 km/h y 2 min de caminata a 4–5 km/h. Podés reemplazar el trote por caminata rápida.',
    },
    {
        name: 'Readaptación',
        work: 120,
        recovery: 120,
        rounds: 5,
        speed: 8,
        effort: '4–5',
        guidance:
            '5 tandas de 2 min de trote suave a 8–9 km/h y 2 min caminando. Referencia: al menos dos sesiones con respiración controlada.',
    },
    {
        name: 'Intervalos moderados',
        work: 60,
        recovery: 180,
        rounds: 5,
        speed: 9,
        effort: '6–7',
        guidance:
            '5 tandas de 1 min de carrera a 9–10 km/h y 3 min caminando. Repetí al menos dos sesiones según cómo te recuperes.',
    },
    {
        name: 'HIIT controlado',
        work: 60,
        recovery: 180,
        rounds: 5,
        speed: 10,
        effort: '≈8',
        guidance:
            'Después de adaptarte: 5 tandas de 1 min a 10–12 km/h y 3 min caminando. Podés alargar la recuperación. Evitá esprintar.',
    },
];

export const FIELDS = {
    rounds: ['Tandas', 1, 30, 1],
    incline: ['Inclinación (%)', 0, 20, 0.5],
    work: ['Tiempo de trote o carrera (s)', 1, 1800, 1],
    speed: ['Velocidad al correr (km/h)', 0.5, 25, 0.1],
    recovery: ['Tiempo caminando por tanda (s)', 1, 1800, 1],
    walkSpeed: ['Velocidad al recuperar (km/h)', 0.5, 15, 0.1],
    mobility: ['Movilidad fuera de la cinta (s)', 1, 900, 1],
    easy: ['Caminata fácil (s)', 1, 1800, 1],
    easySpeed: ['Caminata fácil (km/h)', 0.5, 15, 0.1],
    brisk: ['Caminata rápida (s)', 1, 1800, 1],
    briskSpeed: ['Caminata rápida (km/h)', 0.5, 15, 0.1],
    ramp: ['Progresión al trote (s)', 1, 1800, 1],
    rampSpeed: ['Velocidad al terminar la progresión (km/h)', 0.5, 25, 0.1],
    cool: ['Vuelta a la calma (s)', 1, 1800, 1],
    coolSpeed: ['Caminata final (km/h)', 0.5, 15, 0.1],
};

export function defaults(stage = 0, arrival = 'walk') {
    const { work, recovery, rounds, speed } = STAGES[stage];
    return {
        stage,
        arrival,
        work,
        recovery,
        rounds,
        speed,
        incline: 1,
        walkSpeed: 4.5,
        mobility: 120,
        easy: arrival === 'walk' ? 120 : 300,
        easySpeed: 4,
        brisk: arrival === 'walk' ? 120 : 180,
        briskSpeed: 5.5,
        ramp: 240,
        rampSpeed: 8,
        cool: 300,
        coolSpeed: 4,
    };
}

export function validPlan(p) {
    return (
        p &&
        Number.isInteger(p.stage) &&
        !!STAGES[p.stage] &&
        ['walk', 'car'].includes(p.arrival) &&
        Object.entries(FIELDS).every(
            ([k, [, min, max, step]]) =>
                Number.isFinite(p[k]) &&
                p[k] >= min &&
                p[k] <= max &&
                Math.abs(p[k] / step - Math.round(p[k] / step)) < 1e-7,
        )
    );
}

export function phases(p) {
    if (!validPlan(p)) throw Error('Revisá los valores del entrenamiento.');
    const list = [];
    const add = (kind, label, sec, speed, round = 0) =>
        list.push({ kind, label, ms: sec * 1000, speed, round });
    add('mobility', 'Movilidad', p.mobility, null);
    add('warm', 'Caminata fácil', p.easy, p.easySpeed);
    add('brisk', 'Caminata rápida', p.brisk, p.briskSpeed);
    add('ramp', 'Progresión al trote', p.ramp, p.rampSpeed);
    for (let i = 1; i <= p.rounds; i++) {
        add(
            'work',
            p.stage < 2 ? 'Trote cómodo' : p.stage === 2 ? 'Carrera moderada' : 'Carrera intensa',
            p.work,
            p.speed,
            i,
        );
        add('recovery', 'Recuperación', p.recovery, p.walkSpeed, i);
    }
    add('cool', 'Vuelta a la calma', p.cool, p.coolSpeed);
    return list;
}

export function newRun(plan, now = Date.now(), id = crypto.randomUUID()) {
    return {
        id,
        plan: { ...plan },
        steps: phases(plan),
        index: 0,
        offset: 0,
        elapsed: 0,
        started: now,
        anchor: now,
        ended: null,
        reason: null,
        skips: 0,
    };
}

// Advance from a saved timestamp in one pass. Paused time and skipped time never
// contribute to elapsed. The natural end is dated at the deadline, even after sleep.
export function clock(run, now) {
    if (run.anchor === null || run.ended !== null) return { ...run };
    const next = { ...run };
    let delta = Math.max(0, now - run.anchor);
    while (next.index < next.steps.length) {
        const left = next.steps[next.index].ms - next.offset;
        const used = Math.min(left, delta);
        next.elapsed += used;
        next.offset += used;
        delta -= used;
        if (next.offset < next.steps[next.index].ms) break;
        next.index++;
        next.offset = 0;
    }
    next.anchor = Math.max(now, run.anchor);
    if (next.index === next.steps.length) {
        next.ended = next.anchor - delta;
        next.anchor = null;
        next.reason = 'completed';
    }
    return next;
}

export function changeRun(run, action, now = Date.now()) {
    const next = clock(run, now);
    if (next.ended !== null) return next;
    switch (action) {
        case 'pause':
            next.anchor = null;
            break;
        case 'resume':
            if (next.anchor === null) next.anchor = now;
            break;
        case 'extend':
        case 'shorten': {
            const step = next.steps[next.index];
            const ms =
                action === 'extend'
                    ? Math.min(3600000, step.ms + 15000)
                    : Math.min(step.ms, Math.max(next.offset + 1000, step.ms - 15000));
            next.steps = next.steps.map((s, i) => (i === next.index ? { ...s, ms } : s));
            break;
        }
        case 'skip':
            next.index++;
            next.offset = 0;
            next.skips++;
            if (next.index < next.steps.length) break;
        // Skipping the last phase is a manual finish.
        case 'finish':
            next.ended = now;
            next.anchor = null;
            next.reason = 'manual';
            break;
        default:
            throw Error('Control de cardio desconocido.');
    }
    return next;
}

export function validRun(r) {
    if (
        !r ||
        typeof r.id !== 'string' ||
        !validPlan(r.plan) ||
        !Array.isArray(r.steps) ||
        !Number.isInteger(r.index) ||
        r.index < 0 ||
        r.index > r.steps.length ||
        ![r.started, r.elapsed, r.offset, r.skips].every((n) => Number.isFinite(n) && n >= 0) ||
        !(r.anchor === null || Number.isFinite(r.anchor)) ||
        !(r.ended === null || Number.isFinite(r.ended))
    )
        return false;
    const planSteps = phases(r.plan);
    return (
        r.steps.length === planSteps.length &&
        r.steps.every(
            (s, i) =>
                s &&
                s.kind === planSteps[i].kind &&
                s.label === planSteps[i].label &&
                s.speed === planSteps[i].speed &&
                s.round === planSteps[i].round &&
                Number.isFinite(s.ms) &&
                s.ms > 0 &&
                s.ms <= 3600000,
        ) &&
        (r.ended !== null || (r.index < r.steps.length && r.offset < r.steps[r.index].ms))
    );
}

export function timeText(ms) {
    const sec = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

// Detect a newly crossed deadline. Visibility changes and manual clock edits
// establish a fresh baseline; a late render must never replay a queue of cues.
export function cardioCue(previous, state, now) {
    if (!previous?.running || previous.id !== state.id || now < previous.now) return null;
    const graceMs = 1600;
    if (state.ended !== null) {
        return state.reason === 'completed' && previous.index === state.steps.length - 1 &&
            now - state.ended < graceMs ? 'end' : null;
    }
    if (state.anchor === null) return null;
    const step = state.steps[state.index];
    if (state.index !== previous.index) {
        return state.index === previous.index + 1 && state.offset < graceMs ? step.kind : null;
    }
    const remaining = step.ms - state.offset;
    for (const [threshold, cue] of [[5000, 'five'], [15000, 'fifteen']]) {
        if (previous.remaining > threshold && remaining <= threshold && threshold - remaining < graceMs) return cue;
    }
    return null;
}

export function validCardioRecord(record) {
    return (
        !!record &&
        validPlan(record.plan) &&
        Number.isSafeInteger(record.elapsedMs) &&
        record.elapsedMs >= 0 &&
        ['completed', 'manual'].includes(record.reason) &&
        Number.isInteger(record.skips) &&
        record.skips >= 0 &&
        record.skips <= phases(record.plan).length &&
        (record.rpe === null || (Number.isInteger(record.rpe) && record.rpe >= 1 && record.rpe <= 10)) &&
        typeof record.discomfort === 'string' &&
        record.discomfort.length <= 240
    );
}

export function sessionRecord(run, date, rpe, discomfort) {
    if (!validRun(run) || run.ended === null) throw Error('La sesión sigue en curso.');
    const effort = rpe === '' || rpe == null ? null : Number(rpe);
    if (effort !== null && (!Number.isInteger(effort) || effort < 1 || effort > 10))
        throw Error('El esfuerzo debe estar entre 1 y 10.');
    return {
        id: run.id,
        type: 'cardio',
        date,
        startedAt: new Date(run.started).toISOString(),
        completedAt: new Date(run.ended).toISOString(),
        exercises: {},
        cardio: {
            plan: run.plan,
            elapsedMs: run.elapsed,
            reason: run.reason,
            skips: run.skips,
            rpe: effort,
            discomfort: String(discomfort || '')
                .trim()
                .slice(0, 240),
        },
    };
}
