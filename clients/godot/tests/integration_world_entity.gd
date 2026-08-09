extends SceneTree

const SCREENSHOT_PATH := "D:/One Life/var/godot/world-entity-flow.png"
const HELD_RING_SCREENSHOT_PATH := "D:/One Life/var/godot/held-ring-appearance.png"
const CHARACTER_OBSERVATION_SCREENSHOT_PATH := "D:/One Life/var/godot/character-observation.png"
const CHARACTER_APPEARANCE_EDITOR_SCREENSHOT_PATH := "D:/One Life/var/godot/character-appearance-editor.png"
const CONCEALED_INVENTORY_SCREENSHOT_PATH := "D:/One Life/var/godot/concealed-inventory.png"
const TIMEOUT_MILLISECONDS := 240_000

var game: Node
var finished := false
var created_life_id := ""

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	game = load("res://scenes/game_root.tscn").instantiate()
	root.add_child(game)
	game.network.life_created.connect(func(response: Dictionary) -> void:
		created_life_id = str(response.get("life", {}).get("id", ""))
	)
	var deadline := Time.get_ticks_msec() + TIMEOUT_MILLISECONDS
	if not await _wait_until(func() -> bool: return not game.network.access_token.is_empty(), deadline):
		_fail("SESSION_TIMEOUT", "没有取得隔离验收服务的玩家会话")
		return
	game.network.request_character_catalogs()
	if not await _wait_until(func() -> bool: return not game.character_catalogs.is_empty(), deadline):
		_fail("CATALOG_TIMEOUT", "没有读取角色创建目录")
		return

	game.life_creation_panel.life_name_edit.text = "权威世界实体真实验收"
	for form_value in game.life_creation_panel.character_forms:
		var form: Dictionary = form_value
		for skill_value in form.get("skills", []):
			var skill: Dictionary = skill_value
			if str(skill.get("key", "")) in ["walking", "lifting", "searching", "literacy"]:
				(skill.get("level") as SpinBox).value = 10
	var characters: Array = []
	for form_value in game.life_creation_panel.character_forms:
		characters.append(game.life_creation_panel._character_request(form_value))
	game._create_life({"lifeName": "权威世界实体真实验收", "characters": characters})
	if not await _wait_until(Callable(self, "_created_snapshot_loaded"), deadline):
		_fail("SNAPSHOT_TIMEOUT", "新人生没有载入正式玩家快照")
		return

	var actor_id: String = game._player_character_id()
	game._on_object_clicked("cabinet")
	game._object_action("open_entity")
	if not await _wait_until(func() -> bool: return game.error_panel.visible and game.error_label.text.contains("太远"), deadline):
		_fail("DISTANCE_ERROR_MISSING", "距离过远错误没有显示")
		return
	await create_timer(1.0).timeout
	if not game.error_panel.visible:
		_fail("DISTANCE_ERROR_TOO_SHORT", "距离过远错误没有稳定保留至少一秒")
		return

	game.network.send_command(PlayerProtocol.command("set_time_scale", {"selectedTimeScale": 2}))
	game.network.send_command(PlayerProtocol.command("move", {"request": {
		"actorId": actor_id,
		"mode": "walk",
		"effort": "maximum",
		"target": {"xMeters": 8.0, "yMeters": 6.0},
		"waypoints": [],
	}}))
	await create_timer(0.35).timeout
	game.network.send_command(PlayerProtocol.command("move", {"request": {
		"actorId": actor_id,
		"mode": "walk",
		"effort": "maximum",
		"target": {"xMeters": 3.0, "yMeters": 3.2},
		"waypoints": [],
	}}))
	if not await _wait_until(func() -> bool: return _player_near(Vector2(3.0, 3.2), 0.2), deadline):
		_fail("REPLAN_TIMEOUT", "新移动命令没有从当前位置立即替换旧路线")
		return

	game._on_object_clicked("small_ring")
	game._object_action("pick_up")
	if not await _wait_until(func() -> bool: return str(_object_runtime("small_ring").get("carrierCharacterId", "")) == actor_id, deadline):
		_fail("RING_PICKUP_TIMEOUT", "戒指没有进入角色随身物品")
		return
	game._on_character_clicked(actor_id)
	if not await _wait_until(func() -> bool:
		var text: String = game.character_detail_panel._observable_text()
		var carried_text: String = game.character_detail_panel._items_text()
		return game.character_detail_panel.visible and carried_text.contains("当前实际携带") \
			and carried_text.contains("小戒指") \
			and text.contains("视觉档位  极近") and text.contains("一个身形匀称的人") \
			and text.contains("当前可见随身物") and text.contains("小戒指"), deadline):
		_fail("CHARACTER_OBSERVATION_MISSING", "角色卡没有显示四层人物外貌和独立计算的可见随身物品")
		return
	if DisplayServer.get_name() != "headless":
		await process_frame
		await RenderingServer.frame_post_draw
		var character_screenshot_error := root.get_texture().get_image().save_png(CHARACTER_OBSERVATION_SCREENSHOT_PATH)
		if character_screenshot_error != OK:
			_fail("CHARACTER_SCREENSHOT_FAILED", error_string(character_screenshot_error))
			return
	game._open_character_appearance_editor()
	if not await _wait_until(func() -> bool:
		return game.appearance_dialog.visible \
			and not (game.appearance_fields.get("silhouette") as LineEdit).text.is_empty() \
			and not (game.appearance_fields.get("intimate") as TextEdit).text.is_empty(), deadline):
		_fail("CHARACTER_APPEARANCE_EDITOR_MISSING", "角色外貌补录/编辑弹窗没有载入正式四层资料")
		return
	if DisplayServer.get_name() != "headless":
		await process_frame
		await RenderingServer.frame_post_draw
		var appearance_editor_screenshot_error := root.get_texture().get_image().save_png(CHARACTER_APPEARANCE_EDITOR_SCREENSHOT_PATH)
		if appearance_editor_screenshot_error != OK:
			_fail("CHARACTER_APPEARANCE_EDITOR_SCREENSHOT_FAILED", error_string(appearance_editor_screenshot_error))
			return
	game.appearance_dialog.hide()
	game._open_character_item("small_ring")
	if not await _wait_until(func() -> bool:
		var text: String = game.selection_details.get_parsed_text()
		return text.contains("极近") and text.contains("0.02kg") \
			and text.contains("它是一枚金色戒指") and text.contains("三道相互平行的波浪纹"), deadline):
		_fail("HELD_ITEM_CARD_MISSING", "随身物品卡没有显示极近观察与正式质量")
		return
	var held_ring_text: String = game.selection_details.get_parsed_text()
	if held_ring_text.contains("地面") or held_ring_text.contains("地上"):
		_fail("HELD_RING_GROUND_TEXT", "随身戒指仍显示了地面位置文案")
		return
	if not held_ring_text.contains("它是一枚金色戒指") or not held_ring_text.contains("三道相互平行的波浪纹"):
		_fail("HELD_RING_DETAILS_VAGUE", "随身戒指没有显示直接且具体的近距外貌")
		return
	if not game.selection_details.text.contains("[color=#8a6b35]自己的右手里[/color]拿着"):
		_fail("HELD_RING_LOCATION_COLOR", "随身戒指的位置片段没有与本体外貌分色")
		return
	if DisplayServer.get_name() != "headless":
		await process_frame
		await RenderingServer.frame_post_draw
		var ring_screenshot_error := root.get_texture().get_image().save_png(HELD_RING_SCREENSHOT_PATH)
		if ring_screenshot_error != OK:
			_fail("HELD_RING_SCREENSHOT_FAILED", error_string(ring_screenshot_error))
			return
	game._on_object_clicked("small_backpack")
	game._object_action("pick_up")
	if not await _wait_until(func() -> bool:
		var state := _object_runtime("small_backpack")
		return str(state.get("carrierCharacterId", "")) == actor_id \
			and str(state.get("locationProjection", {}).get("relation", "")) == "held", deadline):
		_fail("BACKPACK_PICKUP_TIMEOUT", "背包没有进入空闲手部槽位")
		return
	game._object_action("equip_item")
	if not await _wait_until(func() -> bool:
		var location: Dictionary = _object_runtime("small_backpack").get("locationProjection", {})
		return str(location.get("relation", "")) == "equipped" and str(location.get("slotKey", "")) == "back", deadline):
		_fail("BACKPACK_EQUIP_TIMEOUT", "背包没有通过正式穿戴槽进入角色背部")
		return
	game._object_action("open_entity")
	if not await _wait_until(func() -> bool: return bool(_object_runtime("small_backpack").get("state", {}).get("isOpen", false)), deadline):
		_fail("BACKPACK_OPEN_TIMEOUT", "背包没有完成打开状态")
		return
	game._on_object_clicked("small_ring")
	game._object_action("stow_item")
	var backpack_target := -1
	for index in range(game.relation_action_targets.size()):
		if str(game.relation_action_targets[index].get("targetContainerObjectKey", "")) == "small_backpack":
			backpack_target = index
			break
	if backpack_target < 0:
		_fail("BACKPACK_TARGET_MISSING", "收纳菜单没有列出背包正式容器槽")
		return
	game._on_relation_action_selected(backpack_target)
	if not await _wait_until(func() -> bool:
		var state := _object_runtime("small_ring")
		var location: Dictionary = state.get("locationProjection", {})
		return str(location.get("parentObjectKey", "")) == "small_backpack" \
			and str(state.get("observationExposure", "")) == "partially_exposed", deadline):
		_fail("RING_BACKPACK_STOW_TIMEOUT", "戒指没有进入打开背包，或没有得到部分遮挡门槛")
		return
	game._on_object_clicked("small_backpack")
	game._object_action("close_entity")
	if not await _wait_until(func() -> bool:
		var state := _object_runtime("small_ring")
		return str(state.get("observationExposure", "")) == "concealed" \
			and str(state.get("projectionVisibility", "")) == "hidden", deadline):
		_fail("CLOSED_BACKPACK_EXPOSURE_INVALID", "背包关闭后没有沿父链完全遮挡戒指")
		return
	game._on_character_clicked(actor_id)
	if not await _wait_until(func() -> bool:
		var carried_text: String = game.character_detail_panel._items_text()
		var observable_text: String = game.character_detail_panel._observable_text()
		return game.character_detail_panel.visible \
			and carried_text.contains("小戒指") and carried_text.contains("完全遮挡") \
			and not observable_text.contains("[b]当前可见随身物[/b]\n• 小戒指"), deadline):
		_fail("FORMAL_INVENTORY_VISUAL_SPLIT_INVALID", "实际携带列表没有保留被遮挡戒指，或人物视觉资料泄漏了它")
		return
	game._open_character_item("small_ring")
	if not await _wait_until(func() -> bool:
		var text: String = game.selection_details.get_parsed_text()
		return text.contains("小帆布背包 / 主仓") and text.contains("完全遮挡") \
			and text.contains("被衣物或容器完全遮挡") and not text.contains("正在读取"), deadline):
		_fail("NESTED_ITEM_CARD_LOCATION_MISSING", "被遮挡物品卡没有显示正式父容器与槽位")
		return
	if DisplayServer.get_name() != "headless":
		await process_frame
		await RenderingServer.frame_post_draw
		var concealed_inventory_screenshot_error := root.get_texture().get_image().save_png(CONCEALED_INVENTORY_SCREENSHOT_PATH)
		if concealed_inventory_screenshot_error != OK:
			_fail("CONCEALED_INVENTORY_SCREENSHOT_FAILED", error_string(concealed_inventory_screenshot_error))
			return
	game._on_object_clicked("small_backpack")
	game._object_action("open_entity")
	if not await _wait_until(func() -> bool: return bool(_object_runtime("small_backpack").get("state", {}).get("isOpen", false)), deadline):
		_fail("BACKPACK_REOPEN_TIMEOUT", "背包没有重新打开")
		return
	game._on_object_clicked("small_ring")
	game._object_action("take_out_item")
	if not await _wait_until(func() -> bool:
		var location: Dictionary = _object_runtime("small_ring").get("locationProjection", {})
		return str(location.get("relation", "")) == "held" and str(location.get("parentCharacterId", "")) == actor_id, deadline):
		_fail("BACKPACK_TAKE_OUT_TIMEOUT", "戒指没有从背包回到空闲手部")
		return
	game._on_object_clicked("small_backpack")
	game._object_action("unequip_item")
	if not await _wait_until(func() -> bool:
		return str(_object_runtime("small_backpack").get("locationProjection", {}).get("relation", "")) == "held", deadline):
		_fail("BACKPACK_UNEQUIP_TIMEOUT", "背包没有从背部回到手部")
		return
	game._object_action("put_down")
	if not await _wait_until(func() -> bool: return _relation_is_empty(_object_runtime("small_backpack").get("carrierCharacterId", null)), deadline):
		_fail("BACKPACK_DROP_TIMEOUT", "背包没有从角色身上放回世界空间")
		return
	game._on_ground_clicked(Vector2(4.0, 4.0), false)
	if not await _wait_until(func() -> bool: return _player_near(Vector2(4.0, 4.0), 0.2), deadline):
		_fail("LOADED_MOVE_TIMEOUT", "普通移动没有携带随身物品到达新位置")
		return
	var ring_position: Dictionary = _object_runtime("small_ring").get("position", {})
	if Vector2(float(ring_position.get("xMeters", 0.0)), float(ring_position.get("yMeters", 0.0))).distance_to(_player_position()) > 0.05:
		_fail("RING_DID_NOT_FOLLOW", "随身物品没有跟随角色正式位置")
		return
	if _has_movement_lifecycle_message():
		_fail("MOVEMENT_NOTICE_REMAINS", "普通移动仍向玩家消息流追加了开始或完成提示")
		return
	game._on_object_clicked("small_ring")
	game._object_action("put_down")
	if not await _wait_until(func() -> bool: return _relation_is_empty(_object_runtime("small_ring").get("carrierCharacterId", null)), deadline):
		_fail("AUTO_DROP_TIMEOUT", "无坐标放下没有选择角色附近的合法位置")
		return

	var route_start := _player_position()
	game.network.send_command(PlayerProtocol.command("move", {"request": {
		"actorId": actor_id,
		"mode": "walk",
		"effort": "maximum",
		"target": {"xMeters": 6.5, "yMeters": 2.2},
		"waypoints": [],
	}}))
	if not await _wait_until(func() -> bool: return _remaining_route_is_trimmed(actor_id, route_start), deadline):
		_fail("ROUTE_NOT_TRIMMED", "蚂蚁线没有随角色移动裁掉已经走过的部分")
		return
	if not await _wait_until(func() -> bool: return _player_near(Vector2(6.5, 2.2), 0.2), deadline):
		_fail("MOVE_TO_BOX_TIMEOUT", "玩家没有到达木箱可触及位置")
		return
	game.network.send_command(PlayerProtocol.command("set_time_scale", {"selectedTimeScale": 2}))
	game._on_object_clicked("movable_box")
	if not game.action_buttons["move_object_to"].visible or game.action_buttons["pick_up"].visible:
		_fail("DRAG_BUTTONS_INVALID", "重物卡没有显示拖动入口，或错误显示了拿起入口")
		return
	game._object_action("move_object_to")
	if game.pending_object_move_key != "movable_box":
		_fail("DRAG_TARGET_MODE_MISSING", "拖动按钮没有进入目标点选择模式")
		return
	game._on_ground_clicked(Vector2(7.0, 4.0), false)
	if not await _wait_until(func() -> bool: return str(_object_state("movable_box").get("movingByCharacterId", "")) == actor_id, deadline):
		_fail("DRAG_ATTACH_TIMEOUT", "拖动开始后木箱没有建立临时移动关系")
		return
	if not _active_drag_occupies_hands(actor_id):
		_fail("DRAG_HANDS_FREE", "拖动期间没有占用角色手部通道")
		return
	if not await _wait_until(Callable(self, "_box_drag_completed"), deadline):
		_fail("DRAG_COMPLETE_TIMEOUT", "木箱没有到达目标或拖动结束后仍与角色绑定")
		return

	game.network.send_command(PlayerProtocol.command("set_time_scale", {"selectedTimeScale": 2}))
	game.network.send_command(PlayerProtocol.command("move", {"request": {
		"actorId": actor_id,
		"mode": "walk",
		"effort": "maximum",
		"target": {"xMeters": 8.2, "yMeters": 7.3},
		"waypoints": [],
	}}))
	if not await _wait_until(Callable(self, "_player_reached_cabinet"), deadline):
		_fail("MOVE_TIMEOUT", "玩家没有走到柜体可触及位置")
		return
	game.network.send_command(PlayerProtocol.command("set_time_scale", {"selectedTimeScale": 1}))

	if _projected_object("paper_note") != null:
		_fail("NOTE_VISIBLE_TOO_EARLY", "关闭柜体时纸条已经进入 Godot 可见物件集")
		return
	game._on_object_clicked("cabinet")
	if game.action_buttons.has("look"):
		_fail("LOOK_BUTTON_REMAINS", "选中即观察后仍残留重复观察按钮")
		return
	if not await _wait_until(func() -> bool: return game.selection_details.text.contains("当前可见") and game.selection_details.text.contains("柜体"), deadline):
		_fail("CABINET_OBSERVATION_MISSING", "选中柜体后没有显示当前四层可见资料")
		return
	var cabinet_position := Vector2(8.5, 8.3)
	var spatial_before_face: Dictionary = game._player_spatial()
	var expected_facing := rad_to_deg(atan2(
		cabinet_position.y - float(spatial_before_face.get("yMeters", 0.0)),
		cabinet_position.x - float(spatial_before_face.get("xMeters", 0.0)),
	))
	if expected_facing < 0.0:
		expected_facing += 360.0
	game._object_action("face")
	if not await _wait_until(func() -> bool: return absf(_angle_difference(float(game._player_spatial().get("facingDegrees", 0.0)), expected_facing)) < 1.0, deadline):
		_fail("FACE_DID_NOT_APPLY", "转向没有改变服务端正式朝向")
		return
	if not await _wait_until(func() -> bool: return game.error_panel.visible and game.error_label.text.contains("转向已完成"), deadline):
		_fail("FACE_RESULT_MISSING", "转向完成后没有玩家可见结果")
		return
	if not game.action_buttons["open_entity"].visible or game.action_buttons["search_container"].visible:
		_fail("CABINET_BUTTONS_CLOSED", "关闭柜体的能力按钮不正确")
		return
	game._object_action("open_entity")
	if not await _wait_until(func() -> bool: return _object_state("cabinet").get("isOpen") == true, deadline):
		_fail("OPEN_TIMEOUT", "Godot 打开命令没有完成")
		return
	if _projected_object("paper_note") != null:
		_fail("NOTE_VISIBLE_BEFORE_SEARCH", "柜体打开但尚未搜索时纸条已经可见")
		return

	game._on_object_clicked("cabinet")
	if not game.action_buttons["search_container"].visible:
		_fail("SEARCH_BUTTON_MISSING", "打开柜体后没有显示搜索入口")
		return
	game._object_action("search_container")
	if not await _wait_until(func() -> bool: return game.selection_details.text.contains("正在搜索"), deadline):
		_fail("SEARCH_PROGRESS_MISSING", "搜索期间物件卡没有显示进度")
		return
	if not await _wait_until(Callable(self, "_search_revealed_note"), deadline):
		_fail("SEARCH_TIMEOUT", "搜索完成后纸条没有进入 Godot 可见物件集；%s" % _search_debug_state())
		return
	if not await _wait_until(func() -> bool: return game.error_panel.visible and game.error_label.text.contains("发现了一张折叠纸条"), deadline):
		_fail("SEARCH_RESULT_MISSING", "搜索完成后没有显示发现结果")
		return

	game._on_object_clicked("cabinet")
	game._object_action("close_entity")
	if not await _wait_until(func() -> bool: return _projected_object("paper_note") == null, deadline):
		_fail("CLOSE_HIDE_TIMEOUT", "关闭柜体后纸条没有退出 Godot 可见物件集")
		return
	game._on_object_clicked("cabinet")
	game._object_action("open_entity")
	if not await _wait_until(func() -> bool: return _projected_object("paper_note") != null, deadline):
		_fail("REOPEN_REVEAL_TIMEOUT", "已发现纸条在重开柜体后没有恢复可见")
		return

	game._on_object_clicked("paper_note")
	if not game.action_buttons["open_entity"].visible:
		_fail("NOTE_OPEN_BUTTON_MISSING", "折叠纸条没有显示展开入口")
		return
	game._object_action("open_entity")
	if not await _wait_until(func() -> bool: return _object_state("paper_note").get("isOpen") == true, deadline):
		_fail("NOTE_OPEN_TIMEOUT", "Godot 展开纸条命令没有完成")
		return
	if not await _wait_until(func() -> bool: return game.error_panel.visible and game.error_label.text.contains("纸条已展开"), deadline):
		_fail("NOTE_OPEN_RESULT_MISSING", "展开纸条后没有显示完成结果")
		return

	var screenshot_evidence := "headless-skipped"
	if DisplayServer.get_name() != "headless":
		await process_frame
		await RenderingServer.frame_post_draw
		var save_error := root.get_texture().get_image().save_png(SCREENSHOT_PATH)
		if save_error != OK:
			_fail("SCREENSHOT_FAILED", error_string(save_error))
			return
		screenshot_evidence = SCREENSHOT_PATH
	finished = true
	print("GODOT_WORLD_ENTITY_OK life=%s inventory=true character_observation=true appearance_protocol=true movement_silent=true route_trim=true replan=true drag_separate=true cabinet_open=true searched=true note_visible=true note_open=true screenshot=%s" % [
		created_life_id,
		screenshot_evidence,
	])
	game.network.close_session()
	quit(0)

