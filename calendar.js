const monthYearEl = document.getElementById("calendar-month-year");
const calendarDaysEl = document.getElementById("calendar-days");
const prevBtn = document.getElementById("calendar-prev");
const nextBtn = document.getElementById("calendar-next");
const dateHeadingEl = document.getElementById("selected-date-heading");
const previewBadgeEl = document.getElementById("timeline-mode-badge");
const allDayEventsEl = document.getElementById("all-day-events");
const timelineScrollEl = document.getElementById("day-timeline-scroll");
const timelineGridEl = document.getElementById("day-timeline-grid");

const eventForm = document.getElementById("calendar-event-form");
const eventInput = document.getElementById("calendar-event-input");
const eventStartInput = document.getElementById("calendar-event-start");
const eventEndInput = document.getElementById("calendar-event-end");
const eventRecurrenceInput = document.getElementById("calendar-event-recurrence");
const eventUrlInput = document.getElementById("calendar-event-url");
const eventNotesInput = document.getElementById("calendar-event-notes");
const eventFormError = document.getElementById("calendar-form-error");

const STORAGE_KEY = "easy_there_calendar_events";
const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];

const today = new Date();
let displayedYear = today.getFullYear();
let displayedMonth = today.getMonth();
let selectedYear = displayedYear;
let selectedMonth = displayedMonth;
let selectedDay = today.getDate();

