import { getLocalISODate } from '../utils.js';

// Both card editors reuse their dialog. Never carry a date over to the next card.
export function initialCardDateField(prefix, extraFields = '') {
    return `
        <details class="initial-card-date custom-form-wide">
            <summary>
                <i class="ph ph-calendar-blank" aria-hidden="true"></i>
                <span>Última vez</span>
                <small>Opcional</small>
                <i class="ph ph-caret-down" aria-hidden="true"></i>
            </summary>
            <div class="initial-date-fields">
                <div class="input-group">
                    <label for="${prefix}-initial-date">Fecha del último registro</label>
                    <input id="${prefix}-initial-date" type="date" class="date-input" autocomplete="off" aria-describedby="${prefix}-date-help">
                </div>
                ${extraFields}
            </div>
            <small id="${prefix}-date-help" class="initial-date-help"></small>
        </details>`;
}

export function bindInitialCardDate(dialog) {
    const panel = dialog.querySelector('.initial-card-date');
    const input = panel.querySelector('input[type="date"]');
    const summary = panel.querySelector('summary small');
    const update = () => {
        summary.textContent = input.value ? input.value.split('-').reverse().join('/') : 'Opcional';
    };
    input.addEventListener('input', update);
    panel.addEventListener('invalid', () => { panel.open = true; }, true);

    return {
        reset({ hidden = false, expiration = false } = {}) {
            panel.classList.toggle('hidden', hidden);
            panel.open = false;
            input.disabled = hidden;
            input.value = '';
            input.max = expiration ? '9999-12-31' : getLocalISODate();
            panel.querySelector('summary span').textContent = expiration ? 'Vencimiento' : 'Última vez';
            panel.querySelector('label').textContent = expiration ? 'Fecha de vencimiento' : 'Fecha del último registro';
            panel.querySelector('.initial-date-help').textContent = expiration
                ? 'Podés cargar un vencimiento pasado o futuro.'
                : 'La próxima fecha se calcula desde este día. Si lo dejás vacío, la tarjeta empieza sin registros.';
            update();
        },
        read() {
            if (input.disabled) return '';
            if (!input.validity.valid || (input.value && getLocalISODate(input.value) !== input.value)) {
                panel.open = true;
                input.focus();
                input.reportValidity();
                throw new Error(input.validity.rangeOverflow
                    ? 'La última vez no puede ser una fecha futura.'
                    : 'Revisá la fecha del registro.');
            }
            return input.value;
        }
    };
}
