require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const webpush = require('web-push');
const { createClient } = require('@supabase/supabase-js');
const { TRANSCRIPTIONS_ENABLED } = require('./product-features.mjs');
const sharedRules = require('./shared_rules.json');
const { isProjectDeliveryPending } = require('./project-status-utils.mjs');
const { getPauseAdjustedDate } = require('./pause-utils.mjs');
const { dueFacultyNotices } = require('./planning-utils.mjs');
const { appointmentNotificationCandidates, isAppointmentRetryRelevant } = require('./appointments-utils.mjs');
const { workNotificationCandidates, validateWork, isWorkRetryRelevant } = require('./work-utils.mjs');
const { normalizeRecurringSchedule: sharedReminderSchedule, matchesRecurringSchedule } = require('./recurring-reminder-utils.mjs');
const { chargingNotificationCandidates, isChargingRetryRelevant } = require('./charging-utils.mjs');
const { chargingHistoryPrefix } = require('./charging-notice-utils.mjs');
const {
    DEFAULT_PUSH_TTL_SECONDS,
    TIMED_NOTIFICATION_GRACE_MINUTES,
    assertServerManagedUserDataPatch,
    buildCustomTrackerNotification,
    buildRobotDirtyNotification,
    buildVehicleCatalogNotification,
    buildVehicleDocumentNotification,
    buildVehicleMaintenanceNotification,
    createPushDeliveryPolicy,
    createTimedNotificationWindow,
    ensureCustomTrackerAlertConfigs,
    ensureVehicleCatalogAlertConfigs,
    formatExpiryStatus,
    getCalendarDayDifference,
    getDuplicateSubscriptionRowIds,
    getLatestValidDate,
    getPendingVeryUrgentTasks,
    getStateReminderEntries,
    groupSubscriptionsByUser,
    isExpiredPushError,
    isIntervalReminderDue,
    isPushRetryRelevant,
    normalizeIntervalHours,
    parseJsonValue
} = require('./notification-utils');
const {
    extractBearerToken,
    isBlockedStaticPath,
    isValidPushSubscription,
    safeEqualStrings
} = require('./security-utils');
const {
    createInvitedUser,
    isInvitedRegistrationConfigured
} = require('./registration-utils');
const {
    attachPushDeliveryMetadata,
    createPushReceiptCredential,
    createPushTopic,
    endpointFingerprint,
    hashPushReceiptToken,
    isDuplicatePushDispatchError,
    isMissingPushManagementSchema,
    isMissingPushTelemetrySchema,
    normalizeDeviceMetadata,
    normalizeHistoryLimit,
    normalizeHistoryStatus,
    normalizeProviderStatus,
    normalizePushTelemetryEvent,
    parsePushPayload,
    preserveDeviceName,
    toPublicPushDevice
} = require('./push-management');
const {
    TRADING_ALERT_PREFIX,
    getDueTradingEventNotices,
    isMissingTradingPersistenceSchema,
    normalizeTradingEvents,
    tradingEventFromDatabaseRow
} = require('./trading-event-utils');
const { collectSupabaseRangePages } = require('./supabase-pagination-utils');
const { SchedulerDocumentCache } = require('./scheduler-document-cache');
const { SubscriptionRenewalWorker } = require('./subscription-renewal-worker');
const { normalizeSubscriptionRegistry, subscriptionNoticeDue, subscriptionAlertTimes, subscriptionClientActive } = require('./subscription-utils.mjs');
const {
    createFixedWindowRateLimiter,
    normalizeClientAddress
} = require('./rate-limit-utils');
const {
    OperationTimeoutError,
    createTimeoutFetch,
    normalizeApiRoute,
    runWithTimeout,
    throwIfAborted,
    waitForDelay
} = require('./operational-resilience');
const { TranscriptionWorker } = require('./transcription-worker');

// Búfer en memoria para depuración de logs en Render
const logBuffer = [];
const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;

function getArgentinaTimestamp() {
    try {
        return new Date().toLocaleString('es-AR', { 
            timeZone: 'America/Argentina/Buenos_Aires',
            hour12: false 
        });
    } catch (e) {
        return new Date().toISOString();
    }
}

function addToLogBuffer(type, args) {
    const timestamp = getArgentinaTimestamp();
    const msg = args.map(arg => {
        if (arg instanceof Error) return arg.stack || arg.message;
        if (typeof arg === 'object') {
            try { return JSON.stringify(arg); } catch (e) { return '[Object]'; }
        }
        return String(arg);
    }).join(' ');
    logBuffer.push(`[${timestamp}] [${type}] ${msg}`);
    if (logBuffer.length > 200) {
        logBuffer.shift();
    }
}

console.log = (...args) => {
    addToLogBuffer('INFO', args);
    originalLog.apply(console, args);
};
console.error = (...args) => {
    addToLogBuffer('ERROR', args);
    originalError.apply(console, args);
};
console.warn = (...args) => {
    addToLogBuffer('WARN', args);
    originalWarn.apply(console, args);
};


const app = express();
const configuredPort = Number.parseInt(process.env.PORT || '', 10);
const PORT = Number.isInteger(configuredPort)
    && configuredPort >= 0
    && configuredPort <= 65535
    ? configuredPort
    : 3000;
const notificationRuntimeState = {
    running: false,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastDurationMs: null,
    lastTrigger: null,
    consecutiveFailures: 0,
    lastTimeoutAt: null,
    timeoutCount: 0,
    skippedCycles: 0,
    lastSkippedAt: null,
    lastRetryCheckAt: null,
    lastRetryCount: 0,
    engines: {
        retry: null,
        recurring: null,
        configured: null
    }
};
const transientDeliveryState = {
    daily: new Map(),
    interval: new Map(),
    missingDevices: new Map()
};
let pushMetadataSchemaAvailable = null;
let notificationHistorySchemaAvailable = null;
let notificationTelemetrySchemaAvailable = null;
let tradingProjectionSchemaAvailable = null;
let tradingDispatchSchemaAvailable = null;
const reportedOptionalSchemaWarnings = new Set();
const PUSH_PROVIDER_TIMEOUT_MS = 12000;
const SUPABASE_REQUEST_TIMEOUT_MS = 15000;
const SCHEDULER_ENGINE_TIMEOUT_MS = 2 * 60 * 1000;
const PUSH_RETRY_ENGINE_TIMEOUT_MS = 45 * 1000;
const PUSH_RETRY_AFTER_MS = 5 * 60 * 1000;
const MAX_PUSH_RETRIES_PER_RUN = 10;
const PENDING_DELIVERY_RECOVERY_MS = 2 * 60 * 1000;
const PENDING_DELIVERY_RECOVERY_INTERVAL_MS = 60 * 1000;
const NOTIFICATION_HISTORY_RETENTION_DAYS = 90;
const NOTIFICATION_HISTORY_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_TRADING_NOTIFICATIONS_PER_RUN = 25;
const NATIVE_APP_ORIGINS = new Set([
    'https://lifecycle.local'
]);
let lastNotificationHistoryCleanupAt = 0;
let lastPendingDeliveryRecoveryAt = 0;

function setBoundedDeliveryState(map, key, value, maxEntries = 1000) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > maxEntries) {
        map.delete(map.keys().next().value);
    }
}

function wasSentForDate(userId, alertKey, dateStr) {
    return transientDeliveryState.daily.get(`${userId}:${alertKey}`) === dateStr;
}

function rememberSentForDate(userId, alertKey, dateStr) {
    setBoundedDeliveryState(
        transientDeliveryState.daily,
        `${userId}:${alertKey}`,
        dateStr
    );
}

function getLastIntervalDelivery(userId, reminderKey) {
    return transientDeliveryState.interval.get(`${userId}:${reminderKey}`) || null;
}

function rememberIntervalDelivery(userId, reminderKey, timestamp) {
    setBoundedDeliveryState(
        transientDeliveryState.interval,
        `${userId}:${reminderKey}`,
        timestamp,
        200
    );
}

function shouldRecordMissingDevices(userId, alertKey, dateStr) {
    const key = `${userId}:${alertKey}`;
    if (transientDeliveryState.missingDevices.get(key) === dateStr) return false;
    setBoundedDeliveryState(transientDeliveryState.missingDevices, key, dateStr, 1000);
    return true;
}

function withAbortSignal(query, signal) {
    return signal && typeof query?.abortSignal === 'function'
        ? query.abortSignal(signal)
        : query;
}

// Configurar Web Push VAPID de forma segura (sin hardcodear en Git)
let publicKey = process.env.VAPID_PUBLIC_KEY;
let privateKey = process.env.VAPID_PRIVATE_KEY;

if (!publicKey || !privateKey) {
    const keysPath = path.join(__dirname, 'vapid-keys.json');
    if (fs.existsSync(keysPath)) {
        try {
            const fileData = JSON.parse(fs.readFileSync(keysPath, 'utf8'));
            publicKey = fileData.publicKey;
            privateKey = fileData.privateKey;
        } catch (err) {
            console.error("Error reading vapid-keys.json:", err);
        }
    }
    
    if (!publicKey || !privateKey) {
        console.log("Generating new VAPID keys for local development...");
        const newKeys = webpush.generateVAPIDKeys();
        publicKey = newKeys.publicKey;
        privateKey = newKeys.privateKey;
        try {
            fs.writeFileSync(keysPath, JSON.stringify(newKeys, null, 2), 'utf8');
            console.log("VAPID keys saved to vapid-keys.json (ignored by git).");
        } catch (err) {
            console.error("Error writing vapid-keys.json:", err);
        }
    }
}

webpush.setVapidDetails(
    'mailto:contacto@fabriziococca.com',
    publicKey,
    privateKey
);

// Inicializar Supabase Client (bypasea RLS usando Service Role si está disponible)
const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '';
const supabase = supabaseUrl
    ? createClient(supabaseUrl, supabaseKey, {
        global: {
            fetch: createTimeoutFetch(fetch, SUPABASE_REQUEST_TIMEOUT_MS)
        },
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    })
    : null;
const hasSupabaseServiceRole = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
const schedulerDocuments = new SchedulerDocumentCache(supabase);
const subscriptionRenewals = new SubscriptionRenewalWorker(supabase);
const registrationAccessCodeHash = process.env.REGISTRATION_ACCESS_CODE_SHA256 || '';
const registrationEnabled = isInvitedRegistrationConfigured({
    authAdmin: hasSupabaseServiceRole ? supabase?.auth?.admin : null,
    accessCodeHash: registrationAccessCodeHash
});
const transcriptionWorker = new TranscriptionWorker({
    enabled: TRANSCRIPTIONS_ENABLED,
    supabase: hasSupabaseServiceRole ? supabase : null
});

if (!supabase) {
    console.warn("⚠️ Advertencia: SUPABASE_URL no está configurada. Supabase no estará disponible en el backend.");
} else if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.warn("⚠️ Advertencia: SUPABASE_SERVICE_ROLE_KEY no está configurada en Render. Las políticas RLS bloquearán las notificaciones en segundo plano.");
}

const ALERT_DEFINITION_KEYS = [
    'esponja_africana', 'toalla_mano', 'toalla_cuerpo', 'sabanas', 'funda_almohada',
    'alfombra_bano', 'cepillo_dientes', 'dentista', 'compu_limpieza_int',
    'compu_pasta_termica', 'botella_vidrio', 'pelo', 'barba', 'axilas',
    'hoja_gillette', 'pecho_panza', 'brazos', 'piernas', 'intimas', 'unas_manos',
    'unas_pies', 'lenses_droplets', 'lenses_case', 'lenses_solution',
    'lenses_replace', 'glasses_cloth_wash', 'glasses_cloth_replace', 'vehicle_oil',
    'vehicle_align', 'vehicle_rot', 'vehicle_replace', 'vehicle_issues_check',
    'vehicle_docs_check', 'vehicle_fluids_check', 'vitamina_d', 'robot', 'workana', 'projects_check',
    'tareas_urgentes_check', 'very_urgent_tasks'
];

const RECURRING_REMINDERS_FIELD = '__recurring_reminders';
const DEFAULT_RECURRING_REMINDERS = [
    {
        id: 'laundry',
        name: 'Recordatorio Lavar Ropa (Lavarropas)',
        title: '🧺 Lavarropas',
        body: '¡No te olvides de poner a lavar la ropa en el lavarropas hoy!',
        defaultTime: '10:00',
        defaultDays: [1, 2, 3, 4, 5, 6, 0]
    },
    {
        id: 'creatine',
        name: 'Creatina',
        title: '💪 Creatina',
        body: '¡No te olvides de tomar la creatina de hoy!',
        defaultTime: '23:00',
        defaultDays: [1, 2, 3, 4, 5, 6, 0]
    },
    {
        id: 'salmon',
        name: 'Salmón & Omega 3',
        title: '🐟 Salmón & Omega 3',
        body: 'Recordá sacar el salmón para mañana lunes para comer Omega 3.',
        defaultTime: '17:00',
        defaultDays: [0]
    },
    {
        id: 'neck',
        name: 'Entrenamiento de Cuello',
        title: '💪 Entrenamiento de Cuello',
        body: 'Recordá entrenar el cuello hoy (1 vez por semana).',
        defaultTime: '23:30',
        defaultDays: [5, 6]
    },
    {
        id: 'weigh_in',
        name: 'Recordatorio para Pesarme',
        title: '⚖️ Control de Peso',
        body: '¡Buen día! No te olvides de pesarte hoy antes de desayunar.',
        defaultTime: '08:00',
        defaultDays: [1, 2, 3, 4, 5, 6, 0]
    },
    {
        id: 'trading',
        name: 'Revisión Trading & Mercado',
        title: '📈 Trading & Mercado',
        body: 'Recordá revisar el mercado y tus posiciones de trading de hoy.',
        defaultTime: '10:00',
        defaultDays: [1, 2, 3, 4, 5]
    }
];

const RECURRING_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,95}$/;
const RECURRING_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;
function normalizeRecurringSchedule(value, fallback = null) {
    return sharedReminderSchedule(value, fallback);
}

function recurringScheduleMatchesCandidate(value, candidate) {
    return matchesRecurringSchedule(value, candidate);
}

function cleanRecurringText(value, maxLength, fallback = '') {
    const cleaned = String(value ?? '').replace(/\s+/g, ' ').trim();
    return (cleaned || fallback).slice(0, maxLength);
}

function ensureRecurringReminderConfigs(alertsConfig, oldReminders = {}) {
    const storedRegistry = alertsConfig?.[RECURRING_REMINDERS_FIELD];
    const hasStoredRegistry = storedRegistry
        && typeof storedRegistry === 'object'
        && !Array.isArray(storedRegistry)
        && Array.isArray(storedRegistry.reminders);
    const candidates = hasStoredRegistry
        ? storedRegistry.reminders
        : DEFAULT_RECURRING_REMINDERS;
    const definitions = new Map();

    // Technical parser ceiling; account quotas are enforced before user_data
    // is persisted so the owner tier is not silently reduced to a friend cap.
    candidates.slice(0, 10_000).forEach(candidate => {
        const id = cleanRecurringText(candidate?.id, 96).toLowerCase();
        if (!RECURRING_ID_PATTERN.test(id) || definitions.has(id)) return;
        const defaultSchedule = normalizeRecurringSchedule(
            candidate?.defaultSchedule || (
                Array.isArray(candidate?.defaultDays)
                    ? { type: 'weekly', days: candidate.defaultDays }
                    : null
            )
        );
        const definition = {
            id,
            name: cleanRecurringText(candidate?.name, 90, 'Recordatorio'),
            workspace: candidate?.workspace === 'work' || candidate?.category === 'trabajo' ? 'work' : 'personal',
            title: cleanRecurringText(candidate?.title, 100, candidate?.name || '⏰ Recordatorio'),
            body: cleanRecurringText(candidate?.body, 240, 'Tenés un recordatorio pendiente.'),
            defaultTime: RECURRING_TIME_PATTERN.test(candidate?.defaultTime || '')
                ? candidate.defaultTime
                : '09:00',
            defaultSchedule,
            defaultDays: defaultSchedule.type === 'weekly' ? [...defaultSchedule.days] : []
        };
        definitions.set(id, definition);

        const current = alertsConfig[id] && typeof alertsConfig[id] === 'object'
            ? alertsConfig[id]
            : {};
        const legacy = oldReminders?.[id] || {};
        const schedule = normalizeRecurringSchedule(
            current.schedule || (
                Array.isArray(current.days) ? { type: 'weekly', days: current.days } : null
            ),
            legacy.schedule || (
                Array.isArray(legacy.days)
                    ? { type: 'weekly', days: legacy.days }
                    : definition.defaultSchedule
            )
        );
        const timeCandidates = Array.isArray(current.times)
            ? current.times
            : (Array.isArray(legacy.times) ? legacy.times : [
                RECURRING_TIME_PATTERN.test(current.time || '')
                    ? current.time
                    : (RECURRING_TIME_PATTERN.test(legacy.time || '')
                        ? legacy.time
                        : definition.defaultTime)
            ]);
        const times = [...new Set(timeCandidates
            .filter(time => RECURRING_TIME_PATTERN.test(time)))]
            .sort()
            .slice(0, 6);
        if (times.length === 0) times.push(definition.defaultTime);
        alertsConfig[id] = {
            paused: current.paused === true,
            enabled: current.enabled ?? legacy.enabled ?? true,
            time: times[0],
            times,
            schedule,
            days: schedule.type === 'weekly' ? [...schedule.days] : []
        };
    });

    alertsConfig[RECURRING_REMINDERS_FIELD] = {
        version: 2,
        reminders: [...definitions.values()]
    };
    return definitions;
}

const MORNING_ALERT_KEYS = new Set([
    'projects_check',
    'vehicle_issues_check',
    'vehicle_docs_check',
    'vehicle_fluids_check',
    'tareas_urgentes_check'
]);

function getDefaultAlertConfig(key, oldReminders = {}) {
    if (key === 'robot') {
        return { enabled: true, time: '23:00', days: [], interval_hours: 6 };
    }
    if (key === 'very_urgent_tasks') {
        return { enabled: true, time: '09:00', days: [], interval_hours: 4 };
    }
    return {
        enabled: true,
        time: MORNING_ALERT_KEYS.has(key) ? '09:00' : '23:00',
        days: []
    };
}

