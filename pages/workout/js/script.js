const temporaryWorkoutStore = new Map();
const dayCompletionStore = new Map();
const confirmedWorkoutStore = new Map();
const clearedWorkoutDates = new Set();
const workoutLoadedDates = new Set();
const workoutSaveQueues = new Map();
let selectedDate = null;
let workoutBackendReady = Promise.resolve();
let workoutTemplatesSaveQueue = Promise.resolve();

const workoutActionSelector = [
    '.calendar-day',
    '#addExerciseButton',
    '#completeWorkoutButton',
    '.exercise-card',
    '.exercise-item input',
    '.exercise-item button',
    '.exercise-form-page button',
    '.exercise-form-page input',
    '.exercise-form-page select',
    '.exercise-form-page textarea'
].join(', ');

function hasWorkoutSession() {
    return Boolean(sessionStorage.getItem('auth_token'));
}

function openWorkoutLoginGate() {
    const gate = document.querySelector('#workoutLoginGate');
    if (!gate) {
        console.error('Workout login prompt is missing from the page.');
        return;
    }

    gate.hidden = false;
    document.body.classList.add('workout-login-gate-open');
    gate.querySelector('.workout-login-gate-link')?.focus();
}

function closeWorkoutLoginGate() {
    const gate = document.querySelector('#workoutLoginGate');
    if (!gate) {
        return;
    }

    gate.hidden = true;
    document.body.classList.remove('workout-login-gate-open');
}

document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
        return;
    }

    if (target.closest('[data-dismiss-workout-gate]')) {
        closeWorkoutLoginGate();
        return;
    }

    if (hasWorkoutSession()) {
        return;
    }

    if (!target.closest(workoutActionSelector)) {
        return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    openWorkoutLoginGate();
}, true);

document.addEventListener('focusin', (event) => {
    if (hasWorkoutSession()) {
        return;
    }

    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.exercise-form-page input, .exercise-form-page select, .exercise-form-page textarea')) {
        target.blur();
        openWorkoutLoginGate();
    }
}, true);

document.addEventListener('change', (event) => {
    if (hasWorkoutSession()) {
        return;
    }

    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.exercise-item input, .exercise-form-page input, .exercise-form-page select, .exercise-form-page textarea')) {
        event.preventDefault();
        openWorkoutLoginGate();
    }
}, true);

document.addEventListener('submit', (event) => {
    if (hasWorkoutSession()) {
        return;
    }

    const form = event.target instanceof HTMLFormElement ? event.target : null;
    if (!form?.matches('.exercise-form-page form')) {
        return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    openWorkoutLoginGate();
}, true);

document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        closeWorkoutLoginGate();
    }
});

function renderEmptyCard(card) {
    card.classList.remove('filled');
    delete card.dataset.exerciseData;
    card.innerHTML = `
        <div class="exercise-card-icon">+</div>
        <span class="exercise-card-title">Add Exercise</span>
    `;
}

function renderFilledCard(card, data) {
    card.classList.add('filled');
    card.dataset.exerciseData = JSON.stringify(data);

    const weightLine = data.weight ? ` · ${data.weight}kg` : '';
    card.innerHTML = `
        <span class="exercise-card-name">${data.name}</span>
        <span class="exercise-card-target">${data.targetSets || 0} × ${data.targetReps || 0}</span>
        <span class="exercise-card-time">${data.workoutTime || '--:--'}</span>
        <span class="exercise-card-stats">${data.sets || 0} Sets · ${data.reps || 0} Reps${weightLine}</span>
        <div class="exercise-card-actions">
            <button type="button" class="exercise-card-save">Save to Today</button>
            <button type="button" class="exercise-card-save-past">Save to Previous Day</button>
        </div>
    `;
}

function getWorkoutExitState() {
    const dateKey = getSelectedDateKey();

    if (!dateKey) {
        return null;
    }

    const items = getSavedWorkoutForDate(dateKey);

    if (!items.length) {
        return null;
    }

    const isComplete = items.length > 0 && items.every((item) => item.checked === true);

    if (!isComplete && dayCompletionStore.get(dateKey) === 'day-partial') {
        return null;
    }

    return {
        dateKey,
        isComplete
    };
}

function confirmWorkoutPageExit(event) {
    const link = event.target.closest('a[href]');

    if (!link || event.defaultPrevented || event.button !== 0) {
        return;
    }

    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
    }

    const destination = new URL(link.href, window.location.href);

    if (
        destination.origin !== window.location.origin ||
        destination.pathname === window.location.pathname ||
        link.target === '_blank' ||
        link.hasAttribute('download')
    ) {
        return;
    }

    const workoutState = getWorkoutExitState();

    if (!workoutState) {
        return;
    }

    const greenStateAlreadyConfirmed =
        dayCompletionStore.get(workoutState.dateKey) === 'day-done';

    if (workoutState.isComplete && greenStateAlreadyConfirmed) {
        syncWorkoutCompletionState(workoutState.dateKey);
        return;
    }

    const shouldLeave = window.confirm(
        workoutState.isComplete
            ? 'This day will become green because all exercises were completed. Keep the workout saved and leave this page?'
            : 'This day will become yellow because it has saved exercises that were not completed. Keep the workout saved and leave this page?'
    );

    if (!shouldLeave) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
    }

    syncWorkoutCompletionState(workoutState.dateKey);
}

document.addEventListener('click', confirmWorkoutPageExit, true);

function getWorkoutUserStorageSlug() {
    return window.UserStorage.getCurrentUserSlug();
}

function getWorkoutStorageKey() {
    return window.UserStorage.getUserStorageKey('workout_session_data');
}

function loadWorkoutSessionState() {
    return window.UserStorage.readUserData('workout_session_data', {});
}

function getSelectorCardSnapshot() {
    return Array.from(document.querySelectorAll('.exercise-card'))
        .map((card) => {
            const category = card.closest('.category-panel')?.dataset.category || 'unknown';
            const data = card.dataset.exerciseData ? JSON.parse(card.dataset.exerciseData) : null;

            if (!data) {
                return null;
            }

            return {
                category,
                cardId: card.dataset.cardId || `${category}-card`,
                data
            };
        })
        .filter(Boolean);
}

function persistWorkoutSessionState() {
    window.UserStorage.saveUserData('workout_session_data', { selectedDate });
}

function hydrateWorkoutSessionState() {
    const saved = loadWorkoutSessionState();

    if (saved.selectedDate) {
        selectedDate = saved.selectedDate;
    }

    if (saved.temporaryWorkoutStore && Array.isArray(saved.temporaryWorkoutStore)) {
        temporaryWorkoutStore.clear();
        saved.temporaryWorkoutStore.forEach(([dateKey, entries]) => {
            if (dateKey && Array.isArray(entries)) {
                temporaryWorkoutStore.set(dateKey, entries);
            }
        });
    }

    if (saved.dayCompletionStore && Array.isArray(saved.dayCompletionStore)) {
        dayCompletionStore.clear();
        saved.dayCompletionStore.forEach(([dateKey, state]) => {
            if (dateKey && state) {
                dayCompletionStore.set(dateKey, state);
            }
        });
    }

    if (saved.confirmedWorkoutStore && Array.isArray(saved.confirmedWorkoutStore)) {
        confirmedWorkoutStore.clear();
        saved.confirmedWorkoutStore.forEach(([dateKey, entries]) => {
            if (dateKey && Array.isArray(entries)) {
                confirmedWorkoutStore.set(dateKey, entries);
            }
        });
    }

    if (saved.clearedWorkoutDates && Array.isArray(saved.clearedWorkoutDates)) {
        clearedWorkoutDates.clear();
        saved.clearedWorkoutDates.forEach((dateKey) => {
            if (dateKey) {
                clearedWorkoutDates.add(dateKey);
            }
        });
    }

    if (saved.selectorCards && Array.isArray(saved.selectorCards)) {
        saved.selectorCards.forEach(({ category, cardId, data }) => {
            if (!category || !cardId || !data) {
                return;
            }

            const card = document.querySelector(`.exercise-card[data-card-id="${cardId}"]`);
            if (!card) {
                return;
            }

            renderFilledCard(card, data);
        });
    }
}

