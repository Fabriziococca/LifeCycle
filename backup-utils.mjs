import { validCardioRecord } from './cardio-utils.mjs';
import { normalizeActiveGymSession, parseGymRecordRir } from './gym-session-utils.mjs';
import { validateFinanceWorkspace } from './finance-workspace-utils.mjs';
import {
    CUSTOM_TRACKER_FIELD,
    LEGACY_CUSTOM_TRACKER_FIELD,
    validateCustomTrackerRegistry
} from './custom-tracker-utils.mjs';
import {
    RESOURCE_KEYS,
    getResourceLimit,
    getSynchronizedResourceUsage,
    normalizeResourcePolicy
} from './resource-policy.mjs';
import {
    validateVehicleCatalog,
    VEHICLE_CATALOG_FIELD
} from './vehicle-catalog-utils.mjs';
import { CLOUD_SYNC_KEYS } from './sync-config.mjs';
import { PLANNING_KEYS, validatePlanning } from './planning-utils.mjs';
import { WORK_KEY, validateWork } from './work-utils.mjs';
import { validateReminderSchedule } from './recurring-reminder-utils.mjs';
export const BACKUP_KEYS = Object.freeze([...CLOUD_SYNC_KEYS,WORK_KEY]);

export const BACKUP_APP_NAME = 'LifeCycle';
export const BACKUP_FORMAT_VERSION = 2;
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024;

const MAX_JSON_DEPTH = 20;
const MAX_JSON_NODES = 50_000;
const MAX_COLLECTION_ENTRIES = 10_000;
const MAX_PROPERTY_NAME_LENGTH = 200;
const MAX_STRING_LENGTH = 24 * 1024 * 1024;
const MAX_LEGACY_ATTACHMENT_LENGTH = MAX_STRING_LENGTH;
const MAX_SCALAR_LENGTH = 200;

const FORBIDDEN_PROPERTY_NAMES = new Set([
    '__proto__',
    'prototype',
    'constructor'
]);

const JSON_ROOT_TYPES = Object.freeze({
    lifecycle_appointments: 'object',
    lifecycle_work: 'object',
    lifecycle_saylor: 'object',
    lifecycle_faculty: 'object',
    lifecycle_charging: 'object',
    hygiene_tracker_data: 'object',
    groomingData_v2: 'object',
    lensesHistory: 'array',
    health_medical_data: 'object',
    health_blood_tests: 'array',
    vehicle_maintenance_log: 'array',
    vehicle_tracker_data: 'object',
    vehicle_issues: 'array',
    gym_records: 'array',
    gym_routine: 'array',
    gym_routine_focus: 'object',
    gym_sessions: 'array',
    gym_active_session: 'object',
    gym_meals: 'object',
    gym_general_meals: 'array',
    gym_supplements: 'object',
    gym_weight: 'array',
    projectPulseData: 'array',
    projectPulseHistory: 'array',
    projectPulseSubscription: 'object',
    lifecycle_subscriptions: 'object',
    projectPulseTemplates: 'object',
    alerts_config: 'object',
    finanzasData: 'object',
    tareas_list: 'array',
    tareas_categories: 'array',
    tareas_pinned_projects: 'array',
    tareas_pinned_project_ids: 'array',
    tareas_removed_project_ids: 'array'
});

const DATE_STORAGE_KEYS = new Set([
    'lensDate',
    'solutionDate',
    'caseDate',
    'systaneDate',
    'clothWashDate',
    'clothChangeDate'
]);

const NUMBER_STORAGE_KEYS = new Set([
    'lensStock',
    'vehicle_odometer'
]);

const LEGACY_HYGIENE_KEYS = new Set([
    'esponja_africana',
    'toalla_mano',
    'toalla_cuerpo',
    'sabanas',
    'funda_almohada',
    'cepillo_dientes',
    'celular',
    'computadora',
    'mouse',
    'auriculares',
    'pad_lavado',
    'compu_limpieza_int',
    'compu_pasta_termica',
    'botella_vidrio',
    'listerine',
    'robot_cleaner'
]);

const CATEGORY_GROUPS = Object.freeze([
    { label: 'Higiene', keys: ['hygiene_tracker_data'] },
    { label: 'Cuidado corporal', keys: ['groomingData_v2'] },
    {
        label: 'Lentes de contacto',
        keys: [
            'lensesStartTime',
            'lensesHistory',
            'lensStock',
            'lensDate',
            'solutionDate',
            'caseDate',
            'systaneDate',
            'clothWashDate',
            'clothChangeDate'
        ]
    },
    { label: 'Salud', keys: ['health_medical_data', 'health_blood_tests'] },
    {
        label: 'Vehículo',
        keys: [
            'vehicle_odometer',
            'vehicle_maintenance_log',
            'vehicle_tracker_data',
            'vehicle_issues'
        ]
    },
    {
        label: 'Gimnasio',
        keys: [
            'gym_records',
            'gym_routine',
            'gym_routine_focus',
            'gym_sessions',
            'gym_active_session',
            'gym_meals',
            'gym_general_meals',
            'gym_supplements',
            'gym_weight'
        ]
    },
    {
        label: 'Proyectos',
        keys: [
            'projectPulseData',
            'projectPulseHistory',
            'projectPulseSubscription',
            'projectPulseTemplates'
        ]
    },
    { label: 'Gestor de alertas', keys: ['alerts_config'] },
    { label: 'Finanzas', keys: ['finanzasData'] },
    { label: 'Saylor', keys: ['lifecycle_saylor'] },
    { label: 'Facultad', keys: ['lifecycle_faculty'] },
    { label: 'Turnos de Salud', keys: ['lifecycle_appointments'] },
    { label: 'Control de cargas (los avisos en curso quedarán pausados al restaurar)', keys: ['lifecycle_charging'] },
    { label: 'Trabajo · clientes y seguimientos', keys: [WORK_KEY] },
    { label: 'Suscripciones', keys: ['lifecycle_subscriptions'] },
    {
        label: 'Tareas',
        keys: [
            'tareas_list',
            'tareas_categories',
            'tareas_pinned_projects',
            'tareas_pinned_project_ids',
            'tareas_removed_project_ids'
        ]
    }
]);

