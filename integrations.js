const connectBtn = document.getElementById("gcal-connect-btn");
const disconnectBtn = document.getElementById("gcal-disconnect-btn");
const statusBadge = document.getElementById("gcal-status-badge");
const feedbackMsg = document.getElementById("gcal-feedback");

const fbLoginBtn = document.getElementById("firebase-login-btn");
const fbLogoutBtn = document.getElementById("firebase-logout-btn");
const desktopLinkGenBtn = document.getElementById("desktop-link-gen-btn");
const desktopLinkBox = document.getElementById("desktop-link-box");
const desktopLinkCodeEl = document.getElementById("desktop-link-code");
const desktopLinkExpiryEl = document.getElementById("desktop-link-expiry");
let desktopLinkTimer = null;
const fbStatusBadge = document.getElementById("firebase-status-badge");
const fbFeedback = document.getElementById("firebase-feedback");

const ghForm = document.getElementById("github-form");
const ghInput = document.getElementById("github-username-input");
const ghPatInput = document.getElementById("github-pat-input");
const ghConnectBtn = document.getElementById("github-connect-btn");
const ghDisconnectBtn = document.getElementById("github-disconnect-btn");
const ghStatusBadge = document.getElementById("github-status-badge");
const ghFeedback = document.getElementById("github-feedback");
const ghPreview = document.getElementById("github-repos-preview");
const ghIssuesPreview = document.getElementById("github-issues-preview");

const mcpStatusBadge = document.getElementById("mcp-status-badge");
const mcpEndpointUrlEl = document.getElementById("mcp-endpoint-url");
const mcpCopyUrlBtn = document.getElementById("mcp-copy-url-btn");
const mcpTokenForm = document.getElementById("mcp-token-form");
const mcpTokenLabelInput = document.getElementById("mcp-token-label-input");
const mcpTokenScopeInput = document.getElementById("mcp-token-scope");
const mcpTokenExpiryInput = document.getElementById("mcp-token-expiry");
const mcpGenerateBtn = document.getElementById("mcp-generate-btn");
const mcpFeedback = document.getElementById("mcp-feedback");
const mcpSecretBox = document.getElementById("mcp-secret-box");
const mcpGeneratedTokenEl = document.getElementById("mcp-generated-token");
const mcpCopyTokenBtn = document.getElementById("mcp-copy-token-btn");
const mcpConfigSnippetEl = document.getElementById("mcp-config-snippet");
const mcpCopyConfigBtn = document.getElementById("mcp-copy-config-btn");
const mcpIcsUrlEl = document.getElementById("mcp-ics-url");
const mcpCopyIcsBtn = document.getElementById("mcp-copy-ics-btn");
const mcpTokensListEl = document.getElementById("mcp-tokens-list");

const exportJsonBtn = document.getElementById("export-json-btn");
const exportMdBtn = document.getElementById("export-md-btn");
const importJsonInput = document.getElementById("import-json-input");
const backupFeedback = document.getElementById("backup-feedback");

const GITHUB_PAT_KEY = "easy_there_github_pat";

function sanitizeSafeHttpUrl(urlStr) {
    try {
        const u = new URL(String(urlStr || ""));
        if (u.protocol === "https:" || u.protocol === "http:") {
            return u.toString();
        }
    } catch (e) {}
    return "";
}

function renderSafeFeedbackMessage(el, msg, color) {
    if (!el) return;
    el.textContent = "";
    el.style.color = color || "#888888";
    const text = String(msg || "");
    const parts = text.split(/(https?:\/\/[^\s]+)/g);
    parts.forEach(function(part) {
        if (/^https?:\/\//.test(part)) {
            const safe = sanitizeSafeHttpUrl(part);
            if (safe) {
                const a = document.createElement("a");
                a.href = safe;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
                a.style.color = "#60a5fa";
                a.style.textDecoration = "underline";
                a.textContent = "Enable Google Calendar API";
                el.appendChild(a);
                return;
            }
        }
        el.appendChild(document.createTextNode(part));
    });
}

function updateUI() {
    const isConnected = window.EasyThereFirebase ? window.EasyThereFirebase.isGoogleCalendarConnected() : (localStorage.getItem("easy_there_gcal_connected") === "true");

    if (isConnected) {
        statusBadge.textContent = "Connected";
        statusBadge.className = "status-badge connected";
        connectBtn.textContent = "Sync Now";
        disconnectBtn.classList.remove("hidden");
        feedbackMsg.textContent = "Google Calendar is connected with two-way sync enabled.";
        feedbackMsg.style.color = "#4ade80";
    } else {
        statusBadge.textContent = "Disconnected";
        statusBadge.className = "status-badge disconnected";
        connectBtn.textContent = "Connect Google Calendar";
        disconnectBtn.classList.add("hidden");
        feedbackMsg.textContent = "";
    }
}

