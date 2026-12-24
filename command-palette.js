(function() {
    function safeParseJson(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function downloadFile(filename, content, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    function exportJsonBackup() {
        const payload = {
            version: 2,
            exportedAt: new Date().toISOString(),
            todos: safeParseJson("easy_there_todos", []),
            projects: safeParseJson("easy_there_projects", []),
            events: safeParseJson("easy_there_calendar_events", {}),
            notes: safeParseJson("easy_there_notes", []),
            reminders: safeParseJson("easy_there_reminders", []),
            timetable: safeParseJson("easy_there_timetable", []),
            memories: safeParseJson("easy_there_ai_memories", [])
        };
        const stamp = new Date().toISOString().slice(0, 10);
        downloadFile(`easy-there-backup-${stamp}.json`, JSON.stringify(payload, null, 2), "application/json");
    }

    function exportMarkdownBundle() {
        const projects = safeParseJson("easy_there_projects", []);
        const notes = safeParseJson("easy_there_notes", []);
        const chunks = [];

        (Array.isArray(projects) ? projects : []).forEach(function(p) {
            const tasksMd = (Array.isArray(p.tasks) ? p.tasks : []).map(function(t) {
                return `- [${t.completed ? "x" : " "}] ${t.text}`;
            }).join("\n");
            chunks.push(`# Project: ${p.title || "Untitled"}\nStatus: ${p.status || "active"} | Priority: ${p.priority || "medium"}\n\n${p.description || ""}\n\n## Tasks\n${tasksMd}\n\n## Notes\n${p.notes || ""}\n\n---\n`);
        });

        (Array.isArray(notes) ? notes : []).forEach(function(n) {
            chunks.push(`# Note: ${n.title || "Untitled"}\nFolder: ${n.folder || "General"} | Tags: ${(n.tags || []).join(", ")}\n\n${n.content || ""}\n\n---\n`);
        });

        const stamp = new Date().toISOString().slice(0, 10);
        downloadFile(`easy-there-markdown-${stamp}.md`, chunks.join("\n") || "# Easy There Export\n\nNo items yet.\n", "text/markdown;charset=utf-8");
    }

    async function importJsonBackup(jsonText) {
        const parsed = JSON.parse(jsonText);
        if (!parsed || typeof parsed !== "object") {
            throw new Error("Invalid backup format.");
        }
        if (Array.isArray(parsed.todos)) {
            localStorage.setItem("easy_there_todos", JSON.stringify(parsed.todos));
            if (window.EasyThereTodo && window.EasyThereTodo.reload) window.EasyThereTodo.reload();
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncTodosToCloud) {
                await window.EasyThereFirebase.syncTodosToCloud(parsed.todos, { allowDelete: true });
            }
        }
        if (Array.isArray(parsed.projects)) {
            localStorage.setItem("easy_there_projects", JSON.stringify(parsed.projects));
            if (window.EasyThereProjects && window.EasyThereProjects.reload) window.EasyThereProjects.reload();
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncProjectsToCloud) {
                await window.EasyThereFirebase.syncProjectsToCloud(parsed.projects, { allowDelete: true });
            }
        }
        if (parsed.events && typeof parsed.events === "object" && !Array.isArray(parsed.events)) {
            localStorage.setItem("easy_there_calendar_events", JSON.stringify(parsed.events));
            if (window.EasyThereCalendar && window.EasyThereCalendar.reload) window.EasyThereCalendar.reload();
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncEventsToCloud) {
                await window.EasyThereFirebase.syncEventsToCloud(parsed.events, { allowDelete: true });
            }
        }
        if (Array.isArray(parsed.notes)) {
            localStorage.setItem("easy_there_notes", JSON.stringify(parsed.notes));
            if (window.EasyThereNotes && window.EasyThereNotes.reload) window.EasyThereNotes.reload();
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncNotesToCloud) {
                await window.EasyThereFirebase.syncNotesToCloud(parsed.notes, { allowDelete: true });
            }
        }
        if (Array.isArray(parsed.reminders)) {
            localStorage.setItem("easy_there_reminders", JSON.stringify(parsed.reminders));
            if (window.EasyThereTasks && window.EasyThereTasks.reload) window.EasyThereTasks.reload();
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncRemindersToCloud) {
                await window.EasyThereFirebase.syncRemindersToCloud(parsed.reminders, { allowDelete: true });
            }
        }
        if (Array.isArray(parsed.timetable)) {
            localStorage.setItem("easy_there_timetable", JSON.stringify(parsed.timetable));
            if (window.EasyThereTimetable && window.EasyThereTimetable.reload) window.EasyThereTimetable.reload();
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncTimetableToCloud) {
                await window.EasyThereFirebase.syncTimetableToCloud(parsed.timetable, { allowDelete: true });
            }
        }
        if (Array.isArray(parsed.memories)) {
            localStorage.setItem("easy_there_ai_memories", JSON.stringify(parsed.memories));
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncMemoriesToCloud) {
                await window.EasyThereFirebase.syncMemoriesToCloud(parsed.memories, { allowDelete: true });
            }
        }
        return {
            todos: Array.isArray(parsed.todos) ? parsed.todos.length : 0,
            projects: Array.isArray(parsed.projects) ? parsed.projects.length : 0,
            notes: Array.isArray(parsed.notes) ? parsed.notes.length : 0
        };
    }

    window.EasyThereBackup = {
        exportJsonBackup: exportJsonBackup,
        exportMarkdownBundle: exportMarkdownBundle,
        importJsonBackup: importJsonBackup
    };

    let overlayEl = null;
    let searchEl = null;
    let resultsEl = null;
    let selectedIndex = 0;
    let currentItems = [];

    function gatherItems(query) {
        const q = String(query || "").trim().toLowerCase();
        const items = [
            { kind: "Nav", title: "To-Do List", meta: "/", run: function() { window.location.href = "/"; } },
            { kind: "Nav", title: "Tasks & Reminders", meta: "/tasks", run: function() { window.location.href = "/tasks"; } },
            { kind: "Nav", title: "Timetable", meta: "/timetable", run: function() { window.location.href = "/timetable"; } },
            { kind: "Nav", title: "Projects Hub", meta: "/projects", run: function() { window.location.href = "/projects"; } },
            { kind: "Nav", title: "Notes & Docs", meta: "/notes", run: function() { window.location.href = "/notes"; } },
            { kind: "Nav", title: "Calendar", meta: "/calendar", run: function() { window.location.href = "/calendar"; } },
            { kind: "Nav", title: "AI Assistant", meta: "/ai", run: function() { window.location.href = "/ai"; } },
            { kind: "Nav", title: "Integrations", meta: "/integrations", run: function() { window.location.href = "/integrations"; } },
            { kind: "Action", title: "Export Full JSON Backup", meta: "Download all data", run: exportJsonBackup },
            { kind: "Action", title: "Export Markdown Bundle", meta: "Projects + Notes .md", run: exportMarkdownBundle }
        ];

        const projects = safeParseJson("easy_there_projects", []);
        (Array.isArray(projects) ? projects : []).forEach(function(p) {
            const slug = p.slug || String(p.title || "project").toLowerCase().replace(/\s+/g, "-");
            items.push({
                kind: "Project",
                title: p.title || "Untitled Project",
                meta: `${p.status || "active"}${p.dueDate ? ` • Due ${p.dueDate}` : ""}`,
                run: function() { window.location.href = `/projects/${encodeURIComponent(slug)}`; }
            });
            (Array.isArray(p.tasks) ? p.tasks : []).forEach(function(t) {
                items.push({
                    kind: "Task",
                    title: t.text || "",
                    meta: `${p.title} • ${t.status || (t.completed ? "done" : "todo")}`,
                    run: function() { window.location.href = `/projects/${encodeURIComponent(slug)}`; }
                });
            });
        });

        const notes = safeParseJson("easy_there_notes", []);
        (Array.isArray(notes) ? notes : []).forEach(function(n) {
            items.push({
                kind: "Note",
                title: n.title || "Untitled Note",
                meta: n.folder || "General",
                run: function() { window.location.href = `/notes?id=${encodeURIComponent(n.id)}`; }
            });
        });

        const reminders = safeParseJson("easy_there_reminders", []);
        (Array.isArray(reminders) ? reminders : []).forEach(function(r) {
            items.push({
                kind: "Reminder",
                title: r.title || "Reminder",
                meta: `${r.scheduleType || "daily"}${r.time ? ` • ${r.time}` : ""}${r.enabled === false ? " • paused" : ""}`,
                run: function() { window.location.href = "/tasks"; }
            });
        });

        const ttSlots = safeParseJson("easy_there_timetable", []);
        (Array.isArray(ttSlots) ? ttSlots : []).forEach(function(s) {
            items.push({
                kind: "Timetable",
                title: s.activity || "Activity",
                meta: s.endTime ? `${s.startTime} - ${s.endTime}` : (s.startTime || ""),
                run: function() { window.location.href = "/timetable"; }
            });
        });

        const todos = safeParseJson("easy_there_todos", []);
        (Array.isArray(todos) ? todos : []).forEach(function(t) {
            items.push({
                kind: "To-Do",
                title: typeof t === "string" ? t : (t.text || ""),
                meta: t.completed ? "Completed" : (t.dueDate ? `Due ${t.dueDate}` : (t.priority || "medium")),
                run: function() { window.location.href = "/"; }
            });
        });

        const events = safeParseJson("easy_there_calendar_events", {});
        Object.entries(events && typeof events === "object" ? events : {}).forEach(function([dateKey, list]) {
            if (!Array.isArray(list)) return;
            list.forEach(function(ev) {
                items.push({
                    kind: "Event",
                    title: ev.title || "Event",
                    meta: `${dateKey} • ${ev.time || "All Day"}`,
                    run: function() { window.location.href = "/calendar"; }
                });
            });
        });

        if (!q) return items.slice(0, 14);
        return items.filter(function(item) {
            return `${item.kind} ${item.title} ${item.meta}`.toLowerCase().includes(q);
        }).slice(0, 20);
    }

    function renderResults() {
        if (!resultsEl) return;
        resultsEl.innerHTML = "";
        if (currentItems.length === 0) {
            const empty = document.createElement("div");
            empty.className = "cmd-empty";
            empty.textContent = "No matching items.";
            resultsEl.appendChild(empty);
            return;
        }
        currentItems.forEach(function(item, idx) {
            const row = document.createElement("button");
            row.type = "button";
            row.className = `cmd-item${idx === selectedIndex ? " active" : ""}`;
            row.addEventListener("click", function() {
                closePalette();
                item.run();
            });

            const kind = document.createElement("span");
            kind.className = "cmd-kind";
            kind.textContent = item.kind;

            const title = document.createElement("span");
            title.className = "cmd-title";
            title.textContent = item.title;

            const meta = document.createElement("span");
            meta.className = "cmd-meta";
            meta.textContent = item.meta;

            row.appendChild(kind);
            row.appendChild(title);
            row.appendChild(meta);
            resultsEl.appendChild(row);
        });
    }

    function ensureOverlay() {
        if (overlayEl) return;
        overlayEl = document.createElement("div");
        overlayEl.className = "cmd-overlay hidden";
        overlayEl.addEventListener("click", function(e) {
            if (e.target === overlayEl) closePalette();
        });

        const modal = document.createElement("div");
        modal.className = "cmd-modal";

        const head = document.createElement("div");
        head.className = "cmd-header";

        searchEl = document.createElement("input");
        searchEl.type = "text";
        searchEl.className = "cmd-input";
        searchEl.setAttribute("aria-label", "Command palette search");
        searchEl.autocomplete = "off";
        searchEl.addEventListener("input", function() {
            selectedIndex = 0;
            currentItems = gatherItems(searchEl.value);
            renderResults();
        });
        searchEl.addEventListener("keydown", function(e) {
            if (e.key === "ArrowDown") {
                e.preventDefault();
                if (currentItems.length > 0) {
                    selectedIndex = (selectedIndex + 1) % currentItems.length;
                    renderResults();
                }
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (currentItems.length > 0) {
                    selectedIndex = (selectedIndex - 1 + currentItems.length) % currentItems.length;
                    renderResults();
                }
            } else if (e.key === "Enter") {
                e.preventDefault();
                const target = currentItems[selectedIndex];
                if (target) {
                    closePalette();
                    target.run();
                }
            } else if (e.key === "Escape") {
                closePalette();
            }
        });

        const hint = document.createElement("span");
        hint.className = "cmd-hint";
        hint.textContent = "ESC";

        head.appendChild(searchEl);
        head.appendChild(hint);

        resultsEl = document.createElement("div");
        resultsEl.className = "cmd-results";

        modal.appendChild(head);
        modal.appendChild(resultsEl);
        overlayEl.appendChild(modal);
        document.body.appendChild(overlayEl);
    }

    function openPalette() {
        ensureOverlay();
        overlayEl.classList.remove("hidden");
        searchEl.value = "";
        selectedIndex = 0;
        currentItems = gatherItems("");
        renderResults();
        searchEl.focus();
    }

    function closePalette() {
        if (overlayEl) {
            overlayEl.classList.add("hidden");
        }
    }

    document.addEventListener("keydown", function(e) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
            e.preventDefault();
            if (overlayEl && !overlayEl.classList.contains("hidden")) {
                closePalette();
            } else {
                openPalette();
            }
        }
    });
})();