function ensureAlertConfigs(alertsConfig, oldReminders = {}) {
    let changed = false;

    ALERT_DEFINITION_KEYS.forEach(key => {
        const defaults = getDefaultAlertConfig(key, oldReminders);
        if (!alertsConfig[key]) {
            alertsConfig[key] = defaults;
            changed = true;
            return;
        }

        Object.entries(defaults).forEach(([field, defaultValue]) => {
            if (alertsConfig[key][field] === undefined) {
                alertsConfig[key][field] = defaultValue;
                changed = true;
            }
        });

        if (!Array.isArray(alertsConfig[key].days)) {
            alertsConfig[key].days = defaults.days;
            changed = true;
        }
        const timeCandidates = Array.isArray(alertsConfig[key].times)
            ? alertsConfig[key].times
            : [alertsConfig[key].time];
        const times = [...new Set(timeCandidates
            .filter(time => RECURRING_TIME_PATTERN.test(time)))]
            .sort()
            .slice(0, 6);
        if (times.length === 0) times.push(defaults.time);
        if (
            alertsConfig[key].time !== times[0]
            || JSON.stringify(alertsConfig[key].times) !== JSON.stringify(times)
        ) {
            alertsConfig[key].time = times[0];
            alertsConfig[key].times = times;
            changed = true;
        }
    });

    return changed;
}

function getSubscriptionRegistry(userData = {}) {
    const direct = parseJsonValue(userData.lifecycle_subscriptions, null);
    if (Array.isArray(direct?.subscriptions)) return direct;
    const legacy = parseJsonValue(userData.projectPulseSubscription, {});
    const embedded = legacy?._subscriptionsRegistry;
    return Array.isArray(embedded?.subscriptions)
        ? embedded
        : { version: 2, subscriptions: [] };
}

function ensureSubscriptionAlertConfigs(alertsConfig, registry, clients = [], today = new Date().toLocaleDateString('en-CA',{timeZone:'America/Argentina/Buenos_Aires'})) {
    const subscriptions = Array.isArray(registry?.subscriptions)
        ? registry.subscriptions.slice(0, 500)
        : [];
    const hasMigratedWorkana = subscriptions.some(subscription => (
        subscription?.id === 'sub_workana_plan'
        || String(subscription?.name || '').toLowerCase().includes('workana')
    ));
    if (hasMigratedWorkana) delete alertsConfig.workana;
    subscriptions.forEach(subscription => {
        const id = String(subscription?.id || '');
        if (!/^sub_[a-z0-9][a-z0-9_-]{2,95}$/.test(id)) return;
        const diff = Math.round((Date.parse(subscription.nextRenewalDate+'T12:00:00Z')-Date.parse(today+'T12:00:00Z'))/86400000);
        const rawTimes = subscriptionAlertTimes(subscription,diff);
        const times = [...new Set(rawTimes
            .filter(time => RECURRING_TIME_PATTERN.test(time)))]
            .sort()
            .slice(0, 6);
        if (times.length === 0) times.push('09:00');
        alertsConfig[`sub_${id}`] = {
            enabled: subscription.status === 'active' && subscription.alert?.enabled !== false && subscriptionClientActive(subscription,clients),
            time: times[0],
            times,
            days: [],
            subscriptionId: id
        };
    });
}

async function loadSubscriptionClients(rows, signal) {
    const owners=rows.filter(row=>normalizeSubscriptionRegistry(row.data?.lifecycle_subscriptions).subscriptions.some(s=>s.clientId)).map(row=>row.user_id);
    const map=new Map();if(!owners.length)return map;
    const {data,error}=await withAbortSignal(supabase.from('work_clients').select('user_id,id,archived:record->archived').in('user_id',owners),signal);
    if(error)throw new Error('No se pudieron verificar clientes de Suscripciones.');
    for(const c of data||[]){if(!map.has(c.user_id))map.set(c.user_id,[]);map.get(c.user_id).push({id:c.id,archived:c.archived===true});}
    return map;
}

async function mergeServerUserDataKeys(userId, updates) {
    if (!supabase) {
        throw new Error('Supabase no está disponible.');
    }
    if (!userId) throw new TypeError('El identificador de usuario es obligatorio.');
    assertServerManagedUserDataPatch(updates);

    const { error } = await supabase.rpc('merge_server_user_data_keys', {
        p_user_id: userId,
        p_updates: updates
    });

    if (error) throw error;
}

async function deleteSubscriptionRows(rowIds, reason) {
    const uniqueIds = [...new Set((rowIds || []).filter(Boolean))];
    if (!supabase || uniqueIds.length === 0) return 0;

    const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .in('id', uniqueIds);

    if (error) {
        console.error(`[Push] No se pudieron eliminar ${uniqueIds.length} suscripciones (${reason}):`, error.message);
        return 0;
    }

    console.log(`[Push] Se eliminaron ${uniqueIds.length} suscripciones (${reason}).`);
    return uniqueIds.length;
}

async function cleanupDuplicateSubscriptions(subscriptionGroups) {
    const duplicateIds = getDuplicateSubscriptionRowIds(subscriptionGroups);
    return deleteSubscriptionRows(duplicateIds, 'duplicadas');
}

function reportOptionalSchemaWarning(key, message) {
    if (reportedOptionalSchemaWarnings.has(key)) return;
    reportedOptionalSchemaWarnings.add(key);
    console.warn(message);
}

async function loadTradingEventProjection(signal = null) {
    if (!supabase || tradingProjectionSchemaAvailable === false) return null;

    const projectionColumns = [
        'user_id',
        'id',
        'company',
        'ticker',
        'name',
        'scheduled_at',
        'notes',
        'source_url',
        'notice_days',
        'notice_times',
        'status',
        'created_at',
        'updated_at'
    ].join(',');
    const { data, error } = await collectSupabaseRangePages(
        ({ from, to }) => withAbortSignal(
            supabase
                .from('trading_events')
                .select(projectionColumns)
                .eq('status', 'active')
                .order('user_id', { ascending: true })
                .order('id', { ascending: true })
                .range(from, to),
            signal
        ),
        { pageSize: 500 }
    );

    if (error) {
        if (isMissingTradingPersistenceSchema(error)) {
            tradingProjectionSchemaAvailable = false;
            reportOptionalSchemaWarning(
                'trading-projection',
                '[Trading] La proyección relacional todavía no está aplicada; se usa el JSON compatible.'
            );
        } else {
            console.error('[Trading] No se pudo leer la proyección relacional:', error.message);
        }
        return null;
    }

    tradingProjectionSchemaAvailable = true;
    const byUser = new Map();
    (data || []).forEach(row => {
        const event = tradingEventFromDatabaseRow(row);
        const userId = String(row?.user_id || '');
        if (!event || !userId) return;
        if (!byUser.has(userId)) byUser.set(userId, []);
        byUser.get(userId).push(event);
    });
    return byUser;
}

async function claimTradingNotificationDispatch({ userId, notice, forceAll }) {
    if (forceAll) return true;
    if (!supabase || tradingDispatchSchemaAvailable === false) return false;

    const { data, error } = await supabase.rpc('claim_trading_notification_dispatch', {
        p_user_id: userId,
        p_alert_key: notice.alertKey,
        p_event_id: notice.event.id,
        p_scheduled_at: notice.event.scheduledAt,
        p_notice_days: notice.noticeDays
    });

    if (error) {
        if (isMissingTradingPersistenceSchema(error)) {
            tradingDispatchSchemaAvailable = false;
            reportOptionalSchemaWarning(
                'trading-dispatch',
                '[Trading] No se envían avisos mientras la reserva persistente no esté disponible.'
            );
        } else {
            console.error('[Trading] No se pudo reservar el aviso persistente:', error.message);
        }
        return false;
    }

    tradingDispatchSchemaAvailable = true;
    return data === true;
}

async function completeTradingNotificationDispatch({
    userId,
    notice,
    status,
    errorMessage = null,
    forceAll
}) {
    if (forceAll || !supabase || tradingDispatchSchemaAvailable === false) return;

    const { error } = await supabase.rpc('complete_trading_notification_dispatch', {
        p_user_id: userId,
        p_alert_key: notice.alertKey,
        p_status: status,
        p_error: errorMessage
    });

    if (!error) {
        tradingDispatchSchemaAvailable = true;
        return;
    }
    if (isMissingTradingPersistenceSchema(error)) {
        tradingDispatchSchemaAvailable = false;
        reportOptionalSchemaWarning(
            'trading-dispatch',
            '[Trading] La idempotencia persistente todavía no está aplicada; continúa activa la protección compatible.'
        );
        return;
    }
    console.error('[Trading] No se pudo cerrar el aviso persistente:', error.message);
}

