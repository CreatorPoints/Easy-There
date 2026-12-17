const connectBtn = document.getElementById("gcal-connect-btn");
const disconnectBtn = document.getElementById("gcal-disconnect-btn");
const statusBadge = document.getElementById("gcal-status-badge");
const feedbackMsg = document.getElementById("gcal-feedback");

const fbLoginBtn = document.getElementById("firebase-login-btn");
const fbLogoutBtn = document.getElementById("firebase-logout-btn");
const fbStatusBadge = document.getElementById("firebase-status-badge");
const fbFeedback = document.getElementById("firebase-feedback");

function updateUI() {
    const isConnected = window.EasyThereFirebase ? window.EasyThereFirebase.isGoogleCalendarConnected() : (localStorage.getItem("easy_there_gcal_connected") === "true");

    if (isConnected) {
        statusBadge.textContent = "Connected";
        statusBadge.className = "status-badge connected";
        connectBtn.textContent = "Sync Now";
        disconnectBtn.classList.remove("hidden");
        feedbackMsg.textContent = "Google Calendar is connected and synchronized with your primary calendar.";
        feedbackMsg.style.color = "#4ade80";
    } else {
        statusBadge.textContent = "Disconnected";
        statusBadge.className = "status-badge disconnected";
        connectBtn.textContent = "Connect Google Calendar";
        disconnectBtn.classList.add("hidden");
        feedbackMsg.textContent = "";
    }
}

