(function() {
    function readJson(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function writeJson(key, val) {
        try {
            localStorage.setItem(key, JSON.stringify(val));
        } catch (e) {}
    }

    function makeClientId(prefix) {
        return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    }

    function slugify(title) {
        return String(title || "")
            .trim()
            .toLowerCase()
            .replace(/\s+/g, "-")
            .replace(/[^a-z0-9-_]/g, "")
            .replace(/-+/g, "-")
            .replace(/^-|-$/g, "") || "project";
    }

    function findProj(projects, query) {
        const q = String(query || "").trim().toLowerCase();
        if (!q) return null;
        return projects.find(function(p) {
            return (p.id && p.id.toLowerCase() === q) ||
                (p.slug && p.slug.toLowerCase() === q) ||
                slugify(p.title) === q ||
                (p.title && p.title.trim().toLowerCase() === q);
        }) || null;
    }

    function isDestructiveAction(act) {
        if (!act || typeof act !== "object") return false;
        if (act.type === "delete_todo" || act.type === "delete_event") return true;
        if (act.type === "update_project" && act.status === "archived") return true;
        return false;
    }

    function describeAction(act) {
        if (!act || typeof act !== "object") return "Confirm action";
        if (act.type === "delete_todo") {
            const todos = readJson("easy_there_todos", []);
            const found = todos.find(function(t) { return act.id && t.id === act.id; });
            return `Delete To-Do "${found ? found.text : act.id}"`;
        }
        if (act.type === "delete_event") {
            const events = readJson("easy_there_calendar_events", {});
            for (const list of Object.values(events && typeof events === "object" ? events : {})) {
                if (!Array.isArray(list)) continue;
                const found = list.find(function(ev) { return act.id && ev.id === act.id; });
                if (found) return `Delete Event "${found.title || act.id}"`;
            }
            return `Delete Event "${act.id || "selected"}"`;
        }
        if (act.type === "update_project" && act.status === "archived") {
            return `Archive Project "${act.project || ""}"`;
        }
        return act.type || "Action";
    }

    function partitionActions(rawActions) {
        const safe = [];
        const destructive = [];
        (Array.isArray(rawActions) ? rawActions : []).forEach(function(act) {
            if (!act || typeof act !== "object") return;
            if (isDestructiveAction(act)) {
                destructive.push({ action: act, summary: describeAction(act) });
            } else {
                safe.push(act);
            }
        });
        return { safe: safe, destructive: destructive };
    }

    function executeActions(rawActions, options) {
        const allowDestructive = Boolean(options && options.allowDestructive);
        const actions = (Array.isArray(rawActions) ? rawActions : []).filter(function(act) {
            if (!act || typeof act !== "object") return false;
            return allowDestructive || !isDestructiveAction(act);
        });
        if (actions.length === 0) return [];

        const badges = [];
        const deletedTodoIds = [];
        const deletedEventIds = [];
        let todos = readJson("easy_there_todos", []);
        let events = readJson("easy_there_calendar_events", {});
        let projects = readJson("easy_there_projects", []);
        let notes = readJson("easy_there_notes", []);
        let reminders = readJson("easy_there_reminders", []);

        let todosDirty = false;
        let eventsDirty = false;
        let projectsDirty = false;
        let notesDirty = false;
        let remindersDirty = false;

        actions.forEach(function(act) {
            if (!act || typeof act !== "object") return;
            const type = act.type;

            if (type === "create_todo" && act.text) {
                const text = String(act.text).trim();
                if (!text) return;
                todos.push({
                    id: makeClientId("todo"),
                    text: text,
                    completed: false,
                    priority: ["low", "medium", "high"].includes(act.priority) ? act.priority : "medium",
                    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(act.dueDate || "")) ? act.dueDate : "",
                    recurrence: ["none", "daily", "weekly", "monthly"].includes(act.recurrence) ? act.recurrence : "none"
                });
                todosDirty = true;
                badges.push(`Added To-Do: "${text}"`);
            } else if (type === "toggle_todo") {
                const q = String(act.text || "").trim().toLowerCase();
                const target = todos.find(function(t) {
                    return (act.id && t.id === act.id) || (q && String(t.text || "").toLowerCase() === q);
                }) || (q ? todos.find(function(t) { return String(t.text || "").toLowerCase().includes(q); }) : null);
                if (target) {
                    target.completed = typeof act.completed === "boolean" ? act.completed : !Boolean(target.completed);
                    todosDirty = true;
                    badges.push(`${target.completed ? "Completed" : "Reopened"}: "${target.text}"`);
                }
            } else if (type === "update_todo") {
                const target = todos.find(function(t) { return act.id && t.id === act.id; });
                if (target) {
                    if (act.text) target.text = String(act.text).trim();
                    if (["low", "medium", "high"].includes(act.priority)) target.priority = act.priority;
                    if (typeof act.dueDate === "string") target.dueDate = act.dueDate;
                    if (typeof act.completed === "boolean") target.completed = act.completed;
                    todosDirty = true;
                    badges.push(`Updated To-Do: "${target.text}"`);
                }
            } else if (type === "delete_todo" && act.id) {
                const prevLen = todos.length;
                todos = todos.filter(function(t) { return t.id !== act.id; });
                if (todos.length !== prevLen) {
                    todosDirty = true;
                    deletedTodoIds.push(act.id);
                    badges.push("Deleted To-Do");
                }
            } else if (type === "create_event" && act.date && act.title) {
                if (!events[act.date]) events[act.date] = [];
                events[act.date].push({
                    id: makeClientId("evt"),
                    title: act.title,
                    time: act.time || "All Day",
                    startMinutes: act.startMinutes !== undefined ? act.startMinutes : null,
                    endMinutes: act.endMinutes !== undefined ? act.endMinutes : null,
                    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
                    notes: act.notes || "",
                    url: "",
                    recurrence: ["none", "daily", "weekly", "monthly"].includes(act.recurrence) ? act.recurrence : "none",
                    source: "manual"
                });
                eventsDirty = true;
                badges.push(`Scheduled: "${act.title}" on ${act.date}`);
            } else if (type === "update_event" && act.id) {
                for (const d of Object.keys(events)) {
                    const list = Array.isArray(events[d]) ? events[d] : [];
                    const idx = list.findIndex(function(ev) { return ev.id === act.id; });
                    if (idx >= 0) {
                        const ev = list[idx];
                        if (act.title) ev.title = act.title;
                        if (act.time) ev.time = act.time;
                        if (act.startMinutes !== undefined) ev.startMinutes = act.startMinutes;
                        if (act.endMinutes !== undefined) ev.endMinutes = act.endMinutes;
                        if (act.date && act.date !== d) {
                            list.splice(idx, 1);
                            if (list.length === 0) delete events[d];
                            if (!events[act.date]) events[act.date] = [];
                            events[act.date].push(ev);
                        }
                        eventsDirty = true;
                        badges.push(`Updated Event: "${ev.title}"`);
                        break;
                    }
                }
            } else if (type === "delete_event" && act.id) {
                for (const d of Object.keys(events)) {
                    const list = Array.isArray(events[d]) ? events[d] : [];
                    const next = list.filter(function(ev) { return ev.id !== act.id; });
                    if (next.length !== list.length) {
                        if (next.length === 0) delete events[d];
                        else events[d] = next;
                        eventsDirty = true;
                        deletedEventIds.push(act.id);
                        badges.push("Deleted Event");
                        break;
                    }
                }
            } else if (type === "create_project" && act.title) {
                const cleanTitle = String(act.title).trim();
                const slug = slugify(cleanTitle);
                projects.unshift({
                    id: makeClientId("proj"),
                    slug: slug,
                    slugHistory: [],
                    title: cleanTitle,
                    description: String(act.description || "").trim(),
                    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(act.dueDate || "")) ? act.dueDate : "",
                    color: "default",
                    status: "active",
                    priority: ["low", "medium", "high"].includes(act.priority) ? act.priority : "medium",
                    tags: Array.isArray(act.tags) ? act.tags : [],
                    links: { repoUrl: "", liveUrl: "", docsUrl: "" },
                    notes: "",
                    createdAt: new Date().toISOString(),
                    tasks: []
                });
                projectsDirty = true;
                badges.push(`Created Project: "${cleanTitle}"`);
            } else if (type === "update_project" && act.project) {
                const p = findProj(projects, act.project);
                if (p) {
                    if (["planning", "active", "paused", "completed", "archived"].includes(act.status)) p.status = act.status;
                    if (["low", "medium", "high"].includes(act.priority)) p.priority = act.priority;
                    if (typeof act.dueDate === "string") p.dueDate = act.dueDate;
                    if (act.appendNotes) {
                        p.notes = p.notes ? `${p.notes}\n\n${act.appendNotes}` : act.appendNotes;
                    }
                    projectsDirty = true;
                    badges.push(`Updated Project: "${p.title}"`);
                }
            } else if (type === "add_project_task" && act.project && act.text) {
                const p = findProj(projects, act.project);
                if (p) {
                    if (!Array.isArray(p.tasks)) p.tasks = [];
                    p.tasks.push({
                        id: makeClientId("task"),
                        text: String(act.text).trim(),
                        status: "todo",
                        completed: false,
                        priority: ["low", "medium", "high"].includes(act.priority) ? act.priority : "medium",
                        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(act.dueDate || "")) ? act.dueDate : "",
                        notes: "",
                        url: ""
                    });
                    projectsDirty = true;
                    badges.push(`Added "${act.text}" to ${p.title}`);
                }
            } else if (type === "toggle_project_task" && act.project && act.task) {
                const p = findProj(projects, act.project);
                if (p && Array.isArray(p.tasks)) {
                    const q = String(act.task).trim().toLowerCase();
                    const t = p.tasks.find(function(item) {
                        return item.id === act.task || String(item.text || "").toLowerCase() === q;
                    }) || p.tasks.find(function(item) {
                        return String(item.text || "").toLowerCase().includes(q);
                    });
                    if (t) {
                        t.completed = typeof act.completed === "boolean" ? act.completed : !Boolean(t.completed);
                        t.status = t.completed ? "done" : "todo";
                        projectsDirty = true;
                        badges.push(`${t.completed ? "Done" : "Reopened"}: "${t.text}"`);
                    }
                }
            } else if (type === "create_note" && act.title) {
                const title = String(act.title).trim();
                notes.unshift({
                    id: makeClientId("note"),
                    title: title,
                    folder: String(act.folder || "General").trim() || "General",
                    tags: Array.isArray(act.tags) ? act.tags : [],
                    content: String(act.content || ""),
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                });
                notesDirty = true;
                badges.push(`Created Note: "${title}"`);
            } else if (type === "create_reminder" && act.title) {
                const title = String(act.title).trim();
                if (!title) return;
                const scheduleType = ["daily", "weekly", "monthly", "dates"].includes(act.scheduleType) ? act.scheduleType : "weekly";
                const daysOfWeek = Array.isArray(act.daysOfWeek)
                    ? Array.from(new Set(act.daysOfWeek.map(Number).filter(function(n) { return Number.isInteger(n) && n >= 0 && n <= 6; }))).sort(function(a, b) { return a - b; })
                    : [];
                const dayOfMonth = Number.isInteger(Number(act.dayOfMonth)) && Number(act.dayOfMonth) >= 1 && Number(act.dayOfMonth) <= 31
                    ? Number(act.dayOfMonth)
                    : 1;
                const dates = Array.isArray(act.dates)
                    ? act.dates.map(function(d) { return String(d || "").trim(); }).filter(function(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d); })
                    : [];
                const time = /^\d{1,2}:\d{2}$/.test(String(act.time || "").trim())
                    ? String(act.time).trim().padStart(5, "0")
                    : "";
                reminders.push({
                    id: makeClientId("rem"),
                    title: title,
                    scheduleType: scheduleType,
                    daysOfWeek: scheduleType === "weekly" ? daysOfWeek : [],
                    dayOfMonth: scheduleType === "monthly" ? dayOfMonth : 1,
                    dates: scheduleType === "dates" ? dates : [],
                    time: time,
                    notes: String(act.notes || "").trim(),
                    url: "",
                    enabled: true,
                    lastCompletedDate: "",
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                });
                remindersDirty = true;
                badges.push(`Created Reminder: "${title}"`);
            }
        });

        if (todosDirty) {
            writeJson("easy_there_todos", todos);
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncTodosToCloud) {
                window.EasyThereFirebase.syncTodosToCloud(todos);
            }
            if (window.EasyThereFirebase && window.EasyThereFirebase.deleteTodoFromCloud) {
                deletedTodoIds.forEach(function(id) {
                    window.EasyThereFirebase.deleteTodoFromCloud(id);
                });
            }
            if (window.EasyThereTodo && window.EasyThereTodo.reload) window.EasyThereTodo.reload();
        }
        if (eventsDirty) {
            writeJson("easy_there_calendar_events", events);
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncEventsToCloud) {
                window.EasyThereFirebase.syncEventsToCloud(events);
            }
            if (window.EasyThereFirebase && window.EasyThereFirebase.deleteEventFromCloud) {
                deletedEventIds.forEach(function(id) {
                    window.EasyThereFirebase.deleteEventFromCloud(id);
                });
            }
            if (window.EasyThereCalendar && window.EasyThereCalendar.reload) window.EasyThereCalendar.reload();
        }
        if (projectsDirty) {
            writeJson("easy_there_projects", projects);
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncProjectsToCloud) {
                window.EasyThereFirebase.syncProjectsToCloud(projects);
            }
            if (window.EasyThereProjects && window.EasyThereProjects.reload) window.EasyThereProjects.reload();
        }
        if (notesDirty) {
            writeJson("easy_there_notes", notes);
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncNotesToCloud) {
                window.EasyThereFirebase.syncNotesToCloud(notes);
            }
            if (window.EasyThereNotes && window.EasyThereNotes.reload) window.EasyThereNotes.reload();
        }
        if (remindersDirty) {
            writeJson("easy_there_reminders", reminders);
            if (window.EasyThereFirebase && window.EasyThereFirebase.syncRemindersToCloud) {
                window.EasyThereFirebase.syncRemindersToCloud(reminders);
            }
            if (window.EasyThereTasks && window.EasyThereTasks.reload) window.EasyThereTasks.reload();
        }

        return badges;
    }

    window.EasyThereAiActions = {
        executeActions: executeActions,
        partitionActions: partitionActions
    };
})();
