const Api = (() => {
  async function request(url, options = {}) {
    const wailsApp = window.go && window.go.main && window.go.main.App;
    if (wailsApp && typeof wailsApp.HandleApi === 'function') {
      const method = (options.method || 'GET').toUpperCase();
      const bodyJson = options.body
        ? (typeof options.body === 'string' ? options.body : JSON.stringify(options.body))
        : '';
      const res = await wailsApp.HandleApi(method, url, bodyJson);
      if (!res || !res.ok) {
        throw new Error((res && res.error) || '本地调用失败');
      }
      return res.data;
    }

    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  return {
    bootstrap: () => request('/api/bootstrap'),
    createList: (payload) => request('/api/lists', { method: 'POST', body: JSON.stringify(payload) }),
    updateList: (id, payload) => request(`/api/lists/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    deleteList: (id) => request(`/api/lists/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    createTag: (payload) => request('/api/tags', { method: 'POST', body: JSON.stringify(payload) }),
    updateTag: (id, payload) => request(`/api/tags/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    deleteTag: (id) => request(`/api/tags/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    createTask: (payload) => request('/api/tasks', { method: 'POST', body: JSON.stringify(payload) }),
    updateTask: (id, payload) => request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    deleteTask: (id, permanent = false) =>
      request(`/api/tasks/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, { method: 'DELETE' }),
    restoreTask: (id) => request(`/api/tasks/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
    duplicateTask: (id) => request(`/api/tasks/${encodeURIComponent(id)}/duplicate`, { method: 'POST' }),
    emptyTrash: () => request('/api/trash/empty', { method: 'POST' }),
    addSubtask: (taskId, title) =>
      request(`/api/tasks/${encodeURIComponent(taskId)}/subtasks`, { method: 'POST', body: JSON.stringify({ title }) }),
    updateSubtask: (subId, payload) =>
      request(`/api/subtasks/${encodeURIComponent(subId)}`, { method: 'PATCH', body: JSON.stringify(payload) }),
    deleteSubtask: (subId) =>
      request(`/api/subtasks/${encodeURIComponent(subId)}`, { method: 'DELETE' }),
    recordFocusSession: (payload) =>
      request('/api/focus-sessions', { method: 'POST', body: JSON.stringify(payload) }),
    exportData: () => request('/api/export'),
    importData: (payload) => request('/api/import', { method: 'POST', body: JSON.stringify(payload) })
  };
})();
