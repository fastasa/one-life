extends SceneTree

const WARMUP_FRAMES := 90
const MEASURED_FRAMES := 300
const MAX_AVERAGE_FRAME_MILLISECONDS := 20.0
const MAX_P95_FRAME_MILLISECONDS := 25.0
const MAX_SINGLE_FRAME_MILLISECONDS := 80.0
const SCREENSHOT_PATH := "D:/One Life/var/godot/performance-render.png"

var game: Node

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	game = load("res://scenes/game_root.tscn").instantiate()
	root.add_child(game)
	var deadline := Time.get_ticks_msec() + 15_000
	while game.current_snapshot.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	if game.current_snapshot.is_empty():
		_fail("RENDER_SNAPSHOT_TIMEOUT", "15 秒内没有拿到初始世界快照")
		return

	_inject_local_visual_motion()
	game.camera_dragging = true
	for _index in range(WARMUP_FRAMES):
		_pan_one_frame()
		await process_frame
		await RenderingServer.frame_post_draw

	var samples: Array[float] = []
	for _index in range(MEASURED_FRAMES):
		var started := Time.get_ticks_usec()
		_pan_one_frame()
		await process_frame
		await RenderingServer.frame_post_draw
		samples.append(float(Time.get_ticks_usec() - started) / 1000.0)
	game.camera_dragging = false

	var sorted_samples := samples.duplicate()
	sorted_samples.sort()
	var total := 0.0
	for sample in samples:
		total += sample
	var average := total / float(samples.size())
	var p95_index := mini(sorted_samples.size() - 1, int(ceil(float(sorted_samples.size()) * 0.95)) - 1)
	var p95: float = sorted_samples[p95_index]
	var maximum: float = sorted_samples[-1]
	var save_error := root.get_texture().get_image().save_png(SCREENSHOT_PATH)
	if save_error != OK:
		_fail("RENDER_SCREENSHOT_FAILED", "无法保存真实窗口验收截图：%s" % error_string(save_error))
		return
	print("GODOT_RENDER_PERFORMANCE average_ms=%.2f p95_ms=%.2f max_ms=%.2f measured_frames=%d screenshot=%s" % [
		average,
		p95,
		maximum,
		samples.size(),
		SCREENSHOT_PATH,
	])
	if average > MAX_AVERAGE_FRAME_MILLISECONDS or p95 > MAX_P95_FRAME_MILLISECONDS or maximum > MAX_SINGLE_FRAME_MILLISECONDS:
		_fail("RENDER_FRAME_BUDGET_EXCEEDED", "平均 %.2f ms，P95 %.2f ms，最大 %.2f ms" % [average, p95, maximum])
		return
	game.network.close_session()
	quit(0)

func _pan_one_frame() -> void:
	var motion := InputEventMouseMotion.new()
	motion.relative = Vector2(2.0, 1.0)
	game._unhandled_input(motion)

func _inject_local_visual_motion() -> void:
	var runtime: Dictionary = game.current_snapshot.get("runtime", {}).duplicate(true)
	var spatial_states: Array = runtime.get("spatialStates", [])
	if spatial_states.is_empty():
		return
	var spatial: Dictionary = spatial_states[0]
	var actor_id := str(spatial.get("characterId", ""))
	var start_x := float(spatial.get("xMeters", 0.0))
	var start_y := float(spatial.get("yMeters", 0.0))
	runtime["connected"] = true
	runtime["clock"]["effectiveTimeScale"] = 1.0
	runtime["actions"] = [{
		"id": "render-performance-action",
		"actorId": actor_id,
		"pathId": "render-performance-path",
		"status": "running",
		"progress": 0.05,
		"durationWorldSeconds": 30.0,
		"occupiedChannels": { "attention": 0.2, "hands": 0.0 },
	}]
	runtime["movementPaths"] = [{
		"id": "render-performance-path",
		"status": "active",
		"estimatedWorldSeconds": 30.0,
		"points": [
			{ "xMeters": start_x, "yMeters": start_y, "cumulativeSeconds": 0.0 },
			{ "xMeters": start_x + 12.0, "yMeters": start_y + 8.0, "cumulativeSeconds": 30.0 },
		],
	}]
	game.world.set_runtime_state(runtime)

func _fail(code: String, message: String) -> void:
	push_error("%s：%s" % [code, message])
	if game and game.network:
		game.network.close_session()
	quit(1)
