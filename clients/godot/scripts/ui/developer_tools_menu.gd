class_name DeveloperToolsMenu
extends PanelContainer

signal close_requested
signal debug_layer_changed(layer: String, visible: bool)
signal time_adjust_requested(time_of_day_minutes: int)
signal character_placement_requested(generation: Dictionary)
signal character_management_refresh_requested(offset: int, limit: int)
signal character_batch_generation_requested(specification: Dictionary)
signal character_draft_placement_requested(character_id: String)
signal characters_delete_requested(character_ids: Array)
signal character_facet_discovery_requested(character_id: String, facet_key: String)

const PLAYER_THEME: Theme = preload("res://themes/player_theme.tres")
const X_ICON: Texture2D = preload("res://assets/icons/lucide/x.svg")
const PLAYER_UI_STYLES = preload("res://scripts/ui/player_ui_styles.gd")

var debug_toggles: Dictionary = {}
var time_hour: SpinBox
var time_minute: SpinBox
var apply_time_button: Button
var status_label: Label
var close_button: Button
var content_scroll: ScrollContainer
var root_page: VBoxContainer
var generation_page: VBoxContainer
var generation_mode: OptionButton
var generation_seed_label: Label
var generation_seed_input: LineEdit
var generation_button: Button
var generation_status_label: Label
var management_page: VBoxContainer
var managed_character_list: GridContainer
var managed_character_checks: Dictionary = {}
var management_selection_label: Label
var batch_count: SpinBox
var batch_role: OptionButton
var batch_first_facet: OptionButton
var management_status_label: Label
var management_page_label: Label
var management_previous_button: Button
var management_next_button: Button
var _managed_characters: Array = []
var _selected_managed_characters: Dictionary = {}
var _management_offset := 0
var _management_total := 0
const MANAGEMENT_LIMIT := 20
const PUBLIC_ROLE_KEYS := ["general_population", "craftsperson", "builder", "laborer", "guard", "healer", "scholar", "merchant"]
const FIRST_FACET_KEYS := ["appearance.base", "experience.known_events"]
var _built := false
var _compact_mode := false

func setup() -> void:
	if _built:
		return
	_built = true
	name = "DeveloperToolsMenu"
	set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	offset_left = -342.0
	offset_top = -638.0
	offset_right = -12.0
	offset_bottom = -58.0
	visible = false
	mouse_filter = Control.MOUSE_FILTER_STOP
	z_index = 80
	theme = PLAYER_THEME
	custom_minimum_size = Vector2(330, 580)

	var shell := VBoxContainer.new()
	shell.add_theme_constant_override("separation", 9)
	add_child(shell)
	var header := HBoxContainer.new()
	shell.add_child(header)
	var title := Label.new()
	title.text = "开发者工具"
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(title)
	close_button = Button.new()
	close_button.icon = X_ICON
	close_button.expand_icon = true
	close_button.tooltip_text = "关闭开发者工具"
	close_button.custom_minimum_size = Vector2(34, 30)
	close_button.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	close_button.add_theme_constant_override("icon_max_width", 16)
	close_button.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	close_button.pressed.connect(func() -> void: close_requested.emit())
	header.add_child(close_button)

	content_scroll = ScrollContainer.new()
	content_scroll.name = "DeveloperToolsScroll"
	content_scroll.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	content_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	content_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	content_scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_AUTO
	PLAYER_UI_STYLES.apply_vertical_scrollbar(content_scroll)
	shell.add_child(content_scroll)
	var content_margin := MarginContainer.new()
	content_margin.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	content_margin.add_theme_constant_override("margin_right", 10)
	content_scroll.add_child(content_margin)
	var page_host := VBoxContainer.new()
	page_host.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	content_margin.add_child(page_host)

	root_page = VBoxContainer.new()
	root_page.add_theme_constant_override("separation", 9)
	page_host.add_child(root_page)
	_build_root_page()
	generation_page = VBoxContainer.new()
	generation_page.add_theme_constant_override("separation", 9)
	generation_page.visible = false
	page_host.add_child(generation_page)
	_build_generation_page()
	management_page = VBoxContainer.new()
	management_page.add_theme_constant_override("separation", 7)
	management_page.visible = false
	page_host.add_child(management_page)
	_build_management_page()

