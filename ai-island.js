(function() {
    const form = document.getElementById("ai-island-form");
    const input = document.getElementById("ai-island-input");
    const submitBtn = document.getElementById("ai-island-submit");
    const submitIcon = submitBtn ? submitBtn.querySelector(".ai-submit-icon") : null;
    const spinner = document.getElementById("ai-island-spinner");
    const card = document.getElementById("ai-island-card");
    const responseEl = document.getElementById("ai-island-response");
    const closeBtn = document.getElementById("ai-island-close");

    if (!form || !input || !card || !responseEl) return;

    let conversationHistory = [];

    function getTodayString() {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, "0");
        const d = String(now.getDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
    }

    function getCurrentTime() {
        const now = new Date();
        return now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    }

    function getCurrentDayOfWeek() {
        return new Date().toLocaleDateString("en-US", { weekday: "long" });
    }

    function getTimezone() {
        try {
            return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
        } catch (e) {
            return "UTC";
        }
    }

    function getCurrentPage() {
        const path = window.location.pathname.toLowerCase();
        if (path.includes("calendar")) return "Calendar";
        if (path.includes("conference")) return "Conference";
        if (path.includes("integration")) return "Integrations";
        if (path.includes("project")) return "Projects";
        return "To-Do";
    }

    function getSelectedDate() {
        if (window.EasyThereCalendar && window.EasyThereCalendar.getSelectedDate) {
            return window.EasyThereCalendar.getSelectedDate();
        }
        return null;
    }

    function getCalendarEvents() {
        try {
            const raw = localStorage.getItem("easy_there_calendar_events");
            return raw ? JSON.parse(raw) : {};
        } catch (e) {
            return {};
        }
    }

    function getGcalEvents() {
        if (window.EasyThereFirebase && window.EasyThereFirebase.getGoogleCalendarEvents) {
            const events = window.EasyThereFirebase.getGoogleCalendarEvents();
            if (events && Object.keys(events).length > 0) return events;
        }
        try {
            const raw = localStorage.getItem("easy_there_gcal_events");
            return raw ? JSON.parse(raw) : {};
        } catch (e) {
            return {};
        }
    }

    function getTodos() {
        try {
            const raw = localStorage.getItem("easy_there_todos");
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function getProjects() {
        try {
            const raw = localStorage.getItem("easy_there_projects");
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function getTranscripts() {
        try {
            const raw = localStorage.getItem("easy_there_transcripts");
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function setLoading(isLoading) {
        input.disabled = isLoading;
        if (submitBtn) submitBtn.disabled = isLoading;
        if (submitIcon) {
            if (isLoading) submitIcon.classList.add("hidden");
            else submitIcon.classList.remove("hidden");
        }
        if (spinner) {
            if (isLoading) spinner.classList.remove("hidden");
            else spinner.classList.add("hidden");
        }
    }

    function getAiPersonality() {
        return localStorage.getItem("easy_there_ai_personality") || "helpful";
    }

    function getAiCustomPersonality() {
        return localStorage.getItem("easy_there_ai_custom_instructions") || "";
    }

    function getAiMemories() {
        try {
            const raw = localStorage.getItem("easy_there_ai_memories");
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function getStoredGitHubData() {
        try {
            const raw = localStorage.getItem("easy_there_github_data");
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    function getStoredSlackData() {
        try {
            const raw = localStorage.getItem("easy_there_slack_data");
            if (raw) return JSON.parse(raw);
        } catch (e) {}
        return null;
    }

    function getStoredMailData() {
        if (localStorage.getItem("easy_there_mail_disconnected") === "true") {
            return null;
        }
        try {
            const raw = localStorage.getItem("easy_there_mail_data");
            if (raw) return JSON.parse(raw);
        } catch (e) {}
        return {
            token: "th_apk_live_3cN2XKOQW1PVXnF8r0FVyFaRUGn4dK10w4rq"
        };
    }

    function saveAiMemories(memories) {
        try {
            localStorage.setItem("easy_there_ai_memories", JSON.stringify(memories));
        } catch (e) {}
        if (window.EasyThereFirebase && window.EasyThereFirebase.syncAiSettingsToCloud) {
            window.EasyThereFirebase.syncAiSettingsToCloud({
                personality: getAiPersonality(),
                customPersonality: getAiCustomPersonality(),
                memories: memories
            });
        }
    }

    function showResponse(text, isError) {
        responseEl.textContent = text;
        if (isError) {
            responseEl.classList.add("ai-error-text");
        } else {
            responseEl.classList.remove("ai-error-text");
        }
        card.classList.remove("hidden");
    }

    form.addEventListener("submit", async function(e) {
        e.preventDefault();
        const prompt = input.value.trim();
        if (!prompt) return;

        setLoading(true);

        try {
            const slackData = getStoredSlackData();
            const payload = {
                prompt: prompt,
                currentDate: getTodayString(),
                currentTime: getCurrentTime(),
                currentDayOfWeek: getCurrentDayOfWeek(),
                timezone: getTimezone(),
                currentPage: getCurrentPage(),
                selectedDate: getSelectedDate(),
                calendarEvents: getCalendarEvents(),
                gcalEvents: getGcalEvents(),
                todos: getTodos(),
                projects: getProjects(),
                transcripts: getTranscripts(),
                history: conversationHistory.slice(-6),
                personality: getAiPersonality(),
                customPersonality: getAiCustomPersonality(),
                memories: getAiMemories(),
                githubData: getStoredGitHubData(),
                slackConnected: Boolean(slackData && slackData.token),
                slackData: slackData,
                mailData: getStoredMailData()
            };

            const res = await fetch("/api/ai", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                const errData = await res.json().catch(function() { return {}; });
                showResponse(errData.error || "An error occurred while contacting AI.", true);
                return;
            }

            let data = null;
            let accumulatedText = "";
            const contentType = res.headers.get("content-type") || "";

            if (contentType.includes("text/event-stream") && res.body && typeof res.body.getReader === "function") {
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let streamBuffer = "";

                const processStreamLine = function(rawLine) {
                    const line = rawLine.trim();
                    if (!line || !line.startsWith("data: ")) return null;
                    const jsonPayload = line.slice(6);
                    if (jsonPayload === "[DONE]") return null;
                    try {
                        const evt = JSON.parse(jsonPayload);
                        if (evt.error) {
                            showResponse(evt.error, true);
                            return "error";
                        } else if (evt.type === "token" && typeof evt.content === "string") {
                            accumulatedText += evt.content;
                            showResponse(accumulatedText, false);
                        } else if (evt.type === "done") {
                            data = evt;
                        }
                    } catch (parseErr) {}
                    return null;
                };

                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    streamBuffer += decoder.decode(value, { stream: true });
                    const lines = streamBuffer.split("\n");
                    streamBuffer = lines.pop() || "";

                    for (let i = 0; i < lines.length; i++) {
                        if (processStreamLine(lines[i]) === "error") {
                            return;
                        }
                    }
                }

                if (streamBuffer && processStreamLine(streamBuffer) === "error") {
                    return;
                }
            } else {
                const jsonData = await res.json();
                if (jsonData.error) {
                    showResponse(jsonData.error, true);
                    return;
                }
                accumulatedText = jsonData.message || "Done.";
                data = jsonData;
            }

            if (data && data.newMemory && typeof data.newMemory === "string") {
                const mems = getAiMemories();
                const trimmed = data.newMemory.trim();
                if (trimmed && !mems.includes(trimmed)) {
                    mems.push(trimmed);
                    saveAiMemories(mems);
                }
            }

            if (data && data.forgetMemory && typeof data.forgetMemory === "string") {
                const mems = getAiMemories();
                const query = data.forgetMemory.trim().toLowerCase();
                const filtered = mems.filter(function(m) {
                    return !m.toLowerCase().includes(query);
                });
                if (filtered.length !== mems.length) {
                    saveAiMemories(filtered);
                }
            }

            if (data && data.action && typeof data.action === "object") {
                if (data.action.type === "create_event" && data.action.date && data.action.title) {
                    const events = getCalendarEvents();
                    if (!events[data.action.date]) {
                        events[data.action.date] = [];
                    }
                    events[data.action.date].push({
                        title: data.action.title,
                        time: data.action.time || "All Day",
                        startMinutes: data.action.startMinutes !== undefined ? data.action.startMinutes : null,
                        endMinutes: data.action.endMinutes !== undefined ? data.action.endMinutes : null,
                        source: "manual"
                    });
                    try {
                        localStorage.setItem("easy_there_calendar_events", JSON.stringify(events));
                    } catch (err) {}
                    if (window.EasyThereFirebase && window.EasyThereFirebase.syncEventsToCloud) {
                        window.EasyThereFirebase.syncEventsToCloud(events);
                    }
                    if (window.EasyThereCalendar && window.EasyThereCalendar.reload) {
                        window.EasyThereCalendar.reload();
                    }
                } else if (data.action.type === "create_todo" && data.action.text) {
                    const todos = getTodos();
                    todos.push({
                        text: data.action.text,
                        completed: false
                    });
                    try {
                        localStorage.setItem("easy_there_todos", JSON.stringify(todos));
                    } catch (err) {}
                    if (window.EasyThereFirebase && window.EasyThereFirebase.syncTodosToCloud) {
                        window.EasyThereFirebase.syncTodosToCloud(todos);
                    }
                    if (window.EasyThereTodo && window.EasyThereTodo.reload) {
                        window.EasyThereTodo.reload();
                    }
                } else if (data.action.type === "create_project" && data.action.title) {
                    const projects = getProjects();
                    const newProj = {
                        id: `proj_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
                        title: data.action.title.trim(),
                        description: (data.action.description || "").trim(),
                        color: "default",
                        createdAt: new Date().toISOString(),
                        tasks: []
                    };
                    projects.unshift(newProj);
                    try {
                        localStorage.setItem("easy_there_projects", JSON.stringify(projects));
                    } catch (err) {}
                    if (window.EasyThereFirebase && window.EasyThereFirebase.syncProjectsToCloud) {
                        window.EasyThereFirebase.syncProjectsToCloud(projects);
                    }
                    if (window.EasyThereProjects && window.EasyThereProjects.reload) {
                        window.EasyThereProjects.reload();
                    }
                } else if (data.action.type === "slack_message" && data.action.text) {
                    if (slackData && slackData.token && slackData.channelId) {
                        try {
                            await fetch("/api/slack", {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({
                                    action: "send_message",
                                    token: slackData.token,
                                    channelId: slackData.channelId,
                                    text: data.action.text
                                })
                            });
                        } catch (err) {}
                    }
                }
            }

            const responseMessage = accumulatedText || "Done.";
            showResponse(responseMessage, false);

            conversationHistory.push({ role: "user", content: prompt });
            conversationHistory.push({ role: "assistant", content: responseMessage });
            if (conversationHistory.length > 10) {
                conversationHistory = conversationHistory.slice(-10);
            }

            input.value = "";
        } catch (err) {
            showResponse("Unable to connect to AI service.", true);
        } finally {
            setLoading(false);
        }
    });

    if (closeBtn) {
        closeBtn.addEventListener("click", function() {
            card.classList.add("hidden");
        });
    }

    document.addEventListener("keydown", function(e) {
        if (e.key === "Escape" && !card.classList.contains("hidden")) {
            card.classList.add("hidden");
        }
    });
})();
