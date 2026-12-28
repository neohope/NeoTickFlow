package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

type TodoListItem struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	Icon      string `json:"icon"`
	SortOrder int    `json:"sort_order"`
	CreatedAt string `json:"created_at"`
}

type TagItem struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	CreatedAt string `json:"created_at"`
}

type SubtaskItem struct {
	ID          string `json:"id"`
	TaskID      string `json:"task_id"`
	Title       string `json:"title"`
	IsCompleted bool   `json:"is_completed"`
	SortOrder   int    `json:"sort_order"`
	CreatedAt   string `json:"created_at"`
}

type TaskItem struct {
	ID           string        `json:"id"`
	Title        string        `json:"title"`
	Description  string        `json:"description"`
	ListID       *string       `json:"list_id"`
	Priority     int           `json:"priority"`
	DueDate      *string       `json:"due_date"`
	DueTime      *string       `json:"due_time"`
	RepeatRule   string        `json:"repeat_rule"`
	IsCompleted  bool          `json:"is_completed"`
	CompletedAt  *string       `json:"completed_at"`
	IsPinned     bool          `json:"is_pinned"`
	IsDeleted    bool          `json:"is_deleted"`
	DeletedAt    *string       `json:"deleted_at"`
	SortOrder    int           `json:"sort_order"`
	FocusMinutes int           `json:"focus_minutes"`
	CreatedAt    string        `json:"created_at"`
	UpdatedAt    string        `json:"updated_at"`
	Subtasks     []SubtaskItem `json:"subtasks"`
	TagIDs       []string      `json:"tag_ids"`
}

type FocusSessionItem struct {
	ID              string  `json:"id"`
	TaskID          *string `json:"task_id"`
	DurationMinutes int     `json:"duration_minutes"`
	CompletedAt     string  `json:"completed_at"`
}

type FocusSummary struct {
	Sessions int `json:"sessions"`
	Minutes  int `json:"minutes"`
}

type TickFlowDatabase struct {
	Version       int                `json:"version"`
	Lists         []TodoListItem     `json:"lists"`
	Tags          []TagItem          `json:"tags"`
	Tasks         []TaskItem         `json:"tasks"`
	FocusSessions []FocusSessionItem `json:"focus_sessions"`
}

type TaskStore struct {
	mu       sync.Mutex
	dataPath string
	db       TickFlowDatabase
}

func NewTaskStore(customDataPath string) *TaskStore {
	path := customDataPath
	if path == "" {
		path = resolveDataPath()
	}
	s := &TaskStore{dataPath: path}
	s.db = s.loadOrSeed()
	return s
}

func (s *TaskStore) DataPath() string {
	return s.dataPath
}

func resolveDataPath() string {
	if exe, err := os.Executable(); err == nil {
		portableDir := filepath.Join(filepath.Dir(exe), "data")
		if err := os.MkdirAll(portableDir, 0o755); err == nil {
			probe := filepath.Join(portableDir, ".write_test")
			if err := os.WriteFile(probe, []byte("ok"), 0o644); err == nil {
				_ = os.Remove(probe)
				return filepath.Join(portableDir, "tickflow-data.json")
			}
		}
	}

	cfgDir, err := os.UserConfigDir()
	if err != nil || cfgDir == "" {
		cfgDir = os.TempDir()
	}
	appDir := filepath.Join(cfgDir, "TickFlow")
	_ = os.MkdirAll(appDir, 0o755)
	return filepath.Join(appDir, "tickflow-data.json")
}

func uid(prefix string) string {
	return fmt.Sprintf("%s_%s", prefix, strings.ReplaceAll(uuid.NewString(), "-", "")[:8])
}

func nowISO() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}

func todayStr() string {
	return time.Now().Format("2006-01-02")
}

func strPtr(v string) *string {
	return &v
}

func emptyToNil(v *string) *string {
	if v == nil || strings.TrimSpace(*v) == "" {
		return nil
	}
	s := *v
	return &s
}

func (s *TaskStore) loadOrSeed() TickFlowDatabase {
	if raw, err := os.ReadFile(s.dataPath); err == nil {
		var loaded TickFlowDatabase
		if err := json.Unmarshal(raw, &loaded); err == nil {
			normalizeDB(&loaded)
			return loaded
		}
	}
	seeded := createSeedDatabase()
	normalizeDB(&seeded)
	_ = s.saveInternal(seeded)
	return seeded
}

func normalizeDB(db *TickFlowDatabase) {
	if db.Version == 0 {
		db.Version = 1
	}
	if db.Lists == nil {
		db.Lists = []TodoListItem{}
	}
	if db.Tags == nil {
		db.Tags = []TagItem{}
	}
	if db.Tasks == nil {
		db.Tasks = []TaskItem{}
	}
	for i := range db.Tasks {
		if db.Tasks[i].Subtasks == nil {
			db.Tasks[i].Subtasks = []SubtaskItem{}
		}
		if db.Tasks[i].TagIDs == nil {
			db.Tasks[i].TagIDs = []string{}
		}
		if db.Tasks[i].RepeatRule == "" {
			db.Tasks[i].RepeatRule = "none"
		}
	}
	if db.FocusSessions == nil {
		db.FocusSessions = []FocusSessionItem{}
	}
}

