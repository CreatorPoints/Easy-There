const CACHE_NAME = "easy-there-v20";
const STATIC_ASSETS = [
    "/",
    "/tasks",
    "/timetable",
    "/screentime",
    "/projects",
    "/notes",
    "/calendar",
    "/ai",
    "/integrations",
    "/manifest.webmanifest",
    "/style.css",
    "/favicon.svg",
    "/favicon.png",
    "/favicon-512.png",
    "/firebase-app.js",
    "/ai-actions.js",
    "/command-palette.js",
    "/notifications.js",
    "/sidebar.js",
    "/todo.js",
    "/tasks.js",
    "/timetable.js",
    "/screentime.js",
    "/projects.js",
    "/project-workspace.js",
    "/notes.js",
    "/calendar.js",
    "/ai.js",
    "/ai-island.js",
    "/integrations.js",
    "/sw-register.js"
];

self.addEventListener("install", function(event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function(cache) {
            return cache.addAll(STATIC_ASSETS);
        }).catch(function() {})
    );
    self.skipWaiting();
});

self.addEventListener("activate", function(event) {
    event.waitUntil(
        caches.keys().then(function(keys) {
            return Promise.all(
                keys.filter(function(k) { return k !== CACHE_NAME; }).map(function(k) { return caches.delete(k); })
            );
        })
    );
    self.clients.claim();
});

self.addEventListener("push", function(event) {
    let payload = { title: "Easy There", body: "Workspace update", url: "/", tag: "et-push" };
    if (event.data) {
        try {
            const parsed = event.data.json();
            payload = { ...payload, ...parsed };
        } catch (e) {
            try {
                payload.body = event.data.text() || payload.body;
            } catch (err) {}
        }
    }

    const options = {
        body: payload.body || "",
        icon: "/favicon-512.png",
        badge: "/favicon.png",
        tag: payload.tag || "et-push",
        renotify: true,
        data: {
            url: payload.url || "/"
        }
    };

    event.waitUntil(
        self.registration.showNotification(payload.title || "Easy There", options)
    );
});

self.addEventListener("notificationclick", function(event) {
    event.notification.close();
    const targetUrl = (event.notification.data && event.notification.data.url) || "/";

    event.waitUntil(
        self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function(windowClients) {
            for (let i = 0; i < windowClients.length; i++) {
                const client = windowClients[i];
                if ("focus" in client) {
                    client.focus();
                    if ("navigate" in client) {
                        return client.navigate(targetUrl).catch(function() { return client; });
                    }
                    return client;
                }
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(targetUrl);
            }
            return null;
        })
    );
});

self.addEventListener("fetch", function(event) {
    const req = event.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/__/auth/")) return;

    event.respondWith(
        fetch(req).then(function(resp) {
            if (resp && resp.ok) {
                const clone = resp.clone();
                caches.open(CACHE_NAME).then(function(cache) {
                    cache.put(req, clone);
                }).catch(function() {});
            }
            return resp;
        }).catch(function() {
            return caches.match(req).then(function(cached) {
                if (cached) return cached;
                if (url.pathname.startsWith("/projects/")) {
                    return caches.match("/projects");
                }
                return new Response("Offline", { status: 503 });
            });
        })
    );
});
