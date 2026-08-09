extends SceneTree

const TIMEOUT_MILLISECONDS := 90_000

var game: Node
var manifest: Dictionary = {}
var generated_character: Dictionary = {}
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var manifest_path := OS.get_environment("ONE_LIFE_DEVELOPER_CHARACTER_SPAWN_MANIFEST").strip_edges()
	var manifest_file := FileAccess.open(manifest_path, FileAccess.READ)
	if not manifest_file:
		_fail("MANIFEST_OPEN_FAILED", "无法读取开发者生成角色验收清单")
		return
	var parsed: Variant = JSON.parse_string(manifest_file.get_as_text())
	manifest_file.close()
	if not parsed is Dictionary:
		_fail("MANIFEST_INVALID", "开发者生成角色验收清单不是对象")
		return
	manifest = parsed
	root.size = Vector2i(1280, 720)
	game = load("res://scenes/game_root.tscn").instantiate()
	root.add_child(game)
	var deadline := Time.get_ticks_msec() + TIMEOUT_MILLISECONDS
	while _snapshot_character_count() != int(manifest.get("initialCharacterCount", 0)) and Time.get_ticks_msec() < deadline:
		await process_frame
	if _snapshot_character_count() != int(manifest.get("initialCharacterCount", 0)):
		_fail("SNAPSHOT_TIMEOUT", "真实 Godot 没有载入初始人物快照")
		return
	if game.developer_tools_overlay == null:
		_fail("DEVELOPER_TOOLS_MISSING", "开发构建没有开发者工具")
		return
	game.network.developer_character_generated.connect(func(value: Dictionary) -> void: generated_character = value.duplicate(true))
	game._open_developer_tools()
	game.developer_tools_overlay._show_generation_page()
	game.developer_tools_overlay.generation_mode.select(1)
	game.developer_tools_overlay._refresh_generation_mode()
	game.developer_tools_overlay.generation_seed_input.text = str(manifest.get("expectedSeed", ""))
	for _frame in range(3):
		await process_frame
	await RenderingServer.frame_post_draw
	var options_save_error := root.get_texture().get_image().save_png(str(manifest.get("generationScreenshotPath", "")))
	if options_save_error != OK:
		_fail("OPTIONS_SCREENSHOT", "无法保存生成角色选项截图")
		return
	game.developer_tools_overlay._request_character_placement()
	if not game.world.developer_character_placement_enabled or game.developer_tools_overlay.visible:
		_fail("PLACEMENT_MODE", "点击生成角色后没有进入地图光标放置状态")
		return

	var position: Dictionary = manifest.get("expectedPosition", {})
	var meters := Vector2(float(position.get("xMeters", 0.0)), float(position.get("yMeters", 0.0)))
	var world_canvas_position: Vector2 = game.world._meters_to_canvas(meters)
	var screen_position: Vector2 = world_canvas_position - game.camera.position + Vector2(root.size) / 2.0
	Input.warp_mouse(screen_position)
	for _frame in range(3):
		await process_frame
	game.world.set_process(false)
	game.world.developer_character_placement_preview = meters
	game.world.queue_redraw()
	await process_frame
	await RenderingServer.frame_post_draw
	var cursor_save_error := root.get_texture().get_image().save_png(str(manifest.get("placementScreenshotPath", "")))
	if cursor_save_error != OK:
		_fail("CURSOR_SCREENSHOT", "无法保存地图放置光标截图")
		return
	game.world.set_process(true)

	# 单元测试已经覆盖真实鼠标事件到该信号；这里固定坐标，专门验收真实窗口到服务端的完整写入链。
	game.world.developer_character_placement_clicked.emit(meters)
	while (generated_character.is_empty() or _snapshot_character_count() != int(manifest.get("initialCharacterCount", 0)) + 1) and Time.get_ticks_msec() < deadline:
		await process_frame
	if generated_character.is_empty():
		_fail("GENERATION_TIMEOUT", "地图点击后没有收到角色生成回执")
		return
	if str(generated_character.get("generationSeed", "")) != str(manifest.get("expectedSeed", "")):
		_fail("SEED_MISMATCH", "指定种子没有被服务端保留")
		return
	var character_id := str(generated_character.get("id", ""))
	var generated_position := _runtime_position(character_id)
	if generated_position.distance_to(meters) > 0.001:
		_fail("POSITION_MISMATCH", "生成角色没有落在光标位置")
		return
	for _frame in range(3):
		await process_frame
	await RenderingServer.frame_post_draw
	var generated_save_error := root.get_texture().get_image().save_png(str(manifest.get("generatedScreenshotPath", "")))
	if generated_save_error != OK:
		_fail("GENERATED_SCREENSHOT", "无法保存生成后地图截图")
		return
	_write_result({
		"ok": true,
		"characterId": character_id,
		"name": str(generated_character.get("name", "")),
		"seed": str(generated_character.get("generationSeed", "")),
		"characterCount": _snapshot_character_count(),
		"position": {"xMeters": generated_position.x, "yMeters": generated_position.y},
	})
	finished = true
	print("GODOT_DEVELOPER_CHARACTER_SPAWN_OK id=%s" % character_id)
	game.network.close_session()
	quit(0)

func _snapshot_character_count() -> int:
	if game == null:
		return 0
	return game.current_snapshot.get("life", {}).get("characters", []).size()

func _runtime_position(character_id: String) -> Vector2:
	for value in game.current_snapshot.get("runtime", {}).get("spatialStates", []):
		if value is Dictionary and str(value.get("characterId", "")) == character_id:
			return Vector2(float(value.get("xMeters", 0.0)), float(value.get("yMeters", 0.0)))
	return Vector2.INF

func _write_result(value: Dictionary) -> void:
	var file := FileAccess.open(str(manifest.get("resultPath", "")), FileAccess.WRITE)
	if file:
		file.store_string(JSON.stringify(value))
		file.close()

func _fail(code: String, message: String) -> void:
	if finished:
		return
	finished = true
	_write_result({"ok": false, "code": code, "message": message})
	push_error("%s：%s" % [code, message])
	if game != null and game.network != null:
		game.network.close_session()
	quit(1)
