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

function formatSchedule(todayStr, manual, gcal, includeIds) {
    const combined = {};
    const todayDate = new Date(todayStr || Date.now());
    const pastCutoff = new Date(todayDate);
    pastCutoff.setDate(pastCutoff.getDate() - 1);
    const futureCutoff = new Date(todayDate);
    futureCutoff.setDate(futureCutoff.getDate() + 7);

    const pastIso = pastCutoff.toISOString().slice(0, 10);
    const futureIso = futureCutoff.toISOString().slice(0, 10);

    function addEvents(sourceMap, sourceName) {
        for (const [date, list] of Object.entries(sourceMap || {})) {
            if (date < pastIso || date > futureIso) continue;
            if (!combined[date]) combined[date] = [];
            if (Array.isArray(list)) {
                list.slice(0, 8).forEach(item => {
                    const idPart = includeIds && sourceName === 'Manual' && item && item.id ? `[${item.id}] ` : '';
                    const title = (typeof item === 'string' ? item : (item.title || item.text || 'Event')).slice(0, 50);
                    const time = typeof item === 'string' ? 'All Day' : (item.time || 'All Day');
                    combined[date].push(`${idPart}${time} ${title}`);
                });
            }
        }
    }

    addEvents(manual, 'Manual');
    addEvents(gcal, 'GCal');

    const sortedDates = Object.keys(combined).sort();
    if (sortedDates.length === 0) return 'None.';

    return sortedDates.map(d => {
        const tag = d === todayStr ? `${d}(T)` : d.slice(5);
        return `${tag}:${combined[d].join('|')}`;
    }).join('; ').slice(0, 700);
}

function formatTodos(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    const open = list.filter(item => typeof item === 'string' || !item.completed);
    const source = open.length > 0 ? open : list;
    return source.slice(0, 20).map(item => {
        if (typeof item === 'string') return item.slice(0, 60);
        const idPart = item.id ? `${item.id}:` : '';
        const meta = [
            item.priority === 'high' ? 'H' : null,
            item.dueDate ? item.dueDate.slice(5) : null
        ].filter(Boolean).join(',');
        return `${idPart}${String(item.text || '').slice(0, 60)}${meta ? `[${meta}]` : ''}`;
    }).join('; ').slice(0, 600);
}

function formatProjects(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    return list.filter(p => (p.status || 'active') !== 'archived').slice(0, 10).map(p => {
        const title = String(p.title || p.name || 'Untitled').slice(0, 50);
        const meta = [
            p.slug || '',
            p.status || 'active',
            p.priority === 'high' ? 'high' : null,
            p.dueDate ? `due ${p.dueDate}` : null
        ].filter(Boolean).join('|');
        const desc = p.description ? ` ${String(p.description).slice(0, 120)}` : '';
        const tasks = Array.isArray(p.tasks) ? p.tasks : [];
        const openTasks = tasks.filter(t => !t.completed && t.status !== 'done').slice(0, 8);
        const taskStr = openTasks.length > 0 ? ` Tasks:${openTasks.map(t => String(t.text || '').slice(0, 50)).join(', ')}` : '';
        const notesSnippet = p.notes && typeof p.notes === 'string' && p.notes.trim() ? ` Notes:${p.notes.trim().slice(0, 150)}` : '';
        return `${title}[${meta}]${desc}${taskStr}${notesSnippet}`;
    }).join('\n').slice(0, 900);
}

function formatNotes(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    return list.slice(0, 8).map(n => {
        const snippet = String(n.content || '').trim().slice(0, 90);
        return `${n.id || ''}:${String(n.title || 'Untitled').slice(0, 40)}${snippet ? `-${snippet}` : ''}`;
    }).join('; ').slice(0, 600);
}

function formatMemories(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    return list.slice(0, 15).map(m => String(typeof m === 'string' ? m : (m?.text || '')).slice(0, 100)).join('; ').slice(0, 500);
}

function formatGitHub(gh) {
    if (!gh || !gh.username) return 'Disconnected.';
    const repos = Array.isArray(gh.repos) ? gh.repos : [];
    const repoStr = repos.slice(0, 6).map(r => r.name).join(',');
    const issues = Array.isArray(gh.issues) ? gh.issues : [];
    const issueStr = issues.length > 0 ? ` Issues:${issues.slice(0, 5).map(i => `#${i.number} ${String(i.title || '').slice(0, 40)}`).join(',')}` : '';
    return `@${gh.username} ${repoStr}${issueStr}`.slice(0, 400);
}

