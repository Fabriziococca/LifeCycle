import { getLocalISODate } from '../date-utils.mjs';

const weekdays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
const partner = { Lunes: 'Jueves', Jueves: 'Lunes', Martes: 'Viernes', Viernes: 'Martes' };
const fields = ['name', 'series', 'reps', 'weight'];
const kilos = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 10 });

function values(exercise) {
    const optional = value => value == null || value === '' || !Number.isFinite(Number(value)) ? '' : String(Number(value));
    return {
        name: exercise.name || '',
        series: optional(exercise.series) && Number(exercise.series) > 0 ? String(Number(exercise.series)) : '3',
        reps: optional(exercise.reps),
        weight: optional(exercise.weight)
    };
}

function selectedDay() {
    const now = new Date();
    const fallback = weekdays[now.getDay() - 1] || weekdays[0];
    try {
        const [date, day] = (sessionStorage.getItem('gym-routine-day') || '').split('/');
        return date === getLocalISODate(now) && weekdays.includes(day) ? day : fallback;
    } catch { return fallback; }
}

export class GymRoutineView {
    constructor(gym) {
        this.gym = gym;
        this.day = selectedDay();
        this.root = document.getElementById('routine-days-container');
        if (!this.root) return;
        this.list = this.root.querySelector('.routine-rows');
        this.focus = this.root.querySelector('.day-focus-input');
        this.addForm = this.root.querySelector('.inline-add-exercise-form');
        this.editor = this.root.querySelector('#routine-exercise-editor');
        this.root.addEventListener('click', event => void this.click(event));
        this.editor.addEventListener('submit', event => { event.preventDefault(); this.save(); });
        this.editor.addEventListener('keydown', event => {
            if (event.key === 'Escape') { event.preventDefault(); this.closeEditor(true); }
        });
        this.editor.elements.name.addEventListener('input', () => this.editor.elements.name.setCustomValidity(''));
        this.focus.addEventListener('change', () => this.saveFocus());
        this.addForm.addEventListener('submit', event => { event.preventDefault(); this.add(); });
        window.addEventListener('lifecycle:auth-ready', () => this.render());
    }

    render() {
        if (!this.root) return;
        const owner = this.gym.app.auth?.readyUserId;
        if (this.owner !== owner) {
            this.closeEditor();
            this.addForm.reset();
            this.owner = owner;
        }
        const day = this.day;
        const exercises = this.gym.routine.filter(item => item.day === day);
        for (const button of this.root.querySelectorAll('[data-routine-day]')) {
            button.setAttribute('aria-pressed', String(button.dataset.routineDay === day));
        }
        this.root.querySelector('#routine-day-title').textContent = day;
        if (this.focus !== document.activeElement) this.focus.value = this.gym.routineFocus[day] || '';
        this.addForm.dataset.day = day;
        this.root.querySelector('.routine-empty').hidden = exercises.length > 0;

        // Keep the open form, its caret and its draft in place during a cloud refresh.
        const existing = new Map(Array.from(this.list.children, node => [node.dataset.exerciseId, node]));
        if (this.editing && !exercises.some(ex => String(ex.id) === this.editing.id)) this.closeEditor();
        exercises.forEach((exercise, index) => {
            const id = String(exercise.id);
            let row = existing.get(id);
            if (!row) {
                row = document.createElement('li');
                row.dataset.exerciseId = id;
                row.innerHTML = '<button type="button" class="routine-row" data-routine-action="edit" title="Editar ejercicio" aria-expanded="false"><span class="routine-name"></span><span class="routine-dose"></span><i class="ph ph-pencil-simple" aria-hidden="true"></i></button>';
            }
            existing.delete(id);
            const data = values(exercise);
            const dose = [data.series + (data.series === '1' ? ' serie' : ' series')];
            if (data.reps !== '') dose.push(data.reps + ' reps');
            if (data.weight !== '') dose.push(kilos.format(Number(data.weight)) + ' kg');
            row.querySelector('.routine-name').textContent = data.name;
            row.querySelector('.routine-dose').textContent = dose.join(' · ');
            if (row !== this.list.children[index]) this.list.insertBefore(row, this.list.children[index] || null);
        });
        for (const row of existing.values()) row.remove();
    }

