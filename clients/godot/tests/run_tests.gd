extends SceneTree

var failures: Array[String] = []

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	_test_protocol()
	_test_save_selection()
	_test_hud_contract()
	await _test_world_nodes()
	if failures.is_empty():
		print("GODOT_UNIT_TESTS_OK")
		quit(0)
	else:
		for failure in failures:
			push_error(failure)
		quit(1)

func _expect(condition: bool, message: String) -> void:
	if not condition:
		failures.append(message)

func _test_protocol() -> void:
	var identifier := PlayerProtocol.new_uuid()
	_expect(identifier.length() == 36, "UUID 长度必须为 36")
	_expect(identifier.substr(14, 1) == "4", "UUID 必须使用 v4 版本位")
	var command := PlayerProtocol.command("heartbeat")
	_expect(command.get("protocolVersion") == 14, "玩家命令必须携带协议版本")
	_expect(command.get("type") == "heartbeat", "玩家命令类型必须保留")
	var mismatch := PlayerProtocol.parse_server_message('{"protocolVersion":5,"type":"snapshot"}')
	_expect(mismatch.get("code") == "PROTOCOL_MISMATCH", "协议版本不一致必须显式失败")

func _test_save_selection() -> void:
	var session := NetworkSession.new()
	var recent_id := "00000000-0000-4000-8000-000000000011"
	var remembered_id := "00000000-0000-4000-8000-000000000012"
	var lives: Array = [
		{"id": recent_id, "status": "active"},
		{"id": remembered_id, "status": "active"},
	]
	session.preferred_life_id = remembered_id
	_expect(session.select_default_life_id(lives) == remembered_id, "启动时必须优先恢复上次成功载入的人生")
	session.preferred_life_id = "00000000-0000-4000-8000-000000000099"
	_expect(session.select_default_life_id(lives) == recent_id, "上次人生失效时必须回退到最近的活跃人生")
	var project_root := ProjectSettings.globalize_path("res://").path_join("../..").simplify_path()
	var release_path := project_root.path_join("clients/godot/builds/OneLife.exe")
	_expect(session.resolve_local_project_root(release_path) == project_root, "本地开发 EXE 必须能定位唯一项目启动器")
	session.free()

