(function() {
    const STORAGE_KEY = "easy_there_screentime";
    const INTERVAL_KEY = "easy_there_screentime_interval";
    const ALLOWED_INTERVALS = [1, 5, 10, 30, 60, 600];
    const APP_COLORS = [
        "#60a5fa",
        "#34d399",
        "#fbbf24",
        "#c084fc",
        "#fb923c",
        "#818cf8",
        "#f472b6",
        "#2dd4bf",
        "#a3e635",
        "#94a3b8"
    ];

    const intervalSelect = document.getElementById("st-interval-select");
    const datePicker = document.getElementById("st-date-picker");
    const kpiGrid = document.getElementById("st-kpi-grid");
    const peakHourEl = document.getElementById("st-peak-hour");
    const hourlyChartEl = document.getElementById("st-hourly-chart");
    const weekTotalEl = document.getElementById("st-week-total");
    const weeklyChartEl = document.getElementById("st-weekly-chart");
    const appCountEl = document.getElementById("st-app-count");
    const appsListEl = document.getElementById("st-apps-list");

    function getLocalDateIso(dt) {
        const d = dt || new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }

    function formatDuration(secs) {
        const total = Math.max(0, Math.floor(Number(secs) || 0));
        if (total < 60) return `${total}s`;
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        if (h > 0 && m > 0) return `${h}h ${m}m`;
        if (h > 0) return `${h}h`;
        return `${m}m`;
    }

    function formatShortHour(h) {
        if (h === 0) return "12a";
        if (h === 12) return "12p";
        return h < 12 ? `${h}a` : `${h - 12}p`;
    }

    function formatShortDay(dateStr) {
        const parts = dateStr.split("-").map(Number);
        const dt = new Date(parts[0], parts[1] - 1, parts[2]);
        return dt.toLocaleDateString([], { weekday: "short" });
    }

    function loadMap() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch (e) {
            return {};
        }
    }

    function loadInterval() {
        const raw = Number(localStorage.getItem(INTERVAL_KEY) || "5");
        return ALLOWED_INTERVALS.includes(raw) ? raw : 5;
    }

    function notifyDesktopInterval(val) {
        try {
            if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.screentimeInterval) {
                window.webkit.messageHandlers.screentimeInterval.postMessage(val);
            }
        } catch (e) {}
    }

    function applyInterval(val, syncCloud) {
        const clean = ALLOWED_INTERVALS.includes(Number(val)) ? Number(val) : 5;
        localStorage.setItem(INTERVAL_KEY, String(clean));
        if (intervalSelect) intervalSelect.value = String(clean);
        notifyDesktopInterval(clean);
        if (syncCloud && window.EasyThereFirebase && window.EasyThereFirebase.syncIntegrationsToCloud) {
            window.EasyThereFirebase.syncIntegrationsToCloud({
                screentimeInterval: clean
            });
        }
    }

    let selectedDate = getLocalDateIso();
    const expandedApps = new Set();
    const expandedGroups = new Set();
    const groupingBusy = new Set();
    const autoGroupCooldown = new Map();
    const autoGroupTimers = new Map();

    function getGroupsCacheKey(dateStr) {
        return `easy_there_screentime_groups_${dateStr}`;
    }

    function loadGroupsCache(dateStr) {
        try {
            const raw = localStorage.getItem(getGroupsCacheKey(dateStr));
            const parsed = raw ? JSON.parse(raw) : {};
            return parsed && typeof parsed === "object" ? parsed : {};
        } catch (e) {
            return {};
        }
    }

    function saveGroupsCache(dateStr, cache) {
        try {
            localStorage.setItem(getGroupsCacheKey(dateStr), JSON.stringify(cache));
        } catch (e) {}
    }

    function hasUngroupedTitles(appGroups, titleEntries) {
        if (!Array.isArray(titleEntries) || titleEntries.length === 0) return false;
        if (!Array.isArray(appGroups) || appGroups.length === 0) return true;
        const grouped = new Set();
        appGroups.forEach(function(g) {
            (Array.isArray(g && g.titles) ? g.titles : []).forEach(function(t) {
                grouped.add(t);
            });
        });
        return titleEntries.some(function([title]) { return !grouped.has(title); });
    }

    function scheduleAutoGrouping(dateStr, appName, titleEntries) {
        const key = `${dateStr}:${appName}`;
        if (groupingBusy.has(appName) || autoGroupTimers.has(key)) return;
        const lastAttempt = autoGroupCooldown.get(key) || 0;
        if (Date.now() - lastAttempt < 60000) return;

        const timer = setTimeout(function() {
            autoGroupTimers.delete(key);
            if (groupingBusy.has(appName)) return;
            autoGroupCooldown.set(key, Date.now());
            runAiGrouping(appName, titleEntries, true);
        }, 2500);
        autoGroupTimers.set(key, timer);
    }

    async function runAiGrouping(appName, titleEntries, silent) {
        if (!window.EasyThereFirebase || !window.EasyThereFirebase.getIdToken) return;
        const idToken = await window.EasyThereFirebase.getIdToken();
        if (!idToken) {
            if (!silent) window.alert("Sign in to use AI tab grouping.");
            return;
        }
        groupingBusy.add(appName);
        if (!silent) render();
        try {
            const items = titleEntries.map(function([title, seconds]) {
                return { title: title, seconds: seconds };
            });
            const res = await fetch("/api/ai", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${idToken}`
                },
                body: JSON.stringify({ action: "group_tabs", items: items })
            });
            const data = await res.json().catch(function() { return {}; });
            if (!res.ok || !Array.isArray(data.groups)) {
                if (!silent) window.alert(data.error || "Unable to group tabs right now.");
                return;
            }
            const cache = loadGroupsCache(selectedDate);
            cache[appName] = data.groups;
            saveGroupsCache(selectedDate, cache);
        } catch (e) {
            if (!silent) window.alert("Unable to connect to AI grouping service.");
        } finally {
            groupingBusy.delete(appName);
            render();
        }
    }
    if (intervalSelect) {
        const initialInterval = loadInterval();
        intervalSelect.value = String(initialInterval);
        notifyDesktopInterval(initialInterval);
        intervalSelect.addEventListener("change", function() {
            applyInterval(intervalSelect.value, true);
        });
    }
    if (datePicker) {
        datePicker.value = selectedDate;
        datePicker.addEventListener("change", function() {
            if (/^\d{4}-\d{2}-\d{2}$/.test(datePicker.value)) {
                selectedDate = datePicker.value;
                render();
            }
        });
    }

    function getLast7Days(anchorDateStr) {
        const parts = anchorDateStr.split("-").map(Number);
        const base = new Date(parts[0], parts[1] - 1, parts[2]);
        const days = [];
        for (let i = 6; i >= 0; i--) {
            const d = new Date(base);
            d.setDate(base.getDate() - i);
            days.push(getLocalDateIso(d));
        }
        return days;
    }

    function renderKpis(dayDoc, weekDays, dataMap) {
        if (!kpiGrid) return;
        kpiGrid.textContent = "";

        const apps = dayDoc && dayDoc.apps ? Object.entries(dayDoc.apps).sort(function(a, b) { return b[1] - a[1]; }) : [];
        const totalSecs = dayDoc ? Number(dayDoc.totalSeconds || 0) : 0;
        const topApp = apps.length > 0 ? apps[0] : null;
        const activeWeekDays = weekDays.map(function(d) { return dataMap[d] ? Number(dataMap[d].totalSeconds || 0) : 0; }).filter(function(v) { return v > 0; });
        const weekAvg = activeWeekDays.length > 0
            ? Math.round(activeWeekDays.reduce(function(a, b) { return a + b; }, 0) / activeWeekDays.length)
            : 0;

        const cards = [
            { label: "Total Screen Time", value: formatDuration(totalSecs), sub: selectedDate === getLocalDateIso() ? "Today" : selectedDate },
            { label: "Top App", value: topApp ? topApp[0] : "—", sub: topApp ? formatDuration(topApp[1]) : "No activity" },
            { label: "Apps Used", value: String(apps.length), sub: apps.length === 1 ? "1 app tracked" : `${apps.length} apps tracked` },
            { label: "7-Day Average", value: formatDuration(weekAvg), sub: `${activeWeekDays.length} active day${activeWeekDays.length === 1 ? "" : "s"}` }
        ];

        cards.forEach(function(c) {
            const card = document.createElement("div");
            card.className = "st-kpi-card";
            const lbl = document.createElement("span");
            lbl.className = "st-kpi-label";
            lbl.textContent = c.label;
            const val = document.createElement("div");
            val.className = "st-kpi-value";
            val.textContent = c.value;
            const sub = document.createElement("span");
            sub.className = "st-kpi-sub";
            sub.textContent = c.sub;
            card.appendChild(lbl);
            card.appendChild(val);
            card.appendChild(sub);
            kpiGrid.appendChild(card);
        });
    }

    function renderHourlyChart(dayDoc) {
        if (!hourlyChartEl) return;
        hourlyChartEl.textContent = "";
        const hourly = dayDoc && Array.isArray(dayDoc.hourly) && dayDoc.hourly.length === 24
            ? dayDoc.hourly.map(function(n) { return Math.max(0, Number(n) || 0); })
            : new Array(24).fill(0);
        const maxVal = Math.max(60, Math.max.apply(null, hourly));
        let peakIdx = -1;
        let peakVal = 0;

        hourly.forEach(function(val, idx) {
            if (val > peakVal) {
                peakVal = val;
                peakIdx = idx;
            }
            const col = document.createElement("div");
            col.className = "st-bar-col";
            col.title = `${formatShortHour(idx)}: ${formatDuration(val)}`;

            const track = document.createElement("div");
            track.className = "st-bar-track";
            const fill = document.createElement("div");
            fill.className = "st-bar-fill";
            fill.style.height = val > 0 ? `${Math.max(4, Math.round((val / maxVal) * 100))}%` : "0%";
            track.appendChild(fill);

            const label = document.createElement("span");
            label.className = "st-bar-label";
            label.textContent = idx % 6 === 0 ? formatShortHour(idx) : "";

            col.appendChild(track);
            col.appendChild(label);
            hourlyChartEl.appendChild(col);
        });

        if (peakHourEl) {
            peakHourEl.textContent = peakVal > 0 ? `Peak ${formatShortHour(peakIdx)} (${formatDuration(peakVal)})` : "";
        }
    }

    function renderWeeklyChart(weekDays, dataMap) {
        if (!weeklyChartEl) return;
        weeklyChartEl.textContent = "";
        const values = weekDays.map(function(d) {
            return { date: d, secs: dataMap[d] ? Number(dataMap[d].totalSeconds || 0) : 0 };
        });
        const maxVal = Math.max(60, Math.max.apply(null, values.map(function(v) { return v.secs; })));
        const weekSum = values.reduce(function(acc, v) { return acc + v.secs; }, 0);

        if (weekTotalEl) {
            weekTotalEl.textContent = weekSum > 0 ? `${formatDuration(weekSum)} total` : "";
        }

        values.forEach(function(entry) {
            const col = document.createElement("button");
            col.type = "button";
            col.className = `st-bar-col st-bar-btn${entry.date === selectedDate ? " active" : ""}`;
            col.title = `${entry.date}: ${formatDuration(entry.secs)}`;
            col.addEventListener("click", function() {
                selectedDate = entry.date;
                if (datePicker) datePicker.value = selectedDate;
                render();
            });

            const track = document.createElement("div");
            track.className = "st-bar-track";
            const fill = document.createElement("div");
            fill.className = `st-bar-fill${entry.date === selectedDate ? " accent" : ""}`;
            fill.style.height = entry.secs > 0 ? `${Math.max(4, Math.round((entry.secs / maxVal) * 100))}%` : "0%";
            track.appendChild(fill);

            const label = document.createElement("span");
            label.className = "st-bar-label";
            label.textContent = formatShortDay(entry.date);

            col.appendChild(track);
            col.appendChild(label);
            weeklyChartEl.appendChild(col);
        });
    }

    function renderAppsList(dayDoc) {
        if (!appsListEl) return;
        appsListEl.textContent = "";
        const apps = dayDoc && dayDoc.apps ? Object.entries(dayDoc.apps).sort(function(a, b) { return b[1] - a[1]; }) : [];
        const total = dayDoc ? Math.max(1, Number(dayDoc.totalSeconds || 0)) : 1;

        if (appCountEl) {
            appCountEl.textContent = apps.length > 0 ? `${apps.length} app${apps.length === 1 ? "" : "s"}` : "";
        }

        if (apps.length === 0) {
            const empty = document.createElement("div");
            empty.className = "projects-empty";
            empty.textContent = "No screen time recorded for this day yet. Keep Easy There Desktop running in the tray to track automatically.";
            appsListEl.appendChild(empty);
            return;
        }

        const titlesMap = dayDoc && dayDoc.titles && typeof dayDoc.titles === "object" ? dayDoc.titles : {};

        apps.forEach(function([appName, secs], idx) {
            const pct = Math.max(1, Math.round((secs / total) * 100));
            const color = APP_COLORS[idx % APP_COLORS.length];
            const appTitlesObj = titlesMap[appName] && typeof titlesMap[appName] === "object" ? titlesMap[appName] : {};
            const titleEntries = Object.entries(appTitlesObj)
                .map(function([t, s]) { return [t, Math.max(0, Number(s) || 0)]; })
                .filter(function([t, s]) { return t && s > 0; })
                .sort(function(a, b) { return b[1] - a[1]; });
            const hasTitles = titleEntries.length > 0;
            const isExpanded = hasTitles && expandedApps.has(appName);

            const row = document.createElement("div");
            row.className = `st-app-row${hasTitles ? " is-expandable" : ""}${isExpanded ? " is-expanded" : ""}`;

            const header = document.createElement("button");
            header.type = "button";
            header.className = "st-app-header";
            if (!hasTitles) header.disabled = true;
            header.addEventListener("click", function() {
                if (!hasTitles) return;
                if (expandedApps.has(appName)) expandedApps.delete(appName);
                else expandedApps.add(appName);
                render();
            });

            const top = document.createElement("div");
            top.className = "st-app-top";

            const nameGroup = document.createElement("div");
            nameGroup.className = "st-app-name-group";
            const dot = document.createElement("span");
            dot.className = "tt-dot";
            dot.style.backgroundColor = color;
            const nameEl = document.createElement("span");
            nameEl.className = "st-app-name";
            nameEl.textContent = appName;
            nameGroup.appendChild(dot);
            nameGroup.appendChild(nameEl);

            if (hasTitles) {
                const caret = document.createElement("span");
                caret.className = "st-app-caret";
                caret.textContent = isExpanded ? "▾" : "▸";
                nameGroup.appendChild(caret);
            }

            const stats = document.createElement("span");
            stats.className = "st-app-stats";
            stats.textContent = `${formatDuration(secs)} · ${pct}%`;

            top.appendChild(nameGroup);
            top.appendChild(stats);

            const bar = document.createElement("div");
            bar.className = "st-app-track";
            const fill = document.createElement("div");
            fill.className = "st-app-fill";
            fill.style.width = `${pct}%`;
            fill.style.backgroundColor = color;
            bar.appendChild(fill);

            header.appendChild(top);
            header.appendChild(bar);
            row.appendChild(header);

            if (isExpanded) {
                const details = document.createElement("div");
                details.className = "st-title-list";
                const appTotalForPct = Math.max(1, secs);
                const groupsCache = loadGroupsCache(selectedDate);
                const appGroups = Array.isArray(groupsCache[appName]) ? groupsCache[appName] : null;
                const isBusy = groupingBusy.has(appName);
                const rawOverride = groupsCache[`__raw_${appName}`] === true;

                if (!rawOverride && hasUngroupedTitles(appGroups, titleEntries)) {
                    scheduleAutoGrouping(selectedDate, appName, titleEntries);
                }

                const toolbar = document.createElement("div");
                toolbar.className = "st-title-toolbar";

                const groupBtn = document.createElement("button");
                groupBtn.type = "button";
                groupBtn.className = "st-group-ai-btn";
                groupBtn.disabled = isBusy;
                groupBtn.textContent = isBusy ? "Grouping..." : (appGroups ? "Re-group" : "Group with AI");
                groupBtn.addEventListener("click", function(ev) {
                    ev.stopPropagation();
                    const next = loadGroupsCache(selectedDate);
                    delete next[`__raw_${appName}`];
                    saveGroupsCache(selectedDate, next);
                    runAiGrouping(appName, titleEntries, false);
                });
                toolbar.appendChild(groupBtn);

                if (appGroups) {
                    const toggleRawBtn = document.createElement("button");
                    toggleRawBtn.type = "button";
                    toggleRawBtn.className = "st-group-ai-btn subtle";
                    toggleRawBtn.textContent = rawOverride ? "Show groups" : "Show raw tabs";
                    toggleRawBtn.addEventListener("click", function(ev) {
                        ev.stopPropagation();
                        const next = loadGroupsCache(selectedDate);
                        if (rawOverride) delete next[`__raw_${appName}`];
                        else next[`__raw_${appName}`] = true;
                        saveGroupsCache(selectedDate, next);
                        render();
                    });
                    toolbar.appendChild(toggleRawBtn);
                }
                details.appendChild(toolbar);

                if (!rawOverride && appGroups && appGroups.length > 0) {
                    const titleSecondsMap = new Map(titleEntries);
                    const groupedRows = appGroups.map(function(g) {
                        const matched = (Array.isArray(g.titles) ? g.titles : [])
                            .filter(function(t) { return titleSecondsMap.has(t); })
                            .map(function(t) { return [t, titleSecondsMap.get(t)]; })
                            .sort(function(a, b) { return b[1] - a[1]; });
                        const sumSecs = matched.reduce(function(acc, it) { return acc + it[1]; }, 0);
                        return { name: g.name || "Other", entries: matched, secs: sumSecs };
                    }).filter(function(g) { return g.entries.length > 0 && g.secs > 0; })
                      .sort(function(a, b) { return b.secs - a.secs; });

                    groupedRows.forEach(function(g) {
                        const gKey = `${selectedDate}:${appName}:${g.name}`;
                        const gOpen = expandedGroups.has(gKey);
                        const gPct = Math.max(1, Math.round((g.secs / appTotalForPct) * 100));

                        const gBtn = document.createElement("button");
                        gBtn.type = "button";
                        gBtn.className = "st-group-row";
                        gBtn.addEventListener("click", function(ev) {
                            ev.stopPropagation();
                            if (expandedGroups.has(gKey)) expandedGroups.delete(gKey);
                            else expandedGroups.add(gKey);
                            render();
                        });

                        const gTop = document.createElement("div");
                        gTop.className = "st-title-top";
                        const gLeft = document.createElement("span");
                        gLeft.className = "st-group-name";
                        gLeft.textContent = `${gOpen ? "▾" : "▸"} ${g.name} (${g.entries.length})`;
                        const gStats = document.createElement("span");
                        gStats.className = "st-title-stats";
                        gStats.textContent = `${formatDuration(g.secs)} · ${gPct}%`;
                        gTop.appendChild(gLeft);
                        gTop.appendChild(gStats);

                        const gBar = document.createElement("div");
                        gBar.className = "st-title-track";
                        const gFill = document.createElement("div");
                        gFill.className = "st-title-fill";
                        gFill.style.width = `${gPct}%`;
                        gFill.style.backgroundColor = color;
                        gBar.appendChild(gFill);

                        gBtn.appendChild(gTop);
                        gBtn.appendChild(gBar);
                        details.appendChild(gBtn);

                        if (gOpen) {
                            const innerList = document.createElement("div");
                            innerList.className = "st-group-inner";
                            g.entries.forEach(function([titleText, tSecs]) {
                                const tRow = document.createElement("div");
                                tRow.className = "st-title-top";
                                const tName = document.createElement("span");
                                tName.className = "st-title-name";
                                tName.textContent = titleText;
                                tName.title = titleText;
                                const tStats = document.createElement("span");
                                tStats.className = "st-title-stats";
                                tStats.textContent = formatDuration(tSecs);
                                tRow.appendChild(tName);
                                tRow.appendChild(tStats);
                                innerList.appendChild(tRow);
                            });
                            details.appendChild(innerList);
                        }
                    });
                } else {
                    titleEntries.forEach(function([titleText, tSecs]) {
                        const tPct = Math.max(1, Math.round((tSecs / appTotalForPct) * 100));
                        const tRow = document.createElement("div");
                        tRow.className = "st-title-row";

                        const tTop = document.createElement("div");
                        tTop.className = "st-title-top";

                        const tName = document.createElement("span");
                        tName.className = "st-title-name";
                        tName.textContent = titleText;
                        tName.title = titleText;

                        const tStats = document.createElement("span");
                        tStats.className = "st-title-stats";
                        tStats.textContent = `${formatDuration(tSecs)} · ${tPct}%`;

                        tTop.appendChild(tName);
                        tTop.appendChild(tStats);

                        const tBar = document.createElement("div");
                        tBar.className = "st-title-track";
                        const tFill = document.createElement("div");
                        tFill.className = "st-title-fill";
                        tFill.style.width = `${tPct}%`;
                        tFill.style.backgroundColor = color;
                        tBar.appendChild(tFill);

                        tRow.appendChild(tTop);
                        tRow.appendChild(tBar);
                        details.appendChild(tRow);
                    });
                }
                row.appendChild(details);
            }

            appsListEl.appendChild(row);
        });
    }

    function render() {
        const dataMap = loadMap();
        const dayDoc = dataMap[selectedDate] || null;
        const weekDays = getLast7Days(selectedDate);
        renderKpis(dayDoc, weekDays, dataMap);
        renderHourlyChart(dayDoc);
        renderWeeklyChart(weekDays, dataMap);
        renderAppsList(dayDoc);
    }

    render();

    if (window.EasyThereFirebase) {
        window.EasyThereFirebase.onUserChanged(async function(user) {
            if (user && window.EasyThereFirebase.fetchIntegrationsFromCloud) {
                const cloudInt = await window.EasyThereFirebase.fetchIntegrationsFromCloud();
                if (cloudInt && ALLOWED_INTERVALS.includes(Number(cloudInt.screentimeInterval))) {
                    applyInterval(cloudInt.screentimeInterval, false);
                }
            }
            if (user && window.EasyThereFirebase.fetchScreenTimeFromCloud) {
                const cloudMap = await window.EasyThereFirebase.fetchScreenTimeFromCloud();
                if (cloudMap && typeof cloudMap === "object") {
                    const localMap = loadMap();
                    const merged = { ...localMap, ...cloudMap };
                    try {
                        localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
                    } catch (e) {}
                    render();
                }
            }
        });
    }

    document.addEventListener("easythere:screentime-interval-updated", function() {
        applyInterval(loadInterval(), false);
    });

    window.EasyThereScreenTime = {
        reload: render,
        getInterval: loadInterval
    };
})();
