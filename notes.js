(function() {
    const STORAGE_KEY = "easy_there_notes";
    const newNoteBtn = document.getElementById("new-note-btn");
    const searchInput = document.getElementById("notes-search-input");
    const folderFilter = document.getElementById("notes-folder-filter");
    const sidebarListEl = document.getElementById("notes-sidebar-list");
    const editorPaneEl = document.getElementById("notes-editor-pane");

    let mermaidInitialized = false;

    function makeNoteId() {
        if (window.crypto && window.crypto.getRandomValues) {
            const bytes = new Uint8Array(4);
            crypto.getRandomValues(bytes);
            const hex = Array.from(bytes).map(function(b) {
                return b.toString(16).padStart(2, "0");
            }).join("");
            return `note_${Date.now()}_${hex}`;
        }
        return `note_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
    }

    function normalizeNote(raw) {
        const obj = raw && typeof raw === "object" ? raw : {};
        return {
            id: obj.id ? String(obj.id) : makeNoteId(),
            title: String(obj.title || "Untitled Note").trim() || "Untitled Note",
            folder: String(obj.folder || "General").trim() || "General",
            tags: Array.isArray(obj.tags) ? obj.tags.map(function(t) { return String(t).trim(); }).filter(Boolean) : [],
            content: typeof obj.content === "string" ? obj.content : "",
            createdAt: obj.createdAt || new Date().toISOString(),
            updatedAt: obj.updatedAt || new Date().toISOString()
        };
    }

    function loadNotes() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            const list = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(list)) return [];
            return list.map(normalizeNote).sort(function(a, b) {
                return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
            });
        } catch (e) {
            return [];
        }
    }

    function saveNotes() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
        } catch (e) {}
        if (window.EasyThereFirebase && window.EasyThereFirebase.syncNotesToCloud) {
            window.EasyThereFirebase.syncNotesToCloud(notes);
        }
    }

    function getProjectsList() {
        try {
            const raw = localStorage.getItem("easy_there_projects");
            const list = raw ? JSON.parse(raw) : [];
            return Array.isArray(list) ? list : [];
        } catch (e) {
            return [];
        }
    }

    function resolveWikiTarget(token) {
        const query = token.trim().toLowerCase();
        const projects = getProjectsList();
        const matchedProj = projects.find(function(p) {
            const titleMatch = p.title && p.title.trim().toLowerCase() === query;
            const slugMatch = p.slug && p.slug.toLowerCase() === query;
            return titleMatch || slugMatch;
        });
        if (matchedProj) {
            const slug = matchedProj.slug || matchedProj.title.toLowerCase().replace(/\s+/g, "-");
            return { label: matchedProj.title, href: `/projects/${encodeURIComponent(slug)}`, external: false };
        }
        const matchedNote = notes.find(function(n) {
            return n.title.trim().toLowerCase() === query;
        });
        if (matchedNote) {
            return { label: matchedNote.title, href: `/notes?id=${encodeURIComponent(matchedNote.id)}`, noteId: matchedNote.id, external: false };
        }
        return null;
    }

    function renderNoteMarkdown(md, activeNote) {
        const raw = String(md || "");
        if (!raw.trim()) {
            return '<p class="pw-notes-empty">Empty note. Start writing Markdown, $math$, mermaid blocks, or [[Project]] references.</p>';
        }

        const placeholders = [];
        let processed = raw;

        if (window.katex && typeof window.katex.renderToString === "function") {
            processed = processed.replace(/\$\$([\s\S]+?)\$\$/g, function(_, expr) {
                const idx = placeholders.length;
                try {
                    placeholders.push(window.katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false }));
                } catch (e) {
                    placeholders.push(expr);
                }
                return `%%PH_${idx}%%`;
            });
            processed = processed.replace(/\$([^\s$][^$\n]*?)\$/g, function(_, expr) {
                const idx = placeholders.length;
                try {
                    placeholders.push(window.katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false }));
                } catch (e) {
                    placeholders.push(expr);
                }
                return `%%PH_${idx}%%`;
            });
        }

        processed = processed.replace(/\[\[([^\]]+)\]\]/g, function(full, inner) {
            const resolved = resolveWikiTarget(inner);
            if (!resolved) {
                return `\`[[${inner}]]\``;
            }
            if (resolved.noteId) {
                return `[${resolved.label}](#note-ref:${encodeURIComponent(resolved.noteId)})`;
            }
            return `[${resolved.label}](${resolved.href})`;
        });

        let html = processed;
        if (window.marked && typeof window.marked.parse === "function") {
            html = window.marked.parse(processed, { breaks: true, gfm: true });
        } else {
            html = `<pre>${processed.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</pre>`;
        }

        placeholders.forEach(function(rendered, idx) {
            html = html.replace(`%%PH_${idx}%%`, rendered);
        });

        const ALLOWED_TAGS = new Set([
            "P", "BR", "STRONG", "B", "EM", "I", "U", "S", "DEL",
            "CODE", "PRE", "BLOCKQUOTE", "UL", "OL", "LI",
            "H1", "H2", "H3", "H4", "H5", "H6", "HR",
            "TABLE", "THEAD", "TBODY", "TR", "TH", "TD",
            "A", "SPAN", "DIV", "IMG", "INPUT"
        ]);
        const ALLOWED_ATTRS = {
            A: new Set(["href", "title"]),
            IMG: new Set(["src", "alt", "title"]),
            CODE: new Set(["class"]),
            PRE: new Set(["class"]),
            SPAN: new Set(["class"]),
            DIV: new Set(["class"]),
            INPUT: new Set(["type", "checked", "disabled"]),
            TD: new Set(["colspan", "rowspan"]),
            TH: new Set(["colspan", "rowspan"])
        };

        const tpl = document.createElement("template");
        tpl.innerHTML = html;

        function cleanNode(parent) {
            Array.from(parent.childNodes).forEach(function(node) {
                if (node.nodeType === 1) {
                    const tag = node.tagName.toUpperCase();
                    if (!ALLOWED_TAGS.has(tag)) {
                        node.remove();
                        return;
                    }
                    if (tag === "INPUT" && (node.getAttribute("type") || "").toLowerCase() !== "checkbox") {
                        node.remove();
                        return;
                    }
                    const allowed = ALLOWED_ATTRS[tag] || new Set();
                    Array.from(node.attributes).forEach(function(attr) {
                        const name = attr.name.toLowerCase();
                        if (!allowed.has(name)) {
                            node.removeAttribute(attr.name);
                            return;
                        }
                        if (name === "href" || name === "src") {
                            const val = attr.value.trim().toLowerCase();
                            const ok = val.startsWith("https://") || val.startsWith("http://") || val.startsWith("/") || val.startsWith("#");
                            if (!ok) node.removeAttribute(attr.name);
                        }
                        if (name === "class") {
                            const safeClasses = attr.value.split(/\s+/).filter(function(c) {
                                return /^[a-z0-9_-]+$/i.test(c);
                            }).join(" ");
                            if (safeClasses) node.setAttribute("class", safeClasses);
                            else node.removeAttribute("class");
                        }
                    });
                    if (tag === "A") {
                        const href = node.getAttribute("href") || "";
                        if (href.startsWith("http")) {
                            node.setAttribute("target", "_blank");
                            node.setAttribute("rel", "noopener noreferrer");
                        }
                    }
                    cleanNode(node);
                } else if (node.nodeType !== 3) {
                    node.remove();
                }
            });
        }
        cleanNode(tpl.content);

        let taskIdx = 0;
        tpl.content.querySelectorAll('input[type="checkbox"]').forEach(function(cb) {
            cb.removeAttribute("disabled");
            cb.setAttribute("data-task-index", String(taskIdx));
            taskIdx += 1;
        });

        tpl.content.querySelectorAll("pre > code.language-mermaid").forEach(function(codeEl) {
            const box = document.createElement("div");
            box.className = "mermaid";
            box.textContent = codeEl.textContent || "";
            codeEl.parentElement.replaceWith(box);
        });

        return tpl.innerHTML;
    }

    function bindPreviewInteractions(previewEl, activeNote, onContentChanged) {
        previewEl.querySelectorAll('input[type="checkbox"][data-task-index]').forEach(function(cb) {
            cb.addEventListener("change", function() {
                const targetIdx = Number(cb.getAttribute("data-task-index"));
                let seen = 0;
                const lines = activeNote.content.split("\n");
                for (let i = 0; i < lines.length; i++) {
                    const match = lines[i].match(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/);
                    if (match) {
                        if (seen === targetIdx) {
                            lines[i] = `${match[1]}${cb.checked ? "x" : " "}${match[3]}`;
                            break;
                        }
                        seen += 1;
                    }
                }
                activeNote.content = lines.join("\n");
                activeNote.updatedAt = new Date().toISOString();
                onContentChanged();
            });
        });

        previewEl.querySelectorAll('a[href^="#note-ref:"]').forEach(function(a) {
            a.addEventListener("click", function(e) {
                e.preventDefault();
                const refId = decodeURIComponent(a.getAttribute("href").slice(10));
                selectedNoteId = refId;
                renderAll();
            });
        });

        if (window.mermaid) {
            if (!mermaidInitialized) {
                window.mermaid.initialize({ startOnLoad: false, theme: "dark" });
                mermaidInitialized = true;
            }
            const nodes = previewEl.querySelectorAll(".mermaid");
            if (nodes.length > 0 && typeof window.mermaid.run === "function") {
                window.mermaid.run({ nodes: Array.from(nodes) }).catch(function() {});
            }
        }
    }

    let notes = loadNotes();
    let viewMode = localStorage.getItem("easy_there_notes_mode") || "split";
    const urlParams = new URLSearchParams(window.location.search);
    let selectedNoteId = urlParams.get("id") || (notes[0] ? notes[0].id : null);

    function renderFolderFilter() {
        if (!folderFilter) return;
        const currentVal = folderFilter.value || "__all__";
        const folders = Array.from(new Set(notes.map(function(n) { return n.folder || "General"; }))).sort();
        folderFilter.innerHTML = "";
        const allOpt = document.createElement("option");
        allOpt.value = "__all__";
        allOpt.textContent = "All Folders";
        folderFilter.appendChild(allOpt);
        folders.forEach(function(f) {
            const opt = document.createElement("option");
            opt.value = f;
            opt.textContent = f;
            folderFilter.appendChild(opt);
        });
        folderFilter.value = folders.includes(currentVal) || currentVal === "__all__" ? currentVal : "__all__";
    }

    function getFilteredNotes() {
        const q = searchInput ? searchInput.value.trim().toLowerCase() : "";
        const folderVal = folderFilter ? folderFilter.value : "__all__";
        return notes.filter(function(n) {
            if (folderVal && folderVal !== "__all__" && (n.folder || "General") !== folderVal) {
                return false;
            }
            if (!q) return true;
            const hay = `${n.title} ${n.folder} ${n.tags.join(" ")} ${n.content}`.toLowerCase();
            return hay.includes(q);
        });
    }

    function renderSidebarList(filtered) {
        if (!sidebarListEl) return;
        sidebarListEl.innerHTML = "";
        if (filtered.length === 0) {
            const empty = document.createElement("div");
            empty.className = "notes-list-empty";
            empty.textContent = "No notes match your filter.";
            sidebarListEl.appendChild(empty);
            return;
        }

        filtered.forEach(function(n) {
            const item = document.createElement("button");
            item.type = "button";
            item.className = `notes-list-item${n.id === selectedNoteId ? " active" : ""}`;
            item.addEventListener("click", function() {
                selectedNoteId = n.id;
                renderAll();
            });

            const title = document.createElement("div");
            title.className = "notes-item-title";
            title.textContent = n.title;

            const meta = document.createElement("div");
            meta.className = "notes-item-meta";
            const folderSpan = document.createElement("span");
            folderSpan.className = "notes-folder-pill";
            folderSpan.textContent = n.folder || "General";
            meta.appendChild(folderSpan);

            if (n.tags.length > 0) {
                const tagSpan = document.createElement("span");
                tagSpan.className = "notes-item-tags";
                tagSpan.textContent = n.tags.slice(0, 2).map(function(t) { return `#${t}`; }).join(" ");
                meta.appendChild(tagSpan);
            }

            item.appendChild(title);
            item.appendChild(meta);
            sidebarListEl.appendChild(item);
        });
    }

    function insertSnippet(textarea, prefix, suffix) {
        const start = textarea.selectionStart || 0;
        const end = textarea.selectionEnd || 0;
        const val = textarea.value;
        const selected = val.slice(start, end);
        textarea.value = val.slice(0, start) + prefix + selected + suffix + val.slice(end);
        const cursor = start + prefix.length + selected.length;
        textarea.focus();
        textarea.setSelectionRange(cursor, cursor);
        textarea.dispatchEvent(new Event("input"));
    }

    function renderEditor() {
        if (!editorPaneEl) return;
        const activeTextarea = document.getElementById("note-markdown-editor");
        const preserveDraft = activeTextarea && document.activeElement === activeTextarea ? activeTextarea.value : null;

        editorPaneEl.innerHTML = "";
        const note = notes.find(function(n) { return n.id === selectedNoteId; });
        if (!note) {
            const empty = document.createElement("div");
            empty.className = "projects-empty";
            empty.textContent = 'Select a note or click "+ New Note" to start writing.';
            editorPaneEl.appendChild(empty);
            return;
        }

        const headerRow = document.createElement("div");
        headerRow.className = "notes-editor-header";

        const titleInput = document.createElement("input");
        titleInput.type = "text";
        titleInput.className = "pw-title-input";
        titleInput.value = note.title;
        titleInput.setAttribute("aria-label", "Note title");
        titleInput.addEventListener("change", function() {
            const nextTitle = titleInput.value.trim();
            if (!nextTitle) {
                titleInput.value = note.title;
                return;
            }
            note.title = nextTitle;
            note.updatedAt = new Date().toISOString();
            saveNotes();
            renderSidebarList(getFilteredNotes());
        });

        const headerControls = document.createElement("div");
        headerControls.className = "notes-header-controls";

        const modeToggle = document.createElement("div");
        modeToggle.className = "pw-segmented";
        [
            { id: "write", label: "Write" },
            { id: "split", label: "Split" },
            { id: "preview", label: "Preview" }
        ].forEach(function(opt) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `pw-seg-btn${viewMode === opt.id ? " active" : ""}`;
            btn.textContent = opt.label;
            btn.addEventListener("click", function() {
                viewMode = opt.id;
                localStorage.setItem("easy_there_notes_mode", viewMode);
                renderEditor();
            });
            modeToggle.appendChild(btn);
        });

        const downloadBtn = document.createElement("button");
        downloadBtn.type = "button";
        downloadBtn.className = "secondary-btn small-btn";
        downloadBtn.textContent = "Export .md";
        downloadBtn.addEventListener("click", function() {
            const blob = new Blob([`# ${note.title}\n\n${note.content}`], { type: "text/markdown;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${note.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "note"}.md`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
        });

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "secondary-btn small-btn";
        deleteBtn.textContent = "Delete";
        deleteBtn.addEventListener("click", function() {
            notes = notes.filter(function(n) { return n.id !== note.id; });
            selectedNoteId = notes[0] ? notes[0].id : null;
            saveNotes();
            if (window.EasyThereFirebase && window.EasyThereFirebase.deleteNoteFromCloud) {
                window.EasyThereFirebase.deleteNoteFromCloud(note.id);
            }
            renderAll();
        });

        headerControls.appendChild(modeToggle);
        headerControls.appendChild(downloadBtn);
        headerControls.appendChild(deleteBtn);
        headerRow.appendChild(titleInput);
        headerRow.appendChild(headerControls);
        editorPaneEl.appendChild(headerRow);

        const metaBar = document.createElement("div");
        metaBar.className = "notes-meta-bar";

        const folderLbl = document.createElement("label");
        folderLbl.className = "pw-prop-label";
        folderLbl.textContent = "Folder";
        const folderInp = document.createElement("input");
        folderInp.type = "text";
        folderInp.className = "pw-tag-input";
        folderInp.value = note.folder || "General";
        folderInp.setAttribute("aria-label", "Folder");
        folderInp.addEventListener("change", function() {
            note.folder = folderInp.value.trim() || "General";
            note.updatedAt = new Date().toISOString();
            saveNotes();
            renderFolderFilter();
            renderSidebarList(getFilteredNotes());
        });
        metaBar.appendChild(folderLbl);
        metaBar.appendChild(folderInp);

        const tagsWrap = document.createElement("div");
        tagsWrap.className = "pw-tags-wrap";
        note.tags.forEach(function(tag) {
            const chip = document.createElement("span");
            chip.className = "pw-tag-chip";
            const tText = document.createElement("span");
            tText.textContent = tag;
            const rm = document.createElement("button");
            rm.type = "button";
            rm.className = "pw-tag-rm";
            rm.textContent = "×";
            rm.setAttribute("aria-label", `Remove tag ${tag}`);
            rm.addEventListener("click", function() {
                note.tags = note.tags.filter(function(t) { return t !== tag; });
                note.updatedAt = new Date().toISOString();
                saveNotes();
                renderAll();
            });
            chip.appendChild(tText);
            chip.appendChild(rm);
            tagsWrap.appendChild(chip);
        });

        const tagForm = document.createElement("form");
        tagForm.className = "pw-tag-form";
        const tagInput = document.createElement("input");
        tagInput.type = "text";
        tagInput.className = "pw-tag-input";
        tagInput.setAttribute("aria-label", "Add note tag");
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
            if (!note.tags.includes(val)) {
                note.tags.push(val);
                note.updatedAt = new Date().toISOString();
                saveNotes();
            }
            tagInput.value = "";
            renderAll();
        });
        tagsWrap.appendChild(tagForm);
        metaBar.appendChild(tagsWrap);
        editorPaneEl.appendChild(metaBar);

        const toolbar = document.createElement("div");
        toolbar.className = `pw-md-toolbar${viewMode === "preview" ? " hidden" : ""}`;

        const textarea = document.createElement("textarea");
        textarea.id = "note-markdown-editor";
        textarea.className = "pw-notes-textarea";
        textarea.rows = 18;
        textarea.value = preserveDraft !== null ? preserveDraft : note.content;
        textarea.setAttribute("aria-label", "Note Markdown content");

        const preview = document.createElement("div");
        preview.className = "pw-notes-preview markdown-body";

        function refreshPreview() {
            preview.innerHTML = renderNoteMarkdown(textarea.value, note);
            bindPreviewInteractions(preview, note, function() {
                textarea.value = note.content;
                saveNotes();
                refreshPreview();
            });
        }
        refreshPreview();

        [
            { label: "H2", prefix: "## ", suffix: "" },
            { label: "Task", prefix: "- [ ] ", suffix: "" },
            { label: "Math", prefix: "$$\n", suffix: "\n$$" },
            { label: "Mermaid", prefix: "```mermaid\ngraph TD\n  A --> B\n", suffix: "\n```" },
            { label: "[[Project]]", prefix: "[[", suffix: "]]" }
        ].forEach(function(tool) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "pw-md-tool-btn";
            btn.textContent = tool.label;
            btn.addEventListener("click", function() {
                insertSnippet(textarea, tool.prefix, tool.suffix);
            });
            toolbar.appendChild(btn);
        });
        editorPaneEl.appendChild(toolbar);

        const body = document.createElement("div");
        body.className = `pw-notes-body mode-${viewMode}`;

        let saveTimer = null;
        function flushSave() {
            clearTimeout(saveTimer);
            if (note.content !== textarea.value) {
                note.content = textarea.value;
                note.updatedAt = new Date().toISOString();
                saveNotes();
            }
        }

        textarea.addEventListener("input", function() {
            refreshPreview();
            clearTimeout(saveTimer);
            saveTimer = setTimeout(flushSave, 450);
        });
        textarea.addEventListener("blur", flushSave);

        if (viewMode !== "preview") body.appendChild(textarea);
        if (viewMode !== "write") body.appendChild(preview);

        editorPaneEl.appendChild(body);
        if (preserveDraft !== null && viewMode !== "preview") {
            textarea.focus();
        }
    }

    function renderAll() {
        renderFolderFilter();
        const filtered = getFilteredNotes();
        if (!selectedNoteId && filtered[0]) {
            selectedNoteId = filtered[0].id;
        }
        renderSidebarList(filtered);
        renderEditor();
    }

    if (newNoteBtn) {
        newNoteBtn.addEventListener("click", function() {
            const newNote = {
                id: makeNoteId(),
                title: "Untitled Note",
                folder: folderFilter && folderFilter.value !== "__all__" ? folderFilter.value : "General",
                tags: [],
                content: "",
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
            notes.unshift(newNote);
            selectedNoteId = newNote.id;
            saveNotes();
            renderAll();
        });
    }

    if (searchInput) {
        searchInput.addEventListener("input", function() {
            renderSidebarList(getFilteredNotes());
        });
    }
    if (folderFilter) {
        folderFilter.addEventListener("change", function() {
            renderSidebarList(getFilteredNotes());
        });
    }

    renderAll();

    if (window.EasyThereFirebase) {
        window.EasyThereFirebase.onUserChanged(async function(user) {
            if (user) {
                const cloudNotes = await window.EasyThereFirebase.fetchNotesFromCloud();
                if (Array.isArray(cloudNotes) && cloudNotes.length > 0) {
                    notes = cloudNotes.map(normalizeNote);
                    localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
                    renderAll();
                } else if (notes.length > 0) {
                    await window.EasyThereFirebase.syncNotesToCloud(notes);
                }
            }
        });
    }

    window.EasyThereNotes = {
        reload: function() {
            notes = loadNotes();
            renderAll();
        }
    };
})();
