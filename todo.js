const todoForm = document.getElementById("todo-form");
const todoInput = document.getElementById("todo-input");
const todoPriorityInput = document.getElementById("todo-priority");
const todoDueInput = document.getElementById("todo-due");
const todoRecurrenceInput = document.getElementById("todo-recurrence");
const todoList = document.getElementById("todo-list");

const STORAGE_KEY = "easy_there_todos";

function makeTodoId() {
    if (window.crypto && crypto.getRandomValues) {
        const bytes = new Uint8Array(4);
        crypto.getRandomValues(bytes);
        const hex = Array.from(bytes).map(function(b) {
            return b.toString(16).padStart(2, "0");
        }).join("");
        return `todo_${Date.now()}_${hex}`;
    }
    return `todo_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

function normalizeTodoItem(item) {
    if (typeof item === "string") {
        return {
            id: makeTodoId(),
            text: item.trim(),
            completed: false,
            priority: "medium",
            dueDate: "",
            recurrence: "none",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };
    }
    return {
        id: item && item.id ? String(item.id) : makeTodoId(),
        text: String(item?.text || "").trim(),
        completed: Boolean(item?.completed),
        priority: ["low", "medium", "high"].includes(item?.priority) ? item.priority : "medium",
        dueDate: typeof item?.dueDate === "string" ? item.dueDate : "",
        recurrence: ["none", "daily", "weekly", "monthly"].includes(item?.recurrence) ? item.recurrence : "none",
        createdAt: item?.createdAt || new Date().toISOString(),
        updatedAt: item?.updatedAt || new Date().toISOString()
    };
}

function computeNextRecurrenceDate(dateStr, recurrence) {
    const baseStr = /^\d{4}-\d{2}-\d{2}$/.test(dateStr || "") ? dateStr : getLocalTodayIso();
    const parts = baseStr.split("-").map(Number);
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (recurrence === "daily") {
        dt.setUTCDate(dt.getUTCDate() + 1);
    } else if (recurrence === "weekly") {
        dt.setUTCDate(dt.getUTCDate() + 7);
    } else if (recurrence === "monthly") {
        dt.setUTCMonth(dt.getUTCMonth() + 1);
    } else {
        return "";
    }
    return dt.toISOString().slice(0, 10);
}

function getLocalTodayIso() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

function loadTodos() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (!stored) return [];
        const parsed = JSON.parse(stored);
        if (!Array.isArray(parsed)) return [];
        let changed = false;
        const normalized = parsed.map(function(item) {
            if (!item || typeof item !== "object" || !item.id) {
                changed = true;
            }
            return normalizeTodoItem(item);
        }).filter(function(item) {
            return Boolean(item.text);
        });
        if (changed) {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        }
        return normalized;
    } catch (e) {
        return [];
    }
}

function saveTodos(todosToSave) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(todosToSave));
    if (window.EasyThereFirebase && window.EasyThereFirebase.syncTodosToCloud) {
        window.EasyThereFirebase.syncTodosToCloud(todosToSave);
    }
    if (window.EasyThereAI && window.EasyThereAI.refreshInsights) {
        window.EasyThereAI.refreshInsights();
    }
}

let todos = loadTodos();
let editingTodoId = null;

function createDeleteIconSvg() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const l1 = document.createElementNS("http://www.w3.org/2000/svg", "line");
    l1.setAttribute("x1", "18");
    l1.setAttribute("y1", "6");
    l1.setAttribute("x2", "6");
    l1.setAttribute("y2", "18");
    const l2 = document.createElementNS("http://www.w3.org/2000/svg", "line");
    l2.setAttribute("x1", "6");
    l2.setAttribute("y1", "6");
    l2.setAttribute("x2", "18");
    l2.setAttribute("y2", "18");
    svg.appendChild(l1);
    svg.appendChild(l2);
    return svg;
}

function renderTodos() {
    if (!todoList) return;
    todoList.innerHTML = "";
    const todayIso = getLocalTodayIso();

    todos.forEach(function(todo) {
        const todoItem = document.createElement("div");
        todoItem.className = `todo-item${todo.completed ? " completed" : ""}`;

        const checkLabel = document.createElement("label");
        checkLabel.className = "todo-checkbox-wrap";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = Boolean(todo.completed);
        checkbox.className = "todo-checkbox";
        checkbox.setAttribute("aria-label", `Mark ${todo.text} as complete`);
        checkbox.addEventListener("change", function() {
            const target = todos.find(function(t) { return t.id === todo.id; });
            if (!target) return;
            target.completed = checkbox.checked;
            target.updatedAt = new Date().toISOString();
            if (target.completed && target.recurrence && target.recurrence !== "none") {
                const nextDue = computeNextRecurrenceDate(target.dueDate, target.recurrence);
                if (nextDue) {
                    todos.push({
                        id: makeTodoId(),
                        text: target.text,
                        completed: false,
                        priority: target.priority || "medium",
                        dueDate: nextDue,
                        recurrence: target.recurrence,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    });
                }
            }
            saveTodos(todos);
            renderTodos();
        });

        checkLabel.appendChild(checkbox);
        todoItem.appendChild(checkLabel);

        const body = document.createElement("div");
        body.className = "todo-body";

        if (editingTodoId === todo.id) {
            const editRow = document.createElement("form");
            editRow.className = "todo-edit-inline";

            const textInput = document.createElement("input");
            textInput.type = "text";
            textInput.value = todo.text;
            textInput.className = "todo-edit-input";
            textInput.setAttribute("aria-label", "Edit to-do text");

            const prioSelect = document.createElement("select");
            prioSelect.className = "todo-edit-select";
            prioSelect.setAttribute("aria-label", "Priority");
            ["low", "medium", "high"].forEach(function(p) {
                const opt = document.createElement("option");
                opt.value = p;
                opt.textContent = p.charAt(0).toUpperCase() + p.slice(1);
                if ((todo.priority || "medium") === p) opt.selected = true;
                prioSelect.appendChild(opt);
            });

            const dueInput = document.createElement("input");
            dueInput.type = "date";
            dueInput.value = todo.dueDate || "";
            dueInput.className = "todo-edit-date";
            dueInput.setAttribute("aria-label", "Due date");

            const recSelect = document.createElement("select");
            recSelect.className = "todo-edit-select";
            recSelect.setAttribute("aria-label", "Recurrence");
            [["none", "No repeat"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]].forEach(function(pair) {
                const opt = document.createElement("option");
                opt.value = pair[0];
                opt.textContent = pair[1];
                if ((todo.recurrence || "none") === pair[0]) opt.selected = true;
                recSelect.appendChild(opt);
            });

            const saveBtn = document.createElement("button");
            saveBtn.type = "submit";
            saveBtn.className = "todo-inline-btn";
            saveBtn.textContent = "Save";

            const cancelBtn = document.createElement("button");
            cancelBtn.type = "button";
            cancelBtn.className = "todo-inline-btn secondary";
            cancelBtn.textContent = "Cancel";
            cancelBtn.addEventListener("click", function() {
                editingTodoId = null;
                renderTodos();
            });

            editRow.addEventListener("submit", function(e) {
                e.preventDefault();
                const nextText = textInput.value.trim();
                if (!nextText) return;
                const target = todos.find(function(t) { return t.id === todo.id; });
                if (target) {
                    target.text = nextText;
                    target.priority = prioSelect.value;
                    target.dueDate = dueInput.value;
                    target.recurrence = recSelect.value;
                    target.updatedAt = new Date().toISOString();
                    saveTodos(todos);
                }
                editingTodoId = null;
                renderTodos();
            });

            editRow.appendChild(textInput);
            editRow.appendChild(prioSelect);
            editRow.appendChild(dueInput);
            editRow.appendChild(recSelect);
            editRow.appendChild(saveBtn);
            editRow.appendChild(cancelBtn);
            body.appendChild(editRow);
        } else {
            const todoText = document.createElement("span");
            todoText.className = "todo-text";
            todoText.textContent = todo.text;
            todoText.addEventListener("dblclick", function() {
                editingTodoId = todo.id;
                renderTodos();
            });
            body.appendChild(todoText);

            const metaRow = document.createElement("div");
            metaRow.className = "todo-meta-row";

            if (todo.priority && todo.priority !== "medium") {
                const prioBadge = document.createElement("span");
                prioBadge.className = `todo-badge priority-${todo.priority}`;
                prioBadge.textContent = todo.priority;
                metaRow.appendChild(prioBadge);
            }
            if (todo.dueDate) {
                const dueBadge = document.createElement("span");
                const isOverdue = !todo.completed && todo.dueDate < todayIso;
                dueBadge.className = `todo-badge${isOverdue ? " overdue" : ""}`;
                dueBadge.textContent = isOverdue ? `Overdue ${todo.dueDate}` : `Due ${todo.dueDate}`;
                metaRow.appendChild(dueBadge);
            }
            if (todo.recurrence && todo.recurrence !== "none") {
                const recBadge = document.createElement("span");
                recBadge.className = "todo-badge recurring";
                recBadge.textContent = todo.recurrence;
                metaRow.appendChild(recBadge);
            }

            if (metaRow.childNodes.length > 0) {
                body.appendChild(metaRow);
            }
        }

        todoItem.appendChild(body);

        const actionsWrap = document.createElement("div");
        actionsWrap.className = "todo-actions-wrap";

        if (editingTodoId !== todo.id) {
            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "todo-edit-btn";
            editBtn.textContent = "Edit";
            editBtn.setAttribute("aria-label", `Edit ${todo.text}`);
            editBtn.addEventListener("click", function() {
                editingTodoId = todo.id;
                renderTodos();
            });
            actionsWrap.appendChild(editBtn);
        }

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "todo-delete-btn";
        deleteBtn.setAttribute("aria-label", `Delete ${todo.text}`);
        deleteBtn.appendChild(createDeleteIconSvg());
        deleteBtn.addEventListener("click", function() {
            todos = todos.filter(function(t) { return t.id !== todo.id; });
            saveTodos(todos);
            if (window.EasyThereFirebase && window.EasyThereFirebase.deleteTodoFromCloud) {
                window.EasyThereFirebase.deleteTodoFromCloud(todo.id);
            }
            renderTodos();
        });

        actionsWrap.appendChild(deleteBtn);
        todoItem.appendChild(actionsWrap);
        todoList.appendChild(todoItem);
    });
}

if (todoForm) {
    todoForm.addEventListener("submit", function(event) {
        event.preventDefault();
        const text = todoInput.value.trim();
        if (!text) return;

        todos.push({
            id: makeTodoId(),
            text: text,
            completed: false,
            priority: todoPriorityInput ? todoPriorityInput.value : "medium",
            dueDate: todoDueInput ? todoDueInput.value : "",
            recurrence: todoRecurrenceInput ? todoRecurrenceInput.value : "none",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });
        saveTodos(todos);
        renderTodos();
        todoInput.value = "";
        if (todoDueInput) todoDueInput.value = "";
        if (todoRecurrenceInput) todoRecurrenceInput.value = "none";
        if (todoPriorityInput) todoPriorityInput.value = "medium";
    });
}

renderTodos();

if (window.EasyThereFirebase) {
    window.EasyThereFirebase.onUserChanged(async function(user) {
        if (user) {
            const cloudTodos = await window.EasyThereFirebase.fetchTodosFromCloud();
            if (cloudTodos !== null && Array.isArray(cloudTodos) && cloudTodos.length > 0) {
                todos = cloudTodos.map(normalizeTodoItem);
                localStorage.setItem(STORAGE_KEY, JSON.stringify(todos));
                renderTodos();
            } else if (todos.length > 0) {
                await window.EasyThereFirebase.syncTodosToCloud(todos);
            }
        }
    });
}

window.EasyThereTodo = {
    reload: function() {
        todos = loadTodos();
        renderTodos();
    }
};
