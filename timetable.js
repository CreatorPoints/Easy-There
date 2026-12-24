(function() {
    const STORAGE_KEY = "easy_there_timetable";
    const ALLOWED_CATS = ["routine", "study", "break", "health", "meals", "leisure", "sleep"];

    const form = document.getElementById("tt-slot-form");
    const startInput = document.getElementById("tt-start-input");
    const endInput = document.getElementById("tt-end-input");
    const activityInput = document.getElementById("tt-activity-input");
    const categorySelect = document.getElementById("tt-category-select");
    const notesInput = document.getElementById("tt-notes-input");
    const submitBtn = document.getElementById("tt-submit-btn");
    const cancelBtn = document.getElementById("tt-cancel-btn");
    const formError = document.getElementById("tt-form-error");
    const nowBanner = document.getElementById("tt-now-banner");
    const listEl = document.getElementById("tt-list");

    let editingId = null;

    function makeSlotId() {
        if (window.crypto && crypto.getRandomValues) {
            const bytes = new Uint8Array(4);
            crypto.getRandomValues(bytes);
            const hex = Array.from(bytes).map(function(b) {
                return b.toString(16).padStart(2, "0");
            }).join("");
            return `tt_${Date.now()}_${hex}`;
        }
        return `tt_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
    }

    function timeToMinutes(hhmm) {
        const m = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
        if (!m) return null;
        return Number(m[1]) * 60 + Number(m[2]);
    }

    function format12h(hhmm) {
        const m = String(hhmm || "").trim().match(/^(\d{1,2}):(\d{2})$/);
        if (!m) return "";
        const h = Number(m[1]);
        const min = String(Number(m[2])).padStart(2, "0");
        const suffix = h >= 12 ? "PM" : "AM";
        const h12 = h % 12 === 0 ? 12 : h % 12;
        return `${h12}:${min} ${suffix}`;
    }

    function formatRange(slot) {
        const s = format12h(slot.startTime);
        const e = format12h(slot.endTime);
        return e ? `${s} – ${e}` : s;
    }

    function normalizeSlot(raw) {
        const obj = raw && typeof raw === "object" ? raw : {};
        return {
            id: obj.id ? String(obj.id) : makeSlotId(),
            startTime: typeof obj.startTime === "string" ? obj.startTime.trim() : "00:00",
            endTime: typeof obj.endTime === "string" ? obj.endTime.trim() : "",
            activity: String(obj.activity || "Activity").trim() || "Activity",
            category: ALLOWED_CATS.includes(obj.category) ? obj.category : "routine",
            notes: typeof obj.notes === "string" ? obj.notes.trim() : "",
            createdAt: obj.createdAt || new Date().toISOString(),
            updatedAt: obj.updatedAt || new Date().toISOString()
        };
    }

    function sortSlots(list) {
        return list.slice().sort(function(a, b) {
            return String(a.startTime || "99:99").localeCompare(String(b.startTime || "99:99"));
        });
    }

    function loadSlots() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            const list = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(list)) return [];
            return sortSlots(list.map(normalizeSlot));
        } catch (e) {
            return [];
        }
    }

    let slots = loadSlots();

    function saveSlots() {
        slots = sortSlots(slots);
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));
        } catch (e) {}
        if (window.EasyThereFirebase && window.EasyThereFirebase.syncTimetableToCloud) {
            window.EasyThereFirebase.syncTimetableToCloud(slots);
        }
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

    function resetForm() {
        editingId = null;
        if (form) form.reset();
        if (submitBtn) submitBtn.textContent = "Add Slot";
        if (cancelBtn) cancelBtn.classList.add("hidden");
        showError("");
    }

    function findActiveAndNext() {
        const now = new Date();
        const mins = now.getHours() * 60 + now.getMinutes();
        let current = null;
        let next = null;

        for (let i = 0; i < slots.length; i++) {
            const slot = slots[i];
            const sM = timeToMinutes(slot.startTime);
            const eM = slot.endTime ? timeToMinutes(slot.endTime) : null;
            if (sM === null) continue;
            if (eM !== null && mins >= sM && mins < eM) {
                current = slot;
                next = slots[i + 1] || slots[0] || null;
                break;
            }
            if (sM > mins && !next) {
                next = slot;
                break;
            }
        }
        if (!current && !next && slots.length > 0) {
            current = slots[slots.length - 1];
            next = slots[0];
        }
        return { current: current, next: next };
    }

    function renderBanner() {
        if (!nowBanner) return;
        nowBanner.textContent = "";
        if (slots.length === 0) {
            nowBanner.classList.add("hidden");
            return;
        }
        const info = findActiveAndNext();
        if (!info.current && !info.next) {
            nowBanner.classList.add("hidden");
            return;
        }
        nowBanner.classList.remove("hidden");

        if (info.current) {
            const curWrap = document.createElement("div");
            curWrap.className = "tt-banner-item";
            const lbl = document.createElement("span");
            lbl.className = "tt-banner-label";
            lbl.textContent = "Now";
            const val = document.createElement("span");
            val.className = "tt-banner-value";
            val.textContent = `${info.current.activity} (${formatRange(info.current)})`;
            curWrap.appendChild(lbl);
            curWrap.appendChild(val);
            nowBanner.appendChild(curWrap);
        }

        if (info.next && info.next !== info.current) {
            const nxtWrap = document.createElement("div");
            nxtWrap.className = "tt-banner-item";
            const lbl = document.createElement("span");
            lbl.className = "tt-banner-label";
            lbl.textContent = "Next";
            const val = document.createElement("span");
            val.className = "tt-banner-value";
            val.textContent = `${info.next.activity} (${formatRange(info.next)})`;
            nxtWrap.appendChild(lbl);
            nxtWrap.appendChild(val);
            nowBanner.appendChild(nxtWrap);
        }
    }

    function renderList() {
        if (!listEl) return;
        listEl.textContent = "";
        renderBanner();

        if (slots.length === 0) {
            const empty = document.createElement("div");
            empty.className = "projects-empty";
            empty.textContent = "No timetable slots yet. Add one above or ask your MCP agent to populate it.";
            listEl.appendChild(empty);
            return;
        }

        const activeInfo = findActiveAndNext();

        slots.forEach(function(slot) {
            const isNow = activeInfo.current && activeInfo.current.id === slot.id;
            const row = document.createElement("div");
            row.className = `tt-row cat-${slot.category}${isNow ? " is-now" : ""}`;

            const timeCol = document.createElement("div");
            timeCol.className = "tt-time-col";
            timeCol.textContent = formatRange(slot);

            const bodyCol = document.createElement("div");
            bodyCol.className = "tt-body-col";

            const titleRow = document.createElement("div");
            titleRow.className = "tt-title-row";

            const actEl = document.createElement("span");
            actEl.className = "tt-activity";
            actEl.textContent = slot.activity;

            const pill = document.createElement("span");
            pill.className = `tt-cat-pill cat-${slot.category}`;
            pill.textContent = slot.category;

            titleRow.appendChild(actEl);
            titleRow.appendChild(pill);
            if (isNow) {
                const nowTag = document.createElement("span");
                nowTag.className = "tt-now-tag";
                nowTag.textContent = "Now";
                titleRow.appendChild(nowTag);
            }
            bodyCol.appendChild(titleRow);

            if (slot.notes) {
                const noteEl = document.createElement("div");
                noteEl.className = "tt-notes";
                noteEl.textContent = slot.notes;
                bodyCol.appendChild(noteEl);
            }

            const actionsCol = document.createElement("div");
            actionsCol.className = "rem-card-actions";

            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "todo-edit-btn";
            editBtn.textContent = "Edit";
            editBtn.addEventListener("click", function() {
                editingId = slot.id;
                if (startInput) startInput.value = slot.startTime;
                if (endInput) endInput.value = slot.endTime || "";
                if (activityInput) activityInput.value = slot.activity;
                if (categorySelect) categorySelect.value = slot.category;
                if (notesInput) notesInput.value = slot.notes || "";
                if (submitBtn) submitBtn.textContent = "Save Slot";
                if (cancelBtn) cancelBtn.classList.remove("hidden");
                showError("");
                if (activityInput) activityInput.focus();
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "todo-edit-btn";
            delBtn.textContent = "Delete";
            delBtn.addEventListener("click", function() {
                slots = slots.filter(function(s) { return s.id !== slot.id; });
                saveSlots();
                if (window.EasyThereFirebase && window.EasyThereFirebase.deleteTimetableSlotFromCloud) {
                    window.EasyThereFirebase.deleteTimetableSlotFromCloud(slot.id);
                }
                if (editingId === slot.id) resetForm();
                renderList();
            });

            actionsCol.appendChild(editBtn);
            actionsCol.appendChild(delBtn);

            row.appendChild(timeCol);
            row.appendChild(bodyCol);
            row.appendChild(actionsCol);
            listEl.appendChild(row);
        });
    }

    if (cancelBtn) {
        cancelBtn.addEventListener("click", resetForm);
    }

    if (form) {
        form.addEventListener("submit", function(e) {
            e.preventDefault();
            showError("");
            const start = startInput ? startInput.value.trim() : "";
            const end = endInput ? endInput.value.trim() : "";
            const activity = activityInput ? activityInput.value.trim() : "";
            if (!start || !activity) return;

            const sM = timeToMinutes(start);
            const eM = end ? timeToMinutes(end) : null;
            if (sM === null) {
                showError("Start time must be valid.");
                return;
            }
            if (end && (eM === null || eM <= sM)) {
                showError("End time must be after start time.");
                return;
            }

            const payload = normalizeSlot({
                id: editingId || makeSlotId(),
                startTime: start,
                endTime: end,
                activity: activity,
                category: categorySelect ? categorySelect.value : "routine",
                notes: notesInput ? notesInput.value.trim() : "",
                updatedAt: new Date().toISOString()
            });

            if (editingId) {
                const idx = slots.findIndex(function(s) { return s.id === editingId; });
                if (idx >= 0) {
                    payload.createdAt = slots[idx].createdAt;
                    slots[idx] = payload;
                }
            } else {
                slots.push(payload);
            }

            saveSlots();
            resetForm();
            renderList();
        });
    }

    renderList();
    setInterval(renderBanner, 60000);

    if (window.EasyThereFirebase) {
        window.EasyThereFirebase.onUserChanged(async function(user) {
            if (user && window.EasyThereFirebase.fetchTimetableFromCloud) {
                const cloudSlots = await window.EasyThereFirebase.fetchTimetableFromCloud();
                if (Array.isArray(cloudSlots) && cloudSlots.length > 0) {
                    slots = sortSlots(cloudSlots.map(normalizeSlot));
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));
                    renderList();
                } else if (slots.length > 0) {
                    await window.EasyThereFirebase.syncTimetableToCloud(slots);
                }
            }
        });
    }

    window.EasyThereTimetable = {
        reload: function() {
            slots = loadSlots();
            renderList();
        }
    };
})();
