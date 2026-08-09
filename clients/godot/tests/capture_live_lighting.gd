extends SceneTree

const FIXTURE_PATH := "res://test-output/lighting/fixtures.json"
const OUTPUT_DIRECTORY := "res://test-output/lighting"

var game: Node

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var packed_scene: PackedScene = load("res://scenes/game_root.tscn")
	game = packed_scene.instantiate()
	root.add_child(game)
	for _frame in range(600):
		if not game.current_snapshot.is_empty():
			break
		await process_frame
	if game.current_snapshot.is_empty():
		push_error("LIGHTING_CAPTURE_NO_SNAPSHOT：未收到正式玩家快照")
		quit(1)
		return
	# 取到正式快照后冻结网络，避免 250 ms 增量快照覆盖当前验收时刻。
	game.network.close_session()
	game.network.process_mode = Node.PROCESS_MODE_DISABLED
	var baseline_snapshot: Dictionary = game.current_snapshot.duplicate(true)

	var parsed: Variant = JSON.parse_string(FileAccess.get_file_as_string(FIXTURE_PATH))
	if not parsed is Dictionary or not parsed.get("fixtures") is Array:
		push_error("LIGHTING_CAPTURE_FIXTURE_INVALID：光照验收数据无效")
		quit(1)
		return

	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(OUTPUT_DIRECTORY))
	for fixture_value in parsed.fixtures:
		if not fixture_value is Dictionary:
			continue
		var fixture: Dictionary = fixture_value
		var projection_value: Variant = fixture.get("projection")
		if not projection_value is Dictionary:
			continue
		var projection: Dictionary = projection_value
		game.current_snapshot = baseline_snapshot.duplicate(true)
		game.current_snapshot["lighting"] = projection
		game.current_snapshot["runtime"]["clock"]["worldTime"] = str(fixture.get("worldTime", ""))
		game.world.set_snapshot(game.current_snapshot)
		game.lighting.apply_projection(projection)
		game.world.queue_redraw()
		game._update_hud()
		for _settle_frame in range(150):
			await process_frame
		RenderingServer.force_draw(false)
		await process_frame
		var output_path := "%s/%s.png" % [OUTPUT_DIRECTORY, str(fixture.get("label", "unknown"))]
		var result := root.get_viewport().get_texture().get_image().save_png(output_path)
		if result != OK:
			push_error("LIGHTING_CAPTURE_SAVE_FAILED：%s" % error_string(result))
			quit(1)
			return
		print("LIGHTING_CAPTURE_OK ", output_path)
	quit(0)