function isDesktopApp() {
    return typeof navigator !== "undefined" && String(navigator.userAgent || "").includes("EasyThereDesktop");
}

function updateFirebaseUI(user) {
    if (!fbStatusBadge) return;
    if (user) {
        fbStatusBadge.textContent = "Signed In";
        fbStatusBadge.className = "status-badge connected";
        if (fbLoginBtn) fbLoginBtn.classList.add("hidden");
        if (desktopLinkGenBtn) desktopLinkGenBtn.classList.toggle("hidden", isDesktopApp());
        if (fbLogoutBtn) fbLogoutBtn.classList.remove("hidden");
        if (fbFeedback) {
            fbFeedback.textContent = `Connected as ${user.displayName || user.email}`;
            fbFeedback.style.color = "#4ade80";
        }
    } else {
        fbStatusBadge.textContent = "Signed Out";
        fbStatusBadge.className = "status-badge disconnected";
        if (fbLoginBtn) fbLoginBtn.classList.remove("hidden");
        if (desktopLinkGenBtn) desktopLinkGenBtn.classList.add("hidden");
        if (desktopLinkBox) desktopLinkBox.classList.add("hidden");
        if (desktopLinkTimer) {
            clearInterval(desktopLinkTimer);
            desktopLinkTimer = null;
        }
        if (fbLogoutBtn) fbLogoutBtn.classList.add("hidden");
        if (fbFeedback) {
            fbFeedback.textContent = "";
        }
    }
}

if (desktopLinkGenBtn) {
    desktopLinkGenBtn.addEventListener("click", async function() {
        if (!window.EasyThereFirebase || !window.EasyThereFirebase.createDesktopLinkCode) return;
        desktopLinkGenBtn.disabled = true;
        try {
            const data = await window.EasyThereFirebase.createDesktopLinkCode();
            if (desktopLinkCodeEl) desktopLinkCodeEl.textContent = data.code;
            if (desktopLinkBox) desktopLinkBox.classList.remove("hidden");
            let left = Number(data.expiresInSeconds) || 120;
            if (desktopLinkTimer) clearInterval(desktopLinkTimer);
            const renderExpiry = function() {
                if (!desktopLinkExpiryEl) return;
                if (left <= 0) {
                    desktopLinkExpiryEl.textContent = "Code expired. Generate a new one.";
                    desktopLinkExpiryEl.style.color = "#f87171";
                    clearInterval(desktopLinkTimer);
                    desktopLinkTimer = null;
                    return;
                }
                desktopLinkExpiryEl.textContent = `One-time code • expires in ${left}s`;
                desktopLinkExpiryEl.style.color = "#a3a3a3";
                left -= 1;
            };
            renderExpiry();
            desktopLinkTimer = setInterval(renderExpiry, 1000);
        } catch (err) {
            renderSafeFeedbackMessage(fbFeedback, err.message, "#f87171");
        } finally {
            desktopLinkGenBtn.disabled = false;
        }
    });
}

if (connectBtn) {
    connectBtn.addEventListener("click", async function() {
        if (!window.EasyThereFirebase) return;

        feedbackMsg.textContent = "Connecting to Google Calendar...";
        feedbackMsg.style.color = "#888888";

        try {
            await window.EasyThereFirebase.refreshGoogleCalendar();
            updateUI();
        } catch (err) {
            renderSafeFeedbackMessage(feedbackMsg, err.message, "#f87171");
        }
    });
}

if (disconnectBtn) {
    disconnectBtn.addEventListener("click", function() {
        if (window.EasyThereFirebase) {
            window.EasyThereFirebase.disconnectGoogleCalendar();
        }
        updateUI();
    });
}

if (fbLoginBtn) {
    fbLoginBtn.addEventListener("click", function() {
        if (window.EasyThereFirebase) {
            window.EasyThereFirebase.loginWithGoogle().catch(function(err) {
                if (fbFeedback) {
                    fbFeedback.textContent = err.message;
                    fbFeedback.style.color = "#f87171";
                }
            });
        }
    });
}

if (fbLogoutBtn) {
    fbLogoutBtn.addEventListener("click", function() {
        if (window.EasyThereFirebase) {
            window.EasyThereFirebase.logout();
        }
    });
}

function getLocalProjects() {
    try {
        const raw = localStorage.getItem("easy_there_projects");
        const list = raw ? JSON.parse(raw) : [];
        return Array.isArray(list) ? list : [];
    } catch (e) {
        return [];
    }
}