const SUPPORTED_KEY_SET = new Set(BACKUP_KEYS);
const OPTIONAL_FULL_BACKUP_KEYS = new Set([
    // Incorporada después de publicar el formato v2. Los backups v2 anteriores
    // siguen siendo válidos y restauran esta sección como vacía.
    'projectPulseTemplates'
]);

export class BackupValidationError extends Error {
    constructor(message, options = {}) {
        super(message, options);
        this.name = 'BackupValidationError';
    }
}

function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}

function getTextByteLength(value) {
    return new TextEncoder().encode(value).byteLength;
}

function isValidISODate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    return (
        parsed.getUTCFullYear() === year
        && parsed.getUTCMonth() === month - 1
        && parsed.getUTCDate() === day
    );
}

function assertSafeJsonValue(value, path, state, depth = 0) {
    state.nodes += 1;
    if (state.nodes > MAX_JSON_NODES) {
        throw new BackupValidationError('El backup contiene demasiados elementos.');
    }
    if (depth > MAX_JSON_DEPTH) {
        throw new BackupValidationError(`La estructura de "${path}" es demasiado profunda.`);
    }

    if (value === null || typeof value === 'boolean') return;

    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new BackupValidationError(`"${path}" contiene un número inválido.`);
        }
        return;
    }

    if (typeof value === 'string') {
        if (value.length > MAX_STRING_LENGTH) {
            throw new BackupValidationError(`El texto almacenado en "${path}" es demasiado grande.`);
        }
        return;
    }

    if (Array.isArray(value)) {
        if (value.length > MAX_COLLECTION_ENTRIES) {
            throw new BackupValidationError(`La lista "${path}" contiene demasiados elementos.`);
        }
        value.forEach((item, index) => {
            assertSafeJsonValue(item, `${path}[${index}]`, state, depth + 1);
        });
        return;
    }

    if (!isPlainObject(value)) {
        throw new BackupValidationError(`"${path}" contiene un valor no compatible con JSON.`);
    }

    const entries = Object.entries(value);
    if (entries.length > MAX_COLLECTION_ENTRIES) {
        throw new BackupValidationError(`El objeto "${path}" contiene demasiadas propiedades.`);
    }

    entries.forEach(([key, nestedValue]) => {
        if (key.length > MAX_PROPERTY_NAME_LENGTH) {
            throw new BackupValidationError(`"${path}" contiene un nombre de propiedad demasiado largo.`);
        }
        if (FORBIDDEN_PROPERTY_NAMES.has(key)) {
            throw new BackupValidationError(`"${path}" contiene la propiedad no permitida "${key}".`);
        }
        assertSafeJsonValue(nestedValue, `${path}.${key}`, state, depth + 1);
    });
}

function assertRecord(value, path) {
    if (!isPlainObject(value)) {
        throw new BackupValidationError(`"${path}" debería ser un objeto.`);
    }
}

function assertText(value, path, { optional = false, maxLength = 10_000 } = {}) {
    if ((value === null || value === undefined) && optional) return;
    if (typeof value !== 'string' || value.length > maxLength) {
        throw new BackupValidationError(`"${path}" debería contener texto válido.`);
    }
}

function assertOptionalTextFields(record, path, fields) {
    fields.forEach(field => {
        if (Object.hasOwn(record, field)) {
            assertText(record[field], `${path}.${field}`, { optional: true });
        }
    });
}

function assertOptionalNumberFields(record, path, fields) {
    fields.forEach(field => {
        if (!Object.hasOwn(record, field) || record[field] === null || record[field] === '') return;
        const numberValue = Number(record[field]);
        if (!Number.isFinite(numberValue)) {
            throw new BackupValidationError(`"${path}.${field}" debería ser un número válido.`);
        }
    });
}

function assertOptionalBooleanFields(record, path, fields) {
    fields.forEach(field => {
        if (
            Object.hasOwn(record, field)
            && record[field] !== null
            && typeof record[field] !== 'boolean'
        ) {
            throw new BackupValidationError(`"${path}.${field}" debería ser verdadero o falso.`);
        }
    });
}

function assertOptionalId(record, path) {
    if (!Object.hasOwn(record, 'id')) return;
    const id = record.id;
    if (
        id === null
        || (
            typeof id !== 'string'
            && typeof id !== 'number'
        )
    ) {
        throw new BackupValidationError(`"${path}.id" no es un identificador válido.`);
    }
}

function assertArrayOfRecords(value, path, validator) {
    if (!Array.isArray(value)) {
        throw new BackupValidationError(`"${path}" debería ser una lista.`);
    }
    value.forEach((item, index) => {
        const itemPath = `${path}[${index}]`;
        assertRecord(item, itemPath);
        validator(item, itemPath);
    });
}

function assertArrayOfStrings(value, path) {
    if (!Array.isArray(value)) {
        throw new BackupValidationError(`"${path}" debería ser una lista.`);
    }
    value.forEach((item, index) => {
        assertText(item, `${path}[${index}]`);
    });
}

function validateTask(task, path) {
    assertOptionalId(task, path);
    assertText(task.text, `${path}.text`);
    assertOptionalTextFields(task, path, ['category', 'urgency']);
    assertOptionalBooleanFields(task, path, ['completed']);
}

