const fsHelper = require('./_firestore.js');
const { checkRateLimit: sharedCheckRateLimit } = require('./_ratelimit.js');
const { safeFetch } = require('./_ssrf.js');

const FIXED_MODEL = 'openai/gpt-4o-mini';

function checkRateLimit(uid) {
    return sharedCheckRateLimit(uid, 'ai', { perMinute: 25, perHour: 200 });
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
        try {
            const pageRes = await safeFetch(rawUrl, {
                headers: { 'User-Agent': 'EasyThereAI/2.0' },
                signal: AbortSignal.timeout(3500)
            }, 3);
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

    const selectedModel = FIXED_MODEL;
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
    const contextHintText = `${sanitizedPrompt} ${Array.isArray(history) ? history.slice(-2).map(h => h && h.content ? h.content : '').join(' ') : ''}`.toLowerCase();

    const needsSchedule = /\b(calendar|event|meeting|schedule|agenda|today|tomorrow|yesterday|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|busy|free|time|reschedule|book|appointment|\d{4}-\d{2}-\d{2})\b/.test(contextHintText) || currentPage === 'Calendar';
    const needsTodos = /\b(todo|to-do|todos|task|tasks|due|overdue|checklist|done|complete|priority|list)\b/.test(contextHintText) || currentPage === 'To-Do';
    const needsProjects = /\b(project|projects|ysws|chronicles|hub|milestone|archive|repo|link|progress|status)\b/.test(contextHintText) || currentPage === 'Projects';
    const needsNotes = /\b(note|notes|doc|docs|markdown|folder|write|summary)\b/.test(contextHintText) || currentPage === 'Notes';
    const needsGithub = /\b(github|repo|repos|commit|commits|issue|issues|pr|pull request|code|branch)\b/.test(contextHintText);
    const needsDomain = /\b(hack ?club|ysws|blot|sprig|onboard|boreal|arcade|high seas|hcb)\b/.test(contextHintText);
    const needsActions = /\b(add|create|make|new|delete|remove|drop|mark|toggle|check|uncheck|complete|finish|update|edit|change|rename|move|reschedule|schedule|book|set|set up|remind|reminder|reminders|recurring|every|append|save|log|remember|forget|archive|write)\b/.test(sanitizedPrompt.toLowerCase()) || currentPage === 'Tasks';
    const anySpecificStore = needsSchedule || needsTodos || needsProjects || needsNotes || needsGithub;

    const contextLines = [];
    if (Array.isArray(memories) && memories.length > 0) {
        contextLines.push(`Mem: ${formatMemories(memories)}`);
    }
    if (needsSchedule) {
        contextLines.push(`Sched: ${formatSchedule(todayVal, calendarEvents, gcalEvents)}`);
    }
    if (needsTodos) {
        contextLines.push(`Todos: ${formatTodos(todos)}`);
    }
    if (needsProjects) {
        contextLines.push(`Projects: ${formatProjects(projects)}`);
    }
    if (needsNotes) {
        contextLines.push(`Notes: ${formatNotes(notes)}`);
    }
    if (needsGithub) {
        contextLines.push(`GitHub: ${formatGitHub(githubData)}`);
    }
    if (!anySpecificStore) {
        const todoCount = Array.isArray(todos) ? todos.filter(t => t && !t.completed).length : 0;
        const projCount = Array.isArray(projects) ? projects.filter(p => (p?.status || 'active') !== 'archived').length : 0;
        const noteCount = Array.isArray(notes) ? notes.length : 0;
        contextLines.push(`Counts: ${todoCount} open todos, ${projCount} active projects, ${noteCount} notes`);
    }

    const actionsSchema = needsActions ? `
When executing workspace changes or saving/forgetting memory, append at the very end:
\`\`\`easythere-meta
{"actions":[],"newMemory":null,"forgetMemory":null}
\`\`\`
Action types: create_todo(text,priority,dueDate,recurrence) | toggle_todo(id,text,completed) | update_todo(id,text,priority,dueDate) | delete_todo(id) | create_reminder(title,scheduleType[daily|weekly|monthly|dates],daysOfWeek[0=Sun..6=Sat],dayOfMonth,dates,time[24h HH:MM],notes) | create_event(title,date,time,startMinutes,endMinutes,recurrence,notes) | update_event(id,date,title,time,startMinutes,endMinutes) | delete_event(id,date) | create_project(title,description,priority,dueDate,tags) | update_project(project,status,priority,dueDate,appendNotes) | add_project_task(project,text,priority,dueDate) | toggle_project_task(project,task,completed) | create_note(title,folder,tags,content).
For recurring/weekly/daily/monthly reminders on the Tasks page, ALWAYS emit create_reminder. Never claim you created/updated something without emitting the easythere-meta fence.
If no action/memory change is needed, omit the fence completely.` : `
Reply directly in Markdown. Omit any JSON or easythere-meta fence unless you genuinely need to save/forget a user fact.`;

    const domainLine = needsDomain ? `\nHack Club YSWS = "You Ship, We Ship" teen coding programs.` : '';
    const webLine = webSearchText ? `\nWeb:\n${webSearchText}` : '';

    const systemPrompt = `Easy There AI. ${personalityInstruction}
Now: ${todayVal} ${currentDayOfWeek || ''} ${currentTime || ''} (${timezone || 'UTC'}) | Page: ${currentPage || 'Planner'}${selectedDate ? ` | Sel: ${selectedDate}` : ''}${domainLine}
${contextLines.join('\n')}${webLine}
Use exact YYYY-MM-DD dates & IDs. Keep replies crisp in Markdown (cite URLs if web results used).${actionsSchema}`;

    const messages = [{ role: 'system', content: systemPrompt }];

    if (Array.isArray(history)) {
        history.slice(-8).forEach(h => {
            if (h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string') {
                messages.push({ role: h.role, content: h.content.slice(0, 600) });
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
