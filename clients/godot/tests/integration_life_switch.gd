extends SceneTree

var session: NetworkSession
var life_ids: Array[String] = []
var switching := false
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	session = NetworkSession.new()
	session.life_list_received.connect(_on_life_list)
	session.snapshot_received.connect(_on_snapshot)
	session.request_failed.connect(_on_failure)
	root.add_child(session)
	await create_timer(15.0).timeout
	if not finished:
		push_error("LIFE_SWITCH_TIMEOUT：15 秒内没有完成存档切换")
		quit(1)

func _on_life_list(lives: Array) -> void:
	life_ids.clear()
	for life_value in lives:
		if life_value is Dictionary:
			life_ids.append(str(life_value.get("id", "")))

func _on_snapshot(snapshot: Dictionary) -> void:
	if finished:
		return
	var loaded_life_id := str(snapshot.get("life", {}).get("life", {}).get("id", ""))
	if life_ids.size() < 2:
		finished = true
		print("GODOT_LIFE_SWITCH_SKIPPED only_one_life=", loaded_life_id)
		session.close_session()
		quit(0)
		return
	if not switching:
		switching = true
		session.connect_life(life_ids[1])
		return
	if loaded_life_id != life_ids[1]:
		_on_failure("WRONG_LIFE", "切换后收到的不是所选人生存档")
		return
	finished = true
	print("GODOT_LIFE_SWITCH_OK life=", loaded_life_id)
	session.close_session()
	quit(0)

func _on_failure(code: String, message: String) -> void:
	if finished:
		return
	finished = true
	push_error("%s：%s" % [code, message])
	quit(1)