func (s *TaskStore) saveInternal(db TickFlowDatabase) error {
	dir := filepath.Dir(s.dataPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(db, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.dataPath + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.dataPath)
}

func createSeedDatabase() TickFlowDatabase {
	now := nowISO()
	nowDate := time.Now()
	fmtDate := func(offsetDays int) string {
		return nowDate.AddDate(0, 0, offsetDays).Format("2006-01-02")
	}

	return TickFlowDatabase{
		Version: 1,
		Lists: []TodoListItem{
			{ID: "list_work", Name: "工作项目", Color: "#4772FA", Icon: "briefcase", SortOrder: 1, CreatedAt: now},
			{ID: "list_personal", Name: "个人生活", Color: "#10B981", Icon: "home", SortOrder: 2, CreatedAt: now},
			{ID: "list_study", Name: "学习成长", Color: "#F59E0B", Icon: "book", SortOrder: 3, CreatedAt: now},
		},
		Tags: []TagItem{
			{ID: "tag_urgent", Name: "重要", Color: "#EF4444", CreatedAt: now},
			{ID: "tag_deep", Name: "深度工作", Color: "#6366F1", CreatedAt: now},
			{ID: "tag_quick", Name: "2分钟搞定", Color: "#10B981", CreatedAt: now},
		},
		Tasks: []TaskItem{
			{
				ID:           "task_1",
				Title:        "完成季度产品路线图评审文档",
				Description:  "整理Q1关键里程碑、资源评估与风险预案，会前发给相关负责人预阅。",
				ListID:       strPtr("list_work"),
				Priority:     3,
				DueDate:      strPtr(fmtDate(0)),
				DueTime:      strPtr("15:00"),
				RepeatRule:   "none",
				IsPinned:     true,
				SortOrder:    1,
				FocusMinutes: 25,
				CreatedAt:    now,
				UpdatedAt:    now,
				TagIDs:       []string{"tag_urgent", "tag_deep"},
				Subtasks: []SubtaskItem{
					{ID: "sub_1", TaskID: "task_1", Title: "汇总各端需求优先级", IsCompleted: true, SortOrder: 1, CreatedAt: now},
					{ID: "sub_2", TaskID: "task_1", Title: "补充开发工时与排期表", IsCompleted: false, SortOrder: 2, CreatedAt: now},
					{ID: "sub_3", TaskID: "task_1", Title: "发送会议邀请与评审链接", IsCompleted: false, SortOrder: 3, CreatedAt: now},
				},
			},
			{
				ID:          "task_2",
				Title:       "每日站会与团队同步",
				Description: "同步昨日进展、今日计划与阻塞问题。",
				ListID:      strPtr("list_work"),
				Priority:    2,
				DueDate:     strPtr(fmtDate(0)),
				DueTime:     strPtr("10:00"),
				RepeatRule:  "weekdays",
				SortOrder:   2,
				CreatedAt:   now,
				UpdatedAt:   now,
				Subtasks:    []SubtaskItem{},
				TagIDs:      []string{},
			},
			{
				ID:          "task_3",
				Title:       "整理书桌与电子发票归档",
				Description: "将本月的报销单据扫描归档到财务文件夹。",
				ListID:      strPtr("list_personal"),
				Priority:    1,
				DueDate:     strPtr(fmtDate(-1)),
				RepeatRule:  "none",
				SortOrder:   3,
				CreatedAt:   now,
				UpdatedAt:   now,
				Subtasks:    []SubtaskItem{},
				TagIDs:      []string{},
			},
			{
				ID:          "task_4",
				Title:       "阅读《设计心理学》第4章并写笔记",
				Description: "重点记录示能（Affordance）与反馈机制在任务管理界面中的应用。",
				ListID:      strPtr("list_study"),
				Priority:    2,
				DueDate:     strPtr(fmtDate(1)),
				DueTime:     strPtr("20:30"),
				RepeatRule:  "none",
				SortOrder:   4,
				CreatedAt:   now,
				UpdatedAt:   now,
				Subtasks:    []SubtaskItem{},
				TagIDs:      []string{"tag_deep"},
			},
			{
				ID:         "task_5",
				Title:      "预约周末牙科例行检查",
				Priority:   1,
				DueDate:    strPtr(fmtDate(3)),
				RepeatRule: "none",
				SortOrder:  5,
				CreatedAt:  now,
				UpdatedAt:  now,
				Subtasks:   []SubtaskItem{},
				TagIDs:     []string{"tag_quick"},
			},
			{
				ID:          "task_6",
				Title:       "试用快捷键 Ctrl+K 搜索与快速添加语法",
				Description: "在顶部输入框试试输入：明天下午3点 完成周报 !高 #重要 ~工作项目",
				Priority:    0,
				RepeatRule:  "none",
				SortOrder:   6,
				CreatedAt:   now,
				UpdatedAt:   now,
				Subtasks:    []SubtaskItem{},
				TagIDs:      []string{},
			},
		},
		FocusSessions: []FocusSessionItem{},
	}
}

func AdvanceRecurringDate(currentDueDate *string, repeatRule string) *string {
	base := time.Now()
	base = time.Date(base.Year(), base.Month(), base.Day(), 0, 0, 0, 0, time.Local)
	if currentDueDate != nil && strings.TrimSpace(*currentDueDate) != "" {
		if parsed, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(*currentDueDate), time.Local); err == nil {
			if parsed.After(base) || parsed.Equal(base) {
				base = parsed
			} else {
				base = parsed
			}
		}
	}

	var next time.Time
	switch repeatRule {
	case "daily":
		next = base.AddDate(0, 0, 1)
	case "weekdays":
		next = base
		for {
			next = next.AddDate(0, 0, 1)
			wd := next.Weekday()
			if wd != time.Saturday && wd != time.Sunday {
				break
			}
		}
	case "weekly":
		next = base.AddDate(0, 0, 7)
	case "monthly":
		y, m, d := base.Date()
		nextMonthFirst := time.Date(y, m+1, 1, 0, 0, 0, 0, base.Location())
		lastDay := nextMonthFirst.AddDate(0, 1, -1).Day()
		if d > lastDay {
			d = lastDay
		}
		next = time.Date(nextMonthFirst.Year(), nextMonthFirst.Month(), d, 0, 0, 0, 0, base.Location())
	default:
		return currentDueDate
	}
	res := next.Format("2006-01-02")
	return &res
}