function makeEventId() {
    if (window.crypto && window.crypto.getRandomValues) {
        const bytes = new Uint8Array(4);
        crypto.getRandomValues(bytes);
        const hex = Array.from(bytes).map(function(b) {
            return b.toString(16).padStart(2, "0");
        }).join("");
        return `evt_${Date.now()}_${hex}`;
    }
    return `evt_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

function sanitizeSafeUrl(urlStr) {
    const s = String(urlStr || "").trim();
    if (!s) return "";
    try {
        const u = new URL(s);
        if (u.protocol === "http:" || u.protocol === "https:") {
            return u.toString();
        }
    } catch (e) {}
    return "";
}

function normalizeEventMap(rawMap) {
    const result = {};
    if (!rawMap || typeof rawMap !== "object") return { map: result, changed: false };
    let changed = false;
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

    Object.entries(rawMap).forEach(function([dateKey, list]) {
        if (!Array.isArray(list)) return;
        result[dateKey] = list.map(function(ev) {
            if (typeof ev === "string") {
                changed = true;
                return {
                    id: makeEventId(),
                    title: ev,
                    time: "All Day",
                    startMinutes: null,
                    endMinutes: null,
                    timezone: localTz,
                    notes: "",
                    url: "",
                    recurrence: "none",
                    googleEventId: "",
                    source: "manual"
                };
            }
            if (!ev.id) changed = true;
            return {
                ...ev,
                id: ev.id || makeEventId(),
                title: String(ev.title || ev.text || "Event"),
                time: ev.time || "All Day",
                startMinutes: ev.startMinutes !== undefined ? ev.startMinutes : null,
                endMinutes: ev.endMinutes !== undefined ? ev.endMinutes : null,
                timezone: ev.timezone || localTz,
                notes: typeof ev.notes === "string" ? ev.notes : "",
                url: sanitizeSafeUrl(ev.url || ""),
                recurrence: ["none", "daily", "weekly", "monthly"].includes(ev.recurrence) ? ev.recurrence : "none",
                googleEventId: typeof ev.googleEventId === "string" ? ev.googleEventId : "",
                source: ev.source || "manual"
            };
        });
    });

    return { map: result, changed: changed };
}

function loadEvents() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        const normalized = normalizeEventMap(parsed);
        if (normalized.changed) {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized.map));
        }
        return normalized.map;
    } catch (e) {
        return {};
    }
}

let events = loadEvents();
let gcalEvents = loadGcalEvents();

function loadGcalEvents() {
    if (window.EasyThereFirebase && window.EasyThereFirebase.getGoogleCalendarEvents) {
        return window.EasyThereFirebase.getGoogleCalendarEvents();
    }
    if (localStorage.getItem("easy_there_gcal_connected") !== "true") {
        return {};
    }
    try {
        const raw = localStorage.getItem("easy_there_gcal_events");
        return raw ? JSON.parse(raw) : {};
    } catch (e) {
        return {};
    }
}

function saveEvents(data) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {}
    if (window.EasyThereFirebase) {
        window.EasyThereFirebase.syncEventsToCloud(events);
    }
    if (window.EasyThereAI && window.EasyThereAI.refreshInsights) {
        window.EasyThereAI.refreshInsights();
    }
}

function getDateKey(year, month, day) {
    const m = String(month + 1).padStart(2, "0");
    const d = String(day).padStart(2, "0");
    return `${year}-${m}-${d}`;
}

function parseUtcDate(dateKey) {
    const parts = String(dateKey || "").split("-").map(Number);
    if (parts.length !== 3) return null;
    return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
}

function getManualEventsForDate(dateKey) {
    const direct = (events[dateKey] || []).map(function(ev, idx) {
        return { ...ev, originDate: dateKey, originIndex: idx, isRecurringInstance: false };
    });

    const targetDt = parseUtcDate(dateKey);
    if (!targetDt) return direct;

    Object.entries(events).forEach(function([originKey, list]) {
        if (originKey >= dateKey || !Array.isArray(list)) return;
        const originDt = parseUtcDate(originKey);
        if (!originDt) return;

        list.forEach(function(ev, idx) {
            if (!ev || !ev.recurrence || ev.recurrence === "none") return;
            let matches = false;
            if (ev.recurrence === "daily") {
                matches = true;
            } else if (ev.recurrence === "weekly") {
                matches = targetDt.getUTCDay() === originDt.getUTCDay();
            } else if (ev.recurrence === "monthly") {
                matches = targetDt.getUTCDate() === originDt.getUTCDate();
            }
            if (matches) {
                direct.push({
                    ...ev,
                    originDate: originKey,
                    originIndex: idx,
                    isRecurringInstance: true
                });
            }
        });
    });

    return direct;
}

function parseTimeToMinutes(timeStr) {
    if (!timeStr || typeof timeStr !== "string" || timeStr.toLowerCase().includes("all day")) {
        return null;
    }
    const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?\s*-\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!match) return null;

    let h1 = parseInt(match[1], 10);
    const m1 = parseInt(match[2], 10);
    let p1 = match[3] ? match[3].toUpperCase() : null;

    let h2 = parseInt(match[4], 10);
    const m2 = parseInt(match[5], 10);
    let p2 = match[6] ? match[6].toUpperCase() : null;

    if (!p1 && p2) {
        if (h1 < 12 && p2 === "PM" && h1 > h2) {
            p1 = "AM";
        } else {
            p1 = p2;
        }
    }

    if (p1 === "PM" && h1 < 12) h1 += 12;
    if (p1 === "AM" && h1 === 12) h1 = 0;

    if (p2 === "PM" && h2 < 12) h2 += 12;
    if (p2 === "AM" && h2 === 12) h2 = 0;

    const start = h1 * 60 + m1;
    let end = h2 * 60 + m2;
    if (end <= start) end = Math.min(1440, start + 60);

    return { start: start, end: end };
}

function renderCalendar() {
    gcalEvents = loadGcalEvents();
    monthYearEl.textContent = `${monthNames[displayedMonth]} ${displayedYear}`;
    calendarDaysEl.innerHTML = "";

    const firstDayIndex = new Date(displayedYear, displayedMonth, 1).getDay();
    const totalDays = new Date(displayedYear, displayedMonth + 1, 0).getDate();

    for (let i = 0; i < firstDayIndex; i++) {
        const emptyCell = document.createElement("div");
        emptyCell.className = "calendar-day empty";
        calendarDaysEl.appendChild(emptyCell);
    }

    for (let day = 1; day <= totalDays; day++) {
        const dayCell = document.createElement("div");
        dayCell.className = "calendar-day";
        dayCell.textContent = day;

        const dateKey = getDateKey(displayedYear, displayedMonth, day);
        const hasManual = getManualEventsForDate(dateKey).length > 0;
        const hasGcal = gcalEvents[dateKey] && gcalEvents[dateKey].length > 0;

        if (hasManual || hasGcal) {
            dayCell.classList.add("has-events");
        }

        const isToday = (
            day === today.getDate() &&
            displayedMonth === today.getMonth() &&
            displayedYear === today.getFullYear()
        );
        if (isToday) {
            dayCell.classList.add("today");
        }

        const isSelected = (
            day === selectedDay &&
            displayedMonth === selectedMonth &&
            displayedYear === selectedYear
        );
        if (isSelected) {
            dayCell.classList.add("selected");
        }

        dayCell.addEventListener("mouseenter", function() {
            const currentlySelected = (
                day === selectedDay &&
                displayedMonth === selectedMonth &&
                displayedYear === selectedYear
            );
            if (!currentlySelected && previewBadgeEl) {
                previewBadgeEl.classList.remove("hidden");
            }
            renderDayTimeline(displayedYear, displayedMonth, day, !currentlySelected);
        });

        dayCell.addEventListener("mouseleave", function() {
            if (previewBadgeEl) previewBadgeEl.classList.add("hidden");
            renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
        });

        dayCell.addEventListener("click", function() {
            if (previewBadgeEl) previewBadgeEl.classList.add("hidden");
            selectedYear = displayedYear;
            selectedMonth = displayedMonth;
            selectedDay = day;

            document.querySelectorAll(".calendar-day").forEach(function(c) {
                c.classList.remove("selected");
            });
            dayCell.classList.add("selected");

            renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
        });

        calendarDaysEl.appendChild(dayCell);
    }
}

if (calendarDaysEl) {
    calendarDaysEl.addEventListener("mouseleave", function() {
        if (previewBadgeEl) previewBadgeEl.classList.add("hidden");
        renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
    });
}

function createDeleteIconSvg() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "12");
    svg.setAttribute("height", "12");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const l1 = document.createElementNS("http://www.w3.org/2000/svg", "line");
    l1.setAttribute("x1", "18");
    l1.setAttribute("y1", "6");
    l1.setAttribute("x2", "6");
    l1.setAttribute("y2", "18");
    const l2 = document.createElementNS("http://www.w3.org/2000/svg", "line");
    l2.setAttribute("x1", "6");
    l2.setAttribute("y1", "6");
    l2.setAttribute("x2", "18");
    l2.setAttribute("y2", "18");
    svg.appendChild(l1);
    svg.appendChild(l2);
    return svg;
}

function deleteEventByTarget(ev, year, month, day) {
    const list = events[ev.originDate];
    if (!Array.isArray(list)) return;
    const idx = list.findIndex(function(item) {
        return ev.id ? item.id === ev.id : item === ev;
    });
    if (idx === -1) return;
    const removed = list.splice(idx, 1)[0];
    if (list.length === 0) {
        delete events[ev.originDate];
    }
    saveEvents(events);
    if (removed && removed.id && window.EasyThereFirebase && window.EasyThereFirebase.deleteEventFromCloud) {
        window.EasyThereFirebase.deleteEventFromCloud(removed.id);
    }
    if (removed && removed.googleEventId && window.EasyThereFirebase && window.EasyThereFirebase.deleteGoogleCalendarEvent) {
        window.EasyThereFirebase.deleteGoogleCalendarEvent(removed.googleEventId);
    }
    renderCalendar();
    renderDayTimeline(year, month, day, false);
}

function renderDayTimeline(year, month, day, isPreview) {
    const dateKey = getDateKey(year, month, day);
    const dateObj = new Date(year, month, day);
    const dateString = dateObj.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric"
    });
    dateHeadingEl.textContent = `Schedule for ${dateString}`;

    if (allDayEventsEl) allDayEventsEl.innerHTML = "";
    if (!timelineGridEl) return;
    timelineGridEl.innerHTML = "";

    const hourHeight = 44;

    for (let h = 0; h < 24; h++) {
        const hourRow = document.createElement("div");
        hourRow.className = "timeline-hour-row";
        hourRow.style.top = `${h * hourHeight}px`;

        const label = document.createElement("span");
        label.className = "timeline-hour-label";
        const displayH = h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`;
        label.textContent = displayH;

        const line = document.createElement("div");
        line.className = "timeline-hour-line";

        hourRow.appendChild(label);
        hourRow.appendChild(line);
        timelineGridEl.appendChild(hourRow);
    }

    const manualList = getManualEventsForDate(dateKey);
    const gcalList = gcalEvents[dateKey] || [];
    const allEvents = [];

    gcalList.forEach(function(g) {
        allEvents.push({
            id: g.id || "",
            title: g.title,
            time: g.time,
            startMinutes: g.startMinutes,
            endMinutes: g.endMinutes,
            timezone: g.timezone || "",
            notes: g.notes || "",
            url: sanitizeSafeUrl(g.url || ""),
            busy: g.busy,
            source: "google"
        });
    });

    manualList.forEach(function(m) {
        allEvents.push(m);
    });

    const timedEvents = [];
    let earliestMinute = 480;
    let hasTimedEvent = false;

    allEvents.forEach(function(ev) {
        let startM = ev.startMinutes;
        let endM = ev.endMinutes;

        if (startM === null || startM === undefined) {
            const parsed = parseTimeToMinutes(ev.time);
            if (parsed) {
                startM = parsed.start;
                endM = parsed.end;
            }
        }

        if (startM === null || startM === undefined) {
            if (allDayEventsEl) {
                const allDayItem = document.createElement("div");
                allDayItem.className = `all-day-event-item ${ev.source === "google" ? "gcal" : "manual"}`;
                allDayItem.textContent = ev.title;
                if (ev.source !== "google" && !isPreview) {
                    const rmBtn = document.createElement("button");
                    rmBtn.type = "button";
                    rmBtn.className = "todo-delete-btn";
                    rmBtn.setAttribute("aria-label", `Delete ${ev.title}`);
                    rmBtn.appendChild(createDeleteIconSvg());
                    rmBtn.addEventListener("click", function(e) {
                        e.stopPropagation();
                        deleteEventByTarget(ev, year, month, day);
                    });
                    allDayItem.appendChild(rmBtn);
                }
                allDayEventsEl.appendChild(allDayItem);
            }
            return;
        }

        if (!hasTimedEvent || startM < earliestMinute) {
            earliestMinute = startM;
            hasTimedEvent = true;
        }

        timedEvents.push({
            ...ev,
            startMinutes: startM,
            endMinutes: endM
        });
    });

    timedEvents.sort(function(a, b) {
        if (a.startMinutes !== b.startMinutes) return a.startMinutes - b.startMinutes;
        return (b.endMinutes - b.startMinutes) - (a.endMinutes - a.startMinutes);
    });

    const columns = [];
    timedEvents.forEach(function(ev) {
        let placed = false;
        for (let c = 0; c < columns.length; c++) {
            const lastInCol = columns[c][columns[c].length - 1];
            if (lastInCol.endMinutes <= ev.startMinutes) {
                columns[c].push(ev);
                ev.col = c;
                placed = true;
                break;
            }
        }
        if (!placed) {
            ev.col = columns.length;
            columns.push([ev]);
        }
    });

    timedEvents.forEach(function(ev) {
        let maxColsInCluster = 1;
        timedEvents.forEach(function(other) {
            if (other.startMinutes < ev.endMinutes && ev.startMinutes < other.endMinutes) {
                if (other.col + 1 > maxColsInCluster) {
                    maxColsInCluster = other.col + 1;
                }
            }
        });
        ev.totalCols = maxColsInCluster;
    });

    timedEvents.forEach(function(ev) {
        const duration = Math.max(25, (ev.endMinutes - ev.startMinutes));
        const topPx = (ev.startMinutes / 60) * hourHeight;
        const heightPx = Math.max(26, (duration / 60) * hourHeight);

        const block = document.createElement("div");
        block.className = `timeline-event-extent ${ev.source === "google" ? "gcal" : "manual"}`;
        block.style.top = `${topPx}px`;
        block.style.height = `${heightPx}px`;

        if (ev.totalCols > 1) {
            const colWidth = 100 / ev.totalCols;
            const leftOffset = ev.col * colWidth;
            block.style.left = `calc(64px + (100% - 78px) * ${leftOffset / 100})`;
            block.style.width = `calc((100% - 78px) * ${colWidth / 100} - 4px)`;
            block.style.right = "auto";
        } else {
            block.style.left = "64px";
            block.style.right = "14px";
            block.style.width = "auto";
        }

        const info = document.createElement("div");
        info.className = "event-extent-info";

        const titleEl = document.createElement("span");
        titleEl.className = "event-extent-title";
        titleEl.textContent = ev.title;

        const timeEl = document.createElement("span");
        timeEl.className = "event-extent-time";
        const tzSuffix = ev.timezone && ev.timezone !== "UTC" ? ` (${ev.timezone})` : "";
        timeEl.textContent = `${ev.time}${tzSuffix}`;

        info.appendChild(titleEl);
        info.appendChild(timeEl);

        if (ev.notes) {
            const noteEl = document.createElement("span");
            noteEl.className = "event-extent-notes";
            noteEl.textContent = ev.notes;
            info.appendChild(noteEl);
        }

        if (ev.url) {
            const linkEl = document.createElement("a");
            linkEl.className = "event-extent-link";
            linkEl.href = ev.url;
            linkEl.target = "_blank";
            linkEl.rel = "noopener noreferrer";
            linkEl.textContent = "Open link";
            linkEl.addEventListener("click", function(e) {
                e.stopPropagation();
            });
            info.appendChild(linkEl);
        }

        block.appendChild(info);

        const badges = document.createElement("div");
        badges.className = "event-extent-badges";

        if (ev.recurrence && ev.recurrence !== "none") {
            const rBadge = document.createElement("span");
            rBadge.className = "recurring-badge";
            rBadge.textContent = ev.recurrence;
            badges.appendChild(rBadge);
        }

        if (ev.source === "google") {
            const gBadge = document.createElement("span");
            gBadge.className = "gcal-badge";
            gBadge.textContent = "Google";
            badges.appendChild(gBadge);

            if (ev.busy) {
                const bBadge = document.createElement("span");
                bBadge.className = "busy-badge";
                bBadge.textContent = "Busy";
                badges.appendChild(bBadge);
            }
        } else if (!isPreview) {
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "todo-delete-btn";
            delBtn.setAttribute("aria-label", `Delete ${ev.title}`);
            delBtn.appendChild(createDeleteIconSvg());
            delBtn.addEventListener("click", function(e) {
                e.stopPropagation();
                deleteEventByTarget(ev, year, month, day);
            });
            badges.appendChild(delBtn);
        }

        block.appendChild(badges);
        timelineGridEl.appendChild(block);
    });

    if (timelineScrollEl && !isPreview) {
        const scrollTarget = Math.max(0, ((earliestMinute - 30) / 60) * hourHeight);
        timelineScrollEl.scrollTop = scrollTarget;
    }
}