const exercisesByCategory = {
    push: [
        'Bench Press',
        'Overhead Press',
        'Incline Dumbbell Press',
        'Dumbbell Lateral Raise',
        'Triceps Pushdown'
    ],
    pull: [
        'Pull-Up',
        'Barbell Row',
        'Lat Pulldown',
        'Seated Cable Row',
        'Face Pull'
    ],
    legs: [
        'Back Squat',
        'Romanian Deadlift',
        'Leg Press',
        'Walking Lunges',
        'Leg Curl'
    ],
    core: [
        'Plank',
        'Hanging Leg Raise',
        'Cable Crunch',
        'Russian Twist',
        'Ab Wheel Rollout'
    ]
};

function populateExerciseOptions(category, selectedName = '') {
    const exerciseNameSelect = document.querySelector('#exerciseName');

    if (!exerciseNameSelect) {
        return;
    }

    const exercises = exercisesByCategory[category] || [];
    exerciseNameSelect.innerHTML = '<option value="">Select an exercise</option>';

    exercises.forEach((exerciseName) => {
        const option = document.createElement('option');
        option.value = exerciseName;
        option.textContent = exerciseName;
        exerciseNameSelect.appendChild(option);
    });

    exerciseNameSelect.value = selectedName;
}

function buildTodayItemMarkup(data) {
    const weightPart =
        data.weight
            ? ` · ${data.weight}kg`
            : '';

    const isChecked = Boolean(data.checked);

    return `
        <label class="exercise-checkbox">
            <input type="checkbox" ${isChecked ? 'checked' : ''}>
            <span class="checkmark"></span>
        </label>

        <div class="exercise-info">
            <span class="exercise-name">${data.name}</span>
            <span class="exercise-target">${data.targetSets || 0} × ${data.targetReps || 0}</span>
            
        </div>
        <span class="exercise-time">${data.workoutTime || '--:--'}</span>

        <div class="exercise-stats">
            <span>${data.sets || 0} Sets</span>
            <span>${data.reps || 0} Reps${weightPart}</span>
        </div>

        <div class="exercise-item-actions">
            <button type="button" class="exercise-item-edit" aria-label="Edit exercise">✎</button>
            <button type="button" class="exercise-item-remove" aria-label="Remove exercise">✕</button>
        </div>
    `;
}

function getSelectedDateKey() {
    const selected = document.querySelector('.calendar-day.selected');
    const fallback = selected && selected.dataset.date
        ? selected.dataset.date
        : selectedDate || null;

    return fallback;
}

function getSavedWorkoutForDate(dateKey) {
    if (!dateKey) {
        return [];
    }

    return temporaryWorkoutStore.get(dateKey) || [];
}

function saveWorkoutForDate(dateKey, entries) {
    if (!dateKey) {
        return;
    }

    const normalized = copyEntries(entries || []);
    temporaryWorkoutStore.set(dateKey, normalized);
    confirmedWorkoutStore.set(dateKey, normalized);
    persistWorkoutSessionState();
    return persistWorkoutDate(dateKey, normalized);
}

function reportWorkoutApiError(error) {
    console.error('Workout API error:', error);
    showSaveConfirmation(error.message || 'Unable to save workout to the server.');
}

function persistWorkoutDate(dateKey, entries = getSavedWorkoutForDate(dateKey)) {
    const snapshot = copyEntries(entries);
    const previousSave = workoutSaveQueues.get(dateKey) || Promise.resolve();
    const save = previousSave.catch(() => {}).then(async () => {
        await window.BioTraceApi.request(`/workouts/${encodeURIComponent(dateKey)}`, {
            method: 'PUT',
            authenticated: true,
            keepalive: true,
            body: { exercises: snapshot }
        });
        workoutLoadedDates.add(dateKey);
    });

    workoutSaveQueues.set(dateKey, save);
    save.catch(reportWorkoutApiError).finally(() => {
        if (workoutSaveQueues.get(dateKey) === save) {
            workoutSaveQueues.delete(dateKey);
        }
    });
    return save;
}

function workoutDateKey(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
}

function normalizeWorkoutExercise(exercise) {
    return {
        ...exercise,
        targetSets: exercise.targetSets ?? '',
        targetReps: exercise.targetReps ?? '',
        sets: exercise.sets ?? '',
        reps: exercise.reps ?? '',
        weight: exercise.weight ?? ''
    };
}

async function migrateLegacyWorkouts() {
    const saved = loadWorkoutSessionState();
    const migrationUser = sessionStorage.getItem('auth_user_id') || getWorkoutUserStorageSlug();
    const migrationKey = `workout_legacy_migrated_v2_${migrationUser}`;
    if (sessionStorage.getItem(migrationKey) === 'true') {
        return;
    }

    const legacyByDate = new Map();
    (saved.confirmedWorkoutStore || []).forEach(([date, exercises]) => {
        if (date && Array.isArray(exercises) && exercises.length) {
            legacyByDate.set(date, exercises);
        }
    });
    (saved.temporaryWorkoutStore || []).forEach(([date, exercises]) => {
        if (date && Array.isArray(exercises) && exercises.length) {
            legacyByDate.set(date, exercises);
        }
    });

    const workouts = [...legacyByDate.entries()].map(([date, exercises]) => ({
        date,
        exercises: exercises.map((exercise, index) => ({
            ...exercise,
            sourceCard: exercise.sourceCard || `legacy-${index}`
        }))
    }));
    const templates = Array.isArray(saved.selectorCards)
        ? saved.selectorCards
        : getSelectorCardSnapshot();

    if (workouts.length || templates.length) {
        await window.BioTraceApi.request('/workouts/import-legacy', {
            method: 'POST',
            authenticated: true,
            body: { workouts, templates }
        });
    }

    sessionStorage.setItem(migrationKey, 'true');
}

async function loadWorkoutTemplatesFromApi() {
    const response = await window.BioTraceApi.request('/workout-templates', {
        authenticated: true
    });
    if (!response || !Array.isArray(response.templates)) {
        throw new Error('The workout templates API returned an invalid response.');
    }

    document.querySelectorAll('.exercise-card').forEach(renderEmptyCard);
    response.templates.forEach(({ cardId, data }) => {
        if (typeof cardId !== 'string' || !data) {
            return;
        }

        const card = Array.from(document.querySelectorAll('.exercise-card'))
            .find((exerciseCard) => exerciseCard.dataset.cardId === cardId);
        if (card) {
            renderFilledCard(card, data);
        }
    });
}

function persistWorkoutTemplates() {
    const templates = getSelectorCardSnapshot();
    const previousSave = workoutTemplatesSaveQueue;
    const save = previousSave.catch(() => {}).then(() =>
        window.BioTraceApi.request('/workout-templates', {
            method: 'PUT',
            authenticated: true,
            body: { templates }
        })
    );
    workoutTemplatesSaveQueue = save;
    return save;
}

async function loadWorkoutsFromApi(from, to) {
    const workouts = await window.BioTraceApi.request(
        `/workouts?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
        { authenticated: true }
    );
    if (!Array.isArray(workouts)) {
        throw new Error('The workouts API returned an invalid response.');
    }

    temporaryWorkoutStore.clear();
    confirmedWorkoutStore.clear();
    dayCompletionStore.clear();
    clearedWorkoutDates.clear();

    workouts.forEach((workout) => {
        const exercises = workout.exercises.map(normalizeWorkoutExercise);
        temporaryWorkoutStore.set(workout.date, exercises);
        confirmedWorkoutStore.set(workout.date, copyEntries(exercises));
        if (workout.completionState) {
            dayCompletionStore.set(workout.date, workout.completionState);
        }
    });

    workoutLoadedDates.clear();
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T00:00:00`);
    for (const date = new Date(start); date <= end; date.setDate(date.getDate() + 1)) {
        workoutLoadedDates.add(workoutDateKey(date));
    }
}

