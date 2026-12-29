(function() {
    const STORAGE_KEY = "easy_there_timetable";
    const ALLOWED_CATS = ["routine", "study", "break", "health", "meals", "leisure", "sleep"];
    const CAT_LABELS = {
        routine: "Routine",
        study: "Study",
        break: "Break",
        health: "Health",
        meals: "Meals",
        leisure: "Leisure",
        sleep: "Sleep"
    };
    const CAT_COLORS = {
        routine: "#a3a3a3",
        study: "#60a5fa",
        break: "#fbbf24",
        health: "#34d399",
        meals: "#fb923c",
        leisure: "#c084fc",
        sleep: "#818cf8"
    };
    const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
    const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

    const toggleFormBtn = document.getElementById("tt-toggle-form-btn");
    const dayTabsEl = document.getElementById("tt-day-tabs");
    const dayPickerEl = document.getElementById("tt-day-picker");
    const heroEl = document.getElementById("tt-hero");
    const summaryBarEl = document.getElementById("tt-summary-bar");
    const filtersEl = document.getElementById("tt-filters");
    const form = document.getElementById("tt-slot-form");
    const startInput = document.getElementById("tt-start-input");
    const endInput = document.getElementById("tt-end-input");
    const activityInput = document.getElementById("tt-activity-input");
    const categorySelect = document.getElementById("tt-category-select");
    const notesInput = document.getElementById("tt-notes-input");
    const submitBtn = document.getElementById("tt-submit-btn");
    const cancelBtn = document.getElementById("tt-cancel-btn");
    const formError = document.getElementById("tt-form-error");
    const listEl = document.getElementById("tt-list");

    let activeDay = new Date().getDay();
    let formDays = new Set([activeDay]);
    let editingId = null;
    let activeCategory = "all";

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

    function formatDuration(mins) {
        if (!Number.isFinite(mins) || mins <= 0) return "";
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        if (h > 0 && m > 0) return `${h}h ${m}m`;
        if (h > 0) return `${h}h`;
        return `${m}m`;
    }

    function getSlotDuration(slot) {
        const s = timeToMinutes(slot.startTime);
        const e = slot.endTime ? timeToMinutes(slot.endTime) : null;
        if (s === null || e === null || e <= s) return 0;
        return e - s;
    }

    function getDayPart(hhmm) {
        const m = timeToMinutes(hhmm);
        if (m === null) return "Day";
        if (m < 720) return "Morning";
        if (m < 1020) return "Afternoon";
        if (m < 1260) return "Evening";
        return "Night";
    }

    function normalizeDaysArray(raw) {
        if (!Array.isArray(raw)) return [];
        const clean = Array.from(new Set(raw.map(Number).filter(function(n) {
            return Number.isInteger(n) && n >= 0 && n <= 6;
        }))).sort(function(a, b) { return a - b; });
        return clean.length === 7 ? [] : clean;
    }

    function getEffectiveDays(slot) {
        const d = normalizeDaysArray(slot && slot.days);
        return d.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : d;
    }

    function slotMatchesDay(slot, day) {
        const d = normalizeDaysArray(slot && slot.days);
        if (d.length === 0) return true;
        return d.includes(day);
    }

    function formatDaysBadge(slot) {
        const d = normalizeDaysArray(slot && slot.days);
        if (d.length === 0) return "Every day";
        if (d.length === 5 && d.join(",") === "1,2,3,4,5") return "Weekdays";
        if (d.length === 2 && d.join(",") === "0,6") return "Weekends";
        if (d.length === 1) return DAY_SHORT[d[0]];
        return d.map(function(n) { return DAY_SHORT[n]; }).join(", ");
    }

    function normalizeSlot(raw) {
        const obj = raw && typeof raw === "object" ? raw : {};
        return {
            id: obj.id ? String(obj.id) : makeSlotId(),
            startTime: typeof obj.startTime === "string" ? obj.startTime.trim() : "00:00",
            endTime: typeof obj.endTime === "string" ? obj.endTime.trim() : "",
            activity: String(obj.activity || "Activity").trim() || "Activity",
            category: ALLOWED_CATS.includes(obj.category) ? obj.category : "routine",
            days: normalizeDaysArray(obj.days),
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

    function getDaySlots() {
        return slots.filter(function(s) { return slotMatchesDay(s, activeDay); });
    }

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

    function renderDayTabs() {
        if (!dayTabsEl) return;
        dayTabsEl.textContent = "";
        const today = new Date().getDay();
        WEEKDAY_ORDER.forEach(function(dayNum) {
            const count = slots.filter(function(s) { return slotMatchesDay(s, dayNum); }).length;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.role = "tab";
            btn.setAttribute("aria-selected", activeDay === dayNum ? "true" : "false");
            btn.className = `tt-day-tab${activeDay === dayNum ? " active" : ""}${dayNum === today ? " is-today" : ""}`;

            const nameSpan = document.createElement("span");
            nameSpan.textContent = DAY_SHORT[dayNum];
            btn.appendChild(nameSpan);

            if (count > 0) {
                const countSpan = document.createElement("span");
                countSpan.className = "tt-day-count";
                countSpan.textContent = String(count);
                btn.appendChild(countSpan);
            }

            btn.addEventListener("click", function() {
                activeDay = dayNum;
                if (!editingId) {
                    formDays = new Set([activeDay]);
                    renderDayPicker();
                }
                renderList();
            });
            dayTabsEl.appendChild(btn);
        });
    }

    function renderDayPicker() {
        if (!dayPickerEl) return;
        dayPickerEl.textContent = "";

        const label = document.createElement("span");
        label.className = "field-mini-label";
        label.textContent = "Days";
        dayPickerEl.appendChild(label);

        const group = document.createElement("div");
        group.className = "tt-day-picker-chips";

        WEEKDAY_ORDER.forEach(function(dayNum) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `tt-day-chip${formDays.has(dayNum) ? " active" : ""}`;
            btn.textContent = DAY_SHORT[dayNum];
            btn.addEventListener("click", function() {
                if (formDays.has(dayNum)) {
                    if (formDays.size > 1) formDays.delete(dayNum);
                } else {
                    formDays.add(dayNum);
                }
                renderDayPicker();
            });
            group.appendChild(btn);
        });

        const allBtn = document.createElement("button");
        allBtn.type = "button";
        allBtn.className = `tt-day-chip tt-day-chip-all${formDays.size === 7 ? " active" : ""}`;
        allBtn.textContent = "Every day";
        allBtn.addEventListener("click", function() {
            if (formDays.size === 7) {
                formDays = new Set([activeDay]);
            } else {
                formDays = new Set([0, 1, 2, 3, 4, 5, 6]);
            }
            renderDayPicker();
        });
        group.appendChild(allBtn);

        dayPickerEl.appendChild(group);
    }

    function openForm(show) {
        if (!form) return;
        form.classList.toggle("hidden", !show);
        if (toggleFormBtn) {
            toggleFormBtn.textContent = show ? "Close" : "+ Add Slot";
        }
        if (show) renderDayPicker();
    }

    function resetForm() {
        editingId = null;
        formDays = new Set([activeDay]);
        if (form) form.reset();
        if (submitBtn) submitBtn.textContent = "Save Slot";
        showError("");
        renderDayPicker();
        openForm(false);
    }

    function findActiveAndNext(daySlots) {
        const now = new Date();
        const mins = now.getHours() * 60 + now.getMinutes();
        let current = null;
        let next = null;
        let elapsedPct = 0;
        let remainingMins = 0;

        for (let i = 0; i < daySlots.length; i++) {
            const slot = daySlots[i];
            const sM = timeToMinutes(slot.startTime);
            const eM = slot.endTime ? timeToMinutes(slot.endTime) : null;
            if (sM === null) continue;
            if (eM !== null && mins >= sM && mins < eM) {
                current = slot;
                next = daySlots[i + 1] || daySlots[0] || null;
                elapsedPct = Math.max(0, Math.min(100, Math.round(((mins - sM) / (eM - sM)) * 100)));
                remainingMins = eM - mins;
                break;
            }
            if (sM > mins && !next) {
                next = slot;
                break;
            }
        }
        if (!current && daySlots.length > 0) {
            const last = daySlots[daySlots.length - 1];
            const lastStart = timeToMinutes(last.startTime);
            const firstStart = timeToMinutes(daySlots[0].startTime);
            if ((lastStart !== null && mins >= lastStart) || (firstStart !== null && mins < firstStart)) {
                current = last;
                next = daySlots[0];
            }
        }
        return {
            current: current,
            next: next,
            elapsedPct: elapsedPct,
            remainingMins: remainingMins,
            nowMins: mins
        };
    }

    function renderHero(daySlots) {
        if (!heroEl) return;
        heroEl.textContent = "";
        if (daySlots.length === 0) {
            heroEl.classList.add("hidden");
            return;
        }
        const isToday = activeDay === new Date().getDay();
        heroEl.classList.remove("hidden");

        if (!isToday) {
            const previewCard = document.createElement("div");
            previewCard.className = "tt-hero-card tt-hero-current";
            const eyebrow = document.createElement("div");
            eyebrow.className = "tt-hero-eyebrow";
            eyebrow.textContent = DAY_FULL[activeDay];
            const title = document.createElement("div");
            title.className = "tt-hero-title";
            title.textContent = `${daySlots.length} scheduled block${daySlots.length === 1 ? "" : "s"}`;
            const meta = document.createElement("div");
            meta.className = "tt-hero-meta";
            const first = daySlots[0];
            meta.textContent = `Starts at ${format12h(first.startTime)} — ${first.activity}`;
            previewCard.appendChild(eyebrow);
            previewCard.appendChild(title);
            previewCard.appendChild(meta);
            heroEl.appendChild(previewCard);
            return;
        }

        const info = findActiveAndNext(daySlots);

        const currentCard = document.createElement("div");
        currentCard.className = "tt-hero-card tt-hero-current";

        const curTop = document.createElement("div");
        curTop.className = "tt-hero-eyebrow";
        const curDot = document.createElement("span");
        curDot.className = "tt-dot";
        curDot.style.backgroundColor = info.current ? CAT_COLORS[info.current.category] : "#60a5fa";
        const curLbl = document.createElement("span");
        curLbl.textContent = "Now";
        curTop.appendChild(curDot);
        curTop.appendChild(curLbl);
        if (info.remainingMins > 0) {
            const remSpan = document.createElement("span");
            remSpan.className = "tt-hero-remaining";
            remSpan.textContent = `${formatDuration(info.remainingMins)} left`;
            curTop.appendChild(remSpan);
        }

        const curTitle = document.createElement("div");
        curTitle.className = "tt-hero-title";
        curTitle.textContent = info.current ? info.current.activity : "Free window";

        const curMeta = document.createElement("div");
        curMeta.className = "tt-hero-meta";
        if (info.current) {
            const rangeStr = info.current.endTime
                ? `${format12h(info.current.startTime)} – ${format12h(info.current.endTime)}`
                : format12h(info.current.startTime);
            curMeta.textContent = `${rangeStr} • ${CAT_LABELS[info.current.category]}`;
        } else {
            curMeta.textContent = "Between scheduled blocks";
        }

        currentCard.appendChild(curTop);
        currentCard.appendChild(curTitle);
        currentCard.appendChild(curMeta);

        if (info.current && info.current.endTime && info.remainingMins > 0) {
            const track = document.createElement("div");
            track.className = "tt-hero-progress";
            const fill = document.createElement("div");
            fill.className = "tt-hero-progress-fill";
            fill.style.width = `${info.elapsedPct}%`;
            fill.style.backgroundColor = CAT_COLORS[info.current.category];
            track.appendChild(fill);
            currentCard.appendChild(track);
        }

        const nextCard = document.createElement("div");
        nextCard.className = "tt-hero-card tt-hero-next";

        const nxtTop = document.createElement("div");
        nxtTop.className = "tt-hero-eyebrow";
        const nxtLbl = document.createElement("span");
        nxtLbl.textContent = "Up Next";
        nxtTop.appendChild(nxtLbl);

        const nxtTitle = document.createElement("div");
        nxtTitle.className = "tt-hero-title-sm";
        nxtTitle.textContent = info.next ? info.next.activity : "End of day";

        const nxtMeta = document.createElement("div");
        nxtMeta.className = "tt-hero-meta";
        if (info.next) {
            const sM = timeToMinutes(info.next.startTime);
            let untilStr = "";
            if (sM !== null) {
                let diff = sM - info.nowMins;
                if (diff < 0) diff += 1440;
                untilStr = ` • in ${formatDuration(diff)}`;
            }
            nxtMeta.textContent = `${format12h(info.next.startTime)}${untilStr}`;
        }

        nextCard.appendChild(nxtTop);
        nextCard.appendChild(nxtTitle);
        nextCard.appendChild(nxtMeta);

        heroEl.appendChild(currentCard);
        heroEl.appendChild(nextCard);
    }

    function renderSummaryBar(daySlots) {
        if (!summaryBarEl) return;
        summaryBarEl.textContent = "";
        const totals = {};
        let grandTotal = 0;

        daySlots.forEach(function(slot) {
            const dur = getSlotDuration(slot);
            if (dur > 0) {
                totals[slot.category] = (totals[slot.category] || 0) + dur;
                grandTotal += dur;
            }
        });

        if (grandTotal <= 0) {
            summaryBarEl.classList.add("hidden");
            return;
        }
        summaryBarEl.classList.remove("hidden");

        const topRow = document.createElement("div");
        topRow.className = "tt-summary-head";
        const label = document.createElement("span");
        label.className = "tt-summary-label";
        label.textContent = `${DAY_FULL[activeDay]} • ${daySlots.length} blocks • ${formatDuration(grandTotal)} planned`;
        const studyMins = totals.study || 0;
        const studySpan = document.createElement("span");
        studySpan.className = "tt-summary-highlight";
        studySpan.textContent = studyMins > 0 ? `${formatDuration(studyMins)} study` : "";
        topRow.appendChild(label);
        if (studyMins > 0) topRow.appendChild(studySpan);

        const bar = document.createElement("div");
        bar.className = "tt-dist-bar";
        Object.entries(totals).sort(function(a, b) { return b[1] - a[1]; }).forEach(function([cat, mins]) {
            const seg = document.createElement("div");
            seg.className = "tt-dist-seg";
            seg.style.width = `${(mins / grandTotal) * 100}%`;
            seg.style.backgroundColor = CAT_COLORS[cat] || "#525252";
            seg.title = `${CAT_LABELS[cat]}: ${formatDuration(mins)}`;
            bar.appendChild(seg);
        });

        const legend = document.createElement("div");
        legend.className = "tt-dist-legend";
        Object.entries(totals).sort(function(a, b) { return b[1] - a[1]; }).forEach(function([cat, mins]) {
            const item = document.createElement("span");
            item.className = "tt-legend-item";
            const dot = document.createElement("span");
            dot.className = "tt-dot";
            dot.style.backgroundColor = CAT_COLORS[cat];
            const txt = document.createElement("span");
            txt.textContent = `${CAT_LABELS[cat]} ${formatDuration(mins)}`;
            item.appendChild(dot);
            item.appendChild(txt);
            legend.appendChild(item);
        });

        summaryBarEl.appendChild(topRow);
        summaryBarEl.appendChild(bar);
        summaryBarEl.appendChild(legend);
    }

    function renderFilters(daySlots) {
        if (!filtersEl) return;
        filtersEl.textContent = "";
        if (daySlots.length === 0) {
            filtersEl.classList.add("hidden");
            return;
        }
        filtersEl.classList.remove("hidden");

        const counts = {};
        daySlots.forEach(function(s) {
            counts[s.category] = (counts[s.category] || 0) + 1;
        });

        const allBtn = document.createElement("button");
        allBtn.type = "button";
        allBtn.className = `tt-filter-chip${activeCategory === "all" ? " active" : ""}`;
        allBtn.textContent = `All (${daySlots.length})`;
        allBtn.addEventListener("click", function() {
            activeCategory = "all";
            renderFilters(daySlots);
            renderList();
        });
        filtersEl.appendChild(allBtn);

        ALLOWED_CATS.forEach(function(cat) {
            if (!counts[cat]) return;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `tt-filter-chip${activeCategory === cat ? " active" : ""}`;
            const dot = document.createElement("span");
            dot.className = "tt-dot";
            dot.style.backgroundColor = CAT_COLORS[cat];
            const txt = document.createElement("span");
            txt.textContent = `${CAT_LABELS[cat]} (${counts[cat]})`;
            btn.appendChild(dot);
            btn.appendChild(txt);
            btn.addEventListener("click", function() {
                activeCategory = cat;
                renderFilters(daySlots);
                renderList();
            });
            filtersEl.appendChild(btn);
        });
    }

    function renderList() {
        if (!listEl) return;
        listEl.textContent = "";
        renderDayTabs();
        const daySlots = getDaySlots();
        renderHero(daySlots);
        renderSummaryBar(daySlots);
        renderFilters(daySlots);

        if (daySlots.length === 0) {
            const empty = document.createElement("div");
            empty.className = "projects-empty";
            empty.textContent = `No slots for ${DAY_FULL[activeDay]} yet. Click + Add Slot or populate it via MCP.`;
            listEl.appendChild(empty);
            return;
        }

        const filtered = activeCategory === "all"
            ? daySlots
            : daySlots.filter(function(s) { return s.category === activeCategory; });

        if (filtered.length === 0) {
            const empty = document.createElement("div");
            empty.className = "projects-empty";
            empty.textContent = `No ${CAT_LABELS[activeCategory].toLowerCase()} slots on ${DAY_FULL[activeDay]}.`;
            listEl.appendChild(empty);
            return;
        }

        const isToday = activeDay === new Date().getDay();
        const activeInfo = isToday ? findActiveAndNext(daySlots) : { current: null };
        let lastPart = "";

        filtered.forEach(function(slot) {
            const part = getDayPart(slot.startTime);
            if (activeCategory === "all" && part !== lastPart) {
                lastPart = part;
                const heading = document.createElement("div");
                heading.className = "tt-group-heading";
                heading.textContent = part;
                listEl.appendChild(heading);
            }

            const isNow = isToday && activeInfo.current && activeInfo.current.id === slot.id;
            const dur = getSlotDuration(slot);

            const item = document.createElement("div");
            item.className = `tt-item${isNow ? " is-now" : ""}`;

            const timeCol = document.createElement("div");
            timeCol.className = "tt-tl-time";
            const startEl = document.createElement("span");
            startEl.className = "tt-tl-start";
            startEl.textContent = format12h(slot.startTime);
            timeCol.appendChild(startEl);
            if (slot.endTime) {
                const endEl = document.createElement("span");
                endEl.className = "tt-tl-end";
                endEl.textContent = format12h(slot.endTime);
                timeCol.appendChild(endEl);
            }

            const railCol = document.createElement("div");
            railCol.className = "tt-tl-rail";
            const node = document.createElement("span");
            node.className = "tt-tl-node";
            node.style.backgroundColor = CAT_COLORS[slot.category];
            if (isNow) {
                node.style.boxShadow = "0 0 0 4px rgba(96, 165, 250, 0.25)";
            }
            railCol.appendChild(node);

            const card = document.createElement("div");
            card.className = `tt-card cat-${slot.category}`;

            const body = document.createElement("div");
            body.className = "tt-card-main";

            const titleRow = document.createElement("div");
            titleRow.className = "tt-title-row";

            const actEl = document.createElement("span");
            actEl.className = "tt-activity";
            actEl.textContent = slot.activity;
            titleRow.appendChild(actEl);

            if (isNow) {
                const nowTag = document.createElement("span");
                nowTag.className = "tt-now-tag";
                nowTag.textContent = "Now";
                titleRow.appendChild(nowTag);
            }

            const metaRow = document.createElement("div");
            metaRow.className = "tt-meta-row";

            const pill = document.createElement("span");
            pill.className = "tt-cat-pill";
            pill.textContent = CAT_LABELS[slot.category];
            metaRow.appendChild(pill);

            if (dur > 0) {
                const durPill = document.createElement("span");
                durPill.className = "tt-dur-pill";
                durPill.textContent = formatDuration(dur);
                metaRow.appendChild(durPill);
            }

            const daysPill = document.createElement("span");
            daysPill.className = "tt-dur-pill";
            daysPill.textContent = formatDaysBadge(slot);
            metaRow.appendChild(daysPill);

            body.appendChild(titleRow);
            body.appendChild(metaRow);

            if (slot.notes) {
                const noteEl = document.createElement("div");
                noteEl.className = "tt-notes";
                noteEl.textContent = slot.notes;
                body.appendChild(noteEl);
            }

            const actions = document.createElement("div");
            actions.className = "tt-card-actions";

            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "todo-edit-btn";
            editBtn.textContent = "Edit";
            editBtn.addEventListener("click", function() {
                editingId = slot.id;
                formDays = new Set(getEffectiveDays(slot));
                if (startInput) startInput.value = slot.startTime;
                if (endInput) endInput.value = slot.endTime || "";
                if (activityInput) activityInput.value = slot.activity;
                if (categorySelect) categorySelect.value = slot.category;
                if (notesInput) notesInput.value = slot.notes || "";
                if (submitBtn) submitBtn.textContent = "Update Slot";
                showError("");
                openForm(true);
                if (activityInput) activityInput.focus();
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "todo-edit-btn";
            const effDays = getEffectiveDays(slot);
            delBtn.textContent = effDays.length > 1 ? `Remove ${DAY_SHORT[activeDay]}` : "Delete";
            delBtn.addEventListener("click", function() {
                const currentEff = getEffectiveDays(slot);
                if (currentEff.length > 1) {
                    const remaining = currentEff.filter(function(d) { return d !== activeDay; });
                    const idx = slots.findIndex(function(s) { return s.id === slot.id; });
                    if (idx >= 0) {
                        slots[idx] = normalizeSlot({
                            ...slots[idx],
                            days: remaining,
                            updatedAt: new Date().toISOString()
                        });
                    }
                    saveSlots();
                } else {
                    slots = slots.filter(function(s) { return s.id !== slot.id; });
                    saveSlots();
                    if (window.EasyThereFirebase && window.EasyThereFirebase.deleteTimetableSlotFromCloud) {
                        window.EasyThereFirebase.deleteTimetableSlotFromCloud(slot.id);
                    }
                }
                if (editingId === slot.id) resetForm();
                renderList();
            });

            actions.appendChild(editBtn);
            actions.appendChild(delBtn);

            card.appendChild(body);
            card.appendChild(actions);

            item.appendChild(timeCol);
            item.appendChild(railCol);
            item.appendChild(card);
            listEl.appendChild(item);
        });
    }

    if (toggleFormBtn) {
        toggleFormBtn.addEventListener("click", function() {
            const isHidden = form && form.classList.contains("hidden");
            if (isHidden) {
                editingId = null;
                formDays = new Set([activeDay]);
                if (submitBtn) submitBtn.textContent = "Save Slot";
                openForm(true);
                if (activityInput) activityInput.focus();
            } else {
                resetForm();
            }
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

            const chosenDays = normalizeDaysArray(Array.from(formDays));
            const payload = normalizeSlot({
                id: editingId || makeSlotId(),
                startTime: start,
                endTime: end,
                activity: activity,
                category: categorySelect ? categorySelect.value : "routine",
                days: chosenDays,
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

    renderDayPicker();
    renderList();
    setInterval(function() {
        renderHero(getDaySlots());
    }, 30000);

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
