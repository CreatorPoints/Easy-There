const fsHelper = require('./_firestore.js');
const webPush = require('./_webpush.js');

const READ_ONLY_TOOLS = new Set([
    'list_todos',
    'list_projects',
    'get_project',
    'list_events',
    'list_memories',
    'list_notes',
    'get_note',
    'list_reminders',
    'list_timetable',
    'get_screentime',
    'get_agenda',
    'search_all'
]);

const ALLOWED_PROJECT_STATUSES = new Set(['planning', 'active', 'paused', 'completed', 'archived']);
const ALLOWED_PRIORITIES = new Set(['low', 'medium', 'high']);
const ALLOWED_COLORS = new Set(['default', 'blue', 'green', 'purple', 'coral']);
const ALLOWED_RECURRENCE = new Set(['none', 'daily', 'weekly', 'monthly']);
const ALLOWED_TASK_STAGES = new Set(['todo', 'in_progress', 'done']);
const ALLOWED_REMINDER_TYPES = new Set(['daily', 'weekly', 'monthly', 'dates']);
const ALLOWED_TIMETABLE_CATEGORIES = new Set(['routine', 'study', 'break', 'health', 'leisure', 'meals', 'sleep']);

const DAY_NAME_MAP = {
    sun: 0, sunday: 0,
    mon: 1, monday: 1,
    tue: 2, tues: 2, tuesday: 2,
    wed: 3, wednesday: 3,
    thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5,
    sat: 6, saturday: 6
};

function parseTimetableDay(val) {
    if (typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 6) return val;
    if (typeof val === 'string') {
        const s = val.trim().toLowerCase();
        if (/^[0-6]$/.test(s)) return Number(s);
        if (Object.prototype.hasOwnProperty.call(DAY_NAME_MAP, s)) return DAY_NAME_MAP[s];
    }
    return null;
}

function normalizeTimetableDays(raw) {
    if (!Array.isArray(raw)) return [];
    const set = new Set();
    raw.forEach(item => {
        const d = parseTimetableDay(item);
        if (d !== null) set.add(d);
    });
    return Array.from(set).sort((a, b) => a - b);
}

function slotAppliesToDay(slot, dayNum) {
    if (dayNum === null || dayNum === undefined) return true;
    const days = Array.isArray(slot?.days) ? slot.days : [];
    if (days.length === 0 || days.length === 7) return true;
    return days.includes(dayNum);
}

function normalizeTimetableTime(val, required) {
    const s = String(val || '').trim();
    if (!s) {
        if (required) throw new Error('startTime must be valid 24h HH:MM');
        return '';
    }
    const m = s.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) throw new Error('Time must be valid 24h HH:MM');
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) throw new Error('Time must be valid 24h HH:MM');
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function reminderMatchesDate(rem, dateStr) {
    if (!rem || rem.enabled === false || !fsHelper.isValidCalendarDate(dateStr)) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const type = rem.scheduleType || 'daily';
    if (type === 'daily') return true;
    if (type === 'weekly') {
        const days = Array.isArray(rem.daysOfWeek) ? rem.daysOfWeek.map(Number) : [];
        return days.includes(dt.getUTCDay());
    }
    if (type === 'monthly') {
        return Number(rem.dayOfMonth) === d;
    }
    if (type === 'dates') {
        return Array.isArray(rem.dates) && rem.dates.includes(dateStr);
    }
    return false;
}

function normalizeReminderTime(val) {
    const s = String(val || '').trim();
    if (!s) return '';
    const m = s.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) throw new Error('time must be valid 24h HH:MM or empty string');
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h < 0 || h > 23 || min < 0 || min > 59) throw new Error('time must be valid 24h HH:MM');
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

function nextRecurrenceDate(dateStr, recurrence) {
    if (!fsHelper.isValidCalendarDate(dateStr) || !recurrence || recurrence === 'none') return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (recurrence === 'daily') dt.setUTCDate(dt.getUTCDate() + 1);
    else if (recurrence === 'weekly') dt.setUTCDate(dt.getUTCDate() + 7);
    else if (recurrence === 'monthly') dt.setUTCMonth(dt.getUTCMonth() + 1);
    return dt.toISOString().slice(0, 10);
}

function normalizeLinks(links) {
    const raw = links && typeof links === 'object' ? links : {};
    return {
        repoUrl: fsHelper.sanitizeHttpUrl(raw.repoUrl),
        liveUrl: fsHelper.sanitizeHttpUrl(raw.liveUrl),
        docsUrl: fsHelper.sanitizeHttpUrl(raw.docsUrl)
    };
}

function extractBacklinks(text) {
    const out = [];
    const re = /\[\[([^\]]+)\]\]/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
        const val = m[1].trim();
        if (val && !out.includes(val)) out.push(val);
    }
    return out;
}

