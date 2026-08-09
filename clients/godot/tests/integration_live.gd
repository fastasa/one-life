extends SceneTree

var session: NetworkSession
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	session = NetworkSession.new()
	session.status_changed.connect(func(label: String) -> void: print("GODOT_LIVE_STATUS ", label))
	session.life_list_received.connect(func(lives: Array) -> void: print("GODOT_LIVE_LIVES ", lives.size()))
	session.snapshot_received.connect(_on_snapshot)
	session.request_failed.connect(_on_failure)
	root.add_child(session)
	var timer := create_timer(12.0)
	await timer.timeout
	if not finished:
		push_error("GODOT_LIVE_TIMEOUT：12 秒内没有收到正式玩家快照")
		quit(1)

func _on_snapshot(snapshot: Dictionary) -> void:
	if finished:
		return
	var life: Dictionary = snapshot.get("life", {})
	var runtime: Dictionary = snapshot.get("runtime", {})
	var lighting: Dictionary = snapshot.get("lighting", {})
	if int(snapshot.get("protocolVersion", -1)) != PlayerProtocol.VERSION:
		_on_failure("PROTOCOL", "玩家快照协议版本错误")
		return
	if life.get("scene", {}).get("objects", []).is_empty():
		_on_failure("SCENE", "玩家快照缺少第一房间物件")
		return
	if runtime.get("spatialStates", []).size() < 2:
		_on_failure("CHARACTERS", "玩家快照没有两个人物")
		return
	if str(lighting.get("phase", "")).is_empty() or int(lighting.get("rulesVersion", 0)) != 1:
		_on_failure("LIGHTING", "玩家快照缺少版本化光照投影")
		return
	finished = true
	print("GODOT_LIVE_SNAPSHOT_OK life=%s phase=%s objects=%s" % [
		str(life.get("life", {}).get("id", "")),
		str(lighting.get("phase", "")),
		life.get("scene", {}).get("objects", []).size(),
	])
	session.close_session()
	quit(0)

func _on_failure(code: String, message: String) -> void:
	if finished:
		return
	finished = true
	push_error("%s：%s" % [code, message])
	quit(1)