func (s *TaskStore) HandleRequest(method, rawPath, bodyJSON string) (any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	parsedURL, err := url.Parse(rawPath)
	if err != nil {
		return nil, err
	}
	pathname := parsedURL.Path
	query := parsedURL.Query()
	method = strings.ToUpper(strings.TrimSpace(method))

	var bodyMap map[string]json.RawMessage
	if strings.TrimSpace(bodyJSON) != "" {
		if err := json.Unmarshal([]byte(bodyJSON), &bodyMap); err != nil {
			return nil, errors.New("无效的 JSON 请求体")
		}
	}

	if method == "GET" && pathname == "/api/bootstrap" {
		return s.buildBootstrapPayload(), nil
	}

	// Lists
	if method == "GET" && pathname == "/api/lists" {
		return map[string]any{"lists": s.orderedLists()}, nil
	}

	if method == "POST" && pathname == "/api/lists" {
		name := strings.TrimSpace(getRawString(bodyMap, "name"))
		if name == "" {
			return nil, errors.New("清单名称不能为空")
		}
		maxOrder := 0
		for _, l := range s.db.Lists {
			if l.SortOrder > maxOrder {
				maxOrder = l.SortOrder
			}
		}
		color := getRawString(bodyMap, "color")
		if color == "" {
			color = "#4772FA"
		}
		icon := getRawString(bodyMap, "icon")
		if icon == "" {
			icon = "list"
		}
		list := TodoListItem{
			ID:        uid("list"),
			Name:      name,
			Color:     color,
			Icon:      icon,
			SortOrder: maxOrder + 1,
			CreatedAt: nowISO(),
		}
		s.db.Lists = append(s.db.Lists, list)
		if err := s.saveInternal(s.db); err != nil {
			return nil, err
		}
		return map[string]any{"list": list}, nil
	}

	if strings.HasPrefix(pathname, "/api/lists/") {
		listID, _ := url.PathUnescape(strings.TrimPrefix(pathname, "/api/lists/"))
		idx := -1
		for i := range s.db.Lists {
			if s.db.Lists[i].ID == listID {
				idx = i
				break
			}
		}
		if idx < 0 {
			return nil, errors.New("清单不存在")
		}
		if method == "PATCH" {
			if v, ok := getRawStringPtr(bodyMap, "name"); ok {
				trimmed := ""
				if v != nil {
					trimmed = strings.TrimSpace(*v)
				}
				if trimmed == "" {
					return nil, errors.New("清单名称不能为空")
				}
				s.db.Lists[idx].Name = trimmed
			}
			if v, ok := getRawStringPtr(bodyMap, "color"); ok && v != nil {
				s.db.Lists[idx].Color = *v
			}
			if v, ok := getRawStringPtr(bodyMap, "icon"); ok && v != nil {
				s.db.Lists[idx].Icon = *v
			}
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"list": s.db.Lists[idx]}, nil
		}
		if method == "DELETE" {
			for i := range s.db.Tasks {
				if s.db.Tasks[i].ListID != nil && *s.db.Tasks[i].ListID == listID {
					s.db.Tasks[i].ListID = nil
				}
			}
			s.db.Lists = append(s.db.Lists[:idx], s.db.Lists[idx+1:]...)
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"ok": true}, nil
		}
	}

	// Tags
	if method == "GET" && pathname == "/api/tags" {
		return map[string]any{"tags": s.db.Tags}, nil
	}

	if method == "POST" && pathname == "/api/tags" {
		name := strings.TrimPrefix(strings.TrimSpace(getRawString(bodyMap, "name")), "#")
		if name == "" {
			return nil, errors.New("标签名称不能为空")
		}
		for _, tg := range s.db.Tags {
			if strings.EqualFold(tg.Name, name) {
				return map[string]any{"tag": tg}, nil
			}
		}
		color := getRawString(bodyMap, "color")
		if color == "" {
			color = "#6366F1"
		}
		tag := TagItem{
			ID:        uid("tag"),
			Name:      name,
			Color:     color,
			CreatedAt: nowISO(),
		}
		s.db.Tags = append(s.db.Tags, tag)
		if err := s.saveInternal(s.db); err != nil {
			return nil, err
		}
		return map[string]any{"tag": tag}, nil
	}

	if strings.HasPrefix(pathname, "/api/tags/") {
		tagID, _ := url.PathUnescape(strings.TrimPrefix(pathname, "/api/tags/"))
		idx := -1
		for i := range s.db.Tags {
			if s.db.Tags[i].ID == tagID {
				idx = i
				break
			}
		}
		if idx < 0 {
			return nil, errors.New("标签不存在")
		}
		if method == "PATCH" {
			if v, ok := getRawStringPtr(bodyMap, "name"); ok {
				trimmed := ""
				if v != nil {
					trimmed = strings.TrimPrefix(strings.TrimSpace(*v), "#")
				}
				if trimmed == "" {
					return nil, errors.New("标签名称不能为空")
				}
				s.db.Tags[idx].Name = trimmed
			}
			if v, ok := getRawStringPtr(bodyMap, "color"); ok && v != nil {
				s.db.Tags[idx].Color = *v
			}
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"tag": s.db.Tags[idx]}, nil
		}
		if method == "DELETE" {
			for i := range s.db.Tasks {
				filtered := make([]string, 0, len(s.db.Tasks[i].TagIDs))
				for _, id := range s.db.Tasks[i].TagIDs {
					if id != tagID {
						filtered = append(filtered, id)
					}
				}
				s.db.Tasks[i].TagIDs = filtered
			}
			s.db.Tags = append(s.db.Tags[:idx], s.db.Tags[idx+1:]...)
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"ok": true}, nil
		}
	}

	// Empty trash
	if method == "POST" && pathname == "/api/trash/empty" {
		kept := make([]TaskItem, 0, len(s.db.Tasks))
		for _, t := range s.db.Tasks {
			if !t.IsDeleted {
				kept = append(kept, t)
			}
		}
		s.db.Tasks = kept
		if err := s.saveInternal(s.db); err != nil {
			return nil, err
		}
		return map[string]any{"ok": true}, nil
	}

	// Focus sessions
	if method == "POST" && pathname == "/api/focus-sessions" {
		minutes := 25
		if v, ok := getRawInt(bodyMap, "duration_minutes"); ok {
			minutes = v
		}
		if minutes < 1 {
			minutes = 1
		}
		if minutes > 180 {
			minutes = 180
		}
		taskIDPtr, _ := getRawStringPtr(bodyMap, "task_id")
		taskIDPtr = emptyToNil(taskIDPtr)
		now := nowISO()

		s.db.FocusSessions = append(s.db.FocusSessions, FocusSessionItem{
			ID:              uid("focus"),
			TaskID:          taskIDPtr,
			DurationMinutes: minutes,
			CompletedAt:     now,
		})

		var updatedTask *TaskItem
		if taskIDPtr != nil {
			for i := range s.db.Tasks {
				if s.db.Tasks[i].ID == *taskIDPtr {
					s.db.Tasks[i].FocusMinutes += minutes
					s.db.Tasks[i].UpdatedAt = now
					copyTask := s.db.Tasks[i]
					updatedTask = &copyTask
					break
				}
			}
		}

		if err := s.saveInternal(s.db); err != nil {
			return nil, err
		}
		return map[string]any{
			"ok":           true,
			"focusSummary": s.computeFocusSummary(),
			"task":         updatedTask,
		}, nil
	}

	// Export / Import
	if method == "GET" && pathname == "/api/export" {
		return map[string]any{
			"version":        1,
			"exportedAt":     nowISO(),
			"lists":          s.db.Lists,
			"tags":           s.db.Tags,
			"tasks":          s.db.Tasks,
			"focus_sessions": s.db.FocusSessions,
		}, nil
	}

	if method == "POST" && pathname == "/api/import" {
		return s.handleImport(bodyMap)
	}

	// Tasks list / create
	if method == "GET" && pathname == "/api/tasks" {
		return map[string]any{"tasks": s.orderedTasks()}, nil
	}

	if method == "POST" && pathname == "/api/tasks" {
		return s.handleCreateTask(bodyMap)
	}

	// Subtasks PATCH / DELETE
	if strings.HasPrefix(pathname, "/api/subtasks/") {
		subID, _ := url.PathUnescape(strings.TrimPrefix(pathname, "/api/subtasks/"))
		for i := range s.db.Tasks {
			for j := range s.db.Tasks[i].Subtasks {
				if s.db.Tasks[i].Subtasks[j].ID == subID {
					if method == "PATCH" {
						if v, ok := getRawStringPtr(bodyMap, "title"); ok {
							trimmed := ""
							if v != nil {
								trimmed = strings.TrimSpace(*v)
							}
							if trimmed == "" {
								return nil, errors.New("子任务标题不能为空")
							}
							s.db.Tasks[i].Subtasks[j].Title = trimmed
						}
						if v, ok := getRawBool(bodyMap, "is_completed"); ok {
							s.db.Tasks[i].Subtasks[j].IsCompleted = v
						}
						s.db.Tasks[i].UpdatedAt = nowISO()
						if err := s.saveInternal(s.db); err != nil {
							return nil, err
						}
						return map[string]any{"task": s.db.Tasks[i]}, nil
					}
					if method == "DELETE" {
						s.db.Tasks[i].Subtasks = append(s.db.Tasks[i].Subtasks[:j], s.db.Tasks[i].Subtasks[j+1:]...)
						s.db.Tasks[i].UpdatedAt = nowISO()
						if err := s.saveInternal(s.db); err != nil {
							return nil, err
						}
						return map[string]any{"task": s.db.Tasks[i]}, nil
					}
				}
			}
		}
		return nil, errors.New("子任务不存在")
	}

	// Task item routes
	if strings.HasPrefix(pathname, "/api/tasks/") {
		rest := strings.TrimPrefix(pathname, "/api/tasks/")

		if strings.HasSuffix(rest, "/restore") && method == "POST" {
			taskID, _ := url.PathUnescape(strings.TrimSuffix(rest, "/restore"))
			idx := s.findTaskIndex(taskID)
			if idx < 0 {
				return nil, errors.New("任务不存在")
			}
			s.db.Tasks[idx].IsDeleted = false
			s.db.Tasks[idx].DeletedAt = nil
			s.db.Tasks[idx].UpdatedAt = nowISO()
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"task": s.db.Tasks[idx]}, nil
		}

		if strings.HasSuffix(rest, "/duplicate") && method == "POST" {
			taskID, _ := url.PathUnescape(strings.TrimSuffix(rest, "/duplicate"))
			idx := s.findTaskIndex(taskID)
			if idx < 0 {
				return nil, errors.New("任务不存在")
			}
			orig := s.db.Tasks[idx]
			now := nowISO()
			newID := uid("task")
			maxOrder := s.maxTaskOrder()
			subs := make([]SubtaskItem, 0, len(orig.Subtasks))
			for i, st := range orig.Subtasks {
				subs = append(subs, SubtaskItem{
					ID:          uid("sub"),
					TaskID:      newID,
					Title:       st.Title,
					IsCompleted: false,
					SortOrder:   i + 1,
					CreatedAt:   now,
				})
			}
			tagsCopy := append([]string{}, orig.TagIDs...)
			copyTask := TaskItem{
				ID:          newID,
				Title:       orig.Title + " (副本)",
				Description: orig.Description,
				ListID:      orig.ListID,
				Priority:    orig.Priority,
				DueDate:     orig.DueDate,
				DueTime:     orig.DueTime,
				RepeatRule:  orig.RepeatRule,
				IsPinned:    orig.IsPinned,
				SortOrder:   maxOrder + 1,
				CreatedAt:   now,
				UpdatedAt:   now,
				TagIDs:      tagsCopy,
				Subtasks:    subs,
			}
			s.db.Tasks = append([]TaskItem{copyTask}, s.db.Tasks...)
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"task": copyTask}, nil
		}

		if strings.HasSuffix(rest, "/subtasks") && method == "POST" {
			taskID, _ := url.PathUnescape(strings.TrimSuffix(rest, "/subtasks"))
			idx := s.findTaskIndex(taskID)
			if idx < 0 {
				return nil, errors.New("任务不存在")
			}
			title := strings.TrimSpace(getRawString(bodyMap, "title"))
			if title == "" {
				return nil, errors.New("子任务标题不能为空")
			}
			maxSub := 0
			for _, st := range s.db.Tasks[idx].Subtasks {
				if st.SortOrder > maxSub {
					maxSub = st.SortOrder
				}
			}
			now := nowISO()
			s.db.Tasks[idx].Subtasks = append(s.db.Tasks[idx].Subtasks, SubtaskItem{
				ID:          uid("sub"),
				TaskID:      taskID,
				Title:       title,
				IsCompleted: false,
				SortOrder:   maxSub + 1,
				CreatedAt:   now,
			})
			s.db.Tasks[idx].UpdatedAt = now
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"task": s.db.Tasks[idx]}, nil
		}

		taskID, _ := url.PathUnescape(rest)
		idx := s.findTaskIndex(taskID)
		if idx < 0 {
			return nil, errors.New("任务不存在")
		}

		if method == "PATCH" {
			return s.handleUpdateTask(idx, bodyMap)
		}

		if method == "DELETE" {
			permanent := query.Get("permanent") == "true"
			if permanent || s.db.Tasks[idx].IsDeleted {
				s.db.Tasks = append(s.db.Tasks[:idx], s.db.Tasks[idx+1:]...)
				if err := s.saveInternal(s.db); err != nil {
					return nil, err
				}
				return map[string]any{"ok": true, "permanent": true}, nil
			}
			now := nowISO()
			s.db.Tasks[idx].IsDeleted = true
			s.db.Tasks[idx].DeletedAt = &now
			s.db.Tasks[idx].UpdatedAt = now
			if err := s.saveInternal(s.db); err != nil {
				return nil, err
			}
			return map[string]any{"ok": true, "permanent": false, "task": s.db.Tasks[idx]}, nil
		}
	}

	return nil, fmt.Errorf("未知接口: %s %s", method, pathname)
}

