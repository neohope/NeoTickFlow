(() => {
  const SWATCH_COLORS = [
    '#4772FA', '#10B981', '#F59E0B', '#EF4444',
    '#8B5CF6', '#EC4899', '#06B6D4', '#64748B'
  ];

  const REPEAT_LABELS = {
    none: '不重复',
    daily: '每天',
    weekdays: '工作日',
    weekly: '每周',
    monthly: '每月'
  };

  const PRIO_LABELS = {
    0: '无优先级',
    1: '低优先级',
    2: '中优先级',
    3: '高优先级'
  };

  const state = {
    serverDate: formatLocalDate(new Date()),
    lists: [],
    tags: [],
    tasks: [],
    focusSummary: { sessions: 0, minutes: 0 },
    nav: { type: 'smart', id: 'today' }, // smart: today|next7|inbox|all|completed|trash, list:<id>, tag:<id>
    viewMode: 'list', // list | kanban | matrix
    kanbanGroupBy: 'status', // status | list | priority
    sortBy: 'default', // default | due_date | priority | title | created_at
    showCompleted: false,
    selectedTaskId: null,
    collapsedGroups: new Set(),
    theme: localStorage.getItem('tickflow_theme') || 'light',
    entityModalMode: null, // { kind: 'list'|'tag', action: 'create'|'edit', id?, color }
    focus: {
      taskId: null,
      durationMin: 25,
      remainingSec: 25 * 60,
      running: false,
      timerId: null
    }
  };

  // Date helpers (local timezone safe)
  function formatLocalDate(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function addDaysStr(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + days);
    return formatLocalDate(dt);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDueDisplay(dueDate, dueTime) {
    if (!dueDate) return '';
    const today = state.serverDate;
    const tomorrow = addDaysStr(today, 1);
    const yesterday = addDaysStr(today, -1);

    let label = dueDate;
    if (dueDate === today) label = '今天';
    else if (dueDate === tomorrow) label = '明天';
    else if (dueDate === yesterday) label = '昨天';
    else {
      const [y, m, d] = dueDate.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      label = `${m}月${d}日 ${weeks[dt.getDay()]}`;
    }
    return dueTime ? `${label} ${dueTime}` : label;
  }

  function isOverdue(task) {
    if (!task.due_date || task.is_completed || task.is_deleted) return false;
    return task.due_date < state.serverDate;
  }

  // Toast
  function showToast(message, actionLabel = null, onAction = null) {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span>${escapeHtml(message)}</span>`;
    if (actionLabel && onAction) {
      const btn = document.createElement('button');
      btn.className = 'toast-action';
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => {
        onAction();
        toast.remove();
      });
      toast.appendChild(btn);
    }
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4200);
  }

  // Theme
  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    localStorage.setItem('tickflow_theme', state.theme);
  }

  // Data Loading
  async function loadBootstrap() {
    const data = await Api.bootstrap();
    state.serverDate = data.serverDate || formatLocalDate(new Date());
    state.lists = data.lists || [];
    state.tags = data.tags || [];
    state.tasks = data.tasks || [];
    state.focusSummary = data.focusSummary || { sessions: 0, minutes: 0 };
    renderAll();
  }

  function replaceTaskInState(updatedTask) {
    if (!updatedTask) return;
    const idx = state.tasks.findIndex((t) => t.id === updatedTask.id);
    if (idx >= 0) {
      state.tasks[idx] = updatedTask;
    } else {
      state.tasks.unshift(updatedTask);
    }
  }

  // Filtering & Sorting
  function getTasksForCurrentNav() {
    const today = state.serverDate;
    const next7End = addDaysStr(today, 6);
    const { type, id } = state.nav;

    let filtered = state.tasks.filter((t) => {
      if (type === 'smart' && id === 'trash') {
        return t.is_deleted;
      }
      if (t.is_deleted) return false;

      if (type === 'smart') {
        if (id === 'completed') return t.is_completed;
        if (!state.showCompleted && t.is_completed) return false;
        if (id === 'today') return t.due_date && t.due_date <= today;
        if (id === 'next7') return t.due_date && t.due_date <= next7End;
        if (id === 'inbox') return !t.list_id;
        if (id === 'all') return true;
      }

      if (!state.showCompleted && t.is_completed) return false;
      if (type === 'list') return t.list_id === id;
      if (type === 'tag') return (t.tag_ids || []).includes(id);
      return true;
    });

    return sortTasks(filtered);
  }

  function sortTasks(tasks) {
    const arr = [...tasks];
    const mode = state.sortBy;
    arr.sort((a, b) => {
      // Completed tasks always at bottom unless in completed view
      if (a.is_completed !== b.is_completed) return a.is_completed ? 1 : -1;
      // Pinned first in default sort
      if (mode === 'default' && a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;

      if (mode === 'due_date') {
        const da = a.due_date || '9999-99-99';
        const db = b.due_date || '9999-99-99';
        if (da !== db) return da.localeCompare(db);
        return b.priority - a.priority;
      }
      if (mode === 'priority') {
        if (a.priority !== b.priority) return b.priority - a.priority;
        const da = a.due_date || '9999-99-99';
        const db = b.due_date || '9999-99-99';
        return da.localeCompare(db);
      }
      if (mode === 'title') {
        return a.title.localeCompare(b.title, 'zh-CN');
      }
      if (mode === 'created_at') {
        return b.created_at.localeCompare(a.created_at);
      }
      // Default: sort_order asc, created_at desc
      if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
      return b.created_at.localeCompare(a.created_at);
    });
    return arr;
  }

  // Counts
  function computeCounts() {
    const today = state.serverDate;
    const next7End = addDaysStr(today, 6);
    const active = state.tasks.filter((t) => !t.is_deleted && !t.is_completed);

    const listCounts = new Map();
    const tagCounts = new Map();
    let todayCount = 0;
    let next7Count = 0;
    let inboxCount = 0;

    for (const t of active) {
      if (t.due_date && t.due_date <= today) todayCount++;
      if (t.due_date && t.due_date <= next7End) next7Count++;
      if (!t.list_id) inboxCount++;
      if (t.list_id) listCounts.set(t.list_id, (listCounts.get(t.list_id) || 0) + 1);
      for (const tid of (t.tag_ids || [])) {
        tagCounts.set(tid, (tagCounts.get(tid) || 0) + 1);
      }
    }

    const completedCount = state.tasks.filter((t) => !t.is_deleted && t.is_completed).length;
    const trashCount = state.tasks.filter((t) => t.is_deleted).length;

    return {
      today: todayCount,
      next7: next7Count,
      inbox: inboxCount,
      all: active.length,
      completed: completedCount,
      trash: trashCount,
      listCounts,
      tagCounts
    };
  }

  // Rendering
  function renderAll() {
    renderSidebar();
    renderHeader();
    renderQuickAddControls();
    renderMainView();
    renderDetailPane();
    renderFocusStatus();
  }

  function renderSidebar() {
    const counts = computeCounts();
    document.getElementById('count-today').textContent = counts.today;
    document.getElementById('count-next7').textContent = counts.next7;
    document.getElementById('count-inbox').textContent = counts.inbox;
    document.getElementById('count-all').textContent = counts.all;
    document.getElementById('count-completed').textContent = counts.completed;
    document.getElementById('count-trash').textContent = counts.trash;

    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      const id = btn.dataset.nav;
      btn.classList.toggle('active', state.nav.type === 'smart' && state.nav.id === id);
    });

    // Custom Lists
    const listsEl = document.getElementById('sidebar-lists');
    listsEl.innerHTML = '';
    state.lists.forEach((list) => {
      const btn = document.createElement('button');
      btn.className = 'nav-item';
      if (state.nav.type === 'list' && state.nav.id === list.id) btn.classList.add('active');
      btn.dataset.listId = list.id;

      const count = counts.listCounts.get(list.id) || 0;
      btn.innerHTML = `
        <span class="list-dot" style="background:${escapeHtml(list.color)}"></span>
        <span class="nav-label">${escapeHtml(list.name)}</span>
        <span class="nav-count hide-on-hover">${count}</span>
        <span class="nav-item-actions">
          <span class="icon-btn-sm edit-list-btn" title="编辑清单">✎</span>
          <span class="icon-btn-sm delete-list-btn" title="删除清单">✕</span>
        </span>
      `;

      btn.addEventListener('click', (e) => {
        if (e.target.closest('.edit-list-btn')) {
          e.stopPropagation();
          openEntityModal('list', 'edit', list);
          return;
        }
        if (e.target.closest('.delete-list-btn')) {
          e.stopPropagation();
          handleDeleteList(list);
          return;
        }
        state.nav = { type: 'list', id: list.id };
        renderAll();
      });

      // Drag task onto list in sidebar
      btn.addEventListener('dragover', (e) => {
        e.preventDefault();
        btn.classList.add('drag-over');
      });
      btn.addEventListener('dragleave', () => btn.classList.remove('drag-over'));
      btn.addEventListener('drop', async (e) => {
        e.preventDefault();
        btn.classList.remove('drag-over');
        const taskId = e.dataTransfer.getData('text/plain');
        if (taskId) {
          await updateTaskFields(taskId, { list_id: list.id });
          showToast(`已移动到清单「${list.name}」`);
        }
      });

      listsEl.appendChild(btn);
    });

    // Tags
    const tagsEl = document.getElementById('sidebar-tags');
    tagsEl.innerHTML = '';
    state.tags.forEach((tag) => {
      const btn = document.createElement('button');
      btn.className = 'nav-item';
      if (state.nav.type === 'tag' && state.nav.id === tag.id) btn.classList.add('active');
      const count = counts.tagCounts.get(tag.id) || 0;
      btn.innerHTML = `
        <span class="nav-icon" style="color:${escapeHtml(tag.color)}">#</span>
        <span class="nav-label">${escapeHtml(tag.name)}</span>
        <span class="nav-count hide-on-hover">${count}</span>
        <span class="nav-item-actions">
          <span class="icon-btn-sm edit-tag-btn" title="编辑标签">✎</span>
          <span class="icon-btn-sm delete-tag-btn" title="删除标签">✕</span>
        </span>
      `;
      btn.addEventListener('click', (e) => {
        if (e.target.closest('.edit-tag-btn')) {
          e.stopPropagation();
          openEntityModal('tag', 'edit', tag);
          return;
        }
        if (e.target.closest('.delete-tag-btn')) {
          e.stopPropagation();
          handleDeleteTag(tag);
          return;
        }
        state.nav = { type: 'tag', id: tag.id };
        renderAll();
      });
      tagsEl.appendChild(btn);
    });
  }

  function getNavDisplayTitle() {
    const { type, id } = state.nav;
    if (type === 'smart') {
      const map = {
        today: '今天',
        next7: '最近 7 天',
        inbox: '收集箱',
        all: '所有任务',
        completed: '已完成',
        trash: '垃圾桶'
      };
      return map[id] || '任务';
    }
    if (type === 'list') {
      return state.lists.find((l) => l.id === id)?.name || '清单';
    }
    if (type === 'tag') {
      const tag = state.tags.find((t) => t.id === id);
      return tag ? `# ${tag.name}` : '标签';
    }
    return '任务';
  }

  function renderHeader() {
    const title = getNavDisplayTitle();
    document.getElementById('view-title').textContent = title;
    const tasks = getTasksForCurrentNav();
    const pendingCount = tasks.filter((t) => !t.is_completed).length;
    const subtitle = state.nav.id === 'trash'
      ? `共 ${tasks.length} 项已删除任务`
      : state.nav.id === 'completed'
        ? `已完成 ${tasks.length} 项`
        : `${pendingCount} 项待办`;
    document.getElementById('view-subtitle').textContent = subtitle;

    document.querySelectorAll('.seg-btn[data-view-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.viewMode === state.viewMode);
    });

    const kanbanSelect = document.getElementById('kanban-group-select');
    kanbanSelect.classList.toggle('hidden', state.viewMode !== 'kanban');
    kanbanSelect.value = state.kanbanGroupBy;

    document.getElementById('sort-select').value = state.sortBy;

    const toggleCompletedBtn = document.getElementById('btn-toggle-completed');
    const hideCompletedToggle = state.nav.type === 'smart' && (state.nav.id === 'completed' || state.nav.id === 'trash');
    toggleCompletedBtn.classList.toggle('hidden', hideCompletedToggle);
    toggleCompletedBtn.classList.toggle('active', state.showCompleted);
    toggleCompletedBtn.textContent = state.showCompleted ? '隐藏已完成' : '显示已完成';

    const emptyTrashBtn = document.getElementById('btn-empty-trash');
    emptyTrashBtn.classList.toggle('hidden', !(state.nav.type === 'smart' && state.nav.id === 'trash' && tasks.length > 0));

    const quickAddSection = document.getElementById('quick-add-section');
    quickAddSection.classList.toggle('hidden', state.nav.type === 'smart' && (state.nav.id === 'completed' || state.nav.id === 'trash'));
  }

  function renderQuickAddControls() {
    const input = document.getElementById('quick-add-input');
    input.placeholder = `添加任务到「${getNavDisplayTitle()}」… 支持：明天下午3点 写周报 !高 #重要 ~工作项目（按 N 聚焦）`;

    const listSelect = document.getElementById('quick-list-select');
    const prevVal = listSelect.value;
    listSelect.innerHTML = `<option value="">收集箱</option>` +
      state.lists.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');

    if (state.nav.type === 'list') {
      listSelect.value = state.nav.id;
    } else if (prevVal && state.lists.some((l) => l.id === prevVal)) {
      listSelect.value = prevVal;
    } else {
      listSelect.value = '';
    }
  }

  function renderMainView() {
    const container = document.getElementById('view-container');
    const tasks = getTasksForCurrentNav();

    if (state.viewMode === 'kanban') {
      renderKanbanView(container, tasks);
    } else if (state.viewMode === 'matrix') {
      renderMatrixView(container, tasks);
    } else {
      renderListView(container, tasks);
    }
  }

  function renderListView(container, tasks) {
    if (tasks.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">✨</div>
          <div>当前「${escapeHtml(getNavDisplayTitle())}」没有任务</div>
        </div>
      `;
      return;
    }

    container.innerHTML = '';

    // Group tasks cleanly
    const groups = buildListGroups(tasks);
    groups.forEach((group) => {
      if (group.tasks.length === 0) return;
      const groupEl = document.createElement('div');
      groupEl.className = 'task-group';

      const collapsed = state.collapsedGroups.has(group.key);
      const header = document.createElement('div');
      header.className = `task-group-header ${group.isOverdue ? 'overdue' : ''}`;
      header.innerHTML = `
        <span>${collapsed ? '▸' : '▾'}</span>
        <span>${escapeHtml(group.label)}</span>
        <span class="task-group-count">${group.tasks.length}</span>
      `;
      header.addEventListener('click', () => {
        if (state.collapsedGroups.has(group.key)) state.collapsedGroups.delete(group.key);
        else state.collapsedGroups.add(group.key);
        renderMainView();
      });

      const listEl = document.createElement('div');
      listEl.className = 'task-group-list';
      if (collapsed) listEl.classList.add('hidden');

      group.tasks.forEach((task) => {
        listEl.appendChild(createTaskCard(task));
      });

      groupEl.appendChild(header);
      groupEl.appendChild(listEl);
      container.appendChild(groupEl);
    });
  }

  function buildListGroups(tasks) {
    const { type, id } = state.nav;
    if (type === 'smart' && (id === 'completed' || id === 'trash')) {
      return [{ key: id, label: id === 'completed' ? '已完成任务' : '已删除任务', tasks }];
    }

    const today = state.serverDate;
    const tomorrow = addDaysStr(today, 1);

    const pinned = [];
    const overdue = [];
    const todayArr = [];
    const tomorrowArr = [];
    const upcoming = [];
    const noDate = [];
    const completed = [];

    for (const t of tasks) {
      if (t.is_completed) {
        completed.push(t);
      } else if (t.is_pinned && state.sortBy === 'default') {
        pinned.push(t);
      } else if (!t.due_date) {
        noDate.push(t);
      } else if (t.due_date < today) {
        overdue.push(t);
      } else if (t.due_date === today) {
        todayArr.push(t);
      } else if (t.due_date === tomorrow) {
        tomorrowArr.push(t);
      } else {
        upcoming.push(t);
      }
    }

    return [
      { key: 'pinned', label: '📌 已置顶', tasks: pinned },
      { key: 'overdue', label: '⚠️ 已过期', tasks: overdue, isOverdue: true },
      { key: 'today', label: '☀️ 今天', tasks: todayArr },
      { key: 'tomorrow', label: '🌤️ 明天', tasks: tomorrowArr },
      { key: 'upcoming', label: '🗓️ 后续安排', tasks: upcoming },
      { key: 'nodate', label: '📥 未设日期', tasks: noDate },
      { key: 'completed_inline', label: '✅ 已完成', tasks: completed }
    ];
  }

  function createTaskCard(task) {
    const card = document.createElement('div');
    card.className = 'task-card';
    if (task.is_completed) card.classList.add('completed');
    if (state.selectedTaskId === task.id) card.classList.add('selected');
    card.draggable = !task.is_deleted;

    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', task.id);
    });

    const listObj = state.lists.find((l) => l.id === task.list_id);
    const taskTags = (task.tag_ids || [])
      .map((tid) => state.tags.find((tg) => tg.id === tid))
      .filter(Boolean);

    const subTotal = (task.subtasks || []).length;
    const subDone = (task.subtasks || []).filter((s) => s.is_completed).length;

    const dueStr = formatDueDisplay(task.due_date, task.due_time);
    const overdue = isOverdue(task);
    const isToday = task.due_date === state.serverDate;

    const checkBtn = document.createElement('button');
    checkBtn.className = `task-checkbox prio-${task.priority} ${task.is_completed ? 'checked' : ''}`;
    checkBtn.title = task.is_completed ? '标为未完成' : '完成任务';
    checkBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (task.is_deleted) return;
      await toggleTaskCompleted(task);
    });

    const body = document.createElement('div');
    body.className = 'task-body';

    const metaParts = [];
    if (dueStr) {
      metaParts.push(`<span class="meta-due ${overdue ? 'overdue' : isToday ? 'today' : ''}">📅 ${escapeHtml(dueStr)}${task.repeat_rule !== 'none' ? ' 🔁' : ''}</span>`);
    } else if (task.repeat_rule !== 'none') {
      metaParts.push(`<span class="meta-due">🔁 ${escapeHtml(REPEAT_LABELS[task.repeat_rule] || '')}</span>`);
    }

    if (listObj && !(state.nav.type === 'list' && state.nav.id === listObj.id)) {
      metaParts.push(`<span class="meta-list-badge"><span class="list-dot" style="background:${escapeHtml(listObj.color)};width:7px;height:7px;margin:0"></span>${escapeHtml(listObj.name)}</span>`);
    }

    if (subTotal > 0) {
      metaParts.push(`<span class="meta-subtask-pill">☑ ${subDone}/${subTotal}</span>`);
    }

    if (task.focus_minutes > 0) {
      metaParts.push(`<span class="meta-subtask-pill">🍅 ${task.focus_minutes}m</span>`);
    }

    for (const tg of taskTags) {
      metaParts.push(`<span class="meta-tag-pill" style="background:${escapeHtml(tg.color)}20;color:${escapeHtml(tg.color)}">#${escapeHtml(tg.name)}</span>`);
    }

    body.innerHTML = `
      <div class="task-title-row">
        ${task.is_pinned ? '<span class="task-pin-badge" title="已置顶">📌</span>' : ''}
        <span class="task-title">${escapeHtml(task.title)}</span>
      </div>
      ${metaParts.length ? `<div class="task-meta-row">${metaParts.join('')}</div>` : ''}
    `;

    card.appendChild(checkBtn);
    card.appendChild(body);

    card.addEventListener('click', () => {
      state.selectedTaskId = task.id;
      renderMainView();
      renderDetailPane();
    });

    return card;
  }

  // Kanban View
  function renderKanbanView(container, tasks) {
    const board = document.createElement('div');
    board.className = 'kanban-board';
    const today = state.serverDate;

    let columns = [];
    if (state.kanbanGroupBy === 'list') {
      columns = [
        { key: 'inbox', label: '📥 收集箱', match: (t) => !t.list_id && !t.is_completed, onDropPatch: { list_id: null }, createPatch: { list_id: null } },
        ...state.lists.map((l) => ({
          key: l.id,
          label: l.name,
          color: l.color,
          match: (t) => t.list_id === l.id && !t.is_completed,
          onDropPatch: { list_id: l.id },
          createPatch: { list_id: l.id }
        }))
      ];
    } else if (state.kanbanGroupBy === 'priority') {
      columns = [
        { key: 'p3', label: '🔴 高优先级', match: (t) => t.priority === 3 && !t.is_completed, onDropPatch: { priority: 3 }, createPatch: { priority: 3 } },
        { key: 'p2', label: '🟠 中优先级', match: (t) => t.priority === 2 && !t.is_completed, onDropPatch: { priority: 2 }, createPatch: { priority: 2 } },
        { key: 'p1', label: '🔵 低优先级', match: (t) => t.priority === 1 && !t.is_completed, onDropPatch: { priority: 1 }, createPatch: { priority: 1 } },
        { key: 'p0', label: '⚪ 无优先级', match: (t) => t.priority === 0 && !t.is_completed, onDropPatch: { priority: 0 }, createPatch: { priority: 0 } }
      ];
    } else {
      columns = [
        { key: 'unscheduled', label: '📥 待安排', match: (t) => !t.is_completed && !t.due_date, onDropPatch: { due_date: null, is_completed: false }, createPatch: { due_date: null } },
        { key: 'today', label: '☀️ 今天 / 过期', match: (t) => !t.is_completed && t.due_date && t.due_date <= today, onDropPatch: { due_date: today, is_completed: false }, createPatch: { due_date: today } },
        { key: 'later', label: '🗓️ 后续计划', match: (t) => !t.is_completed && t.due_date && t.due_date > today, onDropPatch: { due_date: addDaysStr(today, 2), is_completed: false }, createPatch: { due_date: addDaysStr(today, 2) } },
        { key: 'done', label: '✅ 已完成', match: (t) => t.is_completed, onDropPatch: { is_completed: true }, createPatch: null }
      ];
    }

    // For kanban "status" done column, include completed tasks from current scope even if showCompleted is off
    const sourceTasks = state.kanbanGroupBy === 'status'
      ? sortTasks(state.tasks.filter((t) => {
          if (t.is_deleted) return false;
          if (state.nav.type === 'list') return t.list_id === state.nav.id;
          if (state.nav.type === 'tag') return (t.tag_ids || []).includes(state.nav.id);
          if (state.nav.type === 'smart' && state.nav.id === 'inbox') return !t.list_id;
          return true;
        }))
      : tasks;

    columns.forEach((col) => {
      const colTasks = sourceTasks.filter(col.match);
      const colEl = document.createElement('div');
      colEl.className = 'kanban-col';
      colEl.innerHTML = `
        <div class="kanban-col-header">
          <span>${col.color ? `<span class="list-dot" style="display:inline-block;background:${escapeHtml(col.color)};margin-right:6px"></span>` : ''}${escapeHtml(col.label)}</span>
          <span class="task-group-count">${colTasks.length}</span>
        </div>
        <div class="kanban-col-body"></div>
      `;

      const bodyEl = colEl.querySelector('.kanban-col-body');
      colTasks.forEach((t) => bodyEl.appendChild(createTaskCard(t)));

      if (col.createPatch) {
        const addBtn = document.createElement('button');
        addBtn.className = 'kanban-add-btn';
        addBtn.textContent = '+ 添加任务';
        addBtn.addEventListener('click', async () => {
          const title = prompt(`添加任务到「${col.label}」：`);
          if (title && title.trim()) {
            const basePatch = { ...col.createPatch };
            if (state.nav.type === 'list' && basePatch.list_id === undefined) basePatch.list_id = state.nav.id;
            await createNewTask({ title: title.trim(), ...basePatch });
          }
        });
        colEl.appendChild(addBtn);
      }

      colEl.addEventListener('dragover', (e) => {
        e.preventDefault();
        colEl.classList.add('drag-over');
      });
      colEl.addEventListener('dragleave', () => colEl.classList.remove('drag-over'));
      colEl.addEventListener('drop', async (e) => {
        e.preventDefault();
        colEl.classList.remove('drag-over');
        const taskId = e.dataTransfer.getData('text/plain');
        if (taskId) {
          await updateTaskFields(taskId, col.onDropPatch);
        }
      });

      board.appendChild(colEl);
    });

    container.innerHTML = '';
    container.appendChild(board);
  }

  // Eisenhower Matrix (四象限)
  function classifyQuadrant(task) {
    const tomorrow = addDaysStr(state.serverDate, 1);
    const important = task.priority >= 2;
    const urgent = Boolean(task.due_date && task.due_date <= tomorrow);
    if (important && urgent) return 'q1';
    if (important && !urgent) return 'q2';
    if (!important && urgent) return 'q3';
    return 'q4';
  }

  function renderMatrixView(container, tasks) {
    const today = state.serverDate;
    const activeTasks = tasks.filter((t) => !t.is_completed);
    const quadrants = [
      { id: 'q1', title: 'Ⅰ 重要且紧急（立即去做）', dropPatch: { priority: 3, due_date: today }, createPatch: { priority: 3, due_date: today } },
      { id: 'q2', title: 'Ⅱ 重要不紧急（计划推进）', dropPatch: { priority: 2, due_date: addDaysStr(today, 3) }, createPatch: { priority: 2, due_date: addDaysStr(today, 3) } },
      { id: 'q3', title: 'Ⅲ 不重要但紧急（快速处理）', dropPatch: { priority: 1, due_date: today }, createPatch: { priority: 1, due_date: today } },
      { id: 'q4', title: 'Ⅳ 不重要不紧急（延后/精简）', dropPatch: { priority: 0, due_date: null }, createPatch: { priority: 0, due_date: null } }
    ];

    const grid = document.createElement('div');
    grid.className = 'matrix-grid';

    quadrants.forEach((q) => {
      const qTasks = activeTasks.filter((t) => classifyQuadrant(t) === q.id);
      const qEl = document.createElement('div');
      qEl.className = `matrix-quadrant ${q.id}`;
      qEl.innerHTML = `
        <div class="quadrant-header">
          <span>${escapeHtml(q.title)}</span>
          <span>${qTasks.length}</span>
        </div>
        <div class="quadrant-body"></div>
        <form class="quadrant-inline-add">
          <input type="text" placeholder="+ 在此象限快速添加任务…" />
        </form>
      `;

      const body = qEl.querySelector('.quadrant-body');
      if (qTasks.length === 0) {
        body.innerHTML = `<div class="muted-text" style="padding:12px;text-align:center;">拖拽任务至此或下方添加</div>`;
      } else {
        qTasks.forEach((t) => body.appendChild(createTaskCard(t)));
      }

      const form = qEl.querySelector('.quadrant-inline-add');
      const input = form.querySelector('input');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title) return;
        const payload = { title, ...q.createPatch };
        if (state.nav.type === 'list') payload.list_id = state.nav.id;
        input.value = '';
        await createNewTask(payload);
      });

      qEl.addEventListener('dragover', (e) => {
        e.preventDefault();
        qEl.classList.add('drag-over');
      });
      qEl.addEventListener('dragleave', () => qEl.classList.remove('drag-over'));
      qEl.addEventListener('drop', async (e) => {
        e.preventDefault();
        qEl.classList.remove('drag-over');
        const taskId = e.dataTransfer.getData('text/plain');
        if (taskId) {
          await updateTaskFields(taskId, q.dropPatch);
        }
      });

      grid.appendChild(qEl);
    });

    container.innerHTML = '';
    container.appendChild(grid);
  }

  // Detail Inspector
  function renderDetailPane() {
    const pane = document.getElementById('detail-pane');
    const task = state.tasks.find((t) => t.id === state.selectedTaskId);
    if (!task) {
      pane.classList.add('hidden');
      return;
    }

    pane.classList.remove('hidden');

    const checkBtn = document.getElementById('detail-check-btn');
    checkBtn.className = `task-checkbox detail-checkbox prio-${task.priority} ${task.is_completed ? 'checked' : ''}`;

    document.querySelectorAll('#detail-priority-pills .prio-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.prio) === task.priority);
    });

    const pinBtn = document.getElementById('detail-pin-btn');
    pinBtn.style.opacity = task.is_pinned ? '1' : '0.45';
    pinBtn.title = task.is_pinned ? '取消置顶' : '置顶任务';

    document.getElementById('detail-title').value = task.title;
    document.getElementById('detail-due-date').value = task.due_date || '';
    document.getElementById('detail-due-time').value = task.due_time || '';
    document.getElementById('detail-repeat').value = task.repeat_rule || 'none';

    const detailList = document.getElementById('detail-list');
    detailList.innerHTML = `<option value="">收集箱</option>` +
      state.lists.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');
    detailList.value = task.list_id || '';

    // Tags
    const tagsContainer = document.getElementById('detail-tags-list');
    tagsContainer.innerHTML = '';
    state.tags.forEach((tg) => {
      const active = (task.tag_ids || []).includes(tg.id);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `tag-toggle-pill ${active ? 'active' : ''}`;
      pill.textContent = `#${tg.name}`;
      pill.addEventListener('click', async () => {
        const nextIds = active
          ? task.tag_ids.filter((id) => id !== tg.id)
          : [...(task.tag_ids || []), tg.id];
        await updateTaskFields(task.id, { tag_ids: nextIds });
      });
      tagsContainer.appendChild(pill);
    });

    // Subtasks
    const subs = task.subtasks || [];
    const doneCount = subs.filter((s) => s.is_completed).length;
    document.getElementById('detail-subtask-progress').textContent = `${doneCount}/${subs.length}`;
    const pct = subs.length ? Math.round((doneCount / subs.length) * 100) : 0;
    document.getElementById('detail-subtask-bar-fill').style.width = `${pct}%`;

    const subListEl = document.getElementById('detail-subtasks-list');
    subListEl.innerHTML = '';
    subs.forEach((sub) => {
      const row = document.createElement('div');
      row.className = `subtask-row ${sub.is_completed ? 'completed' : ''}`;

      const cb = document.createElement('button');
      cb.type = 'button';
      cb.className = `task-checkbox ${sub.is_completed ? 'checked' : ''}`;
      cb.style.width = '15px';
      cb.style.height = '15px';
      cb.style.minWidth = '15px';
      cb.addEventListener('click', async () => {
        const res = await Api.updateSubtask(sub.id, { is_completed: !sub.is_completed });
        replaceTaskInState(res.task);
        renderAll();
      });

      const titleInp = document.createElement('input');
      titleInp.className = 'subtask-title-input';
      titleInp.value = sub.title;
      titleInp.addEventListener('blur', async () => {
        const trimmed = titleInp.value.trim();
        if (trimmed && trimmed !== sub.title) {
          const res = await Api.updateSubtask(sub.id, { title: trimmed });
          replaceTaskInState(res.task);
          renderMainView();
        }
      });
      titleInp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') titleInp.blur();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'text-btn';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', async () => {
        const res = await Api.deleteSubtask(sub.id);
        replaceTaskInState(res.task);
        renderAll();
      });

      row.appendChild(cb);
      row.appendChild(titleInp);
      row.appendChild(delBtn);
      subListEl.appendChild(row);
    });

    document.getElementById('detail-description').value = task.description || '';

    const createdLabel = task.created_at ? task.created_at.slice(0, 10) : '';
    document.getElementById('detail-timestamps').textContent =
      `创建于 ${createdLabel}` + (task.focus_minutes ? ` · 专注 ${task.focus_minutes}m` : '');

    document.getElementById('detail-restore-btn').classList.toggle('hidden', !task.is_deleted);
    document.getElementById('detail-delete-btn').textContent = task.is_deleted ? '彻底删除' : '移入垃圾桶';
  }

  // Task Mutations
  async function createNewTask(payload) {
    try {
      const res = await Api.createTask(payload);
      await loadBootstrap();
      return res.task;
    } catch (err) {
      showToast(err.message);
    }
  }

  async function updateTaskFields(taskId, patch) {
    try {
      const res = await Api.updateTask(taskId, patch);
      replaceTaskInState(res.task);
      renderAll();
      return res;
    } catch (err) {
      showToast(err.message);
    }
  }

  async function toggleTaskCompleted(task) {
    try {
      const res = await Api.updateTask(task.id, { is_completed: !task.is_completed });
      replaceTaskInState(res.task);
      renderAll();
      if (res.recurringAdvanced && res.nextDueDate) {
        showToast(`已完成本次循环，下一期已安排至 ${res.nextDueDate}`);
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  async function deleteOrTrashTask(task) {
    try {
      if (task.is_deleted) {
        await Api.deleteTask(task.id, true);
        state.tasks = state.tasks.filter((t) => t.id !== task.id);
        if (state.selectedTaskId === task.id) state.selectedTaskId = null;
        renderAll();
        showToast('任务已永久删除');
      } else {
        const res = await Api.deleteTask(task.id, false);
        replaceTaskInState(res.task);
        if (state.selectedTaskId === task.id) state.selectedTaskId = null;
        renderAll();
        showToast('已移至垃圾桶', '撤销', async () => {
          const restored = await Api.restoreTask(task.id);
          replaceTaskInState(restored.task);
          renderAll();
        });
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  // Quick Add Parsing & Submission
  function getEffectiveQuickAddPayload() {
    const raw = document.getElementById('quick-add-input').value;
    const parsed = window.QuickAddParser.parseQuickAdd(raw, {
      now: new Date(),
      lists: state.lists
    });

    const manualDate = document.getElementById('quick-date-input').value || null;
    const manualPrio = Number(document.getElementById('quick-priority-select').value);
    const manualList = document.getElementById('quick-list-select').value || null;
    const manualRepeat = document.getElementById('quick-repeat-select').value;

    let defaultDate = null;
    if (state.nav.type === 'smart' && state.nav.id === 'today') {
      defaultDate = state.serverDate;
    }

    const finalTagIds = [];
    if (state.nav.type === 'tag') finalTagIds.push(state.nav.id);

    return {
      title: parsed.title || raw.trim(),
      due_date: parsed.due_date || manualDate || defaultDate,
      due_time: parsed.due_time || null,
      priority: parsed.priority !== null ? parsed.priority : manualPrio,
      list_id: parsed.list_id !== null ? parsed.list_id : manualList,
      repeat_rule: parsed.repeat_rule || manualRepeat || 'none',
      tag_names: parsed.tag_names,
      tag_ids: finalTagIds,
      _parsedPreview: parsed
    };
  }

  function updateQuickParsePreview() {
    const raw = document.getElementById('quick-add-input').value.trim();
    const previewEl = document.getElementById('quick-parse-preview');
    if (!raw) {
      previewEl.classList.add('hidden');
      previewEl.innerHTML = '';
      return;
    }

    const parsed = window.QuickAddParser.parseQuickAdd(raw, {
      now: new Date(),
      lists: state.lists
    });

    const chips = [];
    if (parsed.due_date) chips.push(`📅 ${formatDueDisplay(parsed.due_date, parsed.due_time)}`);
    if (parsed.priority !== null) chips.push(`🚩 ${PRIO_LABELS[parsed.priority]}`);
    if (parsed.matchedListName) chips.push(`📁 ${parsed.matchedListName}`);
    if (parsed.repeat_rule) chips.push(`🔁 ${REPEAT_LABELS[parsed.repeat_rule]}`);
    for (const tn of parsed.tag_names) chips.push(`#${tn}`);

    if (chips.length === 0) {
      previewEl.classList.add('hidden');
      previewEl.innerHTML = '';
    } else {
      previewEl.classList.remove('hidden');
      previewEl.innerHTML = `<span>智能识别：</span>` + chips.map((c) => `<span class="parse-chip">${escapeHtml(c)}</span>`).join('');
    }
  }

  // List & Tag Modal
  function openEntityModal(kind, action, existing = null) {
    state.entityModalMode = {
      kind,
      action,
      id: existing ? existing.id : null,
      color: existing ? existing.color : SWATCH_COLORS[0]
    };

    document.getElementById('entity-modal-title').textContent =
      (action === 'create' ? '新建' : '编辑') + (kind === 'list' ? '清单' : '标签');
    document.getElementById('entity-name-input').value = existing ? existing.name : '';

    renderSwatches();
    document.getElementById('entity-modal').classList.remove('hidden');
    document.getElementById('entity-name-input').focus();
  }

  function renderSwatches() {
    const el = document.getElementById('entity-color-swatches');
    el.innerHTML = '';
    SWATCH_COLORS.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swatch-btn ${state.entityModalMode?.color === c ? 'active' : ''}`;
      btn.style.background = c;
      btn.addEventListener('click', () => {
        state.entityModalMode.color = c;
        renderSwatches();
      });
      el.appendChild(btn);
    });
  }

  async function handleDeleteList(list) {
    if (!confirm(`确定删除清单「${list.name}」吗？其中的任务会移入收集箱。`)) return;
    await Api.deleteList(list.id);
    if (state.nav.type === 'list' && state.nav.id === list.id) {
      state.nav = { type: 'smart', id: 'inbox' };
    }
    await loadBootstrap();
    showToast(`已删除清单「${list.name}」`);
  }

  async function handleDeleteTag(tag) {
    if (!confirm(`确定删除标签「#${tag.name}」吗？`)) return;
    await Api.deleteTag(tag.id);
    if (state.nav.type === 'tag' && state.nav.id === tag.id) {
      state.nav = { type: 'smart', id: 'all' };
    }
    await loadBootstrap();
    showToast(`已删除标签「#${tag.name}」`);
  }

  // Global Search Modal
  function openSearchModal() {
    document.getElementById('search-modal').classList.remove('hidden');
    const inp = document.getElementById('global-search-input');
    inp.value = '';
    renderSearchResults('');
    inp.focus();
  }

  function renderSearchResults(query) {
    const q = query.trim().toLowerCase();
    const listEl = document.getElementById('global-search-results');
    const pool = state.tasks.filter((t) => !t.is_deleted);

    const matches = q
      ? pool.filter((t) => {
          const titleHit = t.title.toLowerCase().includes(q);
          const descHit = (t.description || '').toLowerCase().includes(q);
          const subHit = (t.subtasks || []).some((s) => s.title.toLowerCase().includes(q));
          const tagHit = (t.tag_ids || []).some((tid) => {
            const tg = state.tags.find((x) => x.id === tid);
            return tg && tg.name.toLowerCase().includes(q.replace(/^#/, ''));
          });
          return titleHit || descHit || subHit || tagHit;
        })
      : pool.slice(0, 12);

    if (matches.length === 0) {
      listEl.innerHTML = `<div class="muted-text" style="padding:18px;text-align:center;">未找到匹配的任务</div>`;
      return;
    }

    listEl.innerHTML = '';
    matches.slice(0, 20).forEach((t) => {
      const item = document.createElement('div');
      item.className = 'search-result-item';
      const listName = state.lists.find((l) => l.id === t.list_id)?.name || '收集箱';
      item.innerHTML = `
        <span style="${t.is_completed ? 'text-decoration:line-through;opacity:.6' : ''}">${escapeHtml(t.title)}</span>
        <span class="muted-text">${escapeHtml(listName)}${t.due_date ? ' · ' + escapeHtml(t.due_date) : ''}</span>
      `;
      item.addEventListener('click', () => {
        document.getElementById('search-modal').classList.add('hidden');
        state.nav = { type: 'smart', id: t.is_completed ? 'completed' : 'all' };
        state.selectedTaskId = t.id;
        renderAll();
      });
      listEl.appendChild(item);
    });
  }

  // Focus Pomodoro Timer
  function formatTimer(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function renderFocusStatus() {
    const disp = formatTimer(state.focus.remainingSec);
    document.getElementById('focus-timer-display').textContent = disp;
    document.getElementById('focus-stats-badge').textContent = `${state.focusSummary.minutes}m`;
    document.getElementById('focus-dot').classList.toggle('running', state.focus.running);
    document.getElementById('focus-mini-text').textContent = state.focus.running
      ? `🍅 专注中 ${disp}`
      : '🍅 专注番茄钟';
    document.getElementById('focus-start-pause-btn').textContent = state.focus.running ? '暂停' : '开始专注';

    const task = state.tasks.find((t) => t.id === state.focus.taskId);
    document.getElementById('focus-task-label').textContent = task ? `当前任务：${task.title}` : '自由专注模式';
    document.getElementById('focus-history-note').textContent =
      `累计完成 ${state.focusSummary.sessions} 次专注，共 ${state.focusSummary.minutes} 分钟`;

    document.title = state.focus.running
      ? `${disp} 🍅 ${task ? task.title : 'TickFlow 专注中'}`
      : 'TickFlow — 本地待办与任务管理';
  }

  function setFocusDuration(minutes) {
    stopFocusTimer();
    state.focus.durationMin = minutes;
    state.focus.remainingSec = minutes * 60;
    document.querySelectorAll('.focus-presets .chip-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.focusMin) === minutes);
    });
    renderFocusStatus();
  }

  function stopFocusTimer() {
    if (state.focus.timerId) {
      clearInterval(state.focus.timerId);
      state.focus.timerId = null;
    }
    state.focus.running = false;
  }

  async function completeFocusSession(elapsedMinOverride = null) {
    stopFocusTimer();
    const min = elapsedMinOverride || state.focus.durationMin;
    const res = await Api.recordFocusSession({
      task_id: state.focus.taskId,
      duration_minutes: Math.max(1, min)
    });
    state.focusSummary = res.focusSummary;
    if (res.task) replaceTaskInState(res.task);
    state.focus.remainingSec = state.focus.durationMin * 60;
    renderAll();
    showToast(`太棒了！已记录 ${Math.max(1, min)} 分钟专注`);
  }

  function openFocusModal(taskId = null) {
    if (taskId) state.focus.taskId = taskId;
    document.getElementById('focus-modal').classList.remove('hidden');
    renderFocusStatus();
  }

  // Event Bindings
  function bindEvents() {
    applyTheme();

    // Sidebar smart items
    document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.nav = { type: 'smart', id: btn.dataset.nav };
        renderAll();
      });
    });

    document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('collapsed');
    });

    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      state.theme = state.theme === 'light' ? 'dark' : 'light';
      applyTheme();
    });

    document.getElementById('btn-search-modal').addEventListener('click', openSearchModal);
    document.getElementById('btn-settings').addEventListener('click', () => {
      document.getElementById('settings-modal').classList.remove('hidden');
    });
    document.getElementById('settings-close-btn').addEventListener('click', () => {
      document.getElementById('settings-modal').classList.add('hidden');
    });

    // View controls
    document.querySelectorAll('.seg-btn[data-view-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.dataset.viewMode;
        renderHeader();
        renderMainView();
      });
    });

    document.getElementById('kanban-group-select').addEventListener('change', (e) => {
      state.kanbanGroupBy = e.target.value;
      renderMainView();
    });

    document.getElementById('sort-select').addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      renderMainView();
    });

    document.getElementById('btn-toggle-completed').addEventListener('click', () => {
      state.showCompleted = !state.showCompleted;
      renderHeader();
      renderMainView();
    });

    document.getElementById('btn-empty-trash').addEventListener('click', async () => {
      if (!confirm('确定彻底清空垃圾桶中的所有任务吗？此操作不可撤销。')) return;
      await Api.emptyTrash();
      state.tasks = state.tasks.filter((t) => !t.is_deleted);
      state.selectedTaskId = null;
      renderAll();
      showToast('已清空垃圾桶');
    });

    // Quick Add
    const quickInput = document.getElementById('quick-add-input');
    quickInput.addEventListener('input', updateQuickParsePreview);

    document.getElementById('quick-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = quickInput.value.trim();
      if (!raw) return;
      const payload = getEffectiveQuickAddPayload();
      delete payload._parsedPreview;

      quickInput.value = '';
      document.getElementById('quick-date-input').value = '';
      document.getElementById('quick-priority-select').value = '0';
      document.getElementById('quick-repeat-select').value = 'none';
      updateQuickParsePreview();

      await createNewTask(payload);
    });

    // List & Tag creation
    document.getElementById('btn-add-list').addEventListener('click', () => openEntityModal('list', 'create'));
    document.getElementById('btn-add-tag').addEventListener('click', () => openEntityModal('tag', 'create'));
    document.getElementById('entity-cancel-btn').addEventListener('click', () => {
      document.getElementById('entity-modal').classList.add('hidden');
    });

    document.getElementById('entity-modal-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('entity-name-input').value.trim();
      if (!name || !state.entityModalMode) return;
      const { kind, action, id, color } = state.entityModalMode;
      try {
        if (kind === 'list') {
          if (action === 'create') await Api.createList({ name, color });
          else await Api.updateList(id, { name, color });
        } else {
          if (action === 'create') await Api.createTag({ name, color });
          else await Api.updateTag(id, { name, color });
        }
        document.getElementById('entity-modal').classList.add('hidden');
        await loadBootstrap();
      } catch (err) {
        showToast(err.message);
      }
    });

    // Detail Pane Events
    document.getElementById('detail-close-btn').addEventListener('click', () => {
      state.selectedTaskId = null;
      renderMainView();
      renderDetailPane();
    });

    document.getElementById('detail-check-btn').addEventListener('click', async () => {
      const task = state.tasks.find((t) => t.id === state.selectedTaskId);
      if (task && !task.is_deleted) await toggleTaskCompleted(task);
    });

    document.querySelectorAll('#detail-priority-pills .prio-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!state.selectedTaskId) return;
        await updateTaskFields(state.selectedTaskId, { priority: Number(btn.dataset.prio) });
      });
    });

    document.getElementById('detail-pin-btn').addEventListener('click', async () => {
      const task = state.tasks.find((t) => t.id === state.selectedTaskId);
      if (task) await updateTaskFields(task.id, { is_pinned: !task.is_pinned });
    });

    document.getElementById('detail-focus-btn').addEventListener('click', () => {
      if (state.selectedTaskId) openFocusModal(state.selectedTaskId);
    });

    const titleInp = document.getElementById('detail-title');
    titleInp.addEventListener('blur', async () => {
      const task = state.tasks.find((t) => t.id === state.selectedTaskId);
      const val = titleInp.value.trim();
      if (task && val && val !== task.title) {
        await updateTaskFields(task.id, { title: val });
      }
    });
    titleInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') titleInp.blur();
    });

    document.getElementById('detail-due-date').addEventListener('change', async (e) => {
      if (state.selectedTaskId) await updateTaskFields(state.selectedTaskId, { due_date: e.target.value || null });
    });

    document.getElementById('detail-clear-date').addEventListener('click', async () => {
      if (state.selectedTaskId) await updateTaskFields(state.selectedTaskId, { due_date: null, due_time: null });
    });

    document.getElementById('detail-due-time').addEventListener('change', async (e) => {
      if (state.selectedTaskId) await updateTaskFields(state.selectedTaskId, { due_time: e.target.value || null });
    });

    document.getElementById('detail-repeat').addEventListener('change', async (e) => {
      if (state.selectedTaskId) await updateTaskFields(state.selectedTaskId, { repeat_rule: e.target.value });
    });

    document.getElementById('detail-list').addEventListener('change', async (e) => {
      if (state.selectedTaskId) await updateTaskFields(state.selectedTaskId, { list_id: e.target.value || null });
    });

    document.querySelectorAll('.quick-date-chips .chip-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!state.selectedTaskId) return;
        const mode = btn.dataset.quickDate;
        const d = mode === 'today' ? state.serverDate : mode === 'tomorrow' ? addDaysStr(state.serverDate, 1) : addDaysStr(state.serverDate, 7);
        await updateTaskFields(state.selectedTaskId, { due_date: d });
      });
    });

    document.getElementById('detail-add-tag-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const task = state.tasks.find((t) => t.id === state.selectedTaskId);
      const inp = document.getElementById('detail-new-tag-input');
      const name = inp.value.trim().replace(/^#/, '');
      if (!task || !name) return;
      inp.value = '';
      const created = await Api.createTag({ name });
      const nextIds = Array.from(new Set([...(task.tag_ids || []), created.tag.id]));
      await Api.updateTask(task.id, { tag_ids: nextIds });
      await loadBootstrap();
    });

    document.getElementById('detail-add-subtask-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = document.getElementById('detail-new-subtask-input');
      const title = inp.value.trim();
      if (!state.selectedTaskId || !title) return;
      inp.value = '';
      const res = await Api.addSubtask(state.selectedTaskId, title);
      replaceTaskInState(res.task);
      renderAll();
    });

    const descInp = document.getElementById('detail-description');
    descInp.addEventListener('blur', async () => {
      const task = state.tasks.find((t) => t.id === state.selectedTaskId);
      if (task && descInp.value !== task.description) {
        await updateTaskFields(task.id, { description: descInp.value });
      }
    });

    document.getElementById('detail-duplicate-btn').addEventListener('click', async () => {
      if (!state.selectedTaskId) return;
      const res = await Api.duplicateTask(state.selectedTaskId);
      await loadBootstrap();
      state.selectedTaskId = res.task.id;
      renderAll();
      showToast('已复制任务');
    });

    document.getElementById('detail-restore-btn').addEventListener('click', async () => {
      if (!state.selectedTaskId) return;
      const res = await Api.restoreTask(state.selectedTaskId);
      replaceTaskInState(res.task);
      renderAll();
      showToast('已恢复任务');
    });

    document.getElementById('detail-delete-btn').addEventListener('click', async () => {
      const task = state.tasks.find((t) => t.id === state.selectedTaskId);
      if (task) await deleteOrTrashTask(task);
    });

    // Global Search
    document.getElementById('global-search-input').addEventListener('input', (e) => {
      renderSearchResults(e.target.value);
    });

    // Modal backdrop click close
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    // Focus Timer
    document.getElementById('btn-open-focus').addEventListener('click', () => openFocusModal(state.selectedTaskId));
    document.getElementById('focus-close-btn').addEventListener('click', () => {
      document.getElementById('focus-modal').classList.add('hidden');
    });
    document.querySelectorAll('.focus-presets .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => setFocusDuration(Number(btn.dataset.focusMin)));
    });
    document.getElementById('focus-start-pause-btn').addEventListener('click', () => {
      if (state.focus.running) {
        stopFocusTimer();
        renderFocusStatus();
      } else {
        state.focus.running = true;
        state.focus.timerId = setInterval(() => {
          state.focus.remainingSec--;
          if (state.focus.remainingSec <= 0) {
            completeFocusSession();
          } else {
            renderFocusStatus();
          }
        }, 1000);
        renderFocusStatus();
      }
    });
    document.getElementById('focus-reset-btn').addEventListener('click', () => {
      stopFocusTimer();
      state.focus.remainingSec = state.focus.durationMin * 60;
      renderFocusStatus();
    });
    document.getElementById('focus-complete-btn').addEventListener('click', () => {
      const elapsed = Math.max(1, Math.round((state.focus.durationMin * 60 - state.focus.remainingSec) / 60));
      completeFocusSession(elapsed);
    });

    // Export & Import JSON
    document.getElementById('btn-export-json').addEventListener('click', async () => {
      const data = await Api.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tickflow-backup-${state.serverDate}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已导出本地 JSON 备份');
    });

    async function handleImportFile(file, mode) {
      if (!file) return;
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        await Api.importData({ ...json, mode });
        document.getElementById('settings-modal').classList.add('hidden');
        await loadBootstrap();
        showToast(mode === 'replace' ? '已覆盖恢复备份数据' : '已合并导入备份数据');
      } catch (err) {
        showToast('导入失败：' + err.message);
      }
    }

    document.getElementById('input-import-merge').addEventListener('change', (e) => {
      handleImportFile(e.target.files[0], 'merge');
      e.target.value = '';
    });
    document.getElementById('input-import-replace').addEventListener('change', (e) => {
      if (confirm('覆盖导入将清空现有全部本地数据并替换为备份内容，确定继续吗？')) {
        handleImportFile(e.target.files[0], 'replace');
      }
      e.target.value = '';
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openSearchModal();
        return;
      }

      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
        if (state.selectedTaskId && !isTyping) {
          state.selectedTaskId = null;
          renderMainView();
          renderDetailPane();
        }
        return;
      }

      if (!isTyping && (e.key.toLowerCase() === 'n' || e.key === '/')) {
        const quickSection = document.getElementById('quick-add-section');
        if (!quickSection.classList.contains('hidden')) {
          e.preventDefault();
          document.getElementById('quick-add-input').focus();
        }
      }
    });
  }

  // Init
  bindEvents();
  loadBootstrap().catch((err) => {
    console.error(err);
    showToast('初始化失败：' + err.message);
  });
})();