function formatReminders(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return list.slice(0, 20).map(r => {
        const type = r.scheduleType || 'daily';
        let when = type;
        if (type === 'weekly' && Array.isArray(r.daysOfWeek)) {
            when = r.daysOfWeek.map(d => dayNames[Number(d)] || d).join(',');
        } else if (type === 'monthly') {
            when = `d${r.dayOfMonth || 1}`;
        } else if (type === 'dates' && Array.isArray(r.dates)) {
            when = r.dates.slice(0, 3).join(',');
        }
        const st = r.enabled === false ? '[paused]' : '';
        return `${r.id || ''}:${String(r.title || '').slice(0, 50)}(${when}${r.time ? ` ${r.time}` : ''})${st}`;
    }).join('; ').slice(0, 600);
}

function formatTimetable(list) {
    if (!Array.isArray(list) || list.length === 0) return 'None.';
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return list.slice().sort((a, b) => String(a.startTime || '').localeCompare(String(b.startTime || ''))).slice(0, 25).map(s => {
        const days = Array.isArray(s.days) && s.days.length > 0 && s.days.length < 7
            ? `[${s.days.map(d => dayNames[Number(d)] || d).join(',')}]`
            : '';
        return `${s.id || ''}:${s.startTime || ''}${s.endTime ? `-${s.endTime}` : ''} ${String(s.activity || '').slice(0, 40)}${days}`;
    }).join('; ').slice(0, 700);
}

