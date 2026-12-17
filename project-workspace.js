(function() {
    const STATUS_OPTIONS = [
        { value: "planning", label: "Planning" },
        { value: "active", label: "Active" },
        { value: "paused", label: "Paused" },
        { value: "completed", label: "Completed" },
        { value: "archived", label: "Archived" }
    ];

    const PRIORITY_OPTIONS = [
        { value: "low", label: "Low" },
        { value: "medium", label: "Medium" },
        { value: "high", label: "High" }
    ];

    const TASK_STAGES = [
        { value: "todo", label: "To Do" },
        { value: "in_progress", label: "In Progress" },
        { value: "done", label: "Done" }
    ];

    const COLOR_OPTIONS = ["default", "blue", "green", "purple", "coral"];

    function sanitizeSafeUrl(urlStr) {
        const s = String(urlStr || "").trim();
        if (!s) return "";
        try {
            const parsed = new URL(s);
            if (parsed.protocol === "http:" || parsed.protocol === "https:") {
                return parsed.toString();
            }
        } catch (e) {}
        return "";
    }

    function normalizeTask(task) {
        const raw = task && typeof task === "object" ? task : {};
        let status = raw.status;
        if (!["todo", "in_progress", "done"].includes(status)) {
            status = raw.completed ? "done" : "todo";
        }
        return {
            id: raw.id || `task_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            text: String(raw.text || "").trim(),
            status: status,
            completed: status === "done",
            priority: ["low", "medium", "high"].includes(raw.priority) ? raw.priority : "medium",
            dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.dueDate || "")) ? String(raw.dueDate) : "",
            notes: typeof raw.notes === "string" ? raw.notes : "",
            url: sanitizeSafeUrl(raw.url || "")
        };
    }

    function normalizeProject(project) {
        if (!project || typeof project !== "object") return project;
        if (!["planning", "active", "paused", "completed", "archived"].includes(project.status)) {
            project.status = "active";
        }
        if (!["low", "medium", "high"].includes(project.priority)) {
            project.priority = "medium";
        }
        if (!Array.isArray(project.tags)) {
            project.tags = [];
        }
        if (!Array.isArray(project.slugHistory)) {
            project.slugHistory = [];
        }
        if (!project.links || typeof project.links !== "object") {
            project.links = { repoUrl: "", liveUrl: "", docsUrl: "" };
        } else {
            project.links = {
                repoUrl: sanitizeSafeUrl(project.links.repoUrl || ""),
                liveUrl: sanitizeSafeUrl(project.links.liveUrl || ""),
                docsUrl: sanitizeSafeUrl(project.links.docsUrl || "")
            };
        }
        if (typeof project.notes !== "string") {
            project.notes = "";
        }
        project.tasks = Array.isArray(project.tasks) ? project.tasks.map(normalizeTask) : [];
        return project;
    }

    function getDeadlineMeta(dateStr) {
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
        const parts = dateStr.split("-");
        const target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
        const formatted = target.toLocaleDateString("en-US", { month: "short", day: "numeric" });
        if (diffDays < 0) {
            return { text: `${formatted} (${Math.abs(diffDays)}d overdue)`, state: "overdue" };
        }
        if (diffDays === 0) {
            return { text: `${formatted} (Today)`, state: "today" };
        }
        if (diffDays <= 3) {
            return { text: `${formatted} (${diffDays}d left)`, state: "soon" };
        }
        return { text: formatted, state: "normal" };
    }

    function renderMarkdownSafe(md) {
        const raw = String(md || "");
        if (!raw.trim()) {
            return '<p class="pw-notes-empty">No project notes yet. Switch to Write or Split mode to start documenting specs, architecture, and links.</p>';
        }
        let processed = raw;
        const mathPlaceholders = [];
        if (window.katex && typeof window.katex.renderToString === "function") {
            processed = processed.replace(/\$\$([\s\S]+?)\$\$/g, function(_, expr) {
                const idx = mathPlaceholders.length;
                try {
                    mathPlaceholders.push(window.katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false }));
                } catch (e) {
                    mathPlaceholders.push(expr);
                }
                return `%%KATEX_${idx}%%`;
            });
            processed = processed.replace(/\$([^\s$][^$\n]*?)\$/g, function(_, expr) {
                const idx = mathPlaceholders.length;
                try {
                    mathPlaceholders.push(window.katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false }));
                } catch (e) {
                    mathPlaceholders.push(expr);
                }
                return `%%KATEX_${idx}%%`;
            });
        }
        let html = processed;
        if (window.marked && typeof window.marked.parse === "function") {
            html = window.marked.parse(processed, { breaks: true, gfm: true });
        } else {
            html = `<pre>${processed.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;
        }
        mathPlaceholders.forEach(function(rendered, idx) {
            html = html.replace(`%%KATEX_${idx}%%`, rendered);
        });
        const tpl = document.createElement("template");
        tpl.innerHTML = html;
        tpl.content.querySelectorAll("script, iframe, object, embed, style").forEach(function(el) {
            el.remove();
        });
        tpl.content.querySelectorAll("*").forEach(function(el) {
            Array.from(el.attributes).forEach(function(attr) {
                const name = attr.name.toLowerCase();
                const val = attr.value.trim().toLowerCase();
                if (name.startsWith("on")) {
                    el.removeAttribute(attr.name);
                } else if (name === "href" || name === "src") {
                    const allowed = val.startsWith("https://") || val.startsWith("http://") || val.startsWith("/") || val.startsWith("#");
                    if (!allowed) el.removeAttribute(attr.name);
                }
            });
            if (el.tagName === "A") {
                el.setAttribute("target", "_blank");
                el.setAttribute("rel", "noopener noreferrer");
            }
        });
        return tpl.innerHTML;
    }

    function getUiPref(key, fallback) {
        try {
            return localStorage.getItem(key) || fallback;
        } catch (e) {
            return fallback;
        }
    }

    function setUiPref(key, val) {
        try {
            localStorage.setItem(key, val);
        } catch (e) {}
    }

    function buildSelect(options, currentVal, ariaLabel, className) {
        const select = document.createElement("select");
        select.className = className;
        select.setAttribute("aria-label", ariaLabel);
        options.forEach(function(opt) {
            const o = document.createElement("option");
            o.value = opt.value;
            o.textContent = opt.label;
            if (opt.value === currentVal) o.selected = true;
            select.appendChild(o);
        });
        return select;
    }

    function insertMarkdownSnippet(textarea, prefix, suffix) {
        const start = textarea.selectionStart || 0;
        const end = textarea.selectionEnd || 0;
        const val = textarea.value;
        const selected = val.slice(start, end);
        const replacement = `${prefix}${selected}${suffix}`;
        textarea.value = val.slice(0, start) + replacement + val.slice(end);
        const cursor = start + prefix.length + selected.length;
        textarea.focus();
        textarea.setSelectionRange(cursor, cursor);
        textarea.dispatchEvent(new Event("input"));
    }

    function renderDetail(ctx) {
        const {
            detailViewEl,
            projects,
            slug,
            getProjectSlug,
            createUniqueSlug,
            saveProjects,
            navigateTo,
            bindSpaLink,
            buildProgressSection,
            updateProgressUI,
            escapeHtml,
            onRemoveProject,
            render
        } = ctx;

        const prevNotesEl = document.getElementById("pw-notes-textarea");
        const preserveNotesDraft = prevNotesEl && document.activeElement === prevNotesEl ? prevNotesEl.value : null;

        detailViewEl.classList.remove("hidden");
        detailViewEl.innerHTML = "";

        const project = projects.find(function(p) {
            if (getProjectSlug(p).toLowerCase() === slug) return true;
            return Array.isArray(p.slugHistory) && p.slugHistory.some(function(s) {
                return String(s).toLowerCase() === slug;
            });
        });

        const topBar = document.createElement("div");
        topBar.className = "project-detail-topbar";

        const backLink = document.createElement("a");
        backLink.href = "/projects";
        backLink.className = "project-back-link";
        backLink.innerHTML = `
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
            </svg>
            <span>All Projects</span>
        `;
        bindSpaLink(backLink, "/projects");
        topBar.appendChild(backLink);

        if (!project) {
            document.title = "Project Not Found - Easy There";
            detailViewEl.appendChild(topBar);
            const notFound = document.createElement("div");
            notFound.className = "projects-empty";
            notFound.innerHTML = `
                <div class="projects-empty-title">Project not found</div>
                <div class="projects-empty-subtitle">No project exists at /projects/${escapeHtml(slug)}.</div>
            `;
            detailViewEl.appendChild(notFound);
            return;
        }

        normalizeProject(project);
        document.title = `${project.title} - Easy There`;

        const topActions = document.createElement("div");
        topActions.className = "pw-topbar-actions";

        const archiveBtn = document.createElement("button");
        archiveBtn.type = "button";
        archiveBtn.className = "secondary-btn small-btn";
        archiveBtn.textContent = project.status === "archived" ? "Unarchive" : "Archive";
        archiveBtn.addEventListener("click", function() {
            project.status = project.status === "archived" ? "active" : "archived";
            saveProjects();
            render();
        });

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "secondary-btn small-btn";
        deleteBtn.textContent = "Delete Project";
        deleteBtn.addEventListener("click", function() {
            onRemoveProject(project.id);
            saveProjects();
            navigateTo("/projects");
        });

        topActions.appendChild(archiveBtn);
        topActions.appendChild(deleteBtn);
        topBar.appendChild(topActions);
        detailViewEl.appendChild(topBar);

        const detailCard = document.createElement("div");
        detailCard.className = `project-detail-card color-${project.color || "default"}`;

        const titleHeader = document.createElement("div");
        titleHeader.className = "pw-header";

        const pip = document.createElement("span");
        pip.className = `project-badge-pip pw-header-pip pip-${project.color || "default"}`;

        const titleInput = document.createElement("input");
        titleInput.type = "text";
        titleInput.className = "pw-title-input";
        titleInput.value = project.title;
        titleInput.setAttribute("aria-label", "Project title");
        titleInput.addEventListener("change", function() {
            const nextTitle = titleInput.value.trim();
            if (!nextTitle) {
                titleInput.value = project.title;
                return;
            }
            if (nextTitle !== project.title) {
                const prevSlug = getProjectSlug(project);
                project.title = nextTitle;
                const others = projects.filter(function(p) { return p.id !== project.id; });
                const nextSlug = createUniqueSlug(nextTitle, others);
                if (prevSlug && prevSlug !== nextSlug && !project.slugHistory.includes(prevSlug)) {
                    project.slugHistory.push(prevSlug);
                }
                project.slug = nextSlug;
                saveProjects();
                document.title = `${nextTitle} - Easy There`;
                if (window.location.pathname !== `/projects/${nextSlug}`) {
                    window.history.replaceState({}, "", `/projects/${encodeURIComponent(nextSlug)}`);
                }
            }
        });

        titleHeader.appendChild(pip);
        titleHeader.appendChild(titleInput);
        detailCard.appendChild(titleHeader);

        const descInput = document.createElement("textarea");
        descInput.className = "pw-desc-input";
        descInput.rows = 2;
        descInput.value = project.description || "";
        descInput.setAttribute("aria-label", "Project description");
        descInput.addEventListener("change", function() {
            project.description = descInput.value.trim();
            saveProjects();
        });
        detailCard.appendChild(descInput);

        const propsGrid = document.createElement("div");
        propsGrid.className = "pw-properties-grid";

        const statusProp = document.createElement("div");
        statusProp.className = "pw-prop-item";
        const statusLabel = document.createElement("span");
        statusLabel.className = "pw-prop-label";
        statusLabel.textContent = "Status";
        const statusSelect = buildSelect(STATUS_OPTIONS, project.status, "Project status", "pw-select");
        statusSelect.addEventListener("change", function() {
            project.status = statusSelect.value;
            saveProjects();
        });
        statusProp.appendChild(statusLabel);
        statusProp.appendChild(statusSelect);
        propsGrid.appendChild(statusProp);

        const prioProp = document.createElement("div");
        prioProp.className = "pw-prop-item";
        const prioLabel = document.createElement("span");
        prioLabel.className = "pw-prop-label";
        prioLabel.textContent = "Priority";
        const prioSelect = buildSelect(PRIORITY_OPTIONS, project.priority, "Project priority", "pw-select");
        prioSelect.addEventListener("change", function() {
            project.priority = prioSelect.value;
            saveProjects();
        });
        prioProp.appendChild(prioLabel);
        prioProp.appendChild(prioSelect);
        propsGrid.appendChild(prioProp);

        const deadlineProp = document.createElement("div");
        deadlineProp.className = "pw-prop-item";
        const deadlineLabel = document.createElement("span");
        deadlineLabel.className = "pw-prop-label";
        deadlineLabel.textContent = "Deadline";
        const deadlineWrap = document.createElement("div");
        deadlineWrap.className = "pw-deadline-wrap";
        const deadlineInput = document.createElement("input");
        deadlineInput.type = "date";
        deadlineInput.className = "pw-date-input";
        deadlineInput.value = project.dueDate || "";
        deadlineInput.setAttribute("aria-label", "Project target deadline");
        const deadlinePill = document.createElement("span");
        deadlinePill.className = "pw-deadline-pill";

        function syncDeadlinePill() {
            const meta = getDeadlineMeta(project.dueDate);
            if (!meta) {
                deadlinePill.classList.add("hidden");
                deadlinePill.textContent = "";
            } else {
                deadlinePill.classList.remove("hidden");
                deadlinePill.className = `pw-deadline-pill state-${meta.state}`;
                deadlinePill.textContent = meta.text;
            }
        }
        syncDeadlinePill();

        deadlineInput.addEventListener("change", function() {
            project.dueDate = deadlineInput.value;
            syncDeadlinePill();
            saveProjects();
        });
        deadlineWrap.appendChild(deadlineInput);
        deadlineWrap.appendChild(deadlinePill);
        deadlineProp.appendChild(deadlineLabel);
        deadlineProp.appendChild(deadlineWrap);
        propsGrid.appendChild(deadlineProp);

        const colorProp = document.createElement("div");
        colorProp.className = "pw-prop-item";
        const colorLabel = document.createElement("span");
        colorLabel.className = "pw-prop-label";
        colorLabel.textContent = "Accent";
        const colorRow = document.createElement("div");
        colorRow.className = "pw-color-row";
        COLOR_OPTIONS.forEach(function(col) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `pw-color-btn pip-${col}${project.color === col ? " active" : ""}`;
            btn.setAttribute("aria-label", `Accent color ${col}`);
            btn.addEventListener("click", function() {
                project.color = col;
                saveProjects();
                render();
            });
            colorRow.appendChild(btn);
        });
        colorProp.appendChild(colorLabel);
        colorProp.appendChild(colorRow);
        propsGrid.appendChild(colorProp);

        const tagsProp = document.createElement("div");
        tagsProp.className = "pw-prop-item pw-prop-tags";
        const tagsLabel = document.createElement("span");
        tagsLabel.className = "pw-prop-label";
        tagsLabel.textContent = "Tags";
        const tagsBody = document.createElement("div");
        tagsBody.className = "pw-tags-wrap";

        project.tags.forEach(function(tag) {
            const chip = document.createElement("span");
            chip.className = "pw-tag-chip";
            const chipText = document.createElement("span");
            chipText.textContent = tag;
            const rmBtn = document.createElement("button");
            rmBtn.type = "button";
            rmBtn.className = "pw-tag-rm";
            rmBtn.textContent = "×";
            rmBtn.setAttribute("aria-label", `Remove tag ${tag}`);
            rmBtn.addEventListener("click", function() {
                project.tags = project.tags.filter(function(t) { return t !== tag; });
                saveProjects();
                render();
            });
            chip.appendChild(chipText);
            chip.appendChild(rmBtn);
            tagsBody.appendChild(chip);
        });

        const tagForm = document.createElement("form");
        tagForm.className = "pw-tag-form";
        const tagInput = document.createElement("input");
        tagInput.type = "text";
        tagInput.className = "pw-tag-input";
        tagInput.autocomplete = "off";
        tagInput.setAttribute("aria-label", "Add tag");
        const tagBtn = document.createElement("button");
        tagBtn.type = "submit";
        tagBtn.className = "pw-tag-add-btn";
        tagBtn.textContent = "+ Tag";
        tagForm.appendChild(tagInput);
        tagForm.appendChild(tagBtn);
        tagForm.addEventListener("submit", function(e) {
            e.preventDefault();
            const val = tagInput.value.trim().slice(0, 32);
            if (!val) return;
            if (!project.tags.includes(val)) {
                project.tags.push(val);
                saveProjects();
            }
            tagInput.value = "";
            render();
        });
        tagsBody.appendChild(tagForm);
        tagsProp.appendChild(tagsLabel);
        tagsProp.appendChild(tagsBody);
        propsGrid.appendChild(tagsProp);

        const linksProp = document.createElement("div");
        linksProp.className = "pw-prop-item pw-prop-tags";
        const linksLabel = document.createElement("span");
        linksLabel.className = "pw-prop-label";
        linksLabel.textContent = "Links";
        const linksGrid = document.createElement("div");
        linksGrid.className = "pw-links-grid";
        [
            { key: "repoUrl", label: "Repository URL" },
            { key: "liveUrl", label: "Live URL" },
            { key: "docsUrl", label: "Docs URL" }
        ].forEach(function(item) {
            const row = document.createElement("div");
            row.className = "pw-link-field-row";
            const lbl = document.createElement("span");
            lbl.className = "pw-link-field-label";
            lbl.textContent = item.label;
            const inp = document.createElement("input");
            inp.type = "url";
            inp.className = "pw-link-input";
            inp.value = project.links[item.key] || "";
            inp.setAttribute("aria-label", item.label);
            const openAnchor = document.createElement("a");
            openAnchor.className = "pw-link-open-btn";
            openAnchor.target = "_blank";
            openAnchor.rel = "noopener noreferrer";
            openAnchor.textContent = "Open";
            function syncAnchor() {
                const safe = sanitizeSafeUrl(project.links[item.key]);
                if (safe) {
                    openAnchor.href = safe;
                    openAnchor.classList.remove("hidden");
                } else {
                    openAnchor.removeAttribute("href");
                    openAnchor.classList.add("hidden");
                }
            }
            syncAnchor();
            inp.addEventListener("change", function() {
                const safe = sanitizeSafeUrl(inp.value);
                project.links[item.key] = safe;
                inp.value = safe;
                syncAnchor();
                saveProjects();
            });
            row.appendChild(lbl);
            row.appendChild(inp);
            row.appendChild(openAnchor);
            linksGrid.appendChild(row);
        });
        linksProp.appendChild(linksLabel);
        linksProp.appendChild(linksGrid);
        propsGrid.appendChild(linksProp);

        detailCard.appendChild(propsGrid);
        detailCard.appendChild(document.createElement("hr"));
        detailCard.appendChild(buildProgressSection(project));

        const tasksSection = document.createElement("section");
        tasksSection.className = "pw-section";

        const taskViewPrefKey = `easy_there_pw_task_view_${project.id}`;
        let taskViewMode = getUiPref(taskViewPrefKey, "list");

        const tasksHeader = document.createElement("div");
        tasksHeader.className = "pw-section-header";
        const tasksTitle = document.createElement("h2");
        tasksTitle.className = "pw-section-title";
        tasksTitle.textContent = "Tasks & Deadlines";

        const viewToggle = document.createElement("div");
        viewToggle.className = "pw-segmented";
        ["list", "board"].forEach(function(mode) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `pw-seg-btn${taskViewMode === mode ? " active" : ""}`;
            btn.textContent = mode === "list" ? "List" : "Board";
            btn.addEventListener("click", function() {
                taskViewMode = mode;
                setUiPref(taskViewPrefKey, mode);
                render();
            });
            viewToggle.appendChild(btn);
        });

        tasksHeader.appendChild(tasksTitle);
        tasksHeader.appendChild(viewToggle);
        tasksSection.appendChild(tasksHeader);

        const addTaskForm = document.createElement("form");
        addTaskForm.className = "pw-task-add-form";

        const newTaskInput = document.createElement("input");
        newTaskInput.type = "text";
        newTaskInput.className = "project-task-input";
        newTaskInput.required = true;
        newTaskInput.autocomplete = "off";
        newTaskInput.setAttribute("aria-label", "New task");

        const newTaskPrio = buildSelect(PRIORITY_OPTIONS, "medium", "New task priority", "pw-select pw-select-compact");
        const newTaskDue = document.createElement("input");
        newTaskDue.type = "date";
        newTaskDue.className = "pw-date-input pw-date-compact";
        newTaskDue.setAttribute("aria-label", "New task deadline");

        const newTaskBtn = document.createElement("button");
        newTaskBtn.type = "submit";
        newTaskBtn.className = "project-task-add-btn";
        newTaskBtn.textContent = "+ Add Task";

        addTaskForm.appendChild(newTaskInput);
        addTaskForm.appendChild(newTaskPrio);
        addTaskForm.appendChild(newTaskDue);
        addTaskForm.appendChild(newTaskBtn);

        addTaskForm.addEventListener("submit", function(e) {
            e.preventDefault();
            const text = newTaskInput.value.trim();
            if (!text) return;
            project.tasks.push({
                id: `task_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
                text: text,
                status: "todo",
                completed: false,
                priority: newTaskPrio.value,
                dueDate: newTaskDue.value
            });
            saveProjects();
            render();
        });
        tasksSection.appendChild(addTaskForm);

        function updateTaskState(task, nextStatus) {
            task.status = nextStatus;
            task.completed = nextStatus === "done";
            saveProjects();
            updateProgressUI(detailCard, project);
        }

        function createTaskMetaControls(task, onVisualUpdate) {
            const metaRow = document.createElement("div");
            metaRow.className = "pw-task-meta";

            const stageSel = buildSelect(TASK_STAGES, task.status, "Task status", "pw-mini-select");
            stageSel.addEventListener("change", function() {
                updateTaskState(task, stageSel.value);
                if (onVisualUpdate) onVisualUpdate();
            });

            const prioSel = buildSelect(PRIORITY_OPTIONS, task.priority, "Task priority", `pw-mini-select prio-${task.priority}`);
            prioSel.addEventListener("change", function() {
                task.priority = prioSel.value;
                prioSel.className = `pw-mini-select prio-${task.priority}`;
                saveProjects();
            });

            const dueEl = document.createElement("input");
            dueEl.type = "date";
            dueEl.className = "pw-mini-date";
            dueEl.value = task.dueDate || "";
            dueEl.setAttribute("aria-label", "Task deadline");
            dueEl.addEventListener("change", function() {
                task.dueDate = dueEl.value;
                saveProjects();
                render();
            });

            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "project-task-delete-btn";
            delBtn.setAttribute("aria-label", "Delete task");
            delBtn.innerHTML = `
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
            `;
            delBtn.addEventListener("click", function() {
                project.tasks = project.tasks.filter(function(t) { return t.id !== task.id; });
                saveProjects();
                render();
            });

            metaRow.appendChild(stageSel);
            metaRow.appendChild(prioSel);
            metaRow.appendChild(dueEl);
            metaRow.appendChild(delBtn);
            return metaRow;
        }

        if (taskViewMode === "board") {
            const board = document.createElement("div");
            board.className = "pw-kanban-board";

            TASK_STAGES.forEach(function(col) {
                const colEl = document.createElement("div");
                colEl.className = "pw-kanban-col";

                const colTasks = project.tasks.filter(function(t) { return t.status === col.value; });

                const colHead = document.createElement("div");
                colHead.className = "pw-kanban-col-head";
                const colName = document.createElement("span");
                colName.textContent = col.label;
                const colCount = document.createElement("span");
                colCount.className = "pw-kanban-count";
                colCount.textContent = String(colTasks.length);
                colHead.appendChild(colName);
                colHead.appendChild(colCount);
                colEl.appendChild(colHead);

                const colBody = document.createElement("div");
                colBody.className = "pw-kanban-col-body";
                colBody.addEventListener("dragover", function(e) {
                    e.preventDefault();
                    colEl.classList.add("drag-over");
                });
                colBody.addEventListener("dragleave", function() {
                    colEl.classList.remove("drag-over");
                });
                colBody.addEventListener("drop", function(e) {
                    e.preventDefault();
                    colEl.classList.remove("drag-over");
                    const taskId = e.dataTransfer ? e.dataTransfer.getData("text/plain") : "";
                    const dragged = project.tasks.find(function(t) { return t.id === taskId; });
                    if (dragged && dragged.status !== col.value) {
                        updateTaskState(dragged, col.value);
                        render();
                    }
                });

                colTasks.forEach(function(task) {
                    const cardEl = document.createElement("div");
                    cardEl.className = "pw-kanban-card";
                    cardEl.draggable = true;
                    cardEl.addEventListener("dragstart", function(e) {
                        if (e.dataTransfer) {
                            e.dataTransfer.setData("text/plain", task.id);
                        }
                    });

                    const titleSpan = document.createElement("div");
                    titleSpan.className = `pw-kanban-card-title${task.completed ? " completed" : ""}`;
                    titleSpan.textContent = task.text;
                    cardEl.appendChild(titleSpan);

                    const dueMeta = getDeadlineMeta(task.dueDate);
                    if (dueMeta) {
                        const badge = document.createElement("span");
                        badge.className = `pw-deadline-pill state-${dueMeta.state}`;
                        badge.textContent = dueMeta.text;
                        cardEl.appendChild(badge);
                    }

                    cardEl.appendChild(createTaskMetaControls(task, render));
                    colBody.appendChild(cardEl);
                });

                colEl.appendChild(colBody);
                board.appendChild(colEl);
            });

            tasksSection.appendChild(board);
        } else {
            const listEl = document.createElement("div");
            listEl.className = "project-task-list";

            if (project.tasks.length === 0) {
                const empty = document.createElement("div");
                empty.className = "pw-tasks-empty";
                empty.textContent = "No tasks yet. Add one above with a priority and deadline.";
                listEl.appendChild(empty);
            }

            project.tasks.forEach(function(task) {
                const row = document.createElement("div");
                row.className = `project-task-item pw-task-row${task.completed ? " completed" : ""}`;

                const left = document.createElement("div");
                left.className = "pw-task-left";

                const cb = document.createElement("input");
                cb.type = "checkbox";
                cb.checked = Boolean(task.completed);
                cb.setAttribute("aria-label", "Mark task as completed");
                cb.addEventListener("change", function() {
                    updateTaskState(task, cb.checked ? "done" : "todo");
                    render();
                });

                const textEl = document.createElement("span");
                textEl.className = "project-task-text";
                textEl.textContent = task.text;

                const dueMeta = getDeadlineMeta(task.dueDate);
                left.appendChild(cb);
                left.appendChild(textEl);
                if (dueMeta) {
                    const badge = document.createElement("span");
                    badge.className = `pw-deadline-pill state-${dueMeta.state}`;
                    badge.textContent = dueMeta.text;
                    left.appendChild(badge);
                }
                if (task.url) {
                    const tUrl = document.createElement("a");
                    tUrl.href = task.url;
                    tUrl.target = "_blank";
                    tUrl.rel = "noopener noreferrer";
                    tUrl.className = "pw-task-url-pill";
                    tUrl.textContent = "Link";
                    left.appendChild(tUrl);
                }

                const taskMain = document.createElement("div");
                taskMain.className = "pw-task-row-main";
                taskMain.appendChild(left);
                taskMain.appendChild(createTaskMetaControls(task, render));
                row.appendChild(taskMain);

                const detailsToggle = document.createElement("button");
                detailsToggle.type = "button";
                detailsToggle.className = "pw-task-notes-toggle";
                detailsToggle.textContent = task.notes || task.url ? "Edit notes/link" : "+ notes/link";

                const taskExtras = document.createElement("div");
                taskExtras.className = `pw-task-extras${task.notes ? "" : " hidden"}`;

                const tUrlInput = document.createElement("input");
                tUrlInput.type = "url";
                tUrlInput.className = "pw-task-extra-input";
                tUrlInput.value = task.url || "";
                tUrlInput.setAttribute("aria-label", "Task URL");
                tUrlInput.addEventListener("change", function() {
                    task.url = sanitizeSafeUrl(tUrlInput.value);
                    tUrlInput.value = task.url;
                    saveProjects();
                    render();
                });

                const tNotesInput = document.createElement("input");
                tNotesInput.type = "text";
                tNotesInput.className = "pw-task-extra-input";
                tNotesInput.value = task.notes || "";
                tNotesInput.setAttribute("aria-label", "Task notes");
                tNotesInput.addEventListener("change", function() {
                    task.notes = tNotesInput.value.trim();
                    saveProjects();
                });

                detailsToggle.addEventListener("click", function() {
                    taskExtras.classList.toggle("hidden");
                });

                taskExtras.appendChild(tNotesInput);
                taskExtras.appendChild(tUrlInput);
                row.appendChild(detailsToggle);
                row.appendChild(taskExtras);
                listEl.appendChild(row);
            });

            tasksSection.appendChild(listEl);
        }

        detailCard.appendChild(tasksSection);
        detailCard.appendChild(document.createElement("hr"));

        const notesSection = document.createElement("section");
        notesSection.className = "pw-section";

        const notesPrefKey = `easy_there_pw_notes_mode_${project.id}`;
        let notesMode = getUiPref(notesPrefKey, "split");

        const notesHeader = document.createElement("div");
        notesHeader.className = "pw-section-header";

        const notesTitleGroup = document.createElement("div");
        notesTitleGroup.className = "pw-notes-title-group";
        const notesTitle = document.createElement("h2");
        notesTitle.className = "pw-section-title";
        notesTitle.textContent = "Notes & Docs";
        const saveIndicator = document.createElement("span");
        saveIndicator.className = "pw-save-indicator";
        saveIndicator.textContent = "Saved";
        notesTitleGroup.appendChild(notesTitle);
        notesTitleGroup.appendChild(saveIndicator);

        const notesToggle = document.createElement("div");
        notesToggle.className = "pw-segmented";
        [
            { id: "write", label: "Write" },
            { id: "split", label: "Split" },
            { id: "preview", label: "Preview" }
        ].forEach(function(opt) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `pw-seg-btn${notesMode === opt.id ? " active" : ""}`;
            btn.textContent = opt.label;
            btn.addEventListener("click", function() {
                notesMode = opt.id;
                setUiPref(notesPrefKey, opt.id);
                render();
            });
            notesToggle.appendChild(btn);
        });

        notesHeader.appendChild(notesTitleGroup);
        notesHeader.appendChild(notesToggle);
        notesSection.appendChild(notesHeader);

        const notesToolbar = document.createElement("div");
        notesToolbar.className = `pw-md-toolbar${notesMode === "preview" ? " hidden" : ""}`;

        const editor = document.createElement("textarea");
        editor.id = "pw-notes-textarea";
        editor.className = "pw-notes-textarea";
        editor.rows = 12;
        editor.value = preserveNotesDraft !== null ? preserveNotesDraft : project.notes;
        editor.setAttribute("aria-label", "Project Markdown notes");

        const preview = document.createElement("div");
        preview.className = "pw-notes-preview markdown-body";
        preview.innerHTML = renderMarkdownSafe(editor.value);

        [
            { label: "H2", prefix: "## ", suffix: "" },
            { label: "Bold", prefix: "**", suffix: "**" },
            { label: "List", prefix: "- ", suffix: "" },
            { label: "Task", prefix: "- [ ] ", suffix: "" },
            { label: "Code", prefix: "```\n", suffix: "\n```" },
            { label: "Link", prefix: "[", suffix: "](https://)" }
        ].forEach(function(tool) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "pw-md-tool-btn";
            b.textContent = tool.label;
            b.addEventListener("click", function() {
                insertMarkdownSnippet(editor, tool.prefix, tool.suffix);
            });
            notesToolbar.appendChild(b);
        });
        notesSection.appendChild(notesToolbar);

        const notesBody = document.createElement("div");
        notesBody.className = `pw-notes-body mode-${notesMode}`;

        let notesDebounce = null;
        function flushNotesSave() {
            clearTimeout(notesDebounce);
            if (project.notes !== editor.value) {
                project.notes = editor.value;
                saveProjects();
            }
            saveIndicator.textContent = "Saved";
        }

        editor.addEventListener("input", function() {
            preview.innerHTML = renderMarkdownSafe(editor.value);
            saveIndicator.textContent = "Saving...";
            clearTimeout(notesDebounce);
            notesDebounce = setTimeout(flushNotesSave, 450);
        });
        editor.addEventListener("blur", flushNotesSave);
        editor.addEventListener("keydown", function(e) {
            if (e.key === "Tab") {
                e.preventDefault();
                insertMarkdownSnippet(editor, "  ", "");
            }
        });

        if (notesMode !== "preview") {
            notesBody.appendChild(editor);
        }
        if (notesMode !== "write") {
            notesBody.appendChild(preview);
        }

        notesSection.appendChild(notesBody);
        detailCard.appendChild(notesSection);

        const backlinksSection = document.createElement("section");
        backlinksSection.className = "pw-section pw-backlinks-section";
        const backlinksTitle = document.createElement("h3");
        backlinksTitle.className = "pw-section-title";
        backlinksTitle.textContent = "Backlinks";
        backlinksSection.appendChild(backlinksTitle);

        const currentSlug = getProjectSlug(project).toLowerCase();
        const currentTitleLower = String(project.title || "").trim().toLowerCase();
        const refMatches = [];

        function hasWikiLink(text) {
            const matches = String(text || "").match(/\[\[([^\]]+)\]\]/g) || [];
            return matches.some(function(tok) {
                const inner = tok.slice(2, -2).trim().toLowerCase();
                return inner === currentTitleLower || inner === currentSlug;
            });
        }

        try {
            const rawNotes = localStorage.getItem("easy_there_notes");
            const standaloneNotes = rawNotes ? JSON.parse(rawNotes) : [];
            if (Array.isArray(standaloneNotes)) {
                standaloneNotes.forEach(function(n) {
                    if (n && hasWikiLink(n.content)) {
                        refMatches.push({ label: `Note: ${n.title || "Untitled Note"}`, href: `/notes?id=${encodeURIComponent(n.id)}` });
                    }
                });
            }
        } catch (e) {}

        projects.forEach(function(other) {
            if (other.id !== project.id && hasWikiLink(other.notes)) {
                refMatches.push({ label: `Project: ${other.title}`, href: `/projects/${encodeURIComponent(getProjectSlug(other))}`, spa: true });
            }
        });

        const backlinksList = document.createElement("div");
        backlinksList.className = "pw-backlinks-list";
        if (refMatches.length === 0) {
            const emptyBl = document.createElement("span");
            emptyBl.className = "pw-backlink-empty";
            emptyBl.textContent = `Reference this project in any note using [[${project.title}]].`;
            backlinksList.appendChild(emptyBl);
        } else {
            refMatches.forEach(function(item) {
                const a = document.createElement("a");
                a.href = item.href;
                a.className = "pw-backlink-pill";
                a.textContent = item.label;
                if (item.spa) {
                    bindSpaLink(a, item.href);
                }
                backlinksList.appendChild(a);
            });
        }
        backlinksSection.appendChild(backlinksList);
        detailCard.appendChild(backlinksSection);

        detailViewEl.appendChild(detailCard);

        if (preserveNotesDraft !== null && notesMode !== "preview") {
            editor.focus();
        }
    }

    window.EasyThereProjectWorkspace = {
        normalizeTask: normalizeTask,
        normalizeProject: normalizeProject,
        getDeadlineMeta: getDeadlineMeta,
        renderDetail: renderDetail
    };
})();
