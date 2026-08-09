extends SceneTree

const TIMEOUT_MILLISECONDS := 120_000

var game: Node
var manifest: Dictionary = {}
var result_path := ""
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var manifest_path := OS.get_environment("ONE_LIFE_CURRENT_CHARACTER_MANIFEST").strip_edges()
	if manifest_path.is_empty():
		_fail("MANIFEST_REQUIRED", "缺少当前两角色验收清单")
		return
	var manifest_file := FileAccess.open(manifest_path, FileAccess.READ)
	if not manifest_file:
		_fail("MANIFEST_OPEN_FAILED", "无法读取当前两角色验收清单")
		return
	var parsed: Variant = JSON.parse_string(manifest_file.get_as_text())
	manifest_file.close()
	if not parsed is Dictionary:
		_fail("MANIFEST_INVALID", "当前两角色验收清单不是对象")
		return
	manifest = parsed
	result_path = str(manifest.get("resultPath", ""))
	root.size = Vector2i(1280, 720)
	game = load("res://scenes/game_root.tscn").instantiate()
	root.add_child(game)
	var deadline := Time.get_ticks_msec() + TIMEOUT_MILLISECONDS
	while (game.network == null or game.network.access_token.is_empty() or game.character_catalogs.is_empty()) and Time.get_ticks_msec() < deadline:
		await process_frame
	if game.network == null or game.network.access_token.is_empty():
		_fail("SESSION_TIMEOUT", "真实 Godot 没有取得玩家会话")
		return

	var life_id := str(manifest.get("lifeId", ""))
	game.network.connect_life(life_id)
	while _snapshot_life_id() != life_id and Time.get_ticks_msec() < deadline:
		await process_frame
	if _snapshot_life_id() != life_id:
		_fail("SNAPSHOT_TIMEOUT", "真实 Godot 没有载入当前人生")
		return

	var samples: Array = manifest.get("characters", [])
	if samples.size() != 2:
		_fail("CHARACTER_COUNT", "当前人生验收清单必须恰有两名角色")
		return
	var checked: Array[Dictionary] = []
	for sample_value in samples:
		if not sample_value is Dictionary:
			_fail("SAMPLE_INVALID", "当前角色验收条目不是对象")
			return
		var sample: Dictionary = sample_value
		var character_id := str(sample.get("characterId", ""))
		var character: Dictionary = game._character_snapshot(character_id)
		if character.is_empty():
			_fail("CHARACTER_MISSING", "玩家快照缺少当前角色 %s" % character_id)
			return
		var identity: Dictionary = character.get("identity", {})
		if str(identity.get("name", "")) != str(sample.get("name", "")):
			_fail("NAME_MISMATCH", "当前角色姓名与验收清单不一致")
			return
		if str(character.get("detailAccess", "")) != str(sample.get("detailAccess", "")):
			_fail("DETAIL_ACCESS", "%s 的资料权限投影不正确" % sample.get("name", "角色"))
			return

		if str(character.get("detailAccess", "")) == "full":
			if str(identity.get("sexAtBirth", "")) != "female" or identity.get("birthAt") == null:
				_fail("SELF_IDENTITY", "玩家自己的正式性别或出生日期没有下发")
				return
			var appearance: Variant = character.get("profile", {}).get("appearance")
			if not appearance is Dictionary or int(appearance.get("version", 0)) != 2:
				_fail("APPEARANCE_V2", "用户没有读到结构化外貌 v2")
				return
			if character.get("bodyParts", []).size() != 81 or character.get("skills", []).size() != 6:
				_fail("FULL_NUMERIC_DETAILS", "用户的身体或技能数值没有完整下发")
				return
			var has_complete_body_measurements := false
			for body_value in character.get("bodyParts", []):
				if body_value is Dictionary and str(body_value.get("definitionKey", "")) == "body":
					has_complete_body_measurements = body_value.get("lengthMm") != null \
						and body_value.get("widthMm") != null and body_value.get("thicknessMm") != null \
						and body_value.get("weightGrams") != null
					break
			if not has_complete_body_measurements:
				_fail("BODY_MEASUREMENTS", "新用户没有完整整体身体测量")
				return
		else:
			if identity.get("sexAtBirth") != null or identity.get("birthAt") != null \
				or character.get("profile", {}).get("appearance") != null or not character.get("bodyParts", []).is_empty():
				_fail("PRIVACY_LEAK", "自主角色的精确外貌或身体数值被越权下发")
				return

		game._on_character_clicked(character_id)
		while not _observation_matches(character_id) and Time.get_ticks_msec() < deadline:
			await process_frame
		if not _observation_matches(character_id):
			_fail("OBSERVATION_TIMEOUT", "%s 没有取得当前感官回执" % sample.get("name", "角色"))
			return

		var panel = game.character_detail_panel
		panel._open_detail_page()
		panel._select_section("overview")
		var overview_text := str(panel._detail_text.text)
		if not overview_text.contains("人物状态") or not overview_text.contains("可观察资料"):
			_fail("OVERVIEW_SECTIONS", "%s 的总览没有人物状态或可观察资料" % sample.get("name", "角色"))
			return
		if str(character.get("detailAccess", "")) == "full":
			if not overview_text.contains("性别  女") or not overview_text.contains("年龄  %d 岁" % int(sample.get("age", -1))):
				_fail("IDENTITY_PAGE", "用户的女性身份或年龄没有显示在总览")
				return
		elif overview_text.contains("出生日期") or overview_text.contains("\n年龄  "):
			_fail("OBSERVED_IDENTITY_LEAK", "其他人物总览显示了当前观察无法确认的精确出生资料")
			return
		var summary_text := str(panel._summary_text.text)
		if not summary_text.contains("可观察资料") or not summary_text.contains("气味") or not summary_text.contains("可见随身物"):
			_fail("SUMMARY_OBSERVABLE", "%s 的人物摘要没有直接显示第一印象、气味和可见随身物" % sample.get("name", "角色"))
			return
		if summary_text.contains("位置") or summary_text.contains("权限"):
			_fail("SUMMARY_TECHNICAL_COPY", "%s 的人物摘要仍显示坐标或资料权限" % sample.get("name", "角色"))
			return
		if summary_text.contains("•"):
			_fail("SUMMARY_BULLET", "%s 的人物摘要仍显示已经取消的列表圆点" % sample.get("name", "角色"))
			return
		panel._select_section("observable")
		var observable_text := str(panel._detail_text.text)
		if not observable_text.contains("气味") or not observable_text.contains("声音") or not observable_text.contains("可见随身物"):
			_fail("SENSE_SECTIONS", "%s 的可观察页没有完整气味与声音区域" % sample.get("name", "角色"))
			return
		if not panel._summary.visible or not panel._detail.visible or not str(panel._breadcrumb.text).contains(str(sample.get("name", ""))):
			_fail("EXPANSION_NAVIGATION", "%s 的横向展开或面包屑没有保留人物摘要" % sample.get("name", "角色"))
			return
		if observable_text.contains("front_lower_leg") or observable_text.contains("movement_body") or observable_text.contains("body_surface") \
			or observable_text.contains("来源强度") or observable_text.contains("感知强度") or observable_text.contains("结构化外貌"):
			_fail("INTERNAL_KEY_VISIBLE", "%s 的可观察页仍暴露内部协议键" % sample.get("name", "角色"))
			return
		if str(character.get("detailAccess", "")) == "full":
			panel._select_section("body")
			var body_text := str(panel._detail_text.text)
			if not body_text.contains("整体测量") or not body_text.contains("身高 164.8cm") or body_text.contains("身高 未知"):
				_fail("BODY_PAGE_SUMMARY", "新用户的整体身体测量没有优先显示")
				return
			panel._select_section("skills")
			var skill_text := str(panel._detail_text.text)
			if not skill_text.contains("技能目录（58）") or not skill_text.contains("尚未定型"):
				_fail("LAZY_SKILL_PAGE", "新角色的 6 项基础技能和未定型技能没有按完整目录展示")
				return
		panel._select_section("overview")

		for _layout_frame in range(3):
			await process_frame
		await RenderingServer.frame_post_draw
		var screenshot_path := str(sample.get("screenshotPath", ""))
		var save_error := root.get_texture().get_image().save_png(screenshot_path)
		if save_error != OK:
			_fail("SCREENSHOT_FAILED", "无法保存当前角色截图：%s" % error_string(save_error))
			return
		checked.append({
			"characterId": character_id,
			"name": str(identity.get("name", "")),
			"age": int(sample.get("age", -1)),
			"sexAtBirth": identity.get("sexAtBirth"),
			"detailAccess": str(character.get("detailAccess", "")),
			"bodyPartCount": character.get("bodyParts", []).size(),
			"olfactoryDetected": bool(game.selected_observation.get("olfactory", {}).get("detected", false)),
			"screenshotPath": screenshot_path,
		})

	_write_result({"ok": true, "checked": checked})
	finished = true
	print("GODOT_CURRENT_CHARACTER_OBSERVABLES_OK checked=%d" % checked.size())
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
	if result_path.is_empty():
		return
	var file := FileAccess.open(result_path, FileAccess.WRITE)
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