func _build_root_page() -> void:
	var notice := Label.new()
	notice.text = "仅开发构建可用。这里的操作会写入当前世界。"
	notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	root_page.add_child(notice)

	var management_entry := Button.new()
	management_entry.name = "CharacterManagementEntry"
	management_entry.text = "角色管理"
	management_entry.tooltip_text = "批量生成、查看、放入地图、探查分面或删除角色"
	management_entry.pressed.connect(_show_management_page)
	root_page.add_child(management_entry)

	var generation_entry := Button.new()
	generation_entry.name = "GenerateCharacterEntry"
	generation_entry.text = "单个现场生成"
	generation_entry.tooltip_text = "随机生成角色，或使用指定种子复现角色"
	generation_entry.pressed.connect(_show_generation_page)
	root_page.add_child(generation_entry)

	var time_title := Label.new()
	time_title.text = "全局时间"
	root_page.add_child(time_title)
	var time_row := HBoxContainer.new()
	time_row.add_theme_constant_override("separation", 5)
	root_page.add_child(time_row)
	time_hour = SpinBox.new()
	time_hour.min_value = 0
	time_hour.max_value = 23
	time_hour.step = 1
	time_hour.custom_minimum_size.x = 70
	time_row.add_child(time_hour)
	var separator := Label.new()
	separator.text = ":"
	time_row.add_child(separator)
	time_minute = SpinBox.new()
	time_minute.min_value = 0
	time_minute.max_value = 59
	time_minute.step = 1
	time_minute.custom_minimum_size.x = 70
	time_row.add_child(time_minute)
	apply_time_button = Button.new()
	apply_time_button.text = "调整"
	apply_time_button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	apply_time_button.pressed.connect(func() -> void:
		time_adjust_requested.emit(int(time_hour.value) * 60 + int(time_minute.value))
	)
	time_row.add_child(apply_time_button)

	var debug_title := Label.new()
	debug_title.text = "地图调试覆盖"
	root_page.add_child(debug_title)
	_add_debug_toggle(root_page, "vision", "视野", "显示被墙体截断的角色视野")
	_add_debug_toggle(root_page, "hearing", "听力", "显示不同声强的听觉参考范围")
	_add_debug_toggle(root_page, "collision", "碰撞箱", "显示角色占位与物件碰撞轮廓")
	_add_debug_toggle(root_page, "navigation", "导航格", "按需加载并显示 10cm 导航格与阻挡单元")

	status_label = Label.new()
	status_label.visible = false
	status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	root_page.add_child(status_label)

func _build_generation_page() -> void:
	var back_button := Button.new()
	back_button.name = "DeveloperCharacterGenerationBack"
	back_button.text = "返回"
	back_button.tooltip_text = "返回开发者工具"
	back_button.pressed.connect(_show_root_page)
	generation_page.add_child(back_button)

	var title := Label.new()
	title.text = "生成角色"
	generation_page.add_child(title)
	var description := Label.new()
	description.text = "选择生成方式，再到地图上点击放置位置。"
	description.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	generation_page.add_child(description)

	var mode_label := Label.new()
	mode_label.text = "生成方式"
	generation_page.add_child(mode_label)
	generation_mode = OptionButton.new()
	generation_mode.name = "DeveloperCharacterGenerationMode"
	generation_mode.add_item("随机生成", 0)
	generation_mode.add_item("指定种子", 1)
	generation_mode.item_selected.connect(func(_index: int) -> void: _refresh_generation_mode())
	generation_page.add_child(generation_mode)

	generation_seed_label = Label.new()
	generation_seed_label.text = "种子"
	generation_page.add_child(generation_seed_label)
	generation_seed_input = LineEdit.new()
	generation_seed_input.name = "DeveloperCharacterSeed"
	generation_seed_input.placeholder_text = "输入可复现的种子"
	generation_seed_input.max_length = 240
	generation_seed_input.text_submitted.connect(func(_text: String) -> void: _request_character_placement())
	generation_page.add_child(generation_seed_input)

	generation_button = Button.new()
	generation_button.name = "GenerateCharacterButton"
	generation_button.text = "生成角色"
	generation_button.tooltip_text = "关闭面板并用地图光标选择放置位置"
	generation_button.pressed.connect(_request_character_placement)
	generation_page.add_child(generation_button)
	generation_status_label = Label.new()
	generation_status_label.visible = false
	generation_status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	generation_page.add_child(generation_status_label)
	_refresh_generation_mode()

