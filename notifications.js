(function() {
    const NOTIF_LIST_KEY = "easy_there_notifications";
    const NOTIF_SEEN_KEY = "easy_there_notif_seen";
    const NOTIF_SOUND_KEY = "easy_there_notif_sound";
    const PUSH_OPTIN_KEY = "easy_there_push_enabled";

    let notifications = loadNotifications();
    let seenKeys = loadSeenKeys();
    let soundEnabled = localStorage.getItem(NOTIF_SOUND_KEY) !== "false";
    let popoverEl = null;
    let bellBadgeEl = null;
    let toastStackEl = null;
    let audioCtx = null;

    function loadNotifications() {
        try {
            const raw = localStorage.getItem(NOTIF_LIST_KEY);
            const list = raw ? JSON.parse(raw) : [];
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    function saveNotifications() {
        try {
            localStorage.setItem(NOTIF_LIST_KEY, JSON.stringify(notifications.slice(0, 40)));
        } catch (e) {}
    }

    function loadSeenKeys() {
        try {
            const raw = localStorage.getItem(NOTIF_SEEN_KEY);
            const arr = raw ? JSON.parse(raw) : [];
            return new Set(Array.isArray(arr) ? arr.slice(-200) : []);
        } catch (e) {
            return new Set();
        }
    }

    function markKeySeen(key) {
        if (!key) return;
        seenKeys.add(key);
        try {
            localStorage.setItem(NOTIF_SEEN_KEY, JSON.stringify(Array.from(seenKeys).slice(-200)));
        } catch (e) {}
    }

    function detectPlatformLabel() {
        const ua = navigator.userAgent || "";
        if (/iPhone|iPad|iPod/i.test(ua)) return "iOS";
        if (/Android/i.test(ua)) return "Android";
        if (/Mac OS X|Macintosh/i.test(ua)) return "macOS";
        if (/Windows/i.test(ua)) return "Windows";
        if (/Linux/i.test(ua)) return "Linux";
        return "Web";
    }

    function isIosDevice() {
        return /iPhone|iPad|iPod/i.test(navigator.userAgent || "") ||
            (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    }

    function isStandaloneMode() {
        return Boolean(
            (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
            window.navigator.standalone === true
        );
    }

    function urlBase64ToUint8Array(base64String) {
        const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
        const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
        const raw = atob(base64);
        const out = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) {
            out[i] = raw.charCodeAt(i);
        }
        return out;
    }

    function playChime() {
        if (!soundEnabled) return;
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            if (!audioCtx) audioCtx = new Ctx();
            if (audioCtx.state === "suspended") {
                audioCtx.resume().catch(function() {});
            }
            const now = audioCtx.currentTime;
            [
                { freq: 587.33, start: 0, dur: 0.14 },
                { freq: 880.0, start: 0.11, dur: 0.24 }
            ].forEach(function(tone) {
                const osc = audioCtx.createOscillator();
                const gain = audioCtx.createGain();
                osc.type = "sine";
                osc.frequency.setValueAtTime(tone.freq, now + tone.start);
                gain.gain.setValueAtTime(0.001, now + tone.start);
                gain.gain.exponentialRampToValueAtTime(0.055, now + tone.start + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.dur);
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start(now + tone.start);
                osc.stop(now + tone.start + tone.dur + 0.02);
            });
        } catch (e) {}
    }

    function sanitizeInternalOrHttpUrl(url) {
        const s = String(url || "").trim();
        if (!s) return "/";
        if (s.startsWith("/")) return s;
        try {
            const parsed = new URL(s);
            if (parsed.protocol === "https:" || parsed.protocol === "http:") {
                return parsed.toString();
            }
        } catch (e) {}
        return "/";
    }

    function formatRelativeTime(iso) {
        const ms = Date.now() - Date.parse(iso || "");
        if (!Number.isFinite(ms) || ms < 60000) return "Just now";
        const mins = Math.floor(ms / 60000);
        if (mins < 60) return `${mins}m ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs}h ago`;
        return `${Math.floor(hrs / 24)}d ago`;
    }

    function ensureToastStack() {
        if (toastStackEl) return toastStackEl;
        toastStackEl = document.createElement("div");
        toastStackEl.className = "et-toast-stack";
        toastStackEl.setAttribute("aria-live", "polite");
        document.body.appendChild(toastStackEl);
        return toastStackEl;
    }

    function showToast(entry) {
        const stack = ensureToastStack();
        const card = document.createElement("div");
        card.className = `et-toast-card cat-${entry.category || "system"}`;

        const bodyWrap = document.createElement("div");
        bodyWrap.className = "et-toast-content";

        const head = document.createElement("div");
        head.className = "et-toast-head";

        const catBadge = document.createElement("span");
        catBadge.className = `et-notif-pill cat-${entry.category || "system"}`;
        catBadge.textContent = entry.category || "system";

        const titleEl = document.createElement("span");
        titleEl.className = "et-toast-title";
        titleEl.textContent = entry.title;

        head.appendChild(catBadge);
        head.appendChild(titleEl);
        bodyWrap.appendChild(head);

        if (entry.body) {
            const msgEl = document.createElement("div");
            msgEl.className = "et-toast-body";
            msgEl.textContent = entry.body;
            bodyWrap.appendChild(msgEl);
        }

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "et-toast-close";
        closeBtn.setAttribute("aria-label", "Dismiss notification");
        closeBtn.textContent = "×";
        closeBtn.addEventListener("click", function(e) {
            e.stopPropagation();
            card.remove();
        });

        card.addEventListener("click", function() {
            const target = notifications.find(function(n) { return n.id === entry.id; });
            if (target) {
                target.read = true;
                saveNotifications();
                updateBellBadge();
            }
            if (entry.url) {
                window.location.href = sanitizeInternalOrHttpUrl(entry.url);
            }
        });

        const progress = document.createElement("div");
        progress.className = "et-toast-progress";

        card.appendChild(bodyWrap);
        card.appendChild(closeBtn);
        card.appendChild(progress);
        stack.prepend(card);

        let timer = setTimeout(function() {
            card.classList.add("closing");
            setTimeout(function() { card.remove(); }, 220);
        }, 5500);

        card.addEventListener("mouseenter", function() { clearTimeout(timer); });
        card.addEventListener("mouseleave", function() {
            timer = setTimeout(function() {
                card.classList.add("closing");
                setTimeout(function() { card.remove(); }, 220);
            }, 2500);
        });
    }

    function sendDesktopBridgeNotification(entry) {
        try {
            if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.desktopNotify) {
                window.webkit.messageHandlers.desktopNotify.postMessage(JSON.stringify({
                    title: entry.title || "Easy There",
                    body: entry.body || ""
                }));
                return true;
            }
        } catch (e) {}
        return false;
    }

    async function showOsNotification(entry) {
        if (sendDesktopBridgeNotification(entry)) return;
        if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
        const opts = {
            body: entry.body || "",
            icon: "/favicon-512.png",
            badge: "/favicon.png",
            tag: entry.tag || entry.id,
            renotify: true,
            data: { url: sanitizeInternalOrHttpUrl(entry.url) }
        };
        try {
            if ("serviceWorker" in navigator) {
                const reg = await navigator.serviceWorker.getRegistration();
                if (reg && typeof reg.showNotification === "function") {
                    await reg.showNotification(entry.title, opts);
                    return;
                }
            }
        } catch (e) {}
        try {
            const n = new Notification(entry.title, opts);
            n.onclick = function() {
                window.focus();
                if (entry.url) window.location.href = sanitizeInternalOrHttpUrl(entry.url);
            };
        } catch (e) {}
    }

    function updateBellBadge() {
        if (!bellBadgeEl) return;
        const unread = notifications.filter(function(n) { return !n.read; }).length;
        if (unread > 0) {
            bellBadgeEl.textContent = unread > 9 ? "9+" : String(unread);
            bellBadgeEl.classList.remove("hidden");
        } else {
            bellBadgeEl.classList.add("hidden");
        }
    }

    async function getPushSubscription() {
        if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
        try {
            const reg = await navigator.serviceWorker.ready;
            return await reg.pushManager.getSubscription();
        } catch (e) {
            return null;
        }
    }

    function isDesktopApp() {
        return typeof navigator !== "undefined" && String(navigator.userAgent || "").includes("EasyThereDesktop");
    }

    async function getPushState() {
        if (isDesktopApp()) {
            return {
                supported: true,
                permission: "granted",
                subscribed: true,
                desktop: true,
                isIosNonStandalone: false,
                soundEnabled: soundEnabled,
                platform: "Desktop"
            };
        }
        const supported = typeof Notification !== "undefined" && "serviceWorker" in navigator && "PushManager" in window;
        const permission = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
        const sub = supported ? await getPushSubscription() : null;
        return {
            supported: supported,
            permission: permission,
            subscribed: Boolean(sub),
            desktop: false,
            isIosNonStandalone: isIosDevice() && !isStandaloneMode(),
            soundEnabled: soundEnabled,
            platform: detectPlatformLabel()
        };
    }

    async function enablePushNotifications() {
        if (isIosDevice() && !isStandaloneMode()) {
            throw new Error("On iOS, tap Share and Add to Home Screen first, then enable notifications inside the installed app.");
        }
        if (typeof Notification === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
            throw new Error("OS Push notifications are not supported in this browser.");
        }

        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
            throw new Error("Notification permission was not granted.");
        }

        const cfgRes = await fetch("/api/notifications");
        const cfg = await cfgRes.json().catch(function() { return {}; });
        if (!cfgRes.ok || !cfg.publicKey) {
            throw new Error("Push VAPID public key is not configured on the server.");
        }

        await navigator.serviceWorker.register("/sw.js");
        const activeReg = await navigator.serviceWorker.ready;

        let sub = await activeReg.pushManager.getSubscription();
        if (!sub) {
            try {
                sub = await activeReg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(cfg.publicKey)
                });
            } catch (subErr) {
                localStorage.setItem(PUSH_OPTIN_KEY, "os_local");
                renderPopoverContents();
                document.dispatchEvent(new CustomEvent("easythere:push-changed"));
                const msg = String(subErr && subErr.message ? subErr.message : "");
                if (msg.toLowerCase().includes("push service error")) {
                    const isBrave = Boolean(navigator.brave && typeof navigator.brave.isBrave === "function");
                    const hint = isBrave
                        ? "OS notifications enabled while open. For closed-app push in Brave, enable 'Use Google services for push messaging' in brave://settings/privacy and retry."
                        : "OS notifications enabled while open. Closed-app push service is disabled in this browser (e.g. Brave privacy setting or Chromium without Google FCM).";
                    return { subscribed: false, osGranted: true, hint: hint };
                }
                throw subErr;
            }
        }

        const idToken = window.EasyThereFirebase && window.EasyThereFirebase.getIdToken
            ? await window.EasyThereFirebase.getIdToken()
            : "";
        if (!idToken) {
            throw new Error("Sign in with Google to save cross-device push subscription.");
        }

        const subRes = await fetch("/api/notifications", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${idToken}`
            },
            body: JSON.stringify({
                action: "subscribe",
                subscription: sub.toJSON(),
                timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
                platform: detectPlatformLabel()
            })
        });
        if (!subRes.ok) {
            const errData = await subRes.json().catch(function() { return {}; });
            throw new Error(errData.error || "Failed to register push subscription.");
        }

        localStorage.setItem(PUSH_OPTIN_KEY, "true");
        renderPopoverContents();
        document.dispatchEvent(new CustomEvent("easythere:push-changed"));
        return { subscribed: true, osGranted: true };
    }

    async function disablePushNotifications() {
        const sub = await getPushSubscription();
        if (sub) {
            const idToken = window.EasyThereFirebase && window.EasyThereFirebase.getIdToken
                ? await window.EasyThereFirebase.getIdToken()
                : "";
            if (idToken) {
                await fetch("/api/notifications", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${idToken}`
                    },
                    body: JSON.stringify({
                        action: "unsubscribe",
                        subscription: { endpoint: sub.endpoint }
                    })
                }).catch(function() {});
            }
            await sub.unsubscribe().catch(function() {});
        }
        localStorage.setItem(PUSH_OPTIN_KEY, "false");
        renderPopoverContents();
        document.dispatchEvent(new CustomEvent("easythere:push-changed"));
    }

    async function sendTestPush() {
        if (isDesktopApp()) {
            notify({
                title: "Easy There",
                body: "Native Linux desktop notifications are working.",
                category: "system",
                url: "/integrations",
                forceOs: true
            });
            return { ok: true, desktop: true };
        }
        const sub = await getPushSubscription();
        const idToken = window.EasyThereFirebase && window.EasyThereFirebase.getIdToken
            ? await window.EasyThereFirebase.getIdToken()
            : "";
        if (!idToken || !sub) {
            notify({
                title: "Easy There",
                body: "OS notification, toast & chime preview active.",
                category: "system",
                url: "/integrations"
            });
            return { ok: true, localOnly: true };
        }
        const resp = await fetch("/api/notifications", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${idToken}`
            },
            body: JSON.stringify({ action: "test" })
        });
        const data = await resp.json().catch(function() { return {}; });
        if (!resp.ok) {
            throw new Error(data.error || "Test push failed.");
        }
        if (!data.sent) {
            notify({
                title: "Easy There",
                body: "Local OS notification & toast active.",
                category: "system",
                url: "/integrations"
            });
        }
        return data;
    }

    function notify(opts) {
        const cfg = opts && typeof opts === "object" ? opts : {};
        const title = String(cfg.title || "Easy There").trim();
        const body = String(cfg.body || "").trim();
        const category = ["event", "due", "agent", "system"].includes(cfg.category) ? cfg.category : "system";
        const url = sanitizeInternalOrHttpUrl(cfg.url || "/");
        const tag = cfg.tag ? String(cfg.tag) : "";

        if (tag && !tag.startsWith("agent_sync_") && seenKeys.has(tag)) return null;
        if (tag && !tag.startsWith("agent_sync_")) markKeySeen(tag);

        const entry = {
            id: `ntf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            title: title,
            body: body,
            category: category,
            url: url,
            tag: tag,
            read: false,
            createdAt: new Date().toISOString()
        };

        notifications.unshift(entry);
        if (notifications.length > 40) notifications = notifications.slice(0, 40);
        saveNotifications();
        updateBellBadge();
        renderPopoverContents();
        if (!cfg.silent) playChime();

        const isTabHidden = document.hidden || (typeof document.hasFocus === "function" && !document.hasFocus());
        const canNativeOs = isDesktopApp() || (typeof Notification !== "undefined" && Notification.permission === "granted" && !cfg.inAppOnly);

        if (cfg.forceOs || (isTabHidden && canNativeOs && !cfg.inAppOnly)) {
            showOsNotification(entry);
        } else {
            showToast(entry);
        }
        return entry;
    }

    async function renderPopoverContents() {
        if (!popoverEl || popoverEl.classList.contains("hidden")) return;
        popoverEl.textContent = "";

        const header = document.createElement("div");
        header.className = "et-notif-header";

        const title = document.createElement("span");
        title.className = "et-notif-heading";
        title.textContent = "Notifications";

        const actions = document.createElement("div");
        actions.className = "et-notif-header-actions";

        const soundBtn = document.createElement("button");
        soundBtn.type = "button";
        soundBtn.className = `et-notif-mini-btn${soundEnabled ? " active" : ""}`;
        soundBtn.textContent = soundEnabled ? "Sound On" : "Muted";
        soundBtn.addEventListener("click", function() {
            soundEnabled = !soundEnabled;
            localStorage.setItem(NOTIF_SOUND_KEY, soundEnabled ? "true" : "false");
            renderPopoverContents();
            document.dispatchEvent(new CustomEvent("easythere:push-changed"));
        });

        const readAllBtn = document.createElement("button");
        readAllBtn.type = "button";
        readAllBtn.className = "et-notif-mini-btn";
        readAllBtn.textContent = "Read all";
        readAllBtn.addEventListener("click", function() {
            notifications.forEach(function(n) { n.read = true; });
            saveNotifications();
            updateBellBadge();
            renderPopoverContents();
        });

        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "et-notif-mini-btn";
        clearBtn.textContent = "Clear";
        clearBtn.addEventListener("click", function() {
            notifications = [];
            saveNotifications();
            updateBellBadge();
            renderPopoverContents();
        });

        actions.appendChild(soundBtn);
        actions.appendChild(readAllBtn);
        actions.appendChild(clearBtn);
        header.appendChild(title);
        header.appendChild(actions);
        popoverEl.appendChild(header);

        const pushBar = document.createElement("div");
        pushBar.className = "et-notif-push-bar";
        const state = await getPushState();

        const statusLabel = document.createElement("span");
        statusLabel.className = "et-notif-push-status";
        if (state.desktop) {
            statusLabel.textContent = "Native Desktop Alerts Active";
        } else if (state.isIosNonStandalone) {
            statusLabel.textContent = "iOS: Share -> Add to Home Screen for push";
        } else if (state.subscribed && state.permission === "granted") {
            statusLabel.textContent = `${state.platform} OS Push Active`;
        } else if (state.permission === "granted") {
            statusLabel.textContent = `${state.platform} OS Alerts Active (While Open)`;
        } else if (state.permission === "denied") {
            statusLabel.textContent = "Browser permission blocked";
        } else {
            statusLabel.textContent = `Enable ${state.platform} OS Push`;
        }
        pushBar.appendChild(statusLabel);

        if (!state.desktop && !state.isIosNonStandalone && state.supported && !state.subscribed && state.permission !== "denied") {
            const enableBtn = document.createElement("button");
            enableBtn.type = "button";
            enableBtn.className = "primary-btn small-btn";
            enableBtn.textContent = state.permission === "granted" ? "Retry Push" : "Enable";
            enableBtn.addEventListener("click", async function() {
                enableBtn.disabled = true;
                try {
                    const res = await enablePushNotifications();
                    if (res && res.subscribed) {
                        notify({ title: "OS Push Enabled", body: `${state.platform} background notifications are active.`, category: "system", url: "/integrations", inAppOnly: true });
                    } else if (res && res.hint) {
                        statusLabel.textContent = res.hint;
                        enableBtn.disabled = false;
                    }
                } catch (err) {
                    statusLabel.textContent = err.message;
                    enableBtn.disabled = false;
                }
            });
            pushBar.appendChild(enableBtn);
        }
        popoverEl.appendChild(pushBar);

        const listEl = document.createElement("div");
        listEl.className = "et-notif-list";

        if (notifications.length === 0) {
            const empty = document.createElement("div");
            empty.className = "et-notif-empty";
            empty.textContent = "All caught up. Reminders, due tasks, and agent edits appear here.";
            listEl.appendChild(empty);
        } else {
            notifications.forEach(function(item) {
                const row = document.createElement("button");
                row.type = "button";
                row.className = `et-notif-item${item.read ? "" : " unread"}`;
                row.addEventListener("click", function() {
                    item.read = true;
                    saveNotifications();
                    updateBellBadge();
                    window.location.href = sanitizeInternalOrHttpUrl(item.url);
                });

                const top = document.createElement("div");
                top.className = "et-notif-item-top";

                const pill = document.createElement("span");
                pill.className = `et-notif-pill cat-${item.category || "system"}`;
                pill.textContent = item.category || "system";

                const timeEl = document.createElement("span");
                timeEl.className = "et-notif-time";
                timeEl.textContent = formatRelativeTime(item.createdAt);

                top.appendChild(pill);
                top.appendChild(timeEl);

                const itemTitle = document.createElement("div");
                itemTitle.className = "et-notif-item-title";
                itemTitle.textContent = item.title;

                row.appendChild(top);
                row.appendChild(itemTitle);

                if (item.body) {
                    const itemBody = document.createElement("div");
                    itemBody.className = "et-notif-item-body";
                    itemBody.textContent = item.body;
                    row.appendChild(itemBody);
                }
                listEl.appendChild(row);
            });
        }

        popoverEl.appendChild(listEl);
    }

    function mountBellCenter() {
        const topbar = document.querySelector(".topbar");
        const authSlot = document.querySelector(".auth-topbar-slot");
        if (!topbar || !authSlot || document.getElementById("et-notif-bell-btn")) return;

        const rightGroup = document.createElement("div");
        rightGroup.className = "topbar-right-group";

        const bellWrap = document.createElement("div");
        bellWrap.className = "et-notif-bell-wrap";

        const bellBtn = document.createElement("button");
        bellBtn.type = "button";
        bellBtn.id = "et-notif-bell-btn";
        bellBtn.className = "icon-button et-notif-bell-btn";
        bellBtn.setAttribute("aria-label", "Notifications");

        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", "18");
        svg.setAttribute("height", "18");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        const p1 = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p1.setAttribute("d", "M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9");
        const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p2.setAttribute("d", "M13.73 21a2 2 0 0 1-3.46 0");
        svg.appendChild(p1);
        svg.appendChild(p2);

        bellBadgeEl = document.createElement("span");
        bellBadgeEl.className = "et-notif-badge hidden";

        bellBtn.appendChild(svg);
        bellBtn.appendChild(bellBadgeEl);

        popoverEl = document.createElement("div");
        popoverEl.className = "et-notif-popover hidden";

        bellBtn.addEventListener("click", function(e) {
            e.stopPropagation();
            popoverEl.classList.toggle("hidden");
            if (!popoverEl.classList.contains("hidden")) {
                renderPopoverContents();
            }
        });

        document.addEventListener("click", function(e) {
            if (popoverEl && !popoverEl.classList.contains("hidden") && !bellWrap.contains(e.target)) {
                popoverEl.classList.add("hidden");
            }
        });

        bellWrap.appendChild(bellBtn);
        bellWrap.appendChild(popoverEl);

        topbar.insertBefore(rightGroup, authSlot);
        rightGroup.appendChild(bellWrap);
        rightGroup.appendChild(authSlot);
        updateBellBadge();
    }

    function getLocalDateIso() {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    }

    function eventMatchesDate(originDate, dateStr, recurrence) {
        if (originDate === dateStr) return true;
        if (originDate > dateStr || !recurrence || recurrence === "none") return false;
        const p1 = originDate.split("-").map(Number);
        const p2 = dateStr.split("-").map(Number);
        if (p1.length !== 3 || p2.length !== 3) return false;
        const d1 = new Date(Date.UTC(p1[0], p1[1] - 1, p1[2]));
        const d2 = new Date(Date.UTC(p2[0], p2[1] - 1, p2[2]));
        if (recurrence === "daily") return true;
        if (recurrence === "weekly") return d1.getUTCDay() === d2.getUTCDay();
        if (recurrence === "monthly") return d1.getUTCDate() === d2.getUTCDate();
        return false;
    }

    function scanUpcomingAndDueReminders() {
        const now = new Date();
        const todayStr = getLocalDateIso();
        const currentMins = now.getHours() * 60 + now.getMinutes();

        ["easy_there_calendar_events", "easy_there_gcal_events"].forEach(function(key) {
            try {
                const raw = localStorage.getItem(key);
                const map = raw ? JSON.parse(raw) : {};
                Object.entries(map && typeof map === "object" ? map : {}).forEach(function([originKey, list]) {
                    if (!Array.isArray(list)) return;
                    list.forEach(function(ev) {
                        if (!ev || !eventMatchesDate(originKey, todayStr, ev.recurrence)) return;
                        if (typeof ev.startMinutes !== "number") return;
                        const delta = ev.startMinutes - currentMins;
                        if (delta >= 1 && delta <= 15) {
                            notify({
                                title: `Upcoming in ${delta}m: ${ev.title}`,
                                body: ev.time || "",
                                category: "event",
                                url: "/calendar",
                                tag: `evt_soon_${ev.id || ev.title}_${todayStr}`
                            });
                        } else if (delta >= -1 && delta <= 0) {
                            notify({
                                title: `Starting now: ${ev.title}`,
                                body: ev.time || "",
                                category: "event",
                                url: "/calendar",
                                tag: `evt_start_${ev.id || ev.title}_${todayStr}`
                            });
                        }
                    });
                });
            } catch (e) {}
        });

        try {
            const todos = JSON.parse(localStorage.getItem("easy_there_todos") || "[]");
            if (Array.isArray(todos)) {
                todos.forEach(function(t) {
                    if (!t || t.completed || !t.dueDate || t.dueDate > todayStr) return;
                    const label = t.dueDate < todayStr ? "Overdue To-Do" : "Due Today";
                    notify({
                        title: `${label}: ${t.text}`,
                        body: `Due ${t.dueDate}`,
                        category: "due",
                        url: "/",
                        tag: `todo_due_${t.id || t.text}_${todayStr}`
                    });
                });
            }
        } catch (e) {}

        try {
            const projects = JSON.parse(localStorage.getItem("easy_there_projects") || "[]");
            if (Array.isArray(projects)) {
                projects.filter(function(p) { return (p.status || "active") !== "archived"; }).forEach(function(p) {
                    const slug = p.slug || String(p.title || "project").toLowerCase().replace(/\s+/g, "-");
                    (Array.isArray(p.tasks) ? p.tasks : []).forEach(function(t) {
                        if (!t || t.completed || t.status === "done" || !t.dueDate || t.dueDate > todayStr) return;
                        const label = t.dueDate < todayStr ? "Overdue Task" : "Task Due Today";
                        notify({
                            title: `${label}: ${t.text}`,
                            body: `${p.title} • Due ${t.dueDate}`,
                            category: "due",
                            url: `/projects/${encodeURIComponent(slug)}`,
                            tag: `ptask_due_${t.id || t.text}_${todayStr}`
                        });
                    });
                });
            }
        } catch (e) {}

        try {
            const reminders = JSON.parse(localStorage.getItem("easy_there_reminders") || "[]");
            if (Array.isArray(reminders)) {
                const todayDow = now.getDay();
                const todayDom = now.getDate();
                reminders.forEach(function(rem) {
                    if (!rem || rem.enabled === false || rem.lastCompletedDate === todayStr) return;
                    const rType = rem.scheduleType || "daily";
                    let matches = false;
                    if (rType === "daily") matches = true;
                    else if (rType === "weekly") matches = Array.isArray(rem.daysOfWeek) && rem.daysOfWeek.map(Number).includes(todayDow);
                    else if (rType === "monthly") matches = Number(rem.dayOfMonth) === todayDom;
                    else if (rType === "dates") matches = Array.isArray(rem.dates) && rem.dates.includes(todayStr);
                    if (!matches) return;

                    if (rem.time && /^\d{1,2}:\d{2}$/.test(rem.time)) {
                        const tParts = rem.time.split(":").map(Number);
                        const remMins = tParts[0] * 60 + tParts[1];
                        const delta = remMins - currentMins;
                        if (delta <= 15 && delta >= -1) {
                            notify({
                                title: delta <= 0 ? `Task Reminder: ${rem.title}` : `Task in ${delta}m: ${rem.title}`,
                                body: rem.notes || `Scheduled for ${rem.time}`,
                                category: "due",
                                url: "/tasks",
                                tag: `rem_${rem.id || rem.title}_${todayStr}`
                            });
                        }
                    } else {
                        notify({
                            title: `Task Today: ${rem.title}`,
                            body: rem.notes || "Scheduled for today",
                            category: "due",
                            url: "/tasks",
                            tag: `rem_day_${rem.id || rem.title}_${todayStr}`
                        });
                    }
                });
            }
        } catch (e) {}
    }

    const agentSyncTimers = new Map();
    const agentSyncCooldown = new Map();

    function notifyAgentUpdate(subName) {
        const messages = {
            todos: { title: "To-Do", body: "Your to-do list is up to date.", url: "/" },
            projects: { title: "Projects", body: "Your projects have been updated.", url: "/projects" },
            events: { title: "Calendar", body: "Your calendar is up to date.", url: "/calendar" },
            notes: { title: "Notes", body: "Your notes have been updated.", url: "/notes" },
            reminders: { title: "Tasks", body: "Your reminders are up to date.", url: "/tasks" },
            timetable: { title: "Timetable", body: "Your schedule has been updated.", url: "/timetable" }
        };
        const info = messages[subName];
        if (!info) return;

        const existingTimer = agentSyncTimers.get(subName);
        if (existingTimer) clearTimeout(existingTimer);

        const timer = setTimeout(function() {
            agentSyncTimers.delete(subName);
            const lastShown = agentSyncCooldown.get(subName) || 0;
            if (Date.now() - lastShown < 10000) return;
            agentSyncCooldown.set(subName, Date.now());
            notify({
                title: info.title,
                body: info.body,
                category: "agent",
                url: info.url,
                tag: `agent_sync_${subName}`,
                silent: true,
                inAppOnly: true
            });
        }, 2500);

        agentSyncTimers.set(subName, timer);
    }

    window.EasyThereNotifications = {
        notify: notify,
        notifyAgentUpdate: notifyAgentUpdate,
        enablePushNotifications: enablePushNotifications,
        disablePushNotifications: disablePushNotifications,
        sendTestPush: sendTestPush,
        getPushState: getPushState,
        setSoundEnabled: function(val) {
            soundEnabled = Boolean(val);
            localStorage.setItem(NOTIF_SOUND_KEY, soundEnabled ? "true" : "false");
            renderPopoverContents();
            document.dispatchEvent(new CustomEvent("easythere:push-changed"));
        },
        getSoundEnabled: function() { return soundEnabled; }
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", mountBellCenter);
    } else {
        mountBellCenter();
    }

    setTimeout(scanUpcomingAndDueReminders, 2000);
    setInterval(scanUpcomingAndDueReminders, 30000);
})();
