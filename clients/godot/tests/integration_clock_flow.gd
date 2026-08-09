extends SceneTree

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var packed_scene: PackedScene = load("res://scenes/game_root.tscn")
	var game = packed_scene.instantiate()
	root.add_child(game)
	for _frame in range(360):
		if not game.current_snapshot.is_empty():
			break
		await process_frame
	if game.current_snapshot.is_empty():
		push_error("GODOT_CLOCK_FLOW_NO_SNAPSHOT")
		quit(1)
		return

	var original_scale := float(game.current_snapshot.get("runtime", {}).get("clock", {}).get("selectedTimeScale", 1.0))
	game._set_time_scale(2.0)
	for _frame in range(240):
		var clock: Dictionary = game.current_snapshot.get("runtime", {}).get("clock", {})
		if is_equal_approx(float(clock.get("selectedTimeScale", -1.0)), 2.0) and is_equal_approx(float(clock.get("effectiveTimeScale", -1.0)), 2.0):
			break
		await process_frame

	var start_clock: Dictionary = game.current_snapshot.get("runtime", {}).get("clock", {})
	if not is_equal_approx(float(start_clock.get("selectedTimeScale", -1.0)), 2.0) or not is_equal_approx(float(start_clock.get("effectiveTimeScale", -1.0)), 2.0):
		push_error("GODOT_CLOCK_FLOW_SCALE_NOT_EFFECTIVE：%s" % start_clock)
		await _restore(game, original_scale)
		quit(1)
		return
	var start_time := Time.get_unix_time_from_datetime_string(str(start_clock.get("worldTime", "")))
	var real_start := Time.get_ticks_msec()
	for _frame in range(150):
		await process_frame
	var end_clock: Dictionary = game.current_snapshot.get("runtime", {}).get("clock", {})
	var end_time := Time.get_unix_time_from_datetime_string(str(end_clock.get("worldTime", "")))
	var real_seconds := float(Time.get_ticks_msec() - real_start) / 1000.0
	var world_seconds := end_time - start_time
	await _restore(game, original_scale)
	if world_seconds < real_seconds * 1.6:
		push_error("GODOT_CLOCK_FLOW_TOO_SLOW：real=%.3f world=%.3f" % [real_seconds, world_seconds])
		quit(1)
		return
	print("GODOT_CLOCK_FLOW_OK real=%.3f world=%.3f label=%s" % [real_seconds, world_seconds, game.clock_label.text])
	quit(0)

func _restore(game, scale: float) -> void:
	game._set_time_scale(scale)
	for _frame in range(120):
		var selected := float(game.current_snapshot.get("runtime", {}).get("clock", {}).get("selectedTimeScale", -1.0))
		if is_equal_approx(selected, scale):
			break
		await process_frame
	game.network.close_session()