func _wait_until(predicate: Callable, deadline: int) -> bool:
	while Time.get_ticks_msec() < deadline:
		if predicate.call():
			return true
		await process_frame
	return false

func _created_snapshot_loaded() -> bool:
	return not created_life_id.is_empty() and str(game.current_snapshot.get("life", {}).get("life", {}).get("id", "")) == created_life_id

func _player_reached_cabinet() -> bool:
	return _player_near(Vector2(8.2, 7.3), 0.2)

func _player_position() -> Vector2:
	var spatial: Dictionary = game._player_spatial()
	return Vector2(float(spatial.get("xMeters", 0.0)), float(spatial.get("yMeters", 0.0)))

func _player_near(target: Vector2, tolerance: float) -> bool:
	return _player_position().distance_to(target) < tolerance

func _box_drag_completed() -> bool:
	var runtime := _object_runtime("movable_box")
	var position: Dictionary = runtime.get("position", {})
	var box_position := Vector2(float(position.get("xMeters", 0.0)), float(position.get("yMeters", 0.0)))
	return box_position.distance_to(Vector2(7.0, 4.0)) < 0.15 \
		and _relation_is_empty(runtime.get("carrierCharacterId", null)) \
		and _relation_is_empty(runtime.get("state", {}).get("movingByCharacterId", null)) \
		and box_position.distance_to(_player_position()) > 0.3

