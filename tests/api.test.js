const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { createServer, advanceRecurringDate, formatLocalDate } = require('../server');
const { parseQuickAdd } = require('../public/js/parser');

async function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tickflow-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const server = createServer({ dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    cleanup: () => {
      server.closeAll();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

async function apiJson(baseUrl, pathname, options = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('QuickAddParser parses Chinese dates, time, priority, tags, list, and repeat', () => {
  const baseDate = new Date(2026, 11, 28, 10, 0, 0); // 2026-12-28 (Monday)
  const lists = [
    { id: 'list_work', name: '工作项目' },
    { id: 'list_personal', name: '个人生活' }
  ];

  const parsed = parseQuickAdd('明天下午3点半 提交季度总结 !高 #重要 #汇报 ~工作项目', {
    now: baseDate,
    lists
  });

  assert.equal(parsed.title, '提交季度总结');
  assert.equal(parsed.due_date, '2026-12-29');
  assert.equal(parsed.due_time, '15:30');
  assert.equal(parsed.priority, 3);
  assert.deepEqual(parsed.tag_names, ['重要', '汇报']);
  assert.equal(parsed.list_id, 'list_work');

  const recurring = parseQuickAdd('工作日 早上9点 团队晨会 !中', {
    now: baseDate,
    lists
  });
  assert.equal(recurring.title, '团队晨会');
  assert.equal(recurring.repeat_rule, 'weekdays');
  assert.equal(recurring.due_date, '2026-12-28');
  assert.equal(recurring.due_time, '09:00');
  assert.equal(recurring.priority, 2);
});

test('advanceRecurringDate skips weekends for weekdays rule', () => {
  // 2027-01-01 is Friday
  assert.equal(advanceRecurringDate('2027-01-01', 'weekdays'), '2027-01-04');
  assert.equal(advanceRecurringDate('2027-01-01', 'daily'), '2027-01-02');
  assert.equal(advanceRecurringDate('2027-01-01', 'weekly'), '2027-01-08');
  assert.equal(advanceRecurringDate('2027-01-31', 'monthly'), '2027-02-28');
});

test('API full lifecycle: bootstrap, lists, tasks, subtasks, recurring, trash, focus, backup', async () => {
  const { baseUrl, cleanup } = await startTestServer();
  try {
    // 1. Bootstrap returns seeded lists, tags, tasks
    const boot = await apiJson(baseUrl, '/api/bootstrap');
    assert.equal(boot.status, 200);
    assert.ok(boot.data.lists.length >= 3);
    assert.ok(boot.data.tasks.length >= 5);

    // 2. Create custom list
    const listRes = await apiJson(baseUrl, '/api/lists', {
      method: 'POST',
      body: JSON.stringify({ name: '研发冲刺', color: '#4772FA' })
    });
    assert.equal(listRes.status, 201);
    const listId = listRes.data.list.id;

    // 3. Create task with tags & subtasks
    const createRes = await apiJson(baseUrl, '/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title: '上线测试版本',
        list_id: listId,
        priority: 3,
        due_date: formatLocalDate(new Date()),
        due_time: '18:00',
        repeat_rule: 'daily',
        tag_names: ['发布', '关键路径'],
        subtasks: ['运行单测', '回归冒烟']
      })
    });
    assert.equal(createRes.status, 201);
    const task = createRes.data.task;
    assert.equal(task.title, '上线测试版本');
    assert.equal(task.subtasks.length, 2);
    assert.equal(task.tag_ids.length, 2);

    // 4. Complete subtask
    const subRes = await apiJson(baseUrl, `/api/subtasks/${task.subtasks[0].id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_completed: true })
    });
    assert.equal(subRes.status, 200);
    assert.equal(subRes.data.task.subtasks[0].is_completed, true);

    // 5. Complete recurring task -> advances date & resets subtasks
    const completeRecRes = await apiJson(baseUrl, `/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_completed: true })
    });
    assert.equal(completeRecRes.status, 200);
    assert.equal(completeRecRes.data.recurringAdvanced, true);
    assert.equal(completeRecRes.data.task.is_completed, false);
    assert.equal(completeRecRes.data.task.subtasks[0].is_completed, false);

    // 6. Focus session increments task focus_minutes
    const focusRes = await apiJson(baseUrl, '/api/focus-sessions', {
      method: 'POST',
      body: JSON.stringify({ task_id: task.id, duration_minutes: 25 })
    });
    assert.equal(focusRes.status, 201);
    assert.equal(focusRes.data.task.focus_minutes, 25);

    // 7. Soft delete -> restore -> soft delete -> empty trash
    const delRes = await apiJson(baseUrl, `/api/tasks/${task.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.task.is_deleted, true);

    const restoreRes = await apiJson(baseUrl, `/api/tasks/${task.id}/restore`, { method: 'POST' });
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.data.task.is_deleted, false);

    await apiJson(baseUrl, `/api/tasks/${task.id}`, { method: 'DELETE' });
    const emptyRes = await apiJson(baseUrl, '/api/trash/empty', { method: 'POST' });
    assert.equal(emptyRes.status, 200);

    // 8. Export & Import round-trip
    const expRes = await apiJson(baseUrl, '/api/export');
    assert.equal(expRes.status, 200);
    assert.ok(Array.isArray(expRes.data.tasks));

    const impRes = await apiJson(baseUrl, '/api/import', {
      method: 'POST',
      body: JSON.stringify({ ...expRes.data, mode: 'replace' })
    });
    assert.equal(impRes.status, 200);
    assert.ok(impRes.data.lists.some((l) => l.id === listId));
  } finally {
    cleanup();
  }
});