if (prevBtn) {
    prevBtn.addEventListener("click", function() {
        displayedMonth--;
        if (displayedMonth < 0) {
            displayedMonth = 11;
            displayedYear--;
        }
        renderCalendar();
    });
}

if (nextBtn) {
    nextBtn.addEventListener("click", function() {
        displayedMonth++;
        if (displayedMonth > 11) {
            displayedMonth = 0;
            displayedYear++;
        }
        renderCalendar();
    });
}

if (eventForm) {
    eventForm.addEventListener("submit", function(event) {
        event.preventDefault();
        if (eventFormError) {
            eventFormError.textContent = "";
            eventFormError.classList.add("hidden");
        }

        const text = eventInput.value.trim();
        if (!text) return;

        const startTime = eventStartInput ? eventStartInput.value : "09:00";
        const endTime = eventEndInput ? eventEndInput.value : "10:00";

        const startParts = startTime.split(":");
        const endParts = endTime.split(":");
        const startM = parseInt(startParts[0], 10) * 60 + parseInt(startParts[1], 10);
        const endM = parseInt(endParts[0], 10) * 60 + parseInt(endParts[1], 10);

        if (!Number.isFinite(startM) || !Number.isFinite(endM) || endM <= startM) {
            if (eventFormError) {
                eventFormError.textContent = "End time must be after start time.";
                eventFormError.classList.remove("hidden");
            }
            return;
        }

        const rawUrl = eventUrlInput ? eventUrlInput.value.trim() : "";
        const safeUrl = sanitizeSafeUrl(rawUrl);
        if (rawUrl && !safeUrl) {
            if (eventFormError) {
                eventFormError.textContent = "Event link must start with http:// or https://.";
                eventFormError.classList.remove("hidden");
            }
            return;
        }

        function formatHour(h, m) {
            const suffix = h >= 12 ? "PM" : "AM";
            const h12 = h % 12 === 0 ? 12 : h % 12;
            const minStr = String(m).padStart(2, "0");
            return `${h12}:${minStr} ${suffix}`;
        }

        const formattedRange = `${formatHour(parseInt(startParts[0], 10), parseInt(startParts[1], 10))} - ${formatHour(Math.floor(endM / 60), endM % 60)}`;
        const dateKey = getDateKey(selectedYear, selectedMonth, selectedDay);
        if (!events[dateKey]) {
            events[dateKey] = [];
        }

        const newEvent = {
            id: makeEventId(),
            title: text,
            time: formattedRange,
            startMinutes: startM,
            endMinutes: endM,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
            notes: eventNotesInput ? eventNotesInput.value.trim() : "",
            url: safeUrl,
            recurrence: eventRecurrenceInput ? eventRecurrenceInput.value : "none",
            googleEventId: "",
            source: "manual",
            updatedAt: new Date().toISOString()
        };

        events[dateKey].push(newEvent);
        saveEvents(events);

        if (window.EasyThereFirebase && window.EasyThereFirebase.pushGoogleCalendarEvent) {
            window.EasyThereFirebase.pushGoogleCalendarEvent(dateKey, newEvent).then(function(gId) {
                if (gId) {
                    newEvent.googleEventId = gId;
                    saveEvents(events);
                }
            });
        }

        eventInput.value = "";
        if (eventUrlInput) eventUrlInput.value = "";
        if (eventNotesInput) eventNotesInput.value = "";
        if (eventRecurrenceInput) eventRecurrenceInput.value = "none";

        renderCalendar();
        renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
    });
}

