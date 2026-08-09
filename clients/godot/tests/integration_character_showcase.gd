extends SceneTree

const TIMEOUT_MILLISECONDS := 180_000

var game: Node
var manifest: Dictionary = {}
var result_path := ""
var finished := false

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	var manifest_path := OS.get_environment("ONE_LIFE_CHARACTER_SHOWCASE_MANIFEST").strip_edges()
	if manifest_path.is_empty():
		_fail("MANIFEST_REQUIRED", "缺少十角色展示验收清单")
		return
	var manifest_file := FileAccess.open(manifest_path, FileAccess.READ)
	if not manifest_file:
		_fail("MANIFEST_OPEN_FAILED", "无法读取十角色展示验收清单")
		return
	var parsed: Variant = JSON.parse_string(manifest_file.get_as_text())
	manifest_file.close()
	if not parsed is Dictionary:
		_fail("MANIFEST_INVALID", "十角色展示验收清单不是对象")
		return
	manifest = parsed
	result_path = OS.get_environment("ONE_LIFE_CHARACTER_SHOWCASE_RESULT").strip_edges()
	if result_path.is_empty():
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
	if game.character_catalogs.get("skills", []).size() != 58:
		_fail("CATALOG_INCOMPLETE", "真实 Godot 没有加载完整 58 项技能目录")
		return

	var samples: Array = manifest.get("samples", [])
	var requested_ordinal := int(OS.get_environment("ONE_LIFE_CHARACTER_SHOWCASE_ORDINAL"))
	if requested_ordinal > 0:
		samples = samples.filter(func(value: Variant) -> bool:
			return value is Dictionary and int(value.get("ordinal", 0)) == requested_ordinal
		)
	var expected_count := 1 if requested_ordinal > 0 else 10
	if samples.size() != expected_count:
		_fail("SAMPLE_COUNT", "本次展示验收角色数量应为 %d" % expected_count)
		return
	var checked: Array[Dictionary] = []
	for sample_value in samples:
		if not sample_value is Dictionary:
			_fail("SAMPLE_INVALID", "展示验收角色条目不是对象")
			return
		var sample: Dictionary = sample_value
		var life_id := str(sample.get("lifeId", ""))
		var character_id := str(sample.get("characterId", ""))
		game.network.connect_life(life_id)
		while _snapshot_life_id() != life_id and Time.get_ticks_msec() < deadline:
			await process_frame
		if _snapshot_life_id() != life_id:
			_fail("SNAPSHOT_TIMEOUT", "没有载入角色 %s 所属人生" % character_id)
			return
		var character: Dictionary = game._character_snapshot(character_id)
		if character.is_empty():
			_fail("CHARACTER_MISSING", "玩家快照缺少角色 %s" % character_id)
			return
		if str(character.get("detailAccess", "")) != "full":
			_fail("DETAIL_ACCESS", "验收角色没有本人完整资料权限")
			return
		var appearance: Variant = character.get("profile", {}).get("appearance")
		if not appearance is Dictionary or int(appearance.get("version", 0)) != 2:
			_fail("APPEARANCE_V2", "验收角色没有结构化外貌 v2")
			return
		if character.get("skills", []).size() != 58:
			_fail("SKILL_COUNT", "验收角色没有 58 项已定型技能")
			return
		if character.get("decisionTendencies", []).size() != 6 or character.get("bodyParts", []).is_empty():
			_fail("NUMERIC_DETAILS", "验收角色的倾向或身体数值不完整")
			return
		var has_occupation := false
		for facet_value in character.get("facets", []):
			if facet_value is Dictionary and str(facet_value.get("facetKey", "")) == "occupation.primary":
				has_occupation = true
		if not has_occupation:
			_fail("OCCUPATION_MISSING", "验收角色没有已定型职业分面")
			return

		game._on_character_clicked(character_id)
		while not _observation_matches(character_id) and Time.get_ticks_msec() < deadline:
			await process_frame
		if not _observation_matches(character_id):
			_fail("OBSERVATION_TIMEOUT", "验收角色没有取得当前感官回执")
			return
		var olfactory: Dictionary = game.selected_observation.get("olfactory", {})
		if not bool(olfactory.get("detected", false)) or olfactory.get("contributions", []).is_empty():
			_fail("ODOR_MISSING", "验收角色没有来源型气味回执")
			return
		if game.selected_observation.get("audibleFromTarget", []).is_empty():
			_fail("SOUND_MISSING", "验收角色没有当前动作声音回执")
			return

		var panel = game.character_detail_panel
		panel._open_detail_page()
		panel._select_section("overview")
		if not panel._detail_text.text.contains(str(sample.get("occupation", ""))):
			_fail("OVERVIEW_OCCUPATION", "人物总览没有显示职业")
			return
		panel._select_section("skills")
		if not panel._detail_text.text.contains("技能目录（58）"):
			_fail("SKILL_PAGE", "技能页没有完整显示 58 项目录")
			return
		panel._select_section("body")
		if not panel._detail_text.text.contains("身体部位（"):
			_fail("BODY_PAGE", "身体页没有显示部位数值")
			return
		panel._select_section("attributes")
		if not panel._detail_text.text.contains("职业") or panel._detail_text.text.contains("character-foundation"):
			_fail("ATTRIBUTE_PAGE", "属性页没有显示职业分面")
			return
		panel._select_section("observable")
		var observable_text := str(panel._detail_text.text)
		if not observable_text.contains("外貌") or not observable_text.contains("气味") or not observable_text.contains("声音"):
			_fail("OBSERVABLE_PAGE", "可观察页没有同时显示外貌、气味和声音")
			return
		if observable_text.contains("front_lower_leg") or observable_text.contains("movement_body") or observable_text.contains("body_surface") \
			or observable_text.contains("来源强度") or observable_text.contains("结构化外貌"):
			_fail("INTERNAL_KEY_VISIBLE", "可观察页仍向玩家暴露内部协议键名")
			return
		var summary_text := str(panel._summary_text.text)
		if not summary_text.contains("可观察资料") or not summary_text.contains("气味") or not summary_text.contains("可见随身物"):
			_fail("SUMMARY_OBSERVABLE", "人物摘要没有直接显示可观察资料")
			return
		panel._select_section("overview")
		# 连续切换六个详情页会触发多层容器重新计算；等待多个真实帧，避免把中间布局当成验收截图。
		for _layout_frame in range(3):
			await process_frame
		await RenderingServer.frame_post_draw
		var screenshot_path := "%s/%02d-character.png" % [str(manifest.get("outputDirectory", "")), int(sample.get("ordinal", 0))]
		var save_error := root.get_texture().get_image().save_png(screenshot_path)
		if save_error != OK:
			_fail("SCREENSHOT_FAILED", "无法保存角色展示截图：%s" % error_string(save_error))
			return
		var attributes_screenshot_path := ""
		if int(sample.get("ordinal", 0)) == 1:
			panel._select_section("attributes")
			for _attributes_frame in range(3):
				await process_frame
			await RenderingServer.frame_post_draw
			attributes_screenshot_path = "%s/01-attributes.png" % str(manifest.get("outputDirectory", ""))
			var attributes_save_error := root.get_texture().get_image().save_png(attributes_screenshot_path)
			if attributes_save_error != OK:
				_fail("ATTRIBUTES_SCREENSHOT_FAILED", "无法保存属性页截图：%s" % error_string(attributes_save_error))
				return
		checked.append({
			"ordinal": int(sample.get("ordinal", 0)),
			"lifeId": life_id,
			"characterId": character_id,
			"name": str(character.get("identity", {}).get("name", "")),
			"occupation": str(sample.get("occupation", "")),
			"skillCount": character.get("skills", []).size(),
			"componentCount": appearance.get("componentInstances", []).size(),
			"odorContributionCount": olfactory.get("contributions", []).size(),
			"audibleEventCount": game.selected_observation.get("audibleFromTarget", []).size(),
			"screenshotPath": screenshot_path,
			"attributesScreenshotPath": attributes_screenshot_path,
		})

	_write_result({"ok": true, "checked": checked})
	finished = true
	print("GODOT_CHARACTER_SHOWCASE_OK checked=%d" % checked.size())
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