async function initializeWorkoutBackend() {
    await migrateLegacyWorkouts();

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const firstDate = new Date(today);
    firstDate.setDate(today.getDate() - 34);
    await Promise.all([
        loadWorkoutsFromApi(workoutDateKey(firstDate), workoutDateKey(today)),
        loadWorkoutTemplatesFromApi()
    ]);
    persistWorkoutSessionState();
}

function showSaveConfirmation(message) {
    let confirmation = document.querySelector('.save-confirmation');

    if (!confirmation) {
        confirmation = document.createElement('div');
        confirmation.className = 'save-confirmation';
        confirmation.setAttribute('role', 'status');
        confirmation.setAttribute('aria-live', 'polite');
        document.body.appendChild(confirmation);
    }

    confirmation.textContent = message;
    confirmation.classList.remove('visible');
    requestAnimationFrame(() => confirmation.classList.add('visible'));

    clearTimeout(showSaveConfirmation.timeoutId);
    showSaveConfirmation.timeoutId = setTimeout(() => {
        confirmation.classList.remove('visible');
    }, 2800);
}

function copyEntries(entries) {
    return JSON.parse(JSON.stringify(entries || []));
}

function restoreConfirmedWorkoutState(dateKey) {
    const savedEntries = temporaryWorkoutStore.get(dateKey) || confirmedWorkoutStore.get(dateKey) || [];

    if (Array.isArray(savedEntries) && savedEntries.length) {
        const restored = copyEntries(savedEntries);
        temporaryWorkoutStore.set(dateKey, restored);
        confirmedWorkoutStore.set(dateKey, restored);
        return;
    }

    // Preserve saved workout data when a day has exercises but none are checked yet.
    // Only explicit delete/remove actions should erase entries.
}

function syncWorkoutCompletionState(dateKey) {
    const items = getSavedWorkoutForDate(dateKey);

    if (!items.length) {
        dayCompletionStore.delete(dateKey);
        clearedWorkoutDates.delete(dateKey);
        confirmedWorkoutStore.set(dateKey, []);
        temporaryWorkoutStore.set(dateKey, []);
        persistWorkoutSessionState();
        persistWorkoutDate(dateKey, []);
        syncCalendarDayState(dateKey);
        return;
    }

    const checked = items.filter((item) => item.checked).length;
    const total = items.length;

    if (checked === 0) {
        dayCompletionStore.set(dateKey, 'day-partial');
        confirmedWorkoutStore.set(dateKey, copyEntries(items));
        temporaryWorkoutStore.set(dateKey, copyEntries(items));
        persistWorkoutSessionState();
        persistWorkoutDate(dateKey, items);
        syncCalendarDayState(dateKey);
        return;
    }

    if (checked === total) {
        dayCompletionStore.set(dateKey, 'day-done');
    } else {
        dayCompletionStore.set(dateKey, 'day-partial');
    }

    confirmedWorkoutStore.set(dateKey, copyEntries(items));
    temporaryWorkoutStore.set(dateKey, copyEntries(items));
    persistWorkoutSessionState();
    persistWorkoutDate(dateKey, items);
    syncCalendarDayState(dateKey);
}

function syncSelectedWorkoutList() {
    const activeDate = getSelectedDateKey();

    if (activeDate) {
        renderWorkoutListForDate(activeDate);
    }
}

function syncCalendarDayState(dateKey) {
    const targetDay = Array.from(document.querySelectorAll('.calendar-day'))
        .find((cell) => cell.dataset.date === dateKey);

    if (!targetDay) {
        return;
    }

    targetDay.classList.remove('day-done', 'day-partial');

    const state = dayCompletionStore.get(dateKey);

    if (state === 'day-done' || state === 'day-partial') {
        targetDay.classList.add(state);
    }
}

function applyCompletedWorkoutState(dateKey) {
    const items = getSavedWorkoutForDate(dateKey);

    if (!items.length) {
        dayCompletionStore.delete(dateKey);
        confirmedWorkoutStore.delete(dateKey);
        temporaryWorkoutStore.delete(dateKey);
        persistWorkoutDate(dateKey, []);
        syncCalendarDayState(dateKey);
        return;
    }

    const checked = items.filter((item) => item.checked).length;
    const total = items.length;

    if (checked === 0) {
        dayCompletionStore.set(dateKey, 'day-partial');
        persistWorkoutDate(dateKey, items);
        syncCalendarDayState(dateKey);
        return;
    }

    if (checked === total) {
        dayCompletionStore.set(dateKey, 'day-done');
    } else {
        dayCompletionStore.set(dateKey, 'day-partial');
    }

    confirmedWorkoutStore.set(dateKey, copyEntries(items));
    temporaryWorkoutStore.set(dateKey, copyEntries(items));
    persistWorkoutSessionState();
    persistWorkoutDate(dateKey, items);
    syncCalendarDayState(dateKey);
}

function completeWorkoutForSelectedDate(dateKey) {
    const items = getSavedWorkoutForDate(dateKey);

    if (!items.length) {
        clearedWorkoutDates.delete(dateKey);
        dayCompletionStore.delete(dateKey);
        persistWorkoutSessionState();
        persistWorkoutDate(dateKey, []);
        syncCalendarDayState(dateKey);
        return;
    }

    const checked = items.filter((item) => item.checked).length;
    const total = items.length;

    if (checked === 0) {
        dayCompletionStore.set(dateKey, 'day-partial');
        persistWorkoutDate(dateKey, items);
        syncCalendarDayState(dateKey);
        return;
    }

    if (checked === total) {
        dayCompletionStore.set(dateKey, 'day-done');
    } else {
        dayCompletionStore.set(dateKey, 'day-partial');
    }

    persistWorkoutSessionState();
    persistWorkoutDate(dateKey, items);
    syncCalendarDayState(dateKey);
}

function formatWorkoutTitle(items) {
    const names = items
        .map((item) => item && item.name ? item.name.trim() : '')
        .filter(Boolean);

    if (!names.length) {
        return 'Workout Plan';
    }

    if (names.length === 1) {
        return names[0];
    }

    if (names.length === 2) {
        return `${names[0]} & ${names[1]}`;
    }

    return `${names.slice(0, -1).join(', ')}, ${names[names.length - 1]}`;
}

function updateWorkoutCardTitle(dateKey) {
    const titleEl = document.querySelector('.workout-card-header h1');

    if (!titleEl) {
        return;
    }

    const items = getSavedWorkoutForDate(dateKey);
    titleEl.textContent = formatWorkoutTitle(items);
}