func _build_management_page() -> void:
	var back_button := Button.new()
	back_button.text = "返回"
	back_button.pressed.connect(_show_root_page)
	management_page.add_child(back_button)
	var title := Label.new()
	title.text = "角色管理 / 开发验收"
	management_page.add_child(title)
	var hint := Label.new()
	hint.text = "批量生成只创建轻量草稿；选中草稿后再放入地图。"
	hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	management_page.add_child(hint)

	var count_row := HBoxContainer.new()
	management_page.add_child(count_row)
	var count_label := Label.new()
	count_label.text = "数量"
	count_label.custom_minimum_size.x = 54
	count_row.add_child(count_label)
	batch_count = SpinBox.new()
	batch_count.min_value = 1
	batch_count.max_value = 1000
	batch_count.value = 10
	batch_count.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	count_row.add_child(batch_count)
	var generate_batch := Button.new()
	generate_batch.name = "GenerateCharacterBatchButton"
	generate_batch.text = "批量生成"
	generate_batch.pressed.connect(_request_character_batch)
	count_row.add_child(generate_batch)

	batch_role = OptionButton.new()
	var role_labels := ["普通人群", "匠人", "营造者", "劳工", "守卫", "医者", "学者", "商人"]
	for index in range(PUBLIC_ROLE_KEYS.size()):
		batch_role.add_item("公开身份：%s" % role_labels[index], index)
	management_page.add_child(batch_role)
	batch_first_facet = OptionButton.new()
	var facet_labels := ["第一面：外貌", "第一面：人物经历"]
	for index in range(FIRST_FACET_KEYS.size()):
		batch_first_facet.add_item(facet_labels[index], index)
	management_page.add_child(batch_first_facet)

	var list_row := HBoxContainer.new()
	management_page.add_child(list_row)
	var refresh_button := Button.new()
	refresh_button.text = "刷新角色"
	refresh_button.pressed.connect(func() -> void: character_management_refresh_requested.emit(_management_offset, MANAGEMENT_LIMIT))
	list_row.add_child(refresh_button)
	management_page_label = Label.new()
	management_page_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	management_page_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	list_row.add_child(management_page_label)

	var selection_row := HBoxContainer.new()
	selection_row.add_theme_constant_override("separation", 5)
	management_page.add_child(selection_row)
	var select_page_button := Button.new()
	select_page_button.name = "SelectDeletableCharactersOnPage"
	select_page_button.text = "全选本页可删除"
	select_page_button.pressed.connect(_select_deletable_characters_on_page)
	selection_row.add_child(select_page_button)
	var clear_selection_button := Button.new()
	clear_selection_button.name = "ClearManagedCharacterSelection"
	clear_selection_button.text = "清空"
	clear_selection_button.pressed.connect(clear_managed_character_selection)
	selection_row.add_child(clear_selection_button)
	management_selection_label = Label.new()
	management_selection_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	management_selection_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	selection_row.add_child(management_selection_label)
	managed_character_list = GridContainer.new()
	managed_character_list.name = "ManagedCharacterList"
	managed_character_list.columns = 2
	managed_character_list.add_theme_constant_override("h_separation", 4)
	managed_character_list.add_theme_constant_override("v_separation", 3)
	managed_character_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	management_page.add_child(managed_character_list)
	var page_row := HBoxContainer.new()
	management_page.add_child(page_row)
	management_previous_button = Button.new()
	management_previous_button.text = "上一页"
	management_previous_button.pressed.connect(_previous_management_page)
	page_row.add_child(management_previous_button)
	management_next_button = Button.new()
	management_next_button.text = "下一页"
	management_next_button.pressed.connect(_next_management_page)
	page_row.add_child(management_next_button)

	var action_row := HBoxContainer.new()
	management_page.add_child(action_row)
	var place_button := Button.new()
	place_button.text = "放入地图"
	place_button.pressed.connect(_request_selected_draft_placement)
	action_row.add_child(place_button)
	var delete_button := Button.new()
	delete_button.text = "删除所选"
	delete_button.pressed.connect(_request_selected_character_delete)
	action_row.add_child(delete_button)

	var discover_title := Label.new()
	discover_title.text = "人物经历（读取当前世界，首次生成后冻结）"
	discover_title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	management_page.add_child(discover_title)
	var discover_button := Button.new()
	discover_button.text = "了解人物经历"
	discover_button.pressed.connect(func() -> void: _request_selected_facet("experience.known_events"))
	management_page.add_child(discover_button)
	var speech_hint := Label.new()
	speech_hint.text = "言谈印象：回到地图对角色说话；角色首次真实回复后自动形成。"
	speech_hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	management_page.add_child(speech_hint)
	management_status_label = Label.new()
	management_status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	management_status_label.visible = false
	management_page.add_child(management_status_label)