function updateFirebaseUI(user) {
    if (!fbStatusBadge) return;
    if (user) {
        fbStatusBadge.textContent = "Signed In";
        fbStatusBadge.className = "status-badge connected";
        if (fbLoginBtn) fbLoginBtn.classList.add("hidden");
        if (fbLogoutBtn) fbLogoutBtn.classList.remove("hidden");
        if (fbFeedback) {
            fbFeedback.textContent = `Connected as ${user.displayName || user.email}`;
            fbFeedback.style.color = "#4ade80";
        }
    } else {
        fbStatusBadge.textContent = "Signed Out";
        fbStatusBadge.className = "status-badge disconnected";
        if (fbLoginBtn) fbLoginBtn.classList.remove("hidden");
        if (fbLogoutBtn) fbLogoutBtn.classList.add("hidden");
        if (fbFeedback) {
            fbFeedback.textContent = "";
        }
    }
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
            feedbackMsg.innerHTML = err.message.replace(
                /(https?:\/\/[^\s]+)/g,
                '<a href="$1" target="_blank" rel="noopener" style="color: #60a5fa; text-decoration: underline;">Enable Google Calendar API</a>'
            );
            feedbackMsg.style.color = "#f87171";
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

const ghForm = document.getElementById("github-form");
const ghInput = document.getElementById("github-username-input");
const ghConnectBtn = document.getElementById("github-connect-btn");
const ghDisconnectBtn = document.getElementById("github-disconnect-btn");
const ghStatusBadge = document.getElementById("github-status-badge");
const ghFeedback = document.getElementById("github-feedback");
const ghPreview = document.getElementById("github-repos-preview");

const mcpStatusBadge = document.getElementById("mcp-status-badge");
const mcpEndpointUrlEl = document.getElementById("mcp-endpoint-url");
const mcpCopyUrlBtn = document.getElementById("mcp-copy-url-btn");
const mcpTokenForm = document.getElementById("mcp-token-form");
const mcpTokenLabelInput = document.getElementById("mcp-token-label-input");
const mcpGenerateBtn = document.getElementById("mcp-generate-btn");
const mcpFeedback = document.getElementById("mcp-feedback");
const mcpSecretBox = document.getElementById("mcp-secret-box");
const mcpGeneratedTokenEl = document.getElementById("mcp-generated-token");
const mcpCopyTokenBtn = document.getElementById("mcp-copy-token-btn");
const mcpConfigSnippetEl = document.getElementById("mcp-config-snippet");
const mcpCopyConfigBtn = document.getElementById("mcp-copy-config-btn");
const mcpTokensListEl = document.getElementById("mcp-tokens-list");

function getStoredGitHubData() {
    try {
        const raw = localStorage.getItem("easy_there_github_data");
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function updateGitHubUI() {
    if (!ghStatusBadge) return;
    const data = getStoredGitHubData();
    if (data && data.username) {
        ghStatusBadge.textContent = `@${data.username}`;
        ghStatusBadge.className = "status-badge connected";
        if (ghInput) ghInput.value = data.username;
        if (ghConnectBtn) ghConnectBtn.textContent = "Refresh Repos";
        if (ghDisconnectBtn) ghDisconnectBtn.classList.remove("hidden");
        if (ghFeedback) {
            ghFeedback.textContent = `Connected to GitHub as @${data.username}. Loaded ${data.repos ? data.repos.length : 0} repositories.`;
            ghFeedback.style.color = "#4ade80";
        }
        if (ghPreview && Array.isArray(data.repos) && data.repos.length > 0) {
            ghPreview.classList.remove("hidden");
            ghPreview.innerHTML = data.repos.slice(0, 8).map(r => `
                <div class="github-repo-chip">
                    <div class="github-repo-top">
                        <span class="github-repo-name">${r.name}</span>
                        <span class="github-repo-meta">${r.language || 'Code'}${r.stars ? ` ★${r.stars}` : ''}</span>
                    </div>
                    <span class="github-repo-desc">${r.description ? r.description.slice(0, 60) : 'No description'}</span>
                </div>
            `).join("");
        }
    } else {
        ghStatusBadge.textContent = "Disconnected";
        ghStatusBadge.className = "status-badge disconnected";
        if (ghInput) ghInput.value = "";
        if (ghConnectBtn) ghConnectBtn.textContent = "Connect";
        if (ghDisconnectBtn) ghDisconnectBtn.classList.add("hidden");
        if (ghFeedback) ghFeedback.textContent = "";
        if (ghPreview) {
            ghPreview.classList.add("hidden");
            ghPreview.innerHTML = "";
        }
    }
}

async function connectGitHub(username) {
    const cleanUser = username.trim().replace(/^@/, "");
    if (!cleanUser) return;
    if (ghFeedback) {
        ghFeedback.textContent = `Fetching public repositories for @${cleanUser}...`;
        ghFeedback.style.color = "#888888";
    }
    try {
        const res = await fetch(`https://api.github.com/users/${encodeURIComponent(cleanUser)}/repos?sort=updated&per_page=8`);
        if (!res.ok) {
            throw new Error(`GitHub user "${cleanUser}" not found`);
        }
        const repos = await res.json();
        const simplifiedRepos = Array.isArray(repos) ? repos.map(r => ({
            name: r.name,
            description: r.description || "",
            language: r.language || "",
            stars: r.stargazers_count || 0,
            updatedAt: r.updated_at || ""
        })) : [];

        const ghData = {
            username: cleanUser,
            repos: simplifiedRepos,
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
            mcpTokensListEl.innerHTML = "";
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
        mcpTokensListEl.innerHTML = "";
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
                labelEl.textContent = item.label;

                const metaEl = document.createElement("span");
                metaEl.className = "mcp-token-meta";
                const datePart = item.createdAtIso ? ` • ${item.createdAtIso.slice(0, 10)}` : "";
                metaEl.textContent = `${item.prefix}${datePart}`;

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

if (mcpTokenForm) {
    mcpTokenForm.addEventListener("submit", async function(e) {
        e.preventDefault();
        if (!window.EasyThereFirebase || !window.EasyThereFirebase.createMcpToken) return;
        const label = mcpTokenLabelInput ? mcpTokenLabelInput.value.trim() : "Agent Token";
        if (mcpGenerateBtn) mcpGenerateBtn.disabled = true;
        if (mcpFeedback) {
            mcpFeedback.textContent = "Generating secure MCP token...";
            mcpFeedback.style.color = "#888888";
        }
        try {
            const created = await window.EasyThereFirebase.createMcpToken(label);
            if (mcpGeneratedTokenEl) mcpGeneratedTokenEl.textContent = created.token;
            if (mcpConfigSnippetEl) mcpConfigSnippetEl.textContent = buildMcpClientConfig(created.token);
            if (mcpSecretBox) mcpSecretBox.classList.remove("hidden");
            if (mcpFeedback) {
                mcpFeedback.textContent = `Token "${created.label}" created. Copy it now — it won't be shown again.`;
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
            connectGitHub(ghInput.value);
        }
    });
}

if (ghDisconnectBtn) {
    ghDisconnectBtn.addEventListener("click", disconnectGitHub);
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
                updateGitHubUI();
            }
        }
    });
}

updateUI();
updateGitHubUI();
refreshMcpUI();