func (s *TaskStore) findTaskIndex(id string) int {
	for i := range s.db.Tasks {
		if s.db.Tasks[i].ID == id {
			return i
		}
	}
	return -1
}

func (s *TaskStore) maxTaskOrder() int {
	maxOrder := 0
	for _, t := range s.db.Tasks {
		if t.SortOrder > maxOrder {
			maxOrder = t.SortOrder
		}
	}
	return maxOrder
}

func (s *TaskStore) orderedLists() []TodoListItem {
	lists := append([]TodoListItem{}, s.db.Lists...)
	sort.SliceStable(lists, func(i, j int) bool {
		if lists[i].SortOrder != lists[j].SortOrder {
			return lists[i].SortOrder < lists[j].SortOrder
		}
		return lists[i].CreatedAt < lists[j].CreatedAt
	})
	return lists
}

func (s *TaskStore) orderedTasks() []TaskItem {
	tasks := append([]TaskItem{}, s.db.Tasks...)
	sort.SliceStable(tasks, func(i, j int) bool {
		if tasks[i].IsPinned != tasks[j].IsPinned {
			return tasks[i].IsPinned
		}
		if tasks[i].SortOrder != tasks[j].SortOrder {
			return tasks[i].SortOrder < tasks[j].SortOrder
		}
		return tasks[i].CreatedAt > tasks[j].CreatedAt
	})
	return tasks
}

