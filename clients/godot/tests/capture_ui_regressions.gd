extends SceneTree

const OUTPUT_DIRECTORY := "res://test-output/ui-regressions"
const DEVELOPER_TOOLS = preload("res://scripts/ui/developer_tools_menu.gd")
const PLAYER_UI_STYLES = preload("res://scripts/ui/player_ui_styles.gd")

func _init() -> void:
	call_deferred("_run")

func _run() -> void:
	root.size = Vector2i(1280, 720)
	var canvas := Control.new()
	canvas.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	canvas.theme = load("res://themes/player_theme.tres")
	root.add_child(canvas)
	var background := ColorRect.new()
	background.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	background.color = Color("31352e")
	canvas.add_child(background)

	var panel: CharacterDetailPanel = load("res://scenes/ui/character_detail_panel.tscn").instantiate()
	panel.position = Vector2(36, 82)
	canvas.add_child(panel)
	panel.show_character(
		{
			"identity": {"id": "00000000-0000-4000-8000-000000000101", "name": "长资料验收角色", "sexAtBirth": "female", "birthAt": "1998-03-11T00:00:00.000Z"},
			"control": {"controlMode": "autonomous"},
			"profile": {"appearance": null},
			"detailAccess": "observed",
		},
		{
			"visible": true,
			"observedCharacterIdentity": {"sex": "female", "apparentAgeRange": {"minimumYears": 25, "maximumYears": 34}},
			"description": {"lines": Array(range(14)).map(func(index: int) -> Dictionary: return {"text": "第 %d 条可观察细节：这是一段用来验证长文字、留白与滚动条距离的资料。" % (index + 1)})},
			"olfactory": {"detected": true, "facts": ["近处有旧木料、干净织物和很淡的金属气味。"]},
			"knownCharacterFacets": [{
				"facetKey": "experience.known_events",
				"observedFacts": [
					"前些年，长资料验收角色在基础房间，仔细地修理过木柜。",
					"几个月前，长资料验收角色在基础房间匆忙搬动过木箱。",
					"长资料验收角色有一段发生在基础房间的旧经历：很久以前耐着性子读过折叠纸条。",
					"在基础房间的那次事情发生于前些时候；长资料验收角色照常当过一班差。",
				],
			}],
			"relatedObservations": [],
		},
		{"spatialStates": [{"characterId": "00000000-0000-4000-8000-000000000101", "xMeters": 2.0, "yMeters": 3.0}], "actions": []},
		{"objects": []},
		{}, null, false, 1280.0,
	)
	await _capture("character-status-scroll.png")
	panel._summary_scroll.scroll_vertical = int(panel._summary_scroll.get_v_scroll_bar().max_value)
	await _capture("character-status-scroll-bottom.png")
	panel.visible = false

	var tools := DEVELOPER_TOOLS.new()
	tools.setup()
	canvas.add_child(tools)
	tools.open()
	tools._show_management_page()
	var characters: Array = []
	for index in range(20):
		characters.append({
			"id": "character-%02d" % index,
			"name": "角色 %02d" % (index + 1),
			"foundationState": "draft" if index % 3 != 0 else "active",
			"publicRoleKey": "craftsperson" if index % 2 == 0 else "guard",
			"canDelete": index != 0,
		})
	tools.set_managed_characters({"total": 38, "offset": 0, "characters": characters})
	await _capture("developer-tools-management-top.png")
	tools.content_scroll.scroll_vertical = int(tools.content_scroll.get_v_scroll_bar().max_value)
	await _capture("developer-tools-management-bottom.png")
	tools.visible = false
	var confirmation := ConfirmationDialog.new()
	confirmation.title = "删除角色"
	confirmation.dialog_text = "将永久删除所选的 12 名随机角色及其人物资料。\n\n若其中任何角色受保护或仍携带物品，本次不会删除任何角色。"
	confirmation.ok_button_text = "确认删除"
	confirmation.cancel_button_text = "取消"
	confirmation.dialog_autowrap = true
	confirmation.unresizable = true
	confirmation.theme = canvas.theme
	confirmation.add_theme_stylebox_override("panel", PLAYER_UI_STYLES.paper_dialog_panel())
	confirmation.add_theme_constant_override("buttons_min_height", 34)
	confirmation.add_theme_constant_override("buttons_min_width", 96)
	confirmation.add_theme_constant_override("buttons_separation", 14)
	confirmation.get_label().add_theme_color_override("font_color", PLAYER_UI_STYLES.INK)
	confirmation.get_label().add_theme_font_size_override("font_size", 15)
	canvas.add_child(confirmation)
	confirmation.popup_centered(Vector2i(460, 220))
	await _capture("delete-confirmation.png")
	print("UI_REGRESSION_CAPTURE_OK directory=", OUTPUT_DIRECTORY)
	quit(0)

func _capture(file_name: String) -> void:
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(OUTPUT_DIRECTORY))
	for _frame in range(4):
		await process_frame
	RenderingServer.force_draw(false)
	await process_frame
	var result := root.get_texture().get_image().save_png("%s/%s" % [OUTPUT_DIRECTORY, file_name])
	if result != OK:
		push_error("UI_REGRESSION_CAPTURE_FAILED：%s · %s" % [file_name, error_string(result)])
		quit(1)