async function updatePushDeviceDeliveryState(rowIds, status, attemptedAt) {
    if (!supabase || pushMetadataSchemaAvailable === false) return;
    const uniqueIds = [...new Set((rowIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) return;

    if (status === 'accepted') {
        const { error } = await supabase
            .from('push_subscriptions')
            .update({
                last_success_at: attemptedAt,
                last_seen_at: attemptedAt,
                consecutive_failures: 0
            })
            .in('id', uniqueIds);

        if (!error) {
            pushMetadataSchemaAvailable = true;
            return;
        }
        if (isMissingPushManagementSchema(error)) {
            pushMetadataSchemaAvailable = false;
            reportOptionalSchemaWarning(
                'push-metadata',
                '[Push] La migración de administración de dispositivos todavía no está aplicada; los envíos continúan sin métricas por dispositivo.'
            );
            return;
        }
        console.error('[Push] No se pudo actualizar el estado del dispositivo:', error.message);
        return;
    }

    const current = await supabase
        .from('push_subscriptions')
        .select('id, consecutive_failures')
        .in('id', uniqueIds);
    if (current.error) {
        if (isMissingPushManagementSchema(current.error)) {
            pushMetadataSchemaAvailable = false;
            reportOptionalSchemaWarning(
                'push-metadata',
                '[Push] La migración de administración de dispositivos todavía no está aplicada; los envíos continúan sin métricas por dispositivo.'
            );
            return;
        }
        console.error('[Push] No se pudo leer el estado del dispositivo:', current.error.message);
        return;
    }

    const results = await Promise.all((current.data || []).map(row => (
        supabase
            .from('push_subscriptions')
            .update({
                last_failure_at: attemptedAt,
                consecutive_failures: Math.max(
                    0,
                    Number.parseInt(row.consecutive_failures, 10) || 0
                ) + 1
            })
            .eq('id', row.id)
    )));
    const error = results.find(result => result.error)?.error || null;

    if (!error) {
        pushMetadataSchemaAvailable = true;
        return;
    }
    if (isMissingPushManagementSchema(error)) {
        pushMetadataSchemaAvailable = false;
        reportOptionalSchemaWarning(
            'push-metadata',
            '[Push] La migración de administración de dispositivos todavía no está aplicada; los envíos continúan sin métricas por dispositivo.'
        );
        return;
    }
    console.error('[Push] No se pudo actualizar el estado del dispositivo:', error.message);
}

async function recordPushDelivery({
    userId,
    alertKey,
    context,
    payload,
    subscriptionItem,
    status,
    providerStatus = null,
    errorMessage = null,
    attemptedAt,
    scheduledAt = null,
    expiresAt = null
}) {
    if (!supabase || notificationHistorySchemaAvailable === false) return;
    const parsedPayload = parsePushPayload(payload);
    const baseRow = {
        user_id: userId,
        alert_key: String(alertKey || context || 'notification').slice(0, 160),
        context: String(context || '').slice(0, 240) || null,
        title: parsedPayload.title || null,
        body: parsedPayload.body || null,
        subscription_row_id: subscriptionItem?.activeRowId
            ? String(subscriptionItem.activeRowId)
            : null,
        endpoint_fingerprint: endpointFingerprint(subscriptionItem?.subscription?.endpoint) || null,
        device_name: String(subscriptionItem?.deviceName || '').slice(0, 80) || null,
        status,
        provider_status: normalizeProviderStatus(providerStatus),
        error_message: String(errorMessage || '').slice(0, 500) || null,
        attempted_at: attemptedAt
    };
    if (!baseRow.endpoint_fingerprint && status !== 'no_devices') return;

    const extendedRow = notificationTelemetrySchemaAvailable === false
        ? baseRow
        : {
            ...baseRow,
            scheduled_at: scheduledAt,
            expires_at: expiresAt
        };
    let { error } = await supabase
        .from('notification_delivery_log')
        .insert(extendedRow);
    if (
        error
        && extendedRow !== baseRow
        && isMissingPushTelemetrySchema(error)
    ) {
        notificationTelemetrySchemaAvailable = false;
        ({ error } = await supabase
            .from('notification_delivery_log')
            .insert(baseRow));
    }
    if (!error) {
        notificationHistorySchemaAvailable = true;
        if (extendedRow !== baseRow) {
            notificationTelemetrySchemaAvailable = true;
        }
        return;
    }
    if (isMissingPushManagementSchema(error)) {
        notificationHistorySchemaAvailable = false;
        reportOptionalSchemaWarning(
            'notification-history',
            '[Push] La tabla de historial todavía no existe; los avisos se siguen enviando, pero aún no se registran en el historial.'
        );
        return;
    }
    console.error('[Push] No se pudo guardar el historial de envío:', error.message);
}

async function preparePushDelivery({
    userId,
    alertKey,
    context,
    payload,
    subscriptionItem,
    attemptedAt,
    scheduledAt,
    expiresAt
}) {
    if (
        !supabase
        || notificationHistorySchemaAvailable === false
        || notificationTelemetrySchemaAvailable === false
    ) {
        return null;
    }

    const parsedPayload = parsePushPayload(payload);
    const credential = createPushReceiptCredential();
    const row = {
        user_id: userId,
        alert_key: String(alertKey || context || 'notification').slice(0, 160),
        context: String(context || '').slice(0, 240) || null,
        title: parsedPayload.title || null,
        body: parsedPayload.body || null,
        subscription_row_id: subscriptionItem?.activeRowId
            ? String(subscriptionItem.activeRowId)
            : null,
        endpoint_fingerprint: endpointFingerprint(subscriptionItem?.subscription?.endpoint) || null,
        device_name: String(subscriptionItem?.deviceName || '').slice(0, 80) || null,
        status: 'pending',
        provider_status: null,
        error_message: null,
        attempted_at: attemptedAt,
        scheduled_at: scheduledAt,
        expires_at: expiresAt,
        receipt_token_hash: credential.tokenHash
    };
    if (!row.endpoint_fingerprint) return null;

    const { data, error } = await supabase
        .from('notification_delivery_log')
        .insert(row)
        .select('id')
        .single();
    if (!error && data?.id) {
        notificationHistorySchemaAvailable = true;
        notificationTelemetrySchemaAvailable = true;
        return {
            id: String(data.id),
            receiptToken: credential.token
        };
    }
    if (isDuplicatePushDispatchError(error)) {
        const existing = await supabase
            .from('notification_delivery_log')
            .select('id, status')
            .eq('user_id', userId)
            .eq('alert_key', row.alert_key)
            .eq('scheduled_at', scheduledAt)
            .eq('endpoint_fingerprint', row.endpoint_fingerprint)
            .in('status', ['pending', 'accepted'])
            .order('attempted_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (existing.error) {
            console.error('[Push] No se pudo comprobar el envío ya reservado:', existing.error.message);
        }
        return {
            id: existing.data?.id ? String(existing.data.id) : null,
            duplicate: true,
            status: existing.data?.status || 'pending'
        };
    }
    if (isMissingPushTelemetrySchema(error)) {
        notificationTelemetrySchemaAvailable = false;
        reportOptionalSchemaWarning(
            'push-telemetry',
            '[Push] La ampliación de telemetría todavía no está aplicada; los envíos continúan con historial básico.'
        );
        return null;
    }
    if (isMissingPushManagementSchema(error)) {
        notificationHistorySchemaAvailable = false;
        return null;
    }
    console.error('[Push] No se pudo preparar la telemetría del envío:', error?.message || error);
    return null;
}

async function finalizePushDelivery({
    delivery,
    status,
    providerStatus = null,
    errorMessage = null
}) {
    if (!supabase || !delivery?.id) return;
    const { error } = await supabase
        .from('notification_delivery_log')
        .update({
            status,
            provider_status: normalizeProviderStatus(providerStatus),
            error_message: String(errorMessage || '').slice(0, 500) || null
        })
        .eq('id', delivery.id)
        .eq('status', 'pending');
    if (error) {
        console.error(`[Push] No se pudo cerrar el historial del envío ${delivery.id}:`, error.message);
    }
}

async function recoverStalePendingDeliveries(now = Date.now()) {
    if (!supabase || notificationTelemetrySchemaAvailable === false) return 0;
    if (now - lastPendingDeliveryRecoveryAt < PENDING_DELIVERY_RECOVERY_INTERVAL_MS) {
        return 0;
    }
    lastPendingDeliveryRecoveryAt = now;
    const cutoff = new Date(now - PENDING_DELIVERY_RECOVERY_MS).toISOString();
    const { data, error } = await supabase
        .from('notification_delivery_log')
        .update({
            status: 'unknown',
            error_message: 'El proceso se interrumpió antes de confirmar la respuesta del proveedor.'
        })
        .eq('status', 'pending')
        .lt('attempted_at', cutoff)
        .select('id');
    if (!error) {
        notificationTelemetrySchemaAvailable = true;
        const recovered = data?.length || 0;
        if (recovered > 0) {
            console.warn(`[Push] ${recovered} envío(s) pendientes quedaron con resultado desconocido tras una interrupción.`);
        }
        return recovered;
    }
    if (isMissingPushTelemetrySchema(error)) {
        notificationTelemetrySchemaAvailable = false;
        return 0;
    }
    lastPendingDeliveryRecoveryAt = 0;
    console.error('[Push] No se pudieron recuperar envíos pendientes:', error.message);
    return 0;
}

async function cleanupNotificationHistory(now = Date.now()) {
    if (!supabase || notificationHistorySchemaAvailable === false) return 0;
    if (now - lastNotificationHistoryCleanupAt < NOTIFICATION_HISTORY_CLEANUP_INTERVAL_MS) {
        return 0;
    }
    lastNotificationHistoryCleanupAt = now;
    const cutoff = new Date(
        now - (NOTIFICATION_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000)
    ).toISOString();
    const { data, error } = await supabase
        .from('notification_delivery_log')
        .delete()
        .lt('attempted_at', cutoff)
        .select('id');
    if (!error) {
        notificationHistorySchemaAvailable = true;
        const removed = data?.length || 0;
        if (removed > 0) {
            console.log(`[Push] Se eliminaron ${removed} eventos de historial con más de ${NOTIFICATION_HISTORY_RETENTION_DAYS} días.`);
        }
        return removed;
    }
    if (isMissingPushManagementSchema(error)) {
        notificationHistorySchemaAvailable = false;
        return 0;
    }
    lastNotificationHistoryCleanupAt = 0;
    console.error('[Push] No se pudo aplicar la retención del historial:', error.message);
    return 0;
}

async function retryUndeliveredPushes(now = Date.now(), { signal = null } = {}) {
    const summary = {
        eligible: 0,
        claimed: 0,
        accepted: 0,
        failed: 0,
        expired: 0,
        missingSubscription: 0,
        noLongerRelevant: 0
    };
    notificationRuntimeState.lastRetryCheckAt = new Date(now).toISOString();
    notificationRuntimeState.lastRetryCount = 0;

    if (!supabase || notificationTelemetrySchemaAvailable === false) return summary;
    throwIfAborted(signal);

    const retryCutoff = new Date(now - PUSH_RETRY_AFTER_MS).toISOString();
    const freshnessCutoff = new Date(now).toISOString();
    const candidateResult = await withAbortSignal(
        supabase
            .from('notification_delivery_log')
            .select([
                'id',
                'user_id',
                'alert_key',
                'context',
                'title',
                'body',
                'subscription_row_id',
                'endpoint_fingerprint',
                'scheduled_at',
                'expires_at'
            ].join(','))
            .eq('attempt_no', 1)
            .eq('status', 'accepted')
            .is('received_at', null)
            .is('displayed_at', null)
            .is('discarded_at', null)
            .lte('attempted_at', retryCutoff)
            .gt('expires_at', freshnessCutoff)
            .order('attempted_at', { ascending: true })
            .limit(MAX_PUSH_RETRIES_PER_RUN),
        signal
    );

    if (candidateResult.error) {
        if (isMissingPushTelemetrySchema(candidateResult.error)) {
            notificationTelemetrySchemaAvailable = false;
            reportOptionalSchemaWarning(
                'push-retry',
                '[Push Retry] La migración de reintento seguro todavía no está aplicada; los envíos originales continúan sin reintento.'
            );
            return summary;
        }
        throw new Error(`No se pudieron consultar los reintentos Push: ${candidateResult.error.message}`);
    }

    notificationTelemetrySchemaAvailable = true;
    const candidates = candidateResult.data || [];
    summary.eligible = candidates.length;
    if (candidates.length === 0) return summary;

    const userIds = [...new Set(candidates.map(row => row.user_id).filter(Boolean))];
    const subscriptionResult = await withAbortSignal(
        supabase
            .from('push_subscriptions')
            .select('id,user_id,subscription,device_name,created_at')
            .in('user_id', userIds),
        signal
    );
    if (subscriptionResult.error) {
        throw new Error(`No se pudieron cargar las suscripciones para reintentos Push: ${subscriptionResult.error.message}`);
    }
    const subscriptionsByUser = groupSubscriptionsByUser(subscriptionResult.data || []);
    const currentDocuments = await schedulerDocuments.load({ signal });
    const retryClients=await loadSubscriptionClients(currentDocuments,signal);
    const documentsByUser = new Map(currentDocuments.map(row => [row.user_id, {...row.data,_subscriptionClients:retryClients.get(row.user_id)||[]}]));
    const workRetries = candidates.some(c=>String(c.alert_key).startsWith('work:'))
        ? await loadWorkNotificationStates(new Date(now),signal) : [];
    const workRetryStates = new Map(workRetries.map(row=>[row.user_id,row.state]));

    for (const candidate of candidates) {
        throwIfAborted(signal);
        const relevant = String(candidate.alert_key).startsWith('appointment:')
            ? documentsByUser.has(candidate.user_id) && isAppointmentRetryRelevant(documentsByUser.get(candidate.user_id).lifecycle_appointments,candidate,new Date(now))
            : String(candidate.alert_key).startsWith('charging:')
            ? documentsByUser.has(candidate.user_id) && isChargingRetryRelevant(documentsByUser.get(candidate.user_id).lifecycle_charging,candidate,new Date(now))
            : String(candidate.alert_key).startsWith('work:')
            ? workRetryStates.has(candidate.user_id) && isWorkRetryRelevant(workRetryStates.get(candidate.user_id),candidate,new Date(now))
            : documentsByUser.has(candidate.user_id) && isPushRetryRelevant(candidate.alert_key, documentsByUser.get(candidate.user_id));
        if (!relevant) {
            summary.noLongerRelevant++;
            continue;
        }
        const userSubscriptions = subscriptionsByUser[candidate.user_id] || [];
        const subscriptionItem = userSubscriptions.find(item => (
            endpointFingerprint(item.subscription?.endpoint) === candidate.endpoint_fingerprint
        ));
        if (!subscriptionItem) {
            summary.missingSubscription++;
            continue;
        }

        const credential = createPushReceiptCredential();
        const claimResult = await withAbortSignal(
            supabase.rpc('claim_notification_delivery_retry', {
                p_delivery_id: candidate.id,
                p_receipt_token_hash: credential.tokenHash
            }),
            signal
        );
        if (claimResult.error) {
            if (isMissingPushTelemetrySchema(claimResult.error)) {
                notificationTelemetrySchemaAvailable = false;
                reportOptionalSchemaWarning(
                    'push-retry',
                    '[Push Retry] La migración de reintento seguro todavía no está aplicada; los envíos originales continúan sin reintento.'
                );
                break;
            }
            throw new Error(`No se pudo reservar un reintento Push: ${claimResult.error.message}`);
        }

        const retryId = claimResult.data ? String(claimResult.data) : '';
        if (!/^\d+$/.test(retryId)) continue;
        summary.claimed++;

        const attemptedAt = new Date().toISOString();
        const policy = createPushDeliveryPolicy({
            scheduledAt: candidate.scheduled_at,
            expiresAt: candidate.expires_at,
            now: attemptedAt,
            urgency: 'high'
        });
        const delivery = { id: retryId };
        if (!policy || policy.expired) {
            summary.expired++;
            await finalizePushDelivery({
                delivery,
                status: 'expired',
                errorMessage: 'La ventana de entrega venció antes de contactar al proveedor en el reintento.'
            });
            continue;
        }

        const topic = createPushTopic(candidate.alert_key, candidate.scheduled_at);
        const payload = attachPushDeliveryMetadata(JSON.stringify({
            title: candidate.title || 'LifeCycle',
            body: candidate.body || 'Tenés una notificación pendiente.',
            url: '/'
        }), {
            id: retryId,
            receiptToken: credential.token,
            scheduledAt: policy.scheduledAt,
            expiresAt: policy.expiresAt,
            notificationTag: topic ? `lifecycle-${topic}` : ''
        });

        try {
            await webpush.sendNotification(subscriptionItem.subscription, payload, {
                timeout: PUSH_PROVIDER_TIMEOUT_MS,
                TTL: policy.TTL,
                urgency: policy.urgency,
                ...(topic ? { topic } : {})
            });
            summary.accepted++;
            await Promise.all([
                updatePushDeviceDeliveryState(subscriptionItem.rowIds, 'accepted', attemptedAt),
                finalizePushDelivery({ delivery, status: 'accepted' })
            ]);
        } catch (error) {
            summary.failed++;
            const statusCode = error?.statusCode || error?.status || 'sin estado';
            const expiredEndpoint = isExpiredPushError(error);
            await Promise.all([
                updatePushDeviceDeliveryState(subscriptionItem.rowIds, 'failed', attemptedAt),
                finalizePushDelivery({
                    delivery,
                    status: expiredEndpoint ? 'expired' : 'failed',
                    providerStatus: statusCode,
                    errorMessage: error?.message || String(error)
                })
            ]);
            if (expiredEndpoint) {
                await deleteSubscriptionRows(
                    subscriptionItem.rowIds,
                    `endpoint vencido durante reintento HTTP ${statusCode}`
                );
            }
        }
    }

    notificationRuntimeState.lastRetryCount = summary.accepted;
    console.log(`[Push Retry] ${summary.eligible} elegibles, ${summary.claimed} reservados, ${summary.accepted} aceptados por proveedor, ${summary.failed} fallidos, ${summary.expired} vencidos y ${summary.missingSubscription} sin suscripción vigente.`);
    return summary;
}

async function sendPushToSubscriptions({
    userId,
    subscriptions,
    payload,
    context,
    alertKey = context,
    delayMs = 0,
    scheduledAt = null,
    expiresAt = null,
    ttlSeconds = DEFAULT_PUSH_TTL_SECONDS,
    urgency = 'normal',
    signal = null
}) {
    throwIfAborted(signal);
    let successCount = 0;
    let failureCount = 0;
    let staleCount = 0;
    let expiredCount = 0;
    let duplicateCount = 0;
    let lastFailureStatus = null;
    const initialPolicy = createPushDeliveryPolicy({
        scheduledAt,
        expiresAt,
        ttlSeconds,
        urgency
    });
    if (!initialPolicy) {
        throw new Error(`La política de entrega de '${context}' no es válida.`);
    }

    if (!Array.isArray(subscriptions) || subscriptions.length === 0) {
        const attemptedAt = new Date().toISOString();
        const missingDevicesRecorded = shouldRecordMissingDevices(
            userId,
            alertKey || context || 'notification',
            getArgentinaTime().dateStr
        );
        if (missingDevicesRecorded) {
            await recordPushDelivery({
                userId,
                alertKey,
                context,
                payload,
                subscriptionItem: null,
                status: 'no_devices',
                errorMessage: 'La cuenta no tenía dispositivos Push registrados.',
                attemptedAt,
                scheduledAt: initialPolicy.scheduledAt,
                expiresAt: initialPolicy.expiresAt
            });
        }
        console.warn(`[Push] No se envió '${context}' para usuario ${userId}: no hay dispositivos registrados.`);
        return {
            successCount,
            failureCount,
            staleCount,
            expiredCount,
            duplicateCount,
            lastFailureStatus,
            missingDevicesRecorded
        };
    }

    for (const item of subscriptions || []) {
        throwIfAborted(signal);
        const attemptedAt = new Date().toISOString();
        const policy = createPushDeliveryPolicy({
            scheduledAt: initialPolicy.scheduledAt,
            expiresAt: initialPolicy.expiresAt,
            now: attemptedAt,
            ttlSeconds,
            urgency
        });
        if (policy.expired) {
            expiredCount++;
            await recordPushDelivery({
                userId,
                alertKey,
                context,
                payload,
                subscriptionItem: item,
                status: 'expired',
                errorMessage: 'La notificación caducó antes de contactar al proveedor Push.',
                attemptedAt,
                scheduledAt: policy.scheduledAt,
                expiresAt: policy.expiresAt
            });
            console.warn(`[Push] Se descartó '${context}' para usuario ${userId}: la ventana de entrega ya había vencido.`);
            continue;
        }
        const topic = createPushTopic(alertKey || context, policy.scheduledAt);

        const delivery = await preparePushDelivery({
            userId,
            alertKey,
            context,
            payload,
            subscriptionItem: item,
            attemptedAt,
            scheduledAt: policy.scheduledAt,
            expiresAt: policy.expiresAt
        });
        throwIfAborted(signal);
        if (delivery?.duplicate) {
            duplicateCount++;
            if (delivery.status === 'accepted') successCount++;
            console.log(`[Push] Se omitió '${context}' para usuario ${userId}: el envío programado ya estaba ${delivery.status === 'accepted' ? 'aceptado' : 'reservado'} para ese dispositivo.`);
            continue;
        }
        const endpointPayload = delivery
            ? attachPushDeliveryMetadata(payload, {
                id: delivery.id,
                receiptToken: delivery.receiptToken,
                scheduledAt: policy.scheduledAt,
                expiresAt: policy.expiresAt,
                notificationTag: topic ? `lifecycle-${topic}` : ''
            })
            : payload;
        try {
            await webpush.sendNotification(item.subscription, endpointPayload, {
                timeout: PUSH_PROVIDER_TIMEOUT_MS,
                TTL: policy.TTL,
                urgency: policy.urgency,
                ...(topic ? { topic } : {})
            });
            successCount++;
            await Promise.all([
                updatePushDeviceDeliveryState(item.rowIds, 'accepted', attemptedAt),
                delivery
                    ? finalizePushDelivery({ delivery, status: 'accepted' })
                    : recordPushDelivery({
                        userId,
                        alertKey,
                        context,
                        payload,
                        subscriptionItem: item,
                        status: 'accepted',
                        attemptedAt,
                        scheduledAt: policy.scheduledAt,
                        expiresAt: policy.expiresAt
                    })
            ]);
        } catch (error) {
            failureCount++;
            const statusCode = error?.statusCode || error?.status || 'sin estado';
            lastFailureStatus = Number.isFinite(Number(statusCode))
                ? Number(statusCode)
                : null;
            const expired = isExpiredPushError(error);
            console.error(`[Push] Falló '${context}' para usuario ${userId} (HTTP ${statusCode}):`, error?.message || error);

            await Promise.all([
                updatePushDeviceDeliveryState(item.rowIds, 'failed', attemptedAt),
                delivery
                    ? finalizePushDelivery({
                        delivery,
                        status: expired ? 'expired' : 'failed',
                        providerStatus: statusCode,
                        errorMessage: error?.message || String(error)
                    })
                    : recordPushDelivery({
                        userId,
                        alertKey,
                        context,
                        payload,
                        subscriptionItem: item,
                        status: expired ? 'expired' : 'failed',
                        providerStatus: statusCode,
                        errorMessage: error?.message || String(error),
                        attemptedAt,
                        scheduledAt: policy.scheduledAt,
                        expiresAt: policy.expiresAt
                    })
            ]);

            if (expired) {
                staleCount += await deleteSubscriptionRows(item.rowIds, `endpoint vencido HTTP ${statusCode}`);
            }
        }

        if (delayMs > 0) {
            await waitForDelay(delayMs, signal);
        }
    }

    console.log(`[Push] Resultado '${context}' para usuario ${userId}: ${successCount} aceptados por proveedor, ${failureCount} fallidos, ${expiredCount} caducados sin envío, ${duplicateCount} duplicados omitidos, ${staleCount} filas de endpoint vencido eliminadas.`);
    return {
        successCount,
        failureCount,
        staleCount,
        expiredCount,
        duplicateCount,
        lastFailureStatus
    };
}

function formatTradingEventSchedule(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return 'fecha no disponible';
    return new Intl.DateTimeFormat('es-AR', {
        timeZone: 'America/Argentina/Buenos_Aires',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
    }).format(date);
}

async function sendDueTradingEventAlerts({
    userId,
    userData,
    tradingEvents: projectedTradingEvents = null,
    subscriptions,
    forceAll = false,
    now = new Date(),
    signal = null
}) {
    throwIfAborted(signal);
    const financeData = parseJsonValue(userData.finanzasData, {});
    const tradingEvents = Array.isArray(projectedTradingEvents)
        ? normalizeTradingEvents(projectedTradingEvents)
        : normalizeTradingEvents(financeData?.tradingEvents);
    if (tradingEvents.length === 0) return {};

    const sentLog = userData.alerts_sent_log && typeof userData.alerts_sent_log === 'object'
        ? userData.alerts_sent_log
        : {};
    const dateStr = getArgentinaTime().dateStr;
    const dueNotices = tradingEvents
        .flatMap(event => getDueTradingEventNotices(event, now))
        .filter(Boolean)
        .filter(notice => (
            forceAll
            || (
                !Object.prototype.hasOwnProperty.call(sentLog, notice.alertKey)
                && !(notice.legacyKey && Object.hasOwn(sentLog,notice.legacyKey))
                && !wasSentForDate(userId, notice.alertKey, dateStr)
            )
        ))
        .sort((a, b) => new Date(a.event.scheduledAt) - new Date(b.event.scheduledAt))
        .slice(0, MAX_TRADING_NOTIFICATIONS_PER_RUN);
    const sentLogUpdates = {};

    for (const notice of dueNotices) {
        throwIfAborted(signal);
        const claimed = await claimTradingNotificationDispatch({
            userId,
            notice,
            forceAll
        });
        if (!claimed) continue;

        const companyLabel = notice.event.ticker
            ? `${notice.event.company} (${notice.event.ticker})`
            : notice.event.company;
        const leadLabel = notice.noticeDays === 1
            ? 'Falta 1 día'
            : `Faltan ${notice.noticeDays} días`;
        const payload = JSON.stringify({
            title: `📊 ${notice.event.name}`,
            body: `${companyLabel} · ${leadLabel} · ${formatTradingEventSchedule(notice.event.scheduledAt)}.`,
            url: '/'
        });
        let result;
        try {
            result = await sendPushToSubscriptions({
                userId,
                subscriptions,
                payload,
                context: `evento de Trading ${notice.event.id}`,
                alertKey: notice.alertKey,
                scheduledAt: notice.scheduledAt,
                expiresAt: notice.expiresAt,
                delayMs: 250,
                urgency: 'high',
                signal
            });
        } catch (error) {
            await completeTradingNotificationDispatch({
                userId,
                notice,
                status: 'failed',
                errorMessage: error?.message || String(error),
                forceAll
            });
            throw error;
        }

        const dispatchStatus = result.successCount > 0
            ? 'sent'
            : (Array.isArray(subscriptions) && subscriptions.length > 0
                ? 'failed'
                : 'no_devices');
        await completeTradingNotificationDispatch({
            userId,
            notice,
            status: dispatchStatus,
            errorMessage: dispatchStatus === 'failed'
                ? `Push sin entregas${result.lastFailureStatus ? ` (HTTP ${result.lastFailureStatus})` : ''}.`
                : null,
            forceAll
        });

        if (!forceAll && result.successCount > 0) {
            rememberSentForDate(userId, notice.alertKey, dateStr);
            sentLog[notice.alertKey] = dateStr;
            sentLogUpdates[notice.alertKey] = dateStr;
        }
    }

    return sentLogUpdates;
}

const REGISTRATION_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const REGISTRATION_ATTEMPT_LIMIT = 8;
const rateLimiter = createFixedWindowRateLimiter({
    scope: 'api',
    windowMs: 15 * 60 * 1000,
    max: 300,
    maxEntries: 5_000
});
const registrationRateLimiter = createFixedWindowRateLimiter({
    scope: 'registration',
    windowMs: REGISTRATION_ATTEMPT_WINDOW_MS,
    max: REGISTRATION_ATTEMPT_LIMIT,
    maxEntries: 2_000,
    message: 'Demasiados intentos de registro. Esperá unos minutos antes de volver a probar.'
});
const telemetryRateLimiter = createFixedWindowRateLimiter({
    scope: 'push-telemetry',
    windowMs: 15 * 60 * 1000,
    max: 120,
    maxEntries: 5_000
});
const authenticatedMutationRateLimiter = createFixedWindowRateLimiter({
    scope: 'authenticated-mutation',
    windowMs: 15 * 60 * 1000,
    max: 240,
    maxEntries: 5_000,
    keyGenerator: req => req.authenticatedUser?.id || normalizeClientAddress(req)
});
const pushTestRateLimiter = createFixedWindowRateLimiter({
    scope: 'push-test',
    windowMs: 10 * 60 * 1000,
    max: 20,
    maxEntries: 5_000,
    keyGenerator: req => req.authenticatedUser?.id || normalizeClientAddress(req),
    message: 'Se agotó el cupo temporal de pruebas Push. Los recordatorios programados siguen activos. Probá de nuevo en unos minutos.'
});

// Middleware
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
});
app.use('/api', (req, res, next) => {
    const requestOrigin = req.get('Origin');
    if (!NATIVE_APP_ORIGINS.has(requestOrigin)) {
        next();
        return;
    }
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    res.vary('Origin');
    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }
    next();
});
app.use(express.json({ limit: '32kb' }));
app.use('/api', (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
        const pathName = normalizeApiRoute(req);
        if (res.statusCode < 400 && pathName === '/api/health') return;
        const message = `[HTTP] ${req.method} ${pathName} status=${res.statusCode} duration_ms=${durationMs.toFixed(1)}`;
        if (res.statusCode >= 500) {
            console.error(message);
        } else if (res.statusCode >= 400) {
            console.warn(message);
        } else {
            console.log(message);
        }
    });
    next();
});
app.use('/api/', rateLimiter);
app.use((req, res, next) => {
    if (isBlockedStaticPath(req.path)) {
        return res.status(404).type('text/plain').send('Not found');
    }
    next();
});
const { browserAssetNames } = require('./browser-assets.mjs');
const startupAssets = browserAssetNames(fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'));
const immutableAssets = new Set(Object.values(startupAssets).map(name => path.join(__dirname, name)));
app.get(['/app.bundle.js', '/app.styles.css'], (req, res) => {
    const name = req.path === '/app.bundle.js' ? startupAssets.script : startupAssets.stylesheet;
    res.set('Cache-Control', 'no-store').redirect(302, '/' + name);
});
app.use(express.static(__dirname, {
    dotfiles: 'deny',
    maxAge: '7d', // Cache static assets for 7 days by default
    setHeaders: (res, filePath) => {
        if (immutableAssets.has(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (
            filePath.endsWith('.html')
            || filePath.includes('sw.js')
            || filePath.endsWith('.js')
            || filePath.endsWith('.mjs')
            || filePath.endsWith('.css')
        ) {
            // HTML, JS modules, CSS and the Service Worker must revalidate on every load.
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        } else if (filePath.endsWith('.json') || filePath.endsWith('.png') || filePath.endsWith('.ico')) {
            // JSON and images cached for 1 week
            res.setHeader('Cache-Control', 'public, max-age=604800');
        }
    }
}));

// Config endpoint to secure credentials and send VAPID key
app.get('/api/config', (req, res) => {
    res.json({
        supabaseUrl: process.env.SUPABASE_URL || '',
        supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
        vapidPublicKey: publicKey,
        transcriptionConfigured: transcriptionWorker.runtime.configured,
        transcriptionEnabled: TRANSCRIPTIONS_ENABLED,
        registrationEnabled
    });
});

app.post('/api/auth/register', registrationRateLimiter, async (req, res) => {
    try {
        const result = await createInvitedUser({
            authAdmin: hasSupabaseServiceRole ? supabase?.auth?.admin : null,
            accessCodeHash: registrationAccessCodeHash,
            email: req.body?.email,
            password: req.body?.password,
            accessCode: req.body?.accessCode
        });

        if (result.internalErrorCode) {
            const safeCode = result.internalErrorCode.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
            console.warn(`[Auth] No se pudo crear una cuenta invitada. code=${safeCode || 'unknown'}`);
        }
        return res.status(result.status).json(result.body);
    } catch (error) {
        console.error('[Auth] Falló el registro por invitación:', error?.message || 'unknown');
        return res.status(500).json({
            error: 'No se pudo crear la cuenta en este momento. Intentá nuevamente más tarde.'
        });
    }
});

app.get('/api/rules', (req, res) => {
    res.json(sharedRules);
});

app.get('/api/health', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
        status: 'ok',
        commit: (process.env.RENDER_GIT_COMMIT || 'local').slice(0, 7),
        notifications: {
            configured: Boolean(
                supabase
                && publicKey
                && privateKey
            ),
            running: notificationRuntimeState.running,
            lastAttemptAt: notificationRuntimeState.lastAttemptAt,
            lastSuccessAt: notificationRuntimeState.lastSuccessAt,
            lastFailureAt: notificationRuntimeState.lastFailureAt,
            lastDurationMs: notificationRuntimeState.lastDurationMs,
            consecutiveFailures: notificationRuntimeState.consecutiveFailures,
            lastTimeoutAt: notificationRuntimeState.lastTimeoutAt,
            timeoutCount: notificationRuntimeState.timeoutCount,
            skippedCycles: notificationRuntimeState.skippedCycles,
            lastSkippedAt: notificationRuntimeState.lastSkippedAt,
            lastRetryCheckAt: notificationRuntimeState.lastRetryCheckAt,
            lastRetryCount: notificationRuntimeState.lastRetryCount
        },
        subscriptionRenewals: subscriptionRenewals.snapshot(),
        transcriptions: {
            ...transcriptionWorker.runtime,
            pipelineAvailable: transcriptionWorker.pipelineAvailable
        },
        databaseReads: {
            schedulerDocuments: schedulerDocuments.snapshot()
        }
    });
});

