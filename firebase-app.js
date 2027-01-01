const firebaseConfig = {
    apiKey: "AIzaSyA7g2ad0MJwZHIxFbCE9bPIaF1OqTLaReE",
    authDomain: "easythere.dino.icu",
    projectId: "easy-there-7901",
    storageBucket: "easy-there-7901.firebasestorage.app",
    messagingSenderId: "904948755932",
    appId: "1:904948755932:web:790f2cda2e17f357a4b319"
};

const GCAL_CONNECTED_KEY = "easy_there_gcal_connected";
const GCAL_STORAGE_KEY = "easy_there_gcal_events";
const GCAL_TOKEN_KEY = "easy_there_gcal_token";

let auth = null;
let db = null;
let currentUser = null;
let unsubscribers = [];
const userListeners = [];
const knownSubDocs = {
    todos: new Map(),
    projects: new Map(),
    events: new Map(),
    memories: new Map(),
    notes: new Map(),
    reminders: new Map(),
    timetable: new Map(),
    screentime: new Map()
};
const hydratedSubcollections = new Set();

function makeClientId(prefix) {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes).map(function(b) {
        return b.toString(16).padStart(2, "0");
    }).join("");
    return `${prefix}_${Date.now()}_${hex}`;
}

let firestoreSettingsApplied = false;

function getDb() {
    if (!currentUser || typeof firebase === "undefined") return null;
    if (!db) {
        try {
            db = firebase.firestore();
        } catch (e) {
            db = null;
            return null;
        }
        if (!firestoreSettingsApplied) {
            firestoreSettingsApplied = true;
            try {
                db.settings({
                    experimentalForceLongPolling: true
                });
            } catch (e) {}
        }
    }
    return db;
}

function resetKnownCache() {
    Object.keys(knownSubDocs).forEach(function(k) {
        knownSubDocs[k].clear();
    });
    hydratedSubcollections.clear();
}

function stopRealtimeUserSync() {
    unsubscribers.forEach(function(fn) {
        if (typeof fn === "function") {
            try {
                fn();
            } catch (e) {}
        }
    });
    unsubscribers = [];
    resetKnownCache();
}

function normalizeTodoDoc(item) {
    const id = item && item.id ? String(item.id) : makeClientId("todo");
    const priority = ["low", "medium", "high"].includes(item?.priority) ? item.priority : "medium";
    const recurrence = ["none", "daily", "weekly", "monthly"].includes(item?.recurrence) ? item.recurrence : "none";
    return {
        id: id,
        text: String(item?.text || "").trim(),
        completed: Boolean(item?.completed),
        priority: priority,
        dueDate: typeof item?.dueDate === "string" ? item.dueDate : "",
        recurrence: recurrence,
        createdAt: item?.createdAt || new Date().toISOString(),
        updatedAt: item?.updatedAt || new Date().toISOString()
    };
}

function normalizeProjectDoc(proj) {
    const id = proj && proj.id ? String(proj.id) : makeClientId("proj");
    const title = String(proj?.title || "Untitled Project").trim();
    const fallbackSlug = title.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-_]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "") || "project";
    return {
        ...proj,
        id: id,
        title: title,
        slug: proj?.slug || fallbackSlug,
        slugHistory: Array.isArray(proj?.slugHistory) ? proj.slugHistory : [],
        status: ["planning", "active", "paused", "completed", "archived"].includes(proj?.status) ? proj.status : "active",
        priority: ["low", "medium", "high"].includes(proj?.priority) ? proj.priority : "medium",
        dueDate: typeof proj?.dueDate === "string" ? proj.dueDate : "",
        tags: Array.isArray(proj?.tags) ? proj.tags : [],
        links: proj?.links && typeof proj.links === "object" ? {
            repoUrl: String(proj.links.repoUrl || ""),
            liveUrl: String(proj.links.liveUrl || ""),
            docsUrl: String(proj.links.docsUrl || "")
        } : { repoUrl: "", liveUrl: "", docsUrl: "" },
        notes: typeof proj?.notes === "string" ? proj.notes : "",
        tasks: Array.isArray(proj?.tasks) ? proj.tasks : [],
        updatedAt: proj?.updatedAt || new Date().toISOString()
    };
}

