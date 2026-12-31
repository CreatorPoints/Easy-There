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
        if (path.includes("tasks")) return "Tasks";
        if (path.includes("timetable")) return "Timetable";
        if (path.includes("screentime")) return "Screen Time";
        if (path.includes("calendar")) return "Calendar";
        if (path.includes("integration")) return "Integrations";
        if (path.includes("project")) return "Projects";
        if (path.includes("notes")) return "Notes";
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

    function getNotes() {
        try {
            const raw = localStorage.getItem("easy_there_notes");
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function getMemoryText(m) {
        return typeof m === "string" ? m : String(m?.text || "");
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

    function safeLinkUrl(raw) {
        const s = String(raw || "").trim();
        if (s.startsWith("/")) return s;
        try {
            const u = new URL(s);
            if (u.protocol === "https:" || u.protocol === "http:") return u.toString();
        } catch (e) {}
        return "";
    }

    function appendInlineMarkdown(parent, text) {
        const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|\*[^*\n]+\*)/g;
        let lastIdx = 0;
        let match;
        while ((match = pattern.exec(text)) !== null) {
            if (match.index > lastIdx) {
                parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
            }
            const tok = match[0];
            if (tok.startsWith("`") && tok.endsWith("`")) {
                const code = document.createElement("code");
                code.className = "ai-md-code";
                code.textContent = tok.slice(1, -1);
                parent.appendChild(code);
            } else if (tok.startsWith("**") && tok.endsWith("**")) {
                const strong = document.createElement("strong");
                strong.textContent = tok.slice(2, -2);
                parent.appendChild(strong);
            } else if (tok.startsWith("[")) {
                const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
                const href = linkMatch ? safeLinkUrl(linkMatch[2]) : "";
                if (linkMatch && href) {
                    const a = document.createElement("a");
                    a.className = "ai-md-link";
                    a.href = href;
                    a.target = "_blank";
                    a.rel = "noopener noreferrer";
                    a.textContent = linkMatch[1];
                    parent.appendChild(a);
                } else {
                    parent.appendChild(document.createTextNode(tok));
                }
            } else if (tok.startsWith("*") && tok.endsWith("*")) {
                const em = document.createElement("em");
                em.textContent = tok.slice(1, -1);
                parent.appendChild(em);
            } else {
                parent.appendChild(document.createTextNode(tok));
            }
            lastIdx = pattern.lastIndex;
        }
        if (lastIdx < text.length) {
            parent.appendChild(document.createTextNode(text.slice(lastIdx)));
        }
    }

    function renderMarkdownInto(container, markdown) {
        container.textContent = "";
        const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
        let listEl = null;
        let listType = "";
        let inCode = false;
        let codeLines = [];

        const closeList = function() {
            listEl = null;
            listType = "";
        };

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            const trimmed = rawLine.trim();

            if (trimmed.startsWith("```")) {
                closeList();
                if (!inCode) {
                    inCode = true;
                    codeLines = [];
                } else {
                    const pre = document.createElement("pre");
                    pre.className = "ai-md-pre";
                    const code = document.createElement("code");
                    code.textContent = codeLines.join("\n");
                    pre.appendChild(code);
                    container.appendChild(pre);
                    inCode = false;
                    codeLines = [];
                }
                continue;
            }

            if (inCode) {
                codeLines.push(rawLine);
                continue;
            }

            if (!trimmed) {
                closeList();
                continue;
            }

            const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
            if (headingMatch) {
                closeList();
                const level = Math.min(4, Math.max(2, headingMatch[1].length));
                const h = document.createElement(`h${level}`);
                h.className = "ai-md-heading";
                appendInlineMarkdown(h, headingMatch[2]);
                container.appendChild(h);
                continue;
            }

            const taskMatch = rawLine.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
            if (taskMatch) {
                if (listType !== "task") {
                    listEl = document.createElement("ul");
                    listEl.className = "ai-md-list ai-md-task-list";
                    container.appendChild(listEl);
                    listType = "task";
                }
                const li = document.createElement("li");
                li.className = "ai-md-task-item";
                const box = document.createElement("span");
                box.className = `ai-md-check${taskMatch[1].toLowerCase() === "x" ? " checked" : ""}`;
                box.textContent = taskMatch[1].toLowerCase() === "x" ? "✓" : "";
                const span = document.createElement("span");
                appendInlineMarkdown(span, taskMatch[2]);
                li.appendChild(box);
                li.appendChild(span);
                listEl.appendChild(li);
                continue;
            }

            const ulMatch = rawLine.match(/^\s*[-*]\s+(.*)$/);
            if (ulMatch) {
                if (listType !== "ul") {
                    listEl = document.createElement("ul");
                    listEl.className = "ai-md-list";
                    container.appendChild(listEl);
                    listType = "ul";
                }
                const li = document.createElement("li");
                appendInlineMarkdown(li, ulMatch[1]);
                listEl.appendChild(li);
                continue;
            }

            const olMatch = rawLine.match(/^\s*\d+\.\s+(.*)$/);
            if (olMatch) {
                if (listType !== "ol") {
                    listEl = document.createElement("ol");
                    listEl.className = "ai-md-list";
                    container.appendChild(listEl);
                    listType = "ol";
                }
                const li = document.createElement("li");
                appendInlineMarkdown(li, olMatch[1]);
                listEl.appendChild(li);
                continue;
            }

            closeList();
            const p = document.createElement("p");
            p.className = "ai-md-p";
            appendInlineMarkdown(p, trimmed);
            container.appendChild(p);
        }

        if (inCode && codeLines.length > 0) {
            const pre = document.createElement("pre");
            pre.className = "ai-md-pre";
            const code = document.createElement("code");
            code.textContent = codeLines.join("\n");
            pre.appendChild(code);
            container.appendChild(pre);
        }
    }

    function showResponse(text, isError) {
        if (isError) {
            responseEl.textContent = text;
            responseEl.classList.add("ai-error-text");
        } else {
            responseEl.classList.remove("ai-error-text");
            renderMarkdownInto(responseEl, text);
        }
        card.classList.remove("hidden");
    }

    form.addEventListener("submit", async function(e) {
        e.preventDefault();
        const prompt = input.value.trim();
        if (!prompt) return;

        setLoading(true);

        try {
            const idToken = window.EasyThereFirebase && window.EasyThereFirebase.getIdToken
                ? await window.EasyThereFirebase.getIdToken()
                : null;
            if (!idToken) {
                showResponse("Please sign in with Google (top right) to use Easy There AI.", true);
                return;
            }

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
                notes: getNotes(),
                reminders: (function() { try { return JSON.parse(localStorage.getItem("easy_there_reminders") || "[]"); } catch (e) { return []; } })(),
                timetable: (function() { try { return JSON.parse(localStorage.getItem("easy_there_timetable") || "[]"); } catch (e) { return []; } })(),
                screentime: (function() { try { return JSON.parse(localStorage.getItem("easy_there_screentime") || "{}"); } catch (e) { return {}; } })(),
                history: conversationHistory.slice(-10),
                personality: getAiPersonality(),
                customPersonality: getAiCustomPersonality(),
                model: "openai/gpt-4o-mini",
                memories: getAiMemories().map(getMemoryText),
                githubData: getStoredGitHubData()
            };

            const res = await fetch("/api/ai", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${idToken}`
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
                            if (typeof evt.message === "string" && evt.message.trim().length > accumulatedText.trim().length) {
                                accumulatedText = evt.message;
                            }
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
                const exists = mems.some(function(m) { return getMemoryText(m).toLowerCase() === trimmed.toLowerCase(); });
                if (trimmed && !exists) {
                    mems.push({
                        id: `mem_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
                        text: trimmed
                    });
                    saveAiMemories(mems);
                }
            }

            if (data && data.forgetMemory && typeof data.forgetMemory === "string") {
                const mems = getAiMemories();
                const query = data.forgetMemory.trim().toLowerCase();
                const removedIds = [];
                const filtered = mems.filter(function(m) {
                    const keep = getMemoryText(m).trim().toLowerCase() !== query;
                    if (!keep && m && typeof m === "object" && m.id) removedIds.push(m.id);
                    return keep;
                });
                if (filtered.length !== mems.length) {
                    saveAiMemories(filtered);
                    if (window.EasyThereFirebase && window.EasyThereFirebase.deleteMemoryFromCloud) {
                        removedIds.forEach(function(id) {
                            window.EasyThereFirebase.deleteMemoryFromCloud(id);
                        });
                    }
                }
            }

            const actionsList = data && Array.isArray(data.actions)
                ? data.actions
                : (data && data.action ? [data.action] : []);

            let pendingDestructive = [];
            let actionBadges = [];
            if (actionsList.length > 0 && window.EasyThereAiActions) {
                if (window.EasyThereAiActions.partitionActions) {
                    const split = window.EasyThereAiActions.partitionActions(actionsList);
                    if (split.safe.length > 0) {
                        actionBadges = window.EasyThereAiActions.executeActions(split.safe) || [];
                    }
                    pendingDestructive = split.destructive;
                } else if (window.EasyThereAiActions.executeActions) {
                    actionBadges = window.EasyThereAiActions.executeActions(actionsList) || [];
                }
            }

            const responseMessage = accumulatedText || "Done.";
            showResponse(responseMessage, false);

            if (actionBadges.length > 0 && responseEl) {
                const badgeWrap = document.createElement("div");
                badgeWrap.style.cssText = "margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;";
                actionBadges.forEach(function(label) {
                    const pill = document.createElement("span");
                    pill.style.cssText = "font-size:0.74rem;padding:3px 8px;border-radius:999px;background:rgba(74,222,128,0.14);border:1px solid rgba(74,222,128,0.4);color:#4ade80;";
                    pill.textContent = label;
                    badgeWrap.appendChild(pill);
                });
                responseEl.appendChild(badgeWrap);
            }

            if (pendingDestructive.length > 0 && responseEl) {
                const confirmWrap = document.createElement("div");
                confirmWrap.className = "ai-confirm-box";

                const labelEl = document.createElement("div");
                labelEl.className = "ai-confirm-title";
                labelEl.textContent = `Confirm: ${pendingDestructive.map(function(p) { return p.summary; }).join("; ")}`;

                const btnsRow = document.createElement("div");
                btnsRow.className = "ai-confirm-actions";

                const allowBtn = document.createElement("button");
                allowBtn.type = "button";
                allowBtn.className = "primary-btn small-btn";
                allowBtn.textContent = "Confirm";
                allowBtn.addEventListener("click", function() {
                    const ran = window.EasyThereAiActions.executeActions(
                        pendingDestructive.map(function(p) { return p.action; }),
                        { allowDestructive: true }
                    );
                    confirmWrap.textContent = ran.length > 0 ? ran.join(" • ") : "Confirmed.";
                });

                const denyBtn = document.createElement("button");
                denyBtn.type = "button";
                denyBtn.className = "secondary-btn small-btn";
                denyBtn.textContent = "Dismiss";
                denyBtn.addEventListener("click", function() {
                    confirmWrap.remove();
                });

                btnsRow.appendChild(allowBtn);
                btnsRow.appendChild(denyBtn);
                confirmWrap.appendChild(labelEl);
                confirmWrap.appendChild(btnsRow);
                responseEl.appendChild(confirmWrap);
            }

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