const TOOLS = [
    {
        name: 'list_todos',
        description: 'List standalone to-do items with stable IDs, priority, dueDate, and recurrence.',
        inputSchema: {
            type: 'object',
            properties: {
                completed: { type: 'boolean' },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] }
            }
        }
    },
    {
        name: 'add_todo',
        description: 'Add a standalone to-do item with optional priority, dueDate (YYYY-MM-DD), and recurrence.',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string' },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                dueDate: { type: 'string', description: 'YYYY-MM-DD' },
                recurrence: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'] }
            },
            required: ['text']
        }
    },
    {
        name: 'update_todo',
        description: 'Update an existing standalone to-do by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Todo ID (todo_...)' },
                text: { type: 'string' },
                completed: { type: 'boolean' },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                dueDate: { type: 'string', description: 'YYYY-MM-DD or empty string' },
                recurrence: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'] }
            },
            required: ['id']
        }
    },
    {
        name: 'toggle_todo',
        description: 'Toggle or set completion on a standalone to-do by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Todo ID (todo_...)' },
                completed: { type: 'boolean' }
            },
            required: ['id']
        }
    },
    {
        name: 'delete_todo',
        description: 'Delete a standalone to-do by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Todo ID (todo_...)' }
            },
            required: ['id']
        }
    },
    {
        name: 'list_projects',
        description: 'List projects with optional status/tag filters and summaryOnly mode to minimize tokens.',
        inputSchema: {
            type: 'object',
            properties: {
                status: { type: 'string', enum: ['planning', 'active', 'paused', 'completed', 'archived'] },
                tag: { type: 'string' },
                includeArchived: { type: 'boolean' },
                summaryOnly: { type: 'boolean', description: 'Omit full Markdown notes and tasks array for lightweight listing' }
            }
        }
    },
    {
        name: 'get_project',
        description: 'Get full project details, links, Markdown notes, and tasks by id, slug, or slugHistory.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project id or slug' }
            },
            required: ['project']
        }
    },
    {
        name: 'create_project',
        description: 'Create a project with dedicated /projects/<slug> page, properties, structured links, and Markdown notes.',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                description: { type: 'string' },
                dueDate: { type: 'string', description: 'YYYY-MM-DD' },
                color: { type: 'string', enum: ['default', 'blue', 'green', 'purple', 'coral'] },
                status: { type: 'string', enum: ['planning', 'active', 'paused', 'completed', 'archived'] },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                tags: { type: 'array', items: { type: 'string' } },
                links: {
                    type: 'object',
                    properties: {
                        repoUrl: { type: 'string' },
                        liveUrl: { type: 'string' },
                        docsUrl: { type: 'string' }
                    }
                },
                notes: { type: 'string' }
            },
            required: ['title']
        }
    },
    {
        name: 'update_project',
        description: 'Update a project properties, links, or notes (uses optimistic locking and preserves slugHistory).',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project id or slug' },
                title: { type: 'string' },
                description: { type: 'string' },
                dueDate: { type: 'string', description: 'YYYY-MM-DD or empty string' },
                color: { type: 'string', enum: ['default', 'blue', 'green', 'purple', 'coral'] },
                status: { type: 'string', enum: ['planning', 'active', 'paused', 'completed', 'archived'] },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                tags: { type: 'array', items: { type: 'string' } },
                links: {
                    type: 'object',
                    properties: {
                        repoUrl: { type: 'string' },
                        liveUrl: { type: 'string' },
                        docsUrl: { type: 'string' }
                    }
                },
                notes: { type: 'string', description: 'Replace full Markdown notes' },
                appendNotes: { type: 'string', description: 'Append Markdown to existing notes' }
            },
            required: ['project']
        }
    },
    {
        name: 'archive_project',
        description: 'Archive or unarchive a project safely without hard deletion.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project id or slug' },
                archived: { type: 'boolean', description: 'Defaults to true' }
            },
            required: ['project']
        }
    },
    {
        name: 'delete_project',
        description: 'Permanently delete a project by strict id or slug (requires confirm: true). Prefer archive_project.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Strict project id or slug' },
                confirm: { type: 'boolean' }
            },
            required: ['project', 'confirm']
        }
    },
    {
        name: 'add_project_task',
        description: 'Add a task inside a project with optional priority, status, dueDate, notes, and url.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project id or slug' },
                text: { type: 'string' },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                status: { type: 'string', enum: ['todo', 'in_progress', 'done'] },
                dueDate: { type: 'string', description: 'YYYY-MM-DD' },
                notes: { type: 'string' },
                url: { type: 'string' }
            },
            required: ['project', 'text']
        }
    },
    {
        name: 'update_project_task',
        description: 'Update a task inside a project by strict taskId.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project id or slug' },
                taskId: { type: 'string', description: 'Task ID (task_...)' },
                text: { type: 'string' },
                status: { type: 'string', enum: ['todo', 'in_progress', 'done'] },
                completed: { type: 'boolean' },
                priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                dueDate: { type: 'string', description: 'YYYY-MM-DD or empty string' },
                notes: { type: 'string' },
                url: { type: 'string' }
            },
            required: ['project', 'taskId']
        }
    },
    {
        name: 'toggle_project_task',
        description: 'Toggle or set completion on a project task by strict taskId.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project id or slug' },
                taskId: { type: 'string', description: 'Task ID (task_...)' },
                completed: { type: 'boolean' }
            },
            required: ['project', 'taskId']
        }
    },
    {
        name: 'delete_project_task',
        description: 'Remove a task from a project by strict taskId.',
        inputSchema: {
            type: 'object',
            properties: {
                project: { type: 'string', description: 'Project id or slug' },
                taskId: { type: 'string', description: 'Task ID (task_...)' }
            },
            required: ['project', 'taskId']
        }
    },
    {
        name: 'list_events',
        description: 'List calendar events with stable IDs, timezone, notes, url, and recurrence.',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'YYYY-MM-DD' },
                fromDate: { type: 'string', description: 'YYYY-MM-DD' },
                toDate: { type: 'string', description: 'YYYY-MM-DD' }
            }
        }
    },
    {
        name: 'add_event',
        description: 'Schedule a calendar event (validates real calendar date & startTime < endTime).',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'YYYY-MM-DD' },
                title: { type: 'string' },
                startTime: { type: 'string', description: '24h HH:MM (omit for All Day)' },
                endTime: { type: 'string', description: '24h HH:MM' },
                timezone: { type: 'string', description: 'IANA timezone e.g. Asia/Kolkata or UTC' },
                notes: { type: 'string' },
                url: { type: 'string' },
                recurrence: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'] }
            },
            required: ['date', 'title']
        }
    },
    {
        name: 'update_event',
        description: 'Reschedule or edit a calendar event by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Event ID (evt_...)' },
                date: { type: 'string', description: 'YYYY-MM-DD' },
                title: { type: 'string' },
                startTime: { type: 'string', description: '24h HH:MM or "all_day"' },
                endTime: { type: 'string', description: '24h HH:MM' },
                timezone: { type: 'string' },
                notes: { type: 'string' },
                url: { type: 'string' },
                recurrence: { type: 'string', enum: ['none', 'daily', 'weekly', 'monthly'] }
            },
            required: ['id']
        }
    },
    {
        name: 'delete_event',
        description: 'Delete a calendar event by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Event ID (evt_...)' }
            },
            required: ['id']
        }
    },
    {
        name: 'list_memories',
        description: 'List saved AI long-term memories with stable IDs.',
        inputSchema: { type: 'object', properties: {} }
    },
    {
        name: 'add_memory',
        description: 'Save a long-term memory with stable ID.',
        inputSchema: {
            type: 'object',
            properties: { text: { type: 'string' } },
            required: ['text']
        }
    },
    {
        name: 'delete_memory',
        description: 'Delete a saved AI memory by strict id or exact text match.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Memory ID (mem_...)' },
                exactText: { type: 'string', description: 'Exact case-insensitive text match' }
            }
        }
    },
    {
        name: 'list_notes',
        description: 'List standalone second-brain notes with folders, tags, and [[Project]] backlinks.',
        inputSchema: {
            type: 'object',
            properties: {
                folder: { type: 'string' },
                tag: { type: 'string' },
                summaryOnly: { type: 'boolean' }
            }
        }
    },
    {
        name: 'get_note',
        description: 'Get full Markdown content of a standalone note by id.',
        inputSchema: {
            type: 'object',
            properties: { id: { type: 'string' } },
            required: ['id']
        }
    },
    {
        name: 'create_note',
        description: 'Create a standalone Markdown note with optional folder, tags, and [[Project]] backlinks.',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                folder: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
                content: { type: 'string' }
            },
            required: ['title']
        }
    },
    {
        name: 'update_note',
        description: 'Update a standalone note by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string' },
                title: { type: 'string' },
                folder: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
                content: { type: 'string' },
                appendContent: { type: 'string' }
            },
            required: ['id']
        }
    },
    {
        name: 'delete_note',
        description: 'Delete a standalone note by strict id.',
        inputSchema: {
            type: 'object',
            properties: { id: { type: 'string' } },
            required: ['id']
        }
    },
    {
        name: 'get_agenda',
        description: 'Get today agenda in one call: today events plus overdue, due-today, and high-priority todos & project tasks.',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'Reference YYYY-MM-DD (defaults to UTC today)' }
            }
        }
    },
    {
        name: 'search_all',
        description: 'Search across projects, project tasks, standalone notes, todos, calendar events, and memories.',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string' }
            },
            required: ['query']
        }
    },
    {
        name: 'list_reminders',
        description: 'List recurring/scheduled Tasks reminders (daily, weekly weekdays, monthly, or specific dates).',
        inputSchema: {
            type: 'object',
            properties: {
                enabled: { type: 'boolean' },
                date: { type: 'string', description: 'Optional YYYY-MM-DD to filter reminders matching that date' }
            }
        }
    },
    {
        name: 'add_reminder',
        description: 'Create a scheduled Task reminder (daily, weekly on weekdays 0=Sun..6=Sat, monthly on dayOfMonth 1..31, or specific YYYY-MM-DD dates).',
        inputSchema: {
            type: 'object',
            properties: {
                title: { type: 'string' },
                scheduleType: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'dates'] },
                daysOfWeek: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, description: '0=Sun..6=Sat (for weekly)' },
                dayOfMonth: { type: 'integer', minimum: 1, maximum: 31, description: 'Day of month (for monthly)' },
                dates: { type: 'array', items: { type: 'string' }, description: 'YYYY-MM-DD list (for dates)' },
                time: { type: 'string', description: 'Optional 24h HH:MM reminder time' },
                notes: { type: 'string' },
                url: { type: 'string' },
                enabled: { type: 'boolean' }
            },
            required: ['title', 'scheduleType']
        }
    },
    {
        name: 'update_reminder',
        description: 'Update an existing scheduled Task reminder by strict id (rem_...).',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Reminder ID (rem_...)' },
                title: { type: 'string' },
                scheduleType: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'dates'] },
                daysOfWeek: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 } },
                dayOfMonth: { type: 'integer', minimum: 1, maximum: 31 },
                dates: { type: 'array', items: { type: 'string' } },
                time: { type: 'string' },
                notes: { type: 'string' },
                url: { type: 'string' },
                enabled: { type: 'boolean' },
                lastCompletedDate: { type: 'string', description: 'YYYY-MM-DD or empty string' }
            },
            required: ['id']
        }
    },
    {
        name: 'toggle_reminder',
        description: 'Enable/pause a scheduled Task reminder or mark it done for a date by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Reminder ID (rem_...)' },
                enabled: { type: 'boolean' },
                completedDate: { type: 'string', description: 'Optional YYYY-MM-DD to mark done for that date' }
            },
            required: ['id']
        }
    },
    {
        name: 'delete_reminder',
        description: 'Delete a scheduled Task reminder by strict id.',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Reminder ID (rem_...)' }
            },
            required: ['id']
        }
    },
    {
        name: 'get_screentime',
        description: 'Get Screen Time app usage and hourly/daily totals synced from Easy There Desktop. Provide optional date (YYYY-MM-DD) or days range (1-30, default 7).',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'Optional single YYYY-MM-DD date' },
                days: { type: 'number', description: 'Optional number of recent days to return (1-30, default 7)' }
            }
        }
    },
    {
        name: 'list_timetable',
        description: 'List Timetable slots sorted chronologically, optionally filtered by day (0=Sun..6=Sat or weekday name).',
        inputSchema: {
            type: 'object',
            properties: {
                day: { description: 'Optional weekday filter (0-6 or monday..sunday)' }
            }
        }
    },
    {
        name: 'add_timetable_slot',
        description: 'Add a slot to the Timetable. Omit days or pass [] for every day.',
        inputSchema: {
            type: 'object',
            properties: {
                startTime: { type: 'string', description: '24h HH:MM' },
                endTime: { type: 'string', description: 'Optional 24h HH:MM' },
                activity: { type: 'string' },
                category: { type: 'string', enum: ['routine', 'study', 'break', 'health', 'leisure', 'meals', 'sleep'] },
                days: { type: 'array', description: 'Weekdays (0=Sun..6=Sat or names like monday). Empty = every day.', items: {} },
                notes: { type: 'string' }
            },
            required: ['startTime', 'activity']
        }
    },
    {
        name: 'update_timetable_slot',
        description: 'Update an existing Timetable slot by strict id (tt_...).',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Slot ID (tt_...)' },
                startTime: { type: 'string', description: '24h HH:MM' },
                endTime: { type: 'string', description: '24h HH:MM or empty string' },
                activity: { type: 'string' },
                category: { type: 'string', enum: ['routine', 'study', 'break', 'health', 'leisure', 'meals', 'sleep'] },
                days: { type: 'array', description: 'Weekdays (0=Sun..6=Sat or names like monday). Empty = every day.', items: {} },
                notes: { type: 'string' }
            },
            required: ['id']
        }
    },
    {
        name: 'delete_timetable_slot',
        description: 'Delete a Timetable slot by strict id (tt_...).',
        inputSchema: {
            type: 'object',
            properties: {
                id: { type: 'string', description: 'Slot ID (tt_...)' }
            },
            required: ['id']
        }
    },
    {
        name: 'replace_timetable',
        description: 'Replace the Timetable with a new list of slots. Pass optional day to replace only that weekday while keeping other days intact.',
        inputSchema: {
            type: 'object',
            properties: {
                day: { description: 'Optional weekday (0-6 or monday..sunday) to replace only that day' },
                slots: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            startTime: { type: 'string' },
                            endTime: { type: 'string' },
                            activity: { type: 'string' },
                            category: { type: 'string', enum: ['routine', 'study', 'break', 'health', 'leisure', 'meals', 'sleep'] },
                            days: { type: 'array', items: {} },
                            notes: { type: 'string' }
                        },
                        required: ['startTime', 'activity']
                    }
                }
            },
            required: ['slots']
        }
    },
    {
        name: 'batch_mutate',
        description: 'Execute multiple tool operations sequentially in one request.',
        inputSchema: {
            type: 'object',
            properties: {
                operations: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            tool: { type: 'string' },
                            arguments: { type: 'object' }
                        },
                        required: ['tool']
                    }
                }
            },
            required: ['operations']
        }
    }
];

