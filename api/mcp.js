const crypto = require('node:crypto');

let cachedAuth = { token: null, expiresAt: 0, projectId: null };

function getServiceAccountConfig() {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw || typeof raw !== 'string') return null;
    try {
        const trimmed = raw.trim();
        const jsonStr = trimmed.startsWith('{') ? trimmed : Buffer.from(trimmed, 'base64').toString('utf8');
        const parsed = JSON.parse(jsonStr);
        if (!parsed.client_email || !parsed.private_key) return null;
        return parsed;
    } catch (e) {
        return null;
    }
}

async function getAccessToken(sa) {
    const now = Math.floor(Date.now() / 1000);
    if (cachedAuth.token && cachedAuth.expiresAt - 60 > now && cachedAuth.projectId === sa.project_id) {
        return cachedAuth.token;
    }

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(JSON.stringify({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: 'https://oauth2.googleapis.com/token',
        iat: now,
        exp: now + 3600
    })).toString('base64url');

    const unsigned = `${header}.${claim}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const assertion = `${unsigned}.${signature}`;

    const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${encodeURIComponent(assertion)}`
    });

    if (!res.ok) {
        throw new Error('Failed to authenticate service account');
    }

    const data = await res.json();
    if (!data.access_token) {
        throw new Error('Missing access token');
    }

    cachedAuth = {
        token: data.access_token,
        expiresAt: now + (Number(data.expires_in) || 3600),
        projectId: sa.project_id
    };

    return cachedAuth.token;
}

function toFirestoreValue(val) {
    if (val === null || val === undefined) {
        return { nullValue: null };
    }
    if (typeof val === 'boolean') {
        return { booleanValue: val };
    }
    if (typeof val === 'number') {
        if (Number.isInteger(val)) {
            return { integerValue: String(val) };
        }
        return { doubleValue: val };
    }
    if (typeof val === 'string') {
        return { stringValue: val };
    }
    if (Array.isArray(val)) {
        return {
            arrayValue: {
                values: val.map(toFirestoreValue)
            }
        };
    }
    if (typeof val === 'object') {
        const fields = {};
        for (const [k, v] of Object.entries(val)) {
            if (v !== undefined) {
                fields[k] = toFirestoreValue(v);
            }
        }
        return { mapValue: { fields: fields } };
    }
    return { stringValue: String(val) };
}

function fromFirestoreValue(fsVal) {
    if (!fsVal || typeof fsVal !== 'object') return null;
    if ('nullValue' in fsVal) return null;
    if ('booleanValue' in fsVal) return fsVal.booleanValue;
    if ('integerValue' in fsVal) return Number(fsVal.integerValue);
    if ('doubleValue' in fsVal) return Number(fsVal.doubleValue);
    if ('stringValue' in fsVal) return fsVal.stringValue;
    if ('timestampValue' in fsVal) return fsVal.timestampValue;
    if ('arrayValue' in fsVal) {
        const vals = fsVal.arrayValue && Array.isArray(fsVal.arrayValue.values) ? fsVal.arrayValue.values : [];
        return vals.map(fromFirestoreValue);
    }
    if ('mapValue' in fsVal) {
        const fields = fsVal.mapValue && fsVal.mapValue.fields ? fsVal.mapValue.fields : {};
        const out = {};
        for (const [k, v] of Object.entries(fields)) {
            out[k] = fromFirestoreValue(v);
        }
        return out;
    }
    return null;
}