func _relation_is_empty(value: Variant) -> bool:
	return value == null or str(value).is_empty()

func _active_drag_occupies_hands(actor_id: String) -> bool:
	for value in game.current_snapshot.get("runtime", {}).get("actions", []):
		if value is Dictionary \
			and str(value.get("actorId", "")) == actor_id \
			and str(value.get("actionKey", "")) == "move_object_to" \
			and str(value.get("status", "")) in ["planned", "running"]:
			return float(value.get("occupiedChannels", {}).get("hands", 0.0)) >= 1.0
	return false

func _has_movement_lifecycle_message() -> bool:
	for value in game.current_snapshot.get("conversation", {}).get("messages", []):
		if value is Dictionary and str(value.get("type", "")) == "action":
			var content := str(value.get("content", ""))
			if content.begins_with("移动行动") or content.begins_with("跑步行动"):
				return true
	return false

func _remaining_route_is_trimmed(actor_id: String, original_start: Vector2) -> bool:
	for action_value in game.current_snapshot.get("runtime", {}).get("actions", []):
		if not action_value is Dictionary or str(action_value.get("actorId", "")) != actor_id:
			continue
		var path_id := str(action_value.get("pathId", ""))
		for path_value in game.current_snapshot.get("runtime", {}).get("movementPaths", []):
			if not path_value is Dictionary or str(path_value.get("id", "")) != path_id:
				continue
			var duration := maxf(0.001, float(action_value.get("durationWorldSeconds", 0.001)))
			var elapsed: float = game.world._visual_action_progress(action_value) * float(path_value.get("estimatedWorldSeconds", duration))
			var remaining: PackedVector2Array = game.world._remaining_path_positions(path_value.get("points", []), elapsed)
			if remaining.size() < 2:
				return false
			var visual: Dictionary = game.world._visual_spatial(actor_id)
			var visual_position := Vector2(float(visual.get("xMeters", 0.0)), float(visual.get("yMeters", 0.0)))
			return remaining[0].distance_to(original_start) > 0.05 and remaining[0].distance_to(visual_position) < 0.08
	return false