function summarizeProject(p, summaryOnly) {
    const slug = fsHelper.getProjectSlug(p);
    const tasks = Array.isArray(p.tasks) ? p.tasks : [];
    const doneCount = tasks.filter(t => t.completed || t.status === 'done').length;
    const base = {
        id: p.id,
        slug,
        slugHistory: Array.isArray(p.slugHistory) ? p.slugHistory : [],
        url: `/projects/${slug}`,
        title: p.title,
        description: p.description || '',
        dueDate: p.dueDate || '',
        color: p.color || 'default',
        status: p.status || 'active',
        priority: p.priority || 'medium',
        tags: Array.isArray(p.tags) ? p.tags : [],
        links: normalizeLinks(p.links),
        taskStats: { total: tasks.length, done: doneCount }
    };
    if (!summaryOnly) {
        base.notes = typeof p.notes === 'string' ? p.notes : '';
        base.tasks = tasks;
    }
    return base;
}

async function executeTool(name, args, ctx) {
    if (!READ_ONLY_TOOLS.has(name) && ctx.scope === 'read') {
        throw new Error('Forbidden: this MCP token has read-only scope');
    }

    const { projectId, accessToken, uid } = ctx;
    const uidEnc = encodeURIComponent(uid);
    await fsHelper.ensureMigrated(projectId, accessToken, uid);

    if (name === 'list_todos') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/todos`);
        let items = docs.map(d => ({
            id: d.id,
            text: d.data.text || '',
            completed: Boolean(d.data.completed),
            priority: d.data.priority || 'medium',
            dueDate: d.data.dueDate || '',
            recurrence: d.data.recurrence || 'none'
        }));
        if (typeof args.completed === 'boolean') items = items.filter(t => t.completed === args.completed);
        if (ALLOWED_PRIORITIES.has(args.priority)) items = items.filter(t => t.priority === args.priority);
        return { todos: items, total: docs.length };
    }

    if (name === 'add_todo') {
        const text = String(args.text || '').trim().slice(0, 500);
        if (!text) throw new Error('Task text is required');
        if (args.dueDate && !fsHelper.isValidCalendarDate(args.dueDate)) {
            throw new Error('dueDate must be a valid YYYY-MM-DD calendar date');
        }
        const id = fsHelper.makeId('todo');
        const todo = {
            id,
            text,
            completed: false,
            priority: ALLOWED_PRIORITIES.has(args.priority) ? args.priority : 'medium',
            dueDate: args.dueDate || '',
            recurrence: ALLOWED_RECURRENCE.has(args.recurrence) ? args.recurrence : 'none',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(id)}`, todo);
        return { ok: true, todo };
    }

    if (name === 'update_todo') {
        if (!args.id) throw new Error('id is required');
        const existing = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(args.id)}`);
        if (!existing) throw new Error('To-do not found');
        const updates = { updatedAt: new Date().toISOString() };
        if (typeof args.text === 'string' && args.text.trim()) updates.text = args.text.trim().slice(0, 500);
        if (typeof args.completed === 'boolean') updates.completed = args.completed;
        if (ALLOWED_PRIORITIES.has(args.priority)) updates.priority = args.priority;
        if (typeof args.dueDate === 'string') {
            if (args.dueDate && !fsHelper.isValidCalendarDate(args.dueDate)) throw new Error('Invalid dueDate');
            updates.dueDate = args.dueDate;
        }
        if (ALLOWED_RECURRENCE.has(args.recurrence)) updates.recurrence = args.recurrence;
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(args.id)}`, updates, existing.updateTime);
        return { ok: true, todo: saved.data };
    }

    if (name === 'toggle_todo') {
        if (!args.id) throw new Error('id is required');
        const existing = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(args.id)}`);
        if (!existing) throw new Error('To-do not found');
        const nextCompleted = typeof args.completed === 'boolean' ? args.completed : !Boolean(existing.data.completed);
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(args.id)}`, {
            completed: nextCompleted,
            updatedAt: new Date().toISOString()
        }, existing.updateTime);
        let spawnedNext = null;
        if (nextCompleted && existing.data.recurrence && existing.data.recurrence !== 'none' && existing.data.dueDate) {
            const nextDue = nextRecurrenceDate(existing.data.dueDate, existing.data.recurrence);
            if (nextDue) {
                const nextId = fsHelper.makeId('todo');
                spawnedNext = {
                    id: nextId,
                    text: existing.data.text,
                    completed: false,
                    priority: existing.data.priority || 'medium',
                    dueDate: nextDue,
                    recurrence: existing.data.recurrence,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                };
                await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(nextId)}`, spawnedNext);
            }
        }
        return { ok: true, todo: saved.data, spawnedNext };
    }

    if (name === 'delete_todo') {
        if (!args.id) throw new Error('id is required');
        const deleted = await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/todos/${encodeURIComponent(args.id)}`);
        if (!deleted) throw new Error('To-do not found');
        return { ok: true, deletedId: args.id };
    }

    if (name === 'list_projects') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        let list = docs.map(d => d.data);
        if (args.status && ALLOWED_PROJECT_STATUSES.has(args.status)) {
            list = list.filter(p => (p.status || 'active') === args.status);
        } else if (!args.includeArchived) {
            list = list.filter(p => (p.status || 'active') !== 'archived');
        }
        if (args.tag) {
            const tq = String(args.tag).trim().toLowerCase();
            list = list.filter(p => Array.isArray(p.tags) && p.tags.some(t => String(t).toLowerCase() === tq));
        }
        return { projects: list.map(p => summarizeProject(p, Boolean(args.summaryOnly))) };
    }

    if (name === 'get_project') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        const found = fsHelper.findProject(docs.map(d => d.data), args.project);
        if (!found) throw new Error('Project not found');
        return { project: summarizeProject(found, false) };
    }

    if (name === 'create_project') {
        const title = String(args.title || '').trim().slice(0, 120);
        if (!title) throw new Error('Project title is required');
        if (args.dueDate && !fsHelper.isValidCalendarDate(args.dueDate)) throw new Error('Invalid dueDate');
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        const slug = fsHelper.createUniqueSlug(title, docs.map(d => d.data));
        const id = fsHelper.makeId('proj');
        const newProject = {
            id,
            slug,
            slugHistory: [],
            title,
            description: String(args.description || '').trim().slice(0, 2000),
            dueDate: args.dueDate || '',
            color: ALLOWED_COLORS.has(args.color) ? args.color : 'default',
            status: ALLOWED_PROJECT_STATUSES.has(args.status) ? args.status : 'active',
            priority: ALLOWED_PRIORITIES.has(args.priority) ? args.priority : 'medium',
            tags: Array.isArray(args.tags) ? args.tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean) : [],
            links: normalizeLinks(args.links),
            notes: typeof args.notes === 'string' ? args.notes.slice(0, 50000) : '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            tasks: []
        };
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(id)}`, newProject);
        return { ok: true, project: newProject, url: `/projects/${slug}` };
    }

    if (name === 'update_project') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        const targetDoc = docs.find(d => fsHelper.findProject([d.data], args.project));
        if (!targetDoc) throw new Error('Project not found');
        const project = { ...targetDoc.data };
        const updates = { updatedAt: new Date().toISOString() };

        if (typeof args.title === 'string' && args.title.trim()) {
            const nextTitle = args.title.trim().slice(0, 120);
            if (nextTitle !== project.title) {
                const oldSlug = fsHelper.getProjectSlug(project);
                const history = Array.isArray(project.slugHistory) ? [...project.slugHistory] : [];
                if (oldSlug && !history.includes(oldSlug)) history.push(oldSlug);
                const others = docs.filter(d => d.id !== targetDoc.id).map(d => d.data);
                updates.title = nextTitle;
                updates.slug = fsHelper.createUniqueSlug(nextTitle, others);
                updates.slugHistory = history;
            }
        }
        if (typeof args.description === 'string') updates.description = args.description.trim().slice(0, 2000);
        if (typeof args.dueDate === 'string') {
            if (args.dueDate && !fsHelper.isValidCalendarDate(args.dueDate)) throw new Error('Invalid dueDate');
            updates.dueDate = args.dueDate;
        }
        if (ALLOWED_COLORS.has(args.color)) updates.color = args.color;
        if (ALLOWED_PROJECT_STATUSES.has(args.status)) updates.status = args.status;
        if (ALLOWED_PRIORITIES.has(args.priority)) updates.priority = args.priority;
        if (Array.isArray(args.tags)) {
            updates.tags = args.tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean);
        }
        if (args.links && typeof args.links === 'object') {
            const curLinks = normalizeLinks(project.links);
            updates.links = {
                repoUrl: 'repoUrl' in args.links ? fsHelper.sanitizeHttpUrl(args.links.repoUrl) : curLinks.repoUrl,
                liveUrl: 'liveUrl' in args.links ? fsHelper.sanitizeHttpUrl(args.links.liveUrl) : curLinks.liveUrl,
                docsUrl: 'docsUrl' in args.links ? fsHelper.sanitizeHttpUrl(args.links.docsUrl) : curLinks.docsUrl
            };
        }
        if (typeof args.notes === 'string') {
            updates.notes = args.notes.slice(0, 50000);
        } else if (typeof args.appendNotes === 'string' && args.appendNotes.trim()) {
            const existing = typeof project.notes === 'string' ? project.notes : '';
            updates.notes = (existing ? `${existing}\n\n${args.appendNotes}` : args.appendNotes).slice(0, 50000);
        }

        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(targetDoc.docId)}`, updates, targetDoc.updateTime);
        return { ok: true, project: saved.data, url: `/projects/${fsHelper.getProjectSlug(saved.data)}` };
    }

    if (name === 'archive_project') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        const targetDoc = docs.find(d => fsHelper.findProject([d.data], args.project));
        if (!targetDoc) throw new Error('Project not found');
        const nextStatus = args.archived === false ? 'active' : 'archived';
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(targetDoc.docId)}`, {
            status: nextStatus,
            updatedAt: new Date().toISOString()
        }, targetDoc.updateTime);
        return { ok: true, project: summarizeProject(saved.data, true) };
    }

    if (name === 'delete_project') {
        if (args.confirm !== true) throw new Error('confirm: true is required to permanently delete a project');
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        const q = String(args.project || '').trim().toLowerCase();
        const targetDoc = docs.find(d =>
            (d.data.id && d.data.id.toLowerCase() === q) ||
            fsHelper.getProjectSlug(d.data).toLowerCase() === q
        );
        if (!targetDoc) throw new Error('Project not found by strict id or slug');
        await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(targetDoc.docId)}`);
        return { ok: true, deletedId: targetDoc.id, deletedSlug: fsHelper.getProjectSlug(targetDoc.data) };
    }

    if (name === 'add_project_task') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        const targetDoc = docs.find(d => fsHelper.findProject([d.data], args.project));
        if (!targetDoc) throw new Error('Project not found');
        const text = String(args.text || '').trim().slice(0, 500);
        if (!text) throw new Error('Task text is required');
        if (args.dueDate && !fsHelper.isValidCalendarDate(args.dueDate)) throw new Error('Invalid dueDate');
        const status = ALLOWED_TASK_STAGES.has(args.status) ? args.status : 'todo';
        const newTask = {
            id: fsHelper.makeId('task'),
            text,
            status,
            completed: status === 'done',
            priority: ALLOWED_PRIORITIES.has(args.priority) ? args.priority : 'medium',
            dueDate: args.dueDate || '',
            notes: typeof args.notes === 'string' ? args.notes.slice(0, 2000) : '',
            url: fsHelper.sanitizeHttpUrl(args.url)
        };
        const tasks = Array.isArray(targetDoc.data.tasks) ? [...targetDoc.data.tasks, newTask] : [newTask];
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(targetDoc.docId)}`, {
            tasks,
            updatedAt: new Date().toISOString()
        }, targetDoc.updateTime);
        return { ok: true, projectSlug: fsHelper.getProjectSlug(targetDoc.data), task: newTask };
    }

    if (name === 'update_project_task' || name === 'toggle_project_task' || name === 'delete_project_task') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`);
        const targetDoc = docs.find(d => fsHelper.findProject([d.data], args.project));
        if (!targetDoc) throw new Error('Project not found');
        const tasks = Array.isArray(targetDoc.data.tasks) ? [...targetDoc.data.tasks] : [];
        const tid = String(args.taskId || '').trim();
        const idx = tasks.findIndex(t => t.id === tid);
        if (idx < 0) throw new Error('Project task not found by strict taskId');

        if (name === 'delete_project_task') {
            const [removed] = tasks.splice(idx, 1);
            await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(targetDoc.docId)}`, {
                tasks,
                updatedAt: new Date().toISOString()
            }, targetDoc.updateTime);
            return { ok: true, projectSlug: fsHelper.getProjectSlug(targetDoc.data), deleted: removed };
        }

        const task = { ...tasks[idx] };
        if (name === 'toggle_project_task') {
            const nextCompleted = typeof args.completed === 'boolean' ? args.completed : !Boolean(task.completed);
            task.completed = nextCompleted;
            task.status = nextCompleted ? 'done' : 'todo';
        } else {
            if (typeof args.text === 'string' && args.text.trim()) task.text = args.text.trim().slice(0, 500);
            if (ALLOWED_TASK_STAGES.has(args.status)) {
                task.status = args.status;
                task.completed = args.status === 'done';
            } else if (typeof args.completed === 'boolean') {
                task.completed = args.completed;
                task.status = args.completed ? 'done' : 'todo';
            }
            if (ALLOWED_PRIORITIES.has(args.priority)) task.priority = args.priority;
            if (typeof args.dueDate === 'string') {
                if (args.dueDate && !fsHelper.isValidCalendarDate(args.dueDate)) throw new Error('Invalid dueDate');
                task.dueDate = args.dueDate;
            }
            if (typeof args.notes === 'string') task.notes = args.notes.slice(0, 2000);
            if (typeof args.url === 'string') task.url = fsHelper.sanitizeHttpUrl(args.url);
        }
        tasks[idx] = task;
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/projects/${encodeURIComponent(targetDoc.docId)}`, {
            tasks,
            updatedAt: new Date().toISOString()
        }, targetDoc.updateTime);
        return { ok: true, projectSlug: fsHelper.getProjectSlug(targetDoc.data), task };
    }

    if (name === 'list_events') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/events`);
        let list = docs.map(d => d.data);
        if (args.date) list = list.filter(e => e.date === args.date);
        if (args.fromDate) list = list.filter(e => e.date >= args.fromDate);
        if (args.toDate) list = list.filter(e => e.date <= args.toDate);
        list.sort((a, b) => (a.date || '').localeCompare(b.date || '') || ((a.startMinutes ?? -1) - (b.startMinutes ?? -1)));
        return { events: list };
    }

    if (name === 'add_event') {
        const date = String(args.date || '').trim();
        if (!fsHelper.isValidCalendarDate(date)) throw new Error('date must be a valid YYYY-MM-DD calendar date');
        const title = String(args.title || '').trim().slice(0, 200);
        if (!title) throw new Error('Event title is required');
        const range = fsHelper.parseTimeRange(args.startTime, args.endTime);
        const id = fsHelper.makeId('evt');
        const ev = {
            id,
            date,
            title,
            time: range.time,
            startMinutes: range.startMinutes,
            endMinutes: range.endMinutes,
            timezone: String(args.timezone || 'UTC').trim().slice(0, 64) || 'UTC',
            notes: typeof args.notes === 'string' ? args.notes.slice(0, 2000) : '',
            url: fsHelper.sanitizeHttpUrl(args.url),
            recurrence: ALLOWED_RECURRENCE.has(args.recurrence) ? args.recurrence : 'none',
            source: 'manual',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/events/${encodeURIComponent(id)}`, ev);
        return { ok: true, event: ev };
    }

    if (name === 'update_event') {
        if (!args.id) throw new Error('id is required');
        const existing = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/events/${encodeURIComponent(args.id)}`);
        if (!existing) throw new Error('Event not found');
        const updates = { updatedAt: new Date().toISOString() };
        if (typeof args.date === 'string') {
            if (!fsHelper.isValidCalendarDate(args.date)) throw new Error('Invalid date');
            updates.date = args.date;
        }
        if (typeof args.title === 'string' && args.title.trim()) updates.title = args.title.trim().slice(0, 200);
        if (args.startTime === 'all_day') {
            updates.time = 'All Day';
            updates.startMinutes = null;
            updates.endMinutes = null;
        } else if (args.startTime !== undefined || args.endTime !== undefined) {
            const range = fsHelper.parseTimeRange(args.startTime, args.endTime);
            updates.time = range.time;
            updates.startMinutes = range.startMinutes;
            updates.endMinutes = range.endMinutes;
        }
        if (typeof args.timezone === 'string' && args.timezone.trim()) updates.timezone = args.timezone.trim().slice(0, 64);
        if (typeof args.notes === 'string') updates.notes = args.notes.slice(0, 2000);
        if (typeof args.url === 'string') updates.url = fsHelper.sanitizeHttpUrl(args.url);
        if (ALLOWED_RECURRENCE.has(args.recurrence)) updates.recurrence = args.recurrence;
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/events/${encodeURIComponent(args.id)}`, updates, existing.updateTime);
        return { ok: true, event: saved.data };
    }

    if (name === 'delete_event') {
        if (!args.id) throw new Error('id is required');
        const deleted = await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/events/${encodeURIComponent(args.id)}`);
        if (!deleted) throw new Error('Event not found');
        return { ok: true, deletedId: args.id };
    }

    if (name === 'list_memories') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/memories`);
        return { memories: docs.map(d => ({ id: d.id, text: d.data.text || '' })) };
    }

    if (name === 'add_memory') {
        const text = String(args.text || '').trim().slice(0, 300);
        if (!text) throw new Error('Memory text is required');
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/memories`);
        const existing = docs.find(d => String(d.data.text || '').toLowerCase() === text.toLowerCase());
        if (existing) return { ok: true, memory: existing.data };
        const id = fsHelper.makeId('mem');
        const mem = { id, text, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/memories/${encodeURIComponent(id)}`, mem);
        return { ok: true, memory: mem };
    }

    if (name === 'delete_memory') {
        if (args.id) {
            const deleted = await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/memories/${encodeURIComponent(args.id)}`);
            if (!deleted) throw new Error('Memory not found');
            return { ok: true, deletedId: args.id };
        }
        if (args.exactText) {
            const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/memories`);
            const q = String(args.exactText).trim().toLowerCase();
            const match = docs.find(d => String(d.data.text || '').trim().toLowerCase() === q);
            if (!match) throw new Error('Memory not found by exact text match');
            await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/memories/${encodeURIComponent(match.docId)}`);
            return { ok: true, deletedId: match.id };
        }
        throw new Error('Provide id or exactText to delete a memory');
    }

    if (name === 'list_notes') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/notes`);
        let notes = docs.map(d => d.data);
        if (args.folder) {
            const fq = String(args.folder).trim().toLowerCase();
            notes = notes.filter(n => String(n.folder || '').toLowerCase() === fq);
        }
        if (args.tag) {
            const tq = String(args.tag).trim().toLowerCase();
            notes = notes.filter(n => Array.isArray(n.tags) && n.tags.some(t => String(t).toLowerCase() === tq));
        }
        return {
            notes: notes.map(n => ({
                id: n.id,
                title: n.title || 'Untitled Note',
                folder: n.folder || 'General',
                tags: Array.isArray(n.tags) ? n.tags : [],
                backlinks: extractBacklinks(n.content),
                updatedAt: n.updatedAt || '',
                ...(args.summaryOnly ? {} : { content: n.content || '' })
            }))
        };
    }

    if (name === 'get_note') {
        if (!args.id) throw new Error('id is required');
        const doc = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/notes/${encodeURIComponent(args.id)}`);
        if (!doc) throw new Error('Note not found');
        return { note: { ...doc.data, backlinks: extractBacklinks(doc.data.content) } };
    }

    if (name === 'create_note') {
        const title = String(args.title || '').trim().slice(0, 160);
        if (!title) throw new Error('Note title is required');
        const id = fsHelper.makeId('note');
        const note = {
            id,
            title,
            folder: String(args.folder || 'General').trim().slice(0, 60) || 'General',
            tags: Array.isArray(args.tags) ? args.tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean) : [],
            content: typeof args.content === 'string' ? args.content.slice(0, 50000) : '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/notes/${encodeURIComponent(id)}`, note);
        return { ok: true, note: { ...note, backlinks: extractBacklinks(note.content) } };
    }

    if (name === 'update_note') {
        if (!args.id) throw new Error('id is required');
        const existing = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/notes/${encodeURIComponent(args.id)}`);
        if (!existing) throw new Error('Note not found');
        const updates = { updatedAt: new Date().toISOString() };
        if (typeof args.title === 'string' && args.title.trim()) updates.title = args.title.trim().slice(0, 160);
        if (typeof args.folder === 'string' && args.folder.trim()) updates.folder = args.folder.trim().slice(0, 60);
        if (Array.isArray(args.tags)) {
            updates.tags = args.tags.map(t => String(t).trim().slice(0, 32)).filter(Boolean);
        }
        if (typeof args.content === 'string') {
            updates.content = args.content.slice(0, 50000);
        } else if (typeof args.appendContent === 'string' && args.appendContent.trim()) {
            const cur = typeof existing.data.content === 'string' ? existing.data.content : '';
            updates.content = (cur ? `${cur}\n\n${args.appendContent}` : args.appendContent).slice(0, 50000);
        }
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/notes/${encodeURIComponent(args.id)}`, updates, existing.updateTime);
        return { ok: true, note: { ...saved.data, backlinks: extractBacklinks(saved.data.content) } };
    }

    if (name === 'delete_note') {
        if (!args.id) throw new Error('id is required');
        const deleted = await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/notes/${encodeURIComponent(args.id)}`);
        if (!deleted) throw new Error('Note not found');
        return { ok: true, deletedId: args.id };
    }

    if (name === 'list_reminders') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/reminders`);
        let items = docs.map(d => ({ ...(d.data || {}), id: d.id }));
        if (typeof args.enabled === 'boolean') items = items.filter(r => (r.enabled !== false) === args.enabled);
        if (args.date) {
            if (!fsHelper.isValidCalendarDate(args.date)) throw new Error('Invalid date');
            items = items.filter(r => reminderMatchesDate(r, args.date));
        }
        items.sort((a, b) => String(a.time || '99:99').localeCompare(String(b.time || '99:99')));
        return { reminders: items, total: docs.length };
    }

    if (name === 'add_reminder') {
        const title = String(args.title || '').trim().slice(0, 200);
        if (!title) throw new Error('Reminder title is required');
        const scheduleType = ALLOWED_REMINDER_TYPES.has(args.scheduleType) ? args.scheduleType : 'daily';
        const daysOfWeek = Array.isArray(args.daysOfWeek)
            ? Array.from(new Set(args.daysOfWeek.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))).sort((a, b) => a - b)
            : [];
        if (scheduleType === 'weekly' && daysOfWeek.length === 0) {
            throw new Error('daysOfWeek (0=Sun..6=Sat) is required for weekly reminders');
        }
        const dayOfMonth = Number.isInteger(Number(args.dayOfMonth)) && Number(args.dayOfMonth) >= 1 && Number(args.dayOfMonth) <= 31
            ? Number(args.dayOfMonth)
            : 1;
        const dates = Array.isArray(args.dates)
            ? Array.from(new Set(args.dates.map(s => String(s || '').trim()).filter(fsHelper.isValidCalendarDate))).sort()
            : [];
        if (scheduleType === 'dates' && dates.length === 0) {
            throw new Error('At least one valid YYYY-MM-DD date is required for dates scheduleType');
        }
        const id = fsHelper.makeId('rem');
        const reminder = {
            id,
            title,
            scheduleType,
            daysOfWeek: scheduleType === 'weekly' ? daysOfWeek : [],
            dayOfMonth: scheduleType === 'monthly' ? dayOfMonth : 1,
            dates: scheduleType === 'dates' ? dates : [],
            time: normalizeReminderTime(args.time),
            notes: typeof args.notes === 'string' ? args.notes.trim().slice(0, 2000) : '',
            url: fsHelper.sanitizeHttpUrl(args.url),
            enabled: typeof args.enabled === 'boolean' ? args.enabled : true,
            lastCompletedDate: '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/reminders/${encodeURIComponent(id)}`, reminder);
        return { ok: true, reminder };
    }

    if (name === 'update_reminder') {
        if (!args.id) throw new Error('id is required');
        const existing = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/reminders/${encodeURIComponent(args.id)}`);
        if (!existing) throw new Error('Reminder not found');
        const updates = { updatedAt: new Date().toISOString() };
        if (typeof args.title === 'string' && args.title.trim()) updates.title = args.title.trim().slice(0, 200);
        if (ALLOWED_REMINDER_TYPES.has(args.scheduleType)) updates.scheduleType = args.scheduleType;
        if (Array.isArray(args.daysOfWeek)) {
            updates.daysOfWeek = Array.from(new Set(args.daysOfWeek.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))).sort((a, b) => a - b);
        }
        if (args.dayOfMonth !== undefined) {
            const dom = Number(args.dayOfMonth);
            if (!Number.isInteger(dom) || dom < 1 || dom > 31) throw new Error('dayOfMonth must be 1..31');
            updates.dayOfMonth = dom;
        }
        if (Array.isArray(args.dates)) {
            updates.dates = Array.from(new Set(args.dates.map(s => String(s || '').trim()).filter(fsHelper.isValidCalendarDate))).sort();
        }
        if (typeof args.time === 'string') updates.time = normalizeReminderTime(args.time);
        if (typeof args.notes === 'string') updates.notes = args.notes.trim().slice(0, 2000);
        if (typeof args.url === 'string') updates.url = fsHelper.sanitizeHttpUrl(args.url);
        if (typeof args.enabled === 'boolean') updates.enabled = args.enabled;
        if (typeof args.lastCompletedDate === 'string') {
            if (args.lastCompletedDate && !fsHelper.isValidCalendarDate(args.lastCompletedDate)) throw new Error('Invalid lastCompletedDate');
            updates.lastCompletedDate = args.lastCompletedDate;
        }
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/reminders/${encodeURIComponent(args.id)}`, updates, existing.updateTime);
        return { ok: true, reminder: saved.data };
    }

    if (name === 'toggle_reminder') {
        if (!args.id) throw new Error('id is required');
        const existing = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/reminders/${encodeURIComponent(args.id)}`);
        if (!existing) throw new Error('Reminder not found');
        const updates = { updatedAt: new Date().toISOString() };
        if (typeof args.enabled === 'boolean') {
            updates.enabled = args.enabled;
        } else if (typeof args.completedDate === 'string') {
            if (args.completedDate && !fsHelper.isValidCalendarDate(args.completedDate)) throw new Error('Invalid completedDate');
            updates.lastCompletedDate = existing.data.lastCompletedDate === args.completedDate ? '' : args.completedDate;
        } else {
            updates.enabled = existing.data.enabled === false;
        }
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/reminders/${encodeURIComponent(args.id)}`, updates, existing.updateTime);
        return { ok: true, reminder: saved.data };
    }

    if (name === 'delete_reminder') {
        if (!args.id) throw new Error('id is required');
        const deleted = await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/reminders/${encodeURIComponent(args.id)}`);
        if (!deleted) throw new Error('Reminder not found');
        return { ok: true, deletedId: args.id };
    }

    if (name === 'get_screentime') {
        const formatDur = secs => {
            const total = Math.max(0, Math.floor(Number(secs) || 0));
            if (total < 60) return `${total}s`;
            const h = Math.floor(total / 3600);
            const m = Math.floor((total % 3600) / 60);
            if (h > 0 && m > 0) return `${h}h ${m}m`;
            if (h > 0) return `${h}h`;
            return `${m}m`;
        };
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/screentime`);
        const singleDate = typeof args.date === 'string' && fsHelper.isValidCalendarDate(args.date) ? args.date : null;
        const maxDays = Math.max(1, Math.min(30, Number(args.days) || 7));

        let rows = docs.map(d => {
            const data = d.data || {};
            const date = typeof data.date === 'string' ? data.date : d.id;
            const appsObj = data.apps && typeof data.apps === 'object' ? data.apps : {};
            const titlesObj = data.titles && typeof data.titles === 'object' ? data.titles : {};
            const totalSeconds = Math.max(0, Math.floor(Number(data.totalSeconds) || Object.values(appsObj).reduce((a, b) => a + (Number(b) || 0), 0)));
            const apps = Object.entries(appsObj)
                .map(([app, s]) => ({ app, seconds: Math.max(0, Math.floor(Number(s) || 0)) }))
                .filter(x => x.seconds > 0)
                .sort((a, b) => b.seconds - a.seconds)
                .map(x => {
                    const appTitlesRaw = titlesObj[x.app] && typeof titlesObj[x.app] === 'object' ? titlesObj[x.app] : {};
                    const titles = Object.entries(appTitlesRaw)
                        .map(([title, ts]) => ({ title: String(title || '').slice(0, 120), seconds: Math.max(0, Math.floor(Number(ts) || 0)) }))
                        .filter(t => t.title && t.seconds > 0)
                        .sort((a, b) => b.seconds - a.seconds)
                        .slice(0, 15)
                        .map(t => ({
                            ...t,
                            formatted: formatDur(t.seconds),
                            percent: x.seconds > 0 ? Math.round((t.seconds / x.seconds) * 100) : 0
                        }));
                    return {
                        ...x,
                        formatted: formatDur(x.seconds),
                        percent: totalSeconds > 0 ? Math.round((x.seconds / totalSeconds) * 100) : 0,
                        titles
                    };
                });
            return {
                date,
                totalSeconds,
                totalFormatted: formatDur(totalSeconds),
                apps,
                hourly: Array.isArray(data.hourly) ? data.hourly : []
            };
        }).filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.date));

        rows.sort((a, b) => a.date.localeCompare(b.date));
        rows = singleDate ? rows.filter(r => r.date === singleDate) : rows.slice(-maxDays);

        const aggApps = {};
        let grandTotal = 0;
        rows.forEach(r => {
            grandTotal += r.totalSeconds;
            r.apps.forEach(a => {
                aggApps[a.app] = (aggApps[a.app] || 0) + a.seconds;
            });
        });
        const topApps = Object.entries(aggApps)
            .sort((a, b) => b[1] - a[1])
            .map(([app, seconds]) => ({
                app,
                seconds,
                formatted: formatDur(seconds),
                percent: grandTotal > 0 ? Math.round((seconds / grandTotal) * 100) : 0
            }));

        return {
            days: rows,
            totals: {
                dayCount: rows.length,
                totalSeconds: grandTotal,
                totalFormatted: formatDur(grandTotal),
                apps: topApps
            }
        };
    }

    if (name === 'list_timetable') {
        const docs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/timetable`);
        const filterDay = args.day !== undefined && args.day !== null && args.day !== '' ? parseTimetableDay(args.day) : null;
        const slots = docs.map(d => ({ ...(d.data || {}), id: d.id, days: normalizeTimetableDays(d.data?.days) }))
            .filter(s => slotAppliesToDay(s, filterDay))
            .sort((a, b) => String(a.startTime || '99:99').localeCompare(String(b.startTime || '99:99')));
        return { slots, total: slots.length, ...(filterDay !== null ? { day: filterDay } : {}) };
    }

    if (name === 'add_timetable_slot') {
        const activity = String(args.activity || '').trim().slice(0, 200);
        if (!activity) throw new Error('activity is required');
        const startTime = normalizeTimetableTime(args.startTime, true);
        const endTime = normalizeTimetableTime(args.endTime, false);
        const days = normalizeTimetableDays(args.days);
        const id = fsHelper.makeId('tt');
        const slot = {
            id,
            startTime,
            endTime,
            activity,
            category: ALLOWED_TIMETABLE_CATEGORIES.has(args.category) ? args.category : 'routine',
            days: days.length === 7 ? [] : days,
            notes: typeof args.notes === 'string' ? args.notes.trim().slice(0, 500) : '',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
        await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(id)}`, slot);
        return { ok: true, slot };
    }

    if (name === 'update_timetable_slot') {
        if (!args.id) throw new Error('id is required');
        const existing = await fsHelper.getDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(args.id)}`);
        if (!existing) throw new Error('Timetable slot not found');
        const updates = { updatedAt: new Date().toISOString() };
        if (typeof args.startTime === 'string') updates.startTime = normalizeTimetableTime(args.startTime, true);
        if (typeof args.endTime === 'string') updates.endTime = normalizeTimetableTime(args.endTime, false);
        if (typeof args.activity === 'string' && args.activity.trim()) updates.activity = args.activity.trim().slice(0, 200);
        if (ALLOWED_TIMETABLE_CATEGORIES.has(args.category)) updates.category = args.category;
        if (Array.isArray(args.days)) {
            const days = normalizeTimetableDays(args.days);
            updates.days = days.length === 7 ? [] : days;
        }
        if (typeof args.notes === 'string') updates.notes = args.notes.trim().slice(0, 500);
        const saved = await fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(args.id)}`, updates, existing.updateTime);
        return { ok: true, slot: saved.data };
    }

    if (name === 'delete_timetable_slot') {
        if (!args.id) throw new Error('id is required');
        const deleted = await fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(args.id)}`);
        if (!deleted) throw new Error('Timetable slot not found');
        return { ok: true, deletedId: args.id };
    }

    if (name === 'replace_timetable') {
        const rawSlots = Array.isArray(args.slots) ? args.slots.slice(0, 60) : [];
        const targetDay = args.day !== undefined && args.day !== null && args.day !== '' ? parseTimetableDay(args.day) : null;
        if (args.day !== undefined && args.day !== null && args.day !== '' && targetDay === null) {
            throw new Error('Invalid day value');
        }
        const existingDocs = await fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/timetable`);
        const prepared = rawSlots.map((s, idx) => {
            const activity = String(s?.activity || '').trim().slice(0, 200);
            if (!activity) throw new Error(`Slot ${idx + 1} activity is required`);
            const startTime = normalizeTimetableTime(s.startTime, true);
            const endTime = normalizeTimetableTime(s.endTime, false);
            const parsedDays = targetDay !== null ? [targetDay] : normalizeTimetableDays(s.days);
            const idPrefix = targetDay !== null ? `tt_d${targetDay}_` : 'tt_';
            const id = `${idPrefix}${String(idx + 1).padStart(2, '0')}_${startTime.replace(':', '')}`;
            return {
                id,
                startTime,
                endTime,
                activity,
                category: ALLOWED_TIMETABLE_CATEGORIES.has(s.category) ? s.category : 'routine',
                days: parsedDays.length === 7 ? [] : parsedDays,
                notes: typeof s.notes === 'string' ? s.notes.trim().slice(0, 500) : '',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
        });
        if (targetDay !== null) {
            const ops = [];
            existingDocs.forEach(d => {
                const docId = d.docId || d.id;
                const docDays = normalizeTimetableDays(d.data?.days);
                const effDays = docDays.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : docDays;
                if (!effDays.includes(targetDay)) return;
                const remaining = effDays.filter(x => x !== targetDay);
                if (remaining.length === 0) {
                    ops.push(fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(docId)}`).catch(() => {}));
                } else {
                    ops.push(fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(docId)}`, {
                        days: remaining,
                        updatedAt: new Date().toISOString()
                    }));
                }
            });
            await Promise.all(ops);
        } else {
            await Promise.all(existingDocs.map(d =>
                fsHelper.deleteDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(d.docId || d.id)}`).catch(() => {})
            ));
        }
        await Promise.all(prepared.map(slot =>
            fsHelper.patchDoc(projectId, accessToken, `users/${uidEnc}/timetable/${encodeURIComponent(slot.id)}`, slot)
        ));
        prepared.sort((a, b) => a.startTime.localeCompare(b.startTime));
        return { ok: true, slots: prepared, total: prepared.length, ...(targetDay !== null ? { day: targetDay } : {}) };
    }

    if (name === 'get_agenda') {
        const refDate = args.date && fsHelper.isValidCalendarDate(args.date) ? args.date : new Date().toISOString().slice(0, 10);
        const [eventDocs, todoDocs, projDocs, remDocs] = await Promise.all([
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/events`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/todos`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/reminders`)
        ]);
        const todayEvents = eventDocs.map(d => d.data).filter(e => e.date === refDate);
        const priorityTodos = todoDocs.map(d => d.data).filter(t =>
            !t.completed && (t.priority === 'high' || (t.dueDate && t.dueDate <= refDate))
        );
        const projectTasksDue = [];
        projDocs.map(d => d.data).filter(p => (p.status || 'active') !== 'archived').forEach(p => {
            (Array.isArray(p.tasks) ? p.tasks : []).forEach(t => {
                if (!t.completed && t.status !== 'done' && (t.priority === 'high' || (t.dueDate && t.dueDate <= refDate))) {
                    projectTasksDue.push({
                        projectId: p.id,
                        projectSlug: fsHelper.getProjectSlug(p),
                        projectTitle: p.title,
                        taskId: t.id,
                        text: t.text,
                        priority: t.priority || 'medium',
                        dueDate: t.dueDate || ''
                    });
                }
            });
        });
        const dueReminders = remDocs.map(d => ({ ...(d.data || {}), id: d.id }))
            .filter(r => reminderMatchesDate(r, refDate) && r.lastCompletedDate !== refDate);
        return {
            date: refDate,
            events: todayEvents,
            priorityTodos,
            priorityProjectTasks: projectTasksDue,
            reminders: dueReminders
        };
    }

    if (name === 'search_all') {
        const q = String(args.query || '').trim().toLowerCase();
        if (!q) throw new Error('query is required');
        const [todoDocs, projDocs, eventDocs, memDocs, noteDocs, remDocs] = await Promise.all([
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/todos`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/projects`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/events`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/memories`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/notes`),
            fsHelper.listCollection(projectId, accessToken, `users/${uidEnc}/reminders`)
        ]);

        const todos = todoDocs.map(d => d.data).filter(t => String(t.text || '').toLowerCase().includes(q));
        const projects = [];
        const projectTasks = [];
        projDocs.map(d => d.data).forEach(p => {
            if (
                String(p.title || '').toLowerCase().includes(q) ||
                String(p.description || '').toLowerCase().includes(q) ||
                String(p.notes || '').toLowerCase().includes(q) ||
                (Array.isArray(p.tags) && p.tags.some(t => String(t).toLowerCase().includes(q)))
            ) {
                projects.push(summarizeProject(p, true));
            }
            (Array.isArray(p.tasks) ? p.tasks : []).forEach(t => {
                if (String(t.text || '').toLowerCase().includes(q) || String(t.notes || '').toLowerCase().includes(q)) {
                    projectTasks.push({ projectSlug: fsHelper.getProjectSlug(p), task: t });
                }
            });
        });
        const events = eventDocs.map(d => d.data).filter(e =>
            String(e.title || '').toLowerCase().includes(q) || String(e.notes || '').toLowerCase().includes(q)
        );
        const memories = memDocs.map(d => d.data).filter(m => String(m.text || '').toLowerCase().includes(q));
        const notes = noteDocs.map(d => d.data).filter(n =>
            String(n.title || '').toLowerCase().includes(q) ||
            String(n.content || '').toLowerCase().includes(q) ||
            (Array.isArray(n.tags) && n.tags.some(t => String(t).toLowerCase().includes(q)))
        ).map(n => ({ id: n.id, title: n.title, folder: n.folder || 'General' }));
        const reminders = remDocs.map(d => ({ ...(d.data || {}), id: d.id })).filter(r =>
            String(r.title || '').toLowerCase().includes(q) || String(r.notes || '').toLowerCase().includes(q)
        );

        return { query: args.query, todos, projects, projectTasks, events, memories, notes, reminders };
    }

    if (name === 'batch_mutate') {
        const ops = Array.isArray(args.operations) ? args.operations.slice(0, 20) : [];
        const results = [];
        for (const op of ops) {
            if (!op || !op.tool || op.tool === 'batch_mutate') {
                results.push({ tool: op?.tool || 'unknown', ok: false, error: 'Invalid nested operation' });
                continue;
            }
            try {
                const res = await executeTool(op.tool, op.arguments || {}, ctx);
                results.push({ tool: op.tool, ok: true, result: res });
            } catch (err) {
                results.push({ tool: op.tool, ok: false, error: err.message || 'Failed' });
            }
        }
        return { ok: true, results };
    }

    throw new Error(`Unknown tool: ${name}`);
}

const PROMPTS = [
    {
        name: 'daily_standup',
        description: 'Summarize today events, overdue items, and top priorities for a daily standup.',
        arguments: [{ name: 'date', description: 'Optional YYYY-MM-DD', required: false }]
    },
    {
        name: 'break_down_project',
        description: 'Break an active project into actionable tasks with deadlines and priorities.',
        arguments: [{ name: 'project', description: 'Project id or slug', required: true }]
    },
    {
        name: 'weekly_review',
        description: 'Review active projects, completed tasks, notes, and upcoming deadlines.',
        arguments: []
    }
];

function buildMcpPushPayload(toolName, output) {
    if (!output || typeof output !== 'object') return null;
    if (toolName === 'add_todo' && output.todo) {
        return { title: 'Agent added To-Do', body: output.todo.text, url: '/', tag: `mcp_todo_${output.todo.id}`, category: 'agent' };
    }
    if ((toolName === 'update_todo' || toolName === 'toggle_todo') && output.todo) {
        return { title: 'Agent updated To-Do', body: output.todo.text, url: '/', tag: `mcp_todo_${output.todo.id}`, category: 'agent' };
    }
    if ((toolName === 'create_project' || toolName === 'update_project' || toolName === 'archive_project') && output.project) {
        const slug = fsHelper.getProjectSlug(output.project);
        return { title: 'Agent updated Project', body: output.project.title || slug, url: `/projects/${encodeURIComponent(slug)}`, tag: `mcp_proj_${output.project.id || slug}`, category: 'agent' };
    }
    if ((toolName === 'add_project_task' || toolName === 'update_project_task' || toolName === 'toggle_project_task') && output.task) {
        const url = output.projectSlug ? `/projects/${encodeURIComponent(output.projectSlug)}` : '/projects';
        return { title: 'Agent updated Project Task', body: output.task.text, url, tag: `mcp_ptask_${output.task.id}`, category: 'agent' };
    }
    if ((toolName === 'add_event' || toolName === 'update_event') && output.event) {
        return { title: 'Agent scheduled Event', body: `${output.event.title} (${output.date || output.event.date || ''})`, url: '/calendar', tag: `mcp_evt_${output.event.id}`, category: 'agent' };
    }
    if ((toolName === 'create_note' || toolName === 'update_note') && output.note) {
        return { title: 'Agent updated Note', body: output.note.title, url: `/notes?id=${encodeURIComponent(output.note.id)}`, tag: `mcp_note_${output.note.id}`, category: 'agent' };
    }
    if ((toolName === 'add_reminder' || toolName === 'update_reminder' || toolName === 'toggle_reminder') && output.reminder) {
        return { title: 'Agent updated Task reminder', body: output.reminder.title, url: '/tasks', tag: `mcp_rem_${output.reminder.id}`, category: 'agent' };
    }
    if ((toolName === 'add_timetable_slot' || toolName === 'update_timetable_slot') && output.slot) {
        return { title: 'Agent updated Timetable', body: `${output.slot.startTime} ${output.slot.activity}`, url: '/timetable', tag: `mcp_tt_${output.slot.id}`, category: 'agent' };
    }
    if (toolName === 'replace_timetable') {
        return { title: 'Agent replaced Timetable', body: `Saved ${output.total || 0} timetable slots.`, url: '/timetable', tag: `mcp_tt_replace_${Date.now()}`, category: 'agent' };
    }
    if (toolName === 'batch_mutate' && Array.isArray(output.results)) {
        return { title: 'Agent batch update', body: `Completed ${output.results.length} workspace update(s).`, url: '/', tag: `mcp_batch_${Date.now()}`, category: 'agent' };
    }
    return { title: 'Agent Workspace Update', body: `Ran ${toolName}`, url: '/', tag: `mcp_${toolName}_${Date.now()}`, category: 'agent' };
}

async function handleJsonRpcMessage(msg, ctx) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return {
            jsonrpc: '2.0',
            id: msg && msg.id !== undefined ? msg.id : null,
            error: { code: -32600, message: 'Invalid Request' }
        };
    }

    if (msg.method.startsWith('notifications/')) return null;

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
                    resources: { subscribe: false, listChanged: false },
                    prompts: { listChanged: false }
                },
                serverInfo: { name: 'easy-there-mcp', version: '2.0.0' },
                instructions: 'Always use strict YYYY-MM-DD calendar dates, 24h HH:MM times, and IANA timezone strings (e.g. Asia/Kolkata, UTC). Prefer immutable IDs (todo_..., rem_..., tt_..., evt_..., mem_..., proj_..., task_..., note_...) or project slugs over titles. On projects and notes, use appendNotes/appendContent instead of overwriting full Markdown unless intentionally replacing all content. Prefer archive_project over delete_project. Use list_reminders/add_reminder/update_reminder/toggle_reminder/delete_reminder for recurring or date-scheduled Tasks reminders, list_timetable/add_timetable_slot/update_timetable_slot/delete_timetable_slot/replace_timetable for the daily Timetable, and get_screentime for Screen Time usage.'
            }
        };
    }

    if (msg.method === 'ping') return { jsonrpc: '2.0', id, result: {} };
    if (msg.method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
    if (msg.method === 'prompts/list') return { jsonrpc: '2.0', id, result: { prompts: PROMPTS } };

    if (msg.method === 'prompts/get') {
        const pName = params.name;
        const pArgs = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        if (pName === 'daily_standup') {
            const agenda = await executeTool('get_agenda', { date: pArgs.date }, ctx);
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    description: 'Daily standup summary',
                    messages: [{
                        role: 'user',
                        content: { type: 'text', text: `Create a crisp daily standup plan from this Easy There agenda:\n${JSON.stringify(agenda, null, 2)}` }
                    }]
                }
            };
        }
        if (pName === 'break_down_project') {
            const proj = await executeTool('get_project', { project: pArgs.project }, ctx);
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    description: 'Break down project tasks',
                    messages: [{
                        role: 'user',
                        content: { type: 'text', text: `Review this project and propose prioritized tasks with due dates:\n${JSON.stringify(proj, null, 2)}` }
                    }]
                }
            };
        }
        if (pName === 'weekly_review') {
            const [projects, todos] = await Promise.all([
                executeTool('list_projects', { summaryOnly: false }, ctx),
                executeTool('list_todos', {}, ctx)
            ]);
            return {
                jsonrpc: '2.0',
                id,
                result: {
                    description: 'Weekly productivity review',
                    messages: [{
                        role: 'user',
                        content: { type: 'text', text: `Conduct a weekly review based on these projects and todos:\n${JSON.stringify({ projects, todos }, null, 2)}` }
                    }]
                }
            };
        }
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Prompt not found' } };
    }

    if (msg.method === 'tools/call') {
        try {
            const output = await executeTool(params.name, params.arguments || {}, ctx);
            if (!READ_ONLY_TOOLS.has(params.name)) {
                const payload = buildMcpPushPayload(params.name, output);
                if (payload) {
                    await webPush.sendPushToUser(ctx.uid, payload, ctx.projectId, ctx.accessToken).catch(() => {});
                }
            }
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
        await fsHelper.ensureMigrated(ctx.projectId, ctx.accessToken, ctx.uid);
        const uidEnc = encodeURIComponent(ctx.uid);
        const [projDocs, noteDocs] = await Promise.all([
            fsHelper.listCollection(ctx.projectId, ctx.accessToken, `users/${uidEnc}/projects`),
            fsHelper.listCollection(ctx.projectId, ctx.accessToken, `users/${uidEnc}/notes`)
        ]);
        const resources = [
            { uri: 'easythere://todos', name: 'To-Do List', mimeType: 'application/json' },
            { uri: 'easythere://projects', name: 'Projects Summary', mimeType: 'application/json' },
            { uri: 'easythere://events', name: 'Calendar Events', mimeType: 'application/json' },
            { uri: 'easythere://memories', name: 'AI Memories', mimeType: 'application/json' },
            { uri: 'easythere://notes', name: 'Standalone Notes', mimeType: 'application/json' },
            { uri: 'easythere://reminders', name: 'Scheduled Tasks & Reminders', mimeType: 'application/json' },
            { uri: 'easythere://timetable', name: 'Daily Timetable', mimeType: 'application/json' },
            { uri: 'easythere://screentime', name: 'Screen Time Summary', mimeType: 'application/json' }
        ];
        projDocs.forEach(d => {
            const slug = fsHelper.getProjectSlug(d.data);
            resources.push({ uri: `easythere://projects/${slug}`, name: `Project: ${d.data.title}`, mimeType: 'application/json' });
        });
        noteDocs.forEach(d => {
            resources.push({ uri: `easythere://notes/${d.id}`, name: `Note: ${d.data.title || d.id}`, mimeType: 'text/markdown' });
        });
        return { jsonrpc: '2.0', id, result: { resources } };
    }

    if (msg.method === 'resources/read') {
        const uri = String(params.uri || '');
        if (uri === 'easythere://todos') {
            const data = await executeTool('list_todos', {}, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri === 'easythere://projects') {
            const data = await executeTool('list_projects', { summaryOnly: true }, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri.startsWith('easythere://projects/')) {
            const slug = uri.slice('easythere://projects/'.length);
            const data = await executeTool('get_project', { project: slug }, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri === 'easythere://events') {
            const data = await executeTool('list_events', {}, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri === 'easythere://memories') {
            const data = await executeTool('list_memories', {}, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri === 'easythere://timetable') {
            const data = await executeTool('list_timetable', {}, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri === 'easythere://screentime') {
            const data = await executeTool('get_screentime', {}, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri === 'easythere://reminders') {
            const data = await executeTool('list_reminders', {}, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri === 'easythere://notes') {
            const data = await executeTool('list_notes', { summaryOnly: true }, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }] } };
        }
        if (uri.startsWith('easythere://notes/')) {
            const noteId = uri.slice('easythere://notes/'.length);
            const data = await executeTool('get_note', { id: noteId }, ctx);
            return { jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'text/markdown', text: data.note.content || '' }] } };
        }
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Resource not found' } };
    }

    return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${msg.method}` }
    };
}

const { checkRateLimit } = require('./_ratelimit.js');

module.exports = async function handler(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id');

    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method === 'DELETE') return res.status(200).json({ ok: true });
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST, DELETE, OPTIONS');
        return res.status(405).json({ error: 'Method not allowed' });
    }

    const sa = fsHelper.getServiceAccountConfig();
    if (!sa) {
        return res.status(503).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32000, message: 'MCP server requires FIREBASE_SERVICE_ACCOUNT environment variable' }
        });
    }

    let accessToken;
    try {
        accessToken = await fsHelper.getAccessToken(sa);
    } catch (e) {
        return res.status(503).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32000, message: 'Database authentication unavailable' }
        });
    }

    const projectId = sa.project_id || fsHelper.PROJECT_ID;
    const authHeader = req.headers.authorization || '';
    const rawToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    let authResult = null;
    try {
        authResult = await fsHelper.authenticateMcpToken(rawToken, projectId, accessToken);
    } catch (e) {
        return res.status(500).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32000, message: 'Authentication verification failed' }
        });
    }

    if (!authResult || authResult.expired || !authResult.uid) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        return res.status(401).json({
            jsonrpc: '2.0',
            id: null,
            error: {
                code: -32001,
                message: authResult && authResult.expired ? 'Unauthorized: MCP token expired' : 'Unauthorized: valid Easy There MCP Bearer token required'
            }
        });
    }

    const limit = await checkRateLimit(authResult.uid, 'mcp', { perMinute: 60, perHour: 1000 });
    if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfter));
        return res.status(429).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32002, message: 'Rate limit exceeded' }
        });
    }

    const ctx = { projectId, accessToken, uid: authResult.uid, scope: authResult.scope };
    const body = req.body;

    if (Array.isArray(body)) {
        const responses = [];
        for (const item of body) {
            const resp = await handleJsonRpcMessage(item, ctx);
            if (resp !== null) responses.push(resp);
        }
        if (responses.length === 0) return res.status(202).end();
        return res.status(200).json(responses);
    }

    const resp = await handleJsonRpcMessage(body, ctx);
    if (resp === null) return res.status(202).end();
    return res.status(200).json(resp);
};