function formatScreenTime(map, todayStr) {
    if (!map || typeof map !== 'object') return 'None.';
    const keys = Object.keys(map).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort().slice(-7);
    if (keys.length === 0) return 'None.';
    const fmt = secs => {
        const t = Math.max(0, Math.floor(Number(secs) || 0));
        if (t < 60) return `${t}s`;
        const h = Math.floor(t / 3600);
        const m = Math.floor((t % 3600) / 60);
        return h > 0 ? (m > 0 ? `${h}h${m}m` : `${h}h`) : `${m}m`;
    };
    return keys.slice().reverse().map(date => {
        const day = map[date];
        if (!day || typeof day !== 'object') return '';
        const titlesMap = day.titles && typeof day.titles === 'object' ? day.titles : {};
        const apps = Object.entries(day.apps || {})
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 6)
            .map(([app, secs]) => {
                const appTitles = titlesMap[app] && typeof titlesMap[app] === 'object'
                    ? Object.entries(titlesMap[app])
                        .sort((a, b) => Number(b[1]) - Number(a[1]))
                        .slice(0, 4)
                        .map(([t, ts]) => `${String(t).slice(0, 32)}:${fmt(ts)}`)
                        .join('|')
                    : '';
                return `${app}:${fmt(secs)}${appTitles ? `{${appTitles}}` : ''}`;
            })
            .join(',');
        const tag = date === todayStr ? `${date}(T)` : date.slice(5);
        return `${tag}=${fmt(day.totalSeconds)}[${apps}]`;
    }).filter(Boolean).join('; ').slice(0, 950);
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
        action,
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
        reminders,
        timetable,
        screentime,
        history,
        personality,
        customPersonality,
        model,
        memories,
        file,
        webSearch,
        githubData
    } = req.body || {};

    if (action === 'group_tabs') {
        const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 60) : [];
        const cleanItems = rawItems
            .map(it => ({
                title: String(it?.title || '').trim().slice(0, 120),
                seconds: Math.max(0, Math.floor(Number(it?.seconds) || 0))
            }))
            .filter(it => it.title && it.seconds > 0);
        if (cleanItems.length === 0) {
            return res.status(400).json({ error: 'No titles to group' });
        }
        const listText = cleanItems.map((it, idx) => `${idx}: ${it.title} (${it.seconds}s)`).join('\n');
        try {
            const grpResp = await fetch('https://ai.hackclub.com/proxy/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: FIXED_MODEL,
                    max_tokens: 450,
                    temperature: 0.2,
                    messages: [
                        {
                            role: 'system',
                            content: 'Group these window/tab titles into concise topic categories (e.g. "AI Chat", "YouTube", "Reddit", "Easy There", "Coding", "Research", "Social", "Other"). Assign EVERY index exactly once. Return ONLY valid JSON: {"groups":[{"name":"Category","indices":[0,1]}]}'
                        },
                        { role: 'user', content: listText }
                    ]
                })
            });
            if (!grpResp.ok) return res.status(502).json({ error: 'Grouping failed' });
            const grpJson = await grpResp.json();
            const content = String(grpJson?.choices?.[0]?.message?.content || '').trim();
            const jsonMatch = content.match(/\{[\s\S]*\}/);
            const parsed = jsonMatch ? JSON.parse(jsonMatch[0]) : { groups: [] };
            const used = new Set();
            const groups = [];
            (Array.isArray(parsed.groups) ? parsed.groups : []).forEach(g => {
                const name = String(g?.name || '').trim().slice(0, 40);
                if (!name || !Array.isArray(g.indices)) return;
                const indices = [];
                g.indices.forEach(idx => {
                    const n = Number(idx);
                    if (Number.isInteger(n) && n >= 0 && n < cleanItems.length && !used.has(n)) {
                        used.add(n);
                        indices.push(n);
                    }
                });
                if (indices.length > 0) {
                    groups.push({
                        name,
                        titles: indices.map(n => cleanItems[n].title)
                    });
                }
            });
            const leftover = [];
            for (let i = 0; i < cleanItems.length; i++) {
                if (!used.has(i)) leftover.push(cleanItems[i].title);
            }
            if (leftover.length > 0) {
                groups.push({ name: 'Other', titles: leftover });
            }
            return res.status(200).json({ groups });
        } catch (e) {
            return res.status(500).json({ error: 'Grouping error' });
        }
    }

    if (action === 'title') {
        const titlePrompt = typeof prompt === 'string' ? prompt.trim().slice(0, 300) : '';
        if (!titlePrompt) return res.status(400).json({ error: 'Prompt required' });
        try {
            const titleResp = await fetch('https://ai.hackclub.com/proxy/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${apiKey}`
                },
                body: JSON.stringify({
                    model: FIXED_MODEL,
                    max_tokens: 16,
                    temperature: 0.3,
                    messages: [
                        { role: 'system', content: 'Return only a concise 2-4 word title for this chat. No quotes, no punctuation.' },
                        { role: 'user', content: titlePrompt }
                    ]
                })
            });
            if (!titleResp.ok) return res.status(502).json({ error: 'Title generation failed' });
            const titleJson = await titleResp.json();
            const rawTitle = String(titleJson?.choices?.[0]?.message?.content || '').trim().replace(/^["']|["']$/g, '').slice(0, 48);
            return res.status(200).json({ title: rawTitle || 'New Chat' });
        } catch (e) {
            return res.status(500).json({ error: 'Title generation error' });
        }
    }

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

    const isReminderPrompt = /\b(remind|reminder|reminders|recurring)\b/i.test(sanitizedPrompt);
    const needsSchedule = (!isReminderPrompt && /\b(calendar|event|meeting|schedule|agenda|today|tomorrow|yesterday|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|busy|free|reschedule|book|appointment|\d{4}-\d{2}-\d{2})\b/.test(contextHintText)) || currentPage === 'Calendar';
    const needsTodos = /\b(todo|to-do|todos|task|tasks|due|overdue|checklist|done|complete|priority)\b/.test(contextHintText) || currentPage === 'To-Do';
    const needsReminders = isReminderPrompt || /\b(tasks page|weekly|daily|monthly|habit|routine)\b/.test(contextHintText) || currentPage === 'Tasks';
    const needsTimetable = /\b(timetable|routine|slot|slots|schedule|block|blocks|today|now|next|morning|afternoon|evening|night|study)\b/.test(contextHintText) || currentPage === 'Timetable';
    const needsScreenTime = /\b(screen ?time|screentime|app usage|time spent|usage|hours on|how long on|most used|top app|brave|terminal|vs ?code|discord|slack)\b/.test(contextHintText) || currentPage === 'Screen Time';
    const needsProjects = (!isReminderPrompt && /\b(project|projects|ysws|chronicles|hub|milestone|archive|repo|link|progress|status)\b/.test(contextHintText)) || currentPage === 'Projects';
    const needsNotes = /\b(note|notes|doc|docs|markdown|folder|summary)\b/.test(contextHintText) || currentPage === 'Notes';
    const needsGithub = /\b(github|repo|repos|commit|commits|issue|issues|pr|pull request|code|branch)\b/.test(contextHintText);
    const needsDomain = /\b(hack ?club|ysws|blot|sprig|onboard|boreal|arcade|high seas|hcb)\b/.test(contextHintText);
    const needsActions = /\b(add|create|make|new|delete|remove|drop|mark|toggle|check|uncheck|complete|finish|update|edit|change|rename|move|reschedule|schedule|book|set|set up|remind|reminder|reminders|recurring|every|append|save|log|remember|forget|archive|write|pause|resume|replace)\b/.test(sanitizedPrompt.toLowerCase()) || currentPage === 'Tasks';
    const anySpecificStore = needsSchedule || needsTodos || needsReminders || needsTimetable || needsScreenTime || needsProjects || needsNotes || needsGithub;

    const contextLines = [];
    if (Array.isArray(memories) && memories.length > 0) {
        contextLines.push(`Mem: ${formatMemories(memories)}`);
    }
    if (needsSchedule) {
        contextLines.push(`Sched: ${formatSchedule(todayVal, calendarEvents, gcalEvents, needsActions)}`);
    }
    if (needsTodos) {
        contextLines.push(`Todos: ${formatTodos(todos)}`);
    }
    if (needsReminders) {
        contextLines.push(`Reminders: ${formatReminders(reminders)}`);
    }
    if (needsTimetable) {
        contextLines.push(`Timetable: ${formatTimetable(timetable)}`);
    }
    if (needsScreenTime) {
        contextLines.push(`ScreenTime: ${formatScreenTime(screentime, todayVal)}`);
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
        const remCount = Array.isArray(reminders) ? reminders.filter(r => r && r.enabled !== false).length : 0;
        const ttCount = Array.isArray(timetable) ? timetable.length : 0;
        const projCount = Array.isArray(projects) ? projects.filter(p => (p?.status || 'active') !== 'archived').length : 0;
        const noteCount = Array.isArray(notes) ? notes.length : 0;
        contextLines.push(`Counts: ${todoCount} open todos, ${remCount} reminders, ${ttCount} timetable slots, ${projCount} active projects, ${noteCount} notes`);
    }

    const actionsSchema = needsActions ? `
When executing workspace changes or saving/forgetting memory, append at the very end:
\`\`\`easythere-meta
{"actions":[],"newMemory":null,"forgetMemory":null}
\`\`\`
Action types: create_todo(text,priority,dueDate,recurrence) | toggle_todo(id,text,completed) | update_todo(id,text,priority,dueDate) | delete_todo(id) | create_reminder(title,scheduleType[daily|weekly|monthly|dates],daysOfWeek[0=Sun..6=Sat],dayOfMonth,dates,time[24h HH:MM],notes) | update_reminder(id,title,scheduleType,daysOfWeek,dayOfMonth,dates,time,notes,enabled) | toggle_reminder(id,enabled) | delete_reminder(id) | add_timetable_slot(startTime[24h HH:MM],endTime,activity,category[routine|study|break|health|meals|leisure|sleep],days[0=Sun..6=Sat],notes) | update_timetable_slot(id,startTime,endTime,activity,category,days,notes) | delete_timetable_slot(id) | create_event(title,date,time,startMinutes,endMinutes,recurrence,notes) | update_event(id,date,title,time,startMinutes,endMinutes) | delete_event(id,date) | create_project(title,description,priority,dueDate,tags) | update_project(project,status,priority,dueDate,appendNotes) | add_project_task(project,text,priority,dueDate) | toggle_project_task(project,task,completed) | create_note(title,folder,tags,content) | update_note(id,title,folder,tags,content,appendContent) | delete_note(id).
Never claim you created/updated/deleted something without emitting the easythere-meta fence.
If no action/memory change is needed, omit the fence completely.` : `
Reply directly in Markdown. Omit any JSON or easythere-meta fence unless you genuinely need to save/forget a user fact.`;

    const domainLine = needsDomain ? `\nHack Club YSWS = "You Ship, We Ship" teen coding programs.` : '';
    const webLine = webSearchText ? `\nWeb:\n${webSearchText}` : '';

    const systemPrompt = `Easy There AI. ${personalityInstruction}
Now: ${todayVal} ${currentDayOfWeek || ''} ${currentTime || ''} (${timezone || 'UTC'}) | Page: ${currentPage || 'Planner'}${selectedDate ? ` | Sel: ${selectedDate}` : ''}${domainLine}
${contextLines.join('\n').slice(0, 1800)}${webLine.slice(0, 800)}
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