function firestoreDocUrl(projectId, docPath) {
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${docPath}`;
}

async function getFirestoreDoc(projectId, accessToken, docPath) {
    const res = await fetch(firestoreDocUrl(projectId, docPath), {
        headers: { 'Authorization': `Bearer ${accessToken}` }
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('Database read error');
    const doc = await res.json();
    const fields = doc.fields || {};
    const out = {};
    for (const [k, v] of Object.entries(fields)) {
        out[k] = fromFirestoreValue(v);
    }
    return out;
}

async function patchUserFields(projectId, accessToken, uid, fieldMap) {
    const fields = {};
    const maskParams = [];
    for (const [k, v] of Object.entries(fieldMap)) {
        fields[k] = toFirestoreValue(v);
        maskParams.push(`updateMask.fieldPaths=${encodeURIComponent(k)}`);
    }
    fields.updatedAt = { timestampValue: new Date().toISOString() };
    maskParams.push('updateMask.fieldPaths=updatedAt');

    const url = `${firestoreDocUrl(projectId, `users/${encodeURIComponent(uid)}`)}?${maskParams.join('&')}`;
    const res = await fetch(url, {
        method: 'PATCH',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ fields: fields })
    });
    if (!res.ok) throw new Error('Database write error');
}

function timingSafeHexEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

async function authenticateBearer(req, projectId, accessToken) {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!/^et_mcp_[a-f0-9]{64}$/.test(token)) return null;

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const tokenDoc = await getFirestoreDoc(projectId, accessToken, `mcp_tokens/${tokenHash}`);
    if (!tokenDoc || !tokenDoc.uid || typeof tokenDoc.uid !== 'string') return null;

    const expectedHash = tokenDoc.tokenHash || tokenHash;
    if (!timingSafeHexEqual(tokenHash, expectedHash)) return null;

    return tokenDoc.uid;
}

function slugifyProjectName(title) {
    return String(title || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-_]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'project';
}

function getProjectSlug(project) {
    if (project && project.slug) return project.slug;
    return slugifyProjectName(project ? project.title : '');
}

function createUniqueSlug(title, existingProjects) {
    const base = slugifyProjectName(title);
    const taken = new Set((existingProjects || []).map(getProjectSlug));
    if (!taken.has(base)) return base;
    let index = 2;
    while (taken.has(`${base}-${index}`)) {
        index += 1;
    }
    return `${base}-${index}`;
}

function findProject(projects, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return null;
    return projects.find(p =>
        (p.id && p.id.toLowerCase() === q) ||
        getProjectSlug(p).toLowerCase() === q ||
        (p.title && p.title.trim().toLowerCase() === q)
    ) || null;
}

function formatHourRange(startTime, endTime) {
    const parseHm = (str) => {
        const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})$/);
        if (!m) return null;
        const h = Math.min(23, Math.max(0, parseInt(m[1], 10)));
        const min = Math.min(59, Math.max(0, parseInt(m[2], 10)));
        return h * 60 + min;
    };
    const fmt = (mins) => {
        const h = Math.floor(mins / 60) % 24;
        const m = mins % 60;
        const suffix = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 === 0 ? 12 : h % 12;
        return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
    };

    const startM = parseHm(startTime);
    if (startM === null) {
        return { time: 'All Day', startMinutes: null, endMinutes: null };
    }
    let endM = parseHm(endTime);
    if (endM === null || endM <= startM) {
        endM = Math.min(1440, startM + 60);
    }
    return {
        time: `${fmt(startM)} - ${fmt(endM)}`,
        startMinutes: startM,
        endMinutes: endM
    };
}

const TOOLS = [
    {
        name: 'list_todos',
        description: 'List all to-do tasks from Easy There.',
        inputSchema: {
            type: 'object',
            properties: {
                completed: { type: 'boolean', description: 'Optional filter for completed status.' }
            }
        }
    },
    {
        name: 'add_todo',
        description: 'Add a new task to the To-Do list (updates live on the website).',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', description: 'Task text' }
            },
            required: ['text']
        }
    },
    {
        name: 'toggle_todo',
        description: 'Toggle or set completion status on a to-do item by index or text match.',
        inputSchema: {
            type: 'object',
            properties: {
                index: { type: 'integer', description: '0-based task index' },
                text: { type: 'string', description: 'Exact or partial text of the task' },
                completed: { type: 'boolean', description: 'Target state; toggles if omitted' }
            }
        }
    },
    {
        name: 'delete_todo',
        description: 'Delete a to-do item by index or text match.',
        inputSchema: {
            type: 'object',
            properties: {
                index: { type: 'integer', description: '0-based task index' },
                text: { type: 'string', description: 'Exact or partial text of the task' }
            }
        }
    },
    {
        name: 'list_projects',
        description: 'List all projects, their URL slugs (/projects/<slug>), progress, and tasks.',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'create_project',
        description: 'Create a new project with a dedicated /projects/<slug> page, status, priority, deadline, tags, and Markdown notes.',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                dueDate: { type: 'string', description: 'Optional YYYY-MM-DD target date' },
                color: { type: 'string', enum: ['default', 'blue', 'green', 'purple', 'coral'] },
                status: { type: 'string', enum: ['planning', 'active', 'paused', 'completed'] },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                tags: { type: 'array', items: { type: 'string' } },
                notes: { type: 'string', description: 'Optional Markdown notes' }
            },
            required: ['title']
        }
    },
    {
        name: 'update_project',
        description: 'Update a project properties (status, priority, dueDate, color, tags, title, description) or Markdown notes.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project slug, id, or title' },
                title: { type: 'string' },
                description: { type: 'string' },
                dueDate: { type: 'string', description: 'YYYY-MM-DD or empty string to clear' },
                color: { type: 'string', enum: ['default', 'blue', 'green', 'purple', 'coral'] },
                status: { type: 'string', enum: ['planning', 'active', 'paused', 'completed'] },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                tags: { type: 'array', items: { type: 'string' } },
                notes: { type: 'string', description: 'Replace full Markdown notes' },
                appendNotes: { type: 'string', description: 'Append text to existing Markdown notes' }
            },
            required: ['project']
        }
    },
    {
        name: 'add_project_task',
        description: 'Add a task inside a project (matched by slug, id, or title) with optional priority, status, and deadline.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project slug, id, or title' },
                text: { type: 'string', description: 'Task text' },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                status: { type: 'string', enum: ['todo', 'in_progress', 'done'] },
                dueDate: { type: 'string', description: 'Optional YYYY-MM-DD deadline' }
            },
            required: ['project', 'text']
        }
    },
    {
        name: 'update_project_task',
        description: 'Update a task inside a project (text, status, completed, priority, dueDate).',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project slug, id, or title' },
                task: { type: 'string', description: 'Task id or text match' },
                text: { type: 'string' },
                status: { type: 'string', enum: ['todo', 'in_progress', 'done'] },
                completed: { type: 'boolean' },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                dueDate: { type: 'string', description: 'YYYY-MM-DD or empty string to clear' }
            },
            required: ['project', 'task']
        }
    },
    {
        name: 'toggle_project_task',
        description: 'Complete or uncomplete a task inside a project.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project slug, id, or title' },
                task: { type: 'string', description: 'Task id or text match' },
                completed: { type: 'boolean' }
            },
            required: ['project', 'task']
        }
    },
    {
        name: 'delete_project_task',
        description: 'Remove a task from a project.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project slug, id, or title' },
                task: { type: 'string', description: 'Task id or text match' }
            },
            required: ['project', 'task']
        }
    },
    {
        name: 'delete_project',
        description: 'Delete a project by slug, id, or title.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project slug, id, or title' }
            },
            required: ['project']
        }
    },
    {
        name: 'list_events',
        description: 'List calendar events, optionally filtered by a specific date or date range.',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'YYYY-MM-DD' },
                fromDate: { type: 'string', description: 'Start YYYY-MM-DD' },
                toDate: { type: 'string', description: 'End YYYY-MM-DD' }
            }
        }
    },
    {
        name: 'add_event',
        description: 'Schedule a calendar event (updates live on the website).',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'YYYY-MM-DD' },
                title: { type: 'string' },
                startTime: { type: 'string', description: 'Optional 24h HH:MM (omit for All Day)' },
                endTime: { type: 'string', description: 'Optional 24h HH:MM' }
            },
            required: ['date', 'title']
        }
    },
    {
        name: 'delete_event',
        description: 'Delete a calendar event on a date by index or title match.',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'YYYY-MM-DD' },
                index: { type: 'integer', description: '0-based index on that date' },
                title: { type: 'string', description: 'Event title match' }
            },
            required: ['date']
        }
    },
    {
        name: 'list_memories',
        description: 'List saved AI long-term memories.',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'add_memory',
        description: 'Save a long-term memory for Easy There AI.',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string' }
            },
            required: ['text']
        }
    },
    {
        name: 'delete_memory',
        description: 'Delete saved AI memories matching text.',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string' }
            },
            required: ['text']
        }
    }
];

async function executeTool(name, args, ctx) {
    const { projectId, accessToken, uid } = ctx;
    const userDoc = (await getFirestoreDoc(projectId, accessToken, `users/${encodeURIComponent(uid)}`)) || {};
    const todos = Array.isArray(userDoc.todos) ? [...userDoc.todos] : [];
    const projects = Array.isArray(userDoc.projects) ? [...userDoc.projects] : [];
    const events = userDoc.events && typeof userDoc.events === 'object' ? { ...userDoc.events } : {};
    const aiSettings = userDoc.aiSettings && typeof userDoc.aiSettings === 'object' ? { ...userDoc.aiSettings } : {};
    const memories = Array.isArray(aiSettings.memories) ? [...aiSettings.memories] : [];

    if (name === 'list_todos') {
        const items = todos.map((t, idx) => ({ index: idx, text: t.text, completed: Boolean(t.completed) }));
        const filtered = typeof args.completed === 'boolean' ? items.filter(i => i.completed === args.completed) : items;
        return { todos: filtered, total: todos.length };
    }

    if (name === 'add_todo') {
        const text = String(args.text || '').trim().slice(0, 500);
        if (!text) throw new Error('Task text is required');
        const todo = { text, completed: false };
        todos.push(todo);
        await patchUserFields(projectId, accessToken, uid, { todos });
        return { ok: true, todo, index: todos.length - 1, total: todos.length };
    }

    if (name === 'toggle_todo') {
        let idx = typeof args.index === 'number' ? args.index : -1;
        if (idx < 0 && args.text) {
            const q = String(args.text).trim().toLowerCase();
            idx = todos.findIndex(t => String(t.text || '').toLowerCase() === q);
            if (idx < 0) idx = todos.findIndex(t => String(t.text || '').toLowerCase().includes(q));
        }
        if (idx < 0 || idx >= todos.length) throw new Error('To-do item not found');
        const nextState = typeof args.completed === 'boolean' ? args.completed : !Boolean(todos[idx].completed);
        todos[idx] = { ...todos[idx], completed: nextState };
        await patchUserFields(projectId, accessToken, uid, { todos });
        return { ok: true, index: idx, todo: todos[idx] };
    }

    if (name === 'delete_todo') {
        let idx = typeof args.index === 'number' ? args.index : -1;
        if (idx < 0 && args.text) {
            const q = String(args.text).trim().toLowerCase();
            idx = todos.findIndex(t => String(t.text || '').toLowerCase() === q);
            if (idx < 0) idx = todos.findIndex(t => String(t.text || '').toLowerCase().includes(q));
        }
        if (idx < 0 || idx >= todos.length) throw new Error('To-do item not found');
        const [removed] = todos.splice(idx, 1);
        await patchUserFields(projectId, accessToken, uid, { todos });
        return { ok: true, deleted: removed };
    }

    if (name === 'list_projects') {
        return {
            projects: projects.map(p => ({
                id: p.id,
                slug: getProjectSlug(p),
                url: `/projects/${getProjectSlug(p)}`,
                title: p.title,
                description: p.description || '',
                dueDate: p.dueDate || '',
                color: p.color || 'default',
                status: p.status || 'active',
                priority: p.priority || 'medium',
                tags: Array.isArray(p.tags) ? p.tags : [],
                notes: typeof p.notes === 'string' ? p.notes : '',
                tasks: Array.isArray(p.tasks) ? p.tasks : []
            }))
        };
    }

    if (name === 'create_project') {
        const title = String(args.title || '').trim().slice(0, 120);
        if (!title) throw new Error('Project title is required');
        const allowedColors = new Set(['default', 'blue', 'green', 'purple', 'coral']);
        const allowedStatuses = new Set(['planning', 'active', 'paused', 'completed']);
        const allowedPriorities = new Set(['low', 'medium', 'high']);
        const color = allowedColors.has(args.color) ? args.color : 'default';
        const status = allowedStatuses.has(args.status) ? args.status : 'active';
        const priority = allowedPriorities.has(args.priority) ? args.priority : 'medium';
        const tags = Array.isArray(args.tags) ? args.tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean) : [];
        const slug = createUniqueSlug(title, projects);
        const newProject = {
            id: `proj_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
            slug,
            title,
            description: String(args.description || '').trim().slice(0, 2000),
            dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(args.dueDate || '')) ? String(args.dueDate) : '',
            color,
            status,
            priority,
            tags,
            notes: typeof args.notes === 'string' ? args.notes.slice(0, 20000) : '',
            createdAt: new Date().toISOString(),
            tasks: []
        };
        projects.unshift(newProject);
        await patchUserFields(projectId, accessToken, uid, { projects });
        return { ok: true, project: newProject, url: `/projects/${slug}` };
    }

    if (name === 'update_project') {
        const project = findProject(projects, args.project);
        if (!project) throw new Error('Project not found');
        const allowedColors = new Set(['default', 'blue', 'green', 'purple', 'coral']);
        const allowedStatuses = new Set(['planning', 'active', 'paused', 'completed']);
        const allowedPriorities = new Set(['low', 'medium', 'high']);
        if (typeof args.title === 'string' && args.title.trim()) {
            const nextTitle = args.title.trim().slice(0, 120);
            project.title = nextTitle;
            const others = projects.filter(p => p !== project);
            project.slug = createUniqueSlug(nextTitle, others);
        }
        if (typeof args.description === 'string') {
            project.description = args.description.trim().slice(0, 2000);
        }
        if (typeof args.dueDate === 'string') {
            project.dueDate = /^\d{4}-\d{2}-\d{2}$/.test(args.dueDate) ? args.dueDate : '';
        }
        if (allowedColors.has(args.color)) project.color = args.color;
        if (allowedStatuses.has(args.status)) project.status = args.status;
        if (allowedPriorities.has(args.priority)) project.priority = args.priority;
        if (Array.isArray(args.tags)) {
            project.tags = args.tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean);
        }
        if (typeof args.notes === 'string') {
            project.notes = args.notes.slice(0, 20000);
        } else if (typeof args.appendNotes === 'string' && args.appendNotes.trim()) {
            const existing = typeof project.notes === 'string' ? project.notes : '';
            project.notes = (existing ? `${existing}\n\n${args.appendNotes}` : args.appendNotes).slice(0, 20000);
        }
        await patchUserFields(projectId, accessToken, uid, { projects });
        return { ok: true, project, url: `/projects/${getProjectSlug(project)}` };
    }

    if (name === 'add_project_task') {
        const project = findProject(projects, args.project);
        if (!project) throw new Error('Project not found');
        const text = String(args.text || '').trim().slice(0, 500);
        if (!text) throw new Error('Task text is required');
        if (!Array.isArray(project.tasks)) project.tasks = [];
        const status = ['todo', 'in_progress', 'done'].includes(args.status) ? args.status : 'todo';
        const priority = ['low', 'medium', 'high'].includes(args.priority) ? args.priority : 'medium';
        const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(args.dueDate || '')) ? String(args.dueDate) : '';
        const newTask = {
            id: `task_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            text,
            status,
            completed: status === 'done',
            priority,
            dueDate
        };
        project.tasks.push(newTask);
        await patchUserFields(projectId, accessToken, uid, { projects });
        return { ok: true, projectSlug: getProjectSlug(project), task: newTask };
    }

    if (name === 'update_project_task') {
        const project = findProject(projects, args.project);
        if (!project) throw new Error('Project not found');
        const taskList = Array.isArray(project.tasks) ? project.tasks : [];
        const q = String(args.task || '').trim().toLowerCase();
        const task = taskList.find(t => t.id === args.task || String(t.text || '').toLowerCase() === q) ||
            taskList.find(t => String(t.text || '').toLowerCase().includes(q));
        if (!task) throw new Error('Project task not found');
        if (typeof args.text === 'string' && args.text.trim()) {
            task.text = args.text.trim().slice(0, 500);
        }
        if (['todo', 'in_progress', 'done'].includes(args.status)) {
            task.status = args.status;
            task.completed = args.status === 'done';
        } else if (typeof args.completed === 'boolean') {
            task.completed = args.completed;
            task.status = args.completed ? 'done' : 'todo';
        }
        if (['low', 'medium', 'high'].includes(args.priority)) {
            task.priority = args.priority;
        }
        if (typeof args.dueDate === 'string') {
            task.dueDate = /^\d{4}-\d{2}-\d{2}$/.test(args.dueDate) ? args.dueDate : '';
        }
        await patchUserFields(projectId, accessToken, uid, { projects });
        return { ok: true, projectSlug: getProjectSlug(project), task };
    }

    if (name === 'toggle_project_task') {
        const project = findProject(projects, args.project);
        if (!project) throw new Error('Project not found');
        const taskList = Array.isArray(project.tasks) ? project.tasks : [];
        const q = String(args.task || '').trim().toLowerCase();
        const task = taskList.find(t => t.id === args.task || String(t.text || '').toLowerCase() === q) ||
            taskList.find(t => String(t.text || '').toLowerCase().includes(q));
        if (!task) throw new Error('Project task not found');
        const nextCompleted = typeof args.completed === 'boolean' ? args.completed : !Boolean(task.completed);
        task.completed = nextCompleted;
        task.status = nextCompleted ? 'done' : 'todo';
        await patchUserFields(projectId, accessToken, uid, { projects });
        return { ok: true, projectSlug: getProjectSlug(project), task };
    }

    if (name === 'delete_project_task') {
        const project = findProject(projects, args.project);
        if (!project) throw new Error('Project not found');
        const taskList = Array.isArray(project.tasks) ? project.tasks : [];
        const q = String(args.task || '').trim().toLowerCase();
        const idx = taskList.findIndex(t => t.id === args.task || String(t.text || '').toLowerCase() === q || String(t.text || '').toLowerCase().includes(q));
        if (idx < 0) throw new Error('Project task not found');
        const [removed] = taskList.splice(idx, 1);
        await patchUserFields(projectId, accessToken, uid, { projects });
        return { ok: true, projectSlug: getProjectSlug(project), deleted: removed };
    }

    if (name === 'delete_project') {
        const project = findProject(projects, args.project);
        if (!project) throw new Error('Project not found');
        const filtered = projects.filter(p => p !== project);
        await patchUserFields(projectId, accessToken, uid, { projects: filtered });
        return { ok: true, deletedSlug: getProjectSlug(project), title: project.title };
    }

    if (name === 'list_events') {
        if (args.date) {
            return { date: args.date, events: Array.isArray(events[args.date]) ? events[args.date] : [] };
        }
        const out = {};
        for (const d of Object.keys(events).sort()) {
            if (args.fromDate && d < args.fromDate) continue;
            if (args.toDate && d > args.toDate) continue;
            out[d] = events[d];
        }
        return { events: out };
    }

    if (name === 'add_event') {
        const date = String(args.date || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('date must be YYYY-MM-DD');
        const title = String(args.title || '').trim().slice(0, 200);
        if (!title) throw new Error('Event title is required');
        const range = formatHourRange(args.startTime, args.endTime);
        if (!Array.isArray(events[date])) events[date] = [];
        const newEvent = {
            title,
            time: range.time,
            startMinutes: range.startMinutes,
            endMinutes: range.endMinutes,
            source: 'manual'
        };
        events[date].push(newEvent);
        await patchUserFields(projectId, accessToken, uid, { events });
        return { ok: true, date, event: newEvent };
    }

    if (name === 'delete_event') {
        const date = String(args.date || '').trim();
        const dayList = Array.isArray(events[date]) ? [...events[date]] : [];
        let idx = typeof args.index === 'number' ? args.index : -1;
        if (idx < 0 && args.title) {
            const q = String(args.title).trim().toLowerCase();
            idx = dayList.findIndex(e => String(e.title || '').toLowerCase() === q);
            if (idx < 0) idx = dayList.findIndex(e => String(e.title || '').toLowerCase().includes(q));
        }
        if (idx < 0 || idx >= dayList.length) throw new Error('Event not found');
        const [removed] = dayList.splice(idx, 1);
        if (dayList.length === 0) {
            delete events[date];
        } else {
            events[date] = dayList;
        }
        await patchUserFields(projectId, accessToken, uid, { events });
        return { ok: true, date, deleted: removed };
    }

    if (name === 'list_memories') {
        return { memories };
    }

    if (name === 'add_memory') {
        const text = String(args.text || '').trim().slice(0, 300);
        if (!text) throw new Error('Memory text is required');
        if (!memories.includes(text)) {
            memories.push(text);
            aiSettings.memories = memories;
            await patchUserFields(projectId, accessToken, uid, { aiSettings });
        }
        return { ok: true, memories };
    }

    if (name === 'delete_memory') {
        const q = String(args.text || '').trim().toLowerCase();
        if (!q) throw new Error('Memory match text is required');
        const filtered = memories.filter(m => !String(m).toLowerCase().includes(q));
        aiSettings.memories = filtered;
        await patchUserFields(projectId, accessToken, uid, { aiSettings });
        return { ok: true, removedCount: memories.length - filtered.length, memories: filtered };
    }

    throw new Error(`Unknown tool: ${name}`);
}

const RESOURCES = [
    { uri: 'easythere://todos', name: 'To-Do List', mimeType: 'application/json' },
    { uri: 'easythere://projects', name: 'Projects', mimeType: 'application/json' },
    { uri: 'easythere://events', name: 'Calendar Events', mimeType: 'application/json' },
    { uri: 'easythere://memories', name: 'AI Memories', mimeType: 'application/json' }
];

async function handleJsonRpcMessage(msg, ctx) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return {
            jsonrpc: '2.0',
            id: msg && msg.id !== undefined ? msg.id : null,
            error: { code: -32600, message: 'Invalid Request' }
        };
    }

    if (msg.method.startsWith('notifications/')) {
        return null;
    }

    const id = msg.id !== undefined ? msg.id : null;
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

    if (msg.method === 'initialize') {
        const requestedVersion = typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05';
        const supported = ['2025-03-26', '2024-11-05'].includes(requestedVersion) ? requestedVersion : '2024-11-05';
        return {
            jsonrpc: '2.0',
            id,
            result: {
                protocolVersion: supported,
                capabilities: {
                    tools: { listChanged: false },
                    resources: { subscribe: false, listChanged: false }
                },
                serverInfo: {
                    name: 'easy-there-mcp',
                    version: '1.0.0'
                }
            }
        };
    }

    if (msg.method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
    }

    if (msg.method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    }

    if (msg.method === 'tools/call') {
        const toolName = params.name;
        const toolArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        try {
            const output = await executeTool(toolName, toolArgs, ctx);
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
                    isError: false
                }
            };
        } catch (err) {
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: err.message || 'Tool execution failed' }],
                    isError: true
                }
            };
        }
    }

    if (msg.method === 'resources/list') {
        return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
    }

    if (msg.method === 'resources/read') {
        const uri = params.uri;
        const userDoc = (await getFirestoreDoc(ctx.projectId, ctx.accessToken, `users/${encodeURIComponent(ctx.uid)}`)) || {};
        let payload = null;
        if (uri === 'easythere://todos') payload = userDoc.todos || [];
        else if (uri === 'easythere://projects') payload = userDoc.projects || [];
        else if (uri === 'easythere://events') payload = userDoc.events || {};
        else if (uri === 'easythere://memories') payload = userDoc.aiSettings?.memories || [];
        else {
            return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Resource not found' } };
        }
        return {
            jsonrpc: '2.0',
            id,
            result: {
                contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }]
            }
        };
    }

    return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${msg.method}` }
    };
}

