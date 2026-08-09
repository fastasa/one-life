extends SceneTree

const SCREENSHOT_PATH := "D:/One Life/var/godot/save-flow.png"
const CREATE_REQUEST_PATH := "D:/One Life/var/godot/save-flow-create-request.json"

var game: Node
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	game = load("res://scenes/game_root.tscn").instantiate()
	root.add_child(game)
	var deadline := Time.get_ticks_msec() + 20_000
	while game.current_snapshot.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	if game.current_snapshot.is_empty():
		_fail("SAVE_FLOW_SNAPSHOT_TIMEOUT", "20 秒内没有默认载入人生存档")
		return
	game._open_settings()
	while game.character_catalogs.is_empty() and Time.get_ticks_msec() < deadline:
		await process_frame
	if game.character_catalogs.is_empty():
		_fail("SAVE_FLOW_CATALOG_TIMEOUT", "20 秒内没有读取角色创建目录")
		return
	if game.available_lives.is_empty():
		_fail("SAVE_FLOW_EMPTY", "服务端没有显示已有人生存档")
		return
	if game.life_creation_panel.character_forms.size() != 2:
		_fail("SAVE_FLOW_CHARACTERS", "新建人生没有玩家人物与自主角色两个完整页面")
		return
	var expected_skills: int = game.character_catalogs.get("skills", []).size()
	for form_value in game.life_creation_panel.character_forms:
		var form: Dictionary = form_value
		if form.get("skills", []).size() != expected_skills:
			_fail("SAVE_FLOW_SKILLS", "人物创建页没有完整显示 %d 项技能" % expected_skills)
			return
	var characters: Array = []
	for form_value in game.life_creation_panel.character_forms:
		characters.append(game.life_creation_panel._character_request(form_value))
	var request_file := FileAccess.open(CREATE_REQUEST_PATH, FileAccess.WRITE)
	if not request_file:
		_fail("SAVE_FLOW_REQUEST_FILE", "无法保存跨端创建协议样本")
		return
	request_file.store_string(JSON.stringify({"lifeName": "原生创建协议验收", "characters": characters}))
	request_file.close()
	game.settings_overlay.show_creation()
	await process_frame
	await RenderingServer.frame_post_draw
	var save_error := root.get_texture().get_image().save_png(SCREENSHOT_PATH)
	if save_error != OK:
		_fail("SAVE_FLOW_SCREENSHOT", error_string(save_error))
		return
	finished = true
	print("GODOT_SAVE_FLOW_OK lives=%d skills_per_character=%d preferred_life=%s screenshot=%s request=%s" % [
		game.available_lives.size(),
		expected_skills,
		game.network.life_id,
		SCREENSHOT_PATH,
		CREATE_REQUEST_PATH,
	])
	game.network.close_session()
	quit(0)

func _fail(code: String, message: String) -> void:
	if finished:
		return
	finished = true
	push_error("%s：%s" % [code, message])
	if game and game.network:
		game.network.close_session()
	quit(1)