func _add_debug_toggle(parent: VBoxContainer, key: String, label: String, tooltip: String) -> void:
	var toggle := CheckButton.new()
	toggle.text = label
	toggle.tooltip_text = tooltip
	toggle.toggled.connect(func(value: bool) -> void: debug_layer_changed.emit(key, value))
	parent.add_child(toggle)
	debug_toggles[key] = toggle

func _show_root_page() -> void:
	root_page.visible = true
	generation_page.visible = false
	management_page.visible = false
	content_scroll.scroll_vertical = 0
	if close_button.is_inside_tree():
		close_button.call_deferred("grab_focus")

func _show_generation_page() -> void:
	root_page.visible = false
	generation_page.visible = true
	management_page.visible = false
	content_scroll.scroll_vertical = 0
	generation_status_label.visible = false
	generation_button.call_deferred("grab_focus")

func _show_management_page() -> void:
	root_page.visible = false
	generation_page.visible = false
	management_page.visible = true
	content_scroll.scroll_vertical = 0
	character_management_refresh_requested.emit(_management_offset, MANAGEMENT_LIMIT)

func _request_character_batch() -> void:
	var nonce := "%s-%s" % [Time.get_unix_time_from_system(), randi()]
	character_batch_generation_requested.emit({
		"idempotencyKey": "developer-ui-%s" % nonce,
		"batchSeed": "developer-ui-%s" % nonce,
		"count": int(batch_count.value),
		"publicRoleKey": PUBLIC_ROLE_KEYS[batch_role.selected],
		"firstFacetKey": FIRST_FACET_KEYS[batch_first_facet.selected],
		"anchorDomainKeys": [],
		"ageRange": {"minimumYears": 18, "maximumYears": 70},
		"specialGroups": [],
	})
	show_management_status("正在批量生成轻量草稿…")

func _selected_managed_character() -> Dictionary:
	if _selected_managed_characters.size() != 1:
		return {}
	return _selected_managed_characters.values()[0]

func _request_selected_draft_placement() -> void:
	var character := _selected_managed_character()
	if character.is_empty():
		show_management_status("放入地图一次只处理一名角色，请只勾选一名。", true)
		return
	if str(character.get("foundationState", "")) != "draft":
		show_management_status("这个角色已经在地图中。", true)
		return
	character_draft_placement_requested.emit(str(character.get("id", "")))

func _request_selected_character_delete() -> void:
	var character_ids := selected_managed_character_ids()
	if character_ids.is_empty():
		show_management_status("请先选择角色。", true)
		return
	characters_delete_requested.emit(character_ids)

func _request_selected_facet(facet_key: String) -> void:
	var character := _selected_managed_character()
	if character.is_empty():
		show_management_status("探查一次只处理一名角色，请只勾选一名。", true)
		return
	character_facet_discovery_requested.emit(str(character.get("id", "")), facet_key)
	show_management_status("正在形成并登记这次了解…")

func _previous_management_page() -> void:
	_management_offset = maxi(0, _management_offset - MANAGEMENT_LIMIT)
	character_management_refresh_requested.emit(_management_offset, MANAGEMENT_LIMIT)

func _next_management_page() -> void:
	if _management_offset + MANAGEMENT_LIMIT >= _management_total:
		return
	_management_offset += MANAGEMENT_LIMIT
	character_management_refresh_requested.emit(_management_offset, MANAGEMENT_LIMIT)

func set_managed_characters(response: Dictionary) -> void:
	_management_total = int(response.get("total", 0))
	_management_offset = int(response.get("offset", 0))
	_managed_characters = response.get("characters", [])
	for child in managed_character_list.get_children():
		managed_character_list.remove_child(child)
		child.queue_free()
	managed_character_checks.clear()
	for character_value in _managed_characters:
		if not character_value is Dictionary:
			continue
		var character_id := str(character_value.get("id", ""))
		if _selected_managed_characters.has(character_id):
			_selected_managed_characters[character_id] = character_value
		var state_label := "草稿" if str(character_value.get("foundationState", "")) == "draft" else "地图中"
		var check := CheckBox.new()
		check.text = "%s · %s" % [str(character_value.get("name", "未命名")), state_label]
		check.tooltip_text = "%s；公开身份：%s%s" % [
			state_label,
			str(character_value.get("publicRoleKey", "general_population")),
			"；可永久删除" if bool(character_value.get("canDelete", false)) else "；受保护，不可删除",
		]
		check.set_pressed_no_signal(_selected_managed_characters.has(character_id))
		check.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		check.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		check.toggled.connect(_on_managed_character_toggled.bind(character_value))
		managed_character_list.add_child(check)
		managed_character_checks[character_id] = check
	var first := _management_offset + 1 if _management_total > 0 else 0
	var last := mini(_management_offset + _managed_characters.size(), _management_total)
	management_page_label.text = "%d–%d / %d" % [first, last, _management_total]
	management_previous_button.disabled = _management_offset <= 0
	management_next_button.disabled = _management_offset + MANAGEMENT_LIMIT >= _management_total
	_refresh_selection_label()

