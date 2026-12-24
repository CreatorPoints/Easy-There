(function() {
    const STORAGE_KEY = "easy_there_reminders";
    const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

    const form = document.getElementById("task-reminder-form");
    const titleInput = document.getElementById("rem-title-input");
    const typeSelect = document.getElementById("rem-type-select");
    const timeInput = document.getElementById("rem-time-input");
    const weeklyRow = document.getElementById("rem-weekly-row");
    const weekdayGrid = document.getElementById("rem-weekday-buttons");
    const monthlyRow = document.getElementById("rem-monthly-row");
    const monthDayInput = document.getElementById("rem-monthday-input");
    const datesRow = document.getElementById("rem-dates-row");
    const datePicker = document.getElementById("rem-date-picker");
    const addDateBtn = document.getElementById("rem-add-date-btn");
    const datesChips = document.getElementById("rem-dates-chips");
    const notesInput = document.getElementById("rem-notes-input");
    const urlInput = document.getElementById("rem-url-input");
    const submitBtn = document.getElementById("rem-submit-btn");
    const formError = document.getElementById("rem-form-error");
    const listEl = document.getElementById("rem-list");
    const filterButtons = document.querySelectorAll("[data-rem-filter]");

    let selectedWeekdays = new Set([1, 3, 5]);
    let selectedDates = [];
    let editingId = null;
    let currentFilter = "active";

    function makeReminderId() {
        if (window.crypto && crypto.getRandomValues) {
            const bytes = new Uint8Array(4);
            crypto.getRandomValues(bytes);
            const hex = Array.from(bytes).map(function(b) {
                return b.toString(16).padStart(2, "0");
            }).join("");
            return `rem_${Date.now()}_${hex}`;
        }
        return `rem_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
    }

    function sanitizeSafeUrl(val) {
        const s = String(val || "").trim();
        if (!s) return "";
        try {
            const u = new URL(s);
            if (u.protocol === "http:" || u.protocol === "https:") return u.toString();
        } catch (e) {}
        return "";
    }

    function getLocalTodayIso() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    }

    function normalizeReminder(raw) {
        const obj = raw && typeof raw === "object" ? raw : {};
        const scheduleType = ["daily", "weekly", "monthly", "dates"].includes(obj.scheduleType) ? obj.scheduleType : "daily";
        const daysOfWeek = Array.isArray(obj.daysOfWeek)
            ? Array.from(new Set(obj.daysOfWeek.map(Number).filter(function(n) { return Number.isInteger(n) && n >= 0 && n <= 6; }))).sort(function(a, b) { return a - b; })
            : [];
        const dom = Number.isInteger(Number(obj.dayOfMonth)) && Number(obj.dayOfMonth) >= 1 && Number(obj.dayOfMonth) <= 31
            ? Number(obj.dayOfMonth)
            : 1;
        const dates = Array.isArray(obj.dates)
            ? Array.from(new Set(obj.dates.map(function(s) { return String(s || "").trim(); }).filter(function(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }))).sort()
            : [];
        return {
            id: obj.id ? String(obj.id) : makeReminderId(),
            title: String(obj.title || "Reminder").trim() || "Reminder",
            scheduleType: scheduleType,
            daysOfWeek: scheduleType === "weekly" ? daysOfWeek : [],
            dayOfMonth: scheduleType === "monthly" ? dom : 1,
            dates: scheduleType === "dates" ? dates : [],
            time: typeof obj.time === "string" ? obj.time.trim() : "",
            notes: typeof obj.notes === "string" ? obj.notes.trim() : "",
            url: sanitizeSafeUrl(obj.url || ""),
            enabled: obj.enabled !== false,
            lastCompletedDate: typeof obj.lastCompletedDate === "string" ? obj.lastCompletedDate : "",
            createdAt: obj.createdAt || new Date().toISOString(),
            updatedAt: obj.updatedAt || new Date().toISOString()
        };
    }

    function loadReminders() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            const list = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(list)) return [];
            return list.map(normalizeReminder).sort(function(a, b) {
                return String(a.time || "99:99").localeCompare(String(b.time || "99:99"));
            });
        } catch (e) {
            return [];
        }
    }

    let reminders = loadReminders();

    function saveReminders() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(reminders));
        } catch (e) {}
        if (window.EasyThereFirebase && window.EasyThereFirebase.syncRemindersToCloud) {
            window.EasyThereFirebase.syncRemindersToCloud(reminders);
        }
    }

    function matchesDate(rem, dateStr) {
        if (!rem || rem.enabled === false) return false;
        const parts = dateStr.split("-").map(Number);
        const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
        if (rem.scheduleType === "daily") return true;
        if (rem.scheduleType === "weekly") return rem.daysOfWeek.includes(dt.getUTCDay());
        if (rem.scheduleType === "monthly") return rem.dayOfMonth === parts[2];
        if (rem.scheduleType === "dates") return rem.dates.includes(dateStr);
        return false;
    }

    function describeSchedule(rem) {
        let base = "Every day";
        if (rem.scheduleType === "weekly") {
            const names = rem.daysOfWeek.map(function(d) { return WEEKDAY_NAMES[d] || ""; }).filter(Boolean);
            base = names.length > 0 ? `Weekly: ${names.join(", ")}` : "Weekly";
        } else if (rem.scheduleType === "monthly") {
            base = `Monthly on day ${rem.dayOfMonth}`;
        } else if (rem.scheduleType === "dates") {
            base = rem.dates.length > 0 ? `Dates: ${rem.dates.join(", ")}` : "Specific dates";
        }
        return rem.time ? `${base} • ${rem.time}` : base;
    }

    function showError(msg) {
        if (!formError) return;
        if (!msg) {
            formError.textContent = "";
            formError.classList.add("hidden");
        } else {
            formError.textContent = msg;
            formError.classList.remove("hidden");
        }
    }

    function renderWeekdayButtons() {
        if (!weekdayGrid) return;
        weekdayGrid.textContent = "";
        WEEKDAY_NAMES.forEach(function(label, idx) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `rem-day-pill${selectedWeekdays.has(idx) ? " active" : ""}`;
            btn.textContent = label;
            btn.addEventListener("click", function() {
                if (selectedWeekdays.has(idx)) {
                    selectedWeekdays.delete(idx);
                } else {
                    selectedWeekdays.add(idx);
                }
                renderWeekdayButtons();
            });
            weekdayGrid.appendChild(btn);
        });
    }

    function renderDateChips() {
        if (!datesChips) return;
        datesChips.textContent = "";
        selectedDates.forEach(function(dateStr) {
            const chip = document.createElement("span");
            chip.className = "pw-tag-chip";
            const txt = document.createElement("span");
            txt.textContent = dateStr;
            const rm = document.createElement("button");
            rm.type = "button";
            rm.className = "pw-tag-rm";
            rm.textContent = "×";
            rm.setAttribute("aria-label", `Remove date ${dateStr}`);
            rm.addEventListener("click", function() {
                selectedDates = selectedDates.filter(function(d) { return d !== dateStr; });
                renderDateChips();
            });
            chip.appendChild(txt);
            chip.appendChild(rm);
            datesChips.appendChild(chip);
        });
    }

    function syncPickerVisibility() {
        const type = typeSelect ? typeSelect.value : "weekly";
        if (weeklyRow) weeklyRow.classList.toggle("hidden", type !== "weekly");
        if (monthlyRow) monthlyRow.classList.toggle("hidden", type !== "monthly");
        if (datesRow) datesRow.classList.toggle("hidden", type !== "dates");
    }

    function resetFormState() {
        editingId = null;
        if (form) form.reset();
        if (typeSelect) typeSelect.value = "weekly";
        selectedWeekdays = new Set([1, 3, 5]);
        selectedDates = [];
        if (monthDayInput) monthDayInput.value = "1";
        if (submitBtn) submitBtn.textContent = "Add Task";
        showError("");
        renderWeekdayButtons();
        renderDateChips();
        syncPickerVisibility();
    }

    function populateFormForEdit(rem) {
        editingId = rem.id;
        if (titleInput) titleInput.value = rem.title;
        if (typeSelect) typeSelect.value = rem.scheduleType;
        if (timeInput) timeInput.value = rem.time || "";
        if (notesInput) notesInput.value = rem.notes || "";
        if (urlInput) urlInput.value = rem.url || "";
        selectedWeekdays = new Set(rem.daysOfWeek || []);
        if (monthDayInput) monthDayInput.value = String(rem.dayOfMonth || 1);
        selectedDates = Array.isArray(rem.dates) ? rem.dates.slice() : [];
        if (submitBtn) submitBtn.textContent = "Save Task";
        showError("");
        renderWeekdayButtons();
        renderDateChips();
        syncPickerVisibility();
        if (titleInput) titleInput.focus();
    }

    function renderList() {
        if (!listEl) return;
        listEl.textContent = "";
        const todayIso = getLocalTodayIso();

        const filtered = reminders.filter(function(r) {
            if (currentFilter === "paused") return !r.enabled;
            if (currentFilter === "today") return matchesDate(r, todayIso);
            return r.enabled;
        });

        if (filtered.length === 0) {
            const empty = document.createElement("div");
            empty.className = "projects-empty";
            empty.textContent = currentFilter === "paused"
                ? "No paused tasks."
                : (currentFilter === "today" ? "No tasks scheduled for today." : "No active recurring tasks yet. Add one above.");
            listEl.appendChild(empty);
            return;
        }

        filtered.forEach(function(rem) {
            const isDueToday = matchesDate(rem, todayIso);
            const doneToday = rem.lastCompletedDate === todayIso;

            const card = document.createElement("div");
            card.className = `rem-card${rem.enabled ? "" : " paused"}${doneToday ? " done-today" : ""}`;

            const left = document.createElement("div");
            left.className = "rem-card-left";

            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.className = "todo-checkbox";
            cb.checked = doneToday;
            cb.setAttribute("aria-label", `Mark ${rem.title} done for today`);
            cb.addEventListener("change", function() {
                rem.lastCompletedDate = cb.checked ? todayIso : "";
                rem.updatedAt = new Date().toISOString();
                saveReminders();
                renderList();
            });
            left.appendChild(cb);

            const body = document.createElement("div");
            body.className = "rem-card-body";

            const titleEl = document.createElement("div");
            titleEl.className = "rem-card-title";
            titleEl.textContent = rem.title;
            body.appendChild(titleEl);

            const meta = document.createElement("div");
            meta.className = "rem-card-meta";

            const schedBadge = document.createElement("span");
            schedBadge.className = "todo-badge recurring";
            schedBadge.textContent = describeSchedule(rem);
            meta.appendChild(schedBadge);

            if (isDueToday && !doneToday) {
                const todayBadge = document.createElement("span");
                todayBadge.className = "todo-badge priority-high";
                todayBadge.textContent = "Today";
                meta.appendChild(todayBadge);
            } else if (doneToday) {
                const doneBadge = document.createElement("span");
                doneBadge.className = "todo-badge";
                doneBadge.textContent = "Done today";
                meta.appendChild(doneBadge);
            }

            if (rem.url) {
                const link = document.createElement("a");
                link.href = rem.url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.className = "pw-task-url-pill";
                link.textContent = "Link";
                meta.appendChild(link);
            }

            body.appendChild(meta);

            if (rem.notes) {
                const noteEl = document.createElement("div");
                noteEl.className = "rem-card-notes";
                noteEl.textContent = rem.notes;
                body.appendChild(noteEl);
            }

            left.appendChild(body);
            card.appendChild(left);

            const actions = document.createElement("div");
            actions.className = "rem-card-actions";

            const toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = "todo-edit-btn";
            toggleBtn.textContent = rem.enabled ? "Pause" : "Resume";
            toggleBtn.addEventListener("click", function() {
                rem.enabled = !rem.enabled;
                rem.updatedAt = new Date().toISOString();
                saveReminders();
                renderList();
            });

            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "todo-edit-btn";
            editBtn.textContent = "Edit";
            editBtn.addEventListener("click", function() {
                populateFormForEdit(rem);
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "todo-edit-btn";
            delBtn.textContent = "Delete";
            delBtn.addEventListener("click", function() {
                reminders = reminders.filter(function(r) { return r.id !== rem.id; });
                saveReminders();
                if (window.EasyThereFirebase && window.EasyThereFirebase.deleteReminderFromCloud) {
                    window.EasyThereFirebase.deleteReminderFromCloud(rem.id);
                }
                if (editingId === rem.id) resetFormState();
                renderList();
            });

            actions.appendChild(toggleBtn);
            actions.appendChild(editBtn);
            actions.appendChild(delBtn);
            card.appendChild(actions);

            listEl.appendChild(card);
        });
    }

    if (typeSelect) {
        typeSelect.addEventListener("change", syncPickerVisibility);
    }

    if (addDateBtn && datePicker) {
        addDateBtn.addEventListener("click", function() {
            const val = datePicker.value.trim();
            if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
            if (!selectedDates.includes(val)) {
                selectedDates.push(val);
                selectedDates.sort();
                renderDateChips();
            }
            datePicker.value = "";
        });
    }

    filterButtons.forEach(function(btn) {
        btn.addEventListener("click", function() {
            currentFilter = btn.getAttribute("data-rem-filter") || "active";
            filterButtons.forEach(function(b) {
                b.classList.toggle("active", b === btn);
            });
            renderList();
        });
    });

    if (form) {
        form.addEventListener("submit", function(e) {
            e.preventDefault();
            showError("");
            const title = titleInput ? titleInput.value.trim() : "";
            if (!title) return;

            const scheduleType = typeSelect ? typeSelect.value : "daily";
            if (scheduleType === "weekly" && selectedWeekdays.size === 0) {
                showError("Select at least one weekday.");
                return;
            }
            if (scheduleType === "dates" && selectedDates.length === 0) {
                showError("Add at least one specific date.");
                return;
            }
            const rawUrl = urlInput ? urlInput.value.trim() : "";
            const safeUrl = sanitizeSafeUrl(rawUrl);
            if (rawUrl && !safeUrl) {
                showError("Link must start with http:// or https://.");
                return;
            }

            const payload = normalizeReminder({
                id: editingId || makeReminderId(),
                title: title,
                scheduleType: scheduleType,
                daysOfWeek: Array.from(selectedWeekdays),
                dayOfMonth: monthDayInput ? Number(monthDayInput.value) : 1,
                dates: selectedDates.slice(),
                time: timeInput ? timeInput.value : "",
                notes: notesInput ? notesInput.value.trim() : "",
                url: safeUrl,
                enabled: true,
                updatedAt: new Date().toISOString()
            });

            if (editingId) {
                const idx = reminders.findIndex(function(r) { return r.id === editingId; });
                if (idx >= 0) {
                    payload.enabled = reminders[idx].enabled;
                    payload.lastCompletedDate = reminders[idx].lastCompletedDate;
                    payload.createdAt = reminders[idx].createdAt;
                    reminders[idx] = payload;
                }
            } else {
                reminders.push(payload);
            }

            saveReminders();
            resetFormState();
            renderList();
        });
    }

    renderWeekdayButtons();
    renderDateChips();
    syncPickerVisibility();
    renderList();

    if (window.EasyThereFirebase) {
        window.EasyThereFirebase.onUserChanged(async function(user) {
            if (user && window.EasyThereFirebase.fetchRemindersFromCloud) {
                const cloudReminders = await window.EasyThereFirebase.fetchRemindersFromCloud();
                if (Array.isArray(cloudReminders) && cloudReminders.length > 0) {
                    reminders = cloudReminders.map(normalizeReminder);
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(reminders));
                    renderList();
                } else if (reminders.length > 0) {
                    await window.EasyThereFirebase.syncRemindersToCloud(reminders);
                }
            }
        });
    }

    window.EasyThereTasks = {
        reload: function() {
            reminders = loadReminders();
            renderList();
        }
    };
})();
