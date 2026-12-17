const firebaseConfig = {
    apiKey: "AIzaSyA7g2ad0MJwZHIxFbCE9bPIaF1OqTLaReE",
    authDomain: "easy-there-7901.firebaseapp.com",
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
let unsubscribeUserSnapshot = null;
const userListeners = [];

function getDb() {
    if (!currentUser || typeof firebase === "undefined") return null;
    if (!db) {
        try {
            db = firebase.firestore();
            db.settings({
                experimentalForceLongPolling: true
            });
        } catch (e) {
            db = null;
        }
    }
    return db;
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
            const loginBtn = document.createElement("button");
            loginBtn.type = "button";
            loginBtn.className = "auth-action-btn primary";
            loginBtn.textContent = "Sign In with Google";
            loginBtn.addEventListener("click", function() {
                loginWithGoogle();
            });
            container.appendChild(loginBtn);
        }
    });
}

function loginWithGoogle() {
    if (!auth) return Promise.reject(new Error("Auth not initialized"));
    const provider = new firebase.auth.GoogleAuthProvider();
    return auth.signInWithPopup(provider).catch(function(err) {
        if (err.message && err.message.includes("CONFIGURATION_NOT_FOUND")) {
            throw new Error("Authentication is not enabled in Firebase Console yet. Please enable Google Sign-In under Authentication > Sign-in method in the Firebase Console.");
        }
        throw err;
    });
}

function logout() {
    if (!auth) return Promise.resolve();
    return auth.signOut();
}

function stopRealtimeUserSync() {
    if (typeof unsubscribeUserSnapshot === "function") {
        try {
            unsubscribeUserSnapshot();
        } catch (e) {}
    }
    unsubscribeUserSnapshot = null;
}

function startRealtimeUserSync(user) {
    stopRealtimeUserSync();
    const database = getDb();
    if (!database || !user) return;
    unsubscribeUserSnapshot = database.collection("users").doc(user.uid).onSnapshot(function(doc) {
        if (!doc.exists || doc.metadata.hasPendingWrites) return;
        const data = doc.data() || {};

        let insightsDirty = false;

        if (Array.isArray(data.todos)) {
            const nextStr = JSON.stringify(data.todos);
            if (nextStr !== localStorage.getItem("easy_there_todos")) {
                try {
                    localStorage.setItem("easy_there_todos", nextStr);
                } catch (e) {}
                if (window.EasyThereTodo && window.EasyThereTodo.reload) {
                    window.EasyThereTodo.reload();
                }
                insightsDirty = true;
            }
        }

        if (data.events && typeof data.events === "object") {
            const nextStr = JSON.stringify(data.events);
            if (nextStr !== localStorage.getItem("easy_there_calendar_events")) {
                try {
                    localStorage.setItem("easy_there_calendar_events", nextStr);
                } catch (e) {}
                if (window.EasyThereCalendar && window.EasyThereCalendar.reload) {
                    window.EasyThereCalendar.reload();
                }
                insightsDirty = true;
            }
        }

        if (Array.isArray(data.projects)) {
            const nextStr = JSON.stringify(data.projects);
            if (nextStr !== localStorage.getItem("easy_there_projects")) {
                try {
                    localStorage.setItem("easy_there_projects", nextStr);
                } catch (e) {}
                if (window.EasyThereProjects && window.EasyThereProjects.reload) {
                    window.EasyThereProjects.reload();
                }
                insightsDirty = true;
            }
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
            if (Array.isArray(data.aiSettings.memories)) {
                const memStr = JSON.stringify(data.aiSettings.memories);
                if (memStr !== localStorage.getItem("easy_there_ai_memories")) {
                    try {
                        localStorage.setItem("easy_there_ai_memories", memStr);
                    } catch (e) {}
                    aiChanged = true;
                }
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
            }
        }

        if (insightsDirty && window.EasyThereAI && window.EasyThereAI.refreshInsights) {
            window.EasyThereAI.refreshInsights();
        }
    }, function() {});
}

async function sha256Hex(str) {
    const bytes = new TextEncoder().encode(str);
    const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(hashBuf)).map(function(b) {
        return b.toString(16).padStart(2, "0");
    }).join("");
}

async function createMcpToken(label) {
    const database = getDb();
    if (!database || !currentUser) {
        throw new Error("Sign in with Google first to create an MCP token.");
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
        createdAtIso: createdAtIso,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });

    return {
        token: plaintext,
        tokenHash: tokenHash,
        label: cleanLabel,
        prefix: prefix,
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

async function syncTodosToCloud(todos) {
    const database = getDb();
    if (!database || !currentUser) return;
    try {
        await database.collection("users").doc(currentUser.uid).set({
            todos: todos,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchTodosFromCloud() {
    const database = getDb();
    if (!database || !currentUser) return null;
    try {
        const doc = await database.collection("users").doc(currentUser.uid).get();
        if (doc.exists && doc.data().todos) {
            return doc.data().todos;
        }
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
    return null;
}

async function syncEventsToCloud(events) {
    const database = getDb();
    if (!database || !currentUser) return;
    try {
        await database.collection("users").doc(currentUser.uid).set({
            events: events,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchEventsFromCloud() {
    const database = getDb();
    if (!database || !currentUser) return null;
    try {
        const doc = await database.collection("users").doc(currentUser.uid).get();
        if (doc.exists && doc.data().events) {
            return doc.data().events;
        }
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
    return null;
}

async function syncProjectsToCloud(projects) {
    const database = getDb();
    if (!database || !currentUser) return;
    try {
        await database.collection("users").doc(currentUser.uid).set({
            projects: projects,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
}

async function fetchProjectsFromCloud() {
    const database = getDb();
    if (!database || !currentUser) return null;
    try {
        const doc = await database.collection("users").doc(currentUser.uid).get();
        if (doc.exists && doc.data().projects) {
            return doc.data().projects;
        }
    } catch (e) {
        if (e && (e.code === "unavailable" || String(e).includes("BLOCKED"))) {
            db = null;
        }
    }
    return null;
}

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
        await database.collection("users").doc(currentUser.uid).set({
            aiSettings: settings,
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
        const doc = await database.collection("users").doc(currentUser.uid).get();
        if (doc.exists && doc.data().aiSettings) {
            return doc.data().aiSettings;
        }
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
            timeStr = `${startDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - ${endDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
            startMinutes = startDate.getHours() * 60 + startDate.getMinutes();
            endMinutes = endDate.getHours() * 60 + endDate.getMinutes();
        }

        events[dateKey].push({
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

async function connectGoogleCalendar() {
    if (!auth) throw new Error("Auth not initialized");
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.addScope("https://www.googleapis.com/auth/calendar.readonly");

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
        return events;
    } catch (e) {
        return connectGoogleCalendar();
    }
}

function disconnectGoogleCalendar() {
    localStorage.setItem(GCAL_CONNECTED_KEY, "false");
    localStorage.removeItem(GCAL_STORAGE_KEY);
    localStorage.removeItem(GCAL_TOKEN_KEY);
}

window.EasyThereFirebase = {
    init: initFirebase,
    loginWithGoogle: loginWithGoogle,
    logout: logout,
    onUserChanged: onUserChanged,
    syncTodosToCloud: syncTodosToCloud,
    fetchTodosFromCloud: fetchTodosFromCloud,
    syncEventsToCloud: syncEventsToCloud,
    fetchEventsFromCloud: fetchEventsFromCloud,
    syncProjectsToCloud: syncProjectsToCloud,
    fetchProjectsFromCloud: fetchProjectsFromCloud,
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