func _test_hud_contract() -> void:
	var game = preload("res://scripts/game_root.gd").new()
	game._build_hud()
	_expect(game._slot_display_name("both_hands") == "双手", "双手复合槽不得把内部键暴露给玩家")
	_expect(not game.action_buttons.has("look"), "选中物件就是观察，物件卡不得保留重复观察按钮")
	_expect(not game.action_buttons.has("face"), "物件卡不得保留意义不明的转向按钮")
	_expect(not game.action_buttons.has("stop_action"), "停止角色行动不得继续放在物件选项中")
	_expect(game.action_buttons.has("open_entity") and game.action_buttons.has("close_entity"), "物件卡必须提供开合实体按钮")
	_expect(game.action_buttons.has("move_object_to"), "重物卡必须提供拖动目标入口")
	game.current_snapshot = {
		"life": {"scene": {"objects": [{
			"key": "cabinet",
			"supportedActionKeys": ["open_entity", "close_entity", "search_container"],
		}]}},
		"runtime": {"objectStates": [{"objectKey": "cabinet", "state": {"isOpen": false}}]},
	}
	game.selected_object_key = "cabinet"
	game.selected_observation = {
		"target": {"kind": "scene_object", "key": "cabinet"},
		"visible": true,
		"tier": "near",
		"distanceMeters": 1.25,
		"description": {
			"placement": {"kind": "wall_side_ground", "text": "墙边的地上", "connector": "有"},
			"lines": [
				{"kind": "presence", "text": "一具深棕色长方柜体"},
				{"kind": "detail", "text": "柜体正面有一只横向抽屉和一枚黄铜拉环"},
			],
		},
		"facts": ["墙边的地上有一具深棕色长方柜体", "柜体正面有一只横向抽屉和一枚黄铜拉环"],
		"reasonCodes": ["visible"],
	}
	game._update_selection_actions(false)
	_expect(game.action_buttons["search_world_history"].visible, "任何选中物件都必须提供经历查询入口")
	_expect(game._object_details("cabinet").contains("当前可见 · 近 · 1.25m"), "物件卡必须显示当前四层观察档位和距离")
	_expect(game._object_details("cabinet").contains("柜体正面有一只横向抽屉和一枚黄铜拉环"), "物件卡必须直接显示服务端返回的本体事实")
	game.selected_world_history = {
		"target": {"kind": "object", "objectKey": "cabinet"},
		"displayName": "带抽屉柜体",
		"events": [{
			"summary": "前些年，沈延秋在基础房间修理过带抽屉柜体。最后让它恢复了原有用途。",
		}],
	}
	game._show_world_history(game.selected_world_history)
	_expect(game.world_history_panel.visible and game.world_history_text.text.contains("沈延秋"), "统一经历面板必须显示服务端共享事件反向索引的经历")
	_expect(game._object_details("cabinet").contains("[color=#8a6b35]墙边的地上[/color]有一具深棕色长方柜体"), "物件卡必须单独着色服务端位置片段")
	_expect(game.action_buttons["open_entity"].visible, "关闭的柜体必须显示打开按钮")
	_expect(not game.action_buttons["close_entity"].visible, "关闭的柜体不得显示关闭按钮")
	_expect(not game.action_buttons["search_container"].visible, "关闭的柜体不得显示搜索按钮")
	game.current_snapshot["runtime"]["objectStates"][0]["state"]["isOpen"] = true
	game._update_selection_actions(false)
	_expect(not game.action_buttons["open_entity"].visible, "打开的柜体不得重复显示打开按钮")
	_expect(game.action_buttons["close_entity"].visible, "打开的柜体必须显示关闭按钮")
	_expect(game.action_buttons["search_container"].visible, "打开的柜体才允许显示搜索按钮")
	game.current_snapshot["life"]["scene"]["objects"][0]["supportedActionKeys"] = ["search_container"]
	game.current_snapshot["runtime"]["objectStates"][0]["state"]["isOpen"] = false
	game._update_selection_actions(false)
	_expect(game.action_buttons["search_container"].visible, "未迁移旧人生必须继续显示原有搜索入口")
	var player_id := "00000000-0000-4000-8000-000000000021"
	game.current_snapshot = {
		"life": {
			"characters": [{
				"identity": {
					"id": player_id, "name": "用户角色", "sexAtBirth": "female", "birthAt": "1998-01-02T00:00:00.000Z",
					"generatorVersion": "internal-generator-v99", "generationSeed": "internal-seed",
				},
				"control": {"controlMode": "player_direct"}, "detailAccess": "full",
				"decisionTendencies": [{"key": "trust", "value": 42.0, "confidence": 80.0, "sourceVersion": "internal-source-v99"}],
				"facets": [{"facetKey": "occupation.primary", "payload": {"displayName": "木匠"}, "generatorVersion": "facet-v99", "materializedBy": "simulation"}],
			}],
			"scene": {"objects": [{
				"key": "small_ring", "displayName": "小戒指", "kind": "item", "navigationEffect": "none",
				"supportedActionKeys": ["pick_up", "put_down"],
			}]},
		},
		"runtime": {"objectStates": [{
			"objectKey": "small_ring", "carrierCharacterId": player_id, "massKilograms": 0.02,
			"gripMode": "one_hand", "position": {"xMeters": 3.0, "yMeters": 3.2},
			"locationProjection": {"kind": "in_entity", "parentCharacterId": player_id, "relation": "held", "slotKey": "right_hand"},
			"observationExposure": "exposed",
			"state": {}, "stateVersion": 2,
		}]},
	}
	game.character_detail_panel.show_character(
		game.current_snapshot["life"]["characters"][0], {}, game.current_snapshot["runtime"],
		game.current_snapshot["life"]["scene"], {}, null, false, 1280.0,
	)
	_expect(game.character_detail_panel._summary_scroll != null, "人物摘要必须放进独立纵向滚动容器")
	_expect(game.character_detail_panel._summary_scroll.vertical_scroll_mode == ScrollContainer.SCROLL_MODE_AUTO, "人物摘要变长后必须能够纵向滚动")
	_expect(game.character_detail_panel._summary_scroll.horizontal_scroll_mode == ScrollContainer.SCROLL_MODE_DISABLED, "人物摘要不得通过横向滚动掩盖换行问题")
	_expect(game.character_detail_panel._summary_scroll_margin.get_theme_constant("margin_right") >= 10, "人物摘要文字与滚动条之间必须保留可读间距")
	_expect(game.character_detail_panel._summary_scroll.get_v_scroll_bar().custom_minimum_size.x >= 10, "人物摘要滚动条必须有稳定且克制的可点击宽度")
	_expect(game.character_detail_panel._summary_scroll.get_v_scroll_bar().get_theme_stylebox("grabber").bg_color == Color("a8b29f"), "人物摘要滚动滑块必须使用玩家纸面主题")
	game.character_detail_panel._open_detail_page()
	_expect(game.character_detail_panel._detail_collapse.visible and game.character_detail_panel._detail_collapse.text == "收起", "展开人物资料后右上角必须提供收起按钮")
	game.character_detail_panel._select_section("items")
	var inventory_text := str(game.character_detail_panel._detail_text.text)
	_expect(inventory_text.contains("当前实际携带"), "本人详情必须显示当前实际携带")
	_expect(inventory_text.contains("小戒指") and inventory_text.contains("手持 / 右手"), "实际携带列表必须显示物品入口与玩家可读位置投影")
	_expect(not inventory_text.contains("right_hand"), "实际携带列表不得暴露内部槽位键")
	var character_observation := {
		"target": {"kind": "character", "characterId": player_id}, "visible": true,
		"observedCharacterIdentity": {
			"sex": "female",
			"apparentAgeRange": {"minimumYears": 20, "maximumYears": 29},
		},
		"description": {"lines": [{"kind": "presence", "text": "远看，这个人身形高挑，肩线舒展"}]},
		"facts": ["远看，这个人身形高挑，肩线舒展"],
		"olfactory": {
			"detected": true,
			"facts": ["暖肤调：像晒暖的干净棉布，带一点皂感和微咸的体温气息"],
			"contributions": [{"odorKey": "natural_body", "sourceKind": "body_surface", "currentIntensity": 20.0, "perceivedIntensity": 8.0}],
		},
		"audibleFromTarget": [{"facts": ["衣料随着动作发出很轻的摩擦声"], "category": "movement_body"}],
		"knownCharacterFacets": [{
			"facetKey": "experience.known_events",
			"observedFacts": ["用户角色前些年曾在基础房间修理木柜。", "用户角色很久以前曾在基础房间当过一班差。"],
			"experienceContext": {
				"rendererVersion": "character-experience-text-v4",
				"facts": [{
					"eventId": "00000000-0000-4000-8000-000000000041",
					"text": "前些年，用户角色在基础房间，仔细地修理过带抽屉的柜体。",
					"segments": [
						{"kind": "text", "text": "前些年，用户角色在"},
						{"kind": "reference", "text": "基础房间", "referenceKey": "place:room-one"},
						{"kind": "text", "text": "，仔细地修理过"},
						{"kind": "reference", "text": "带抽屉的柜体", "referenceKey": "object-instance:cabinet-one"},
						{"kind": "text", "text": "。"},
					],
					"referenceKeys": ["place:room-one", "object-instance:cabinet-one"],
				}],
				"references": [
					{"referenceKey": "place:room-one", "kind": "place", "displayName": "基础房间", "subtitle": "地点", "facts": ["室内面积约 64 平方米"], "objectKey": null, "referenceMode": null},
					{"referenceKey": "object-instance:cabinet-one", "kind": "object", "displayName": "带抽屉柜体", "subtitle": "物品实例", "facts": ["可观察外形：长方形柜体"], "objectKey": "cabinet", "referenceMode": "entity_instance"},
				],
			},
		}],
		"relatedObservations": [{
			"target": {"kind": "scene_object", "key": "small_ring"}, "displayName": "小戒指", "facts": ["金色细环"],
		}],
	}
	game.character_detail_panel.update_data(character_observation, game.current_snapshot["runtime"], 1280.0)
	var summary_text := str(game.character_detail_panel._summary_text.text)
	_expect(summary_text.contains("可观察资料") and summary_text.contains("远看，这个人身形高挑"), "人物摘要必须直接显示当前外貌")
	_expect(summary_text.contains("暖肤调") and summary_text.contains("可见随身物") and summary_text.contains("小戒指"), "人物摘要必须直接显示气味与可见随身物")
	_expect(summary_text.contains("性别  女") and summary_text.contains("外观年龄  约 20～29 岁"), "已辨认的性别与外观年龄范围必须进入可观察资料")
	_expect(summary_text.contains("人物经历") and summary_text.contains("修理过"), "人物摘要必须显示已经取得的人物经历")
	_expect(summary_text.contains("knowledge_ref:place:room-one") and summary_text.contains("knowledge_ref:object-instance:cabinet-one"), "经历中的地点和物品必须保留结构化高亮入口")
	game.character_detail_panel._on_reference_meta_hover_started("knowledge_ref:object-instance:cabinet-one")
	_expect(game.experience_reference_card.visible and game.experience_reference_title.text == "带抽屉柜体", "悬浮经历物品必须在侧边显示可观察资料卡")
	_expect(not game.experience_reference_facts.text.contains("•") and not game.experience_reference_facts.text.contains("\n-"), "悬浮资料卡必须自然分行，不得显示列表圆点")
	game.character_detail_panel._on_reference_meta_hover_ended("knowledge_ref:object-instance:cabinet-one")
	_expect(not game.experience_reference_card.visible, "移开经历引用后必须收起资料卡")
	_expect(not summary_text.contains("· 用户角色"), "人物经历不得再添加会独占一行的列表圆点")
	_expect(not summary_text.contains("•"), "人物摘要资料应使用普通分行，不再显示列表圆点")
	_expect(not summary_text.contains("位置") and not summary_text.contains("权限"), "人物摘要不得显示坐标或资料权限")
	game.character_detail_panel._select_section("overview")
	var overview_text := str(game.character_detail_panel._detail_text.text)
	_expect(overview_text.contains("人物状态") and overview_text.contains("所在位置") and overview_text.contains("可观察资料"), "总览必须使用具体人物状态并包含可观察资料")
	game.character_detail_panel._select_section("attributes")
	var attributes_text := str(game.character_detail_panel._detail_text.text)
	_expect(attributes_text.contains("性格倾向") and attributes_text.contains("信任  42.0") and attributes_text.contains("职业  木匠"), "属性页必须保留玩家可读的中文属性")
	_expect(not attributes_text.contains("internal-") and not attributes_text.contains("版本") and not attributes_text.contains("置信"), "属性页不得显示生成版本、来源或置信内部字段")
	game.action_status_button._ready()
	game.selected_character_id = player_id
	game.current_snapshot["runtime"]["actions"] = [{
		"id": "00000000-0000-4000-8000-000000000031",
		"actorId": player_id,
		"actionKey": "walk_to",
		"status": "running",
		"progress": 0.4,
	}]
	game._update_action_status_row()
	_expect(game.action_status_row.visible and game.action_status_button.visible, "选中正在行动的角色时，输入框上方必须显示行动按钮")
	_expect(game.action_status_button.tooltip_text.contains("用户角色") and game.action_status_button.tooltip_text.contains("正在移动"), "行动按钮提示必须说明所选角色正在执行的行动")
	_expect(not game.position_recovery_button.visible, "正常行动时不得常驻脱离卡点入口")
	game.action_status_button.mouse_entered.emit()
	_expect(game.action_status_button._shows_stop_icon(), "行动按钮悬浮时必须从跳动圆点切换为停止图标")
	_expect(game.action_status_button.get_theme_stylebox("hover").bg_color.r > game.action_status_button.get_theme_stylebox("hover").bg_color.g, "行动按钮悬浮态必须使用红色危险底")
	_expect(game.action_status_button.get_theme_stylebox("focus").bg_color.r > game.action_status_button.get_theme_stylebox("focus").bg_color.g, "行动按钮键盘聚焦态也必须保持白叉可读的红色危险底")
	game.action_status_button.mouse_exited.emit()
	game.current_snapshot["runtime"]["actions"] = []
	game.selected_character_id = ""
	game._update_action_status_row()
	game._on_request_failed("CHARACTER_POSITION_BLOCKED", "角色当前站位不在可通行区域")
	_expect(game.action_status_row.visible and game.position_recovery_button.visible, "服务端确认非法站位后必须在输入框上方提供脱离卡点")
	game.position_recovery_available = false
	game.position_recovery_actor_id = ""
	game._update_action_status_row()
	var character_panel_source := FileAccess.get_file_as_string("res://scripts/ui/character_detail_panel.gd")
	for forbidden_copy in ["转向此人", "停止行动", "资料权限", "仅当前可观察资料", "当前观察没有取得随身物回执", "生成器版本", "生成种子"]:
		_expect(not character_panel_source.contains(forbidden_copy), "人物卡不得保留玩家无意义入口或技术文案：%s" % forbidden_copy)
	var regular_font := game.hud_root.theme.default_font as SystemFont
	_expect(regular_font != null and int(regular_font.font_weight) <= 400, "玩家 Theme 必须使用常规字重，不能默认粗体")
	game.selected_object_key = "small_ring"
	game.selected_observation = {
		"target": {"kind": "scene_object", "key": "small_ring"}, "visible": true,
		"tier": "intimate", "distanceMeters": 0.0,
		"description": {
			"placement": {"kind": "carried_by_observer", "text": "身上", "connector": "带着"},
			"lines": [
				{"kind": "presence", "text": "一个米粒大小的金色反光点"},
				{"kind": "detail", "text": "外圈刻着三道相互平行的波浪纹，内圈接缝旁刻着字母“R”"},
			],
		},
		"facts": ["身上带着一个米粒大小的金色反光点"],
		"reasonCodes": ["held_by_observer"],
	}
	game._update_selection_actions(false)
	_expect(game._object_details("small_ring").contains("与角色极近"), "随身物品卡必须明确极近观察关系")
	_expect(game._object_details("small_ring").contains("0.02kg"), "物品卡必须显示正式质量")
	_expect(not game._object_details("small_ring").contains("地面"), "随身戒指不得沿用地面位置文案")
	_expect(game._object_details("small_ring").contains("三道相互平行的波浪纹"), "极近资料必须说明纹样具体长什么样")
	_expect(game.action_buttons["put_down"].visible and not game.action_buttons["pick_up"].visible, "玩家随身物品必须可以直接放下且不能重复拿起")
	_expect(game.messages_label.visible == false, "消息记录必须默认收起")
	_expect(is_equal_approx(game.conversation_panel.size.y, 52.0), "收起态必须由上拉条与输入胶囊无缝组成")
	_expect(game.time_buttons.size() == 5, "时间控制必须保留五档正式倍率")
	for button_value in game.time_buttons.values():
		_expect(not str(button_value.text).contains("x"), "时间按钮不得显示数值倍率")
	_expect(is_equal_approx(game.time_control.get_control_width(), 36.0), "时间控制离开悬浮后必须收成圆形")
	game.time_control._shell.mouse_entered.emit()
	_expect(game.time_control.expanded, "鼠标进入圆形时间入口后必须展开滑轨")
	_expect(is_equal_approx(game.time_control.get_control_width(), 228.0), "悬浮展开必须显示完整五点滑轨")
	game.time_control._collapse_if_pointer_left()
	_expect(not game.time_control.expanded, "鼠标离开倍率胶囊后必须立即收起，不能被按钮焦点锁住")
	game.time_control.set_expanded(true)
	game.time_control.set_expanded(false)
	game.time_control.set_current_scale(0.25)
	_expect(game.time_control._scale_label.text == "0.25×", "时间倍率必须使用 Godot 支持的字符串格式")
	game.time_control.set_current_scale(1.0)
	_expect(game.time_control._scale_label.text == "1×", "整数时间倍率不应显示多余小数")
	for scale_value in game.time_control.scale_markers:
		var marker: TextureRect = game.time_control.scale_markers[scale_value]
		var expected := Color("f8f7f1") if is_equal_approx(float(scale_value), 1.0) else Color("62725c")
		_expect(marker.modulate.is_equal_approx(expected), "只有选中的时间点可以使用浅色图标")
	game.time_control.set_expanded(true)
	_expect(is_equal_approx(game.time_control.get_control_width(), 228.0), "时间控制必须向左展开五点滑轨")
	game.time_control.set_expanded(false)
	_expect(game.movement_mode_button.icon != null, "移动模式必须使用开源图标")
	_expect(game.movement_mode_button.get_theme_color("icon_normal_color").get_luminance() < 0.5, "未选中按钮图标必须保持深色可读")
	_expect(game.settings_close_button.get_theme_color("icon_normal_color").get_luminance() < 0.5, "未选中的关闭按钮不得使用浅色图标")
	_expect(game.movement_mode_button.texture_filter == CanvasItem.TEXTURE_FILTER_LINEAR, "HUD SVG 图标必须使用平滑采样，不能沿用像素世界的最近邻放大")
	game._show_error("TOO_FAR", "角色距离物件太远")
	_expect(game.error_panel.visible, "操作失败提示必须立即可见")
	_expect(game.notice_timer.wait_time >= 5.0, "操作失败提示不得被下一帧状态更新闪退")
	_expect(game.time_control._trigger.get_theme_constant("icon_max_width") == 18, "播放/暂停图标必须在圆形按钮内保留留白")
	_expect(game.time_control._trigger.size.is_equal_approx(Vector2(36.0, 36.0)), "播放/暂停圆形必须完整覆盖收起态白色底壳")
	_expect(game.time_control._trigger.icon_alignment == HORIZONTAL_ALIGNMENT_CENTER, "播放/暂停图标必须在圆形按钮中居中")
	_expect(game.hud_root.theme.get_color("font_color", "TooltipLabel").get_luminance() > 0.8, "夜间提醒文字必须使用浅色保持可读")
	_expect(is_equal_approx(game.world_status_panel.size.x, 164.0), "状态胶囊必须按时间、地点、昼夜与移动按钮的实际宽度收紧")
	_expect(game.clock_label.text == "--:--:--", "世界时间未载入前必须保留秒位占位")
	_expect(game._format_world_clock({"worldTime": "2026-08-06T14:28:09.000Z"}, {"solarTimeZoneOffsetMinutes": 480}) == "22:28:09", "世界时间必须按正式太阳时区显示到秒")
	_expect(game.movement_mode_button.custom_minimum_size.is_equal_approx(Vector2(28.0, 28.0)), "步行跑步按钮必须收成圆形")
	_expect(game.movement_mode_button.get_theme_stylebox("normal").corner_radius_top_left == 14, "步行跑步按钮底色必须是完整圆形")
	_expect(game.conversation_panel.visible, "底部输入容器必须持久显示")
	_expect(game.conversation_panel.get_theme_stylebox("panel").bg_color.a < 0.01, "输入胶囊外层不得残留白色卡片底")
	_expect(game.messages_toggle.custom_minimum_size.x < game.conversation_input_shell.custom_minimum_size.x, "橄榄上拉栏必须比输入胶囊窄")
	_expect(game.conversation_box.get_theme_constant("separation") == 0, "消息条、消息卡片与输入胶囊之间不得出现黑色缝隙")
	_expect(game.conversation_input_shell.is_ancestor_of(game.send_button), "发送按钮必须放在输入胶囊内部")
	_expect(game.send_button.icon_alignment == HORIZONTAL_ALIGNMENT_CENTER, "纸飞机图标必须在发送圆形按钮中居中")
	_expect(game.input_line.get_theme_font_size("font_size") == 14, "输入提示文字必须使用克制的常规字号")
	_expect(game.input_line.visible, "地图发声输入框必须始终可见")
	_expect(game.input_line.focus_mode == Control.FOCUS_ALL, "输入框必须只有点击或键盘聚焦后才接收文字")
	game._set_conversation_expanded(true)
	_expect(game.conversation_messages_panel.visible and game.messages_label.visible, "点击上拉栏必须展开消息区")
	_expect(game.conversation_messages_panel.custom_minimum_size.x == game.messages_toggle.custom_minimum_size.x, "展开消息卡片必须与上拉条等宽")
	_expect(game.conversation_messages_panel.custom_minimum_size.x < game.conversation_input_shell.custom_minimum_size.x, "展开消息卡片必须继续比输入胶囊窄")
	_expect(game.conversation_messages_panel.get_theme_stylebox("panel").bg_color.get_luminance() < 0.5, "展开消息区必须使用深橄榄底色")
	_expect(game.conversation_messages_panel.get_theme_stylebox("panel").corner_radius_bottom_left == 0, "消息卡片底角必须被输入胶囊遮住而不是露出圆角")
	_expect(game.messages_label.get_theme_color("default_color").get_luminance() > 0.8, "橄榄消息区文字必须使用浅色")
	game._set_conversation_expanded(false)
	_expect(game.has_method("_input"), "空格暂停必须在 GUI 之前的全局输入阶段处理")
	_expect(FileAccess.file_exists("res://assets/icons/lucide/LICENSE.txt"), "开源图标必须保留许可证")
	_expect(game.settings_overlay.visible == false, "设置菜单必须默认关闭")
	_expect(game.settings_overlay.current_page == game.settings_overlay.PAGE_ROOT, "Esc 菜单默认必须停在一级导航")
	_expect(game.settings_overlay.root_menu.visible, "一级菜单必须独立显示")
	_expect(not game.settings_overlay.saves_menu.visible and not game.life_creation_panel.visible, "一级菜单不得直接铺存档列表或创建字段")
	_expect(game.settings_overlay.saves_entry_button.text.begins_with("人生存档"), "一级菜单必须提供人生存档入口")
	_expect(game.settings_overlay.creation_entry_button.text.begins_with("新建人生"), "一级菜单必须提供新建人生入口")
	_expect(game.settings_overlay.api_entry_button.text.begins_with("API 配置"), "Esc 一级菜单必须提供 API 配置入口")
	_expect(game.settings_overlay.display_entry_button.text.begins_with("画面模式"), "Esc 一级菜单必须提供全屏与小窗设置入口")
	_expect(game.hud_root.theme.get_stylebox("hover_pressed", "CheckBox") == game.hud_root.theme.get_stylebox("pressed", "CheckBox"), "已选角色悬浮时必须保持选中底色")
	_expect(game.hud_root.theme.get_color("font_hover_pressed_color", "CheckBox").get_luminance() > 0.8, "已选角色悬浮时文字必须继续清晰可读")
	_expect(game.character_detail_panel._avatar != null, "角色状态卡必须预留头像配置区")
	# 该单元测试没有把 GameRoot 加入场景树，因此显式完成动态面板初始化。
	game.life_creation_panel._ready()
	game.life_creation_panel.set_catalogs({
		"skills": [{"key": "walking", "displayName": "步行", "domain": "movement", "description": "步行测试"}],
		"bodyParts": [],
		"appearanceComponents": [],
		"decisionTendencyKeys": ["trust", "riskTolerance", "autonomy", "compassion", "socialApproach", "discipline"],
	})
	game.life_creation_panel.life_name_edit.text = "原生测试人生"
	var created_requests: Array[Dictionary] = []
	game.life_creation_panel.create_requested.connect(func(value: Dictionary) -> void: created_requests.append(value))
	game.life_creation_panel._submit()
	_expect(created_requests.size() == 1, "新建人生页必须产出一份完整创建请求")
	if not created_requests.is_empty():
		_expect(created_requests[0].get("characters", []).size() == 2, "新建人生必须包含玩家人物和自主角色")
		_expect(created_requests[0].get("characters", [])[0].get("skills", []).size() == 1, "创建请求必须逐项包含服务端目录中的技能")
	game._open_settings()
	_expect(game.settings_overlay.visible == true, "Esc 设置入口必须能打开覆盖层")
	game.settings_overlay.show_saves()
	_expect(game.settings_overlay.current_page == game.settings_overlay.PAGE_SAVES and game.settings_overlay.saves_menu.visible, "人生存档必须进入独立子菜单")
	game.settings_overlay.handle_cancel()
	_expect(game.settings_overlay.current_page == game.settings_overlay.PAGE_ROOT and game.settings_overlay.visible, "子菜单按 Esc 必须先返回一级菜单")
	game.settings_overlay.show_creation()
	_expect(game.settings_overlay.current_page == game.settings_overlay.PAGE_CREATION and game.life_creation_panel.visible, "新建人生必须进入独立子菜单")
	game.settings_overlay.handle_cancel()
	game.settings_overlay.show_api_settings()
	_expect(game.settings_overlay.current_page == game.settings_overlay.PAGE_API and game.settings_overlay.api_menu.visible, "API 配置必须进入独立子菜单")
	game.settings_overlay.handle_cancel()
	game.settings_overlay.show_display_settings()
	_expect(game.settings_overlay.current_page == game.settings_overlay.PAGE_DISPLAY and game.settings_overlay.display_menu.visible, "画面模式必须进入独立子菜单")
	game.settings_overlay.handle_cancel()
	game.settings_overlay.handle_cancel()
	_expect(game.settings_overlay.visible == false, "一级菜单再次按 Esc 必须返回游戏")
	game._build_world()
	_expect(game.camera.position_smoothing_enabled == false, "直接拖图不得启用目标追赶式镜头平滑")
	_expect(not FileAccess.get_file_as_string("res://project.godot").contains("toggle_debug"), "普通全局调试直切输入必须退出")
	if game._developer_tools_enabled():
		_expect(game.developer_tools_button != null and game.developer_tools_overlay != null, "开发构建必须把调试能力集中到独立开发者工具入口")
		_expect(is_equal_approx(game.developer_tools_button.anchor_left, 1.0) and is_equal_approx(game.developer_tools_button.anchor_top, 1.0), "开发者悬浮按钮必须固定在右下角")
		game._open_developer_tools()
		_expect(game.developer_tools_overlay.visible and not game.debug_visible, "打开开发者工具不能直接改变调试状态")
		_expect(game.developer_tools_overlay.root_page.visible and not game.developer_tools_overlay.generation_page.visible, "开发者工具必须先显示一级入口，不能把生成字段铺在根层")
		_expect(game.developer_tools_overlay.content_scroll.vertical_scroll_mode == ScrollContainer.SCROLL_MODE_AUTO, "开发者工具内容超出面板时必须整页纵向滚动")
		_expect(game.developer_tools_overlay.content_scroll.get_v_scroll_bar().custom_minimum_size.x >= 10, "开发者工具滚动条必须可抓取且与人物卡样式一致")
		var developer_tools_source := FileAccess.get_file_as_string("res://scripts/ui/developer_tools_menu.gd")
		_expect(developer_tools_source.contains("了解人物经历") and not developer_tools_source.contains("听他人评价"), "开发者工具必须只保留统一人物经历入口")
		_expect(game.developer_delete_confirmation.get_theme_stylebox("panel").bg_color.get_luminance() > 0.8, "删除确认框必须使用浅色纸张底色")
		_expect(game.developer_delete_confirmation.get_label().get_theme_color("font_color").get_luminance() < 0.4, "删除确认框文字必须与纸张底色保持清晰对比")
		var managed_characters := [
			{"id": "00000000-0000-4000-8000-000000000101", "name": "甲", "foundationState": "draft", "publicRoleKey": "craftsperson", "canDelete": true},
			{"id": "00000000-0000-4000-8000-000000000102", "name": "乙", "foundationState": "active", "publicRoleKey": "guard", "canDelete": true},
			{"id": "00000000-0000-4000-8000-000000000103", "name": "玩家", "foundationState": "active", "publicRoleKey": "general_population", "canDelete": false},
		]
		game.developer_tools_overlay.set_managed_characters({"total": 3, "offset": 0, "characters": managed_characters})
		_expect(game.developer_tools_overlay.managed_character_list.columns == 2, "小窗角色管理必须使用左右两列")
		game.developer_tools_overlay.set_compact_mode(true)
		_expect(game.developer_tools_overlay.managed_character_list.columns == 3, "全屏紧凑模式必须一行容纳三个角色")
		game.developer_tools_overlay.set_compact_mode(false)
		game.developer_tools_overlay._select_deletable_characters_on_page()
		_expect(game.developer_tools_overlay.selected_managed_character_ids().size() == 2, "角色管理必须能批量勾选本页所有可删除角色")
		var batch_delete_requests: Array = []
		var live_delete_handler := Callable(game, "_confirm_developer_character_delete")
		if game.developer_tools_overlay.characters_delete_requested.is_connected(live_delete_handler):
			game.developer_tools_overlay.characters_delete_requested.disconnect(live_delete_handler)
		game.developer_tools_overlay.characters_delete_requested.connect(func(ids: Array) -> void: batch_delete_requests.append(ids))
		game.developer_tools_overlay._request_selected_character_delete()
		_expect(batch_delete_requests.size() == 1 and batch_delete_requests[0].size() == 2, "批量删除必须一次提交完整角色集合")
		game.developer_tools_overlay.clear_managed_character_selection()
		_expect(game.developer_tools_overlay.selected_managed_character_ids().is_empty(), "角色管理必须提供明确的清空选择路径")
		game.developer_tools_overlay._show_generation_page()
		_expect(game.developer_tools_overlay.generation_page.visible and not game.developer_tools_overlay.root_page.visible, "生成角色必须进入独立子页面")
		_expect(not game.developer_tools_overlay.generation_seed_input.visible, "随机生成模式不得显示无关种子输入")
		game.developer_tools_overlay.generation_mode.select(1)
		game.developer_tools_overlay._refresh_generation_mode()
		_expect(game.developer_tools_overlay.generation_seed_input.visible, "指定种子模式必须显示种子输入")
		var placement_requests: Array[Dictionary] = []
		game.developer_tools_overlay.character_placement_requested.connect(func(value: Dictionary) -> void: placement_requests.append(value))
		game.developer_tools_overlay.generation_seed_input.text = "godot-seeded-character"
		game.developer_tools_overlay._request_character_placement()
		_expect(placement_requests.size() == 1 and placement_requests[0].get("seed") == "godot-seeded-character", "生成角色子页必须提交可复现种子")
		game.world.begin_developer_character_placement()
		_expect(game.world.developer_character_placement_enabled, "地图放置必须启用十字光标状态")
		game.world.end_developer_character_placement()
		_expect(not game.world.developer_character_placement_enabled, "地图放置必须有明确退出状态")
		game.developer_tools_overlay.handle_cancel()
		_expect(game.developer_tools_overlay.root_page.visible and game.developer_tools_overlay.visible, "生成角色子页按 Esc 必须先返回开发者工具根层")
		var vision_toggle: CheckButton = game.developer_tools_overlay.debug_toggles["vision"]
		vision_toggle.button_pressed = true
		vision_toggle.toggled.emit(true)
		_expect(game.debug_layers["vision"] and game.world.debug_layers["vision"], "视野调试覆盖必须能独立切换")
		_expect(not game.debug_layers["hearing"] and not game.debug_layers["collision"] and not game.debug_layers["navigation"], "单个调试勾选不得连带打开其他覆盖层")
		game._close_developer_tools()
		_expect(not game.developer_tools_overlay.visible, "开发者工具必须有独立关闭路径")
	game.free()

