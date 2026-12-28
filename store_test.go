package main

import (
	"encoding/json"
	"path/filepath"
	"testing"
)

func TestAdvanceRecurringDate(t *testing.T) {
	// 2027-01-01 is Friday
	d := "2027-01-01"
	if got := *AdvanceRecurringDate(&d, "weekdays"); got != "2027-01-04" {
		t.Fatalf("weekdays expected 2027-01-04, got %s", got)
	}
	if got := *AdvanceRecurringDate(&d, "daily"); got != "2027-01-02" {
		t.Fatalf("daily expected 2027-01-02, got %s", got)
	}
	if got := *AdvanceRecurringDate(&d, "weekly"); got != "2027-01-08" {
		t.Fatalf("weekly expected 2027-01-08, got %s", got)
	}
	jan31 := "2027-01-31"
	if got := *AdvanceRecurringDate(&jan31, "monthly"); got != "2027-02-28" {
		t.Fatalf("monthly expected 2027-02-28, got %s", got)
	}
}

func TestTaskStoreLifecycle(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "tickflow-test.json")
	store := NewTaskStore(dbPath)

	bootRaw, err := store.HandleRequest("GET", "/api/bootstrap", "")
	if err != nil {
		t.Fatalf("bootstrap failed: %v", err)
	}
	bootMap := bootRaw.(map[string]any)
	tasks := bootMap["tasks"].([]TaskItem)
	if len(tasks) < 5 {
		t.Fatalf("expected seeded tasks >= 5, got %d", len(tasks))
	}

	// Create custom list
	listRes, err := store.HandleRequest("POST", "/api/lists", `{"name":"跨平台研发","color":"#4772FA"}`)
	if err != nil {
		t.Fatalf("create list failed: %v", err)
	}
	listID := listRes.(map[string]any)["list"].(TodoListItem).ID

	// Create recurring task with tags and subtasks
	createPayload, _ := json.Marshal(map[string]any{
		"title":       "验证 Wails 构建",
		"list_id":     listID,
		"priority":    3,
		"due_date":    "2026-12-28",
		"repeat_rule": "daily",
		"tag_names":   []string{"跨平台", "发布"},
		"subtasks":    []string{"Windows 构建", "Linux/macOS 验证"},
	})
	createRes, err := store.HandleRequest("POST", "/api/tasks", string(createPayload))
	if err != nil {
		t.Fatalf("create task failed: %v", err)
	}
	task := createRes.(map[string]any)["task"].(TaskItem)
	if len(task.Subtasks) != 2 || len(task.TagIDs) != 2 {
		t.Fatalf("unexpected subtasks/tags count: %d / %d", len(task.Subtasks), len(task.TagIDs))
	}

	// Complete subtask
	subRes, err := store.HandleRequest("PATCH", "/api/subtasks/"+task.Subtasks[0].ID, `{"is_completed":true}`)
	if err != nil {
		t.Fatalf("update subtask failed: %v", err)
	}
	if !subRes.(map[string]any)["task"].(TaskItem).Subtasks[0].IsCompleted {
		t.Fatalf("expected subtask completed")
	}

	// Complete recurring task -> advances date and resets subtasks
	updRes, err := store.HandleRequest("PATCH", "/api/tasks/"+task.ID, `{"is_completed":true}`)
	if err != nil {
		t.Fatalf("complete recurring task failed: %v", err)
	}
	updMap := updRes.(map[string]any)
	if !updMap["recurringAdvanced"].(bool) {
		t.Fatalf("expected recurringAdvanced=true")
	}
	if *updMap["nextDueDate"].(*string) != "2026-12-29" {
		t.Fatalf("expected nextDueDate=2026-12-29, got %v", *updMap["nextDueDate"].(*string))
	}
	if updMap["task"].(TaskItem).Subtasks[0].IsCompleted {
		t.Fatalf("expected subtasks reset after recurring advance")
	}

	// Focus session
	focusRes, err := store.HandleRequest("POST", "/api/focus-sessions", `{"task_id":"`+task.ID+`","duration_minutes":25}`)
	if err != nil {
		t.Fatalf("focus session failed: %v", err)
	}
	if focusRes.(map[string]any)["task"].(*TaskItem).FocusMinutes != 25 {
		t.Fatalf("expected focus_minutes=25")
	}

	// Soft delete -> restore -> permanent delete
	if _, err := store.HandleRequest("DELETE", "/api/tasks/"+task.ID, ""); err != nil {
		t.Fatalf("soft delete failed: %v", err)
	}
	if _, err := store.HandleRequest("POST", "/api/tasks/"+task.ID+"/restore", ""); err != nil {
		t.Fatalf("restore failed: %v", err)
	}
	if _, err := store.HandleRequest("DELETE", "/api/tasks/"+task.ID+"?permanent=true", ""); err != nil {
		t.Fatalf("permanent delete failed: %v", err)
	}

	// Export & Import round-trip
	expRes, err := store.HandleRequest("GET", "/api/export", "")
	if err != nil {
		t.Fatalf("export failed: %v", err)
	}
	expMap := expRes.(map[string]any)
	expMap["mode"] = "replace"
	expBytes, _ := json.Marshal(expMap)
	if _, err := store.HandleRequest("POST", "/api/import", string(expBytes)); err != nil {
		t.Fatalf("import failed: %v", err)
	}

	// Reload from disk to verify persistence
	reloaded := NewTaskStore(dbPath)
	reBoot, _ := reloaded.HandleRequest("GET", "/api/bootstrap", "")
	reLists := reBoot.(map[string]any)["lists"].([]TodoListItem)
	foundList := false
	for _, l := range reLists {
		if l.ID == listID {
			foundList = true
			break
		}
	}
	if !foundList {
		t.Fatalf("expected persisted list %s after reload", listID)
	}
}