function validateProject(project, path) {
    assertOptionalId(project, path);
    assertText(project.project, `${path}.project`);
    assertOptionalTextFields(project, path, [
        'client',
        'statusNote',
        'accepted',
        'deadline',
        'deliveredAt',
        'deliveredDate',
        'changesRequestedAt',
        'source',
        'feeType'
    ]);
    assertOptionalNumberFields(project, path, [
        'days',
        'budgetGross',
        'budgetNet',
        'manualPercent',
        'timeSpent'
    ]);
    assertOptionalBooleanFields(project, path, [
        'isArbitration',
        'hasChangesRequested',
        'isDelivered',
        'isDelegated',
        'isReceived',
        'isPinned'
    ]);
    if (Object.hasOwn(project, 'tasks')) {
        assertArrayOfRecords(project.tasks, `${path}.tasks`, validateTask);
    }
    const receipt = (value, label) => {
        if (!isPlainObject(value) || !Number.isFinite(value.amountUsd) || value.amountUsd <= 0 || !isValidISODate(value.date)) throw new BackupValidationError(`"${label}" tiene un cobro inválido.`);
        const equivalent=value.nativeAmountMinor/100/value.exchangeRate;
        if (!Number.isFinite(equivalent) || Math.abs(equivalent-value.amountUsd)>.0050001) throw new BackupValidationError(`"${label}" no coincide con su equivalente guardado.`);
        validateFinanceItem({...value,amount:equivalent},label);
    };
    if (project.paymentReceipt) receipt(project.paymentReceipt,`${path}.paymentReceipt`);
    if (Array.isArray(project.partialReleases)) project.partialReleases.forEach((release,index)=>{
        if (release.receipt) receipt(release.receipt,`${path}.partialReleases[${index}].receipt`);
    });
}

function validateProjectTemplate(template, path) {
    assertOptionalId(template, path);
    assertText(template.name, `${path}.name`);
    assertOptionalTextFields(template, path, [
        'projectName',
        'feeType',
        'source',
        'summary',
        'phases',
        'createdAt',
        'updatedAt'
    ]);
    assertOptionalNumberFields(template, path, [
        'deliveryDays',
        'budgetGross',
        'manualPercent'
    ]);
    assertOptionalBooleanFields(template, path, ['includeBudget']);
    if (Object.hasOwn(template, 'tasks')) {
        assertArrayOfRecords(template.tasks, `${path}.tasks`, validateTask);
    }
}

function validateFinanceItem(item, path) {
    assertOptionalId(item, path);
    assertOptionalTextFields(item, path, [
        'description',
        'category',
        'date',
        'source',
        'recurringRuleId',
        'recurringOccurrence'
    ]);
    assertOptionalNumberFields(item, path, ['amount']);
    if (Object.hasOwn(item, 'valuationRate') && (!Number.isFinite(item.valuationRate) || item.valuationRate < .000001 || item.valuationRate > 1_000_000)) {
        throw new BackupValidationError(`"${path}" tiene una cotización histórica inválida.`);
    }
    if (Object.hasOwn(item, 'nativeAmountMinor')) {
        if (!Number.isSafeInteger(item.nativeAmountMinor) || item.nativeAmountMinor <= 0
            || item.nativeAmountMinor > 1_000_000_000_000
            || !['ARS', 'USD'].includes(item.nativeCurrency)
            || !Number.isFinite(item.amount) || !Number.isFinite(item.exchangeRate) || item.exchangeRate < 0.000001
            || item.exchangeRate > 1_000_000 || (item.nativeCurrency === 'USD' && item.exchangeRate !== 1)
            || Math.abs(item.amount - item.nativeAmountMinor / 100 / item.exchangeRate) > 0.000001) {
            throw new BackupValidationError(`"${path}" tiene datos de moneda original inválidos.`);
        }
        assertOptionalTextFields(item, path, ['accountId']);
    }
    if (
        Object.hasOwn(item, 'recurringOccurrence')
        && item.recurringOccurrence !== null
        && !isValidISODate(item.recurringOccurrence)
    ) {
        throw new BackupValidationError(`"${path}.recurringOccurrence" no es una fecha válida.`);
    }
}

function validateFinanceRecurringRule(rule, path) {
    assertOptionalId(rule, path);
    assertText(rule.name, `${path}.name`);
    assertText(rule.type, `${path}.type`);
    assertText(rule.category, `${path}.category`);
    assertText(rule.nextDueDate, `${path}.nextDueDate`);
    if (!isValidISODate(rule.nextDueDate)) {
        throw new BackupValidationError(`"${path}.nextDueDate" no es una fecha válida.`);
    }
    if (!['income', 'expense'].includes(rule.type)) {
        throw new BackupValidationError(`"${path}.type" no es un tipo financiero válido.`);
    }
    assertOptionalTextFields(rule, path, [
        'description',
        'currency',
        'createdAt',
        'updatedAt'
    ]);
    assertOptionalNumberFields(rule, path, [
        'amount',
        'intervalMonths',
        'anchorDay'
    ]);
    assertOptionalBooleanFields(rule, path, ['active']);
    if (!(Number(rule.amount) > 0)) {
        throw new BackupValidationError(`"${path}.amount" debe ser mayor que cero.`);
    }
    if (
        !Number.isInteger(Number(rule.intervalMonths))
        || Number(rule.intervalMonths) < 1
        || Number(rule.intervalMonths) > 24
    ) {
        throw new BackupValidationError(`"${path}.intervalMonths" no es una frecuencia válida.`);
    }
    if (
        !Number.isInteger(Number(rule.anchorDay))
        || Number(rule.anchorDay) < 1
        || Number(rule.anchorDay) > 31
    ) {
        throw new BackupValidationError(`"${path}.anchorDay" no es un día válido.`);
    }
}