app.post('/api/push/telemetry', telemetryRateLimiter, async (req, res) => {
    if (!supabase || notificationTelemetrySchemaAvailable === false) {
        return res.status(503).json({ error: 'La telemetría Push no está disponible.' });
    }

    const deliveryId = String(req.body?.deliveryId || '').trim();
    const eventName = normalizePushTelemetryEvent(req.body?.event);
    const receiptTokenHash = hashPushReceiptToken(req.body?.receiptToken);
    if (!/^\d{1,20}$/.test(deliveryId) || !eventName || !receiptTokenHash) {
        return res.status(400).json({ error: 'El evento de telemetría Push no es válido.' });
    }

    const columnByEvent = {
        received: 'received_at',
        displayed: 'displayed_at',
        discarded_expired: 'discarded_at'
    };
    const targetColumn = columnByEvent[eventName];
    const reportedAt = new Date().toISOString();
    const updates = {
        [targetColumn]: reportedAt,
        ...(eventName === 'received' ? {} : { receipt_token_hash: null })
    };

    try {
        const { data, error } = await supabase
            .from('notification_delivery_log')
            .update(updates)
            .eq('id', deliveryId)
            .eq('receipt_token_hash', receiptTokenHash)
            .is(targetColumn, null)
            .select('id, status')
            .maybeSingle();
        if (error) throw error;
        notificationTelemetrySchemaAvailable = true;
        if (data?.id) {
            console.log(`[Push Telemetry] event=${eventName} delivery=${data.id} provider_status=${data.status}`);
        }
        return res.status(202).json({ accepted: true });
    } catch (error) {
        if (isMissingPushTelemetrySchema(error)) {
            notificationTelemetrySchemaAvailable = false;
            return res.status(503).json({ error: 'Falta aplicar la ampliación de telemetría Push.' });
        }
        console.error('[Push Telemetry] No se pudo registrar el evento:', error);
        return res.status(500).json({ error: 'No se pudo registrar la telemetría Push.' });
    }
});

async function requireSupabaseUser(req, res, next) {
    if (!supabase) {
        return res.status(503).json({ error: 'Autenticación no disponible en el servidor.' });
    }

    const accessToken = extractBearerToken(req.headers.authorization);
    if (!accessToken) {
        return res.status(401).json({ error: 'Se requiere una sesión válida.' });
    }

    try {
        const { data, error } = await supabase.auth.getUser(accessToken);
        if (error || !data?.user) {
            return res.status(401).json({ error: 'La sesión venció o no es válida.' });
        }

        req.authenticatedUser = data.user;
        next();
    } catch (error) {
        console.error('[Security] Error validando sesión Supabase:', error);
        res.status(503).json({ error: 'No se pudo validar la sesión en este momento.' });
    }
}

const { validSample } = require('./usage-diagnostic.mjs');
app.post('/api/usage/sample', requireSupabaseUser, authenticatedMutationRateLimiter, async (req,res) => {
    if (!validSample(req.body)) return res.status(400).end();
    const {stream,day,device,revision,counters}=req.body;
    try {
        const {data,error}=await supabase.rpc('save_usage_sample',{
            p_user:req.authenticatedUser.id,p_stream:stream,p_day:day,p_device:device,
            p_revision:revision,p_counters:counters
        });
        if(error) return res.status(503).end();
        return res.status(data===true?204:403).end();
    } catch {
        return res.status(503).end();
    }
});

async function getSubscriptionRowsForUser(userId) {
    const baseSelect = 'id, subscription, created_at';
    const metadataSelect = `${baseSelect}, device_name, platform, browser, user_agent, endpoint_fingerprint, last_seen_at, last_success_at, last_failure_at, consecutive_failures`;
    const preferredSelect = pushMetadataSchemaAvailable === false
        ? baseSelect
        : metadataSelect;
    let result = await supabase
        .from('push_subscriptions')
        .select(preferredSelect)
        .eq('user_id', userId);

    if (result.error && preferredSelect === metadataSelect && isMissingPushManagementSchema(result.error)) {
        pushMetadataSchemaAvailable = false;
        reportOptionalSchemaWarning(
            'push-metadata',
            '[Push] La migración de administración de dispositivos todavía no está aplicada; se usa el esquema compatible.'
        );
        result = await supabase
            .from('push_subscriptions')
            .select(baseSelect)
            .eq('user_id', userId);
    } else if (!result.error && preferredSelect === metadataSelect) {
        pushMetadataSchemaAvailable = true;
    }

    if (result.error) throw result.error;
    return result.data || [];
}

function deduplicateSubscriptionRows(rows = []) {
    const byEndpoint = new Map();
    [...rows]
        .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
        .forEach(row => {
            const endpoint = row?.subscription?.endpoint;
            if (endpoint && !byEndpoint.has(endpoint)) byEndpoint.set(endpoint, row);
        });
    return [...byEndpoint.values()];
}

// Endpoint autenticado para registrar o reparar una suscripción Push.
app.post('/api/subscribe',
    requireSupabaseUser,
    authenticatedMutationRateLimiter,
    async (req, res) => {
    const { subscription } = req.body || {};
    if (!isValidPushSubscription(subscription)) {
        return res.status(400).json({ error: 'La suscripción Push no es válida.' });
    }

    const userId = req.authenticatedUser.id;
    const device = normalizeDeviceMetadata(req.body?.device, req.headers['user-agent']);
    const metadata = {
        device_name: device.name,
        platform: device.platform,
        browser: device.browser,
        user_agent: device.userAgent,
        endpoint_fingerprint: endpointFingerprint(subscription.endpoint),
        last_seen_at: new Date().toISOString()
    };

    try {
        const rows = await getSubscriptionRowsForUser(userId);
        const matchingRows = rows
            .filter(row => row.subscription?.endpoint === subscription.endpoint)
            .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

        if (matchingRows.length === 0) {
            let { error } = await supabase
                .from('push_subscriptions')
                .insert({
                    user_id: userId,
                    subscription,
                    ...(pushMetadataSchemaAvailable === false ? {} : metadata)
                });
            if (error && isMissingPushManagementSchema(error)) {
                pushMetadataSchemaAvailable = false;
                ({ error } = await supabase
                    .from('push_subscriptions')
                    .insert({ user_id: userId, subscription }));
            }
            if (error) throw error;
        } else {
            const [rowToKeep, ...duplicates] = matchingRows;
            const persistedMetadata = preserveDeviceName(metadata, rowToKeep);
            let { error: updateError } = await supabase
                .from('push_subscriptions')
                .update({
                    subscription,
                    ...(pushMetadataSchemaAvailable === false ? {} : persistedMetadata)
                })
                .eq('id', rowToKeep.id)
                .eq('user_id', userId);
            if (updateError && isMissingPushManagementSchema(updateError)) {
                pushMetadataSchemaAvailable = false;
                ({ error: updateError } = await supabase
                    .from('push_subscriptions')
                    .update({ subscription })
                    .eq('id', rowToKeep.id)
                    .eq('user_id', userId));
            }
            if (updateError) throw updateError;

            if (duplicates.length > 0) {
                const { error: deleteError } = await supabase
                    .from('push_subscriptions')
                    .delete()
                    .eq('user_id', userId)
                    .in('id', duplicates.map(row => row.id));
                if (deleteError) throw deleteError;
            }
        }

        const registeredDevices = new Set([
            ...rows
                .map(row => row.subscription?.endpoint)
                .filter(Boolean),
            subscription.endpoint
        ]).size;

        res.json({
            success: true,
            registeredDevices,
            metadataAvailable: pushMetadataSchemaAvailable !== false
        });
    } catch (error) {
        console.error('[Push] Error guardando suscripción autenticada:', error);
        const details = String(error?.details || '').toLowerCase();
        if (String(error?.code || '') === '54000' && details.includes('resource_key=push_devices')) {
            return res.status(409).json({
                error: 'Esta cuenta alcanzó el límite de dispositivos Push. Revocá uno anterior antes de registrar otro.'
            });
        }
        res.status(500).json({ error: 'No se pudo guardar la suscripción Push.' });
    }
    }
);

// Passive verification never creates a row, so revoking a remote device remains durable.
app.post('/api/push/status',
    requireSupabaseUser,
    authenticatedMutationRateLimiter,
    async (req, res) => {
    const { subscription } = req.body || {};
    if (!isValidPushSubscription(subscription)) {
        return res.status(400).json({ error: 'La suscripción Push no es válida.' });
    }
    try {
        const rows = await getSubscriptionRowsForUser(req.authenticatedUser.id);
        const devices = deduplicateSubscriptionRows(rows);
        let current = devices.find(row => row.subscription?.endpoint === subscription.endpoint);
        if (current && pushMetadataSchemaAvailable !== false) {
            const device = normalizeDeviceMetadata(req.body?.device, req.headers['user-agent']);
            const metadata = preserveDeviceName({
                device_name: device.name,
                platform: device.platform,
                browser: device.browser,
                user_agent: device.userAgent,
                endpoint_fingerprint: endpointFingerprint(subscription.endpoint),
                last_seen_at: new Date().toISOString()
            }, current);
            const { error } = await supabase
                .from('push_subscriptions')
                .update(metadata)
                .eq('id', current.id)
                .eq('user_id', req.authenticatedUser.id);
            if (error && isMissingPushManagementSchema(error)) {
                pushMetadataSchemaAvailable = false;
            } else if (error) {
                console.warn('[Push] No se pudo actualizar la identidad del dispositivo:', error.message);
            } else {
                pushMetadataSchemaAvailable = true;
                current = { ...current, ...metadata };
            }
        }
        res.json({
            success: true,
            registered: Boolean(current),
            registeredDevices: devices.length,
            device: current ? toPublicPushDevice(current) : null,
            metadataAvailable: pushMetadataSchemaAvailable !== false
        });
    } catch (error) {
        console.error('[Push] No se pudo comprobar el dispositivo:', error);
        res.status(500).json({ error: 'No se pudo comprobar el registro del dispositivo.' });
    }
    }
);

app.get('/api/push/devices', requireSupabaseUser, async (req, res) => {
    try {
        const rows = await getSubscriptionRowsForUser(req.authenticatedUser.id);
        const devices = deduplicateSubscriptionRows(rows)
            .map(toPublicPushDevice)
            .sort((a, b) => (
                (Date.parse(b.activityAt || '') || 0)
                - (Date.parse(a.activityAt || '') || 0)
            ));
        res.json({
            success: true,
            devices,
            metadataAvailable: pushMetadataSchemaAvailable !== false
        });
    } catch (error) {
        console.error('[Push] No se pudieron listar los dispositivos:', error);
        res.status(500).json({ error: 'No se pudieron cargar los dispositivos registrados.' });
    }
});

app.post('/api/push/devices/:id/test',
    requireSupabaseUser,
    pushTestRateLimiter,
    async (req, res) => {
    const rowId = String(req.params.id || '').trim();
    if (!rowId || rowId.length > 128) {
        return res.status(400).json({ error: 'El dispositivo no es válido.' });
    }
    try {
        const rows = await getSubscriptionRowsForUser(req.authenticatedUser.id);
        const target = rows.find(row => String(row.id) === rowId);
        if (!target) return res.status(404).json({ error: 'El dispositivo no existe.' });
        const matchingRows = rows.filter(
            row => row.subscription?.endpoint === target.subscription?.endpoint
        );
        const device = toPublicPushDevice(target);
        const payload = JSON.stringify({
            title: `🔔 Prueba para ${device.name}`,
            body: 'LifeCycle confirmó que el servicio Push aceptó esta prueba.',
            url: '/'
        });
        const result = await sendPushToSubscriptions({
            userId: req.authenticatedUser.id,
            subscriptions: [{
                subscription: target.subscription,
                activeRowId: target.id,
                rowIds: matchingRows.map(row => row.id),
                deviceName: device.name
            }],
            payload,
            context: `prueba del dispositivo ${target.id}`,
            alertKey: 'test_push_device',
            urgency: 'high'
        });
        if (result.successCount > 0) {
            return res.json({
                success: true,
                message: 'El servicio Push aceptó la prueba.'
            });
        }
        res.status(502).json({
            error: 'El servicio Push rechazó la prueba para este dispositivo.',
            statusCode: result.lastFailureStatus
        });
    } catch (error) {
        console.error('[Push] No se pudo probar el dispositivo:', error);
        res.status(500).json({ error: 'No se pudo enviar la prueba al dispositivo.' });
    }
    }
);

