extends SceneTree

const GAME_ROOT = preload("res://scripts/game_root.gd")

var game
var output_directory := ""

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	root.size = Vector2i(1280, 720)
	output_directory = ProjectSettings.globalize_path("res://").path_join("../../var/godot/experience-ui-acceptance").simplify_path()
	DirAccess.make_dir_recursive_absolute(output_directory)
	var background := ColorRect.new()
	background.color = Color("5f6749")
	background.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.add_child(background)
	game = GAME_ROOT.new()
	game._build_hud()
	game.remove_child(game.hud_layer)
	root.add_child(game.hud_layer)
	game.fullscreen_mode = true
	game.hud_layer.scale = Vector2.ONE * game.FULLSCREEN_UI_SCALE
	game.hud_root.size = Vector2(root.size) / game.FULLSCREEN_UI_SCALE
	await process_frame
	await process_frame
	await _capture_developer_management()
	await _capture_display_settings()
	await _capture_experience_reference()
	await _capture_object_history()
	print("EXPERIENCE_UI_ACCEPTANCE_OK %s" % output_directory)
	game.hud_layer.queue_free()
	game.free()
	background.queue_free()
	quit(0)

func _capture_developer_management() -> void:
	if not game.developer_tools_overlay:
		push_error("开发构建没有建立开发者工具")
		quit(1)
		return
	game.developer_tools_overlay.set_compact_mode(true)
	var characters: Array = []
	for index in range(12):
		characters.append({
			"id": "00000000-0000-4000-8000-%012d" % (index + 1),
			"name": ["用户", "星依", "苏时望", "唐清川", "陈树秋", "季雨时", "沈望弦", "江予絮", "唐舒雨", "顾宁安", "陈时砚", "沈言秋"][index],
			"foundationState": "active" if index < 5 else "draft",
			"publicRoleKey": "general_population",
			"canDelete": index > 1,
		})
	game.developer_tools_overlay.set_managed_characters({"total": 12, "offset": 0, "characters": characters})
	var first_check: CheckBox = game.developer_tools_overlay.managed_character_checks[characters[0].id]
	first_check.button_pressed = true
	game.developer_tools_overlay.root_page.visible = false
	game.developer_tools_overlay.generation_page.visible = false
	game.developer_tools_overlay.management_page.visible = true
	game.developer_tools_overlay.visible = true
	await process_frame
	await process_frame
	_save("developer-management-fullscreen.png")

func _capture_display_settings() -> void:
	game.developer_tools_overlay.visible = false
	game.settings_overlay.visible = true
	game.settings_overlay.set_fullscreen_mode(true)
	game.settings_overlay.show_display_settings()
	await process_frame
	await process_frame
	_save("display-settings-fullscreen.png")

func _capture_experience_reference() -> void:
	game.settings_overlay.visible = false
	var character := {
		"identity": {"id": "00000000-0000-4000-8000-000000000021", "name": "沈延秋", "sexAtBirth": "female", "birthAt": "2001-04-12T00:00:00.000Z"},
		"control": {"controlMode": "autonomous"},
		"profile": {"appearance": null},
		"detailAccess": "observed",
	}
	var context := {
		"rendererVersion": "character-experience-text-v4",
		"facts": [{
			"eventId": "00000000-0000-4000-8000-000000000041",
			"text": "前些时候，沈延秋在基础房间，仔细地修理过带抽屉的柜体。",
			"segments": [
				{"kind": "text", "text": "前些时候，沈延秋在"},
				{"kind": "reference", "text": "基础房间", "referenceKey": "place:room-one"},
				{"kind": "text", "text": "，仔细地修理过"},
				{"kind": "reference", "text": "带抽屉的柜体", "referenceKey": "object-instance:cabinet-one"},
				{"kind": "text", "text": "。"},
			],
			"referenceKeys": ["place:room-one", "object-instance:cabinet-one"],
		}],
		"references": [
			{"referenceKey": "place:room-one", "kind": "place", "displayName": "基础房间", "subtitle": "地点 · basic_room@1", "facts": ["室内面积约 64 平方米", "整体陈设与用料显得朴素"], "objectKey": null, "referenceMode": null},
			{"referenceKey": "object-instance:cabinet-one", "kind": "object", "displayName": "带抽屉柜体", "subtitle": "物品实例", "facts": ["可观察外形：长方形柜体", "可观察颜色：深棕色", "柜体正面有一只横向抽屉和一枚黄铜拉环"], "objectKey": "cabinet", "referenceMode": "entity_instance"},
		],
	}
	var observation := {
		"visible": true,
		"description": {"lines": [{"kind": "presence", "text": "一个身形清瘦、穿深色衣服的人"}]},
		"facts": [],
		"knownCharacterFacets": [{"facetKey": "experience.known_events", "observedFacts": [context.facts[0].text], "experienceContext": context}],
		"relatedObservations": [],
		"audibleFromTarget": [],
	}
	game.character_detail_panel.show_character(character, observation, {"clock": {"worldTime": "2026-08-09T00:00:00.000Z"}}, {"objects": []}, {}, null, false, game.hud_root.size.x)
	game.character_detail_panel.set_anchors_preset(Control.PRESET_TOP_LEFT)
	game.character_detail_panel.position = Vector2(18, 90)
	game._show_experience_reference(context.references[1])
	await process_frame
	await process_frame
	_save("experience-reference-card.png")

func _capture_object_history() -> void:
	game.character_detail_panel.visible = false
	game.experience_reference_card.visible = false
	game.current_snapshot = {
		"life": {"scene": {"objects": [{
			"key": "cabinet", "displayName": "带抽屉柜体", "kind": "furniture",
			"navigationEffect": "blocked", "supportedActionKeys": ["open_entity", "search_container"],
			"position": {"xMeters": 2.4, "yMeters": 1.8},
		}]}},
		"runtime": {"objectStates": [{
			"objectKey": "cabinet", "massKilograms": 34.0, "gripMode": "two_hands",
			"position": {"xMeters": 2.4, "yMeters": 1.8}, "state": {"isOpen": false},
		}]},
	}
	game.selected_object_key = "cabinet"
	game.selected_observation = {
		"target": {"kind": "scene_object", "key": "cabinet"},
		"visible": true, "tier": "near", "distanceMeters": 1.25,
		"description": {"placement": {"kind": "wall_side_ground", "text": "墙边的地上", "connector": "有"}, "lines": [
			{"kind": "presence", "text": "一具深棕色长方柜体"},
			{"kind": "detail", "text": "柜体正面有一只横向抽屉和一枚黄铜拉环"},
		]},
	}
	game.selected_world_history = {
		"target": {"kind": "object", "objectKey": "cabinet"}, "displayName": "带抽屉柜体", "events": [
			{"summary": "前些年，沈延秋在基础房间，耐心地修理过带抽屉柜体。"},
			{"summary": "不久前，唐清川在基础房间核对过带抽屉柜体的登记情况。登记时发现了先前的一处差异。"},
		],
	}
	game.object_title.text = "带抽屉柜体"
	game.selection_details.text = game._object_details("cabinet")
	game.object_panel.visible = true
	game._show_world_history(game.selected_world_history)
	game._update_selection_actions(false)
	await process_frame
	await process_frame
	_save("object-history-card.png")

func _save(file_name: String) -> void:
	var image := root.get_texture().get_image()
	if image == null:
		push_error("当前渲染驱动没有生成 UI 纹理")
		quit(1)
		return
	var error := image.save_png(output_directory.path_join(file_name))
	if error != OK:
		push_error("无法保存 UI 验收图：%s" % error_string(error))
		quit(1)