function validateTradingEvent(event, path) {
    assertText(event.id, `${path}.id`);
    if (!/^[a-z0-9][a-z0-9_-]{2,95}$/.test(event.id)) {
        throw new BackupValidationError(`"${path}.id" no es un identificador de Trading válido.`);
    }
    assertText(event.company, `${path}.company`);
    assertText(event.name, `${path}.name`);
    assertText(event.scheduledAt, `${path}.scheduledAt`);
    if (!Number.isFinite(Date.parse(event.scheduledAt))) {
        throw new BackupValidationError(`"${path}.scheduledAt" no es una fecha y hora válida.`);
    }
    assertOptionalTextFields(event, path, [
        'ticker',
        'notes',
        'sourceUrl',
        'createdAt',
        'updatedAt'
    ]);
    if (!['active', 'paused'].includes(event.status)) {
        throw new BackupValidationError(`"${path}.status" no es un estado de Trading válido.`);
    }
    if (
        !Array.isArray(event.noticeDays)
        || event.noticeDays.length < 1
        || event.noticeDays.length > 12
        || event.noticeDays.some(days => (
            !Number.isInteger(Number(days))
            || Number(days) < 1
            || Number(days) > 365
        ))
    ) {
        throw new BackupValidationError(`"${path}.noticeDays" no contiene intervalos válidos.`);
    }
    if (event.noticeTimes !== undefined && (!Array.isArray(event.noticeTimes)
        || event.noticeTimes.length > 6
        || new Set(event.noticeTimes).size !== event.noticeTimes.length
        || event.noticeTimes.some(time => typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))) {
        throw new BackupValidationError(`"${path}.noticeTimes" no contiene horarios válidos.`);
    }
    if (event.sourceUrl) {
        try {
            const source = new URL(event.sourceUrl);
            if (!['http:', 'https:'].includes(source.protocol)) throw new Error('invalid');
        } catch {
            throw new BackupValidationError(`"${path}.sourceUrl" no es una fuente web válida.`);
        }
    }
}

function validateMeal(meal, path) {
    assertOptionalId(meal, path);
    assertOptionalTextFields(meal, path, ['name', 'group', 'unit']);
    assertOptionalNumberFields(meal, path, [
        'qty',
        'kcal',
        'protein',
        'carbs',
        'fat',
        'sodium',
        'fiber'
    ]);
}

function validateGymSet(set, path) {
    assertOptionalNumberFields(set, path, ['weight', 'reps', 'rir']);
    assertOptionalBooleanFields(set, path, ['failed']);
}

function validateGymSession(session, path) {
    if (session.type === 'cardio' && !validCardioRecord(session.cardio)) {
        throw new BackupValidationError(`Los datos de cardio en ${path} no son válidos.`);
    }
    assertOptionalId(session, path);
    assertOptionalTextFields(session, path, ['date', 'day', 'startedAt', 'updatedAt', 'completedAt']);
    assertRecord(session.exercises, `${path}.exercises`);
    Object.entries(session.exercises).forEach(([exerciseName, sets]) => {
        assertText(exerciseName, `${path}.exercises.nombre`);
        assertArrayOfRecords(sets, `${path}.exercises.${exerciseName}`, validateGymSet);
    });
}

