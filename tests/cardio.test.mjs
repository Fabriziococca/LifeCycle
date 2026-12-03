import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, phases, validPlan, newRun, clock, cardioCue, changeRun, validRun, sessionRecord, timeText } from '../cardio-utils.mjs';
import { createBackupPayload, parseAndValidateBackupText, normalizeBackupStorageEntry } from '../backup-utils.mjs';

const start = 10000;
const session = () => newRun(defaults(), start, 'cardio-qa');
const end = run => run.steps.reduce((sum, phase) => sum + phase.ms, start);

test('four manual stages and both arrivals match the treadmill plan', () => {
    const totals = [24, 35, 35, 35];
    for (const [stage, minutes] of totals.entries()) {
        for (const arrival of ['walk', 'car']) {
            const plan = defaults(stage, arrival);
            const steps = phases(plan);
            assert.deepEqual(steps.slice(0, 4).map(s => s.kind), ['mobility', 'warm', 'brisk', 'ramp']);
            assert.equal(steps.at(-1).ms, 300000);
            assert.equal(steps.reduce((n, s) => n + s.ms, 0), (minutes + (arrival === 'car' ? 4 : 0)) * 60000);
            assert.deepEqual(steps.filter(s => s.kind === 'work').map(s => s.round), Array.from({length: plan.rounds}, (_, i) => i + 1));
        }
    }
    for (const pair of [{rounds: 0}, {speed: 8.333}, {incline: -1}, {stage: 4}, {arrival: 'bus'}, {cool: NaN}]) {
        assert.ok(!validPlan({...defaults(), ...pair}));
    }
});

test('exact deadline, several missed phases and natural completion after sleep', () => {
    const run = session();
    assert.equal(clock(run, start + 119999).index, 0);
    assert.equal(clock(run, start + 120000).index, 1);
    assert.equal(clock(run, start + 600100).steps[4].kind, 'work');
    assert.deepEqual([clock(run, start + 600100).index, clock(run, start + 600100).offset], [4, 100]);
    const done = clock(run, end(run) + 30 * 60000);
    assert.equal(done.ended, end(run));
    assert.equal(done.elapsed, end(run) - start);
    assert.equal(done.reason, 'completed');
    assert.deepEqual(clock(done, end(run) + 86400000), done);
    assert.equal(run.index, 0);
    assert.equal(clock(run, start - 3000).elapsed, 0);
});

test('pause survives serialization, adjustments preserve elapsed, skips never credit omitted time', () => {
    const paused = changeRun(session(), 'pause', start + 30000);
    assert.deepEqual(clock(JSON.parse(JSON.stringify(paused)), start + 600000), paused);
    const longer = changeRun(paused, 'extend', start + 600000);
    assert.equal(longer.steps[0].ms, 135000);
    assert.equal(paused.steps[0].ms, 120000);
    assert.equal(changeRun(longer, 'shorten', start + 600000).steps[0].ms, 120000);
    const skipped = changeRun(longer, 'skip', start + 600000);
    assert.equal(skipped.anchor, null);
    const resumed = changeRun(skipped, 'resume', start + 600000);
    const done = changeRun(resumed, 'finish', start + 616000);
    assert.deepEqual([done.index, done.elapsed, done.skips, done.reason], [1, 46000, 1, 'manual']);
    assert.equal(timeText(done.elapsed), '0:46');
    assert.ok(validRun(done));
    assert.ok(!validRun({...done, steps: []}));
    assert.throws(() => sessionRecord(paused, '2026-12-03', '', ''), /curso/);
});

test('skipping the last phase, shortening near boundary and invalid phase data', () => {
    const run = session();
    const atEnd = changeRun(run, 'shorten', start + 119800);
    assert.equal(atEnd.steps[0].ms, 120000);
    const last = changeRun(run, 'skip', end(run) - 1000);
    assert.equal(last.reason, 'manual');
    assert.equal(last.elapsed, end(run) - start - 1000);
    assert.ok(validRun(last));
    assert.ok(!validRun({...run, index: run.steps.length}));
});

test('foreground countdown emits each warning once and prioritizes the new phase', () => {
    const run = session();
    const cue = (from, to) => {
        const prior = clock(run, start + from);
        const previous = {id: prior.id, index: prior.index, running: prior.anchor !== null,
            remaining: prior.steps[prior.index].ms - prior.offset, now: start + from};
        return cardioCue(previous, clock(run, start + to), start + to);
    };
    assert.equal(cue(104900, 105100), 'fifteen');
    assert.equal(cue(105100, 105450), null);
    assert.equal(cue(114900, 115000), 'five');
    assert.equal(cue(115000, 115250), null);
    assert.equal(cue(113000, 120100), 'warm');
    assert.equal(cue(119000, 124000), null);
    assert.equal(cue(104500, 114000), null);
    assert.equal(cue(1000, 245000), null);
    const finish = end(run) - start;
    assert.equal(cue(finish - 100, finish), 'end');
    assert.equal(cue(finish - 5000, finish + 5000), null);
});

test('refresh, pause, changed session and clock rollback never replay a cue', () => {
    const run = session(), now = start + 115000, state = clock(run, now);
    const previous = {id: run.id, index: 0, running: true, remaining: 5200, now: now - 200};
    assert.equal(cardioCue(null, state, now), null);
    assert.equal(cardioCue({...previous, running: false}, state, now), null);
    assert.equal(cardioCue(previous, changeRun(run, 'pause', now), now), null);
    assert.equal(cardioCue({...previous, id: 'other-run'}, state, now), null);
    assert.equal(cardioCue({...previous, now: now + 1000}, state, now), null);
});

test('cardio and strength round trip in the same backup, malformed cardio is rejected', () => {
    const done = clock(session(), end(session()));
    const record = sessionRecord(done, '2026-12-03', '5', '  nota QA  ');
    assert.equal(record.cardio.discomfort, 'nota QA');
    const strength = {id: 'qa-legacy', date: '2026-12-02', exercises: {Remo: [{weight: 20, reps: 8}]}};
    const payload = createBackupPayload(key => key === 'gym_sessions' ? [record, strength] : null);
    const restored = parseAndValidateBackupText(JSON.stringify(payload));
    assert.deepEqual(JSON.parse(restored.entries.find(([key]) => key === 'gym_sessions')[1]), [record, strength]);
    assert.throws(() => normalizeBackupStorageEntry('gym_sessions', [{...record, cardio: {...record.cardio, rpe: 11}}]), /cardio/);
    assert.equal(sessionRecord(done, '2026-12-03', '', '').cardio.rpe, null);
});