if (window.EasyThereFirebase) {
    window.EasyThereFirebase.onUserChanged(async function(user) {
        if (user) {
            const cloudEvents = await window.EasyThereFirebase.fetchEventsFromCloud();
            if (cloudEvents && typeof cloudEvents === "object") {
                const normalized = normalizeEventMap(cloudEvents);
                events = normalized.map;
                try {
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(events));
                } catch (e) {}
                renderCalendar();
                renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
            } else {
                window.EasyThereFirebase.syncEventsToCloud(events);
            }
        }
    });
}

window.EasyThereCalendar = {
    reload: function() {
        events = loadEvents();
        gcalEvents = loadGcalEvents();
        renderCalendar();
        renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
    },
    getSelectedDate: function() {
        return getDateKey(selectedYear, selectedMonth, selectedDay);
    },
    selectDate: function(dateStr) {
        const parts = String(dateStr || "").split("-").map(Number);
        if (parts.length !== 3) return;
        selectedYear = parts[0];
        selectedMonth = parts[1] - 1;
        selectedDay = parts[2];
        displayedYear = selectedYear;
        displayedMonth = selectedMonth;
        renderCalendar();
        renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
    }
};

renderCalendar();
renderDayTimeline(selectedYear, selectedMonth, selectedDay, false);
