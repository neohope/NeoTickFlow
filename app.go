package main

import (
	"context"
)

type ApiResponse struct {
	OK    bool   `json:"ok"`
	Data  any    `json:"data,omitempty"`
	Error string `json:"error,omitempty"`
}

type App struct {
	ctx   context.Context
	store *TaskStore
}

func NewApp(store *TaskStore) *App {
	return &App{store: store}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) HandleApi(method, rawPath, bodyJSON string) ApiResponse {
	data, err := a.store.HandleRequest(method, rawPath, bodyJSON)
	if err != nil {
		return ApiResponse{
			OK:    false,
			Error: err.Error(),
		}
	}
	return ApiResponse{
		OK:   true,
		Data: data,
	}
}
