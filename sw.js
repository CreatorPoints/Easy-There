const CACHE_NAME = "easy-there-v2";
const STATIC_ASSETS = [
    "/",
    "/projects",
    "/notes",
    "/calendar",
    "/ai",
    "/integrations",
    "/style.css",
    "/favicon.svg",
    "/firebase-app.js",
    "/ai-actions.js",
    "/command-palette.js",
    "/sidebar.js",
    "/todo.js",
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

self.addEventListener("fetch", function(event) {
    const req = event.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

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