app.patch('/api/push/devices/:id',
    requireSupabaseUser,
    authenticatedMutationRateLimiter,
    async (req, res) => {
    const rowId = String(req.params.id || '').trim();
    const rawName = String(req.body?.name || '').replace(/\s+/g, ' ').trim();
    if (!rowId || rowId.length > 128 || !rawName || rawName.length > 80) {
        return res.status(400).json({ error: 'El nombre del dispositivo no es válido.' });
    }
    if (pushMetadataSchemaAvailable === false) {
        return res.status(503).json({ error: 'La migración de dispositivos todavía no está aplicada.' });
    }
    try {
        const { data, error } = await supabase
            .from('push_subscriptions')
            .update({ device_name: rawName, last_seen_at: new Date().toISOString() })
            .eq('id', rowId)
            .eq('user_id', req.authenticatedUser.id)
            .select('id, subscription, created_at, device_name, platform, browser, user_agent, endpoint_fingerprint, last_seen_at, last_success_at, last_failure_at, consecutive_failures')
            .maybeSingle();
        if (error) {
            if (isMissingPushManagementSchema(error)) pushMetadataSchemaAvailable = false;
            throw error;
        }
        if (!data) return res.status(404).json({ error: 'El dispositivo no existe.' });
        pushMetadataSchemaAvailable = true;
        res.json({ success: true, device: toPublicPushDevice(data) });
    } catch (error) {
        console.error('[Push] No se pudo renombrar el dispositivo:', error);
        res.status(isMissingPushManagementSchema(error) ? 503 : 500).json({
            error: isMissingPushManagementSchema(error)
                ? 'La migración de dispositivos todavía no está aplicada.'
                : 'No se pudo renombrar el dispositivo.'
        });
    }
    }
);

app.delete('/api/push/devices/:id',
    requireSupabaseUser,
    authenticatedMutationRateLimiter,
    async (req, res) => {
    const rowId = String(req.params.id || '').trim();
    if (!rowId || rowId.length > 128) {
        return res.status(400).json({ error: 'El dispositivo no es válido.' });
    }
    try {
        const rows = await getSubscriptionRowsForUser(req.authenticatedUser.id);
        const target = rows.find(row => String(row.id) === rowId);
        if (!target) return res.status(404).json({ error: 'El dispositivo no existe.' });
        const matchingIds = rows
            .filter(row => row.subscription?.endpoint === target.subscription?.endpoint)
            .map(row => row.id);
        const removed = await deleteSubscriptionRows(matchingIds, 'revocadas por el usuario');
        if (removed === 0) throw new Error('No se eliminó ninguna suscripción.');
        res.json({
            success: true,
            endpointFingerprint: endpointFingerprint(target.subscription?.endpoint)
        });
    } catch (error) {
        console.error('[Push] No se pudo revocar el dispositivo:', error);
        res.status(500).json({ error: 'No se pudo revocar el dispositivo.' });
    }
    }
);

app.get('/api/push/history', requireSupabaseUser, async (req, res) => {
    if (notificationHistorySchemaAvailable === false) {
        return res.json({ success: true, available: false, entries: [] });
    }
    const status = normalizeHistoryStatus(req.query.status);
    const limit = normalizeHistoryLimit(req.query.limit, 50);
    const scope = ['trading','charging'].includes(req.query.scope) ? req.query.scope : '';
    const chargingPrefix = scope === 'charging' ? chargingHistoryPrefix(req.query.device) : null;
    if (scope === 'charging' && !chargingPrefix) {
        return res.status(400).json({ error: 'El dispositivo de carga no es válido.' });
    }
    try {
        const baseColumns = scope === 'charging'
            ? 'id,alert_key,endpoint_fingerprint,status,attempted_at'
            : 'id, alert_key, context, title, body, endpoint_fingerprint, device_name, status, provider_status, error_message, attempted_at, confirmed_at';
        const telemetryColumns = `${baseColumns}, scheduled_at, expires_at, received_at, displayed_at, discarded_at, attempt_no, retry_of_id`;
        const buildHistoryQuery = columns => {
            let query = supabase
                .from('notification_delivery_log')
                .select(columns)
                .eq('user_id', req.authenticatedUser.id)
                .order('attempted_at', { ascending: false })
                .limit(limit);
            if (status) query = query.eq('status', status);
            if (scope === 'trading') query = query.like('alert_key', `${TRADING_ALERT_PREFIX}%`);
            if (chargingPrefix) query = query.like('alert_key', `${chargingPrefix.replaceAll('_','\\_')}%`);
            return query;
        };

        const telemetryRequested = notificationTelemetrySchemaAvailable !== false;
        let { data, error } = await buildHistoryQuery(
            telemetryRequested ? telemetryColumns : baseColumns
        );
        if (error && telemetryRequested && isMissingPushTelemetrySchema(error)) {
            notificationTelemetrySchemaAvailable = false;
            ({ data, error } = await buildHistoryQuery(baseColumns));
        }
        if (error) throw error;
        notificationHistorySchemaAvailable = true;
        if (telemetryRequested && notificationTelemetrySchemaAvailable !== false) {
            notificationTelemetrySchemaAvailable = true;
        }
        res.json({ success: true, available: true, entries: data || [] });
    } catch (error) {
        if (isMissingPushManagementSchema(error)) {
            notificationHistorySchemaAvailable = false;
            return res.json({ success: true, available: false, entries: [] });
        }
        console.error('[Push] No se pudo cargar el historial:', error);
        res.status(500).json({ error: 'No se pudo cargar el historial de notificaciones.' });
    }
});

app.post('/api/push/history/:id/confirm',
    requireSupabaseUser,
    authenticatedMutationRateLimiter,
    async (req, res) => {
    const historyId = String(req.params.id || '').trim();
    if (!/^\d+$/.test(historyId)) {
        return res.status(400).json({ error: 'El evento de notificación no es válido.' });
    }
    if (notificationHistorySchemaAvailable === false) {
        return res.status(503).json({ error: 'El historial de notificaciones no está disponible.' });
    }
    try {
        const confirmedAt = new Date().toISOString();
        const { data, error } = await supabase
            .from('notification_delivery_log')
            .update({ confirmed_at: confirmedAt })
            .eq('id', historyId)
            .eq('user_id', req.authenticatedUser.id)
            .eq('status', 'accepted')
            .select('id, confirmed_at')
            .maybeSingle();
        if (error) throw error;
        if (!data) {
            return res.status(404).json({
                error: 'El evento no existe o no corresponde a un envío aceptado.'
            });
        }
        notificationHistorySchemaAvailable = true;
        res.json({ success: true, id: String(data.id), confirmedAt: data.confirmed_at });
    } catch (error) {
        if (isMissingPushManagementSchema(error)) {
            notificationHistorySchemaAvailable = false;
            return res.status(503).json({ error: 'Falta aplicar la ampliación del historial.' });
        }
        console.error('[Push] No se pudo confirmar la recepción manual:', error);
        res.status(500).json({ error: 'No se pudo confirmar que viste la notificación.' });
    }
    }
);

// Endpoint para probar notificaciones push de inmediato (5 segundos de delay)
app.post('/api/test-push',
    requireSupabaseUser,
    pushTestRateLimiter,
    async (req, res) => {
    const { subscription } = req.body || {};
    if (!isValidPushSubscription(subscription)) {
        return res.status(400).json({ error: 'La suscripción Push no es válida.' });
    }

    let matchingRows;
    try {
        const rows = await getSubscriptionRowsForUser(req.authenticatedUser.id);
        matchingRows = rows.filter(row => row.subscription?.endpoint === subscription.endpoint);
    } catch (error) {
        console.error('[Push] No se pudo verificar la propiedad de la suscripción:', error);
        return res.status(500).json({ error: 'No se pudo verificar la suscripción Push.' });
    }

    if (matchingRows.length === 0) {
        return res.status(403).json({ error: 'Esta suscripción no pertenece a la sesión actual.' });
    }

    await new Promise(resolve => setTimeout(resolve, 5000));

    const latestRow = [...matchingRows].sort(
        (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)
    )[0];
    const payload = JSON.stringify({
        title: '🔔 LifeCycle Test',
        body: '¡Excelente! Las notificaciones push en segundo plano están funcionando correctamente.',
        url: '/'
    });
    const result = await sendPushToSubscriptions({
        userId: req.authenticatedUser.id,
        subscriptions: [{
            subscription,
            activeRowId: latestRow.id,
            rowIds: matchingRows.map(row => row.id),
            deviceName: latestRow.device_name || null
        }],
        payload,
        context: 'prueba manual desde el dispositivo',
        alertKey: 'test_push',
        urgency: 'high'
    });

    if (result.successCount > 0) {
        console.log('Test push sent successfully.');
        return res.json({ success: true, message: 'Notificación de prueba enviada.' });
    }
    res.status(502).json({
        error: 'El servicio Push rechazó la notificación de prueba.',
        statusCode: result.lastFailureStatus
    });
    }
);

// Middleware de autenticación para endpoints administrativos
const checkAdminToken = (req, res, next) => {
    const token = req.headers['x-admin-token'] || req.query.token;
    const secret = process.env.ADMIN_TOKEN;

    if (!secret) {
        console.error('[Security] ADMIN_TOKEN no está configurado; endpoint administrativo bloqueado.');
        return res.status(503).json({ error: 'Los endpoints administrativos no están configurados.' });
    }

    if (!safeEqualStrings(token, secret)) {
        console.warn('[Security] Intento de acceso no autorizado a endpoint administrativo.');
        return res.status(401).json({ error: 'No autorizado. Se requiere un token válido.' });
    }
    next();
};

// Endpoint manual para disparar la revisión de recordatorios
app.get('/api/check-reminders', checkAdminToken, async (req, res) => {
    try {
        const result = await runScheduledAlertChecks({
            forceAll: true,
            trigger: 'admin'
        });
        res.json({
            success: true,
            message: 'Revisión completa de recordatorios ejecutada (forzada para pruebas).',
            result
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'La revisión de recordatorios terminó con errores.'
        });
    }
});

app.get('/api/admin/logs', checkAdminToken, (req, res) => {
    res.type('text/plain').send(logBuffer.join('\n'));
});

app.get('/api/admin/notification-status', checkAdminToken, async (req, res) => {
    const database = {
        userRows: null,
        subscriptionRows: null,
        uniqueEndpoints: null,
        usersWithSubscriptions: null
    };

    if (supabase) {
        try {
            const [
                { data: usersData, error: usersError },
                { data: subscriptions, error: subscriptionsError }
            ] = await Promise.all([
                supabase.from('user_data').select('user_id'),
                supabase
                    .from('push_subscriptions')
                    .select('id, user_id, subscription, created_at')
            ]);

            if (usersError) throw usersError;
            if (subscriptionsError) throw subscriptionsError;

            const grouped = groupSubscriptionsByUser(subscriptions || []);
            database.userRows = usersData?.length || 0;
            database.subscriptionRows = subscriptions?.length || 0;
            database.uniqueEndpoints = Object.values(grouped)
                .reduce((total, entries) => total + entries.length, 0);
            database.usersWithSubscriptions = Object.keys(grouped).length;
        } catch (error) {
            console.error('[Push Status] No se pudo consultar el estado de suscripciones:', error);
        }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
        configured: {
            supabase: Boolean(supabase),
            serviceRole: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
            vapid: Boolean(publicKey && privateKey)
        },
        scheduler: notificationRuntimeState,
        database
    });
});

// Endpoint manual de prueba para disparar alerta de robot inmediatamente si está sucio
app.get('/api/test-robot-reminder', checkAdminToken, async (req, res) => {
    if (!supabase) return res.status(500).json({ error: 'Supabase no configurado' });
    
    try {
        const { data: usersData } = await supabase.from('user_data').select('*');
        const { data: subs } = await supabase.from('push_subscriptions').select('*');
        
        if (!usersData || usersData.length === 0) return res.json({ success: true, message: 'No hay usuarios' });
        if (!subs || subs.length === 0) return res.json({ success: true, message: 'No hay suscripciones' });
        
        const subsByUser = groupSubscriptionsByUser(subs);
        
        let sentCount = 0;
        for (const userRow of usersData) {
            const data = userRow.data || {};
            const hygieneData = parseJsonValue(data.hygiene_tracker_data, {});
            
            const robot = hygieneData.robot_cleaner;
            if (robot && robot.status === 'dirty') {
                const userSubs = subsByUser[userRow.user_id] || [];
                const payload = JSON.stringify({
                    title: '🤖 Robot Aspiradora (Prueba)',
                    body: 'El robot sigue sucio. ¡Acordate de lavarlo! (Forzado desde test)',
                    url: '/'
                });
                const result = await sendPushToSubscriptions({
                    userId: userRow.user_id,
                    subscriptions: userSubs,
                    payload,
                    context: 'prueba de robot',
                    alertKey: 'admin_test_robot',
                    urgency: 'high'
                });
                sentCount += result.successCount;
            }
        }
        res.json({ success: true, notificationsSent: sentCount });
    } catch(err) {
        res.status(500).json({ error: err.message });
    }
});

app.post(
    '/api/transcriptions/run',
    (req, res, next) => {
        if (TRANSCRIPTIONS_ENABLED) return next();
        // Also stop old clients, without an unnecessary Supabase auth request.
        return res.status(410).json({ code: 'transcriptions_archived', error: 'Transcripciones está archivado. Los datos existentes se conservan.' });
    },
    requireSupabaseUser,
    authenticatedMutationRateLimiter,
    (req, res) => {
        if (!transcriptionWorker.runtime.configured) {
            return res.status(503).json({
                error: 'El procesamiento de transcripciones todavía no está configurado.'
            });
        }
        if (transcriptionWorker.pipelineAvailable === false) {
            return res.status(503).json({
                error: 'Falta aplicar la migración del pipeline de transcripciones.'
            });
        }
        transcriptionWorker.kick();
        return res.status(202).json({ accepted: true });
    }
);

// Fallback to index.html for SPA/PWA routing
app.get(/^\/app\.(?:bundle\.[a-f0-9]{16}\.js|styles\.[a-f0-9]{16}\.css)$/, (_req, res) => {
    res.set('Cache-Control', 'no-store').status(404).end();
});
app.get('*', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Iniciar servidor
const httpServer = app.listen(PORT, () => {
    const address = httpServer.address();
    const activePort = typeof address === 'object' && address
        ? address.port
        : PORT;
    console.log(`LifeCycle backend running on port ${activePort}`);
    transcriptionWorker.start();
});

// ==========================================================================
// Utilidad: Obtener Fecha y Hora de Argentina (UTC-3) sin errores de DST
// ==========================================================================
function getArgentinaTime() {
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23'
    });
    
    const parts = formatter.formatToParts(new Date());
    const t = {};
    parts.forEach(p => t[p.type] = p.value);
    
    const year = parseInt(t.year, 10);
    const month = parseInt(t.month, 10);
    const day = parseInt(t.day, 10);
    const hour = parseInt(t.hour, 10);
    const minutes = parseInt(t.minute, 10);
    const dateStr = `${t.year}-${t.month}-${t.day}`;
    
    const utcDate = new Date(Date.UTC(
        year,
        month - 1,
        day
    ));
    const dayOfWeek = utcDate.getUTCDay();
    
    return { year, month, day, hour, minutes, dayOfWeek, dateStr };
}

// ==========================================================================
// Tarea Programada: chequeo completo cada cinco minutos
// ==========================================================================
let scheduledAlertCheckRunning = false;

async function loadWorkNotificationStates(now,signal) {
    const {data,error}=await withAbortSignal(supabase.rpc('work_notification_states',{p_now:now.toISOString()}),signal);
    if(error) throw new Error('No se pudieron verificar los avisos de Trabajo: '+error.code);
    return (data||[]).map(row=>({...row,state:validateWork(row.state)}));
}
async function checkWorkAlerts({signal=null}={}) {
    if(!supabase)return;
    const now=new Date(), rows=await loadWorkNotificationStates(now,signal);
    const due=rows.flatMap(row=>workNotificationCandidates(row.state,now).map(notice=>({userId:row.user_id,notice})));
    if(!due.length)return;
    // These notices require the reservation/receipt schema: never fall back to
    // an unclaimed send, which could repeat on every scheduler tick.
    const probe=await withAbortSignal(supabase.from('notification_delivery_log').select('id,receipt_token_hash').limit(1),signal);
    if(probe.error)throw new Error('No se confirmó la deduplicación de avisos de Trabajo.');
    notificationHistorySchemaAvailable=true;notificationTelemetrySchemaAvailable=true;
    const subs=await withAbortSignal(supabase.from('push_subscriptions').select('id,user_id,subscription,device_name,created_at').in('user_id',[...new Set(due.map(n=>n.userId))]),signal);
    if(subs.error)throw new Error('No se pudieron cargar los dispositivos de Trabajo.');
    const grouped=groupSubscriptionsByUser(subs.data||[]);
    for(const {userId,notice} of due) {
        throwIfAborted(signal);
        await sendPushToSubscriptions({userId,subscriptions:grouped[userId]||[],payload:JSON.stringify({title:notice.title,body:notice.body,url:notice.retainer?'/?open=retainer&id='+encodeURIComponent(notice.retainer.id):notice.followup?.maintenance?'/?open=maintenance&id='+encodeURIComponent(notice.followup.id):'/?open=work'}),context:'Trabajo',alertKey:notice.key,scheduledAt:notice.scheduledAt,expiresAt:notice.expiresAt,urgency:'high',signal});
    }
}

async function checkChargingAlerts({signal=null}={}) {
    if(!supabase)return;
    const now=new Date(),rows=await schedulerDocuments.load({signal});
    const due=rows.flatMap(row=>chargingNotificationCandidates(row.data?.lifecycle_charging,now).map(notice=>({userId:row.user_id,notice})));
    if(!due.length)return;
    const probe=await withAbortSignal(supabase.from('notification_delivery_log').select('id,receipt_token_hash').limit(1),signal);
    if(probe.error)throw new Error('No se confirmó la deduplicación de avisos de cargas.');
    notificationHistorySchemaAvailable=true;notificationTelemetrySchemaAvailable=true;
    const subs=await withAbortSignal(supabase.from('push_subscriptions').select('id,user_id,subscription,device_name,created_at').in('user_id',[...new Set(due.map(n=>n.userId))]),signal);
    if(subs.error)throw new Error('No se pudieron cargar los dispositivos para avisos de cargas.');
    const grouped=groupSubscriptionsByUser(subs.data||[]);
    for(const {userId,notice} of due) {
        throwIfAborted(signal);
        await sendPushToSubscriptions({userId,subscriptions:grouped[userId]||[],payload:JSON.stringify({title:notice.title,body:notice.body,url:`/?open=charging&id=${encodeURIComponent(notice.deviceId)}`}),context:'Cargas',alertKey:notice.key,scheduledAt:notice.scheduledAt,expiresAt:notice.expiresAt,urgency:'high',signal});
    }
}