function validateBackupDataShape(key, value) {
    switch (key) {
        case WORK_KEY:
            validateWork(value);
            break;
        case 'hygiene_tracker_data':
            Object.entries(value).forEach(([itemKey, itemValue]) => {
                if (itemKey === CUSTOM_TRACKER_FIELD) {
                    try {
                        validateCustomTrackerRegistry(itemValue);
                    } catch (error) {
                        throw new BackupValidationError(
                            `Las tarjetas configurables no son válidas: ${error.message}`
                        );
                    }
                    return;
                }
                if (itemKey === LEGACY_CUSTOM_TRACKER_FIELD) {
                    assertRecord(itemValue, `${key}.${itemKey}`);
                    if (!Array.isArray(itemValue.trackers)) {
                        throw new BackupValidationError(
                            'El registro anterior de tarjetas no contiene una lista válida.'
                        );
                    }
                    assertRecord(itemValue.histories, `${key}.${itemKey}.histories`);
                    return;
                }
                if (itemKey === 'robot_cleaner') {
                    assertRecord(itemValue, `${key}.${itemKey}`);
                    assertOptionalTextFields(itemValue, `${key}.${itemKey}`, [
                        'status',
                        'marked_dirty_at',
                        'last_notified_at'
                    ]);
                    return;
                }
                // Removed in d4d925b, but old accounts can still retain this
                // cycle object (a07d1f2). Preserve it without reviving the card
                // or treating it as an array of dates.
                if (itemKey === 'listerine' && isPlainObject(itemValue)) {
                    assertOptionalTextFields(itemValue, `${key}.${itemKey}`, ['status', 'startDate']);
                    return;
                }
                if (itemValue === null || typeof itemValue === 'string') return;
                assertArrayOfStrings(itemValue, `${key}.${itemKey}`);
            });
            break;
        case 'groomingData_v2':
            Object.entries(value).forEach(([zone, history]) => {
                assertArrayOfStrings(history, `${key}.${zone}`);
            });
            break;
        case 'lensesHistory':
            assertArrayOfRecords(value, key, (item, path) => {
                assertOptionalTextFields(item, path, ['date', 'duration', 'start', 'end']);
            });
            break;
        case 'health_medical_data':
            Object.entries(value).forEach(([control, data]) => {
                const path = `${key}.${control}`;
                assertRecord(data, path);
                assertOptionalTextFields(data, path, ['lastVisit']);
                assertOptionalNumberFields(data, path, ['frequencyMonths']);
                if (Object.hasOwn(data, 'history')) {
                    assertArrayOfStrings(data.history, `${path}.history`);
                }
            });
            break;
        case 'health_blood_tests':
            assertArrayOfRecords(value, key, (item, path) => {
                assertOptionalId(item, path);
                assertOptionalTextFields(item, path, [
                    'date',
                    'trackerId',
                    'portalUrl',
                    'storagePath',
                    'fileName'
                ]);
                ['fileData', 'pdfUrl'].forEach(field => {
                    if (Object.hasOwn(item, field)) {
                        assertText(item[field], `${path}.${field}`, {
                            optional: true,
                            maxLength: MAX_LEGACY_ATTACHMENT_LENGTH
                        });
                    }
                });
            });
            break;
        case 'vehicle_maintenance_log':
            assertArrayOfRecords(value, key, (item, path) => {
                assertOptionalId(item, path);
                assertOptionalTextFields(item, path, ['type', 'date']);
                assertOptionalNumberFields(item, path, ['km']);
                if (Object.hasOwn(item, 'details')) assertRecord(item.details, `${path}.details`);
            });
            break;
        case 'vehicle_tracker_data':
            Object.entries(value).forEach(([field, fieldValue]) => {
                if (field === VEHICLE_CATALOG_FIELD) {
                    validateVehicleCatalog(fieldValue);
                } else {
                    assertText(fieldValue, `${key}.${field}`, { optional: true });
                }
            });
            break;
        case 'vehicle_issues':
            assertArrayOfRecords(value, key, (item, path) => {
                assertOptionalId(item, path);
                assertOptionalTextFields(item, path, ['title', 'urgency', 'createdAt', 'resolvedAt']);
            });
            break;
        case 'gym_records':
            assertArrayOfRecords(value, key, (item, path) => {
                assertOptionalId(item, path);
                assertOptionalTextFields(item, path, ['name', 'date']);
                assertOptionalNumberFields(item, path, ['weight', 'reps', 'rir']);
            });
            break;
        case 'gym_routine':
            assertArrayOfRecords(value, key, (item, path) => {
                assertOptionalId(item, path);
                assertOptionalTextFields(item, path, ['name', 'day', 'linkId']);
                assertOptionalNumberFields(item, path, ['weight', 'reps', 'series']);
            });
            break;
        case 'gym_routine_focus':
            Object.entries(value).forEach(([day, focus]) => {
                assertText(focus, `${key}.${day}`, { optional: true });
            });
            break;
        case 'gym_sessions':
            assertArrayOfRecords(value, key, validateGymSession);
            break;
        case 'gym_active_session':
            validateGymSession(value, key);
            break;
        case 'gym_meals':
            ['fixed', 'variable'].forEach(section => {
                if (Object.hasOwn(value, section)) {
                    assertArrayOfRecords(value[section], `${key}.${section}`, validateMeal);
                }
            });
            break;
        case 'gym_general_meals':
            assertArrayOfRecords(value, key, validateMeal);
            break;
        case 'gym_supplements':
            if (Object.hasOwn(value, 'vit_d_history')) {
                assertArrayOfRecords(value.vit_d_history, `${key}.vit_d_history`, (item, path) => {
                    assertOptionalId(item, path);
                    assertOptionalTextFields(item, path, ['date']);
                });
            }
            if (Object.hasOwn(value, 'painkillers_history')) {
                assertArrayOfRecords(value.painkillers_history, `${key}.painkillers_history`, (item, path) => {
                    assertOptionalId(item, path);
                    assertOptionalTextFields(item, path, ['date', 'type', 'note']);
                });
            }
            assertOptionalNumberFields(value, key, ['vit_d_days_interval']);
            break;
        case 'gym_weight':
            assertArrayOfRecords(value, key, (item, path) => {
                assertOptionalId(item, path);
                assertOptionalTextFields(item, path, ['date']);
                assertOptionalNumberFields(item, path, ['weight', 'fasting']);
            });
            break;
        case 'projectPulseData':
        case 'projectPulseHistory':
        case 'tareas_pinned_projects':
            assertArrayOfRecords(value, key, validateProject);
            break;
        case 'projectPulseSubscription':
            assertOptionalTextFields(value, key, ['plan', 'startDate']);
            assertOptionalNumberFields(value, key, ['cost', 'cycle']);
            break;
        case 'lifecycle_subscriptions':
            assertOptionalNumberFields(value, key, ['version']);
            assertArrayOfRecords(value.subscriptions, `${key}.subscriptions`, (item, path) => {
                assertOptionalId(item, path);
                assertOptionalTextFields(item, path, ['name', 'category', 'currency', 'status', 'startDate', 'nextRenewalDate', 'expenseMode', 'lastExpenseRecordedPeriod', 'notes']);
                assertOptionalNumberFields(item, path, ['cost', 'periodMonths', 'billingAnchorDay']);
                assertOptionalBooleanFields(item, path, ['autoRenew', 'autoRecordExpense', 'billingAnchorIsMonthEnd']);
                if (item.cost !== undefined && Number(item.cost) < 0) throw new BackupValidationError(`"${path}.cost" no puede ser negativo.`);
                if (item.alert !== undefined) {
                    assertRecord(item.alert, `${path}.alert`);
                    assertOptionalBooleanFields(item.alert, `${path}.alert`, ['enabled']);
                    if (item.alert.times !== undefined && (!Array.isArray(item.alert.times) || item.alert.times.some(time => typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))) throw new BackupValidationError(`"${path}.alert.times" contiene horarios inválidos.`);
                }
                if (item.history !== undefined) assertArrayOfRecords(item.history, `${path}.history`, (event, eventPath) => {
                    assertOptionalTextFields(event, eventPath, ['id', 'type', 'occurredAt', 'effectiveDate', 'currency', 'occurrenceKey', 'note']);
                    assertOptionalNumberFields(event, eventPath, ['cost']);
                });
            });
            break;
        case 'projectPulseTemplates':
            assertOptionalNumberFields(value, key, ['version']);
            if (Object.hasOwn(value, 'templates')) {
                assertArrayOfRecords(
                    value.templates,
                    `${key}.templates`,
                    validateProjectTemplate
                );
            }
            break;
        case 'alerts_config':
            Object.entries(value).forEach(([alertKey, config]) => {
                const path = `${key}.${alertKey}`;
                assertRecord(config, path);
                assertOptionalTextFields(config, path, ['time']);
                assertOptionalNumberFields(config, path, ['interval_hours']);
                assertOptionalBooleanFields(config, path, ['enabled']);
                if (Object.hasOwn(config, 'days')) {
                    if (!Array.isArray(config.days) || config.days.some(day => !Number.isInteger(Number(day)))) {
                        throw new BackupValidationError(`"${path}.days" debería ser una lista de días.`);
                    }
                }
                if (Object.hasOwn(config, 'schedule')) {
                    assertRecord(config.schedule, `${path}.schedule`);
                    const type = config.schedule.type;
                    if (!['once', 'interval', 'weekly', 'monthly', 'yearly'].includes(type)) {
                        throw new BackupValidationError(`"${path}.schedule.type" no es compatible.`);
                    }
                    if (type === 'once' || type === 'interval') {
                        try { validateReminderSchedule(config.schedule); }
                        catch (error) { throw new BackupValidationError(`"${path}.schedule": ${error.message}`); }
                    }
                    if (
                        type === 'weekly'
                        && (
                            !Array.isArray(config.schedule.days)
                            || config.schedule.days.some(day => (
                                !Number.isInteger(Number(day))
                                || Number(day) < 0
                                || Number(day) > 6
                            ))
                        )
                    ) {
                        throw new BackupValidationError(`"${path}.schedule.days" debería contener días semanales válidos.`);
                    }
                    if (
                        ['monthly', 'yearly'].includes(type)
                        && (
                            !Number.isInteger(Number(config.schedule.day))
                            || Number(config.schedule.day) < 1
                            || Number(config.schedule.day) > 31
                        )
                    ) {
                        throw new BackupValidationError(`"${path}.schedule.day" debería estar entre 1 y 31.`);
                    }
                    if (
                        type === 'yearly'
                        && (
                            !Number.isInteger(Number(config.schedule.month))
                            || Number(config.schedule.month) < 1
                            || Number(config.schedule.month) > 12
                        )
                    ) {
                        throw new BackupValidationError(`"${path}.schedule.month" debería estar entre 1 y 12.`);
                    }
                }
            });
            break;
        case 'lifecycle_saylor':
        case 'lifecycle_faculty':
        case 'lifecycle_appointments':
        case 'lifecycle_charging':
            validatePlanning(value, key);
            break;
        case 'finanzasData':
            if (Object.hasOwn(value, 'workspace')) {
                try { validateFinanceWorkspace(value.workspace); }
                catch (error) { throw new BackupValidationError(error.message); }
            }
            ['entries', 'expenses'].forEach(section => {
                if (Object.hasOwn(value, section)) {
                    assertArrayOfRecords(value[section], `${key}.${section}`, validateFinanceItem);
                    for (const item of value[section]) {
                        if (item.accountId && !value.workspace?.accounts?.some(account => account.id === item.accountId && account.currency === item.nativeCurrency)) {
                            throw new BackupValidationError('Un movimiento referencia una cuenta inexistente o de otra moneda.');
                        }
                    }
                }
            });
            if (Object.hasOwn(value, 'recurringRules')) {
                assertArrayOfRecords(
                    value.recurringRules,
                    `${key}.recurringRules`,
                    validateFinanceRecurringRule
                );
            }
            if (Object.hasOwn(value, 'tradingEvents')) {
                assertArrayOfRecords(
                    value.tradingEvents,
                    `${key}.tradingEvents`,
                    validateTradingEvent
                );
            }
            break;
        case 'tareas_list':
            assertArrayOfRecords(value, key, validateTask);
            break;
        case 'tareas_categories':
            assertArrayOfStrings(value, key);
            break;
        case 'tareas_pinned_project_ids':
        case 'tareas_removed_project_ids':
            value.forEach((id, index) => {
                if (typeof id !== 'string' && typeof id !== 'number') {
                    throw new BackupValidationError(`"${key}[${index}]" no es un identificador válido.`);
                }
            });
            break;
        default:
            break;
    }
}

