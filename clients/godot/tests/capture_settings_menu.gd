extends SceneTree

const OUTPUT_DIRECTORY := "res://test-output/settings"

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var packed_scene: PackedScene = load("res://scenes/game_root.tscn")
	var game := packed_scene.instantiate()
	root.add_child(game)
	for _frame in range(600):
		if not game.current_snapshot.is_empty():
			break
		await process_frame
	if game.current_snapshot.is_empty():
		push_error("SETTINGS_CAPTURE_NO_SNAPSHOT：未收到正式玩家快照")
		quit(1)
		return
	game._open_settings()
	await _capture("root.png")
	game.settings_overlay.show_saves()
	for _frame in range(180):
		await process_frame
	await _capture("saves.png")
	game.settings_overlay.show_creation()
	for _frame in range(180):
		await process_frame
	await _capture("creation.png")
	game._close_settings()
	if game.developer_tools_overlay:
		game._open_developer_tools()
		for _frame in range(30):
			await process_frame
		await _capture("developer-tools.png")
	print("SETTINGS_CAPTURE_OK directory=", OUTPUT_DIRECTORY)
	game.network.close_session()
	quit(0)

func _capture(file_name: String) -> void:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(OUTPUT_DIRECTORY))
	RenderingServer.force_draw(false)
	await process_frame
	var output_path := "%s/%s" % [OUTPUT_DIRECTORY, file_name]
	var result := root.get_viewport().get_texture().get_image().save_png(output_path)
	if result != OK:
		push_error("SETTINGS_CAPTURE_SAVE_FAILED：%s · %s" % [file_name, error_string(result)])
		quit(1)