func (s *TaskStore) computeFocusSummary() FocusSummary {
	totalMin := 0
	for _, f := range s.db.FocusSessions {
		totalMin += f.DurationMinutes
	}
	return FocusSummary{
		Sessions: len(s.db.FocusSessions),
		Minutes:  totalMin,
	}
}

func (s *TaskStore) buildBootstrapPayload() map[string]any {
	return map[string]any{
		"serverDate":   todayStr(),
		"lists":        s.orderedLists(),
		"tags":         s.db.Tags,
		"tasks":        s.orderedTasks(),
		"focusSummary": s.computeFocusSummary(),
	}
}

func (s *TaskStore) handleCreateTask(bodyMap map[string]json.RawMessage) (any, error) {
	title := strings.TrimSpace(getRawString(bodyMap, "title"))
	if title == "" {
		return nil, errors.New("任务标题不能为空")
	}

	now := nowISO()
	taskID := uid("task")

	tagIDs := []string{}
	seenTags := map[string]bool{}
	if raw, ok := bodyMap["tag_ids"]; ok {
		var ids []string
		if err := json.Unmarshal(raw, &ids); err == nil {
			for _, id := range ids {
				if id != "" && !seenTags[id] {
					seenTags[id] = true
					tagIDs = append(tagIDs, id)
				}
			}
		}
	}

	if raw, ok := bodyMap["tag_names"]; ok {
		var names []string
		if err := json.Unmarshal(raw, &names); err == nil {
			palette := []string{"#4772FA", "#10B981", "#F59E0B", "#EF4444", "#8B5CF6", "#EC4899"}
			for _, rawName := range names {
				name := strings.TrimPrefix(strings.TrimSpace(rawName), "#")
				if name == "" {
					continue
				}
				var foundID string
				for _, tg := range s.db.Tags {
					if strings.EqualFold(tg.Name, name) {
						foundID = tg.ID
						break
					}
				}
				if foundID == "" {
					tg := TagItem{
						ID:        uid("tag"),
						Name:      name,
						Color:     palette[rand.Intn(len(palette))],
						CreatedAt: now,
					}
					s.db.Tags = append(s.db.Tags, tg)
					foundID = tg.ID
				}
				if !seenTags[foundID] {
					seenTags[foundID] = true
					tagIDs = append(tagIDs, foundID)
				}
			}
		}
	}

	subtasks := []SubtaskItem{}
	if raw, ok := bodyMap["subtasks"]; ok {
		var rawItems []json.RawMessage
		if err := json.Unmarshal(raw, &rawItems); err == nil {
			idx := 1
			for _, item := range rawItems {
				var strTitle string
				if err := json.Unmarshal(item, &strTitle); err == nil {
					strTitle = strings.TrimSpace(strTitle)
					if strTitle != "" {
						subtasks = append(subtasks, SubtaskItem{
							ID:        uid("sub"),
							TaskID:    taskID,
							Title:     strTitle,
							SortOrder: idx,
							CreatedAt: now,
						})
						idx++
					}
					continue
				}
				var obj struct {
					Title       string `json:"title"`
					IsCompleted bool   `json:"is_completed"`
				}
				if err := json.Unmarshal(item, &obj); err == nil {
					t := strings.TrimSpace(obj.Title)
					if t != "" {
						subtasks = append(subtasks, SubtaskItem{
							ID:          uid("sub"),
							TaskID:      taskID,
							Title:       t,
							IsCompleted: obj.IsCompleted,
							SortOrder:   idx,
							CreatedAt:   now,
						})
						idx++
					}
				}
			}
		}
	}

	prio := 0
	if p, ok := getRawInt(bodyMap, "priority"); ok {
		if p < 0 {
			p = 0
		}
		if p > 3 {
			p = 3
		}
		prio = p
	}
	repeatRule := getRawString(bodyMap, "repeat_rule")
	if repeatRule == "" {
		repeatRule = "none"
	}
	listID, _ := getRawStringPtr(bodyMap, "list_id")
	dueDate, _ := getRawStringPtr(bodyMap, "due_date")
	dueTime, _ := getRawStringPtr(bodyMap, "due_time")
	pinned, _ := getRawBool(bodyMap, "is_pinned")

	task := TaskItem{
		ID:          taskID,
		Title:       title,
		Description: getRawString(bodyMap, "description"),
		ListID:      emptyToNil(listID),
		Priority:    prio,
		DueDate:     emptyToNil(dueDate),
		DueTime:     emptyToNil(dueTime),
		RepeatRule:  repeatRule,
		IsPinned:    pinned,
		SortOrder:   s.maxTaskOrder() + 1,
		CreatedAt:   now,
		UpdatedAt:   now,
		TagIDs:      tagIDs,
		Subtasks:    subtasks,
	}

	s.db.Tasks = append([]TaskItem{task}, s.db.Tasks...)
	if err := s.saveInternal(s.db); err != nil {
		return nil, err
	}
	return map[string]any{"task": task}, nil
}

