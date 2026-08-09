# Godot 玩家客户端

正式玩家客户端固定使用 Godot `4.7.1-stable.a13da4feb`、类型化 GDScript、GL Compatibility 和 Windows x86_64 导出模板。它只投影 Node/PostgreSQL 的正式事实，不包含数据库、模型密钥或本地正式存档。

## 本地运行

本机开发时先在仓库根目录运行完整的本地开发编排，再直接启动 Godot 或双击 `builds/OneLife.exe`：

```powershell
npm run dev
Godot_v4.7.1-stable_win64.exe --path "D:\One Life\clients\godot"
```

必须使用 `npm run dev`，不要只运行 `npm run dev:server`。完整编排会显式启用受约束的本机会话入口，它只允许回环地址申请内存会话，因此直接双击 EXE 不需要手工填写令牌。该入口在生产配置中被拒绝，远程服务仍必须通过正式登录或受信任启动器签发会话。令牌禁止写进 `project.godot`、场景、脚本、导出预设或发布包。

启动后先恢复上次成功载入的服务端存档；该存档失效时自动选择最近的活跃存档。进入世界后按 `Esc` 先打开稳定一级菜单，再分别进入“人生存档”或“新建人生”子菜单：“人生存档”可刷新和切换，“新建人生”可完整定义玩家人物与自主角色。子菜单按 `Esc` 返回一级，一级再按 `Esc` 返回游戏；右上角关闭按钮始终直接返回游戏。

普通玩家全局调试快捷键已经移除。debug build 左上角提供独立“开发者工具”入口，世界调试覆盖集中在该卡片；release build 不创建入口或卡片。开发工具只改变本地可视覆盖，不写正式世界状态，也不进入玩家 `Esc` 菜单。

## 自动验证

```powershell
Godot_v4.7.1-stable_win64_console.exe --headless --path clients/godot --script res://tests/run_tests.gd
Godot_v4.7.1-stable_win64_console.exe --headless --path clients/godot --script res://tests/integration_live.gd
Godot_v4.7.1-stable_win64_console.exe --path clients/godot --script res://tests/integration_world_entity.gd
Godot_v4.7.1-stable_win64_console.exe --headless --path clients/godot --script res://tests/integration_life_switch.gd
Godot_v4.7.1-stable_win64_console.exe --headless --path clients/godot --script res://tests/performance_live.gd
Godot_v4.7.1-stable_win64_console.exe --path clients/godot --script res://tests/performance_render.gd
Godot_v4.7.1-stable_win64_console.exe --path clients/godot --script res://tests/capture_settings_menu.gd
npm run measure:player-performance
npm run verify:world-entity-feedback
npx tsx scripts/testing/generateLightingAcceptanceFixtures.ts
```

`npm run verify:world-entity-feedback` 会启动隔离 PostgreSQL 与真实服务端，再运行图形化 `integration_world_entity.gd`；它验证远距离错误提示、选中即观察、正式转向、普通移动静默、路线逐步裁除、手持戒指动态位置与分层外貌、搜索进度/发现结果、关柜遮蔽、重开和展开完成反馈，并写入被忽略的 `var/godot/held-ring-appearance.png` 与 `var/godot/world-entity-flow.png` 两张画面证据，结束后关闭服务与数据库。`performance_live.gd` 验证动态事件体积；`performance_render.gd` 需要图形驱动，会在真实窗口中同时模拟中键拖图和动态角色绘制并写入被忽略的 `var/godot/performance-render.png`。`capture_settings_menu.gd` 会从真实服务读取快照并分别截取玩家一级菜单、两个子菜单和 debug build 的独立开发者工具卡片。灯光截图脚本 `res://tests/capture_live_lighting.gd` 同样需要图形驱动，会把五个时刻的证据写入被忽略的 `clients/godot/test-output/lighting/`。测试脚本和输出均被 release 预设排除。

## Windows release

仓库已锁定 Godot 和 export templates 路径。每次修改 `clients/godot/` 的发行输入后，都必须通过项目脚本重新导出，不能把旧 EXE 当作当前源码的验证结果：

```powershell
npm run build:godot:windows
npm run verify:godot-release
```

导出脚本使用隔离的 Godot 用户目录、先写临时文件再替换 `builds/OneLife.exe`，并记录源码摘要与 EXE SHA-256；校验脚本会在 EXE 落后于当前发行输入时明确失败。`builds/` 被 Git 忽略。当前产物是可校验 EXE，不是安装器，也未完成代码签名、自动更新或公开发布验收。