function parseJsonStorageValue(key, value) {
    let parsed = value;
    if (typeof value === 'string') {
        try {
            parsed = JSON.parse(value);
        } catch {
            throw new BackupValidationError(`La sección "${key}" no contiene JSON válido.`);
        }
    }

    if (key === 'gym_active_session') {
        parsed = normalizeActiveGymSession(parsed);
        if (!parsed) {
            throw new BackupValidationError('La sesión activa de gimnasio no tiene un formato válido.');
        }
    }

    const expectedType = JSON_ROOT_TYPES[key];
    if (expectedType === 'array' && !Array.isArray(parsed)) {
        throw new BackupValidationError(`La sección "${key}" debería ser una lista.`);
    }
    if (expectedType === 'object' && !isPlainObject(parsed)) {
        throw new BackupValidationError(`La sección "${key}" debería ser un objeto.`);
    }

    // The PR form historically stored labels ("Fallo", "RIR 1.5") as values.
    // Normalize only valid RIR strings in the portable copy; never rewrite
    // the source record or weaken validation for arbitrary fields/values.
    if (key === 'gym_records') {
        parsed = parsed.map(item => {
            if (!isPlainObject(item) || typeof item.rir !== 'string') return item;
            const rir = parseGymRecordRir(item.rir);
            return Number.isFinite(rir) ? {...item,rir} : item;
        });
    }

    validateBackupDataShape(key, parsed);
    assertSafeJsonValue(parsed, key, { nodes: 0 });
    return {
        portableValue: parsed,
        storageValue: JSON.stringify(parsed)
    };
}