func _test_world_nodes() -> void:
	var world := WorldProjection.new()
	root.add_child(world)
	var controller := LightingController.new(world)
	root.add_child(controller)
	# add_child 后的 _ready 会在本帧调用；这里显式等待由 _run 统一处理。
	await process_frame
	var placement_clicks: Array[Vector2] = []
	world.developer_character_placement_clicked.connect(func(value: Vector2) -> void: placement_clicks.append(value))
	world.begin_developer_character_placement()
	var placement_click := InputEventMouseButton.new()
	placement_click.button_index = MOUSE_BUTTON_LEFT
	placement_click.pressed = true
	world._unhandled_input(placement_click)
	_expect(placement_clicks.size() == 1, "地图十字光标必须截获左键并提交一次角色放置位置")
	world.end_developer_character_placement()
	controller.apply_projection({
		"ambientColor": "#D6DCC2",
		"directionalColor": "#FFF4D3",
		"directionalEnergy": 1.0,
		"sunVisible": true,
		"shadowDirection": {"x": -1.0, "y": 0.0},
		"shadowLengthMeters": 3.8,
	})
	_expect(world.shadow_direction.x < -0.99, "日出阴影必须向西")
	_expect(is_equal_approx(world.shadow_length_meters, 3.8), "世界投影必须消费服务端阴影长度")
	_expect(controller.canvas_modulate != null, "光照系统必须建立 CanvasModulate")
	_expect(controller.directional_light != null, "光照系统必须建立 DirectionalLight2D")
	var actor_id := "00000000-0000-4000-8000-000000000003"
	var action_id := "00000000-0000-4000-8000-000000000004"
	var path_id := "00000000-0000-4000-8000-000000000005"
	world.set_snapshot({
		"life": {"characters": [{"identity": {"id": actor_id}, "spatial": {"xMeters": 1.0, "yMeters": 1.0}}], "scene": {"objects": []}},
		"runtime": {
			"connected": true,
			"clock": {"effectiveTimeScale": 1.0},
			"spatialStates": [{"characterId": actor_id, "xMeters": 1.25, "yMeters": 1.0, "facingDegrees": 0.0}],
			"objectStates": [],
			"actions": [{"id": action_id, "actorId": actor_id, "pathId": path_id, "status": "running", "progress": 0.25, "durationWorldSeconds": 4.0, "occupiedChannels": {"locomotion": 1.0}}],
			"movementPaths": [{"id": path_id, "estimatedWorldSeconds": 4.0, "points": [{"xMeters": 1.0, "yMeters": 1.0, "cumulativeSeconds": 0.0}, {"xMeters": 2.0, "yMeters": 1.0, "cumulativeSeconds": 4.0}]}],
		},
		"conversation": {"messages": [], "modelCalls": []},
	})
	world._runtime_received_milliseconds = Time.get_ticks_msec() - 500
	var visual := world._visual_spatial(actor_id)
	_expect(float(visual.get("xMeters", 0.0)) > 1.35, "人物必须在服务端锚点之间逐帧投影，不能只按快照跳动")
	var first_visual_x := float(visual.get("xMeters", 0.0))
	world.set_runtime_state({
		"connected": true,
		"clock": {"effectiveTimeScale": 1.0},
		"spatialStates": [{"characterId": actor_id, "xMeters": 1.25, "yMeters": 1.0, "facingDegrees": 0.0}],
		"objectStates": [],
		"actions": [{"id": action_id, "actorId": actor_id, "pathId": path_id, "status": "running", "progress": 0.25, "durationWorldSeconds": 4.0, "occupiedChannels": {"locomotion": 1.0}}],
		"movementPaths": [{"id": path_id, "estimatedWorldSeconds": 4.0, "points": [{"xMeters": 1.0, "yMeters": 1.0, "cumulativeSeconds": 0.0}, {"xMeters": 2.0, "yMeters": 1.0, "cumulativeSeconds": 4.0}]}],
	})
	var anchored_visual := world._visual_spatial(actor_id)
	_expect(float(anchored_visual.get("xMeters", 0.0)) >= first_visual_x, "同一移动行动的新服务端锚点不得把已投影画面拉回去")
	var remaining_route := world._remaining_path_positions([
		{"xMeters": 1.0, "yMeters": 1.0, "cumulativeSeconds": 0.0},
		{"xMeters": 2.0, "yMeters": 1.0, "cumulativeSeconds": 4.0},
	], 2.0)
	_expect(remaining_route.size() == 2, "进行中的路线只能保留当前位置到终点")
	_expect(is_equal_approx(remaining_route[0].x, 1.5) and is_equal_approx(remaining_route[-1].x, 2.0), "已走过的蚂蚁线必须按行动进度裁掉")
	var bubble_layout := world._speech_bubble_layout("和你聊着我也觉得很开心")
	_expect(bubble_layout.get("content") == "和你聊着我也觉得很开心", "正常长度的中文气泡不得截掉最后一个字")
	_expect(float(bubble_layout.get("width", 0.0)) >= float(bubble_layout.get("measuredWidth", 0.0)) + 21.0, "气泡宽度必须按真实字形宽度保留左右内边距")
	_expect(world._speech_bubble_duration("和你聊着我也觉得很开心") <= 8.0, "聊天气泡最长不得超过八秒")
	_expect(world.asset_visible_regions.has("first_room.item.ring.v1"), "透明物件必须按可见区域绘制，不能继续把透明留白塞进碰撞框")
	world._scene_objects_cache = [{"key": "cabinet"}, {"key": "paper_note"}]
	world._runtime_objects_by_key = {
		"cabinet": {"projectionVisibility": "visible"},
		"paper_note": {"projectionVisibility": "hidden"},
	}
	world._refresh_visible_scene_objects()
	_expect(world._scene_objects().size() == 1 and world._scene_objects()[0].get("key") == "cabinet", "柜内未发现的纸条不得进入可绘制或可点击物件集")
	world._runtime_objects_by_key["paper_note"]["projectionVisibility"] = "visible"
	world._refresh_visible_scene_objects()
	_expect(world._scene_objects().size() == 2, "搜索发现后的纸条必须进入可绘制和可点击物件集")