module.exports = async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id');

    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }

    if (req.method === 'DELETE') {
        return res.status(200).json({ ok: true });
    }

    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST, DELETE, OPTIONS');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const sa = getServiceAccountConfig();
    if (!sa) {
        return res.status(503).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32000, message: 'MCP server requires FIREBASE_SERVICE_ACCOUNT environment variable' }
        });
    }

    let accessToken;
    try {
        accessToken = await getAccessToken(sa);
    } catch (e) {
        return res.status(503).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32000, message: 'Database authentication unavailable' }
        });
    }

    const projectId = sa.project_id || 'easy-there-7901';
    let uid = null;
    try {
        uid = await authenticateBearer(req, projectId, accessToken);
    } catch (e) {
        return res.status(500).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32000, message: 'Authentication verification failed' }
        });
    }

    if (!uid) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        return res.status(401).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32001, message: 'Unauthorized: valid Easy There MCP Bearer token required' }
        });
    }

    const body = req.body;
    const ctx = { projectId, accessToken, uid };

    if (Array.isArray(body)) {
        const responses = [];
        for (const item of body) {
            const resp = await handleJsonRpcMessage(item, ctx);
            if (resp !== null) responses.push(resp);
        }
        if (responses.length === 0) {
            return res.status(202).end();
        }
        return res.status(200).json(responses);
    }

    const resp = await handleJsonRpcMessage(body, ctx);
    if (resp === null) {
        return res.status(202).end();
    }
    return res.status(200).json(resp);
};
