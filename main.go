package main

import (
	"embed"
	"io/fs"
	"log"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
)

//go:embed all:public
var embeddedPublic embed.FS

//go:embed build/appicon.png
var appIcon []byte

func main() {
	frontendFS, err := fs.Sub(embeddedPublic, "public")
	if err != nil {
		log.Fatal(err)
	}

	store := NewTaskStore("")
	app := NewApp(store)

	err = wails.Run(&options.App{
		Title:     "TickFlow — 本地待办与任务管理",
		Width:     1220,
		Height:    780,
		MinWidth:  820,
		MinHeight: 560,
		AssetServer: &assetserver.Options{
			Assets: frontendFS,
		},
		BackgroundColour: &options.RGBA{R: 247, G: 248, B: 250, A: 1},
		OnStartup:        app.startup,
		Bind: []any{
			app,
		},
		Windows: &windows.Options{
			WebviewIsTransparent: false,
			WindowIsTranslucent:  false,
			DisableWindowIcon:    false,
		},
		Mac: &mac.Options{
			About: &mac.AboutInfo{
				Title:   "TickFlow",
				Message: "跨平台本地待办与任务管理工具",
				Icon:    appIcon,
			},
		},
		Linux: &linux.Options{
			Icon: appIcon,
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}