async function runScheduledAlertChecks({
    forceAll = false,
    trigger = 'scheduler'
} = {}) {
    if (scheduledAlertCheckRunning) {
        console.warn('[Alert Scheduler] Se omitió un ciclo porque el anterior todavía está en ejecución.');
        notificationRuntimeState.skippedCycles += 1;
        notificationRuntimeState.lastSkippedAt = new Date().toISOString();
        return {
            skipped: true,
            reason: 'already-running'
        };
    }

    scheduledAlertCheckRunning = true;
    notificationRuntimeState.running = true;
    notificationRuntimeState.lastAttemptAt = new Date().toISOString();
    notificationRuntimeState.lastTrigger = trigger;
    const startedAt = Date.now();
    const engineResults = {};
    const errors = [];

    try {
        const engines = [
            [
                'retry',
                signal => retryUndeliveredPushes(Date.now(), { signal }),
                PUSH_RETRY_ENGINE_TIMEOUT_MS
            ],
            [
                'recurring',
                signal => checkAndSendRobotReminders(forceAll, { signal }),
                SCHEDULER_ENGINE_TIMEOUT_MS
            ],
            [
                'configured',
                signal => checkAndSendAllAlerts(forceAll, { signal }),
                SCHEDULER_ENGINE_TIMEOUT_MS
            ],
            [
                'work',
                signal => checkWorkAlerts({signal}),
                SCHEDULER_ENGINE_TIMEOUT_MS
            ],
            [
                'charging',
                signal => checkChargingAlerts({signal}),
                SCHEDULER_ENGINE_TIMEOUT_MS
            ]
        ];

        for (const [name, run, timeoutMs] of engines) {
            try {
                const details = await runWithTimeout(
                    run,
                    timeoutMs,
                    `El motor '${name}'`
                );
                engineResults[name] = {
                    ok: true,
                    completedAt: new Date().toISOString(),
                    ...(name === 'retry' ? { details } : {})
                };
            } catch (error) {
                const timedOut = error instanceof OperationTimeoutError;
                engineResults[name] = {
                    ok: false,
                    timedOut,
                    completedAt: new Date().toISOString()
                };
                if (timedOut) {
                    notificationRuntimeState.lastTimeoutAt = new Date().toISOString();
                    notificationRuntimeState.timeoutCount += 1;
                }
                errors.push(error);
                console.error(`[Alert Scheduler] Falló el motor '${name}':`, error);
            }
        }

        await recoverStalePendingDeliveries().catch(error => {
            console.error('[Push] Falló la recuperación de envíos pendientes:', error);
        });
        await cleanupNotificationHistory().catch(error => {
            console.error('[Push] Falló la limpieza programada del historial:', error);
        });

        notificationRuntimeState.engines = engineResults;
        notificationRuntimeState.lastDurationMs = Date.now() - startedAt;

        if (errors.length > 0) {
            notificationRuntimeState.lastFailureAt = new Date().toISOString();
            notificationRuntimeState.consecutiveFailures += 1;
            throw new AggregateError(errors, 'Uno o más motores de notificaciones fallaron.');
        }

        notificationRuntimeState.lastSuccessAt = new Date().toISOString();
        notificationRuntimeState.consecutiveFailures = 0;
        return {
            skipped: false,
            trigger,
            forceAll,
            durationMs: notificationRuntimeState.lastDurationMs,
            engines: engineResults
        };
    } finally {
        scheduledAlertCheckRunning = false;
        notificationRuntimeState.running = false;
    }
}

const scheduledAlertTimer = setInterval(() => {
    runScheduledAlertChecks().catch(error => {
        console.error('[Alert Scheduler] Error no controlado:', error);
    });
}, 5 * 60 * 1000);
scheduledAlertTimer.unref?.();

// Ejecutar un primer control poco después de cada despliegue/reinicio.
const initialAlertTimer = setTimeout(() => {
    runScheduledAlertChecks({ trigger: 'startup' }).catch(error => {
        console.error('[Alert Scheduler] Error en control inicial:', error);
    });
}, 10 * 1000);
initialAlertTimer.unref?.();

