const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_PORT = Number(process.env.PORT || 3456);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function uid(prefix = '') {
  return prefix ? `${prefix}_${crypto.randomUUID().slice(0, 8)}` : crypto.randomUUID();
}

function formatLocalDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(dateStr, days) {
  const base = dateStr ? parseLocalDate(dateStr) : new Date();
  base.setDate(base.getDate() + days);
  return formatLocalDate(base);
}

function parseLocalDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function advanceRecurringDate(currentDueDate, repeatRule) {
  const todayStr = formatLocalDate(new Date());
  const baseStr = currentDueDate && currentDueDate >= todayStr ? currentDueDate : (currentDueDate || todayStr);
  const d = parseLocalDate(baseStr);

  switch (repeatRule) {
    case 'daily':
      d.setDate(d.getDate() + 1);
      return formatLocalDate(d);
    case 'weekdays': {
      do {
        d.setDate(d.getDate() + 1);
      } while (d.getDay() === 0 || d.getDay() === 6);
      return formatLocalDate(d);
    }
    case 'weekly':
      d.setDate(d.getDate() + 7);
      return formatLocalDate(d);
    case 'monthly': {
      const origDay = d.getDate();
      d.setMonth(d.getMonth() + 1);
      if (d.getDate() !== origDay) {
        d.setDate(0);
      }
      return formatLocalDate(d);
    }
    default:
      return currentDueDate;
  }
}

function initDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS lists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#4772FA',
      icon TEXT NOT NULL DEFAULT 'list',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL DEFAULT '#6366F1',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      list_id TEXT NULL,
      priority INTEGER NOT NULL DEFAULT 0,
      due_date TEXT NULL,
      due_time TEXT NULL,
      repeat_rule TEXT NOT NULL DEFAULT 'none',
      is_completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT NULL,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      focus_minutes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (list_id) REFERENCES lists(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS subtasks (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      title TEXT NOT NULL,
      is_completed INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_tags (
      task_id TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      PRIMARY KEY (task_id, tag_id),
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS focus_sessions (
      id TEXT PRIMARY KEY,
      task_id TEXT NULL,
      duration_minutes INTEGER NOT NULL,
      completed_at TEXT NOT NULL,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
    );
  `);

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM lists').get();
  const taskCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM tasks').get();
  if (countRow.cnt === 0 && taskCountRow.cnt === 0) {
    seedInitialData(db);
  }

  return db;
}

function seedInitialData(db) {
  const now = new Date().toISOString();
  const today = formatLocalDate(new Date());
  const tomorrow = addDays(today, 1);
  const in3Days = addDays(today, 3);
  const yesterday = addDays(today, -1);

  const insertList = db.prepare(
    'INSERT INTO lists (id, name, color, icon, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertList.run('list_work', '工作项目', '#4772FA', 'briefcase', 1, now);
  insertList.run('list_personal', '个人生活', '#10B981', 'home', 2, now);
  insertList.run('list_study', '学习成长', '#F59E0B', 'book', 3, now);

  const insertTag = db.prepare(
    'INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)'
  );
  insertTag.run('tag_urgent', '重要', '#EF4444', now);
  insertTag.run('tag_deep', '深度工作', '#6366F1', now);
  insertTag.run('tag_quick', '2分钟搞定', '#10B981', now);

  const insertTask = db.prepare(`
    INSERT INTO tasks (
      id, title, description, list_id, priority, due_date, due_time,
      repeat_rule, is_completed, completed_at, is_pinned, is_deleted,
      deleted_at, sort_order, focus_minutes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?)
  `);

  insertTask.run(
    'task_1',
    '完成季度产品路线图评审文档',
    '整理Q1关键里程碑、资源评估与风险预案，会前发给相关负责人预阅。',
    'list_work',
    3,
    today,
    '15:00',
    'none',
    0,
    null,
    1,
    1,
    25,
    now,
    now
  );

  insertTask.run(
    'task_2',
    '每日站会与团队同步',
    '同步昨日进展、今日计划与阻塞问题。',
    'list_work',
    2,
    today,
    '10:00',
    'weekdays',
    0,
    null,
    0,
    2,
    0,
    now,
    now
  );

  insertTask.run(
    'task_3',
    '整理书桌与电子发票归档',
    '将本月的报销单据扫描归档到财务文件夹。',
    'list_personal',
    1,
    yesterday,
    null,
    'none',
    0,
    null,
    0,
    3,
    0,
    now,
    now
  );

  insertTask.run(
    'task_4',
    '阅读《设计心理学》第4章并写笔记',
    '重点记录示能（Affordance）与反馈机制在任务管理界面中的应用。',
    'list_study',
    2,
    tomorrow,
    '20:30',
    'none',
    0,
    null,
    0,
    4,
    0,
    now,
    now
  );

  insertTask.run(
    'task_5',
    '预约周末牙科例行检查',
    '',
    null,
    1,
    in3Days,
    null,
    'none',
    0,
    null,
    0,
    5,
    0,
    now,
    now
  );

  insertTask.run(
    'task_6',
    '试用快捷键 Ctrl+K 搜索与快速添加语法',
    '在顶部输入框试试输入：明天下午3点 完成周报 !高 #重要 ~工作项目',
    null,
    0,
    null,
    null,
    'none',
    0,
    null,
    0,
    6,
    0,
    now,
    now
  );

  const insertSub = db.prepare(
    'INSERT INTO subtasks (id, task_id, title, is_completed, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insertSub.run('sub_1', 'task_1', '汇总各端需求优先级', 1, 1, now);
  insertSub.run('sub_2', 'task_1', '补充开发工时与排期表', 0, 2, now);
  insertSub.run('sub_3', 'task_1', '发送会议邀请与评审链接', 0, 3, now);

  const insertTaskTag = db.prepare('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)');
  insertTaskTag.run('task_1', 'tag_urgent');
  insertTaskTag.run('task_1', 'tag_deep');
  insertTaskTag.run('task_4', 'tag_deep');
  insertTaskTag.run('task_5', 'tag_quick');
}

function hydrateTasks(db, rawTasks) {
  const subtasks = db.prepare('SELECT * FROM subtasks ORDER BY sort_order ASC, created_at ASC').all();
  const taskTags = db.prepare('SELECT * FROM task_tags').all();

  const subMap = new Map();
  for (const s of subtasks) {
    if (!subMap.has(s.task_id)) subMap.set(s.task_id, []);
    subMap.get(s.task_id).push({
      ...s,
      is_completed: Boolean(s.is_completed)
    });
  }

  const tagMap = new Map();
  for (const tt of taskTags) {
    if (!tagMap.has(tt.task_id)) tagMap.set(tt.task_id, []);
    tagMap.get(tt.task_id).push(tt.tag_id);
  }

  return rawTasks.map((t) => ({
    ...t,
    is_completed: Boolean(t.is_completed),
    is_pinned: Boolean(t.is_pinned),
    is_deleted: Boolean(t.is_deleted),
    subtasks: subMap.get(t.id) || [],
    tag_ids: tagMap.get(t.id) || []
  }));
}

function getTaskById(db, taskId) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!row) return null;
  return hydrateTasks(db, [row])[0];
}

function getBootstrapPayload(db) {
  const lists = db.prepare('SELECT * FROM lists ORDER BY sort_order ASC, created_at ASC').all();
  const tags = db.prepare('SELECT * FROM tags ORDER BY created_at ASC').all();
  const rawTasks = db.prepare('SELECT * FROM tasks ORDER BY is_pinned DESC, sort_order ASC, created_at DESC').all();
  const tasks = hydrateTasks(db, rawTasks);
  const focusSummary = db.prepare(
    'SELECT COUNT(*) AS sessions, COALESCE(SUM(duration_minutes), 0) AS minutes FROM focus_sessions'
  ).get();

  return {
    serverDate: formatLocalDate(new Date()),
    lists,
    tags,
    tasks,
    focusSummary
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data.trim()) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function syncTaskTags(db, taskId, tagIds) {
  if (!Array.isArray(tagIds)) return;
  db.prepare('DELETE FROM task_tags WHERE task_id = ?').run(taskId);
  const insert = db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)');
  for (const tagId of tagIds) {
    insert.run(taskId, tagId);
  }
}

function createServer({ dbPath } = {}) {
  const resolvedDbPath = dbPath || process.env.DB_PATH || path.join(__dirname, 'data', 'tickflow.db');
  const db = initDatabase(resolvedDbPath);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = url.pathname;
      const method = req.method.toUpperCase();

      if (pathname.startsWith('/api/')) {
        // Bootstrap
        if (method === 'GET' && pathname === '/api/bootstrap') {
          return sendJson(res, 200, getBootstrapPayload(db));
        }

        // Lists
        if (method === 'GET' && pathname === '/api/lists') {
          const lists = db.prepare('SELECT * FROM lists ORDER BY sort_order ASC, created_at ASC').all();
          return sendJson(res, 200, { lists });
        }

        if (method === 'POST' && pathname === '/api/lists') {
          const body = await readJsonBody(req);
          const name = String(body.name || '').trim();
          if (!name) return sendJson(res, 400, { error: '清单名称不能为空' });
          const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM lists').get();
          const list = {
            id: uid('list'),
            name,
            color: body.color || '#4772FA',
            icon: body.icon || 'list',
            sort_order: maxRow.max_order + 1,
            created_at: new Date().toISOString()
          };
          db.prepare(
            'INSERT INTO lists (id, name, color, icon, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).run(list.id, list.name, list.color, list.icon, list.sort_order, list.created_at);
          return sendJson(res, 201, { list });
        }

        const listMatch = pathname.match(/^\/api\/lists\/([^/]+)$/);
        if (listMatch) {
          const listId = decodeURIComponent(listMatch[1]);
          const existing = db.prepare('SELECT * FROM lists WHERE id = ?').get(listId);
          if (!existing) return sendJson(res, 404, { error: '清单不存在' });

          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const name = body.name !== undefined ? String(body.name).trim() : existing.name;
            if (!name) return sendJson(res, 400, { error: '清单名称不能为空' });
            const color = body.color !== undefined ? body.color : existing.color;
            const icon = body.icon !== undefined ? body.icon : existing.icon;
            db.prepare('UPDATE lists SET name = ?, color = ?, icon = ? WHERE id = ?').run(name, color, icon, listId);
            const updated = db.prepare('SELECT * FROM lists WHERE id = ?').get(listId);
            return sendJson(res, 200, { list: updated });
          }

          if (method === 'DELETE') {
            db.prepare('UPDATE tasks SET list_id = NULL WHERE list_id = ?').run(listId);
            db.prepare('DELETE FROM lists WHERE id = ?').run(listId);
            return sendJson(res, 200, { ok: true });
          }
        }

        // Tags
        if (method === 'GET' && pathname === '/api/tags') {
          const tags = db.prepare('SELECT * FROM tags ORDER BY created_at ASC').all();
          return sendJson(res, 200, { tags });
        }

        if (method === 'POST' && pathname === '/api/tags') {
          const body = await readJsonBody(req);
          const name = String(body.name || '').trim().replace(/^#/, '');
          if (!name) return sendJson(res, 400, { error: '标签名称不能为空' });
          const existing = db.prepare('SELECT * FROM tags WHERE name = ?').get(name);
          if (existing) return sendJson(res, 200, { tag: existing });

          const tag = {
            id: uid('tag'),
            name,
            color: body.color || '#6366F1',
            created_at: new Date().toISOString()
          };
          db.prepare('INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(
            tag.id,
            tag.name,
            tag.color,
            tag.created_at
          );
          return sendJson(res, 201, { tag });
        }

        const tagMatch = pathname.match(/^\/api\/tags\/([^/]+)$/);
        if (tagMatch) {
          const tagId = decodeURIComponent(tagMatch[1]);
          const existing = db.prepare('SELECT * FROM tags WHERE id = ?').get(tagId);
          if (!existing) return sendJson(res, 404, { error: '标签不存在' });

          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const name = body.name !== undefined ? String(body.name).trim().replace(/^#/, '') : existing.name;
            if (!name) return sendJson(res, 400, { error: '标签名称不能为空' });
            const color = body.color !== undefined ? body.color : existing.color;
            db.prepare('UPDATE tags SET name = ?, color = ? WHERE id = ?').run(name, color, tagId);
            return sendJson(res, 200, { tag: db.prepare('SELECT * FROM tags WHERE id = ?').get(tagId) });
          }

          if (method === 'DELETE') {
            db.prepare('DELETE FROM tags WHERE id = ?').run(tagId);
            return sendJson(res, 200, { ok: true });
          }
        }

        // Tasks
        if (method === 'GET' && pathname === '/api/tasks') {
          const raw = db.prepare('SELECT * FROM tasks ORDER BY is_pinned DESC, sort_order ASC, created_at DESC').all();
          return sendJson(res, 200, { tasks: hydrateTasks(db, raw) });
        }

        if (method === 'POST' && pathname === '/api/tasks') {
          const body = await readJsonBody(req);
          const title = String(body.title || '').trim();
          if (!title) return sendJson(res, 400, { error: '任务标题不能为空' });

          const now = new Date().toISOString();
          const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM tasks').get();
          const taskId = uid('task');
          const listId = body.list_id || null;
          const priority = Number.isInteger(body.priority) ? Math.max(0, Math.min(3, body.priority)) : 0;
          const dueDate = body.due_date || null;
          const dueTime = body.due_time || null;
          const repeatRule = body.repeat_rule || 'none';
          const description = String(body.description || '');
          const isPinned = body.is_pinned ? 1 : 0;

          db.prepare(`
            INSERT INTO tasks (
              id, title, description, list_id, priority, due_date, due_time,
              repeat_rule, is_completed, completed_at, is_pinned, is_deleted,
              deleted_at, sort_order, focus_minutes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, 0, NULL, ?, 0, ?, ?)
          `).run(
            taskId,
            title,
            description,
            listId,
            priority,
            dueDate,
            dueTime,
            repeatRule,
            isPinned,
            maxRow.max_order + 1,
            now,
            now
          );

          // Support creating/attaching tags by tag_ids or tag_names
          const finalTagIds = Array.isArray(body.tag_ids) ? [...body.tag_ids] : [];
          if (Array.isArray(body.tag_names)) {
            const palette = ['#4772FA', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899'];
            for (const rawName of body.tag_names) {
              const name = String(rawName || '').trim().replace(/^#/, '');
              if (!name) continue;
              let tag = db.prepare('SELECT * FROM tags WHERE name = ?').get(name);
              if (!tag) {
                const color = palette[Math.floor(Math.random() * palette.length)];
                tag = { id: uid('tag'), name, color, created_at: now };
                db.prepare('INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)').run(
                  tag.id,
                  tag.name,
                  tag.color,
                  tag.created_at
                );
              }
              if (!finalTagIds.includes(tag.id)) finalTagIds.push(tag.id);
            }
          }
          if (finalTagIds.length > 0) {
            syncTaskTags(db, taskId, finalTagIds);
          }

          // Optional initial subtasks
          if (Array.isArray(body.subtasks)) {
            const insertSub = db.prepare(
              'INSERT INTO subtasks (id, task_id, title, is_completed, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
            );
            body.subtasks.forEach((st, idx) => {
              const subTitle = String(typeof st === 'string' ? st : st.title || '').trim();
              if (subTitle) {
                insertSub.run(uid('sub'), taskId, subTitle, st.is_completed ? 1 : 0, idx + 1, now);
              }
            });
          }

          return sendJson(res, 201, { task: getTaskById(db, taskId) });
        }

        // Task sub-actions: restore, duplicate, subtasks
        const restoreMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/restore$/);
        if (restoreMatch && method === 'POST') {
          const taskId = decodeURIComponent(restoreMatch[1]);
          const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
          if (!existing) return sendJson(res, 404, { error: '任务不存在' });
          db.prepare('UPDATE tasks SET is_deleted = 0, deleted_at = NULL, updated_at = ? WHERE id = ?').run(
            new Date().toISOString(),
            taskId
          );
          return sendJson(res, 200, { task: getTaskById(db, taskId) });
        }

        const dupMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/duplicate$/);
        if (dupMatch && method === 'POST') {
          const taskId = decodeURIComponent(dupMatch[1]);
          const orig = getTaskById(db, taskId);
          if (!orig) return sendJson(res, 404, { error: '任务不存在' });
          const now = new Date().toISOString();
          const newId = uid('task');
          const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM tasks').get();
          db.prepare(`
            INSERT INTO tasks (
              id, title, description, list_id, priority, due_date, due_time,
              repeat_rule, is_completed, completed_at, is_pinned, is_deleted,
              deleted_at, sort_order, focus_minutes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, 0, NULL, ?, 0, ?, ?)
          `).run(
            newId,
            `${orig.title} (副本)`,
            orig.description,
            orig.list_id,
            orig.priority,
            orig.due_date,
            orig.due_time,
            orig.repeat_rule,
            orig.is_pinned ? 1 : 0,
            maxRow.max_order + 1,
            now,
            now
          );
          syncTaskTags(db, newId, orig.tag_ids);
          const insertSub = db.prepare(
            'INSERT INTO subtasks (id, task_id, title, is_completed, sort_order, created_at) VALUES (?, ?, ?, 0, ?, ?)'
          );
          orig.subtasks.forEach((s, idx) => {
            insertSub.run(uid('sub'), newId, s.title, idx + 1, now);
          });
          return sendJson(res, 201, { task: getTaskById(db, newId) });
        }

        const addSubMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/subtasks$/);
        if (addSubMatch && method === 'POST') {
          const taskId = decodeURIComponent(addSubMatch[1]);
          const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
          if (!existing) return sendJson(res, 404, { error: '任务不存在' });
          const body = await readJsonBody(req);
          const title = String(body.title || '').trim();
          if (!title) return sendJson(res, 400, { error: '子任务标题不能为空' });

          const now = new Date().toISOString();
          const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM subtasks WHERE task_id = ?').get(taskId);
          const subId = uid('sub');
          db.prepare(
            'INSERT INTO subtasks (id, task_id, title, is_completed, sort_order, created_at) VALUES (?, ?, ?, 0, ?, ?)'
          ).run(subId, taskId, title, maxRow.max_order + 1, now);
          db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now, taskId);
          return sendJson(res, 201, { task: getTaskById(db, taskId) });
        }

        const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
        if (taskMatch) {
          const taskId = decodeURIComponent(taskMatch[1]);
          const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
          if (!existing) return sendJson(res, 404, { error: '任务不存在' });

          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const now = new Date().toISOString();

            const title = body.title !== undefined ? String(body.title).trim() : existing.title;
            if (!title) return sendJson(res, 400, { error: '任务标题不能为空' });

            const description = body.description !== undefined ? String(body.description) : existing.description;
            const listId = body.list_id !== undefined ? body.list_id : existing.list_id;
            const priority = body.priority !== undefined ? Math.max(0, Math.min(3, Number(body.priority))) : existing.priority;
            let dueDate = body.due_date !== undefined ? body.due_date : existing.due_date;
            const dueTime = body.due_time !== undefined ? body.due_time : existing.due_time;
            const repeatRule = body.repeat_rule !== undefined ? body.repeat_rule : existing.repeat_rule;
            const isPinned = body.is_pinned !== undefined ? (body.is_pinned ? 1 : 0) : existing.is_pinned;
            const sortOrder = body.sort_order !== undefined ? Number(body.sort_order) : existing.sort_order;

            let isCompleted = existing.is_completed;
            let completedAt = existing.completed_at;
            let recurringAdvanced = false;
            let nextDueDate = null;

            if (body.is_completed !== undefined) {
              const targetCompleted = Boolean(body.is_completed);
              if (targetCompleted && !existing.is_completed && repeatRule !== 'none' && !body.forceComplete) {
                nextDueDate = advanceRecurringDate(dueDate, repeatRule);
                dueDate = nextDueDate;
                isCompleted = 0;
                completedAt = null;
                recurringAdvanced = true;
                // Reset subtasks for next cycle if recurring
                db.prepare('UPDATE subtasks SET is_completed = 0 WHERE task_id = ?').run(taskId);
              } else {
                isCompleted = targetCompleted ? 1 : 0;
                completedAt = targetCompleted ? now : null;
              }
            }

            db.prepare(`
              UPDATE tasks SET
                title = ?, description = ?, list_id = ?, priority = ?,
                due_date = ?, due_time = ?, repeat_rule = ?, is_completed = ?,
                completed_at = ?, is_pinned = ?, sort_order = ?, updated_at = ?
              WHERE id = ?
            `).run(
              title,
              description,
              listId,
              priority,
              dueDate,
              dueTime,
              repeatRule,
              isCompleted,
              completedAt,
              isPinned,
              sortOrder,
              now,
              taskId
            );

            if (Array.isArray(body.tag_ids)) {
              syncTaskTags(db, taskId, body.tag_ids);
            }

            return sendJson(res, 200, {
              task: getTaskById(db, taskId),
              recurringAdvanced,
              nextDueDate
            });
          }

          if (method === 'DELETE') {
            const permanent = url.searchParams.get('permanent') === 'true';
            if (permanent || existing.is_deleted) {
              db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId);
              return sendJson(res, 200, { ok: true, permanent: true });
            } else {
              const now = new Date().toISOString();
              db.prepare('UPDATE tasks SET is_deleted = 1, deleted_at = ?, updated_at = ? WHERE id = ?').run(
                now,
                now,
                taskId
              );
              return sendJson(res, 200, { ok: true, permanent: false, task: getTaskById(db, taskId) });
            }
          }
        }

        // Subtasks update/delete
        const subMatch = pathname.match(/^\/api\/subtasks\/([^/]+)$/);
        if (subMatch) {
          const subId = decodeURIComponent(subMatch[1]);
          const existing = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(subId);
          if (!existing) return sendJson(res, 404, { error: '子任务不存在' });

          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const title = body.title !== undefined ? String(body.title).trim() : existing.title;
            if (!title) return sendJson(res, 400, { error: '子任务标题不能为空' });
            const isCompleted = body.is_completed !== undefined ? (body.is_completed ? 1 : 0) : existing.is_completed;
            db.prepare('UPDATE subtasks SET title = ?, is_completed = ? WHERE id = ?').run(title, isCompleted, subId);
            db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), existing.task_id);
            return sendJson(res, 200, { task: getTaskById(db, existing.task_id) });
          }

          if (method === 'DELETE') {
            db.prepare('DELETE FROM subtasks WHERE id = ?').run(subId);
            db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), existing.task_id);
            return sendJson(res, 200, { task: getTaskById(db, existing.task_id) });
          }
        }

        // Empty Trash
        if (method === 'POST' && pathname === '/api/trash/empty') {
          db.prepare('DELETE FROM tasks WHERE is_deleted = 1').run();
          return sendJson(res, 200, { ok: true });
        }

        // Focus sessions
        if (method === 'POST' && pathname === '/api/focus-sessions') {
          const body = await readJsonBody(req);
          const minutes = Math.max(1, Math.min(180, Number(body.duration_minutes || 25)));
          const taskId = body.task_id || null;
          const now = new Date().toISOString();

          db.prepare(
            'INSERT INTO focus_sessions (id, task_id, duration_minutes, completed_at) VALUES (?, ?, ?, ?)'
          ).run(uid('focus'), taskId, minutes, now);

          if (taskId) {
            db.prepare('UPDATE tasks SET focus_minutes = focus_minutes + ?, updated_at = ? WHERE id = ?').run(
              minutes,
              now,
              taskId
            );
          }

          const focusSummary = db.prepare(
            'SELECT COUNT(*) AS sessions, COALESCE(SUM(duration_minutes), 0) AS minutes FROM focus_sessions'
          ).get();

          return sendJson(res, 201, {
            ok: true,
            focusSummary,
            task: taskId ? getTaskById(db, taskId) : null
          });
        }

        // Export / Import Backup
        if (method === 'GET' && pathname === '/api/export') {
          const payload = {
            version: 1,
            exportedAt: new Date().toISOString(),
            lists: db.prepare('SELECT * FROM lists').all(),
            tags: db.prepare('SELECT * FROM tags').all(),
            tasks: db.prepare('SELECT * FROM tasks').all(),
            subtasks: db.prepare('SELECT * FROM subtasks').all(),
            task_tags: db.prepare('SELECT * FROM task_tags').all(),
            focus_sessions: db.prepare('SELECT * FROM focus_sessions').all()
          };
          return sendJson(res, 200, payload);
        }

        if (method === 'POST' && pathname === '/api/import') {
          const body = await readJsonBody(req);
          if (!Array.isArray(body.tasks) || !Array.isArray(body.lists)) {
            return sendJson(res, 400, { error: '备份文件格式无效' });
          }

          db.exec('BEGIN');
          try {
            if (body.mode === 'replace') {
              db.exec('DELETE FROM task_tags; DELETE FROM subtasks; DELETE FROM focus_sessions; DELETE FROM tasks; DELETE FROM tags; DELETE FROM lists;');
            }

            const insList = db.prepare(
              'INSERT OR REPLACE INTO lists (id, name, color, icon, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
            );
            for (const l of body.lists) {
              insList.run(l.id, l.name, l.color || '#4772FA', l.icon || 'list', l.sort_order || 0, l.created_at || new Date().toISOString());
            }

            const insTag = db.prepare(
              'INSERT OR REPLACE INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)'
            );
            for (const tg of (body.tags || [])) {
              insTag.run(tg.id, tg.name, tg.color || '#6366F1', tg.created_at || new Date().toISOString());
            }

            const insTask = db.prepare(`
              INSERT OR REPLACE INTO tasks (
                id, title, description, list_id, priority, due_date, due_time,
                repeat_rule, is_completed, completed_at, is_pinned, is_deleted,
                deleted_at, sort_order, focus_minutes, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const t of body.tasks) {
              insTask.run(
                t.id,
                t.title,
                t.description || '',
                t.list_id || null,
                t.priority || 0,
                t.due_date || null,
                t.due_time || null,
                t.repeat_rule || 'none',
                t.is_completed ? 1 : 0,
                t.completed_at || null,
                t.is_pinned ? 1 : 0,
                t.is_deleted ? 1 : 0,
                t.deleted_at || null,
                t.sort_order || 0,
                t.focus_minutes || 0,
                t.created_at || new Date().toISOString(),
                t.updated_at || new Date().toISOString()
              );
            }

            const insSub = db.prepare(
              'INSERT OR REPLACE INTO subtasks (id, task_id, title, is_completed, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)'
            );
            for (const s of (body.subtasks || [])) {
              insSub.run(s.id, s.task_id, s.title, s.is_completed ? 1 : 0, s.sort_order || 0, s.created_at || new Date().toISOString());
            }

            const insTT = db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)');
            for (const tt of (body.task_tags || [])) {
              insTT.run(tt.task_id, tt.tag_id);
            }

            const insFocus = db.prepare(
              'INSERT OR REPLACE INTO focus_sessions (id, task_id, duration_minutes, completed_at) VALUES (?, ?, ?, ?)'
            );
            for (const fsItem of (body.focus_sessions || [])) {
              insFocus.run(fsItem.id, fsItem.task_id || null, fsItem.duration_minutes || 25, fsItem.completed_at || new Date().toISOString());
            }

            db.exec('COMMIT');
            return sendJson(res, 200, getBootstrapPayload(db));
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
        }

        return sendJson(res, 404, { error: 'API route not found' });
      }

      // Static file serving
      let reqPath = pathname === '/' ? '/index.html' : pathname;
      reqPath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(PUBLIC_DIR, reqPath);
      if (!filePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
      } else {
        // Fallback to index.html
        const indexPath = path.join(PUBLIC_DIR, 'index.html');
        if (fs.existsSync(indexPath)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          fs.createReadStream(indexPath).pipe(res);
        } else {
          res.writeHead(404);
          res.end('Not Found');
        }
      }
    } catch (err) {
      console.error('[Server Error]', err);
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  });

  server.db = db;
  server.closeAll = () => {
    server.close();
    db.close();
  };

  return server;
}

if (require.main === module) {
  const server = createServer();
  server.listen(DEFAULT_PORT, '127.0.0.1', () => {
    console.log(`TickFlow 本地待办工具已启动: http://127.0.0.1:${DEFAULT_PORT}`);
    console.log(`数据存储路径: ${path.join(__dirname, 'data', 'tickflow.db')}`);
  });
}

module.exports = {
  createServer,
  advanceRecurringDate,
  formatLocalDate,
  addDays
};