func set_compact_mode(enabled: bool) -> void:
	_compact_mode = enabled
	if not _built:
		return
	managed_character_list.columns = 3 if enabled else 2
	custom_minimum_size = Vector2(510, 580) if enabled else Vector2(430, 580)
	offset_left = -522.0 if enabled else -442.0

func _set_managed_character_selected(character: Dictionary, selected: bool) -> void:
	var character_id := str(character.get("id", ""))
	if character_id.is_empty():
		return
	if selected:
		_selected_managed_characters[character_id] = character
	else:
		_selected_managed_characters.erase(character_id)
	_refresh_selection_label()

func _on_managed_character_toggled(selected: bool, character: Dictionary) -> void:
	_set_managed_character_selected(character, selected)

func _select_deletable_characters_on_page() -> void:
	for character_value in _managed_characters:
		if not character_value is Dictionary or not bool(character_value.get("canDelete", false)):
			continue
		var character_id := str(character_value.get("id", ""))
		_selected_managed_characters[character_id] = character_value
		if managed_character_checks.has(character_id):
			var check: CheckBox = managed_character_checks[character_id]
			check.set_pressed_no_signal(true)
	_refresh_selection_label()

func clear_managed_character_selection() -> void:
	_selected_managed_characters.clear()
	for check_value in managed_character_checks.values():
		var check: CheckBox = check_value
		check.set_pressed_no_signal(false)
	_refresh_selection_label()

func remove_managed_characters(character_ids: Array) -> void:
	for character_id_value in character_ids:
		_selected_managed_characters.erase(str(character_id_value))
	_refresh_selection_label()

func selected_managed_character_ids() -> Array[String]:
	var result: Array[String] = []
	for character_id_value in _selected_managed_characters.keys():
		result.append(str(character_id_value))
	result.sort()
	return result

func _refresh_selection_label() -> void:
	management_selection_label.text = "已选 %d" % _selected_managed_characters.size()

func show_management_status(message: String, is_error := false) -> void:
	management_status_label.text = message
	management_status_label.visible = not message.is_empty()
	if is_error:
		management_status_label.add_theme_color_override("font_color", Color("9a4f45"))
	else:
		management_status_label.remove_theme_color_override("font_color")

func _refresh_generation_mode() -> void:
	var seeded := generation_mode.selected == 1
	generation_seed_label.visible = seeded
	generation_seed_input.visible = seeded
	if seeded and generation_seed_input.is_inside_tree():
		generation_seed_input.call_deferred("grab_focus")

func _request_character_placement() -> void:
	var generation := {"mode": "random"}
	if generation_mode.selected == 1:
		var seed := generation_seed_input.text.strip_edges()
		if seed.is_empty():
			generation_status_label.text = "请输入种子。"
			generation_status_label.visible = true
			generation_status_label.add_theme_color_override("font_color", Color("9a4f45"))
			generation_seed_input.grab_focus()
			return
		generation = {"mode": "seeded", "seed": seed}
	generation_status_label.visible = false
	character_placement_requested.emit(generation)

func open() -> void:
	visible = true
	_show_root_page()

func close() -> void:
	visible = false

func handle_cancel() -> void:
	if generation_page.visible or management_page.visible:
		_show_root_page()
	else:
		close_requested.emit()

func set_debug_layers(values: Dictionary) -> void:
	for key_value in debug_toggles:
		var key := str(key_value)
		var toggle: CheckButton = debug_toggles[key]
		toggle.set_pressed_no_signal(bool(values.get(key, false)))

func set_world_time(time_of_day_minutes: int) -> void:
	var normalized := posmod(time_of_day_minutes, 24 * 60)
	time_hour.value = normalized / 60
	time_minute.value = normalized % 60

func set_busy(value: bool) -> void:
	apply_time_button.disabled = value

func show_status(message: String, is_error := false) -> void:
	status_label.text = message
	status_label.visible = not message.is_empty()
	if is_error:
		status_label.add_theme_color_override("font_color", Color("9a4f45"))
	else:
		status_label.remove_theme_color_override("font_color")
