const fsHelper = require('./_firestore.js');

const ALLOWED_MODELS = new Set([
    'openai/gpt-4o-mini',
    'google/gemini-4-hydrogen',
    'openai/gpt-6.2-sol',
    'google/gemini-4-neon',
    'anthropic/claude-fable-5.2'
]);

const rateWindowByUser = new Map();

function evaluateRateTimestamps(timestamps, now) {
    const recentHour = timestamps.filter(ts => Number.isFinite(ts) && now - ts < 3600000);
    const recentMinute = recentHour.filter(ts => now - ts < 60000);
    if (recentMinute.length >= 25) {
        return { allowed: false, retryAfter: 60, recentHour };
    }
    if (recentHour.length >= 200) {
        return { allowed: false, retryAfter: 300, recentHour };
    }
    recentHour.push(now);
    return { allowed: true, retryAfter: 0, recentHour };
}

async function checkRateLimit(uid) {
    const now = Date.now();
    const sa = fsHelper.getServiceAccountConfig();
    if (sa) {
        try {
            const accessToken = await fsHelper.getAccessToken(sa);
            const projectId = sa.project_id || fsHelper.PROJECT_ID;
            const docPath = `users/${encodeURIComponent(uid)}/rate_limits/ai`;
            const existing = await fsHelper.getDoc(projectId, accessToken, docPath);
            const prevList = existing && existing.data && Array.isArray(existing.data.timestamps)
                ? existing.data.timestamps
                : [];
            const verdict = evaluateRateTimestamps(prevList, now);
            if (!verdict.allowed) {
                return { allowed: false, retryAfter: verdict.retryAfter };
            }
            await fsHelper.patchDoc(
                projectId,
                accessToken,
                docPath,
                { timestamps: verdict.recentHour, updatedAt: new Date(now).toISOString() },
                existing ? existing.updateTime : undefined
            );
            return { allowed: true, retryAfter: 0 };
        } catch (e) {}
    }

    const record = rateWindowByUser.get(uid) || [];
    const fallbackVerdict = evaluateRateTimestamps(record, now);
    rateWindowByUser.set(uid, fallbackVerdict.recentHour);
    return { allowed: fallbackVerdict.allowed, retryAfter: fallbackVerdict.retryAfter };
}

function isSafePublicHttpUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
        const host = u.hostname.toLowerCase();
        if (
            host === 'localhost' ||
            host === '0.0.0.0' ||
            host.endsWith('.local') ||
            host.endsWith('.internal') ||
            host.startsWith('127.') ||
            host.startsWith('10.') ||
            host.startsWith('192.168.') ||
            host.startsWith('169.254.') ||
            /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
            host === '[::1]' ||
            host === '::1'
        ) {
            return false;
        }
        return true;
    } catch (e) {
        return false;
    }
}