    async click(event) {
        const button = event.target.closest('button');
        if (!button || button.type === 'submit') return;
        const day = button.dataset.routineDay;
        const action = button.dataset.routineAction;
        if (action === 'cancel') { this.closeEditor(true); return; }
        if (action === 'delete') {
            const ex = this.current();
            if (ex) {
                this.closeEditor();
                this.gym.deleteRoutine(ex.id);
                this.addForm.elements.exercise.focus({ preventScroll: true });
            }
            return;
        }
        if (!(day && day !== this.day) && action !== 'edit') return;
        const opened = this.editing;
        if (opened && fields.some(key => this.editor.elements[key].value !== opened.initial[key])) {
            const discard = await this.gym.app.confirmAction({
                title: '¿Descartar la edición?', message: 'Tenés cambios sin guardar en este ejercicio.',
                confirmLabel: 'Descartar cambios', cancelLabel: 'Seguir editando'
            });
            if (!discard || this.editing !== opened || !button.isConnected) return;
        }
        this.closeEditor();
        if (day) {
            this.day = day;
            this.addForm.reset();
            try { sessionStorage.setItem('gym-routine-day', getLocalISODate() + '/' + day); } catch {}
            this.render();
            return;
        }
        const row = button.closest('li');
        const id = row.dataset.exerciseId;
        if (opened?.id === id) return;
        const ex = this.gym.routine.find(item => item.day === this.day && String(item.id) === id);
        if (!ex) return;
        this.editing = { id, initial: values(ex) };
        for (const key of fields) this.editor.elements[key].value = this.editing.initial[key];
        this.editor.elements.name.setCustomValidity('');
        const otherDay = this.gym.routine.find(item => ex.linkId && item.linkId === ex.linkId && item.day !== ex.day)?.day;
        const hint = this.editor.querySelector('.routine-linked');
        hint.hidden = !otherDay;
        hint.textContent = otherDay ? 'Los cambios también se aplican al ' + otherDay.toLocaleLowerCase('es-AR') + '.' : '';
        row.append(this.editor);
        button.setAttribute('aria-expanded', 'true');
        button.setAttribute('aria-controls', this.editor.id);
        this.editor.hidden = false;
    }

    current() {
        return this.editing && this.gym.routine.find(ex => ex.day === this.day && String(ex.id) === this.editing.id);
    }

    closeEditor(restoreFocus = false) {
        if (!this.editing) return;
        const trigger = this.editor.parentElement.querySelector('.routine-row');
        trigger?.setAttribute('aria-expanded', 'false');
        trigger?.removeAttribute('aria-controls');
        this.editor.hidden = true;
        this.root.append(this.editor);
        this.editor.reset();
        this.editing = null;
        if (restoreFocus) trigger?.focus({ preventScroll: true });
    }

    save() {
        const ex = this.current();
        if (!ex) { this.closeEditor(); return; }
        const inputs = this.editor.elements;
        if (!inputs.name.value.trim()) {
            inputs.name.setCustomValidity('Escribí el nombre del ejercicio.');
            inputs.name.reportValidity();
            return;
        }
        const changes = {};
        for (const key of fields) {
            const value = inputs[key].value.trim();
            if (value === this.editing.initial[key]) continue;
            changes[key] = key === 'name' ? value : value !== '' ? Number(value) : key === 'series' ? 3 : null;
        }
        if (Object.keys(changes).length) {
            for (const item of this.gym.routine) {
                if (item === ex || (ex.linkId && item.linkId === ex.linkId)) Object.assign(item, changes);
            }
            this.gym.saveData('gym_routine');
        }
        this.closeEditor(true);
        this.render();
    }

    saveFocus() {
        const value = this.focus.value.trim();
        this.gym.routineFocus[this.day] = value;
        if (partner[this.day]) this.gym.routineFocus[partner[this.day]] = value;
        this.gym.saveData('gym_routine_focus');
    }

    add() {
        const input = this.addForm.elements.exercise;
        const name = input.value.trim();
        if (!name) return;
        if (!this.gym.addRoutineExercise(name, this.day, partner[this.day])) return;
        this.addForm.reset();
        this.render();
        input.focus({ preventScroll: true });
    }
}