func (s *TaskStore) handleUpdateTask(idx int, bodyMap map[string]json.RawMessage) (any, error) {
	task := s.db.Tasks[idx]
	now := nowISO()

	if v, ok := getRawStringPtr(bodyMap, "title"); ok {
		trimmed := ""
		if v != nil {
			trimmed = strings.TrimSpace(*v)
		}
		if trimmed == "" {
			return nil, errors.New("任务标题不能为空")
		}
		task.Title = trimmed
	}
	if v, ok := getRawStringPtr(bodyMap, "description"); ok {
		if v != nil {
			task.Description = *v
		} else {
			task.Description = ""
		}
	}
	if v, ok := getRawStringPtr(bodyMap, "list_id"); ok {
		task.ListID = emptyToNil(v)
	}
	if p, ok := getRawInt(bodyMap, "priority"); ok {
		if p < 0 {
			p = 0
		}
		if p > 3 {
			p = 3
		}
		task.Priority = p
	}
	if v, ok := getRawStringPtr(bodyMap, "due_date"); ok {
		task.DueDate = emptyToNil(v)
	}
	if v, ok := getRawStringPtr(bodyMap, "due_time"); ok {
		task.DueTime = emptyToNil(v)
	}
	if v, ok := getRawStringPtr(bodyMap, "repeat_rule"); ok && v != nil && *v != "" {
		task.RepeatRule = *v
	}
	if v, ok := getRawBool(bodyMap, "is_pinned"); ok {
		task.IsPinned = v
	}
	if v, ok := getRawInt(bodyMap, "sort_order"); ok {
		task.SortOrder = v
	}
	if raw, ok := bodyMap["tag_ids"]; ok {
		var ids []string
		if err := json.Unmarshal(raw, &ids); err == nil {
			seen := map[string]bool{}
			uniq := make([]string, 0, len(ids))
			for _, id := range ids {
				if id != "" && !seen[id] {
					seen[id] = true
					uniq = append(uniq, id)
				}
			}
			task.TagIDs = uniq
		}
	}

	recurringAdvanced := false
	var nextDueDate *string
	if targetCompleted, ok := getRawBool(bodyMap, "is_completed"); ok {
		forceComplete, _ := getRawBool(bodyMap, "forceComplete")
		if targetCompleted && !task.IsCompleted && task.RepeatRule != "none" && !forceComplete {
			nextDueDate = AdvanceRecurringDate(task.DueDate, task.RepeatRule)
			task.DueDate = nextDueDate
			task.IsCompleted = false
			task.CompletedAt = nil
			recurringAdvanced = true
			for i := range task.Subtasks {
				task.Subtasks[i].IsCompleted = false
			}
		} else {
			task.IsCompleted = targetCompleted
			if targetCompleted {
				task.CompletedAt = &now
			} else {
				task.CompletedAt = nil
			}
		}
	}

	task.UpdatedAt = now
	s.db.Tasks[idx] = task
	if err := s.saveInternal(s.db); err != nil {
		return nil, err
	}
	return map[string]any{
		"task":              task,
		"recurringAdvanced": recurringAdvanced,
		"nextDueDate":       nextDueDate,
	}, nil
}