function sendIssueToProjectTask(issue, projectId) {
    const projects = getLocalProjects();
    const target = projects.find(function(p) { return p.id === projectId; });
    if (!target) return false;
    if (!Array.isArray(target.tasks)) target.tasks = [];
    const title = `[GH #${issue.number}] ${issue.title}`.slice(0, 280);
    const exists = target.tasks.some(function(t) { return t.text === title; });
    if (!exists) {
        target.tasks.push({
            id: `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            text: title,
            status: "todo",
            completed: false,
            priority: "medium",
            dueDate: "",
            notes: issue.repo ? `Repo: ${issue.repo}` : "",
            url: sanitizeSafeHttpUrl(issue.url || "")
        });
        target.updatedAt = new Date().toISOString();
        localStorage.setItem("easy_there_projects", JSON.stringify(projects));
        if (window.EasyThereFirebase && window.EasyThereFirebase.syncProjectsToCloud) {
            window.EasyThereFirebase.syncProjectsToCloud(projects);
        }
    }
    return true;
}

function renderGithubRepos(repos) {
    if (!ghPreview) return;
    ghPreview.textContent = "";
    if (!Array.isArray(repos) || repos.length === 0) {
        ghPreview.classList.add("hidden");
        return;
    }
    ghPreview.classList.remove("hidden");
    repos.slice(0, 8).forEach(function(r) {
        const chip = document.createElement("div");
        chip.className = "github-repo-chip";

        const top = document.createElement("div");
        top.className = "github-repo-top";

        const nameEl = document.createElement("span");
        nameEl.className = "github-repo-name";
        nameEl.textContent = `${r.name || ""}${r.private ? " (Private)" : ""}`;

        const metaEl = document.createElement("span");
        metaEl.className = "github-repo-meta";
        metaEl.textContent = `${r.language || "Code"}${r.stars ? ` ★${r.stars}` : ""}`;

        top.appendChild(nameEl);
        top.appendChild(metaEl);

        const descEl = document.createElement("span");
        descEl.className = "github-repo-desc";
        descEl.textContent = r.description ? String(r.description).slice(0, 60) : "No description";

        chip.appendChild(top);
        chip.appendChild(descEl);
        ghPreview.appendChild(chip);
    });
}

function renderGithubIssues(issues) {
    if (!ghIssuesPreview) return;
    ghIssuesPreview.textContent = "";
    if (!Array.isArray(issues) || issues.length === 0) {
        ghIssuesPreview.classList.add("hidden");
        return;
    }
    ghIssuesPreview.classList.remove("hidden");

    const heading = document.createElement("div");
    heading.className = "integration-label";
    heading.textContent = "Open Issues & PRs";
    ghIssuesPreview.appendChild(heading);

    const projects = getLocalProjects();

    issues.slice(0, 8).forEach(function(issue) {
        const row = document.createElement("div");
        row.className = "github-issue-row";

        const info = document.createElement("div");
        info.className = "github-issue-info";

        const titleLink = document.createElement("a");
        titleLink.href = sanitizeSafeHttpUrl(issue.url || "") || "#";
        titleLink.target = "_blank";
        titleLink.rel = "noopener noreferrer";
        titleLink.className = "github-issue-title";
        titleLink.textContent = `#${issue.number} ${issue.title}`;

        const meta = document.createElement("span");
        meta.className = "github-issue-meta";
        meta.textContent = issue.repo || "";

        info.appendChild(titleLink);
        info.appendChild(meta);
        row.appendChild(info);

        if (projects.length > 0) {
            const actionWrap = document.createElement("div");
            actionWrap.className = "github-issue-actions";

            const sel = document.createElement("select");
            sel.className = "pw-mini-select";
            sel.setAttribute("aria-label", "Target project for issue");
            projects.filter(function(p) { return (p.status || "active") !== "archived"; }).forEach(function(p) {
                const opt = document.createElement("option");
                opt.value = p.id;
                opt.textContent = p.title;
                sel.appendChild(opt);
            });

            const addBtn = document.createElement("button");
            addBtn.type = "button";
            addBtn.className = "secondary-btn small-btn";
            addBtn.textContent = "+ Task";
            addBtn.addEventListener("click", function() {
                if (sel.value && sendIssueToProjectTask(issue, sel.value)) {
                    addBtn.textContent = "Added";
                    addBtn.disabled = true;
                }
            });

            actionWrap.appendChild(sel);
            actionWrap.appendChild(addBtn);
            row.appendChild(actionWrap);
        }

        ghIssuesPreview.appendChild(row);
    });
}

function updateGitHubUI() {
    if (!ghStatusBadge) return;
    let data = null;
    try {
        const raw = localStorage.getItem("easy_there_github_data");
        if (raw) data = JSON.parse(raw);
    } catch (e) {}

    if (ghPatInput) {
        ghPatInput.value = localStorage.getItem(GITHUB_PAT_KEY) || "";
    }

    if (data && data.username) {
        ghStatusBadge.textContent = `Connected (@${data.username})`;
        ghStatusBadge.className = "status-badge connected";
        if (ghInput) ghInput.value = data.username;
        if (ghConnectBtn) ghConnectBtn.textContent = "Refresh Repos";
        if (ghDisconnectBtn) ghDisconnectBtn.classList.remove("hidden");
        if (ghFeedback) {
            ghFeedback.textContent = `Connected to GitHub as @${data.username}. Loaded ${data.repos ? data.repos.length : 0} repositories.`;
            ghFeedback.style.color = "#4ade80";
        }
        renderGithubRepos(data.repos || []);
        renderGithubIssues(data.issues || []);
    } else {
        ghStatusBadge.textContent = "Disconnected";
        ghStatusBadge.className = "status-badge disconnected";
        if (ghInput) ghInput.value = "";
        if (ghConnectBtn) ghConnectBtn.textContent = "Connect";
        if (ghDisconnectBtn) ghDisconnectBtn.classList.add("hidden");
        if (ghFeedback) ghFeedback.textContent = "";
        if (ghPreview) {
            ghPreview.classList.add("hidden");
            ghPreview.textContent = "";
        }
        if (ghIssuesPreview) {
            ghIssuesPreview.classList.add("hidden");
            ghIssuesPreview.textContent = "";
        }
    }
}

async function connectGitHub(username, patToken) {
    const cleanUser = username.trim().replace(/^@/, "");
    if (!cleanUser) return;
    const cleanPat = String(patToken || "").trim();
    if (cleanPat) {
        localStorage.setItem(GITHUB_PAT_KEY, cleanPat);
    } else {
        localStorage.removeItem(GITHUB_PAT_KEY);
    }

    if (ghFeedback) {
        ghFeedback.textContent = `Fetching repositories and issues for @${cleanUser}...`;
        ghFeedback.style.color = "#888888";
    }

    const headers = cleanPat ? { Authorization: `Bearer ${cleanPat}`, Accept: "application/vnd.github+json" } : { Accept: "application/vnd.github+json" };

    try {
        const repoUrl = cleanPat
            ? "https://api.github.com/user/repos?sort=updated&per_page=12&affiliation=owner,collaborator"
            : `https://api.github.com/users/${encodeURIComponent(cleanUser)}/repos?sort=updated&per_page=10`;
        const res = await fetch(repoUrl, { headers: headers });
        if (!res.ok) {
            throw new Error(cleanPat ? "GitHub PAT or username request failed." : `GitHub user "${cleanUser}" not found`);
        }
        const repos = await res.json();
        const simplifiedRepos = Array.isArray(repos) ? repos.map(function(r) {
            return {
                name: r.name,
                fullName: r.full_name || "",
                private: Boolean(r.private),
                description: r.description || "",
                language: r.language || "",
                stars: r.stargazers_count || 0,
                updatedAt: r.updated_at || ""
            };
        }) : [];

        let simplifiedIssues = [];
        try {
            const issuesUrl = cleanPat
                ? "https://api.github.com/issues?filter=all&state=open&per_page=10"
                : `https://api.github.com/search/issues?q=author:${encodeURIComponent(cleanUser)}+is:open&per_page=8`;
            const issuesRes = await fetch(issuesUrl, { headers: headers });
            if (issuesRes.ok) {
                const issuesRaw = await issuesRes.json();
                const list = Array.isArray(issuesRaw) ? issuesRaw : (Array.isArray(issuesRaw.items) ? issuesRaw.items : []);
                simplifiedIssues = list.map(function(it) {
                    const repoName = it.repository ? it.repository.full_name : String(it.repository_url || "").split("/repos/")[1] || "";
                    return {
                        number: it.number,
                        title: it.title || "",
                        repo: repoName,
                        url: sanitizeSafeHttpUrl(it.html_url || "")
                    };
                });
            }
        } catch (e) {}

        const ghData = {
            username: cleanUser,
            repos: simplifiedRepos,
            issues: simplifiedIssues,
            connectedAt: new Date().toISOString()
        };

        localStorage.setItem("easy_there_github_data", JSON.stringify(ghData));
        if (window.EasyThereFirebase && window.EasyThereFirebase.syncIntegrationsToCloud) {
            window.EasyThereFirebase.syncIntegrationsToCloud({
                github: ghData
            });
        }
        updateGitHubUI();
    } catch (err) {
        if (ghFeedback) {
            ghFeedback.textContent = err.message || "Failed to connect to GitHub";
            ghFeedback.style.color = "#f87171";
        }
    }
}

function disconnectGitHub() {
    localStorage.removeItem("easy_there_github_data");
    localStorage.removeItem(GITHUB_PAT_KEY);
    if (window.EasyThereFirebase && window.EasyThereFirebase.syncIntegrationsToCloud) {
        window.EasyThereFirebase.syncIntegrationsToCloud({
            github: null
        });
    }
    updateGitHubUI();
}

function getMcpEndpointUrl() {
    return `${window.location.origin}/api/mcp`;
}

function buildMcpClientConfig(token) {
    return JSON.stringify({
        mcpServers: {
            "easy-there": {
                url: getMcpEndpointUrl(),
                headers: {
                    Authorization: `Bearer ${token}`
                }
            }
        }
    }, null, 2);
}

function copyTextWithFeedback(text, btn, originalLabel) {
    if (!text || !navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(function() {
        if (btn) {
            btn.textContent = "Copied";
            setTimeout(function() {
                btn.textContent = originalLabel;
            }, 1800);
        }
    }).catch(function() {});
}

async function refreshMcpUI(user) {
    if (mcpEndpointUrlEl) {
        mcpEndpointUrlEl.textContent = getMcpEndpointUrl();
    }
    if (!mcpStatusBadge) return;

    const activeUser = user !== undefined ? user : (window.EasyThereFirebase ? window.EasyThereFirebase.getCurrentUser() : null);

    if (!activeUser) {
        mcpStatusBadge.textContent = "Sign In Required";
        mcpStatusBadge.className = "status-badge disconnected";
        if (mcpGenerateBtn) mcpGenerateBtn.disabled = true;
        if (mcpTokenLabelInput) mcpTokenLabelInput.disabled = true;
        if (mcpTokensListEl) {
            mcpTokensListEl.classList.add("hidden");
            mcpTokensListEl.textContent = "";
        }
        if (mcpSecretBox) mcpSecretBox.classList.add("hidden");
        if (mcpFeedback) {
            mcpFeedback.textContent = "Sign in with Google above to generate MCP tokens and sync changes in real time.";
            mcpFeedback.style.color = "#888888";
        }
        return;
    }

    if (mcpGenerateBtn) mcpGenerateBtn.disabled = false;
    if (mcpTokenLabelInput) mcpTokenLabelInput.disabled = false;
    if (mcpFeedback && mcpFeedback.textContent.includes("Sign in with Google")) {
        mcpFeedback.textContent = "";
    }

    const tokens = window.EasyThereFirebase && window.EasyThereFirebase.listMcpTokens
        ? await window.EasyThereFirebase.listMcpTokens()
        : [];

    if (tokens.length > 0) {
        mcpStatusBadge.textContent = `${tokens.length} Active Token${tokens.length > 1 ? "s" : ""}`;
        mcpStatusBadge.className = "status-badge connected";
    } else {
        mcpStatusBadge.textContent = "No Tokens";
        mcpStatusBadge.className = "status-badge disconnected";
    }

    if (mcpTokensListEl) {
        mcpTokensListEl.textContent = "";
        if (tokens.length === 0) {
            mcpTokensListEl.classList.add("hidden");
        } else {
            mcpTokensListEl.classList.remove("hidden");
            tokens.forEach(function(item) {
                const row = document.createElement("div");
                row.className = "mcp-token-row";

                const info = document.createElement("div");
                info.className = "mcp-token-info";

                const labelEl = document.createElement("span");
                labelEl.className = "mcp-token-label";
                labelEl.textContent = `${item.label} (${item.scope === "read" ? "Read-Only" : "Read & Write"})`;

                const metaEl = document.createElement("span");
                metaEl.className = "mcp-token-meta";
                const createdPart = item.createdAtIso ? `Created ${item.createdAtIso.slice(0, 10)}` : "";
                const lastPart = item.lastUsedAtIso ? ` • Last used ${item.lastUsedAtIso.slice(0, 10)}` : "";
                const expPart = item.expiresAtIso ? ` • Expires ${item.expiresAtIso.slice(0, 10)}` : "";
                metaEl.textContent = `${item.prefix}${createdPart ? ` • ${createdPart}` : ""}${lastPart}${expPart}`;

                info.appendChild(labelEl);
                info.appendChild(metaEl);

                const revokeBtn = document.createElement("button");
                revokeBtn.type = "button";
                revokeBtn.className = "secondary-btn small-btn";
                revokeBtn.textContent = "Revoke";
                revokeBtn.addEventListener("click", async function() {
                    if (!window.EasyThereFirebase || !window.EasyThereFirebase.revokeMcpToken) return;
                    revokeBtn.disabled = true;
                    try {
                        await window.EasyThereFirebase.revokeMcpToken(item.tokenHash);
                        if (mcpFeedback) {
                            mcpFeedback.textContent = `Revoked token "${item.label}".`;
                            mcpFeedback.style.color = "#888888";
                        }
                        await refreshMcpUI();
                    } catch (err) {
                        revokeBtn.disabled = false;
                        if (mcpFeedback) {
                            mcpFeedback.textContent = "Failed to revoke token.";
                            mcpFeedback.style.color = "#f87171";
                        }
                    }
                });

                row.appendChild(info);
                row.appendChild(revokeBtn);
                mcpTokensListEl.appendChild(row);
            });
        }
    }
}

if (mcpCopyUrlBtn) {
    mcpCopyUrlBtn.addEventListener("click", function() {
        copyTextWithFeedback(getMcpEndpointUrl(), mcpCopyUrlBtn, "Copy URL");
    });
}

if (mcpCopyTokenBtn && mcpGeneratedTokenEl) {
    mcpCopyTokenBtn.addEventListener("click", function() {
        copyTextWithFeedback(mcpGeneratedTokenEl.textContent, mcpCopyTokenBtn, "Copy Token");
    });
}

if (mcpCopyConfigBtn && mcpConfigSnippetEl) {
    mcpCopyConfigBtn.addEventListener("click", function() {
        copyTextWithFeedback(mcpConfigSnippetEl.textContent, mcpCopyConfigBtn, "Copy Config");
    });
}

if (mcpCopyIcsBtn && mcpIcsUrlEl) {
    mcpCopyIcsBtn.addEventListener("click", function() {
        copyTextWithFeedback(mcpIcsUrlEl.textContent, mcpCopyIcsBtn, "Copy .ics URL");
    });
}

if (mcpTokenForm) {
    mcpTokenForm.addEventListener("submit", async function(e) {
        e.preventDefault();
        if (!window.EasyThereFirebase || !window.EasyThereFirebase.createMcpToken) return;
        const label = mcpTokenLabelInput ? mcpTokenLabelInput.value.trim() : "Agent Token";
        const scope = mcpTokenScopeInput ? mcpTokenScopeInput.value : "write";
        const expVal = mcpTokenExpiryInput ? mcpTokenExpiryInput.value : "none";
        const expiresInDays = expVal !== "none" ? Number(expVal) : null;

        if (mcpGenerateBtn) mcpGenerateBtn.disabled = true;
        if (mcpFeedback) {
            mcpFeedback.textContent = "Generating secure MCP token...";
            mcpFeedback.style.color = "#888888";
        }
        try {
            const created = await window.EasyThereFirebase.createMcpToken(label, {
                scope: scope,
                expiresInDays: expiresInDays
            });
            if (mcpGeneratedTokenEl) mcpGeneratedTokenEl.textContent = created.token;
            if (mcpConfigSnippetEl) mcpConfigSnippetEl.textContent = buildMcpClientConfig(created.token);
            if (mcpIcsUrlEl) mcpIcsUrlEl.textContent = `${window.location.origin}/api/ics?token=${encodeURIComponent(created.token)}`;
            if (mcpSecretBox) mcpSecretBox.classList.remove("hidden");
            if (mcpFeedback) {
                mcpFeedback.textContent = `Token "${created.label}" created (${created.scope}). Copy it now — it won't be shown again.`;
                mcpFeedback.style.color = "#4ade80";
            }
            await refreshMcpUI();
        } catch (err) {
            if (mcpFeedback) {
                mcpFeedback.textContent = err.message || "Failed to generate MCP token.";
                mcpFeedback.style.color = "#f87171";
            }
        } finally {
            if (mcpGenerateBtn) mcpGenerateBtn.disabled = false;
        }
    });
}

if (ghForm) {
    ghForm.addEventListener("submit", function(e) {
        e.preventDefault();
        if (ghInput) {
            connectGitHub(ghInput.value, ghPatInput ? ghPatInput.value : "");
        }
    });
}

if (ghDisconnectBtn) {
    ghDisconnectBtn.addEventListener("click", disconnectGitHub);
}

if (exportJsonBtn) {
    exportJsonBtn.addEventListener("click", function() {
        if (window.EasyThereBackup) {
            window.EasyThereBackup.exportJsonBackup();
            if (backupFeedback) {
                backupFeedback.textContent = "Exported full JSON backup.";
                backupFeedback.style.color = "#4ade80";
            }
        }
    });
}

if (exportMdBtn) {
    exportMdBtn.addEventListener("click", function() {
        if (window.EasyThereBackup) {
            window.EasyThereBackup.exportMarkdownBundle();
            if (backupFeedback) {
                backupFeedback.textContent = "Exported Markdown bundle.";
                backupFeedback.style.color = "#4ade80";
            }
        }
    });
}

if (importJsonInput) {
    importJsonInput.addEventListener("change", function(e) {
        const file = e.target.files && e.target.files[0];
        if (!file || !window.EasyThereBackup) return;
        const reader = new FileReader();
        reader.onload = async function() {
            try {
                const counts = await window.EasyThereBackup.importJsonBackup(String(reader.result || ""));
                if (backupFeedback) {
                    backupFeedback.textContent = `Imported ${counts.todos} to-dos, ${counts.projects} projects, and ${counts.notes} notes.`;
                    backupFeedback.style.color = "#4ade80";
                }
            } catch (err) {
                if (backupFeedback) {
                    backupFeedback.textContent = err.message || "Failed to import JSON backup.";
                    backupFeedback.style.color = "#f87171";
                }
            }
            importJsonInput.value = "";
        };
        reader.readAsText(file);
    });
}

if (window.EasyThereFirebase) {
    window.EasyThereFirebase.onUserChanged(async function(user) {
        updateFirebaseUI(user);
        await refreshMcpUI(user);
        if (user) {
            const cloudIntegrations = await window.EasyThereFirebase.fetchIntegrationsFromCloud();
            if (cloudIntegrations) {
                if (cloudIntegrations.github) {
                    localStorage.setItem("easy_there_github_data", JSON.stringify(cloudIntegrations.github));
                }
                if (cloudIntegrations.gcal && typeof cloudIntegrations.gcal === "object") {
                    localStorage.setItem("easy_there_gcal_connected", cloudIntegrations.gcal.connected ? "true" : "false");
                    if (cloudIntegrations.gcal.connected && cloudIntegrations.gcal.events && typeof cloudIntegrations.gcal.events === "object") {
                        localStorage.setItem("easy_there_gcal_events", JSON.stringify(cloudIntegrations.gcal.events));
                    } else if (!cloudIntegrations.gcal.connected) {
                        localStorage.removeItem("easy_there_gcal_events");
                    }
                }
                updateGitHubUI();
                updateUI();
            }
        }
        refreshPushUI();
    });
}

document.addEventListener("easythere:integrations-updated", function() {
    updateGitHubUI();
    updateUI();
});

const pushStatusBadge = document.getElementById("push-status-badge");
const pushEnableBtn = document.getElementById("push-enable-btn");
const pushTestBtn = document.getElementById("push-test-btn");
const pushDisableBtn = document.getElementById("push-disable-btn");
const pushSoundToggle = document.getElementById("push-sound-toggle");
const pushFeedback = document.getElementById("push-feedback");

async function refreshPushUI() {
    if (!pushStatusBadge || !window.EasyThereNotifications) return;
    const state = await window.EasyThereNotifications.getPushState();

    if (pushSoundToggle) {
        pushSoundToggle.textContent = `Sound Chime: ${state.soundEnabled ? "On" : "Off"}`;
    }

    if (state.desktop) {
        pushStatusBadge.textContent = "Active (Desktop)";
        pushStatusBadge.className = "status-badge connected";
        if (pushEnableBtn) pushEnableBtn.classList.add("hidden");
        if (pushDisableBtn) pushDisableBtn.classList.add("hidden");
        const notifCardTitle = document.querySelector("#notifications-card h2");
        const notifCardDesc = document.querySelector("#notifications-card .integration-desc");
        if (notifCardTitle) notifCardTitle.textContent = "Desktop Notifications";
        if (notifCardDesc) notifCardDesc.textContent = "Native Linux notifications run automatically in the background while Easy There is in the system tray.";
        if (pushFeedback) {
            pushFeedback.textContent = "Ready — notifications appear even when the window is closed to tray.";
            pushFeedback.style.color = "#4ade80";
        }
        return;
    }

    if (state.isIosNonStandalone) {
        pushStatusBadge.textContent = "Install PWA on iOS";
        pushStatusBadge.className = "status-badge disconnected";
        if (pushEnableBtn) pushEnableBtn.classList.remove("hidden");
        if (pushDisableBtn) pushDisableBtn.classList.add("hidden");
        if (pushFeedback && !pushFeedback.textContent) {
            pushFeedback.textContent = "On iOS, tap Share -> Add to Home Screen first to unlock OS Web Push.";
            pushFeedback.style.color = "#888888";
        }
        return;
    }

    if (!state.supported) {
        pushStatusBadge.textContent = "In-App Only";
        pushStatusBadge.className = "status-badge disconnected";
        if (pushEnableBtn) pushEnableBtn.disabled = true;
        if (pushDisableBtn) pushDisableBtn.classList.add("hidden");
        return;
    }

    if (state.subscribed && state.permission === "granted") {
        pushStatusBadge.textContent = `Active (${state.platform})`;
        pushStatusBadge.className = "status-badge connected";
        if (pushEnableBtn) pushEnableBtn.classList.add("hidden");
        if (pushDisableBtn) pushDisableBtn.classList.remove("hidden");
    } else if (state.permission === "granted") {
        pushStatusBadge.textContent = `OS Active (${state.platform})`;
        pushStatusBadge.className = "status-badge connected";
        if (pushEnableBtn) {
            pushEnableBtn.classList.remove("hidden");
            pushEnableBtn.disabled = false;
            pushEnableBtn.textContent = "Retry Closed-App Push";
        }
        if (pushDisableBtn) pushDisableBtn.classList.add("hidden");
    } else if (state.permission === "denied") {
        pushStatusBadge.textContent = "Blocked";
        pushStatusBadge.className = "status-badge disconnected";
        if (pushEnableBtn) pushEnableBtn.classList.remove("hidden");
        if (pushDisableBtn) pushDisableBtn.classList.add("hidden");
        if (pushFeedback) {
            pushFeedback.textContent = "Notifications are blocked in your browser settings.";
            pushFeedback.style.color = "#f87171";
        }
    } else {
        pushStatusBadge.textContent = "Disabled";
        pushStatusBadge.className = "status-badge disconnected";
        if (pushEnableBtn) {
            pushEnableBtn.classList.remove("hidden");
            pushEnableBtn.disabled = false;
        }
        if (pushDisableBtn) pushDisableBtn.classList.add("hidden");
    }
}

if (pushEnableBtn) {
    pushEnableBtn.addEventListener("click", async function() {
        if (!window.EasyThereNotifications) return;
        pushEnableBtn.disabled = true;
        if (pushFeedback) {
            pushFeedback.textContent = "Registering push subscription...";
            pushFeedback.style.color = "#888888";
        }
        try {
            const res = await window.EasyThereNotifications.enablePushNotifications();
            if (pushFeedback) {
                if (res && res.subscribed) {
                    pushFeedback.textContent = "Cross-OS background push notifications enabled for this device.";
                    pushFeedback.style.color = "#4ade80";
                } else if (res && res.osGranted) {
                    pushFeedback.textContent = res.hint || "OS notifications enabled while open.";
                    pushFeedback.style.color = "#fbbf24";
                }
            }
            await refreshPushUI();
        } catch (err) {
            pushEnableBtn.disabled = false;
            if (pushFeedback) {
                pushFeedback.textContent = err.message || "Failed to enable push notifications.";
                pushFeedback.style.color = "#f87171";
            }
        }
    });
}

if (pushDisableBtn) {
    pushDisableBtn.addEventListener("click", async function() {
        if (!window.EasyThereNotifications) return;
        await window.EasyThereNotifications.disablePushNotifications();
        if (pushFeedback) {
            pushFeedback.textContent = "Disabled background push on this device.";
            pushFeedback.style.color = "#888888";
        }
        await refreshPushUI();
    });
}

if (pushTestBtn) {
    pushTestBtn.addEventListener("click", async function() {
        if (!window.EasyThereNotifications) return;
        pushTestBtn.disabled = true;
        try {
            const res = await window.EasyThereNotifications.sendTestPush();
            if (pushFeedback) {
                pushFeedback.textContent = res.localOnly
                    ? "Local toast & chime preview triggered."
                    : `Sent Web Push to ${res.sent} device(s).`;
                pushFeedback.style.color = "#4ade80";
            }
        } catch (err) {
            if (pushFeedback) {
                pushFeedback.textContent = err.message || "Failed to send test push.";
                pushFeedback.style.color = "#f87171";
            }
        } finally {
            pushTestBtn.disabled = false;
        }
    });
}

if (pushSoundToggle) {
    pushSoundToggle.addEventListener("click", function() {
        if (!window.EasyThereNotifications) return;
        window.EasyThereNotifications.setSoundEnabled(!window.EasyThereNotifications.getSoundEnabled());
        refreshPushUI();
    });
}

document.addEventListener("easythere:push-changed", refreshPushUI);

updateUI();
updateGitHubUI();
refreshMcpUI();
refreshPushUI();