// ==========================================================================
// Motor Unificado y Dinámico de Alertas (Gestor de Alertas)
// ==========================================================================
async function checkAndSendAllAlerts(forceAll = false, { signal = null } = {}) {
    if (!supabase) {
        throw new Error('Supabase no está disponible para el motor de alertas configuradas.');
    }
    throwIfAborted(signal);
    try {
        const { year, month, day, hour, minutes, dayOfWeek, dateStr } = getArgentinaTime();
        const schedulerNow = new Date();

        let usersData = await schedulerDocuments.load({ signal });
        const subscriptionClients=await loadSubscriptionClients(usersData,signal);
        if (!forceAll) {
            const renewalResult = await subscriptionRenewals.run(usersData,{signal,now:schedulerNow,clientStates:subscriptionClients});
            if (renewalResult.summary.failed) console.error(`[Subscription Renewals] ${renewalResult.summary.failed} occurrence(s) could not be recorded; retained for retry.`);
            for (const id of renewalResult.changed) schedulerDocuments.forget(id);
            if (renewalResult.changed.size) usersData = await schedulerDocuments.load({signal});
        }
        throwIfAborted(signal);
        const { data: subs, error: subError } = await withAbortSignal(
            supabase.from('push_subscriptions').select('*'),
            signal
        );
        throwIfAborted(signal);

        if (subError) throw subError;

        const tradingEventsByUser = await loadTradingEventProjection(signal);
        throwIfAborted(signal);

        console.log(`[Notification Engine] Tick: checking configured notifications (forceAll: ${forceAll}). Time in Argentina: ${String(hour).padStart(2, '0')}:${String(minutes).padStart(2, '0')}, Day: ${dayOfWeek}, Date: ${dateStr}. Subscriptions found: ${subs ? subs.length : 0}`);

        if (!usersData || usersData.length === 0) return;

        // Agrupar por usuario y endpoint. Se conserva la fila más reciente de cada dispositivo.
        const subsByUser = groupSubscriptionsByUser(subs || []);
        await cleanupDuplicateSubscriptions(subsByUser);

        for (const userRow of usersData) {
            throwIfAborted(signal);
            const userId = userRow.user_id;
            const userSubs = subsByUser[userId] || [];

            const rawData = userRow.data || {};
            // Parsear campos si vienen en formato string JSON
            const data = {};
            Object.keys(rawData).forEach(key => {
                const val = rawData[key];
                if (typeof val === 'string' && (val.startsWith('{') || val.startsWith('['))) {
                    try { data[key] = JSON.parse(val); } catch(e) { data[key] = val; }
                } else {
                    data[key] = val;
                }
            });

            // Cargar o inicializar alerts_config
            let alertsConfig = {};
            if (data.alerts_config) {
                try {
                    alertsConfig = typeof data.alerts_config === 'string' ? JSON.parse(data.alerts_config) : data.alerts_config;
                } catch(e) {}
            }

            const gymSupplements = parseJsonValue(data.gym_supplements, {});
            const oldReminders = gymSupplements?.custom_reminders || {};
            const hygieneTrackerData = parseJsonValue(data.hygiene_tracker_data, {});
            const subscriptionRegistry = getSubscriptionRegistry(data);
            ensureAlertConfigs(alertsConfig, oldReminders);
            const recurringReminderMap = ensureRecurringReminderConfigs(
                alertsConfig,
                oldReminders
            );
            ensureCustomTrackerAlertConfigs(
                alertsConfig,
                hygieneTrackerData
            );
            const stateReminderAlertKeys = new Set(
                getStateReminderEntries(hygieneTrackerData)
                    .map(entry => entry.alertKey)
            );
            ensureVehicleCatalogAlertConfigs(
                alertsConfig,
                parseJsonValue(data.vehicle_tracker_data, {})
            );
            ensureSubscriptionAlertConfigs(alertsConfig, subscriptionRegistry, subscriptionClients.get(userId)||[], dateStr);

            // Inicializar log de envíos diarios si no existe
            if (!data.alerts_sent_log) {
                data.alerts_sent_log = {};
            }

            let dataChanged = false;
            const sentLogUpdates = {};

            for (const notice of appointmentNotificationCandidates(data.lifecycle_appointments, schedulerNow)) {
                throwIfAborted(signal);
                if(Object.hasOwn(data.alerts_sent_log,notice.key))continue;
                const result=await sendPushToSubscriptions({userId,subscriptions:userSubs,
                    payload:JSON.stringify({title:notice.title,body:notice.body,url:'/?open=appointment&id='+encodeURIComponent(notice.event.id)}),
                    context:'Turno de Salud',alertKey:notice.key,scheduledAt:notice.scheduledAt,expiresAt:notice.expiresAt,urgency:'high',signal});
                if(result.successCount>0){sentLogUpdates[notice.key]=dateStr;dataChanged=true;}
            }

            for (const notice of dueFacultyNotices(data.lifecycle_faculty, schedulerNow)) {
                throwIfAborted(signal);
                if (Object.hasOwn(data.alerts_sent_log, notice.alertKey)) continue;
                const payload = JSON.stringify({ title: `🎓 ${notice.event.name}`,
                    body: `${notice.subject.name} · ${notice.event.date} a las ${notice.event.time} · ${notice.event.type === 'tp' ? 'Entrega' : 'Evaluación'}.`,
                    url: `/?open=faculty&id=${encodeURIComponent(notice.event.id)}` });
                const result = await sendPushToSubscriptions({ userId, subscriptions:userSubs, payload,
                    context:'Aviso académico', alertKey:notice.alertKey, scheduledAt:notice.scheduledAt,
                    expiresAt:notice.expiresAt, urgency:'high', signal });
                if(result.successCount > 0) { sentLogUpdates[notice.alertKey]=dateStr; dataChanged=true; }
            }

            const tradingSentLogUpdates = await sendDueTradingEventAlerts({
                userId,
                userData: data,
                tradingEvents: tradingEventsByUser instanceof Map
                    ? (tradingEventsByUser.get(userId) || [])
                    : null,
                subscriptions: userSubs,
                forceAll,
                signal
            });
            if (Object.keys(tradingSentLogUpdates).length > 0) {
                Object.assign(sentLogUpdates, tradingSentLogUpdates);
                dataChanged = true;
            }

            // Procesar cada alerta definida
            for (const key of Object.keys(alertsConfig)) {
                throwIfAborted(signal);
                if (key === RECURRING_REMINDERS_FIELD) continue;
                const conf = alertsConfig[key];
                if (!conf || !conf.enabled || conf.paused) continue;
                // Estas alertas dependen de intervalos desde el último envío,
                // no de una hora diaria. Se procesan en el motor repetitivo.
                if (
                    key === 'robot'
                    || key === 'very_urgent_tasks'
                    || stateReminderAlertKeys.has(key)
                ) continue;

                // Se conserva ayer únicamente para horarios que cruzan medianoche
                // dentro de la ventana corta de frescura (por ejemplo 23:55 -> 00:05).
                const candidates = [];

                // 1. Ayer
                const yesterdayDate = new Date(year, month - 1, day - 1);
                const yesterdayYear = yesterdayDate.getFullYear();
                const yesterdayMonth = String(yesterdayDate.getMonth() + 1).padStart(2, '0');
                const yesterdayDay = String(yesterdayDate.getDate()).padStart(2, '0');
                const yesterdayDateStr = `${yesterdayYear}-${yesterdayMonth}-${yesterdayDay}`;
                const yesterdayDayOfWeek = (dayOfWeek + 6) % 7;
                if (!forceAll) {
                    candidates.push({
                        dateStr: yesterdayDateStr,
                        year: yesterdayYear,
                        month: yesterdayDate.getMonth() + 1,
                        day: yesterdayDate.getDate(),
                        dayOfWeek: yesterdayDayOfWeek
                    });
                }

                // 2. Hoy
                candidates.push({
                    dateStr: dateStr,
                    year,
                    month,
                    day,
                    dayOfWeek: dayOfWeek
                });

                for (const candidate of candidates) {
                    const usesItemLevelLog = key === 'projects_check' || key === 'tareas_urgentes_check';

                    // Si es una alerta periódica/recurrente, verificar día de la semana
                    const isRecurring = recurringReminderMap.has(key);
                    if (
                        isRecurring
                        && !forceAll
                        && !recurringScheduleMatchesCandidate(
                            conf.schedule || { type: 'weekly', days: conf.days || [] },
                            candidate
                        )
                    ) continue;

                    const alertTimes = (Array.isArray(conf.times) && conf.times.length > 0)
                        ? conf.times
                        : [conf.time || '23:00'];

                    let activeTime = null;
                    let activeDeliveryKey = key;
                    let timedWindow = null;

                    for (const timeSlot of alertTimes) {
                        const slotLogKey = alertTimes.length > 1 ? `${key}@${timeSlot}` : key;
                        const alreadySent = !forceAll && !usesItemLevelLog && (
                            data.alerts_sent_log[slotLogKey] === candidate.dateStr
                            || wasSentForDate(userId, slotLogKey, candidate.dateStr)
                            || (alertTimes.length === 1 && (
                                data.alerts_sent_log[key] === candidate.dateStr
                                || wasSentForDate(userId, key, candidate.dateStr)
                            ))
                        );
                        if (alreadySent) continue;

                        const windowCheck = createTimedNotificationWindow({
                            dateStr: candidate.dateStr,
                            time: timeSlot,
                            now: schedulerNow,
                            graceMinutes: TIMED_NOTIFICATION_GRACE_MINUTES,
                            force: forceAll
                        });
                        if (windowCheck?.due) {
                            activeTime = timeSlot;
                            activeDeliveryKey = slotLogKey;
                            timedWindow = windowCheck;
                            break;
                        }
                    }

                    if (!activeTime && !forceAll) continue;

                    const deliveryWindow = forceAll
                        ? createPushDeliveryPolicy({
                            now: schedulerNow,
                            ttlSeconds: DEFAULT_PUSH_TTL_SECONDS,
                            urgency: 'high'
                        })
                        : timedWindow;
                    const getCandidateDaysElapsed = value => getDaysElapsed(
                        value,
                        candidate.dateStr
                    );
                    const getCandidateDaysUntil = value => getDaysUntil(
                        value,
                        candidate.dateStr
                    );

                    let shouldNotify = false;
                    let title = '';
                    let body = '';

                    const parseJSONField = (field, defaultVal) => {
                        if (!field) return defaultVal;
                        if (typeof field === 'string') {
                            try {
                                return JSON.parse(field);
                            } catch (e) {
                                console.error(`[Alert Engine] Error parsing JSON field:`, e);
                                return defaultVal;
                            }
                        }
                        return field;
                    };

                    const hygieneData = hygieneTrackerData;
                    const groomingData = parseJSONField(data.groomingData_v2, {});
                    const healthData = parseJSONField(data.health_medical_data, {});
                    const dentista = healthData.dentista || {};
                    const maintenanceLog = parseJSONField(data.vehicle_maintenance_log, []);
                    const vehicleTrackerData = parseJSONField(data.vehicle_tracker_data, {});
                    const currentOdo = Number(data.vehicle_odometer) || 0;
                    const gymSupplements = parseJSONField(data.gym_supplements, {});

                    const recurringReminder = recurringReminderMap.get(key);
                    const vehicleCatalogNotification = recurringReminder
                        ? null
                        : buildVehicleCatalogNotification(
                            key,
                            vehicleTrackerData,
                            currentOdo,
                            getCandidateDaysElapsed,
                            getCandidateDaysUntil
                        );
                    const customTrackerNotification = recurringReminder || vehicleCatalogNotification?.handled
                        ? null
                        : buildCustomTrackerNotification(
                            key,
                            hygieneData,
                            getCandidateDaysElapsed
                        );
                    if (recurringReminder) {
                        shouldNotify = true;
                        title = recurringReminder.title;
                        body = recurringReminder.body;
                    } else if (vehicleCatalogNotification?.handled) {
                        shouldNotify = vehicleCatalogNotification.shouldNotify === true;
                        title = vehicleCatalogNotification.title;
                        body = vehicleCatalogNotification.body;
                    } else if (customTrackerNotification?.handled) {
                        shouldNotify = customTrackerNotification.shouldNotify === true;
                        title = customTrackerNotification.title;
                        body = customTrackerNotification.body;
                    } else {
                        switch(key) {
                        // Higiene
                        case 'esponja_africana':
                            if (hygieneData.esponja_africana) {
                                const val = hygieneData.esponja_africana;
                                const history = Array.isArray(val) ? val : [val];
                                if (history.length > 0) {
                                    const elapsed = getCandidateDaysElapsed(history[0]);
                                    const limit = sharedRules.hygiene?.esponja_africana?.limits?.red || 30;
                                    if (elapsed >= limit) { shouldNotify = true; title = '🧼 Esponja Africana'; body = `Pasaron ${elapsed} días, recordá lavarla.`; }
                                }
                            }
                            break;
                        case 'toalla_mano':
                            if (hygieneData.toalla_mano) {
                                const elapsed = getCandidateDaysElapsed(hygieneData.toalla_mano);
                                const limit = sharedRules.hygiene?.toalla_mano?.limits?.red || 4;
                                if (elapsed >= limit) { shouldNotify = true; title = '🧼 Toalla de Mano'; body = `Pasaron ${elapsed} días, recordá lavarla.`; }
                            }
                            break;
                        case 'toalla_cuerpo':
                            if (hygieneData.toalla_cuerpo) {
                                const elapsed = getCandidateDaysElapsed(hygieneData.toalla_cuerpo);
                                const limit = sharedRules.hygiene?.toalla_cuerpo?.limits?.red || 8;
                                if (elapsed >= limit) { shouldNotify = true; title = '🧼 Toalla de Cuerpo'; body = `Pasaron ${elapsed} días, recordá lavarla.`; }
                            }
                            break;
                        case 'sabanas':
                            if (hygieneData.sabanas) {
                                const elapsed = getCandidateDaysElapsed(hygieneData.sabanas);
                                const limit = sharedRules.hygiene?.sabanas?.limits?.red || 8;
                                if (elapsed >= limit) { shouldNotify = true; title = '🧼 Sábanas'; body = `Pasaron ${elapsed} días, recordá lavarlas.`; }
                            }
                            break;
                        case 'funda_almohada':
                            if (hygieneData.funda_almohada) {
                                const elapsed = getCandidateDaysElapsed(hygieneData.funda_almohada);
                                const limit = sharedRules.hygiene?.funda_almohada?.limits?.red || 4;
                                if (elapsed >= limit) { shouldNotify = true; title = '🧼 Funda de Almohada'; body = `Pasaron ${elapsed} días, recordá lavarla.`; }
                            }
                            break;
                        case 'alfombra_bano':
                            if (hygieneData.alfombra_bano) {
                                const elapsed = getCandidateDaysElapsed(hygieneData.alfombra_bano);
                                const limit = sharedRules.hygiene?.alfombra_bano?.limits?.red || 15;
                                if (elapsed >= limit) { shouldNotify = true; title = '🧼 Alfombra de Baño'; body = `Pasaron ${elapsed} días, recordá lavarla.`; }
                            }
                            break;
                        case 'cepillo_dientes':
                            if (hygieneData.cepillo_dientes) {
                                const val = hygieneData.cepillo_dientes;
                                const history = Array.isArray(val) ? val : [val];
                                if (history.length > 0) {
                                    const elapsed = getCandidateDaysElapsed(history[0]);
                                    const limit = sharedRules.hygiene?.cepillo_dientes?.limits?.red || 90;
                                    if (elapsed >= limit) { shouldNotify = true; title = '🪥 Cepillo de Dientes'; body = `Pasaron ${elapsed} días, recordá cambiarlo.`; }
                                }
                            }
                            break;
                        case 'dentista':
                            if (dentista.lastVisit) {
                                const elapsed = getCandidateDaysElapsed(dentista.lastVisit);
                                const limit = (dentista.frequencyMonths || 6) * 30;
                                if (elapsed >= limit) { shouldNotify = true; title = '🩺 Control Dentista'; body = `Pasaron ${elapsed} días, sugerimos realizar tu visita periódica.`; }
                            }
                            break;
                        case 'compu_limpieza_int':
                            if (hygieneData.compu_limpieza_int) {
                                const val = hygieneData.compu_limpieza_int;
                                const history = Array.isArray(val) ? val : [val];
                                if (history.length > 0) {
                                    const elapsed = getCandidateDaysElapsed(history[0]);
                                    const limit = sharedRules.hygiene?.compu_limpieza_int?.limits?.red || 180;
                                    if (elapsed >= limit) { shouldNotify = true; title = '💻 Computadora (Limpieza Int.)'; body = `Pasaron ${elapsed} días, recordá limpiar tu PC por dentro.`; }
                                }
                            }
                            break;
                        case 'compu_pasta_termica':
                            if (hygieneData.compu_pasta_termica) {
                                const val = hygieneData.compu_pasta_termica;
                                const history = Array.isArray(val) ? val : [val];
                                if (history.length > 0) {
                                    const elapsed = getCandidateDaysElapsed(history[0]);
                                    const limit = sharedRules.hygiene?.compu_pasta_termica?.limits?.red || 360;
                                    if (elapsed >= limit) { shouldNotify = true; title = '🧪 Computadora (Pasta Térmica)'; body = `Pasaron ${elapsed} días, recordá cambiar la pasta térmica de tu PC.`; }
                                }
                            }
                            break;
                        case 'botella_vidrio':
                            if (hygieneData.botella_vidrio) {
                                const val = hygieneData.botella_vidrio;
                                const history = Array.isArray(val) ? val : [val];
                                if (history.length > 0) {
                                    const elapsed = getCandidateDaysElapsed(history[0]);
                                    const limit = sharedRules.hygiene?.botella_vidrio?.limits?.red || 30;
                                    if (elapsed >= limit) {
                                        shouldNotify = true;
                                        title = '💧 Botella de Vidrio';
                                        body = `Pasaron ${elapsed} días, recordá lavar la botella.`;
                                    }
                                }
                            }
                            break;


                        // Cuidado Corporal
                        case 'pelo':
                            const peloHistory = groomingData.pelo || [];
                            if (peloHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(peloHistory[0]);
                                const limit = sharedRules.grooming?.pelo?.limits?.red || 20;
                                if (elapsed >= limit) { shouldNotify = true; title = '💇 Corte de Pelo'; body = `Ya pasaron ${elapsed} días, te deberías cortar el pelo.`; }
                            }
                            break;
                        case 'barba':
                            const barbaHistory = groomingData.barba || [];
                            if (barbaHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(barbaHistory[0]);
                                const limit = sharedRules.grooming?.barba?.limits?.red || 4;
                                if (elapsed >= limit) { shouldNotify = true; title = '🧔 Afeitado de Barba'; body = `Sugerencia de afeitado (pasaron ${elapsed} días).`; }
                            }
                            break;
                        case 'axilas':
                            const axilasHistory = groomingData.axilas || [];
                            if (axilasHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(axilasHistory[0]);
                                const limit = sharedRules.grooming?.axilas?.limits?.red || 30;
                                if (elapsed >= limit) { shouldNotify = true; title = '🪒 Depilación Axilas'; body = `Tiempo de rebajar el vello (hace ${elapsed} días).`; }
                            }
                            break;
                        case 'hoja_gillette':
                            const gilletteHistory = groomingData.hoja_gillette || [];
                            if (gilletteHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(gilletteHistory[0]);
                                const limit = sharedRules.grooming?.hoja_gillette?.limits?.red || 30;
                                if (elapsed >= limit) { shouldNotify = true; title = '🪒 Hoja Gillette'; body = `Sugerimos cambiar la hoja (pasaron ${elapsed} días).`; }
                            }
                            break;
                        case 'pecho_panza':
                            const ppHistory = groomingData.pecho_panza || [];
                            if (ppHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(ppHistory[0]);
                                const limit = sharedRules.grooming?.pecho_panza?.limits?.red || 60;
                                if (elapsed >= limit) { shouldNotify = true; title = '✂️ Depilación: Pecho y Panza'; body = `Ya pasaron ${elapsed} días, recordá depilarte pecho y panza.`; }
                            }
                            break;
                        case 'brazos':
                            const brazosHistory = groomingData.brazos || [];
                            if (brazosHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(brazosHistory[0]);
                                const limit = sharedRules.grooming?.brazos?.limits?.red || 180;
                                if (elapsed >= limit) { shouldNotify = true; title = '✂️ Depilación: Brazos'; body = `Ya pasaron ${elapsed} días, recordá depilarte los brazos.`; }
                            }
                            break;
                        case 'piernas':
                            const piernasHistory = groomingData.piernas || [];
                            if (piernasHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(piernasHistory[0]);
                                const limit = sharedRules.grooming?.piernas?.limits?.red || 120;
                                if (elapsed >= limit) { shouldNotify = true; title = '✂️ Depilación: Piernas'; body = `Ya pasaron ${elapsed} días, recordá depilarte las piernas.`; }
                            }
                            break;
                        case 'intimas':
                            const intimasHistory = groomingData.intimas || [];
                            if (intimasHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(intimasHistory[0]);
                                const limit = sharedRules.grooming?.intimas?.limits?.red || 30;
                                if (elapsed >= limit) { shouldNotify = true; title = '✂️ Depilación: Zonas Íntimas'; body = `Ya pasaron ${elapsed} días, recordá depilarte las zonas íntimas.`; }
                            }
                            break;
                        case 'unas_manos':
                            const unasManosHistory = groomingData.unas_manos || [];
                            if (unasManosHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(unasManosHistory[0]);
                                const limit = sharedRules.grooming?.unas_manos?.limits?.red || 18;
                                if (elapsed >= limit) { shouldNotify = true; title = '💅 Cortar Uñas de Manos'; body = `Pasaron ${elapsed} días, recordá cortarte las uñas de las manos.`; }
                            }
                            break;
                        case 'unas_pies':
                            const unasPiesHistory = groomingData.unas_pies || [];
                            if (unasPiesHistory.length > 0) {
                                const elapsed = getCandidateDaysElapsed(unasPiesHistory[0]);
                                const limit = sharedRules.grooming?.unas_pies?.limits?.red || 50;
                                if (elapsed >= limit) { shouldNotify = true; title = '👣 Cortar Uñas de Pies'; body = `Pasaron ${elapsed} días, recordá cortarte las uñas de los pies.`; }
                            }
                            break;

                        // Lentes
                        case 'lenses_droplets':
                            if (data.systaneDate) {
                                const elapsed = getCandidateDaysElapsed(data.systaneDate);
                                const limit = sharedRules.lenses?.systane || 90;
                                if (elapsed >= limit) { shouldNotify = true; title = '👁️ Gotas de Ojos'; body = `Systane abierta hace ${elapsed} días, sugerimos cambiarla.`; }
                            }
                            break;
                        case 'lenses_case':
                            if (data.caseDate) {
                                const elapsed = getCandidateDaysElapsed(data.caseDate);
                                const limit = sharedRules.lenses?.case || 90;
                                if (elapsed >= limit) { shouldNotify = true; title = '👁️ Estuche de Lentes'; body = `Estuche en uso hace ${elapsed} días, sugerimos cambiarlo.`; }
                            }
                            break;
                        case 'lenses_solution':
                            if (data.solutionDate) {
                                const elapsed = getCandidateDaysElapsed(data.solutionDate);
                                const limit = sharedRules.lenses?.solution || 90;
                                if (elapsed >= limit) { shouldNotify = true; title = '👁️ Solución de Lentes'; body = `Solución abierta hace ${elapsed} días, sugerimos cambiarla.`; }
                            }
                            break;
                        case 'lenses_replace':
                            if (data.lensDate) {
                                const elapsed = getCandidateDaysElapsed(data.lensDate);
                                const limit = sharedRules.lenses?.lenses || 60;
                                if (elapsed >= limit) { shouldNotify = true; title = '👁️ Reemplazo de Lentes'; body = `Lentes en uso hace ${elapsed} días, sugerimos cambiarlos.`; }
                            }
                            break;
                        case 'glasses_cloth_wash':
                            if (data.clothWashDate) {
                                const elapsed = getCandidateDaysElapsed(data.clothWashDate);
                                const limit = sharedRules.lenses?.clothWash || 15;
                                if (elapsed >= limit) { shouldNotify = true; title = '👓 Lavado Paño Anteojos'; body = `Gamuza en uso hace ${elapsed} días, sugerimos lavarla.`; }
                            }
                            break;
                        case 'glasses_cloth_replace':
                            if (data.clothChangeDate) {
                                const elapsed = getCandidateDaysElapsed(data.clothChangeDate);
                                const limit = sharedRules.lenses?.clothChange || 270;
                                if (elapsed >= limit) { shouldNotify = true; title = '👓 Reemplazo Paño Anteojos'; body = `Gamuza en uso hace ${elapsed} días, sugerimos cambiarla.`; }
                            }
                            break;

                        // Vehículo
                        case 'vehicle_oil':
                            const lastOil = maintenanceLog.find(m => m.type === 'Aceite y Filtros');
                            if (lastOil) {
                                const limitKm = sharedRules.vehicle?.oil?.km || 10000;
                                const limitDays = sharedRules.vehicle?.oil?.days || 365;
                                const remainingKm = (lastOil.km + limitKm) - currentOdo;
                                const daysElapsed = getCandidateDaysElapsed(lastOil.date);
                                const remainingDays = limitDays - (daysElapsed || 0);
                                if (remainingKm <= 0 || remainingDays <= 0) { shouldNotify = true; title = '🚗 Aceite y Filtros'; body = 'Mantenimiento urgente de Aceite y Filtros sugerido.'; }
                            }
                            break;
                        case 'vehicle_align':
                            const lastAlign = maintenanceLog.find(m => m.type === 'Alineación & Balanceo');
                            if (lastAlign) {
                                const limitKm = sharedRules.vehicle?.align?.km || 10000;
                                const remainingKm = (lastAlign.km + limitKm) - currentOdo;
                                if (remainingKm <= 0) { shouldNotify = true; title = '🚗 Alineación & Balanceo'; body = 'Alineación & Balanceo vencido.'; }
                            }
                            break;
                        case 'vehicle_rot':
                            const lastRot = maintenanceLog.find(m => m.type === 'Rotación de Neumáticos');
                            if (lastRot) {
                                const limitKm = sharedRules.vehicle?.rot?.km || 10000;
                                const remainingKm = (lastRot.km + limitKm) - currentOdo;
                                if (remainingKm <= 0) { shouldNotify = true; title = '🚗 Rotación de Neumáticos'; body = 'Rotación de Neumáticos vencida.'; }
                            }
                            break;
                        case 'vehicle_replace':
                            const lastReplace = maintenanceLog.find(m => m.type === 'Reemplazo de Neumáticos');
                            if (lastReplace) {
                                const limitKm = sharedRules.vehicle?.replace?.km || 60000;
                                const remainingKm = (lastReplace.km + limitKm) - currentOdo;
                                if (remainingKm <= 0) { shouldNotify = true; title = '🚗 Reemplazo de Neumáticos'; body = 'Cambio de Neumáticos vencido.'; }
                            }
                            break;
                        case 'vehicle_issues_check':
                            const activeIssuesList = data.vehicle_issues || [];
                            const highCount = activeIssuesList.filter(i => i.urgency === 'alta' && !i.resolvedAt).length;
                            if (highCount > 0) {
                                const sample = activeIssuesList.find(i => i.urgency === 'alta' && !i.resolvedAt);
                                shouldNotify = true;
                                title = '🚗 Fallas del Auto';
                                body = `Tenés ${highCount} fallas urgentes pendientes (ej: ${sample.title}).`;
                            }
                            break;
                        case 'vehicle_docs_check':
                            const tracker = vehicleTrackerData;
                            const documentReminder = buildVehicleDocumentNotification(tracker, getCandidateDaysUntil);
                            if (documentReminder) {
                                shouldNotify = true;
                                title = documentReminder.title;
                                body = documentReminder.body;
                            }
                            break;
                        case 'vehicle_fluids_check':
                            const trk = vehicleTrackerData;
                            const maintenanceReminder = buildVehicleMaintenanceNotification(
                                trk,
                                sharedRules,
                                getCandidateDaysElapsed,
                                getCandidateDaysUntil
                            );
                            if (maintenanceReminder) {
                                shouldNotify = true;
                                title = maintenanceReminder.title;
                                body = maintenanceReminder.body;
                            }
                            break;

                        // Nutrición & Suplementos
                        case 'vitamina_d':
                            if (gymSupplements.vit_d_tracking?.paused) break;
                            const vitDHistory = gymSupplements.vit_d_history || [];
                            if (vitDHistory.length > 0) {
                                const lastTakeStr = getPauseAdjustedDate(gymSupplements.vit_d_tracking, vitDHistory[0].date);
                                const lastParts = lastTakeStr.split('T')[0].split('-');
                                if (lastParts.length === 3) {
                                    const interval = gymSupplements.vit_d_days_interval || 30;
                                    const nextTakeDate = new Date(Date.UTC(parseInt(lastParts[0]), parseInt(lastParts[1]) - 1, parseInt(lastParts[2]) + interval));
                                    const nextTakeStr = nextTakeDate.toISOString().split('T')[0];
                                    const remainingDays = getCandidateDaysUntil(nextTakeStr);
                                    if (remainingDays !== null && remainingDays <= 0) {
                                        shouldNotify = true;
                                        title = '💊 Vitamina D';
                                        body = `Debes tomar tu suplemento ahora (${remainingDays === 0 ? 'hoy te toca' : 'vencido hace ' + Math.abs(remainingDays) + ' días'}).`;
                                    }
                                }
                            }
                            break;
                        // Otros
                        case 'robot':
                            const robotReminder = buildRobotDirtyNotification(hygieneData.robot_cleaner, schedulerNow);
                            if (robotReminder) {
                                shouldNotify = true;
                                title = robotReminder.title;
                                body = robotReminder.body;
                            }
                            break;
                        case 'workana':
                            const sub = data.projectPulseSubscription;
                            if (sub && sub.startDate && sub.cycle) {
                                const start = new Date(sub.startDate + 'T12:00:00');
                                const expiry = new Date(start);
                                expiry.setMonth(expiry.getMonth() + parseInt(sub.cycle));
                                const diffDays = getCandidateDaysUntil(expiry.toISOString());
                                
                                if (diffDays <= 7 && diffDays > 2) {
                                    shouldNotify = true;
                                    title = '💳 Suscripción Workana';
                                    body = `Che, en ${diffDays} días tu suscripción va a vencer, acordate de renovarla o de hacer algo al respecto.`;
                                } else if (diffDays <= 2) {
                                    shouldNotify = true;
                                    title = '💳 Suscripción Workana';
                                    body = `${formatExpiryStatus('Tu suscripción de Workana', diffDays)} (${expiry.toLocaleDateString('es-AR')}).`;
                                }
                            }
                            break;
                        default:
                            if (key.startsWith('sub_')) {
                                const reg = subscriptionRegistry.subscriptions || [];
                                const subId = key.replace(/^sub_/, '');
                                const targetSub = reg.find(s => s.id === subId);
                                if (targetSub && targetSub.status === 'active' && targetSub.alert?.enabled !== false) {
                                    const renewal = new Date(targetSub.nextRenewalDate + 'T12:00:00');
                                    const diffDays = getCandidateDaysUntil(renewal.toISOString());
                                    if (subscriptionNoticeDue(targetSub,diffDays)) {
                                        shouldNotify = true;
                                        const clientLabel=targetSub.clientId ? ' del cliente' : '';
                                        title = `💳 Suscripción${clientLabel}: ${targetSub.name}`;
                                        body = diffDays === 0
                                            ? `Tu suscripción a ${targetSub.name} vence o renueva hoy.`
                                            : `Tu suscripción a ${targetSub.name} vence o renueva en ${diffDays} días (${targetSub.nextRenewalDate}).`;
                                        if (targetSub.billingMode === 'trial') {
                                            body = diffDays === 0 ? 'La prueba gratuita termina hoy. Decidí si continuar o cancelarla en el proveedor.'
                                                : `La prueba gratuita termina en ${diffDays} días (${targetSub.nextRenewalDate}). Decidí si continuar.`;
                                        } else if (targetSub.billingMode === 'free') {
                                            body = `Seguimiento de suscripción gratuita: próxima renovación ${targetSub.nextRenewalDate}.`;
                                        }
                                    }
                                }
                            }
                            break;
                        case 'projects_check':
                            const projectsData = typeof data.projectPulseData === 'string'
                                ? JSON.parse(data.projectPulseData || '[]')
                                : (data.projectPulseData || []);
                            
                            for (const p of projectsData) {
                                if (isProjectDeliveryPending(p)) {
                                    const now = new Date();
                                    const deadline = new Date(p.deadline);
                                    const accepted = new Date(p.accepted);
                                    const remainingMs = deadline - now;
                                    const totalMs = deadline - accepted;
                                    
                                    if (totalMs > 0) {
                                        const remPct = (remainingMs / totalMs) * 100;
                                        let state = 'green';
                                        let stateLabel = '';
                                        if (remainingMs <= 0 || remPct <= 10) {
                                            state = 'red';
                                            stateLabel = 'CRÍTICO';
                                        } else if (remPct <= 30) {
                                            state = 'orange';
                                            stateLabel = 'NARANJA';
                                        } else if (remPct <= 50) {
                                            state = 'yellow';
                                            stateLabel = 'AMARILLO';
                                        }
                                        
                                        if (state !== 'green') {
                                            const baseLogKey = `project_${p.id}_${state}`;
                                            const logKey = alertTimes.length > 1
                                                ? `${baseLogKey}@${activeTime}`
                                                : baseLogKey;
                                            if (
                                                forceAll
                                                || (
                                                    data.alerts_sent_log[logKey] !== candidate.dateStr
                                                    && !wasSentForDate(userId, logKey, candidate.dateStr)
                                                )
                                            ) {
                                                const projTitle = `💼 Proyecto: ${p.project}`;
                                                const daysRemaining = Math.max(0, Math.floor(remainingMs / 86400000));
                                                const projBody = `El proyecto de ${p.client} se encuentra en estado ${stateLabel}. Quedan ${daysRemaining} días.`;
                                                
                                                console.log(`[Notification Dispatch] Preparando push de proyecto '${projTitle}' para usuario ${userId}`);
                                                const payload = JSON.stringify({
                                                    title: projTitle,
                                                    body: projBody,
                                                    url: `/?open=project&id=${encodeURIComponent(p.id)}`
                                                });

                                                const result = await sendPushToSubscriptions({
                                                    userId,
                                                    subscriptions: userSubs,
                                                    payload,
                                                    context: `proyecto ${p.id}`,
                                                    alertKey: logKey,
                                                    delayMs: 250,
                                                    scheduledAt: deliveryWindow.scheduledAt,
                                                    expiresAt: deliveryWindow.expiresAt,
                                                    urgency: 'high',
                                                    signal
                                                });

                                                if (!forceAll && result.successCount > 0) {
                                                    rememberSentForDate(userId, logKey, candidate.dateStr);
                                                    data.alerts_sent_log[logKey] = candidate.dateStr;
                                                    sentLogUpdates[logKey] = candidate.dateStr;
                                                    dataChanged = true;
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            break;
                        case 'tareas_urgentes_check':
                            const tasksList = typeof data.tareas_list === 'string'
                                ? JSON.parse(data.tareas_list || '[]')
                                : (data.tareas_list || []);
                            
                            const pendingUrgentGeneral = tasksList.filter(t => !t.completed && t.urgency === 'urgente');

                            const projectsDataForTasks = typeof data.projectPulseData === 'string'
                                ? JSON.parse(data.projectPulseData || '[]')
                                : (data.projectPulseData || []);
                            
                            const pendingUrgentProjectTasks = [];
                            for (const p of projectsDataForTasks) {
                                if (p.isArbitration) continue;
                                if (p.tasks) {
                                    const pTasks = p.tasks.filter(t => !t.completed && t.urgency === 'urgente');
                                    pTasks.forEach(t => {
                                        pendingUrgentProjectTasks.push({
                                            client: p.client,
                                            project: p.project,
                                            text: t.text,
                                            id: t.id
                                        });
                                    });
                                }
                            }

                            // Función para limpiar y truncar texto largo sin romper el mensaje
                            const formatTaskBody = (rawText) => {
                                if (!rawText) return 'Sin descripción';
                                const clean = String(rawText).replace(/\s+/g, ' ').trim();
                                if (clean.length > 140) {
                                    return clean.substring(0, 137) + '...';
                                }
                                return clean;
                            };

                            const allUrgentItems = [];

                            // 1. Tareas Generales
                            pendingUrgentGeneral.forEach(t => {
                                const catTag = t.category ? ` (${t.category})` : '';
                                allUrgentItems.push({
                                    id: `gen_${t.id || Math.random()}`,
                                    title: `📌 Tarea Urgente${catTag}`,
                                    body: formatTaskBody(t.text)
                                });
                            });

                            // 2. Tareas de Proyectos (Freelance)
                            pendingUrgentProjectTasks.forEach(t => {
                                let projLabel = '';
                                if (t.client && t.project) {
                                    projLabel = ` (${t.client} - ${t.project})`;
                                } else if (t.client) {
                                    projLabel = ` (${t.client})`;
                                } else if (t.project) {
                                    projLabel = ` (${t.project})`;
                                } else {
                                    projLabel = ' (Proyecto)';
                                }

                                if (projLabel.length > 35) {
                                    projLabel = projLabel.substring(0, 32) + '...)';
                                }

                                allUrgentItems.push({
                                    id: `proj_task_${t.id || Math.random()}`,
                                    title: `📌 Tarea Urgente${projLabel}`,
                                    body: formatTaskBody(t.text)
                                });
                            });

                            if (allUrgentItems.length > 0) {
                                for (const item of allUrgentItems) {
                                    const baseItemLogKey = `tareas_urgentes_${item.id}`;
                                    const itemLogKey = alertTimes.length > 1
                                        ? `${baseItemLogKey}@${activeTime}`
                                        : baseItemLogKey;
                                    if (
                                        forceAll
                                        || (
                                            data.alerts_sent_log[itemLogKey] !== candidate.dateStr
                                            && !wasSentForDate(userId, itemLogKey, candidate.dateStr)
                                        )
                                    ) {
                                        console.log(`[Notification Dispatch] Preparando push individual de tarea urgente '${item.title}' para usuario ${userId}`);
                                        const payload = JSON.stringify({
                                            title: item.title,
                                            body: item.body,
                                            url: `/?open=task&id=${encodeURIComponent(item.id)}`
                                        });

                                        const result = await sendPushToSubscriptions({
                                            userId,
                                            subscriptions: userSubs,
                                            payload,
                                            context: `tarea urgente ${item.id}`,
                                            alertKey: itemLogKey,
                                            delayMs: 250,
                                            scheduledAt: deliveryWindow.scheduledAt,
                                            expiresAt: deliveryWindow.expiresAt,
                                            urgency: 'high',
                                            signal
                                        });

                                        if (!forceAll && result.successCount > 0) {
                                            rememberSentForDate(userId, itemLogKey, candidate.dateStr);
                                            data.alerts_sent_log[itemLogKey] = candidate.dateStr;
                                            sentLogUpdates[itemLogKey] = candidate.dateStr;
                                            dataChanged = true;
                                        }
                                    }
                                }
                            }
                            break;
                        }
                    }

                    if (shouldNotify && title && body) {
                        console.log(`[Notification Dispatch] Preparando push de '${title}' para usuario ${userId}`);
                        let targetUrl = recurringReminderMap.has(key) ? '/?open=reminders&space=' + recurringReminderMap.get(key).workspace : '/';
                        if (key === 'vitamina_d') targetUrl = '/?open=vitamina_d';
                        else if (key === 'robot') targetUrl = '/?open=robot';
                        else if (key === 'workana') targetUrl = '/?open=subscription&id=sub_workana_plan';
                        else if (key.startsWith('sub_')) {
                            targetUrl = `/?open=subscription&id=${encodeURIComponent(key.replace(/^sub_/, ''))}`;
                        }
                        else if (key.startsWith('vehicle_')) targetUrl = '/?open=vehicle&tab=' + (key.includes('docs') ? 'docs' : 'maint');

                        const payload = JSON.stringify({
                            title: title,
                            body: body,
                            url: targetUrl
                        });

                        const result = await sendPushToSubscriptions({
                            userId,
                            subscriptions: userSubs,
                            payload,
                            context: key,
                            alertKey: activeDeliveryKey,
                            delayMs: 250,
                            scheduledAt: deliveryWindow.scheduledAt,
                            expiresAt: deliveryWindow.expiresAt,
                            urgency: 'high',
                            signal
                        });

                        if (!forceAll && result.successCount > 0) {
                            rememberSentForDate(userId, activeDeliveryKey, candidate.dateStr);
                            data.alerts_sent_log[activeDeliveryKey] = candidate.dateStr;
                            sentLogUpdates[activeDeliveryKey] = candidate.dateStr;
                            if (activeDeliveryKey !== key) {
                                rememberSentForDate(userId, `${key}@${activeTime}`, candidate.dateStr);
                                data.alerts_sent_log[`${key}@${activeTime}`] = candidate.dateStr;
                                sentLogUpdates[`${key}@${activeTime}`] = candidate.dateStr;
                            }
                            dataChanged = true;
                        }
                    }

                    // Detener la evaluación de otros candidatos para esta alerta una vez procesada
                    break;
                }
            }

            // Persistir solo el log interno del servidor para no pisar cambios del usuario.
            if (dataChanged && !forceAll) {
                try {
                    await mergeServerUserDataKeys(userId, {
                        alerts_sent_log: sentLogUpdates
                    });
                } catch (updateError) {
                    console.error(`[Alert Engine] No se pudo guardar el estado de alertas para usuario ${userId}:`, updateError.message);
                }
            }
        }
    } catch (err) {
        console.error("Error al ejecutar el motor de alertas unificadas:", err);
        throw err;
    }
}

function getDaysElapsed(dateString, referenceDateStr = getArgentinaTime().dateStr) {
    if (!dateString) return null;
    return getCalendarDayDifference(dateString, referenceDateStr);
}

function getDaysUntil(dateString, referenceDateStr = getArgentinaTime().dateStr) {
    if (!dateString) return null;
    return getCalendarDayDifference(referenceDateStr, dateString);
}

// ==========================================================================
// Recordatorios repetitivos (tarjetas pendientes y tareas muy urgentes)
// ==========================================================================
async function checkAndSendRobotReminders(forceAll = false, { signal = null } = {}) {
    if (!supabase) {
        throw new Error('Supabase no está disponible para el motor de alertas repetitivas.');
    }
    throwIfAborted(signal);
    
    try {
        const usersData = await schedulerDocuments.load({ signal });
        throwIfAborted(signal);
        const { data: subs, error: subError } = await withAbortSignal(
            supabase.from('push_subscriptions').select('*'),
            signal
        );
        throwIfAborted(signal);
        
        if (subError) throw subError;
        
        console.log(`[Interval Reminder Engine] Tick: checking pending states. Subscriptions found: ${subs ? subs.length : 0}`);
        
        if (!usersData || usersData.length === 0) return;
        
        const subsByUser = groupSubscriptionsByUser(subs || []);
        
        const now = new Date();
        
        for (const userRow of usersData) {
            throwIfAborted(signal);
            const userId = userRow.user_id;
            const data = userRow.data || {};
            
            const hygieneData = parseJsonValue(data.hygiene_tracker_data, {});
            const alertsConfig = parseJsonValue(data.alerts_config, {});
            ensureCustomTrackerAlertConfigs(alertsConfig, hygieneData);

            const sentLog = data.alerts_sent_log && typeof data.alerts_sent_log === 'object'
                ? data.alerts_sent_log
                : {};
            const sentLogUpdates = {};
            let robotDeliveryTimestamp = null;
            const stateReminders = getStateReminderEntries(hygieneData);
            const hasUnifiedRobot = stateReminders.some(reminder => reminder.alertKey === 'robot');

            for (const reminder of stateReminders) {
                throwIfAborted(signal);
                if (!reminder.active || alertsConfig[reminder.alertKey]?.enabled === false) continue;

                const intervalHours = normalizeIntervalHours(
                    alertsConfig[reminder.alertKey]?.interval_hours,
                    reminder.intervalHours
                );
                const activatedAt = new Date(reminder.activatedAt);
                if (!Number.isFinite(activatedAt.getTime())) continue;

                const logKey = `interval:${reminder.alertKey}`;
                const timeToCheck = getLatestValidDate([
                    activatedAt,
                    sentLog[logKey],
                    reminder.alertKey === 'robot' ? data.robot_last_notified_at : null,
                    getLastIntervalDelivery(userId, reminder.alertKey)
                ]) || activatedAt;
                if (!isIntervalReminderDue({
                    now,
                    lastNotifiedAt: timeToCheck,
                    intervalHours,
                    force: forceAll
                })) continue;

                const elapsedHours = Math.max(0, Math.floor((now - activatedAt) / 3_600_000));
                const elapsedText = elapsedHours >= 24
                    ? `${Math.floor(elapsedHours / 24)} día(s)`
                    : `${elapsedHours} hora(s)`;
                const result = await sendPushToSubscriptions({
                    userId,
                    subscriptions: subsByUser[userId] || [],
                    payload: JSON.stringify({
                        title: `⏰ ${reminder.name}`,
                        body: `Sigue pendiente desde hace ${elapsedText}. Marcá la tarjeta como resuelta para detener los avisos.`,
                        url: '/'
                    }),
                    context: `tarjeta pendiente ${reminder.trackerId}`,
                    alertKey: reminder.alertKey,
                    delayMs: 250,
                    urgency: 'high',
                    signal
                });

                if (!forceAll && result.successCount > 0) {
                    const deliveredAt = now.toISOString();
                    rememberIntervalDelivery(userId, reminder.alertKey, deliveredAt);
                    sentLogUpdates[logKey] = deliveredAt;
                    if (reminder.alertKey === 'robot') robotDeliveryTimestamp = deliveredAt;
                }
            }

            const robot = hygieneData.robot_cleaner;
            const isRobotEnabled = alertsConfig.robot?.enabled !== false;
            if (!hasUnifiedRobot && isRobotEnabled && robot && robot.status === 'dirty') {
                const intervalHours = normalizeIntervalHours(alertsConfig.robot?.interval_hours, 6);

                const markedDirtyAt = new Date(robot.marked_dirty_at);
                if (!Number.isFinite(markedDirtyAt.getTime())) {
                    console.warn(`[Robot Reminder] Se ignoró un ciclo inválido para usuario ${userId}.`);
                } else {
                    const timeToCheck = getLatestValidDate([
                        markedDirtyAt,
                        robot.last_notified_at,
                        data.robot_last_notified_at,
                        getLastIntervalDelivery(userId, 'robot')
                    ]) || markedDirtyAt;
                    
                    if (isIntervalReminderDue({
                        now,
                        lastNotifiedAt: timeToCheck,
                        intervalHours,
                        force: forceAll
                    })) {
                        const elapsedHours = Math.floor((now - markedDirtyAt) / (3600 * 1000));
                        console.log(`[Robot Reminder] Enviando alerta a usuario ${userId} (sucio desde hace ${elapsedHours} hs, intervalo ${intervalHours}hs)`);

                        const userSubs = subsByUser[userId] || [];
                        const payload = JSON.stringify({
                            title: '🤖 Robot Aspiradora',
                            body: `El robot lleva sucio ${elapsedHours}hs. Recordá lavarlo.`,
                            url: '/'
                        });

                        const result = await sendPushToSubscriptions({
                            userId,
                            subscriptions: userSubs,
                            payload,
                            context: 'robot aspiradora',
                            alertKey: 'robot',
                            delayMs: 250,
                            urgency: 'high',
                            signal
                        });

                        if (!forceAll && result.successCount > 0) {
                            const deliveredAt = now.toISOString();
                            rememberIntervalDelivery(userId, 'robot', deliveredAt);
                            sentLogUpdates['interval:robot'] = deliveredAt;
                            robotDeliveryTimestamp = deliveredAt;
                        }
                    }
                }
            }

            if (!forceAll && Object.keys(sentLogUpdates).length > 0) {
                try {
                    await mergeServerUserDataKeys(userId, {
                        alerts_sent_log: sentLogUpdates,
                        ...(robotDeliveryTimestamp
                            ? { robot_last_notified_at: robotDeliveryTimestamp }
                            : {})
                    });
                } catch (updateErr) {
                    console.error(`[Interval Reminder] Error al guardar el último envío para usuario ${userId}:`, updateErr);
                }
            }

            // 2. Chequear tareas MUY URGENTES (repetitivas e infinitas hasta completarse)
            const veryUrgentConf = alertsConfig.very_urgent_tasks;
            const isVeryUrgentEnabled = veryUrgentConf?.enabled !== false;
            if (isVeryUrgentEnabled) {
                const intervalHours = normalizeIntervalHours(veryUrgentConf?.interval_hours, 4);
                const pendingVeryUrgent = getPendingVeryUrgentTasks(data);
                
                if (pendingVeryUrgent.length > 0) {
                    const lastVeryUrgentDelivery = getLatestValidDate([
                        data.very_urgent_last_notified_at,
                        getLastIntervalDelivery(userId, 'very_urgent_tasks')
                    ]);
                    if (isIntervalReminderDue({
                        now,
                        lastNotifiedAt: lastVeryUrgentDelivery,
                        intervalHours,
                        force: forceAll
                    })) {
                        const userSubs = subsByUser[userId] || [];
                        const taskNames = pendingVeryUrgent.slice(0, 2).map(t => t.text).join(', ');
                        const countText = pendingVeryUrgent.length > 2 ? ` (+${pendingVeryUrgent.length - 2} más)` : '';
                        const payload = JSON.stringify({
                            title: `🔥 ${pendingVeryUrgent.length} Tarea(s) Muy Urgente(s)`,
                            body: `${taskNames}${countText}. Recordá realizarla(s).`,
                            url: '/'
                        });

                        const result = await sendPushToSubscriptions({
                            userId,
                            subscriptions: userSubs,
                            payload,
                            context: 'tareas muy urgentes',
                            alertKey: 'very_urgent_tasks',
                            delayMs: 250,
                            urgency: 'high',
                            signal
                        });

                        if (!forceAll && result.successCount > 0) {
                            rememberIntervalDelivery(
                                userId,
                                'very_urgent_tasks',
                                now.toISOString()
                            );
                            try {
                                await mergeServerUserDataKeys(userId, {
                                    very_urgent_last_notified_at: now.toISOString()
                                });
                            } catch (updateError) {
                                console.error(`[Very Urgent] No se pudo guardar el último envío para usuario ${userId}:`, updateError.message);
                            }
                        }
                    }
                }
            }
        }
    } catch(err) {
        console.error("Error en el motor de recordatorios repetitivos:", err);
        throw err;
    }
}

module.exports = {
    app,
    getLastIntervalDelivery,
    httpServer,
    notificationRuntimeState,
    transcriptionWorker,
    rememberIntervalDelivery,
    rememberSentForDate,
    wasSentForDate,
    runScheduledAlertChecks
};