func (s *TaskStore) handleImport(bodyMap map[string]json.RawMessage) (any, error) {
	listsRaw, hasLists := bodyMap["lists"]
	tasksRaw, hasTasks := bodyMap["tasks"]
	if !hasLists || !hasTasks {
		return nil, errors.New("备份文件格式无效")
	}

	var importedLists []TodoListItem
	var importedTasks []TaskItem
	if err := json.Unmarshal(listsRaw, &importedLists); err != nil {
		return nil, errors.New("备份文件格式无效")
	}
	if err := json.Unmarshal(tasksRaw, &importedTasks); err != nil {
		return nil, errors.New("备份文件格式无效")
	}

	mode := getRawString(bodyMap, "mode")
	if mode == "replace" {
		s.db = TickFlowDatabase{Version: 1}
		normalizeDB(&s.db)
	}

	for _, l := range importedLists {
		replaced := false
		for i := range s.db.Lists {
			if s.db.Lists[i].ID == l.ID {
				s.db.Lists[i] = l
				replaced = true
				break
			}
		}
		if !replaced {
			s.db.Lists = append(s.db.Lists, l)
		}
	}

	if tagsRaw, ok := bodyMap["tags"]; ok {
		var importedTags []TagItem
		if err := json.Unmarshal(tagsRaw, &importedTags); err == nil {
			for _, tg := range importedTags {
				replaced := false
				for i := range s.db.Tags {
					if s.db.Tags[i].ID == tg.ID {
						s.db.Tags[i] = tg
						replaced = true
						break
					}
				}
				if !replaced {
					s.db.Tags = append(s.db.Tags, tg)
				}
			}
		}
	}

	// Support flat subtasks / task_tags exported from Node SQLite
	if subRaw, ok := bodyMap["subtasks"]; ok {
		var flatSubs []SubtaskItem
		if err := json.Unmarshal(subRaw, &flatSubs); err == nil {
			subMap := map[string][]SubtaskItem{}
			for _, st := range flatSubs {
				subMap[st.TaskID] = append(subMap[st.TaskID], st)
			}
			for i := range importedTasks {
				if subs, ok := subMap[importedTasks[i].ID]; ok {
					importedTasks[i].Subtasks = subs
				}
			}
		}
	}

	if ttRaw, ok := bodyMap["task_tags"]; ok {
		var flatTT []struct {
			TaskID string `json:"task_id"`
			TagID  string `json:"tag_id"`
		}
		if err := json.Unmarshal(ttRaw, &flatTT); err == nil {
			ttMap := map[string][]string{}
			for _, item := range flatTT {
				if item.TaskID != "" && item.TagID != "" {
					ttMap[item.TaskID] = append(ttMap[item.TaskID], item.TagID)
				}
			}
			for i := range importedTasks {
				if ids, ok := ttMap[importedTasks[i].ID]; ok {
					importedTasks[i].TagIDs = ids
				}
			}
		}
	}

	for _, t := range importedTasks {
		if t.Subtasks == nil {
			t.Subtasks = []SubtaskItem{}
		}
		if t.TagIDs == nil {
			t.TagIDs = []string{}
		}
		if t.RepeatRule == "" {
			t.RepeatRule = "none"
		}
		replaced := false
		for i := range s.db.Tasks {
			if s.db.Tasks[i].ID == t.ID {
				s.db.Tasks[i] = t
				replaced = true
				break
			}
		}
		if !replaced {
			s.db.Tasks = append(s.db.Tasks, t)
		}
	}

	if focusRaw, ok := bodyMap["focus_sessions"]; ok {
		var importedFocus []FocusSessionItem
		if err := json.Unmarshal(focusRaw, &importedFocus); err == nil {
			for _, fs := range importedFocus {
				replaced := false
				for i := range s.db.FocusSessions {
					if s.db.FocusSessions[i].ID == fs.ID {
						s.db.FocusSessions[i] = fs
						replaced = true
						break
					}
				}
				if !replaced {
					s.db.FocusSessions = append(s.db.FocusSessions, fs)
				}
			}
		}
	}

	if err := s.saveInternal(s.db); err != nil {
		return nil, err
	}
	return s.buildBootstrapPayload(), nil
}

func getRawString(m map[string]json.RawMessage, key string) string {
	v, ok := getRawStringPtr(m, key)
	if !ok || v == nil {
		return ""
	}
	return *v
}

func getRawStringPtr(m map[string]json.RawMessage, key string) (*string, bool) {
	if m == nil {
		return nil, false
	}
	raw, ok := m[key]
	if !ok {
		return nil, false
	}
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "null" {
		return nil, true
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return &s, true
	}
	return nil, false
}

func getRawInt(m map[string]json.RawMessage, key string) (int, bool) {
	if m == nil {
		return 0, false
	}
	raw, ok := m[key]
	if !ok {
		return 0, false
	}
	var n int
	if err := json.Unmarshal(raw, &n); err == nil {
		return n, true
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		var parsed int
		if _, err := fmt.Sscanf(s, "%d", &parsed); err == nil {
			return parsed, true
		}
	}
	return 0, false
}

func getRawBool(m map[string]json.RawMessage, key string) (bool, bool) {
	if m == nil {
		return false, false
	}
	raw, ok := m[key]
	if !ok {
		return false, false
	}
	var b bool
	if err := json.Unmarshal(raw, &b); err == nil {
		return b, true
	}
	return false, false
}
