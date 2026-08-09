extends SceneTree

const OUTPUT_DIRECTORY := "res://test-output/ui"

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var packed_scene: PackedScene = load("res://scenes/game_root.tscn")
	var game := packed_scene.instantiate()
	root.add_child(game)
	for _frame in range(180):
		if not game.current_snapshot.is_empty():
			break
		await process_frame
	if game.current_snapshot.is_empty():
		print("HUD_CAPTURE_OFFLINE：未注入假快照，仅验收真实离线 HUD")
	game.network.close_session()
	game.network.process_mode = Node.PROCESS_MODE_DISABLED
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(OUTPUT_DIRECTORY))
	print("HUD_CAPTURE_GEOMETRY viewport=", root.get_viewport().get_visible_rect(), " conversation=", game.conversation_panel.get_global_rect(), " input=", game.input_line.get_global_rect(), " time_root=", game.time_control.get_global_rect(), " time_shell=", game.time_control._shell.get_global_rect())

	await _capture("collapsed.png")
	Input.warp_mouse(Vector2(1175, 30))
	for _frame in range(90):
		await process_frame
	await _capture("tooltip.png")
	game.time_control.set_expanded(true)
	for _frame in range(30):
		await process_frame
	print("HUD_CAPTURE_TIME_CONTROL ", game.time_control.position, " ", game.time_control.get_control_width(), " ", game.time_control.expanded)
	await _capture("expanded.png")

	Input.warp_mouse(Vector2(520, 300))
	for _frame in range(30):
		await process_frame
	print("HUD_CAPTURE_TIME_COLLAPSED_AFTER_LEAVE ", game.time_control.get_control_width(), " ", game.time_control.expanded)
	await _capture("collapsed-after-leave.png")

	game.input_line.text = "输入焦点预览"
	game.input_line.grab_focus()
	for _frame in range(30):
		await process_frame
	await _capture("input-focused.png")

	game.input_line.release_focus()
	game._set_conversation_expanded(true)
	for _frame in range(30):
		await process_frame
	await _capture("messages-expanded.png")

	game._set_conversation_expanded(false)
	game.current_snapshot = {
		"life": {"characters": [{"identity": {"id": "capture-player", "name": "用户"}}]},
		"runtime": {"actions": [{
			"id": "00000000-0000-4000-8000-000000000041",
			"actorId": "capture-player",
			"actionKey": "move_object_to",
			"status": "running",
		}]},
	}
	game.selected_character_id = "capture-player"
	game._update_action_status_row()
	for _frame in range(30):
		await process_frame
	await _capture("selected-character-action.png")
	Input.warp_mouse(game.action_status_button.get_global_rect().get_center())
	for _frame in range(30):
		await process_frame
	await _capture("selected-character-action-stop-hover.png")
	quit(0)

func _capture(file_name: String) -> void:
	RenderingServer.force_draw(false)
	await process_frame
	var output_path := "%s/%s" % [OUTPUT_DIRECTORY, file_name]
	var result := root.get_viewport().get_texture().get_image().save_png(output_path)
	if result != OK:
		push_error("HUD_CAPTURE_SAVE_FAILED：%s" % error_string(result))
		quit(1)
		return
	print("HUD_CAPTURE_OK ", output_path)