func _search_revealed_note() -> bool:
	return _object_state("cabinet").get("searched") == true and _projected_object("paper_note") != null

func _search_debug_state() -> String:
	var search_actions: Array = []
	for value in game.current_snapshot.get("runtime", {}).get("actions", []):
		if value is Dictionary and str(value.get("actionKey", "")) == "search_container":
			search_actions.append(value)
	return "clock=%s cabinet=%s note=%s actions=%s" % [
		JSON.stringify(game.current_snapshot.get("runtime", {}).get("clock", {})),
		JSON.stringify(_object_runtime("cabinet")),
		JSON.stringify(_object_runtime("paper_note")),
		JSON.stringify(search_actions),
	]

func _object_state(object_key: String) -> Dictionary:
	return _object_runtime(object_key).get("state", {})

func _object_runtime(object_key: String) -> Dictionary:
	for value in game.current_snapshot.get("runtime", {}).get("objectStates", []):
		if value is Dictionary and str(value.get("objectKey", "")) == object_key:
			return value
	return {}

func _projected_object(object_key: String) -> Variant:
	for value in game.world._scene_objects():
		if value is Dictionary and str(value.get("key", "")) == object_key:
			return value
	return null

func _angle_difference(first: float, second: float) -> float:
	return fposmod(first - second + 540.0, 360.0) - 180.0

func _fail(code: String, message: String) -> void:
	if finished:
		return
	finished = true
	push_error("%s：%s" % [code, message])
	if game and game.network:
		game.network.close_session()
	quit(1)
