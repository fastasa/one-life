extends SceneTree

const TIMEOUT_MILLISECONDS := 90_000

var game: Node
var manifest: Dictionary = {}
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var manifest_path := OS.get_environment("ONE_LIFE_CHARACTER_OBSERVATION_MEMORY_MANIFEST").strip_edges()
	var manifest_file := FileAccess.open(manifest_path, FileAccess.READ)
	if not manifest_file:
		_fail("MANIFEST_OPEN_FAILED", "无法读取人物观察记忆验收清单")
		return
	var parsed: Variant = JSON.parse_string(manifest_file.get_as_text())
	manifest_file.close()
	if not parsed is Dictionary:
		_fail("MANIFEST_INVALID", "人物观察记忆验收清单不是对象")
		return
	manifest = parsed
	# 保持正式 16:9 渲染尺寸，让 332px 人物摘要卡以真实像素宽度接受长句换行。
	root.size = Vector2i(1280, 720)
	game = load("res://scenes/game_root.tscn").instantiate()
	root.add_child(game)
	var deadline := Time.get_ticks_msec() + TIMEOUT_MILLISECONDS
	var life_id := str(manifest.get("lifeId", ""))
	while _snapshot_life_id() != life_id and Time.get_ticks_msec() < deadline:
		await process_frame
	if _snapshot_life_id() != life_id:
		_fail("SNAPSHOT_TIMEOUT", "真实 Godot 没有载入人物观察记忆验收人生")
		return
	var target_character_id := str(manifest.get("targetCharacterId", ""))
	var target: Dictionary = game._character_snapshot(target_character_id)
	var identity: Dictionary = target.get("identity", {})
	if identity.get("sexAtBirth") != null or identity.get("birthAt") != null:
		_fail("IDENTITY_LEAK", "远处角色的真实出生性别或日期进入了玩家快照")
		return
	game._on_character_clicked(target_character_id)
	while not _observation_matches(target_character_id) and Time.get_ticks_msec() < deadline:
		await process_frame
	if not _observation_matches(target_character_id):
		_fail("OBSERVATION_TIMEOUT", "远距离人物没有返回观察记忆")
		return
	if str(game.selected_observation.get("tier", "")) != "far":
		_fail("TIER_MISMATCH", "观察记忆验收目标当前不是远距离")
		return
	var expected_identity: Dictionary = manifest.get("observedCharacterIdentity", {})
	if game.selected_observation.get("observedCharacterIdentity") != expected_identity:
		_fail("MEMORY_MISMATCH", "远距离人物没有回显已经持久化的性别与外观年龄")
		return
	var summary_text := str(game.character_detail_panel._summary_text.text)
	var expected_age: Dictionary = expected_identity.get("apparentAgeRange", {})
	var expected_age_text := "外观年龄  约 %d～%d 岁" % [
		int(expected_age.get("minimumYears", -1)), int(expected_age.get("maximumYears", -1)),
	]
	if not summary_text.contains("性别  男") or not summary_text.contains(expected_age_text):
		_fail("IDENTITY_COPY", "人物摘要没有显示男与外观年龄范围")
		return
	if summary_text.contains("•"):
		_fail("BULLET_COPY", "人物摘要仍显示已经取消的列表圆点")
		return
	if summary_text.contains("出生日期") or summary_text.contains("\n年龄  "):
		_fail("EXACT_AGE_LEAK", "人物摘要把外观年龄写成了真实出生资料")
		return
	for _frame in range(4):
		await process_frame
	await RenderingServer.frame_post_draw
	var save_error := root.get_texture().get_image().save_png(str(manifest.get("screenshotPath", "")))
	if save_error != OK:
		_fail("SCREENSHOT_FAILED", "无法保存人物观察记忆窄窗截图")
		return
	_write_result({"ok": true, "tier": "far", "summaryText": summary_text})
	finished = true
	print("GODOT_CHARACTER_OBSERVATION_MEMORY_OK")
	game.network.close_session()
	quit(0)

func _snapshot_life_id() -> String:
	if game == null:
		return ""
	return str(game.current_snapshot.get("life", {}).get("life", {}).get("id", ""))

func _observation_matches(character_id: String) -> bool:
	if game == null or not game.pending_inspection_command_id.is_empty():
		return false
	var target: Dictionary = game.selected_observation.get("target", {})
	return str(target.get("kind", "")) == "character" and str(target.get("characterId", "")) == character_id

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