function updateWorkoutCardLabel(dateKey) {
    const labelEl = document.querySelector('#workoutDateLabel');

    if (!labelEl || !dateKey) {
        return;
    }

    const selected = new Date(`${dateKey}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const differenceInDays = Math.round((today - selected) / (1000 * 60 * 60 * 24));

    if (differenceInDays === 0) {
        labelEl.textContent = "TODAY'S WORKOUT";
        return;
    }

    if (differenceInDays === 1) {
        labelEl.textContent = "YESTERDAY'S WORKOUT";
        return;
    }

    const month = selected.toLocaleDateString('en-US', { month: 'long' }).toUpperCase();
    labelEl.textContent = `WORKOUT FOR ${month} ${selected.getDate()}`;
}

function renderWorkoutListForDate(dateKey) {
    const todayList = document.querySelector('#todayExerciseList');

    if (!todayList) {
        return;
    }

    const items = getSavedWorkoutForDate(dateKey);
    todayList.innerHTML = '';

    items.forEach((itemData) => {
        const item = document.createElement('article');
        item.className = 'exercise-item';
        item.dataset.sourceCard = itemData.sourceCard || '';
        item.dataset.date = dateKey;

        if (itemData.checked) {
            item.classList.add('completed');
        }

        item.innerHTML = buildTodayItemMarkup(itemData);
        todayList.appendChild(item);
    });

    updateWorkoutCardTitle(dateKey);
    updateWorkoutCardLabel(dateKey);
    syncCalendarDayState(dateKey);
}

async function saveCardToDate(card, dateKey) {
    const todayList = document.querySelector('#todayExerciseList');

    if (!todayList || !dateKey) {
        return;
    }

    const data =
        card.dataset.exerciseData
            ? JSON.parse(card.dataset.exerciseData)
            : null;

    if (!data) {
        return;
    }

    const items = getSavedWorkoutForDate(dateKey);
    const cardId = card.dataset.cardId;
    const index = items.findIndex((item) => item.sourceCard === cardId);

    const previousItem = items[index] || null;

    const itemData = {
        ...data,
        category: data.category || card.closest('.category-panel')?.dataset.category || 'general',
        sourceCard: cardId,
        date: dateKey,
        checked: previousItem ? Boolean(previousItem.checked) : false
    };

    if (index >= 0) {
        items[index] = itemData;
    } else {
        items.push(itemData);
    }

    clearedWorkoutDates.delete(dateKey);

    await saveWorkoutForDate(dateKey, items);

    if (dateKey === getSelectedDateKey()) {
        renderWorkoutListForDate(dateKey);
    }

    return true;
}

async function saveCardToToday(card) {
    const today = new Date();
    const dateKey = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, '0'),
        String(today.getDate()).padStart(2, '0')
    ].join('-');

    try {
        if (await saveCardToDate(card, dateKey)) {
            showSaveConfirmation('Workout saved for today.');
        }
    } catch {
        return;
    }
}

function openDatePickerModal(card) {
    const todayDate = new Date();
    todayDate.setHours(0, 0, 0, 0);

    const minDate = new Date(todayDate);
    minDate.setDate(minDate.getDate() - 30);

    const defaultDate = new Date(todayDate);
    defaultDate.setDate(defaultDate.getDate() - 1);

    const modal = document.querySelector('.date-picker-modal');

    if (!modal) {
        const modalMarkup = `
            <div class="date-picker-modal" aria-hidden="true">
                <div class="date-picker-backdrop" data-close="true"></div>
                <div class="date-picker-panel" role="dialog" aria-modal="true" aria-labelledby="datePickerTitle">
                    <div class="date-picker-header">
                        <span class="date-picker-kicker">SAVE TO PAST DAY</span>
                        <h3 id="datePickerTitle">Choose a date</h3>
                    </div>

                    <p class="date-picker-copy">
                        Pick any day between <strong id="datePickerRange"></strong>.
                    </p>

                    <label class="date-picker-field" for="pastDateInput">
                        <span>Workout date</span>
                        <input id="pastDateInput" type="date" />
                    </label>

                    <p class="date-picker-error" aria-live="polite"></p>

                    <div class="date-picker-actions">
                        <button type="button" class="date-picker-cancel">Cancel</button>
                        <button type="button" class="date-picker-confirm">Save</button>
                       
                        </div>
                </div>
            </div>
        `;

        document.body.insertAdjacentHTML('beforeend', modalMarkup);
    }

    const activeModal = document.querySelector('.date-picker-modal');
    const dateInput = activeModal.querySelector('#pastDateInput');
    const rangeLabel = activeModal.querySelector('#datePickerRange');
    const errorLabel = activeModal.querySelector('.date-picker-error');
    const cancelButton = activeModal.querySelector('.date-picker-cancel');
    const confirmButton = activeModal.querySelector('.date-picker-confirm');
    const deleteButton = activeModal.querySelector('.date-picker-delete');
    dateInput.min = minDate.toISOString().slice(0, 10);
    dateInput.max = defaultDate.toISOString().slice(0, 10);
    dateInput.value = defaultDate.toISOString().slice(0, 10);

    rangeLabel.textContent = `${minDate.toISOString().slice(0, 10)} to ${defaultDate.toISOString().slice(0, 10)}`;
    errorLabel.textContent = '';
    activeModal.inert = false;
    activeModal.classList.add('active');
    activeModal.setAttribute('aria-hidden', 'false');

    const closeModal = () => {
        if (activeModal.contains(document.activeElement)) {
            document.activeElement.blur();
        }

        activeModal.inert = true;
        activeModal.classList.remove('active');
        activeModal.setAttribute('aria-hidden', 'true');
    };

    const handleConfirm = async () => {
        const chosenDate = dateInput.value;

        if (!chosenDate) {
            errorLabel.textContent = 'Please choose a valid date.';
            return;
        }

        const normalized = new Date(chosenDate + 'T00:00:00');
        const isValidDate = !Number.isNaN(normalized.getTime());
        const isAllowed =
            isValidDate &&
            normalized >= minDate &&
            normalized < todayDate;

        if (!isAllowed) {
            errorLabel.textContent = 'Please choose a date within the last 30 days.';
            return;
        }

        closeModal();
        try {
            await saveCardToDate(card, chosenDate);
            showSaveConfirmation(`Workout saved for ${chosenDate}.`);
            selectedDate = chosenDate;
            window.markSelectedWorkoutDate(chosenDate);
        } catch (error) {
            reportWorkoutApiError(error);
        }
    };

    cancelButton.onclick = () => closeModal();
    confirmButton.onclick = handleConfirm;

    activeModal.querySelector('[data-close="true"]').onclick = () => closeModal();
    dateInput.onkeydown = (event) => {
        if (event.key === 'Enter') {
            handleConfirm();
        }
    };
}

function saveCardToPreviousDay(card) {
    openDatePickerModal(card);
}

// =========================================================
// CALENDÁRIO — CARROSSEL DE DATAS REAIS (semana a semana)
// =========================================================

document.addEventListener('DOMContentLoaded', async () => {
    if (hasWorkoutSession()) {
        hydrateWorkoutSessionState();
        workoutBackendReady = initializeWorkoutBackend();
        try {
            await workoutBackendReady;
        } catch (error) {
            reportWorkoutApiError(error);
        }
    } else {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        selectedDate = toDateKey(today);
        const previewNote = document.querySelector('#workoutReadonlyNote');
        if (previewNote) {
            previewNote.hidden = false;
        }
    }

    const calendar = document.querySelector('#workoutCalendar');
    const monthTitle = document.querySelector('#calendarMonthTitle');
    const prevButton = document.querySelector('#calendarPrev');
    const nextButton = document.querySelector('#calendarNext');

    if (!calendar) return;

    const dayCells = Array.from(calendar.querySelectorAll('.calendar-day'));

    const monthNames = [
        'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
        'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'
    ];

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const currentMonday = new Date(today);
    const todayDow = (today.getDay() + 6) % 7; // 0 = segunda
    currentMonday.setDate(today.getDate() - todayDow);

    let weekOffset = 0;
    selectedDate = selectedDate || toDateKey(today);

    const MIN_WEEK_OFFSET = -4; // até 1 mês pra trás
    const MAX_WEEK_OFFSET = 0;  // não deixa ir pro futuro

    function toDateKey(date) {
        return date.toISOString().slice(0, 10);
    }

    function renderWeek() {

        const monday = new Date(currentMonday);
        monday.setDate(monday.getDate() + (weekOffset * 7));

        const visibleDates = [];

        dayCells.forEach((cell, index) => {

            const date = new Date(monday);
            date.setDate(monday.getDate() + index);

            const dateKey = toDateKey(date);
            visibleDates.push(dateKey);
            cell.dataset.date = dateKey;

            let numberEl = cell.querySelector('.day-number');
            if (!numberEl) {
                numberEl = document.createElement('span');
                numberEl.className = 'day-number';
                cell.insertBefore(numberEl, cell.firstChild);
            }
            numberEl.textContent = date.getDate();

            cell.classList.remove('active', 'selected', 'past');
            cell.classList.toggle('past', date < today);

            const oldToday = cell.querySelector('.today-label');
            if (oldToday) oldToday.remove();

            const oldSelected = cell.querySelector('.selected-label');
            if (oldSelected) oldSelected.remove();

            if (dateKey === toDateKey(today)) {
                cell.classList.add('active');
                const label = document.createElement('div');
                label.className = 'today-label';
                label.textContent = 'Today';
                cell.insertBefore(label, cell.firstChild);
            }
        });

        if (!visibleDates.includes(selectedDate)) {
            selectedDate = visibleDates.includes(toDateKey(today))
                ? toDateKey(today)
                : visibleDates[0];
        }

        dayCells.forEach((cell) => {
            if (cell.dataset.date) {
                syncCalendarDayState(cell.dataset.date);
            }
        });

        markSelected(selectedDate);
        syncSelectedWorkoutList();

        if (monthTitle) {
            monthTitle.textContent = `Workout in ${monthNames[monday.getMonth()]}`;
        }

        if (prevButton) prevButton.disabled = weekOffset <= MIN_WEEK_OFFSET;
        if (nextButton) nextButton.disabled = weekOffset >= MAX_WEEK_OFFSET;
    }

    function markSelected(dateKey) {

        dayCells.forEach((cell) => {
            const oldSelected = cell.querySelector('.selected-label');
            if (oldSelected) oldSelected.remove();
            cell.classList.remove('selected');

            if (cell.dataset.date === dateKey) {
                cell.classList.add('selected');
                const label = document.createElement('div');
                label.className = 'selected-label';
                label.textContent = 'Selected';
                cell.appendChild(label);
            }
        });

        document.dispatchEvent(
            new CustomEvent('workout:dateSelected', { detail: { date: dateKey } })
        );
    }

    window.markSelectedWorkoutDate = (dateKey) => {
        selectedDate = dateKey;
        persistWorkoutSessionState();
        markSelected(dateKey);
    };

    calendar.addEventListener('click', (event) => {
        const cell = event.target.closest('.calendar-day');
        if (cell && cell.dataset.date) {
            const previousDate = selectedDate;
            const nextDate = cell.dataset.date;

            if (previousDate && previousDate !== nextDate) {
                const previousItems = getSavedWorkoutForDate(previousDate);
                const hasUnfinishedItems = previousItems.length > 0 && previousItems.some((item) => !item.checked);
                const yellowStateAlreadyConfirmed = dayCompletionStore.get(previousDate) === 'day-partial';
                const allItemsCompleted = previousItems.length > 0 && previousItems.every((item) => item.checked === true);
                const greenStateAlreadyConfirmed = dayCompletionStore.get(previousDate) === 'day-done';

                if (
                    (hasUnfinishedItems && !yellowStateAlreadyConfirmed) ||
                    (allItemsCompleted && !greenStateAlreadyConfirmed)
                ) {
                    const shouldLeave = window.confirm(
                        allItemsCompleted
                                ? 'This day will become green because all exercises were completed. Keep the workout saved and switch dates?'
                                : 'This day will become yellow because it has saved exercises that were not completed. Keep the workout saved and switch dates?'
                    );

                    if (!shouldLeave) {
                        markSelected(previousDate);
                        return;
                    }

                    syncWorkoutCompletionState(previousDate);
                } else if (previousItems.length > 0 && previousItems.every((item) => item.checked === true)) {
                    syncWorkoutCompletionState(previousDate);
                } else {
                    restoreConfirmedWorkoutState(previousDate);
                }
            }

            selectedDate = nextDate;
            persistWorkoutSessionState();
            markSelected(selectedDate);
            syncSelectedWorkoutList();
        }
    });

    if (prevButton) {
        prevButton.addEventListener('click', () => {
            if (weekOffset > MIN_WEEK_OFFSET) { weekOffset -= 1; renderWeek(); }
        });
    }

    if (nextButton) {
        nextButton.addEventListener('click', () => {
            if (weekOffset < MAX_WEEK_OFFSET) { weekOffset += 1; renderWeek(); }
        });
    }

    renderWeek();
    syncSelectedWorkoutList();

    document.addEventListener('workout:dateSelected', (event) => {
        const selected = event.detail && event.detail.date;
        if (selected) {
            renderWorkoutListForDate(selected);
        }
    });

});
// =========================================================
// ANIMAÇÃO DE ENTRADA DA WORKOUT PAGE
// =========================================================

document.addEventListener('DOMContentLoaded', () => {

    const container =
        document.querySelector('.workout-container');

    const calendar =
        document.querySelector('.workout-calendar');

    const card =
        document.querySelector('.workout-card');


    if (!container || !calendar || !card) {
        return;
    }


    const CONTAINER_DURATION = 800;


    container.offsetHeight;

    container.classList.add('is-visible');


    setTimeout(() => {

        calendar.offsetHeight;
        calendar.classList.add('is-visible');

        card.offsetHeight;
        card.classList.add('is-visible');

    }, CONTAINER_DURATION);

});

// =========================================================
// EXERCISE FORM TRANSITION + TODAY'S WORKOUT SYNC
// =========================================================

document.addEventListener('DOMContentLoaded', () => {

    const workoutStage =
        document.querySelector('.workout-stage');

    const exerciseFormClose =
        document.querySelector('#exerciseFormClose');

    const exerciseFormCancel =
        document.querySelector('#exerciseFormCancel');

    const exerciseFormDelete =
        document.querySelector('#exerciseFormDelete');

    const exerciseFormSave =
        document.querySelector('#exerciseFormSave');

    const exerciseFormTitle =
        document.querySelector('#exerciseFormTitle');

    const exerciseNameInput =
        document.querySelector('#exerciseName');

    const exerciseCategorySelect =
        document.querySelector('#exerciseCategory');

    const targetSetsInput =
        document.querySelector('#targetSets');
    const workoutTimeInput = document.querySelector('#workoutTime');

    const targetRepsInput =
        document.querySelector('#targetReps');

    const completedSetsInput =
        document.querySelector('#completedSets');

    const completedRepsInput =
        document.querySelector('#completedReps');

    const exerciseWeightInput =
        document.querySelector('#exerciseWeight');

    const addExerciseButton =
        document.querySelector('#addExerciseButton');

    const todayList =
        document.querySelector('#todayExerciseList');


    if (!workoutStage) {
        return;
    }

    populateExerciseOptions(
        exerciseCategorySelect ? exerciseCategorySelect.value : 'push'
    );


    // card que está sendo editado no momento (fonte dos dados)
    let currentCard = null;

    // item do TODAY'S WORKOUT que deve ser sincronizado ao salvar
    // (só é usado quando o Save foi aberto a partir do botão
    // editar de um item do TODAY'S WORKOUT)
    let currentTodayItem = null;


    // =========================================
    // LIMPAR FORMULÁRIO
    // =========================================

    function clearForm() {

        if (exerciseFormTitle) {
            exerciseFormTitle.textContent = 'Add Exercise';
        }

        if (exerciseNameInput) {
            exerciseNameInput.value = '';
        }

        if (targetSetsInput) {
            targetSetsInput.value = '';
        }

        if (workoutTimeInput) {
            workoutTimeInput.value = '';
        }

        if (targetRepsInput) {
            targetRepsInput.value = '';
        }

        if (completedSetsInput) {
            completedSetsInput.value = '';
        }

        if (completedRepsInput) {
            completedRepsInput.value = '';
        }

        if (exerciseWeightInput) {
            exerciseWeightInput.value = '';
        }
    }


    // =========================================
    // PREENCHER FORMULÁRIO COM DADOS EXISTENTES
    // =========================================

    function fillForm(data) {

        if (exerciseFormTitle) {
            exerciseFormTitle.textContent = data.name || 'Edit Exercise';
        }

        if (exerciseNameInput) {
            exerciseNameInput.value = data.name || '';
        }

        if (exerciseCategorySelect) {
            exerciseCategorySelect.value = data.category || 'push';
            populateExerciseOptions(exerciseCategorySelect.value, data.name || '');
        }

        if (targetSetsInput) {
            targetSetsInput.value = data.targetSets || '';
        }
        if (workoutTimeInput) {
            workoutTimeInput.value = data.workoutTime || '';
        }

        if (targetRepsInput) {
            targetRepsInput.value = data.targetReps || '';
        }

        if (completedSetsInput) {
            completedSetsInput.value = data.sets || '';
        }

        if (completedRepsInput) {
            completedRepsInput.value = data.reps || '';
        }

        if (exerciseWeightInput) {
            exerciseWeightInput.value = data.weight || '';
        }
    }


    // =========================================
    // ABRIR FORMULÁRIO — AO CLICAR NO CARD DO CARROSSEL
    // =========================================

    const exerciseCards =
        document.querySelectorAll('.exercise-card');

    exerciseCards.forEach((card, index) => {

        const category = card.closest('.category-panel')?.dataset.category || 'general';
        card.dataset.cardId = `${category}-card-${index}`;

        card.addEventListener('click', (event) => {

            // clicou no botão "Save to Today" -> não abre o form
            const saveBtn =
                event.target.closest('.exercise-card-save');

            if (saveBtn) {
                event.stopPropagation();
                saveCardToToday(card);
                return;
            }

            const previousDayBtn =
                event.target.closest('.exercise-card-save-past');

            if (previousDayBtn) {
                event.stopPropagation();
                saveCardToPreviousDay(card);
                return;
            }


            currentCard = card;
            currentTodayItem = null;


            const categoryPanel =
                card.closest('.category-panel');

            const category =
                categoryPanel
                    ? categoryPanel.dataset.category
                    : '';

            populateExerciseOptions(category);


            const existingData =
                card.dataset.exerciseData
                    ? JSON.parse(card.dataset.exerciseData)
                    : null;

            if (existingData) {
                fillForm(existingData);
            } else {
                clearForm();
            }


            if (exerciseCategorySelect && category) {
                exerciseCategorySelect.value = category;
                exerciseCategorySelect.disabled = true;
            }


            workoutStage.classList.add('form-open');
            document.body.classList.add('workout-form-open');

        });

    });

    function restoreSelectorCardsFromSession() {
        const savedState = loadWorkoutSessionState();
        if (!savedState.selectorCards || !Array.isArray(savedState.selectorCards)) {
            return;
        }

        savedState.selectorCards.forEach(({ category, cardId, data }) => {
            if (!category || !cardId || !data) {
                return;
            }

            const card = document.querySelector(`.exercise-card[data-card-id="${cardId}"]`);
            if (!card) {
                return;
            }

            renderFilledCard(card, data);
        });
    }

    function askToRemoveExercise(item) {
        const workoutCard = document.querySelector('.workout-card');
        const confirmationHost = workoutCard || workoutStage;
        const existing = confirmationHost.querySelector('.exercise-remove-confirm');

        if (existing) {
            return;
        }

        const confirmation = document.createElement('div');
        confirmation.className = 'exercise-close-confirm exercise-remove-confirm';
        confirmation.innerHTML = `
            <div class="exercise-close-confirm-box">
                <span class="exercise-close-label">REMOVE EXERCISE</span>
                <h3>Remove this exercise?</h3>
                <p>This exercise will be removed from the selected workout.</p>
                <div class="exercise-close-actions">
                    <button type="button" class="exercise-stay-button">Cancel</button>
                    <button type="button" class="exercise-leave-button">Remove</button>
                </div>
            </div>
        `;

        confirmationHost.appendChild(confirmation);
        requestAnimationFrame(() => confirmation.classList.add('active'));

        const closeConfirmation = () => {
            confirmation.classList.remove('active');
            setTimeout(() => confirmation.remove(), 300);
        };

        confirmation
            .querySelector('.exercise-stay-button')
            .addEventListener('click', closeConfirmation);

        confirmation
            .querySelector('.exercise-leave-button')
            .addEventListener('click', async () => {
                const dateKey = item.dataset.date || getSelectedDateKey();
                const sourceCard = item.dataset.sourceCard;
                const items = getSavedWorkoutForDate(dateKey)
                    .filter((entry) => entry.sourceCard !== sourceCard);

                try {
                    await saveWorkoutForDate(dateKey, items);
                } catch {
                    return;
                }

                if (!items.length) {
                    clearedWorkoutDates.delete(dateKey);
                    dayCompletionStore.delete(dateKey);
                    persistWorkoutSessionState();
                }

                if (confirmedWorkoutStore.has(dateKey)) {
                    confirmedWorkoutStore.set(dateKey, copyEntries(items));
                }

                closeConfirmation();
                renderWorkoutListForDate(dateKey);
            });
    }


    // =========================================
    // AÇÕES DENTRO DO TODAY'S WORKOUT
    // (editar / remover / marcar checkbox)
    // =========================================

    if (todayList) {

        todayList.addEventListener('click', (event) => {

            const checkbox =
                event.target.closest('input[type="checkbox"]');

            if (checkbox) {
                const item = checkbox.closest('.exercise-item');

                if (item) {
                    const itemDate = item.dataset.date || getSelectedDateKey();
                    const sourceCard = item.dataset.sourceCard;
                    const items = getSavedWorkoutForDate(itemDate);
                    const matchingIndex = items.findIndex((entry) => entry.sourceCard === sourceCard);

                    if (matchingIndex >= 0) {
                        items[matchingIndex].checked = checkbox.checked;
                        saveWorkoutForDate(itemDate, items);
                    }

                    item.classList.toggle('completed', checkbox.checked);
                }

                return;
            }

            // REMOVER

            const removeBtn =
                event.target.closest('.exercise-item-remove');

            if (removeBtn) {

                const item =
                    removeBtn.closest('.exercise-item');

                if (item) {
                    askToRemoveExercise(item);
                }

                return;
            }


            // EDITAR — mesma ação do "+ Add Exercise",
            // mas já abre o form preenchido

            const editBtn =
                event.target.closest('.exercise-item-edit');

            if (editBtn) {

                const item =
                    editBtn.closest('.exercise-item');

                const cardId =
                    item ? item.dataset.sourceCard : null;

                const sourceCard =
                    cardId
                        ? document.querySelector(
                            `.exercise-card[data-card-id="${cardId}"]`
                          )
                        : null;

                if (!sourceCard) {
                    return;
                }

                const data =
                    sourceCard.dataset.exerciseData
                        ? JSON.parse(sourceCard.dataset.exerciseData)
                        : null;

                if (!data) {
                    return;
                }

                currentCard = sourceCard;
                currentTodayItem = item;

                const categoryPanel =
                    sourceCard.closest('.category-panel');

                const category =
                    categoryPanel
                        ? categoryPanel.dataset.category
                        : '';

                populateExerciseOptions(category, data.name);

                fillForm(data);

                if (exerciseCategorySelect && category) {
                    exerciseCategorySelect.value = category;
                    exerciseCategorySelect.disabled = true;
                }


                // desce até a seção do seletor, igual o
                // botão "+ Add Exercise", e então abre o form

                if (addExerciseButton) {
                    addExerciseButton.click();
                }

                setTimeout(() => {
                    workoutStage.classList.add('form-open');
                    document.body.classList.add('workout-form-open');
                }, 1100);

                return;
            }


        });

    }


    // =========================================
    // CONFIRMAÇÃO DE SAÍDA
    // =========================================

    function askToClose() {

        const existing =
            workoutStage.querySelector('.exercise-close-confirm');

        if (existing) {
            return;
        }


        const confirmation =
            document.createElement('div');

        confirmation.className =
            'exercise-close-confirm';


        confirmation.innerHTML = `

            <div class="exercise-close-confirm-box">

                <span class="exercise-close-label">
                    UNSAVED CHANGES
                </span>

                <h3>
                    Leave this exercise?
                </h3>

                <p>
                    Your information has not been saved.
                    Do you want to leave?
                </p>

                <div class="exercise-close-actions">

                    <button type="button" class="exercise-stay-button">
                        Stay
                    </button>

                    <button type="button" class="exercise-leave-button">
                        Leave
                    </button>

                </div>

            </div>

        `;


        workoutStage.appendChild(confirmation);


        requestAnimationFrame(() => {
            confirmation.classList.add('active');
        });


        confirmation
            .querySelector('.exercise-stay-button')
            .addEventListener('click', () => {

                confirmation.classList.remove('active');

                setTimeout(() => {
                    confirmation.remove();
                }, 300);

            });


        confirmation
            .querySelector('.exercise-leave-button')
            .addEventListener('click', () => {

                confirmation.classList.remove('active');

                setTimeout(() => {
                    confirmation.remove();
                    closeForm();
                }, 250);

            });

    }


    // =========================================
    // FECHAR FORMULÁRIO
    // =========================================

    function closeForm() {

        workoutStage.classList.remove('form-open');
        document.body.classList.remove('workout-form-open');

        if (exerciseCategorySelect) {
            exerciseCategorySelect.disabled = false;
        }

        currentCard = null;
        currentTodayItem = null;
    }


    if (exerciseFormClose) {
        exerciseFormClose.addEventListener('click', askToClose);
    }

    if (exerciseFormCancel) {
        exerciseFormCancel.addEventListener('click', askToClose);
    }

    if (exerciseFormDelete) {
        exerciseFormDelete.addEventListener('click', async () => {
            if (!currentCard) {
                return;
            }

            const hasSavedData = Boolean(currentCard.dataset.exerciseData);
            if (!hasSavedData) {
                clearForm();
                closeForm();
                return;
            }

            const shouldDelete = window.confirm('Delete this preset exercise?');
            if (!shouldDelete) {
                return;
            }

            renderEmptyCard(currentCard);
            clearForm();
            try {
                await persistWorkoutTemplates();
            } catch (error) {
                reportWorkoutApiError(error);
                return;
            }
            closeForm();
        });
    }


    function showFieldError(field, message) {
        if (!field) return;

        const formGroup = field.closest('.exercise-form-group');
        const messageEl = formGroup ? formGroup.querySelector('.field-error-message') : null;

        if (formGroup) {
            formGroup.classList.add('is-invalid');
        }

        if (messageEl) {
            messageEl.textContent = message;
            messageEl.classList.add('visible');
        }
    }

    function clearFieldError(field) {
        if (!field) return;

        const formGroup = field.closest('.exercise-form-group');
        const messageEl = formGroup ? formGroup.querySelector('.field-error-message') : null;

        if (formGroup) {
            formGroup.classList.remove('is-invalid');
        }

        if (messageEl) {
            messageEl.textContent = '';
            messageEl.classList.remove('visible');
        }
    }

    function validateExerciseName(field) {
        if (!field) return true;

        const value = field.value.trim();
        if (field.tagName === 'SELECT' && value === '') {
            showFieldError(field, 'Please select an exercise.');
            return false;
        }

        const isValid = value === '' || /^[A-Za-zÀ-ÿ\s'-]+$/.test(value);

        if (!isValid) {
            showFieldError(field, 'Please use letters only for the exercise name.');
            return false;
        }

        clearFieldError(field);
        return true;
    }

    function validateNumericField(field, label) {
        if (!field) return true;

        const value = field.value.trim();
        const isValid = value === '' || /^\d+$/.test(value);

        if (!isValid) {
            showFieldError(field, `Please use numbers only for ${label}.`);
            return false;
        }

        clearFieldError(field);
        return true;
    }

    const validationFields = [
        { field: exerciseNameInput, type: 'name' },
        { field: targetSetsInput, type: 'number', label: 'target sets' },
        { field: targetRepsInput, type: 'number', label: 'target reps' },
        { field: completedSetsInput, type: 'number', label: 'sets' },
        { field: completedRepsInput, type: 'number', label: 'reps' },
        { field: exerciseWeightInput, type: 'number', label: 'weight' },
        
    ];

    validationFields.forEach(({ field, type, label }) => {
        if (!field) return;

        field.addEventListener('input', () => {
            if (type === 'name') {
                validateExerciseName(field);
            } else {
                validateNumericField(field, label);
            }
        });
    });

    // =========================================
    // SALVAR — MANDA OS DADOS PRO CARD
    // (e sincroniza o item do TODAY'S WORKOUT, se houver)
    // =========================================

    restoreSelectorCardsFromSession();

    if (exerciseFormSave) {

        exerciseFormSave.addEventListener('click', async () => {

            if (!currentCard) {
                closeForm();
                return;
            }

            const nameValid = validateExerciseName(exerciseNameInput);
            const numericValid = [
                { field: targetSetsInput, label: 'target sets' },
                { field: targetRepsInput, label: 'target reps' },
                { field: completedSetsInput, label: 'sets' },
                { field: completedRepsInput, label: 'reps' },
                { field: exerciseWeightInput, label: 'weight' }
            ].every(({ field, label }) => validateNumericField(field, label));

            if (!nameValid || !numericValid) {
                alert('Please correct the highlighted fields before saving.');
                return;
            }

            const nameValue = exerciseNameInput ? exerciseNameInput.value.trim() : '';
            const data = {
                name: nameValue,
                category: exerciseCategorySelect ? exerciseCategorySelect.value : 'general',
                targetSets: targetSetsInput ? targetSetsInput.value : '',
                targetReps: targetRepsInput ? targetRepsInput.value : '',
                sets: completedSetsInput ? completedSetsInput.value : '',
                reps: completedRepsInput ? completedRepsInput.value : '',
                weight: exerciseWeightInput ? exerciseWeightInput.value : '',
                workoutTime: workoutTimeInput ? workoutTimeInput.value : ''
            };

            if (!data.name) {
                closeForm();
                return;
            }


            renderFilledCard(currentCard, data);
            try {
                await persistWorkoutTemplates();
            } catch (error) {
                reportWorkoutApiError(error);
                return;
            }

            if (currentTodayItem) {
                const dateKey = currentTodayItem.dataset.date || getSelectedDateKey();
                const sourceCard = currentTodayItem.dataset.sourceCard;
                const items = getSavedWorkoutForDate(dateKey);
                const itemIndex = items.findIndex((item) => item.sourceCard === sourceCard);
                if (itemIndex >= 0) {
                    items[itemIndex] = {
                        ...items[itemIndex],
                        ...data,
                        date: dateKey,
                        sourceCard,
                        checked: Boolean(items[itemIndex].checked)
                    };
                    try {
                        await saveWorkoutForDate(dateKey, items);
                    } catch {
                        return;
                    }
                }
                currentTodayItem.innerHTML = buildTodayItemMarkup(data);
            }

            closeForm();

        });

    }

});


// =========================================================
// COMPLETE WORKOUT — DEIXA O DIA ATUAL VERDE
// =========================================================

document.addEventListener('DOMContentLoaded', () => {

    const completeWorkoutButton =
        document.querySelector('#completeWorkoutButton');

    const todayList =
        document.querySelector('#todayExerciseList');

    if (!completeWorkoutButton) {
        return;
    }

    completeWorkoutButton.addEventListener('click', () => {
        const selectedKey = getSelectedDateKey();

        if (!selectedKey) {
            return;
        }

        completeWorkoutForSelectedDate(selectedKey);
    });

});


// =========================================================
// SCROLL-LOCK ENTRE SEÇÃO 1 E SEÇÃO 2
// =========================================================

document.addEventListener('DOMContentLoaded', () => {

    const section1 =
        document.querySelector('.workout-page');

    const section2 =
        document.querySelector('.workout-selector');

    const addExerciseButton =
        document.querySelector('#addExerciseButton');


    if (!section1 || !section2) {
        return;
    }


    let isScrolling = false;

    const SCROLL_DURATION = 900;


    function updateWorkoutGateState() {

        const scrollPosition = window.scrollY;
        const section2Top = section2.offsetTop;

        if (scrollPosition >= section2Top - 50) {
            section2.classList.add('workout-open');
            document.body.classList.add('workout-second-section');
        } else {
            section2.classList.remove('workout-open');
            document.body.classList.remove('workout-second-section');
        }
    }

    updateWorkoutGateState();
window.addEventListener('scroll', updateWorkoutGateState, { passive: true });

    function smoothScrollTo(target) {

        if (isScrolling) {
            return;
        }

        isScrolling = true;

        const startPosition = window.scrollY;
        const targetPosition = target.offsetTop;
        const distance = targetPosition - startPosition;
        const startTime = performance.now();


        if (target === section2) {
            section2.classList.remove('workout-open');
        }


        function animateScroll(currentTime) {

            const elapsed = currentTime - startTime;
            const progress = Math.min(elapsed / SCROLL_DURATION, 1);

            const ease =
                progress < 0.5
                    ? 4 * progress * progress * progress
                    : 1 - Math.pow(-2 * progress + 2, 3) / 2;

            window.scrollTo(0, startPosition + distance * ease);

            if (progress < 1) {
                requestAnimationFrame(animateScroll);
            } else {

                isScrolling = false;

                if (target === section2) {
                    setTimeout(() => {
                        section2.classList.add('workout-open');
                    }, 180);
                }

            }

        }

        requestAnimationFrame(animateScroll);

    }


    if (addExerciseButton) {

        addExerciseButton.addEventListener('click', () => {
            smoothScrollTo(section2);
        });

    }


    window.addEventListener(
    'wheel',
    (event) => {

        const workoutStage =
            document.querySelector('.workout-stage');

        if (
            workoutStage &&
            workoutStage.classList.contains('form-open')
        ) {

            const formPage =
                document.querySelector('.exercise-form-page');

            if (formPage) {

                event.preventDefault();

                formPage.scrollTop += event.deltaY;

            }

            return;
        }


        if (isScrolling) {
            event.preventDefault();
            return;
        }
            const currentScroll = window.scrollY;
            const section1Top = section1.offsetTop;
            const section2Top = section2.offsetTop;


            if (event.deltaY > 0 && currentScroll < section2Top - 10) {
                event.preventDefault();
                smoothScrollTo(section2);
            }

            else if (event.deltaY < 0 && currentScroll > section1Top + 10) {
                event.preventDefault();

                section2.classList.remove('workout-open');

                smoothScrollTo(section1);
            }

        },
        { passive: false }
    );

});


// =========================================================
// NÍVEL DE FORA — CATEGORY CAROUSEL (sistema solar de categorias)
// =========================================================

document.addEventListener('DOMContentLoaded', () => {

    const panels = document.querySelectorAll('.category-panel');
    const navLeft = document.querySelector('.category-nav-left');
    const navRight = document.querySelector('.category-nav-right');
    const carouselEl = document.querySelector('.category-carousel');

    if (panels.length !== 4) {
        return;
    }

    function getRadius(el, varName, fallback) {
        const raw = getComputedStyle(el).getPropertyValue(varName).trim();
        const num = parseFloat(raw);
        return Number.isNaN(num) ? fallback : num;
    }

    let order = [0, 1, 2, 3];

    function updateCategoryCarousel() {

        const x = getRadius(carouselEl, '--cat-x', 440);
        const z = getRadius(carouselEl, '--cat-z', 220);
        const sideOpacity = x === 0 ? 0.35 : 0.6;

        const positions = {
            front: { transform: `translate(-50%, -50%) translateZ(${z}px) scale(1)`, zIndex: 4, opacity: 1, filter: 'brightness(1)' },
            left:  { transform: `translate(-50%, -50%) translateX(-${x}px) rotateY(${x ? 50 : 0}deg) scale(0.8)`, zIndex: 3, opacity: sideOpacity, filter: 'brightness(0.6)' },
            back:  { transform: `translate(-50%, -50%) translateZ(-${z}px) scale(0.7)`, zIndex: 1, opacity: 0, filter: 'brightness(0.3)' },
            right: { transform: `translate(-50%, -50%) translateX(${x}px) rotateY(${x ? -50 : 0}deg) scale(0.8)`, zIndex: 3, opacity: sideOpacity, filter: 'brightness(0.6)' }
        };

        const positionNames = ['front', 'left', 'back', 'right'];

        panels.forEach((panel, index) => {
            const positionIndex = order.indexOf(index);
            const settings = positions[positionNames[positionIndex]];

            panel.style.transform = settings.transform;
            panel.style.zIndex = settings.zIndex;
            panel.style.opacity = settings.opacity;
            panel.style.filter = settings.filter;

            panel.style.pointerEvents =
                positionNames[positionIndex] === 'front' ? 'auto' : 'none';
        });
    }

    function rotateLeft() {
        order = [order[3], order[0], order[1], order[2]];
        updateCategoryCarousel();
    }

    function rotateRight() {
        order = [order[1], order[2], order[3], order[0]];
        updateCategoryCarousel();
    }

    if (navLeft) navLeft.addEventListener('click', rotateRight);
    if (navRight) navRight.addEventListener('click', rotateLeft);

    window.addEventListener('resize', updateCategoryCarousel);

    updateCategoryCarousel();

});


// =========================================================
// NÍVEL DE DENTRO — EXERCISE CAROUSEL (uma instância por conjunto)
// =========================================================

document.addEventListener('DOMContentLoaded', () => {

    const carousels = document.querySelectorAll('.exercise-carousel');

    function getRadius(el, varName, fallback) {
        const raw = getComputedStyle(el).getPropertyValue(varName).trim();
        const num = parseFloat(raw);
        return Number.isNaN(num) ? fallback : num;
    }

    carousels.forEach((carousel) => {

        const cards = carousel.querySelectorAll('.exercise-card');
        const navLeft = carousel.querySelector('.exercise-nav-left');
        const navRight = carousel.querySelector('.exercise-nav-right');

        if (cards.length !== 4) {
            return;
        }

        let order = [0, 1, 2, 3];

        function updateCarousel() {

            const x = getRadius(carousel, '--ex-x', 150);
            const z = getRadius(carousel, '--ex-z', 160);
            const sideOpacity = x === 0 ? 0.45 : 0.7;

            const positions = {
                front: { transform: `translate(-50%, -50%) translateZ(${z}px) scale(1)`, zIndex: 4, opacity: 1, filter: 'brightness(1)' },
                left:  { transform: `translate(-50%, -50%) translateX(-${x}px) rotateY(${x ? 55 : 0}deg) scale(0.85)`, zIndex: 3, opacity: sideOpacity, filter: 'brightness(0.7)' },
                back:  { transform: `translate(-50%, -50%) translateZ(-${z}px) scale(0.8)`, zIndex: 1, opacity: 0.25, filter: 'brightness(0.45)' },
                right: { transform: `translate(-50%, -50%) translateX(${x}px) rotateY(${x ? -55 : 0}deg) scale(0.85)`, zIndex: 3, opacity: sideOpacity, filter: 'brightness(0.7)' }
            };

            const positionNames = ['front', 'left', 'back', 'right'];

            cards.forEach((card, index) => {
                const positionIndex = order.indexOf(index);
                const settings = positions[positionNames[positionIndex]];

                card.style.transform = settings.transform;
                card.style.zIndex = settings.zIndex;
                card.style.opacity = settings.opacity;
                card.style.filter = settings.filter;

                card.style.pointerEvents =
                    positionNames[positionIndex] === 'front' ? 'auto' : 'none';
            });
        }

        function rotateLeft() {
            order = [order[3], order[0], order[1], order[2]];
            updateCarousel();
        }

        function rotateRight() {
            order = [order[1], order[2], order[3], order[0]];
            updateCarousel();
        }

        if (navLeft) {
            navLeft.addEventListener('click', (event) => {
                event.stopPropagation();
                rotateRight();
            });
        }

        if (navRight) {
            navRight.addEventListener('click', (event) => {
                event.stopPropagation();
                rotateLeft();
            });
        }

        window.addEventListener('resize', updateCarousel);

        updateCarousel();

    });

});