function parseScalarStorageValue(key, value) {
    if (typeof value !== 'string' && typeof value !== 'number') {
        throw new BackupValidationError(`La sección "${key}" debería contener un valor simple.`);
    }

    const text = String(value).trim();
    if (text.length > MAX_SCALAR_LENGTH) {
        throw new BackupValidationError(`La sección "${key}" contiene un valor inválido.`);
    }

    // Los campos de fecha y stock se pueden vaciar desde la interfaz. En el
    // almacenamiento actual una cadena vacía equivale a "sin dato", por lo que
    // el backup la normaliza a null en lugar de impedir la exportación.
    if (!text && (key === 'lensesStartTime' || DATE_STORAGE_KEYS.has(key))) {
        return { portableValue: null, storageValue: null };
    }
    if (!text && key === 'lensStock') {
        return { portableValue: 0, storageValue: '0' };
    }
    if (!text) {
        throw new BackupValidationError(`La sección "${key}" contiene un valor inválido.`);
    }

    if (key === 'lensesStartTime') {
        if (!Number.isFinite(Date.parse(text))) {
            throw new BackupValidationError('La hora de colocación de lentes no es válida.');
        }
        const normalized = new Date(text).toISOString();
        return { portableValue: normalized, storageValue: normalized };
    }

    if (DATE_STORAGE_KEYS.has(key)) {
        if (!isValidISODate(text)) {
            throw new BackupValidationError(`La fecha guardada en "${key}" no es válida.`);
        }
        return { portableValue: text, storageValue: text };
    }

    if (NUMBER_STORAGE_KEYS.has(key)) {
        const numberValue = Number(text);
        if (!Number.isFinite(numberValue) || numberValue < 0 || numberValue > 1_000_000_000) {
            throw new BackupValidationError(`El valor numérico de "${key}" no es válido.`);
        }
        const normalized = key === 'lensStock'
            ? String(Math.trunc(numberValue))
            : String(numberValue);
        return {
            portableValue: Number(normalized),
            storageValue: normalized
        };
    }

    throw new BackupValidationError(`La clave "${key}" no es compatible con este backup.`);
}

export function normalizeBackupStorageEntry(key, value) {
    if (!SUPPORTED_KEY_SET.has(key)) {
        throw new BackupValidationError(`La clave "${key}" no pertenece a LifeCycle.`);
    }
    if (value === null || value === undefined) {
        return { portableValue: null, storageValue: null };
    }
    if (Object.hasOwn(JSON_ROOT_TYPES, key)) {
        return parseJsonStorageValue(key, value);
    }
    return parseScalarStorageValue(key, value);
}

export function getBackupCategories(keys) {
    const keySet = new Set(keys);
    return CATEGORY_GROUPS
        .filter(group => group.keys.some(key => keySet.has(key)))
        .map(group => group.label);
}

export function createBackupPayload(readStorageValue, now = new Date()) {
    if (typeof readStorageValue !== 'function') {
        throw new TypeError('Se necesita una función para leer el almacenamiento.');
    }

    const safeNow = Number.isFinite(now?.getTime?.()) ? new Date(now.getTime()) : new Date();
    const data = {};

    BACKUP_KEYS.forEach(key => {
        const rawValue = readStorageValue(key);
        data[key] = normalizeBackupStorageEntry(key, rawValue).portableValue;
    });

    return {
        appName: BACKUP_APP_NAME,
        backupVersion: BACKUP_FORMAT_VERSION,
        exportDate: safeNow.toISOString(),
        data
    };
}

function getLegacyHygieneEntry(root) {
    const rootKeys = Object.keys(root);
    if (!rootKeys.some(key => LEGACY_HYGIENE_KEYS.has(key))) return null;

    const normalized = normalizeBackupStorageEntry('hygiene_tracker_data', root);
    return ['hygiene_tracker_data', normalized.storageValue];
}

export function parseAndValidateBackupText(text) {
    if (typeof text !== 'string' || text.trim() === '') {
        throw new BackupValidationError('El archivo de backup está vacío.');
    }
    if (getTextByteLength(text) > MAX_BACKUP_BYTES) {
        throw new BackupValidationError('El backup supera el límite permitido de 64 MB.');
    }

    let root;
    try {
        root = JSON.parse(text);
    } catch {
        throw new BackupValidationError('El archivo no contiene JSON válido.');
    }

    if (!isPlainObject(root)) {
        throw new BackupValidationError('El backup debe contener un objeto JSON.');
    }
    if (root.appName !== undefined && root.appName !== BACKUP_APP_NAME) {
        throw new BackupValidationError('El archivo pertenece a otra aplicación.');
    }

    if (root.backupVersion !== undefined) {
        if (root.backupVersion !== BACKUP_FORMAT_VERSION) {
            throw new BackupValidationError(`La versión ${root.backupVersion} del backup no es compatible.`);
        }
        if (!isPlainObject(root.data)) {
            throw new BackupValidationError('El backup versionado no contiene su bloque de datos.');
        }

        const unknownKeys = Object.keys(root.data).filter(key => !SUPPORTED_KEY_SET.has(key));
        if (unknownKeys.length > 0) {
            throw new BackupValidationError(`El backup contiene una clave desconocida: "${unknownKeys[0]}".`);
        }

        const missingKeys = CLOUD_SYNC_KEYS.filter(key => (
            !Object.hasOwn(root.data, key)
            && !OPTIONAL_FULL_BACKUP_KEYS.has(key)
            && !PLANNING_KEYS.includes(key)
        ));
        if (missingKeys.length > 0) {
            throw new BackupValidationError(`El backup está incompleto: falta la sección "${missingKeys[0]}".`);
        }

        const entries = BACKUP_KEYS.filter(key => (![...PLANNING_KEYS,WORK_KEY].includes(key)) || Object.hasOwn(root.data,key)).map(key => {
            const normalized = normalizeBackupStorageEntry(key, root.data[key]);
            return [key, normalized.storageValue];
        });

        return {
            mode: 'full',
            version: BACKUP_FORMAT_VERSION,
            entries,
            categories: getBackupCategories(entries.map(([key])=>key))
        };
    }

    const entries = [];
    BACKUP_KEYS.forEach(key => {
        if (!Object.hasOwn(root, key) || root[key] === null || root[key] === undefined) return;
        const normalized = normalizeBackupStorageEntry(key, root[key]);
        entries.push([key, normalized.storageValue]);
    });

    if (entries.length === 0 && root.appName === undefined) {
        const legacyHygieneEntry = getLegacyHygieneEntry(root);
        if (legacyHygieneEntry) entries.push(legacyHygieneEntry);
    }

    if (entries.length === 0) {
        throw new BackupValidationError('El JSON no contiene datos compatibles de LifeCycle.');
    }

    const keys = entries.map(([key]) => key);
    return {
        mode: 'legacy',
        version: 1,
        entries,
        categories: getBackupCategories(keys)
    };
}