function stripHtml(html) {
    return String(html || '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

async function performWebSearch(query) {
    if (!query || typeof query !== 'string' || !query.trim()) return [];
    const cleanQ = query.trim().slice(0, 150);
    const results = [];

    const urlMatches = cleanQ.match(/https?:\/\/[^\s]+/gi) || [];
    for (const rawUrl of urlMatches.slice(0, 2)) {
        if (!isSafePublicHttpUrl(rawUrl)) continue;
        try {
            const pageRes = await fetch(rawUrl, {
                headers: { 'User-Agent': 'EasyThereAI/2.0' },
                signal: AbortSignal.timeout(3500)
            });
            if (pageRes.ok) {
                const ctype = pageRes.headers.get('content-type') || '';
                if (ctype.includes('text/') || ctype.includes('json')) {
                    const txt = stripHtml(await pageRes.text()).slice(0, 3000);
                    if (txt) {
                        results.push({ title: rawUrl, snippet: txt, url: rawUrl });
                    }
                }
            }
        } catch (e) {}
    }

    try {
        const htmlUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQ)}`;
        const htmlRes = await fetch(htmlUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) EasyThereAI/2.0' },
            signal: AbortSignal.timeout(4000)
        });
        if (htmlRes.ok) {
            const html = await htmlRes.text();
            const linkRegex = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
            const snipRegex = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
            const links = [];
            const snips = [];
            let m;
            while ((m = linkRegex.exec(html)) !== null && links.length < 5) {
                links.push({ url: m[1], title: stripHtml(m[2]) });
            }
            while ((m = snipRegex.exec(html)) !== null && snips.length < 5) {
                snips.push(stripHtml(m[1]));
            }
            links.forEach((lnk, idx) => {
                let targetUrl = lnk.url;
                const uddg = targetUrl.match(/uddg=([^&]+)/);
                if (uddg) {
                    try { targetUrl = decodeURIComponent(uddg[1]); } catch (e) {}
                }
                if (lnk.title && targetUrl) {
                    results.push({ title: lnk.title, snippet: snips[idx] || '', url: targetUrl });
                }
            });
        }
    } catch (e) {}

    if (results.length < 2) {
        try {
            const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQ)}&format=json&no_html=1&skip_disambig=1`;
            const ddgRes = await fetch(ddgUrl, {
                headers: { 'User-Agent': 'EasyThereAI/2.0' },
                signal: AbortSignal.timeout(3000)
            });
            if (ddgRes.ok) {
                const data = await ddgRes.json();
                if (data.AbstractText) {
                    results.push({
                        title: data.Heading || cleanQ,
                        snippet: data.AbstractText,
                        url: data.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(cleanQ)}`
                    });
                }
            }
        } catch (e) {}
    }

    try {
        const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQ)}&format=json&utf8=1&srlimit=2`;
        const wikiRes = await fetch(wikiUrl, {
            headers: { 'User-Agent': 'EasyThereAI/2.0' },
            signal: AbortSignal.timeout(3000)
        });
        if (wikiRes.ok) {
            const data = await wikiRes.json();
            if (Array.isArray(data.query?.search)) {
                data.query.search.forEach(item => {
                    results.push({
                        title: item.title,
                        snippet: item.snippet.replace(/<[^>]+>/g, ''),
                        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`
                    });
                });
            }
        }
    } catch (e) {}

    return results.slice(0, 7);
}

function formatSchedule(todayStr, manual, gcal) {
    const combined = {};
    const todayDate = new Date(todayStr || Date.now());
    const pastCutoff = new Date(todayDate);
    pastCutoff.setDate(pastCutoff.getDate() - 7);
    const futureCutoff = new Date(todayDate);
    futureCutoff.setDate(futureCutoff.getDate() + 45);

    const pastIso = pastCutoff.toISOString().slice(0, 10);
    const futureIso = futureCutoff.toISOString().slice(0, 10);

    function addEvents(sourceMap, sourceName) {
        for (const [date, list] of Object.entries(sourceMap || {})) {
            if (date < pastIso || date > futureIso) continue;
            if (!combined[date]) combined[date] = [];
            if (Array.isArray(list)) {
                list.forEach(item => {
                    const idPart = item && item.id ? `[id:${item.id}] ` : '';
                    const title = typeof item === 'string' ? item : (item.title || item.text || 'Event');
                    const time = typeof item === 'string' ? 'All Day' : (item.time || 'All Day');
                    const tz = item && item.timezone ? ` ${item.timezone}` : '';
                    const rec = item && item.recurrence && item.recurrence !== 'none' ? ` [${item.recurrence}]` : '';
                    combined[date].push(`${idPart}[${time}${tz}] ${title}${rec} (${sourceName})`);
                });
            }
        }
    }

    addEvents(manual, 'Manual');
    addEvents(gcal, 'GCal');

    const sortedDates = Object.keys(combined).sort();
    if (sortedDates.length === 0) return 'No events in window.';

    return sortedDates.map(d => {
        const tag = d === todayStr ? `${d} (TODAY)` : d;
        return `${tag}: ${combined[d].join('; ')}`;
    }).join('\n');
}

function formatTodos(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    return list.slice(0, 60).map(item => {
        if (typeof item === 'string') return `[ ] ${item}`;
        const st = item.completed ? '[x]' : '[ ]';
        const idPart = item.id ? `(${item.id}) ` : '';
        const meta = [
            item.priority && item.priority !== 'medium' ? item.priority : null,
            item.dueDate ? `due ${item.dueDate}` : null,
            item.recurrence && item.recurrence !== 'none' ? item.recurrence : null
        ].filter(Boolean).join(', ');
        return `${st} ${idPart}${item.text || ''}${meta ? ` [${meta}]` : ''}`;
    }).join('; ');
}

function formatProjects(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    return list.filter(p => (p.status || 'active') !== 'archived').slice(0, 25).map(p => {
        const title = p.title || p.name || 'Untitled';
        const slugPart = p.slug ? `/projects/${p.slug}` : '';
        const meta = [
            slugPart,
            p.status || 'active',
            `${p.priority || 'medium'} priority`,
            p.dueDate ? `due ${p.dueDate}` : null,
            Array.isArray(p.tags) && p.tags.length > 0 ? `tags: ${p.tags.join(', ')}` : null
        ].filter(Boolean).join(' | ');
        const desc = p.description ? ` (${p.description})` : '';
        const links = p.links && typeof p.links === 'object'
            ? [
                p.links.repoUrl ? `Repo: ${p.links.repoUrl}` : null,
                p.links.liveUrl ? `Live: ${p.links.liveUrl}` : null,
                p.links.docsUrl ? `Docs: ${p.links.docsUrl}` : null
            ].filter(Boolean).join(' | ')
            : '';
        const linksStr = links ? ` [Links: ${links}]` : '';
        const tasks = Array.isArray(p.tasks) ? p.tasks : [];
        const taskStr = tasks.length > 0 ? ` [Tasks: ${tasks.map(t => {
            const st = t.completed || t.status === 'done' ? '[x]' : (t.status === 'in_progress' ? '[~]' : '[ ]');
            const extra = [
                t.dueDate ? `due ${t.dueDate}` : null,
                t.url ? `url: ${t.url}` : null,
                t.notes ? `notes: ${String(t.notes).slice(0, 200)}` : null
            ].filter(Boolean).join(', ');
            return `${st} ${t.text}${extra ? ` (${extra})` : ''}`;
        }).join('; ')}]` : '';
        const notesSnippet = p.notes && typeof p.notes === 'string' && p.notes.trim() ? ` [Notes: ${p.notes.trim().slice(0, 3000)}]` : '';
        return `${title} [${meta}]${desc}${linksStr}${taskStr}${notesSnippet}`;
    }).join('\n');
}

function formatNotes(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    return list.slice(0, 20).map(n => {
        const folder = n.folder || 'General';
        const tags = Array.isArray(n.tags) && n.tags.length ? ` [${n.tags.join(', ')}]` : '';
        const snippet = String(n.content || '').trim().slice(0, 300);
        return `- (${n.id || ''}) ${n.title || 'Untitled'} [${folder}]${tags}${snippet ? `: ${snippet}` : ''}`;
    }).join('\n');
}

function formatMemories(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    return list.slice(0, 50).map(m => `- ${typeof m === 'string' ? m.slice(0, 250) : String(m?.text || '').slice(0, 250)}`).join('\n');
}

function formatGitHub(gh) {
    if (!gh || !gh.username) return 'Disconnected.';
    const repos = Array.isArray(gh.repos) ? gh.repos : [];
    const repoStr = repos.slice(0, 12).map(r => `${r.name}${r.private ? ' [private]' : ''} (${r.language || 'Code'}, ${r.stars || 0}★)`).join(', ');
    const issues = Array.isArray(gh.issues) ? gh.issues : [];
    const issueStr = issues.length > 0 ? ` | Open Issues/PRs: ${issues.slice(0, 8).map(i => `${i.repo}#${i.number} ${i.title}`).join('; ')}` : '';
    return `@${gh.username} repos: ${repoStr || 'none'}${issueStr}`;
}

const META_MARKER = '```easythere-meta';

function pushStreamChunk(delta, state) {
    if (!delta) return '';
    state.raw += delta;
    if (state.inMeta) return '';

    const markerIdx = state.raw.indexOf(META_MARKER);
    if (markerIdx !== -1) {
        state.inMeta = true;
        const visiblePart = state.raw.slice(state.emittedUpTo, markerIdx);
        state.emittedUpTo = markerIdx;
        return visiblePart.replace(/\s+$/, '');
    }

    const safeEnd = Math.max(state.emittedUpTo, state.raw.length - META_MARKER.length);
    if (safeEnd <= state.emittedUpTo) return '';
    const emit = state.raw.slice(state.emittedUpTo, safeEnd);
    state.emittedUpTo = safeEnd;
    return emit;
}

function flushStreamTail(state) {
    if (state.inMeta) return '';
    const remaining = state.raw.slice(state.emittedUpTo);
    state.emittedUpTo = state.raw.length;
    return remaining;
}

function parseMetaEnvelope(rawText) {
    const raw = String(rawText || '');
    const markerIdx = raw.indexOf(META_MARKER);
    if (markerIdx !== -1) {
        const message = raw.slice(0, markerIdx).trim();
        const after = raw.slice(markerIdx + META_MARKER.length);
        const endFence = after.indexOf('```');
        const jsonCandidate = (endFence !== -1 ? after.slice(0, endFence) : after).trim();
        let meta = {};
        try {
            meta = JSON.parse(jsonCandidate);
        } catch (e) {
            const m = jsonCandidate.match(/\{[\s\S]*\}/);
            if (m) {
                try { meta = JSON.parse(m[0]); } catch (e2) {}
            }
        }
        return { message, meta };
    }

    const trimmed = raw.trim();
    if (trimmed.startsWith('{') && /"message"\s*:/.test(trimmed)) {
        try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed.message === 'string') {
                return { message: parsed.message, meta: parsed };
            }
        } catch (e) {}
    }

    return { message: trimmed, meta: {} };
}

module.exports = async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const authUser = await fsHelper.verifyFirebaseIdToken(req.headers.authorization).catch(() => null);
    if (!authUser || !authUser.uid) {
        return res.status(401).json({ error: 'Sign in with Google to use Easy There AI.' });
    }

    const limitStatus = await checkRateLimit(authUser.uid);
    if (!limitStatus.allowed) {
        res.setHeader('Retry-After', String(limitStatus.retryAfter));
        return res.status(429).json({ error: 'Rate limit exceeded. Please wait before sending another request.' });
    }

    const apiKey = process.env.HC_API_KEY;
    if (!apiKey) {
        return res.status(500).json({ error: 'AI key not configured on server' });
    }

    const {
        prompt,
        currentDate,
        currentTime,
        currentDayOfWeek,
        timezone,
        currentPage,
        selectedDate,
        calendarEvents,
        gcalEvents,
        todos,
        projects,
        notes,
        history,
        personality,
        customPersonality,
        model,
        memories,
        file,
        webSearch,
        githubData
    } = req.body || {};

    if ((!prompt || typeof prompt !== 'string' || !prompt.trim()) && (!file || typeof file !== 'object')) {
        return res.status(400).json({ error: 'Prompt or file is required' });
    }

    const selectedModel = ALLOWED_MODELS.has(model) ? model : 'openai/gpt-4o-mini';
    const sanitizedPrompt = (prompt && typeof prompt === 'string')
        ? prompt.trim().slice(0, 4000)
        : (file && file.name ? `Analyze the attached file ${file.name}` : '');

    let personalityInstruction = 'Helpful, structured, clear, and direct.';
    if (personality === 'concise') {
        personalityInstruction = 'Extremely concise, minimal words, zero conversational filler.';
    } else if (personality === 'technical') {
        personalityInstruction = 'Technically precise, engineering-focused, exact code/data.';
    } else if (personality === 'casual') {
        personalityInstruction = 'Friendly, casual, approachable teammate tone.';
    } else if (personality === 'custom' && customPersonality) {
        personalityInstruction = String(customPersonality).slice(0, 400);
    }
    if (personality !== 'custom' && customPersonality && typeof customPersonality === 'string' && customPersonality.trim()) {
        personalityInstruction += ` Guidance: ${customPersonality.trim().slice(0, 250)}`;
    }

    const shouldSearchWeb = Boolean(webSearch) ||
        /\b(search the web|search online|search google|web search|latest news|current weather)\b/i.test(sanitizedPrompt) ||
        /https?:\/\/[^\s]+/i.test(sanitizedPrompt);

    let webSearchResults = [];
    if (shouldSearchWeb) {
        webSearchResults = await performWebSearch(sanitizedPrompt);
    }

    const webSearchText = webSearchResults.length > 0
        ? webSearchResults.map((r, i) => `${i + 1}. [${r.title}](${r.url})\n   ${r.snippet}`).join('\n\n')
        : '';

    const todayVal = currentDate || new Date().toISOString().slice(0, 10);
    const scheduleText = formatSchedule(todayVal, calendarEvents, gcalEvents);
    const todosText = formatTodos(todos);
    const projectsText = formatProjects(projects);
    const notesText = formatNotes(notes);
    const memoriesText = formatMemories(memories);
    const githubText = formatGitHub(githubData);

    const systemPrompt = `You are Easy There AI, assistant embedded in user's personal productivity workspace.
Tone: ${personalityInstruction}
Context: Date: ${todayVal} (${currentDayOfWeek || ''}), Time: ${currentTime || ''}, Timezone: ${timezone || 'UTC'}, Page: ${currentPage || 'Planner'}${selectedDate ? `, SelectedDate: ${selectedDate}` : ''}

Domain Knowledge:
- Hack Club: global nonprofit for high school coders founded by Zach Latta.
- YSWS ("You Ship, We Ship"): ship real projects, get free hardware/grants. Programs: Blot, Sprig, OnBoard, Boreal, Nest, Arcade & High Seas, Juice, Outernet, Hack Club Bank.

User State:
- Memories: ${memoriesText}
- Schedule (-7d/+45d): ${scheduleText}
- To-Dos: ${todosText}
- Projects: ${projectsText}
- Notes: ${notesText}
- GitHub: ${githubText}
${webSearchText ? `\nLive Search Results:\n${webSearchText}\n` : ''}
Rules:
1. Write your complete Markdown reply directly first (never wrap the whole reply in JSON). Supports lists, tables, code blocks, LaTeX ($math$, $$math$$), and Mermaid (\`\`\`mermaid).
2. At the very end of your response, append a single metadata block using this exact fence:
\`\`\`easythere-meta
{
  "actions": [],
  "chatTitle": "Concise 2-5 word topic title",
  "newMemory": null,
  "forgetMemory": null,
  "webSearchUsed": false
}
\`\`\`
Allowed "actions" items:
- {"type": "create_todo", "text": "...", "priority": "low|medium|high", "dueDate": "YYYY-MM-DD", "recurrence": "none|daily|weekly|monthly"}
- {"type": "toggle_todo", "id": "todo_...", "text": "...", "completed": true}
- {"type": "update_todo", "id": "todo_...", "text": "...", "priority": "high", "dueDate": "YYYY-MM-DD"}
- {"type": "delete_todo", "id": "todo_..."}
- {"type": "create_event", "title": "...", "date": "YYYY-MM-DD", "time": "HH:MM AM/PM - HH:MM AM/PM", "startMinutes": 540, "endMinutes": 600, "recurrence": "none|daily|weekly|monthly", "notes": "..."}
- {"type": "update_event", "id": "evt_...", "date": "YYYY-MM-DD", "title": "...", "time": "...", "startMinutes": 540, "endMinutes": 600}
- {"type": "delete_event", "id": "evt_...", "date": "YYYY-MM-DD"}
- {"type": "create_project", "title": "...", "description": "...", "priority": "low|medium|high", "dueDate": "YYYY-MM-DD", "tags": ["..."]}
- {"type": "update_project", "project": "slug-or-title", "status": "planning|active|paused|completed|archived", "priority": "low|medium|high", "dueDate": "YYYY-MM-DD", "appendNotes": "..."}
- {"type": "add_project_task", "project": "slug-or-title", "text": "...", "priority": "low|medium|high", "dueDate": "YYYY-MM-DD"}
- {"type": "toggle_project_task", "project": "slug-or-title", "task": "task-id-or-text", "completed": true}
- {"type": "create_note", "title": "...", "folder": "...", "tags": ["..."], "content": "..."}
3. Questions: Answer directly and thoroughly using schedule, to-dos, projects (including links, tasks, notes), notes, or GitHub. Resolve pronouns from history.
4. Multi-step Actions: Emit all needed actions in "actions" (or [] if none). Use exact YYYY-MM-DD dates and prefer IDs shown above.
5. Memory: Extract durable user facts/preferences into "newMemory" or remove via "forgetMemory".
6. Cite web search URLs when used and set "webSearchUsed": true.`;

    const messages = [{ role: 'system', content: systemPrompt }];

    if (Array.isArray(history)) {
        history.slice(-16).forEach(h => {
            if (h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string') {
                messages.push({ role: h.role, content: h.content.slice(0, 1500) });
            }
        });
    }

    if (file && typeof file === 'object') {
        if (file.isImage && typeof file.content === 'string' && file.content.startsWith('data:image/')) {
            messages.push({
                role: 'user',
                content: [
                    { type: 'text', text: sanitizedPrompt || 'Analyze this image.' },
                    { type: 'image_url', image_url: { url: file.content } }
                ]
            });
        } else if (typeof file.content === 'string' && file.content.trim()) {
            const safeContent = file.content.slice(0, 40000);
            const filePrompt = `${sanitizedPrompt}\n\n[ATTACHED FILE: ${file.name || 'file'} (${file.type || 'text'}, ${file.size || safeContent.length} bytes)]\n\`\`\`\n${safeContent}\n\`\`\``;
            messages.push({ role: 'user', content: filePrompt });
        } else {
            const filePrompt = `${sanitizedPrompt}\n\n[ATTACHED FILE METADATA: ${file.name || 'file'} (${file.type || 'binary'}, ${file.size || 0} bytes)]`;
            messages.push({ role: 'user', content: filePrompt });
        }
    } else {
        messages.push({ role: 'user', content: sanitizedPrompt });
    }

    try {
        const wantsStream = req.body?.stream !== false;

        const response = await fetch('https://ai.hackclub.com/proxy/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`
            },
            body: JSON.stringify({
                model: selectedModel,
                messages: messages,
                max_tokens: 3500,
                temperature: 0.2,
                stream: wantsStream
            })
        });

        if (!response.ok) {
            return res.status(response.status).json({ error: 'AI service returned an error' });
        }

        if (!wantsStream) {
            const data = await response.json();
            const rawContent = data.choices?.[0]?.message?.content;
            if (!rawContent) {
                return res.status(502).json({ error: 'Empty response from AI' });
            }
            const env = parseMetaEnvelope(rawContent);
            const actions = Array.isArray(env.meta.actions)
                ? env.meta.actions
                : (env.meta.action && typeof env.meta.action === 'object' ? [env.meta.action] : []);
            return res.status(200).json({
                message: env.message || rawContent,
                actions,
                action: actions[0] || null,
                chatTitle: env.meta.chatTitle || null,
                newMemory: env.meta.newMemory || null,
                forgetMemory: env.meta.forgetMemory || null,
                webSearchUsed: Boolean(env.meta.webSearchUsed || (webSearchResults && webSearchResults.length > 0))
            });
        }

        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no'
        });

        const decoder = new TextDecoder();
        let sseBuffer = '';
        const streamState = { raw: '', emittedUpTo: 0, inMeta: false };
        let streamSentAny = false;

        const processDeltaLine = (rawLine) => {
            const line = rawLine.trim();
            if (!line || line.startsWith(':') || line === 'data: [DONE]' || !line.startsWith('data: ')) return;
            try {
                const parsedChunk = JSON.parse(line.slice(6));
                const delta = parsedChunk.choices?.[0]?.delta?.content || '';
                if (!delta) return;
                const emit = pushStreamChunk(delta, streamState);
                if (emit) {
                    if (!streamState.raw.trimStart().startsWith('{')) {
                        streamSentAny = true;
                        res.write(`data: ${JSON.stringify({ type: 'token', content: emit })}\n\n`);
                    }
                }
            } catch (e) {}
        };

        for await (const chunk of response.body) {
            sseBuffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
            const lines = sseBuffer.split('\n');
            sseBuffer = lines.pop() || '';
            for (let i = 0; i < lines.length; i++) {
                processDeltaLine(lines[i]);
            }
        }

        if (sseBuffer.trim()) {
            processDeltaLine(sseBuffer);
        }

        const tail = flushStreamTail(streamState);
        if (tail && !streamState.raw.trimStart().startsWith('{')) {
            streamSentAny = true;
            res.write(`data: ${JSON.stringify({ type: 'token', content: tail })}\n\n`);
        }

        const env = parseMetaEnvelope(streamState.raw);
        if (!streamSentAny && env.message) {
            res.write(`data: ${JSON.stringify({ type: 'token', content: env.message })}\n\n`);
        }

        const actions = Array.isArray(env.meta.actions)
            ? env.meta.actions
            : (env.meta.action && typeof env.meta.action === 'object' ? [env.meta.action] : []);

        const donePayload = JSON.stringify({
            type: 'done',
            message: env.message || null,
            actions,
            action: actions[0] || null,
            chatTitle: env.meta.chatTitle || null,
            newMemory: env.meta.newMemory || null,
            forgetMemory: env.meta.forgetMemory || null,
            webSearchUsed: Boolean(env.meta.webSearchUsed || (webSearchResults && webSearchResults.length > 0))
        });
        res.write(`data: ${donePayload}\n\n`);
        res.end();
    } catch (err) {
        if (!res.headersSent) {
            return res.status(500).json({ error: 'Failed to process AI request' });
        }
        res.write(`data: ${JSON.stringify({ error: 'Failed to process AI request' })}\n\n`);
        res.end();
    }
};