function normalizeMemoryDoc(mem) {
    if (typeof mem === "string") {
        return {
            id: makeClientId("mem"),
            text: mem.trim(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
    }
    return {
        id: mem && mem.id ? String(mem.id) : makeClientId("mem"),
        text: String(mem?.text || "").trim(),
        createdAt: mem?.createdAt || new Date().toISOString(),
        updatedAt: mem?.updatedAt || new Date().toISOString()
    };
}

function normalizeTimetableDoc(slot) {
    const id = slot && slot.id ? String(slot.id) : makeClientId("tt");
    const category = ["routine", "study", "break", "health", "leisure", "meals", "sleep"].includes(slot?.category)
        ? slot.category
        : "routine";
    const days = Array.isArray(slot?.days)
        ? Array.from(new Set(slot.days.map(Number).filter(function(n) { return Number.isInteger(n) && n >= 0 && n <= 6; }))).sort(function(a, b) { return a - b; })
        : [];
    return {
        id: id,
        startTime: typeof slot?.startTime === "string" ? slot.startTime.trim() : "00:00",
        endTime: typeof slot?.endTime === "string" ? slot.endTime.trim() : "",
        activity: String(slot?.activity || "Activity").trim() || "Activity",
        category: category,
        days: days,
        notes: typeof slot?.notes === "string" ? slot.notes : "",
        createdAt: slot?.createdAt || new Date().toISOString(),
        updatedAt: slot?.updatedAt || new Date().toISOString()
    };
}

function normalizeScreenTimeDoc(doc) {
    const date = typeof doc?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(doc.date)
        ? doc.date
        : (typeof doc?.id === "string" && /^\d{4}-\d{2}-\d{2}$/.test(doc.id) ? doc.id : new Date().toISOString().slice(0, 10));
    const apps = {};
    if (doc && doc.apps && typeof doc.apps === "object") {
        Object.keys(doc.apps).forEach(function(k) {
            const name = String(k || "").trim().slice(0, 60);
            const val = Math.max(0, Math.floor(Number(doc.apps[k]) || 0));
            if (name && val > 0) apps[name] = val;
        });
    }
    const titles = {};
    if (doc && doc.titles && typeof doc.titles === "object") {
        Object.keys(doc.titles).forEach(function(appKey) {
            const appName = String(appKey || "").trim().slice(0, 60);
            const inner = doc.titles[appKey];
            if (!appName || !inner || typeof inner !== "object") return;
            const entries = Object.entries(inner)
                .map(function([t, s]) {
                    return [String(t || "").trim().slice(0, 120), Math.max(0, Math.floor(Number(s) || 0))];
                })
                .filter(function([t, s]) { return t && s > 0; })
                .sort(function(a, b) { return b[1] - a[1]; })
                .slice(0, 25);
            if (entries.length > 0) {
                titles[appName] = {};
                entries.forEach(function([t, s]) { titles[appName][t] = s; });
            }
        });
    }
    const hourly = Array.isArray(doc?.hourly) && doc.hourly.length === 24
        ? doc.hourly.map(function(n) { return Math.max(0, Math.floor(Number(n) || 0)); })
        : new Array(24).fill(0);
    const totalSeconds = Math.max(
        0,
        Math.floor(Number(doc?.totalSeconds) || Object.values(apps).reduce(function(acc, v) { return acc + v; }, 0))
    );
    return {
        id: date,
        date: date,
        totalSeconds: totalSeconds,
        apps: apps,
        titles: titles,
        hourly: hourly,
        updatedAt: doc?.updatedAt || new Date().toISOString()
    };
}

function normalizeReminderDoc(rem) {
    const id = rem && rem.id ? String(rem.id) : makeClientId("rem");
    const scheduleType = ["daily", "weekly", "monthly", "dates"].includes(rem?.scheduleType) ? rem.scheduleType : "daily";
    const daysOfWeek = Array.isArray(rem?.daysOfWeek)
        ? Array.from(new Set(rem.daysOfWeek.map(Number).filter(function(n) { return Number.isInteger(n) && n >= 0 && n <= 6; }))).sort(function(a, b) { return a - b; })
        : [];
    const dayOfMonth = Number.isInteger(Number(rem?.dayOfMonth)) && Number(rem.dayOfMonth) >= 1 && Number(rem.dayOfMonth) <= 31
        ? Number(rem.dayOfMonth)
        : 1;
    const dates = Array.isArray(rem?.dates)
        ? Array.from(new Set(rem.dates.map(function(s) { return String(s || "").trim(); }).filter(function(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }))).sort()
        : [];
    return {
        id: id,
        title: String(rem?.title || "Reminder").trim() || "Reminder",
        scheduleType: scheduleType,
        daysOfWeek: scheduleType === "weekly" ? daysOfWeek : [],
        dayOfMonth: scheduleType === "monthly" ? dayOfMonth : 1,
        dates: scheduleType === "dates" ? dates : [],
        time: typeof rem?.time === "string" ? rem.time.trim() : "",
        notes: typeof rem?.notes === "string" ? rem.notes : "",
        url: typeof rem?.url === "string" ? rem.url : "",
        enabled: rem?.enabled !== false,
        lastCompletedDate: typeof rem?.lastCompletedDate === "string" ? rem.lastCompletedDate : "",
        createdAt: rem?.createdAt || new Date().toISOString(),
        updatedAt: rem?.updatedAt || new Date().toISOString()
    };
}

function normalizeNoteDoc(note) {
    return {
        id: note && note.id ? String(note.id) : makeClientId("note"),
        title: String(note?.title || "Untitled Note").trim() || "Untitled Note",
        folder: String(note?.folder || "General").trim() || "General",
        tags: Array.isArray(note?.tags) ? note.tags : [],
        content: typeof note?.content === "string" ? note.content : "",
        createdAt: note?.createdAt || new Date().toISOString(),
        updatedAt: note?.updatedAt || new Date().toISOString()
    };
}

function normalizeEventDoc(dateKey, ev) {
    return {
        id: ev && ev.id ? String(ev.id) : makeClientId("evt"),
        date: dateKey,
        title: String(ev?.title || "Event"),
        time: ev?.time || "All Day",
        startMinutes: typeof ev?.startMinutes === "number" ? ev.startMinutes : null,
        endMinutes: typeof ev?.endMinutes === "number" ? ev.endMinutes : null,
        timezone: ev?.timezone || (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
        notes: typeof ev?.notes === "string" ? ev.notes : "",
        url: typeof ev?.url === "string" ? ev.url : "",
        recurrence: ["none", "daily", "weekly", "monthly"].includes(ev?.recurrence) ? ev.recurrence : "none",
        googleEventId: typeof ev?.googleEventId === "string" ? ev.googleEventId : "",
        source: ev?.source || "manual",
        updatedAt: ev?.updatedAt || new Date().toISOString()
    };
}

function flattenEventsMap(eventsMap) {
    const docs = [];
    if (!eventsMap || typeof eventsMap !== "object") return docs;
    Object.entries(eventsMap).forEach(function([dateKey, list]) {
        if (!Array.isArray(list)) return;
        list.forEach(function(ev) {
            if (!ev || typeof ev !== "object") return;
            docs.push(normalizeEventDoc(dateKey, ev));
        });
    });
    return docs;
}

function groupEventsList(docs) {
    const grouped = {};
    docs.forEach(function(ev) {
        if (!ev || !ev.date) return;
        if (!grouped[ev.date]) grouped[ev.date] = [];
        grouped[ev.date].push(ev);
    });
    Object.keys(grouped).forEach(function(dateKey) {
        grouped[dateKey].sort(function(a, b) {
            return (a.startMinutes ?? 1441) - (b.startMinutes ?? 1441);
        });
    });
    return grouped;
}

function sortByCreatedOrUpdated(list) {
    return list.slice().sort(function(a, b) {
        const ka = a.createdAt || a.updatedAt || "";
        const kb = b.createdAt || b.updatedAt || "";
        return ka.localeCompare(kb);
    });
}

async function migrateLegacyRootData(database, user, rootData) {
    if (!rootData || rootData.migratedV2) return;
    const ops = [];
    const userRef = database.collection("users").doc(user.uid);

    if (Array.isArray(rootData.todos)) {
        rootData.todos.forEach(function(t) {
            const doc = normalizeTodoDoc(t);
            ops.push({ type: "set", ref: userRef.collection("todos").doc(doc.id), data: doc });
        });
    }
    if (Array.isArray(rootData.projects)) {
        rootData.projects.forEach(function(p) {
            const doc = normalizeProjectDoc(p);
            ops.push({ type: "set", ref: userRef.collection("projects").doc(doc.id), data: doc });
        });
    }
    if (rootData.events && typeof rootData.events === "object") {
        flattenEventsMap(rootData.events).forEach(function(ev) {
            ops.push({ type: "set", ref: userRef.collection("events").doc(ev.id), data: ev });
        });
    }
    if (rootData.aiSettings && Array.isArray(rootData.aiSettings.memories)) {
        rootData.aiSettings.memories.forEach(function(m) {
            const doc = normalizeMemoryDoc(m);
            if (doc.text) {
                ops.push({ type: "set", ref: userRef.collection("memories").doc(doc.id), data: doc });
            }
        });
    }

    for (let i = 0; i < ops.length; i += 400) {
        const batch = database.batch();
        ops.slice(i, i + 400).forEach(function(op) {
            batch.set(op.ref, op.data, { merge: true });
        });
        await batch.commit();
    }

    await userRef.set({
        migratedV2: true,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
}

function handleRootDocSnapshot(database, user, doc) {
    if (!doc.exists || doc.metadata.hasPendingWrites) return;
    const data = doc.data() || {};

    if (!data.migratedV2 && (Array.isArray(data.todos) || Array.isArray(data.projects) || data.events || (data.aiSettings && Array.isArray(data.aiSettings.memories)))) {
        migrateLegacyRootData(database, user, data).catch(function() {});
    }

    if (data.aiSettings && typeof data.aiSettings === "object") {
        let aiChanged = false;
        if (data.aiSettings.personality && data.aiSettings.personality !== localStorage.getItem("easy_there_ai_personality")) {
            try {
                localStorage.setItem("easy_there_ai_personality", data.aiSettings.personality);
            } catch (e) {}
            aiChanged = true;
        }
        if (data.aiSettings.customPersonality !== undefined && data.aiSettings.customPersonality !== localStorage.getItem("easy_there_ai_custom_instructions")) {
            try {
                localStorage.setItem("easy_there_ai_custom_instructions", data.aiSettings.customPersonality);
            } catch (e) {}
            aiChanged = true;
        }
        if (aiChanged && window.EasyThereAI && window.EasyThereAI.reloadSettings) {
            window.EasyThereAI.reloadSettings();
        }
    }

    if (data.integrations && data.integrations.github) {
        const ghStr = JSON.stringify(data.integrations.github);
        if (ghStr !== localStorage.getItem("easy_there_github_data")) {
            try {
                localStorage.setItem("easy_there_github_data", ghStr);
            } catch (e) {}
            document.dispatchEvent(new CustomEvent("easythere:integrations-updated"));
        }
    }

    if (data.integrations && data.integrations.gcal && typeof data.integrations.gcal === "object") {
        const gcal = data.integrations.gcal;
        const connectedStr = gcal.connected ? "true" : "false";
        const eventsStr = JSON.stringify(gcal.events && typeof gcal.events === "object" ? gcal.events : {});
        let gcalChanged = false;
        if (localStorage.getItem(GCAL_CONNECTED_KEY) !== connectedStr) {
            try {
                localStorage.setItem(GCAL_CONNECTED_KEY, connectedStr);
            } catch (e) {}
            gcalChanged = true;
        }
        if (gcal.connected && localStorage.getItem(GCAL_STORAGE_KEY) !== eventsStr) {
            try {
                localStorage.setItem(GCAL_STORAGE_KEY, eventsStr);
            } catch (e) {}
            gcalChanged = true;
        } else if (!gcal.connected && localStorage.getItem(GCAL_STORAGE_KEY)) {
            try {
                localStorage.removeItem(GCAL_STORAGE_KEY);
            } catch (e) {}
            gcalChanged = true;
        }
        if (gcalChanged) {
            document.dispatchEvent(new CustomEvent("easythere:integrations-updated"));
        }
    }

    if (data.integrations && [1, 5, 10, 30, 60, 600].includes(Number(data.integrations.screentimeInterval))) {
        const nextInterval = String(Number(data.integrations.screentimeInterval));
        if (localStorage.getItem("easy_there_screentime_interval") !== nextInterval) {
            try {
                localStorage.setItem("easy_there_screentime_interval", nextInterval);
            } catch (e) {}
            try {
                if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.screentimeInterval) {
                    window.webkit.messageHandlers.screentimeInterval.postMessage(Number(nextInterval));
                }
            } catch (e) {}
            document.dispatchEvent(new CustomEvent("easythere:screentime-interval-updated"));
        }
    }
}

function attachSubcollectionListener(database, user, subName, onDocsReady) {
    const ref = database.collection("users").doc(user.uid).collection(subName);
    let seenInitial = false;
    const unsub = ref.onSnapshot(function(snapshot) {
        const docs = [];
        const map = knownSubDocs[subName];
        map.clear();
        snapshot.forEach(function(doc) {
            const item = { ...(doc.data() || {}), id: doc.id };
            docs.push(item);
            map.set(doc.id, JSON.stringify(item));
        });
        hydratedSubcollections.add(subName);

        if (snapshot.metadata.hasPendingWrites) return;
        const isRemoteUpdate = seenInitial;
        seenInitial = true;
        onDocsReady(docs, isRemoteUpdate);
    }, function() {});
    unsubscribers.push(unsub);
}

function startRealtimeUserSync(user) {
    stopRealtimeUserSync();
    const database = getDb();
    if (!database || !user) return;

    const rootUnsub = database.collection("users").doc(user.uid).onSnapshot(function(doc) {
        handleRootDocSnapshot(database, user, doc);
    }, function() {});
    unsubscribers.push(rootUnsub);

    attachSubcollectionListener(database, user, "todos", function(docs, isRemoteUpdate) {
        const sorted = sortByCreatedOrUpdated(docs);
        const nextStr = JSON.stringify(sorted);
        if (nextStr !== localStorage.getItem("easy_there_todos")) {
            try {
                localStorage.setItem("easy_there_todos", nextStr);
            } catch (e) {}
            if (window.EasyThereTodo && window.EasyThereTodo.reload) {
                window.EasyThereTodo.reload();
            }
            if (window.EasyThereAI && window.EasyThereAI.refreshInsights) {
                window.EasyThereAI.refreshInsights();
            }
            if (isRemoteUpdate && window.EasyThereNotifications && window.EasyThereNotifications.notifyAgentUpdate) {
                window.EasyThereNotifications.notifyAgentUpdate("todos", sorted.length);
            }
        }
    });

    attachSubcollectionListener(database, user, "projects", function(docs, isRemoteUpdate) {
        const sorted = sortByCreatedOrUpdated(docs).reverse();
        const nextStr = JSON.stringify(sorted);
        if (nextStr !== localStorage.getItem("easy_there_projects")) {
            try {
                localStorage.setItem("easy_there_projects", nextStr);
            } catch (e) {}
            if (window.EasyThereProjects && window.EasyThereProjects.reload) {
                window.EasyThereProjects.reload();
            }
            if (window.EasyThereAI && window.EasyThereAI.refreshInsights) {
                window.EasyThereAI.refreshInsights();
            }
            if (isRemoteUpdate && window.EasyThereNotifications && window.EasyThereNotifications.notifyAgentUpdate) {
                window.EasyThereNotifications.notifyAgentUpdate("projects", sorted.length);
            }
        }
    });

    attachSubcollectionListener(database, user, "events", function(docs, isRemoteUpdate) {
        const grouped = groupEventsList(docs);
        const nextStr = JSON.stringify(grouped);
        if (nextStr !== localStorage.getItem("easy_there_calendar_events")) {
            try {
                localStorage.setItem("easy_there_calendar_events", nextStr);
            } catch (e) {}
            if (window.EasyThereCalendar && window.EasyThereCalendar.reload) {
                window.EasyThereCalendar.reload();
            }
            if (window.EasyThereAI && window.EasyThereAI.refreshInsights) {
                window.EasyThereAI.refreshInsights();
            }
            if (isRemoteUpdate && window.EasyThereNotifications && window.EasyThereNotifications.notifyAgentUpdate) {
                window.EasyThereNotifications.notifyAgentUpdate("events", docs.length);
            }
        }
    });

    attachSubcollectionListener(database, user, "memories", function(docs) {
        const sorted = sortByCreatedOrUpdated(docs);
        const nextStr = JSON.stringify(sorted);
        if (nextStr !== localStorage.getItem("easy_there_ai_memories")) {
            try {
                localStorage.setItem("easy_there_ai_memories", nextStr);
            } catch (e) {}
            if (window.EasyThereAI && window.EasyThereAI.reloadSettings) {
                window.EasyThereAI.reloadSettings();
            }
        }
    });

    attachSubcollectionListener(database, user, "notes", function(docs, isRemoteUpdate) {
        const sorted = docs.slice().sort(function(a, b) {
            return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
        });
        const nextStr = JSON.stringify(sorted);
        if (nextStr !== localStorage.getItem("easy_there_notes")) {
            try {
                localStorage.setItem("easy_there_notes", nextStr);
            } catch (e) {}
            if (window.EasyThereNotes && window.EasyThereNotes.reload) {
                window.EasyThereNotes.reload();
            }
            if (isRemoteUpdate && window.EasyThereNotifications && window.EasyThereNotifications.notifyAgentUpdate) {
                window.EasyThereNotifications.notifyAgentUpdate("notes", sorted.length);
            }
        }
    });

    attachSubcollectionListener(database, user, "reminders", function(docs, isRemoteUpdate) {
        const sorted = docs.slice().sort(function(a, b) {
            return String(a.time || "99:99").localeCompare(String(b.time || "99:99"));
        });
        const nextStr = JSON.stringify(sorted);
        if (nextStr !== localStorage.getItem("easy_there_reminders")) {
            try {
                localStorage.setItem("easy_there_reminders", nextStr);
            } catch (e) {}
            if (window.EasyThereTasks && window.EasyThereTasks.reload) {
                window.EasyThereTasks.reload();
            }
            if (isRemoteUpdate && window.EasyThereNotifications && window.EasyThereNotifications.notifyAgentUpdate) {
                window.EasyThereNotifications.notifyAgentUpdate("reminders", sorted.length);
            }
        }
    });

    attachSubcollectionListener(database, user, "timetable", function(docs, isRemoteUpdate) {
        const sorted = docs.slice().sort(function(a, b) {
            return String(a.startTime || "99:99").localeCompare(String(b.startTime || "99:99"));
        });
        const nextStr = JSON.stringify(sorted);
        if (nextStr !== localStorage.getItem("easy_there_timetable")) {
            try {
                localStorage.setItem("easy_there_timetable", nextStr);
            } catch (e) {}
            if (window.EasyThereTimetable && window.EasyThereTimetable.reload) {
                window.EasyThereTimetable.reload();
            }
            if (isRemoteUpdate && window.EasyThereNotifications && window.EasyThereNotifications.notifyAgentUpdate) {
                window.EasyThereNotifications.notifyAgentUpdate("timetable", sorted.length);
            }
        }
    });

    attachSubcollectionListener(database, user, "screentime", function(docs) {
        const map = {};
        docs.map(normalizeScreenTimeDoc).forEach(function(item) {
            map[item.date] = item;
        });
        const nextStr = JSON.stringify(map);
        if (nextStr !== localStorage.getItem("easy_there_screentime")) {
            try {
                localStorage.setItem("easy_there_screentime", nextStr);
            } catch (e) {}
            if (window.EasyThereScreenTime && window.EasyThereScreenTime.reload) {
                window.EasyThereScreenTime.reload();
            }
        }
    });
}

async function diffSyncSubcollection(subName, docsList, options) {
    const database = getDb();
    if (!database || !currentUser) return;
    const allowDelete = Boolean(options && options.allowDelete);
    try {
        const colRef = database.collection("users").doc(currentUser.uid).collection(subName);
        const map = knownSubDocs[subName];

        if (!hydratedSubcollections.has(subName)) {
            const snap = await colRef.get();
            map.clear();
            snap.forEach(function(doc) {
                map.set(doc.id, JSON.stringify({ ...(doc.data() || {}), id: doc.id }));
            });
            hydratedSubcollections.add(subName);
        }

        const nextMap = new Map();
        docsList.forEach(function(doc) {
            nextMap.set(doc.id, doc);
        });

        const ops = [];
        nextMap.forEach(function(docObj, id) {
            const serialized = JSON.stringify(docObj);
            if (map.get(id) !== serialized) {
                ops.push({ type: "set", ref: colRef.doc(id), data: docObj, id: id, serialized: serialized });
            }
        });
        if (allowDelete) {
            map.forEach(function(_, id) {
                if (!nextMap.has(id)) {
                    ops.push({ type: "delete", ref: colRef.doc(id), id: id });
                }
            });
        }

        if (ops.length === 0) return;

        for (let i = 0; i < ops.length; i += 400) {
            const batch = database.batch();
            const chunk = ops.slice(i, i + 400);
            chunk.forEach(function(op) {
                if (op.type === "set") {
                    batch.set(op.ref, op.data);
                } else {
                    batch.delete(op.ref);
                }
            });
            await batch.commit();
            chunk.forEach(function(op) {
                if (op.type === "set") {
                    map.set(op.id, op.serialized);
                } else {
                    map.delete(op.id);
                }
            });
        }
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function deleteSubdoc(subName, id) {
    const database = getDb();
    if (!database || !currentUser || !id) return;
    try {
        knownSubDocs[subName].delete(String(id));
        await database.collection("users").doc(currentUser.uid).collection(subName).doc(String(id)).delete();
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchSubcollection(subName, normalizer) {
    const database = getDb();
    if (!database || !currentUser) return null;
    try {
        const colRef = database.collection("users").doc(currentUser.uid).collection(subName);
        const snap = await colRef.get();
        if (snap.empty) {
            const rootDoc = await database.collection("users").doc(currentUser.uid).get();
            if (rootDoc.exists) {
                await migrateLegacyRootData(database, currentUser, rootDoc.data());
                const postSnap = await colRef.get();
                if (!postSnap.empty) {
                    const migrated = [];
                    const map = knownSubDocs[subName];
                    map.clear();
                    postSnap.forEach(function(d) {
                        const obj = normalizer ? normalizer({ ...(d.data() || {}), id: d.id }) : { ...(d.data() || {}), id: d.id };
                        migrated.push(obj);
                        map.set(d.id, JSON.stringify(obj));
                    });
                    hydratedSubcollections.add(subName);
                    return migrated;
                }
            }
            hydratedSubcollections.add(subName);
            knownSubDocs[subName].clear();
            return [];
        }
        const list = [];
        const map = knownSubDocs[subName];
        map.clear();
        snap.forEach(function(d) {
            const obj = normalizer ? normalizer({ ...(d.data() || {}), id: d.id }) : { ...(d.data() || {}), id: d.id };
            list.push(obj);
            map.set(d.id, JSON.stringify(obj));
        });
        hydratedSubcollections.add(subName);
        return list;
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
        return null;
    }
}

function initFirebase() {
    if (typeof firebase === "undefined") return;
    if (!firebase.apps.length) {
        firebase.initializeApp(firebaseConfig);
    }
    auth = firebase.auth();

    auth.onAuthStateChanged(function(user) {
        currentUser = user;
        if (!user) {
            db = null;
            stopRealtimeUserSync();
        } else {
            startRealtimeUserSync(user);
        }
        renderGlobalAuthUI(user);
        userListeners.forEach(function(fn) {
            fn(user);
        });
    }, function() {
        db = null;
        renderGlobalAuthUI(null);
    });
}

function renderGlobalAuthUI(user) {
    const containers = document.querySelectorAll(".auth-topbar-slot");
    containers.forEach(function(container) {
        container.innerHTML = "";
        if (user) {
            const wrap = document.createElement("div");
            wrap.className = "auth-user-badge";

            const name = document.createElement("span");
            name.className = "auth-user-name";
            name.textContent = user.displayName || user.email;

            const logoutBtn = document.createElement("button");
            logoutBtn.type = "button";
            logoutBtn.className = "auth-action-btn";
            logoutBtn.textContent = "Sign Out";
            logoutBtn.addEventListener("click", function() {
                auth.signOut();
            });

            wrap.appendChild(name);
            wrap.appendChild(logoutBtn);
            container.appendChild(wrap);
        } else {
            const wrap = document.createElement("div");
            wrap.className = "auth-user-badge";

            if (isDesktopWebView()) {
                const linkBtn = document.createElement("button");
                linkBtn.type = "button";
                linkBtn.className = "auth-action-btn primary";
                linkBtn.textContent = "Link Code";
                linkBtn.addEventListener("click", async function() {
                    const entered = window.prompt("Enter the 8-character code from Integrations → Link Desktop App:");
                    if (!entered) return;
                    linkBtn.disabled = true;
                    try {
                        await signInWithDesktopCode(entered);
                    } catch (err) {
                        window.alert(err && err.message ? err.message : "Failed to link desktop app.");
                        linkBtn.disabled = false;
                    }
                });
                wrap.appendChild(linkBtn);
            }

            const loginBtn = document.createElement("button");
            loginBtn.type = "button";
            loginBtn.className = isDesktopWebView() ? "auth-action-btn" : "auth-action-btn primary";
            loginBtn.textContent = "Sign In with Google";
            loginBtn.addEventListener("click", function() {
                loginWithGoogle();
            });
            wrap.appendChild(loginBtn);
            container.appendChild(wrap);
        }
    });
}

function isDesktopWebView() {
    return typeof navigator !== "undefined" && String(navigator.userAgent || "").includes("EasyThereDesktop");
}

function loginWithGoogle() {
    if (!auth) return Promise.reject(new Error("Auth not initialized"));
    const provider = new firebase.auth.GoogleAuthProvider();
    if (isDesktopWebView()) {
        return auth.signInWithRedirect(provider);
    }
    return auth.signInWithPopup(provider).catch(function(err) {
        if (err.message && err.message.includes("CONFIGURATION_NOT_FOUND")) {
            throw new Error("Authentication is not enabled in Firebase Console yet. Please enable Google Sign-In under Authentication > Sign-in method in the Firebase Console.");
        }
        throw err;
    });
}

async function createDesktopLinkCode() {
    const token = await getIdToken();
    if (!token) throw new Error("Sign in with Google first.");
    const res = await fetch("/api/desktop-link", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ action: "create" })
    });
    const data = await res.json().catch(function() { return {}; });
    if (!res.ok || !data.code) {
        throw new Error(data.error || "Failed to generate link code.");
    }
    return data;
}

async function signInWithDesktopCode(code) {
    if (!auth) throw new Error("Auth not initialized");
    const res = await fetch("/api/desktop-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "exchange", code: String(code || "").trim() })
    });
    const data = await res.json().catch(function() { return {}; });
    if (!res.ok || !data.customToken) {
        throw new Error(data.error || "Invalid or expired link code.");
    }
    return auth.signInWithCustomToken(data.customToken);
}

function logout() {
    if (!auth) return Promise.resolve();
    return auth.signOut();
}

async function getIdToken() {
    if (!currentUser) return "";
    try {
        return await currentUser.getIdToken();
    } catch (e) {
        return "";
    }
}

async function sha256Hex(str) {
    const bytes = new TextEncoder().encode(str);
    const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hashBuf)).map(function(b) {
        return b.toString(16).padStart(2, "0");
    }).join("");
}

async function createMcpToken(label, options) {
    const database = getDb();
    if (!database || !currentUser) {
        throw new Error("Sign in with Google first to create an MCP token.");
    }
    const opts = options && typeof options === "object" ? options : {};
    const scope = opts.scope === "read" ? "read" : "write";
    let expiresAtIso = "";
    const days = Number(opts.expiresInDays);
    if (Number.isFinite(days) && days > 0) {
        expiresAtIso = new Date(Date.now() + days * 86400000).toISOString();
    } else if (typeof opts.expiresAtIso === "string" && opts.expiresAtIso) {
        expiresAtIso = opts.expiresAtIso;
    }

    const rand = new Uint8Array(32);
    crypto.getRandomValues(rand);
    const hex = Array.from(rand).map(function(b) {
        return b.toString(16).padStart(2, "0");
    }).join("");
    const plaintext = `et_mcp_${hex}`;
    const tokenHash = await sha256Hex(plaintext);
    const cleanLabel = String(label || "Agent Token").trim().slice(0, 60) || "Agent Token";
    const prefix = `${plaintext.slice(0, 14)}...${plaintext.slice(-4)}`;
    const createdAtIso = new Date().toISOString();

    await database.collection("mcp_tokens").doc(tokenHash).set({
        uid: currentUser.uid,
        tokenHash: tokenHash,
        label: cleanLabel,
        prefix: prefix,
        scope: scope,
        expiresAtIso: expiresAtIso,
        lastUsedAtIso: "",
        createdAtIso: createdAtIso,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    return {
        token: plaintext,
        tokenHash: tokenHash,
        label: cleanLabel,
        prefix: prefix,
        scope: scope,
        expiresAtIso: expiresAtIso,
        createdAtIso: createdAtIso
    };
}

async function listMcpTokens() {
    const database = getDb();
    if (!database || !currentUser) return [];
    try {
        const snap = await database.collection("mcp_tokens").where("uid", "==", currentUser.uid).get();
        const items = [];
        snap.forEach(function(doc) {
            const d = doc.data() || {};
            items.push({
                tokenHash: doc.id,
                label: d.label || "Agent Token",
                prefix: d.prefix || "et_mcp_...",
                scope: d.scope === "read" ? "read" : "write",
                expiresAtIso: d.expiresAtIso || "",
                lastUsedAtIso: d.lastUsedAtIso || "",
                createdAtIso: d.createdAtIso || ""
            });
        });
        items.sort(function(a, b) {
            return (b.createdAtIso || "").localeCompare(a.createdAtIso || "");
        });
        return items;
    } catch (e) {
        return [];
    }
}

async function revokeMcpToken(tokenHash) {
    const database = getDb();
    if (!database || !currentUser || !tokenHash) return;
    await database.collection("mcp_tokens").doc(tokenHash).delete();
}

function onUserChanged(callback) {
    userListeners.push(callback);
    if (currentUser !== null) {
        callback(currentUser);
    }
}

async function syncTodosToCloud(todos, options) {
    const list = Array.isArray(todos) ? todos.map(normalizeTodoDoc) : [];
    await diffSyncSubcollection("todos", list, options);
}

async function deleteTodoFromCloud(id) {
    await deleteSubdoc("todos", id);
}

async function fetchTodosFromCloud() {
    const list = await fetchSubcollection("todos", normalizeTodoDoc);
    return list ? sortByCreatedOrUpdated(list) : null;
}

async function syncEventsToCloud(eventsMap, options) {
    const list = flattenEventsMap(eventsMap);
    await diffSyncSubcollection("events", list, options);
}

async function deleteEventFromCloud(id) {
    await deleteSubdoc("events", id);
}

async function fetchEventsFromCloud() {
    const list = await fetchSubcollection("events", function(d) {
        return normalizeEventDoc(d.date || "", d);
    });
    return list ? groupEventsList(list) : null;
}

async function syncProjectsToCloud(projects, options) {
    const list = Array.isArray(projects) ? projects.map(normalizeProjectDoc) : [];
    await diffSyncSubcollection("projects", list, options);
}

async function deleteProjectFromCloud(id) {
    await deleteSubdoc("projects", id);
}

async function fetchProjectsFromCloud() {
    const list = await fetchSubcollection("projects", normalizeProjectDoc);
    return list ? sortByCreatedOrUpdated(list).reverse() : null;
}

async function syncMemoriesToCloud(memories, options) {
    const list = Array.isArray(memories) ? memories.map(normalizeMemoryDoc).filter(function(m) {
        return Boolean(m.text);
    }) : [];
    await diffSyncSubcollection("memories", list, options);
}

async function deleteMemoryFromCloud(id) {
    await deleteSubdoc("memories", id);
}

async function fetchMemoriesFromCloud() {
    const list = await fetchSubcollection("memories", normalizeMemoryDoc);
    return list ? sortByCreatedOrUpdated(list) : null;
}

async function syncNotesToCloud(notes, options) {
    const list = Array.isArray(notes) ? notes.map(normalizeNoteDoc) : [];
    await diffSyncSubcollection("notes", list, options);
}

async function deleteNoteFromCloud(id) {
    await deleteSubdoc("notes", id);
}

async function fetchNotesFromCloud() {
    const list = await fetchSubcollection("notes", normalizeNoteDoc);
    if (!list) return null;
    return list.sort(function(a, b) {
        return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });
}

async function syncRemindersToCloud(reminders, options) {
    const list = Array.isArray(reminders) ? reminders.map(normalizeReminderDoc) : [];
    await diffSyncSubcollection("reminders", list, options);
}

async function deleteReminderFromCloud(id) {
    await deleteSubdoc("reminders", id);
}

async function fetchRemindersFromCloud() {
    const list = await fetchSubcollection("reminders", normalizeReminderDoc);
    if (!list) return null;
    return list.sort(function(a, b) {
        return String(a.time || "99:99").localeCompare(String(b.time || "99:99"));
    });
}

async function syncTimetableToCloud(slots, options) {
    const list = Array.isArray(slots) ? slots.map(normalizeTimetableDoc) : [];
    await diffSyncSubcollection("timetable", list, options);
}

async function deleteTimetableSlotFromCloud(id) {
    await deleteSubdoc("timetable", id);
}

async function fetchTimetableFromCloud() {
    const list = await fetchSubcollection("timetable", normalizeTimetableDoc);
    if (!list) return null;
    return list.sort(function(a, b) {
        return String(a.startTime || "99:99").localeCompare(String(b.startTime || "99:99"));
    });
}

async function syncScreenTimeDayToCloud(dayDoc) {
    const database = getDb();
    if (!database || !currentUser || !dayDoc) return;
    const normalized = normalizeScreenTimeDoc(dayDoc);
    try {
        await database.collection("users").doc(currentUser.uid).collection("screentime").doc(normalized.date).set(normalized, { merge: true });
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchScreenTimeFromCloud() {
    const list = await fetchSubcollection("screentime", normalizeScreenTimeDoc);
    if (!list) return null;
    const map = {};
    list.forEach(function(item) {
        map[item.date] = item;
    });
    return map;
}

window.EasyThereScreenTimeBridge = {
    ingestDay: function(dayDoc) {
        if (!dayDoc || typeof dayDoc !== "object") return;
        const normalized = normalizeScreenTimeDoc(dayDoc);
        let map = {};
        try {
            map = JSON.parse(localStorage.getItem("easy_there_screentime") || "{}") || {};
        } catch (e) {
            map = {};
        }
        map[normalized.date] = normalized;
        try {
            localStorage.setItem("easy_there_screentime", JSON.stringify(map));
        } catch (e) {}
        if (window.EasyThereScreenTime && window.EasyThereScreenTime.reload) {
            window.EasyThereScreenTime.reload();
        }
        syncScreenTimeDayToCloud(normalized);
    }
};

async function syncChatsToCloud(chats) {
    const database = getDb();
    if (!database || !currentUser) return;
    try {
        await database.collection("users").doc(currentUser.uid).set({
            chats: chats,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchChatsFromCloud() {
    const database = getDb();
    if (!database || !currentUser) return null;
    try {
        const doc = await database.collection("users").doc(currentUser.uid).get();
        if (doc.exists && doc.data().chats) {
            return doc.data().chats;
        }
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
    return null;
}

async function syncAiSettingsToCloud(settings) {
    const database = getDb();
    if (!database || !currentUser) return;
    try {
        const cleanSettings = { ...(settings || {}) };
        if (Array.isArray(cleanSettings.memories)) {
            await syncMemoriesToCloud(cleanSettings.memories);
            delete cleanSettings.memories;
        }
        await database.collection("users").doc(currentUser.uid).set({
            aiSettings: cleanSettings,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchAiSettingsFromCloud() {
    const database = getDb();
    if (!database || !currentUser) return null;
    try {
        const [doc, memories] = await Promise.all([
            database.collection("users").doc(currentUser.uid).get(),
            fetchMemoriesFromCloud()
        ]);
        const settings = doc.exists && doc.data().aiSettings ? { ...doc.data().aiSettings } : {};
        if (Array.isArray(memories)) {
            settings.memories = memories;
        }
        return settings;
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
    return null;
}

async function syncIntegrationsToCloud(integrations) {
    const database = getDb();
    if (!database || !currentUser) return;
    try {
        await database.collection("users").doc(currentUser.uid).set({
            integrations: integrations,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchIntegrationsFromCloud() {
    const database = getDb();
    if (!database || !currentUser) return null;
    try {
        const doc = await database.collection("users").doc(currentUser.uid).get();
        if (doc.exists && doc.data().integrations) {
            return doc.data().integrations;
        }
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
    return null;
}

function parseGoogleEvents(items) {
    const events = {};
    if (!Array.isArray(items)) return events;

    items.forEach(function(item) {
        const start = item.start?.dateTime || item.start?.date;
        if (!start) return;

        const dateKey = start.substring(0, 10);
        if (!events[dateKey]) {
            events[dateKey] = [];
        }

        let timeStr = "All Day";
        let startMinutes = null;
        let endMinutes = null;
        if (item.start?.dateTime && item.end?.dateTime) {
            const startDate = new Date(item.start.dateTime);
            const endDate = new Date(item.end.dateTime);
            timeStr = `${startDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} - ${endDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
            startMinutes = startDate.getHours() * 60 + startDate.getMinutes();
            endMinutes = endDate.getHours() * 60 + endDate.getMinutes();
        }

        events[dateKey].push({
            id: item.id ? `gcal_${item.id}` : makeClientId("gcal"),
            googleEventId: item.id || "",
            title: item.summary || "Busy",
            time: timeStr,
            startMinutes: startMinutes,
            endMinutes: endMinutes,
            busy: item.transparency !== "transparent",
            source: "google"
        });
    });

    return events;
}

async function fetchGoogleCalendarEvents(accessToken) {
    const now = new Date();
    const timeMin = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString();
    const timeMax = new Date(now.getFullYear(), now.getMonth() + 2, 0).toISOString();
    const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin=${timeMin}&timeMax=${timeMax}&singleEvents=true&orderBy=startTime`;

    const response = await fetch(url, {
        headers: {
            Authorization: `Bearer ${accessToken}`
        }
    });

    if (!response.ok) {
        if (response.status === 403) {
            throw new Error(`Google Calendar API is disabled in project ${firebaseConfig.projectId}. Enable it here: https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview?project=${firebaseConfig.projectId}`);
        }
        throw new Error(`Google Calendar request failed (${response.status})`);
    }

    const data = await response.json();
    return parseGoogleEvents(data.items);
}

function minutesToIso(dateStr, mins) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const h = Math.floor(mins / 60);
    const min = mins % 60;
    const dt = new Date(y, m - 1, d, h, min, 0, 0);
    return dt.toISOString();
}

async function pushGoogleCalendarEvent(dateStr, eventObj) {
    if (localStorage.getItem(GCAL_CONNECTED_KEY) !== "true") return null;
    const token = localStorage.getItem(GCAL_TOKEN_KEY);
    if (!token || !dateStr || !eventObj) return null;

    const tz = eventObj.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const body = {
        summary: eventObj.title || "Event",
        description: eventObj.notes || ""
    };

    if (typeof eventObj.startMinutes === "number" && typeof eventObj.endMinutes === "number") {
        body.start = { dateTime: minutesToIso(dateStr, eventObj.startMinutes), timeZone: tz };
        body.end = { dateTime: minutesToIso(dateStr, eventObj.endMinutes), timeZone: tz };
    } else {
        const [y, m, d] = dateStr.split("-").map(Number);
        const nextDt = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
        body.start = { date: dateStr };
        body.end = { date: nextDt };
    }

    if (eventObj.recurrence === "daily") {
        body.recurrence = ["RRULE:FREQ=DAILY"];
    } else if (eventObj.recurrence === "weekly") {
        body.recurrence = ["RRULE:FREQ=WEEKLY"];
    } else if (eventObj.recurrence === "monthly") {
        body.recurrence = ["RRULE:FREQ=MONTHLY"];
    }

    try {
        const endpoint = eventObj.googleEventId
            ? `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventObj.googleEventId)}`
            : "https://www.googleapis.com/calendar/v3/calendars/primary/events";
        const resp = await fetch(endpoint, {
            method: eventObj.googleEventId ? "PATCH" : "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(body)
        });
        if (!resp.ok) return null;
        const created = await resp.json();
        return created.id || null;
    } catch (e) {
        return null;
    }
}

async function deleteGoogleCalendarEvent(googleEventId) {
    if (localStorage.getItem(GCAL_CONNECTED_KEY) !== "true") return false;
    const token = localStorage.getItem(GCAL_TOKEN_KEY);
    if (!token || !googleEventId) return false;
    try {
        const resp = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(googleEventId)}`, {
            method: "DELETE",
            headers: {
                Authorization: `Bearer ${token}`
            }
        });
        return resp.ok || resp.status === 404;
    } catch (e) {
        return false;
    }
}

async function connectGoogleCalendar() {
    if (!auth) throw new Error("Auth not initialized");
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.addScope("https://www.googleapis.com/auth/calendar.events");

    const result = await auth.signInWithPopup(provider);
    const credential = result.credential || firebase.auth.GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;

    if (!accessToken) {
        throw new Error("Unable to obtain Google Calendar access token.");
    }

    localStorage.setItem(GCAL_TOKEN_KEY, accessToken);
    const events = await fetchGoogleCalendarEvents(accessToken);
    localStorage.setItem(GCAL_STORAGE_KEY, JSON.stringify(events));
    localStorage.setItem(GCAL_CONNECTED_KEY, "true");
    syncIntegrationsToCloud({
        gcal: {
            connected: true,
            events: events,
            updatedAt: new Date().toISOString()
        }
    });
    return events;
}

async function refreshGoogleCalendar() {
    const token = localStorage.getItem(GCAL_TOKEN_KEY);
    if (!token) {
        return connectGoogleCalendar();
    }
    try {
        const events = await fetchGoogleCalendarEvents(token);
        localStorage.setItem(GCAL_STORAGE_KEY, JSON.stringify(events));
        localStorage.setItem(GCAL_CONNECTED_KEY, "true");
        syncIntegrationsToCloud({
            gcal: {
                connected: true,
                events: events,
                updatedAt: new Date().toISOString()
            }
        });
        return events;
    } catch (e) {
        return connectGoogleCalendar();
    }
}

function disconnectGoogleCalendar() {
    localStorage.setItem(GCAL_CONNECTED_KEY, "false");
    localStorage.removeItem(GCAL_STORAGE_KEY);
    localStorage.removeItem(GCAL_TOKEN_KEY);
    syncIntegrationsToCloud({
        gcal: {
            connected: false,
            events: {},
            updatedAt: new Date().toISOString()
        }
    });
}

window.EasyThereFirebase = {
    init: initFirebase,
    loginWithGoogle: loginWithGoogle,
    createDesktopLinkCode: createDesktopLinkCode,
    signInWithDesktopCode: signInWithDesktopCode,
    logout: logout,
    getIdToken: getIdToken,
    onUserChanged: onUserChanged,
    syncTodosToCloud: syncTodosToCloud,
    deleteTodoFromCloud: deleteTodoFromCloud,
    fetchTodosFromCloud: fetchTodosFromCloud,
    syncEventsToCloud: syncEventsToCloud,
    deleteEventFromCloud: deleteEventFromCloud,
    fetchEventsFromCloud: fetchEventsFromCloud,
    syncProjectsToCloud: syncProjectsToCloud,
    deleteProjectFromCloud: deleteProjectFromCloud,
    fetchProjectsFromCloud: fetchProjectsFromCloud,
    syncMemoriesToCloud: syncMemoriesToCloud,
    deleteMemoryFromCloud: deleteMemoryFromCloud,
    fetchMemoriesFromCloud: fetchMemoriesFromCloud,
    syncNotesToCloud: syncNotesToCloud,
    deleteNoteFromCloud: deleteNoteFromCloud,
    fetchNotesFromCloud: fetchNotesFromCloud,
    syncRemindersToCloud: syncRemindersToCloud,
    deleteReminderFromCloud: deleteReminderFromCloud,
    fetchRemindersFromCloud: fetchRemindersFromCloud,
    syncTimetableToCloud: syncTimetableToCloud,
    deleteTimetableSlotFromCloud: deleteTimetableSlotFromCloud,
    fetchTimetableFromCloud: fetchTimetableFromCloud,
    syncScreenTimeDayToCloud: syncScreenTimeDayToCloud,
    fetchScreenTimeFromCloud: fetchScreenTimeFromCloud,
    syncChatsToCloud: syncChatsToCloud,
    fetchChatsFromCloud: fetchChatsFromCloud,
    syncAiSettingsToCloud: syncAiSettingsToCloud,
    fetchAiSettingsFromCloud: fetchAiSettingsFromCloud,
    syncIntegrationsToCloud: syncIntegrationsToCloud,
    fetchIntegrationsFromCloud: fetchIntegrationsFromCloud,
    createMcpToken: createMcpToken,
    listMcpTokens: listMcpTokens,
    revokeMcpToken: revokeMcpToken,
    connectGoogleCalendar: connectGoogleCalendar,
    refreshGoogleCalendar: refreshGoogleCalendar,
    disconnectGoogleCalendar: disconnectGoogleCalendar,
    pushGoogleCalendarEvent: pushGoogleCalendarEvent,
    deleteGoogleCalendarEvent: deleteGoogleCalendarEvent,
    isGoogleCalendarConnected: function() {
        return localStorage.getItem(GCAL_CONNECTED_KEY) === "true";
    },
    getGoogleCalendarEvents: function() {
        if (localStorage.getItem(GCAL_CONNECTED_KEY) !== "true") {
            return {};
        }
        try {
            const raw = localStorage.getItem(GCAL_STORAGE_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch (e) {
            return {};
        }
    },
    getCurrentUser: function() { return currentUser; }
};

initFirebase();