export function validateBackupResourceCapacity(plan, policy) {
    if (!plan || !Array.isArray(plan.entries)) {
        throw new BackupValidationError('El plan de restauración no es válido.');
    }

    const normalizedPolicy = normalizeResourcePolicy(policy);
    const storedValues = Object.fromEntries(plan.entries);
    const usage = getSynchronizedResourceUsage(storedValues);
    if (normalizedPolicy.unlimited) {
        return usage;
    }

    const checks = [
        {
            key: RESOURCE_KEYS.CUSTOM_MODULES,
            singular: 'módulo personalizado',
            plural: 'módulos personalizados'
        },
        {
            key: RESOURCE_KEYS.TRACKER_CARDS,
            singular: 'tarjeta configurable',
            plural: 'tarjetas configurables'
        },
        {
            key: RESOURCE_KEYS.REMINDERS,
            singular: 'recordatorio',
            plural: 'recordatorios'
        },
        {
            key: RESOURCE_KEYS.TASKS,
            singular: 'tarea',
            plural: 'tareas'
        },
        {
            key: RESOURCE_KEYS.PROJECTS,
            singular: 'proyecto',
            plural: 'proyectos'
        },
        {
            key: RESOURCE_KEYS.PROJECT_TEMPLATES,
            singular: 'plantilla de proyecto',
            plural: 'plantillas de proyectos'
        },
        {
            key: RESOURCE_KEYS.FINANCE_TRANSACTIONS,
            singular: 'movimiento financiero',
            plural: 'movimientos financieros'
        },
        {
            key: RESOURCE_KEYS.FINANCE_RECURRING_RULES,
            singular: 'movimiento recurrente',
            plural: 'movimientos recurrentes'
        },
        {
            key: RESOURCE_KEYS.TRADING_EVENTS,
            singular: 'evento de Trading',
            plural: 'eventos de Trading'
        },
        {
            key: RESOURCE_KEYS.GYM_ROUTINE_EXERCISES,
            singular: 'ejercicio de rutina',
            plural: 'ejercicios de rutina'
        },
        {
            key: RESOURCE_KEYS.GYM_MEAL_TEMPLATES,
            singular: 'comida guardada',
            plural: 'comidas guardadas'
        },
        {
            key: RESOURCE_KEYS.GYM_SUPPLEMENTS,
            singular: 'registro de suplemento',
            plural: 'registros de suplementos'
        },
        {
            key: RESOURCE_KEYS.VEHICLE_ISSUES,
            singular: 'falla de vehículo',
            plural: 'fallas de vehículo'
        },
        {
            key: RESOURCE_KEYS.BLOOD_TEST_FILES,
            singular: 'adjunto de análisis',
            plural: 'adjuntos de análisis'
        }
    ];

    checks.forEach(({ key, singular, plural }) => {
        const limit = getResourceLimit(normalizedPolicy, key);
        const count = usage[key];
        if (limit !== null && count > limit) {
            throw new BackupValidationError(
                `La copia contiene ${count} ${count === 1 ? singular : plural}, pero esta cuenta admite hasta ${limit}. Reducí ese contenido antes de restaurarla.`
            );
        }
    });

    return usage;
}

export function applyBackupEntries(storage, entries) {
    if (
        !storage
        || typeof storage.getItem !== 'function'
        || typeof storage.setItem !== 'function'
        || typeof storage.removeItem !== 'function'
    ) {
        throw new TypeError('El almacenamiento indicado no es compatible.');
    }
    if (!Array.isArray(entries)) {
        throw new TypeError('Las entradas del backup no son válidas.');
    }

    const changes = entries
        .map(([key, value]) => {
            if (!SUPPORTED_KEY_SET.has(key)) {
                throw new BackupValidationError(`La clave "${key}" no puede restaurarse.`);
            }
            if (value !== null && typeof value !== 'string') {
                throw new BackupValidationError(`El valor preparado para "${key}" no es válido.`);
            }
            return {
                key,
                previousValue: storage.getItem(key),
                nextValue: value
            };
        })
        .filter(change => change.previousValue !== change.nextValue);

    try {
        changes.forEach(change => {
            if (change.nextValue === null) {
                storage.removeItem(change.key);
            } else {
                storage.setItem(change.key, change.nextValue);
            }
        });
    } catch (error) {
        let rollbackFailed = false;
        [...changes].reverse().forEach(change => {
            try {
                if (change.previousValue === null) {
                    storage.removeItem(change.key);
                } else {
                    storage.setItem(change.key, change.previousValue);
                }
            } catch {
                rollbackFailed = true;
            }
        });

        throw new BackupValidationError(
            rollbackFailed
                ? 'La restauración falló y no pudo revertirse por completo. No cierres LifeCycle y recuperá el backup anterior.'
                : 'La restauración no pudo completarse y los datos anteriores fueron recuperados.',
            { cause: error }
        );
    }

    return changes.map(change => change.key);
}
