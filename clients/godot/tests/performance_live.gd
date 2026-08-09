extends SceneTree

const TARGET_UPDATES := 20
const MAX_STATE_UPDATE_BYTES := 20 * 1024

var session: NetworkSession
var started_milliseconds := 0
var initial_snapshot_milliseconds := 0
var update_sizes: Array[int] = []
var update_times: Array[int] = []
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	started_milliseconds = Time.get_ticks_msec()
	session = NetworkSession.new()
	session.snapshot_received.connect(_on_snapshot)
	session.state_received.connect(_on_state)
	session.request_failed.connect(_on_failure)
	root.add_child(session)
	await create_timer(15.0).timeout
	if not finished:
		_on_failure("PERFORMANCE_TIMEOUT", "15 秒内没有收到足够的轻量状态更新")

func _on_snapshot(snapshot: Dictionary) -> void:
	if initial_snapshot_milliseconds == 0:
		initial_snapshot_milliseconds = Time.get_ticks_msec() - started_milliseconds
		var bytes := JSON.stringify(snapshot).to_utf8_buffer().size()
		print("GODOT_PERFORMANCE_INITIAL bytes=%d milliseconds=%d" % [bytes, initial_snapshot_milliseconds])

func _on_state(state: Dictionary) -> void:
	if finished:
		return
	update_sizes.append(JSON.stringify(state).to_utf8_buffer().size())
	update_times.append(Time.get_ticks_msec())
	if update_sizes.size() < TARGET_UPDATES:
		return
	var maximum_bytes: int = update_sizes.max()
	var total_interval := 0
	for index in range(1, update_times.size()):
		total_interval += update_times[index] - update_times[index - 1]
	var average_interval := float(total_interval) / maxf(1.0, float(update_times.size() - 1))
	if maximum_bytes > MAX_STATE_UPDATE_BYTES:
		_on_failure("STATE_UPDATE_TOO_LARGE", "轻量状态更新超过 20 KiB：%d" % maximum_bytes)
		return
	finished = true
	print("GODOT_PERFORMANCE_OK updates=%d average_bytes=%.1f max_bytes=%d average_interval_ms=%.1f" % [
		update_sizes.size(),
		float(update_sizes.reduce(func(sum: int, value: int) -> int: return sum + value, 0)) / update_sizes.size(),
		maximum_bytes,
		average_interval,
	])
	session.close_session()
	quit(0)

func _on_failure(code: String, message: String) -> void:
	if finished:
		return
	finished = true
	push_error("%s：%s" % [code, message])
	quit(1)
