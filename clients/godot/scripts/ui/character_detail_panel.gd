class_name CharacterDetailPanel
extends PanelContainer

const PLAYER_UI_STYLES = preload("res://scripts/ui/player_ui_styles.gd")

signal close_requested
signal appearance_edit_requested
signal avatar_choose_requested
signal avatar_reset_requested
signal object_requested(object_key: String)
signal reference_preview_requested(reference: Dictionary)
signal reference_preview_hidden
signal history_requested(character_id: String)

const DESKTOP_BREAKPOINT := 1040.0
const SUMMARY_WIDTH := 332.0
const DETAIL_WIDTH := 510.0

var _built := false
var _narrow := false
var _showing_detail := false
var _viewport_width := 1280.0
var _active_section := "overview"
var _selected_character_id := ""
var _character: Dictionary = {}
var _observation: Dictionary = {}
var _runtime: Dictionary = {}
var _scene: Dictionary = {}
var _catalogs: Dictionary = {}

var _main_row: HBoxContainer
var _summary: VBoxContainer
var _summary_scroll: ScrollContainer
var _summary_scroll_margin: MarginContainer
var _detail: VBoxContainer
var _breadcrumb: Label
var _avatar: TextureRect
var _name_label: Label
var _summary_text: RichTextLabel
var _detail_title: Label
var _detail_text: RichTextLabel
var _detail_collapse: Button
var _appearance_button: Button
var _avatar_reset_button: Button
var _tab_buttons: Dictionary = {}

func _ready() -> void:
	_ensure_built()

func _ensure_built() -> void:
	if _built:
		return
	_built = true
	custom_minimum_size = Vector2(SUMMARY_WIDTH + DETAIL_WIDTH + 16.0, 560.0)
	_main_row = HBoxContainer.new()
	_main_row.add_theme_constant_override("separation", 12)
	add_child(_main_row)

	_summary = VBoxContainer.new()
	_summary.custom_minimum_size.x = SUMMARY_WIDTH
	_summary.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_summary.add_theme_constant_override("separation", 7)
	_main_row.add_child(_summary)
	var summary_head := HBoxContainer.new()
	_summary.add_child(summary_head)
	_breadcrumb = Label.new()
	_breadcrumb.text = "世界 / 人物"
	_breadcrumb.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_breadcrumb.add_theme_color_override("font_color", Color("7c6b4c"))
	summary_head.add_child(_breadcrumb)
	var close_button := Button.new()
	close_button.text = "关闭"
	close_button.focus_mode = Control.FOCUS_ALL
	close_button.pressed.connect(func() -> void: close_requested.emit())
	summary_head.add_child(close_button)
	_summary_scroll = ScrollContainer.new()
	_summary_scroll.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_summary_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_summary_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_summary_scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_AUTO
	PLAYER_UI_STYLES.apply_vertical_scrollbar(_summary_scroll)
	_summary.add_child(_summary_scroll)
	_summary_scroll_margin = MarginContainer.new()
	_summary_scroll_margin.add_theme_constant_override("margin_right", 10)
	_summary_scroll_margin.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_summary_scroll.add_child(_summary_scroll_margin)
	var summary_content := VBoxContainer.new()
	summary_content.custom_minimum_size.x = SUMMARY_WIDTH - 36.0
	summary_content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	summary_content.add_theme_constant_override("separation", 7)
	_summary_scroll_margin.add_child(summary_content)
	var identity_row := HBoxContainer.new()
	identity_row.add_theme_constant_override("separation", 9)
	summary_content.add_child(identity_row)
	_avatar = TextureRect.new()
	_avatar.custom_minimum_size = Vector2(72, 72)
	_avatar.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_avatar.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_avatar.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	identity_row.add_child(_avatar)
	var identity_text := VBoxContainer.new()
	identity_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	identity_row.add_child(identity_text)
	_name_label = Label.new()
	_name_label.add_theme_font_size_override("font_size", 18)
	identity_text.add_child(_name_label)
	var avatar_actions := HBoxContainer.new()
	identity_text.add_child(avatar_actions)
	var choose_avatar := Button.new()
	choose_avatar.text = "头像"
	choose_avatar.tooltip_text = "选择只保存在本机的角色头像"
	choose_avatar.pressed.connect(func() -> void: avatar_choose_requested.emit())
	avatar_actions.add_child(choose_avatar)
	_avatar_reset_button = Button.new()
	_avatar_reset_button.text = "重置"
	_avatar_reset_button.pressed.connect(func() -> void: avatar_reset_requested.emit())
	avatar_actions.add_child(_avatar_reset_button)
	_appearance_button = Button.new()
	_appearance_button.text = "编辑外貌"
	_appearance_button.pressed.connect(func() -> void: appearance_edit_requested.emit())
	identity_text.add_child(_appearance_button)
	_summary_text = RichTextLabel.new()
	_summary_text.bbcode_enabled = true
	_summary_text.fit_content = true
	_summary_text.scroll_active = false
	_summary_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_summary_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_summary_text.add_theme_color_override("default_color", Color("333831"))
	_summary_text.meta_hover_started.connect(_on_reference_meta_hover_started)
	_summary_text.meta_hover_ended.connect(_on_reference_meta_hover_ended)
	summary_content.add_child(_summary_text)
	var details_button := Button.new()
	details_button.text = "展开人物资料"
	details_button.focus_mode = Control.FOCUS_ALL
	details_button.pressed.connect(_open_detail_page)
	summary_content.add_child(details_button)
	var history_button := Button.new()
	history_button.text = "查看经历与关系"
	history_button.focus_mode = Control.FOCUS_ALL
	history_button.pressed.connect(func() -> void:
		if not _selected_character_id.is_empty():
			history_requested.emit(_selected_character_id)
	)
	summary_content.add_child(history_button)

	_detail = VBoxContainer.new()
	_detail.custom_minimum_size.x = DETAIL_WIDTH
	_detail.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_detail.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_detail.add_theme_constant_override("separation", 7)
	_main_row.add_child(_detail)
	var detail_head := HBoxContainer.new()
	_detail.add_child(detail_head)
	_detail_title = Label.new()
	_detail_title.text = "人物资料"
	_detail_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_detail_title.add_theme_font_size_override("font_size", 16)
	detail_head.add_child(_detail_title)
	_detail_collapse = Button.new()
	_detail_collapse.text = "收起"
	_detail_collapse.tooltip_text = "收起人物资料，返回人物摘要"
	_detail_collapse.visible = false
	_detail_collapse.focus_mode = Control.FOCUS_ALL
	_detail_collapse.pressed.connect(_return_to_summary)
	detail_head.add_child(_detail_collapse)
	var tabs := HBoxContainer.new()
	tabs.add_theme_constant_override("separation", 4)
	_detail.add_child(tabs)
	for entry in [
		{"key": "overview", "label": "总览"},
		{"key": "observable", "label": "可观察"},
		{"key": "body", "label": "身体"},
		{"key": "skills", "label": "技能"},
		{"key": "attributes", "label": "属性"},
		{"key": "items", "label": "随身物"},
	]:
		var tab := Button.new()
		tab.text = str(entry.label)
		tab.toggle_mode = true
		tab.focus_mode = Control.FOCUS_ALL
		tab.pressed.connect(_select_section.bind(str(entry.key)))
		tabs.add_child(tab)
		_tab_buttons[str(entry.key)] = tab
	var scroll := ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_detail.add_child(scroll)
	_detail_text = RichTextLabel.new()
	_detail_text.bbcode_enabled = true
	_detail_text.fit_content = true
	_detail_text.scroll_active = false
	_detail_text.selection_enabled = true
	_detail_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_detail_text.custom_minimum_size.x = DETAIL_WIDTH - 24.0
	_detail_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_detail_text.add_theme_color_override("default_color", Color("333831"))
	_detail_text.meta_clicked.connect(_on_detail_meta_clicked)
	_detail_text.meta_hover_started.connect(_on_reference_meta_hover_started)
	_detail_text.meta_hover_ended.connect(_on_reference_meta_hover_ended)
	scroll.add_child(_detail_text)
	_select_section("overview")

func show_character(
	character: Dictionary,
	observation: Dictionary,
	runtime: Dictionary,
	scene: Dictionary,
	catalogs: Dictionary,
	avatar: Texture2D,
	avatar_can_reset: bool,
	viewport_width: float,
) -> void:
	_ensure_built()
	var character_id := str(character.get("identity", {}).get("id", ""))
	if character_id != _selected_character_id:
		_selected_character_id = character_id
		_showing_detail = false
		_active_section = "overview"
	_character = character
	_observation = observation
	_runtime = runtime
	_scene = scene
	_catalogs = catalogs
	_avatar.texture = avatar
	_avatar_reset_button.disabled = not avatar_can_reset
	_name_label.text = str(character.get("identity", {}).get("name", "角色"))
	_breadcrumb.text = "世界 / 人物 / %s" % _name_label.text
	var appearance_value: Variant = character.get("profile", {}).get("appearance")
	_appearance_button.visible = str(character.get("detailAccess", "full")) == "full" and (
		appearance_value == null or (appearance_value is Dictionary and int(appearance_value.get("version", 1)) == 1)
	)
	visible = true
	set_viewport_width(viewport_width)
	_render_summary()
	_render_section()

func update_data(observation: Dictionary, runtime: Dictionary, viewport_width: float) -> void:
	_observation = observation
	_runtime = runtime
	set_viewport_width(viewport_width)
	_render_summary()
	_render_section()

func set_avatar(texture: Texture2D, can_reset: bool) -> void:
	_avatar.texture = texture
	_avatar_reset_button.disabled = not can_reset

func set_viewport_width(viewport_width: float) -> void:
	_viewport_width = viewport_width
	_narrow = viewport_width < DESKTOP_BREAKPOINT
	if _narrow:
		custom_minimum_size = Vector2(minf(520.0, viewport_width - 24.0), 560.0)
		_summary.visible = not _showing_detail
		_detail.visible = _showing_detail
	else:
		custom_minimum_size = Vector2(
			SUMMARY_WIDTH + DETAIL_WIDTH + 16.0 if _showing_detail else SUMMARY_WIDTH,
			560.0,
		)
		_summary.visible = true
		_detail.visible = _showing_detail
	_detail_collapse.visible = _showing_detail

func _open_detail_page() -> void:
	_showing_detail = true
	set_viewport_width(_viewport_width)
	if _detail_collapse.is_inside_tree():
		_detail_collapse.grab_focus()

func _return_to_summary() -> void:
	_showing_detail = false
	set_viewport_width(_viewport_width)

func _select_section(section: String) -> void:
	_active_section = section
	for key_value in _tab_buttons:
		var key := str(key_value)
		(_tab_buttons[key] as Button).button_pressed = key == section
	_render_section()

func _render_summary() -> void:
	if _character.is_empty():
		return
	var identity: Dictionary = _character.get("identity", {})
	var control: Dictionary = _character.get("control", {})
	var action_text := _current_action_text(str(identity.get("id", "")))
	var lines: Array[String] = ["[color=#8a6b35]%s[/color]" % (
		"你正在扮演" if str(control.get("controlMode", "")) == "player_direct" else "眼前的人物"
	)]
	if action_text != "无":
		lines.append("当前状态  %s" % action_text)
	lines.append("")
	lines.append(_section_heading("可观察资料"))
	_append_observable_sections(lines, true)
	_summary_text.text = "\n".join(lines)

func _render_section() -> void:
	if not _built or _character.is_empty():
		return
	var title_names := {"overview": "总览", "observable": "可观察资料", "body": "身体与状态", "skills": "技能目录", "attributes": "属性", "items": "随身物"}
	_detail_title.text = "%s / %s" % [_name_label.text, str(title_names.get(_active_section, "资料"))]
	if _active_section == "observable":
		_detail_text.text = _observable_text()
	elif _active_section == "body":
		_detail_text.text = _body_text()
	elif _active_section == "skills":
		_detail_text.text = _skills_text()
	elif _active_section == "items":
		_detail_text.text = _items_text()
	elif _active_section == "attributes":
		_detail_text.text = _attributes_text()
	else:
		_detail_text.text = _overview_text()

func _overview_text() -> String:
	var identity: Dictionary = _character.get("identity", {})
	var character_id := str(identity.get("id", ""))
	var spatial := _current_spatial(character_id)
	var lines: Array[String] = [_section_heading("基本资料"), "姓名  %s" % _escape(str(identity.get("name", "未知")))]
	if str(_character.get("detailAccess", "")) == "full":
		lines.append("性别  %s" % ("女" if str(identity.get("sexAtBirth", "")) == "female" else "男"))
		lines.append("出生日期  %s" % _date_label(str(identity.get("birthAt", ""))))
		lines.append("年龄  %s" % _age_label(str(identity.get("birthAt", ""))))
	lines.append("")
	lines.append(_section_heading("人物状态"))
	lines.append("当前行动  %s" % _current_action_text(character_id))
	lines.append("所在位置  %.2f, %.2f 米" % [float(spatial.get("xMeters", 0.0)), float(spatial.get("yMeters", 0.0))])
	if str(_character.get("detailAccess", "")) == "full":
		lines.append("职业  %s" % _occupation_label())
	lines.append("")
	lines.append(_section_heading("可观察资料"))
	_append_observable_sections(lines, true)
	return "\n".join(lines)

func _observable_text() -> String:
	var lines: Array[String] = []
	_append_observable_sections(lines, false)
	return "\n".join(lines)

func _append_observable_sections(lines: Array[String], compact: bool) -> void:
	var observed_identity: Variant = _observation.get("observedCharacterIdentity")
	if observed_identity is Dictionary:
		lines.append(_section_heading("人物印象"))
		lines.append("性别  %s" % ("女" if str(observed_identity.get("sex", "")) == "female" else "男"))
		var apparent_age: Dictionary = observed_identity.get("apparentAgeRange", {})
		if not apparent_age.is_empty():
			lines.append("外观年龄  约 %d～%d 岁" % [
				int(apparent_age.get("minimumYears", 0)),
				int(apparent_age.get("maximumYears", 0)),
			])
		lines.append("")
	lines.append(_section_heading("外貌"))
	if _observation.is_empty():
		lines.append("正在观察…")
	elif bool(_observation.get("visible", false)):
		var visual_count := 0
		for value in _observation.get("description", {}).get("lines", []):
			if value is Dictionary:
				lines.append(_escape(str(value.get("text", ""))))
				visual_count += 1
		if visual_count == 0:
			for fact_value in _observation.get("facts", []):
				lines.append(_escape(str(fact_value)))
				visual_count += 1
		if visual_count == 0:
			lines.append("没有看清更多细节")
	else:
		lines.append("目前看不清这个人")
	lines.append("")
	lines.append(_section_heading("气味"))
	var olfactory_value: Variant = _observation.get("olfactory")
	if olfactory_value is Dictionary and bool(olfactory_value.get("detected", false)):
		for fact_value in olfactory_value.get("facts", []):
			lines.append(_escape(str(fact_value)))
	else:
		lines.append("没有闻到明显气味")
	if not compact:
		lines.append("")
		lines.append(_section_heading("声音"))
		var sounds: Array = _observation.get("audibleFromTarget", [])
		if sounds.is_empty():
			lines.append("没有听见来自这个人的声音")
		for sound_value in sounds:
			if sound_value is Dictionary:
				for fact_value in sound_value.get("facts", []):
					lines.append(_escape(str(fact_value)))
	lines.append("")
	lines.append(_section_heading("已经了解到的其他侧面"))
	var known_facets: Array = _observation.get("knownCharacterFacets", [])
	if known_facets.is_empty():
		lines.append("还没有了解到更多")
	for facet_value in known_facets:
		if not facet_value is Dictionary:
			continue
		var facet_labels := {
			"speech.observable": "言谈印象",
			"experience.known_events": "人物经历",
		}
		lines.append("[color=#8a6b35]%s[/color]" % _escape(str(facet_labels.get(str(facet_value.get("facetKey", "")), "其他了解"))))
		var experience_context: Variant = facet_value.get("experienceContext")
		if str(facet_value.get("facetKey", "")) == "experience.known_events" and experience_context is Dictionary:
			for fact_value in experience_context.get("facts", []):
				if fact_value is Dictionary:
					lines.append(_experience_fact_bbcode(fact_value))
		else:
			for fact_value in facet_value.get("observedFacts", []):
				lines.append(_escape(str(fact_value)))
	lines.append("")
	lines.append(_section_heading("可见随身物"))
	var visible_items := _visible_item_observations()
	if visible_items.is_empty():
		lines.append("无")
	for related_value in visible_items:
		var item_line := _escape(str(related_value.get("displayName", "物品")))
		var facts := "；".join(_string_array(related_value.get("facts", [])))
		if not compact and not facts.is_empty():
			item_line += " · %s" % _escape(facts)
		lines.append(item_line)

func _visible_item_observations() -> Array[Dictionary]:
	var visible_items: Array[Dictionary] = []
	for value in _observation.get("relatedObservations", []):
		if value is Dictionary:
			var target: Dictionary = value.get("target", {})
			if str(target.get("kind", "")) == "scene_object":
				visible_items.append(value)
	return visible_items

func _section_heading(value: String) -> String:
	return "[color=#5f6c58][font_size=15]%s[/font_size][/color]" % _escape(value)

func _body_text() -> String:
	if str(_character.get("detailAccess", "")) != "full":
		return "%s\n未知" % _section_heading("身体资料")
	var body_parts: Array = _character.get("bodyParts", [])
	var body_measurements: Dictionary = {}
	for value in body_parts:
		if value is Dictionary and str(value.get("definitionKey", "")) == "body":
			body_measurements = value
			break
	var lines: Array[String] = [_section_heading("整体测量")]
	if body_measurements.is_empty():
		lines.append("尚未生成整体身体测量")
	else:
		lines.append("身高 %s · 肩宽 %s · 体厚 %s · 体重 %s" % [
			_millimeters_as_centimeters(body_measurements.get("lengthMm")),
			_millimeters_as_centimeters(body_measurements.get("widthMm")),
			_millimeters_as_centimeters(body_measurements.get("thicknessMm")),
			_grams_as_kilograms(body_measurements.get("weightGrams")),
		])
	lines.append("细分部位只显示已经测量或规则明确生成的尺寸；未测量不代表该部位不存在。")
	lines.append("")
	lines.append(_section_heading("身体部位（%d）" % body_parts.size()))
	for value in body_parts:
		if value is Dictionary:
			lines.append("%s  发育 %.1f / 完整 %.1f / 长 %smm / 宽 %smm / 厚 %smm / %sg" % [
				_body_part_display_name(str(value.get("definitionKey", ""))), float(value.get("development", 0.0)), float(value.get("integrity", 0.0)),
				_value_or_unknown(value.get("lengthMm")), _value_or_unknown(value.get("widthMm")),
				_value_or_unknown(value.get("thicknessMm")), _value_or_unknown(value.get("weightGrams")),
			])
	lines.append("")
	lines.append(_section_heading("伤病（%d）" % _character.get("bodyConditions", []).size()))
	if _character.get("bodyConditions", []).is_empty():
		lines.append("无已登记伤病")
	for value in _character.get("bodyConditions", []):
		if value is Dictionary:
			lines.append("%s  严重 %.1f / 疼痛 %.1f / 出血 %.2fml/min / 感染 %.1f" % [
				_condition_label(str(value.get("conditionKey", ""))), float(value.get("severity", 0.0)), float(value.get("pain", 0.0)),
				float(value.get("bleedingRateMlPerMin", 0.0)), float(value.get("infectionLevel", 0.0)),
			])
	lines.append("")
	lines.append(_section_heading("身体能力"))
	for value in _character.get("bodyCapabilities", []):
		if value is Dictionary:
			lines.append("%s  %s / %.2f" % [
				_capability_label(str(value.get("key", ""))),
				_capability_status_label(str(value.get("status", ""))),
				float(value.get("factor", 0.0)),
			])
	return "\n".join(lines)

func _millimeters_as_centimeters(value: Variant) -> String:
	return "未知" if value == null else "%.1fcm" % (float(value) / 10.0)

func _grams_as_kilograms(value: Variant) -> String:
	return "未知" if value == null else "%.1fkg" % (float(value) / 1000.0)

func _skills_text() -> String:
	var records := {}
	for value in _character.get("skills", []):
		if value is Dictionary:
			records[str(value.get("skillKey", ""))] = value
	var can_read := str(_character.get("detailAccess", "")) == "full"
	var lines: Array[String] = [_section_heading("技能目录（%d）" % _catalogs.get("skills", []).size())]
	for catalog_value in _catalogs.get("skills", []):
		if not catalog_value is Dictionary:
			continue
		var key := str(catalog_value.get("key", ""))
		var record_value: Variant = records.get(key)
		if record_value is Dictionary:
			var record: Dictionary = record_value
			lines.append("%s  %d级 / 经验 %.1f / %s" % [
				_escape(str(catalog_value.get("displayName", key))), int(record.get("level", 0)),
				float(record.get("experience", 0.0)), _talent_label(str(record.get("talent", "ordinary"))),
			])
		elif can_read:
			lines.append("%s  尚未定型" % _escape(str(catalog_value.get("displayName", key))))
		else:
			lines.append("%s  未知" % _escape(str(catalog_value.get("displayName", key))))
	return "\n".join(lines)

func _items_text() -> String:
	var character_id := str(_character.get("identity", {}).get("id", ""))
	var can_read_inventory := str(_character.get("detailAccess", "")) == "full"
	var lines: Array[String] = [_section_heading("当前实际携带" if can_read_inventory else "当前可见随身物")]
	if can_read_inventory:
		var states: Array[Dictionary] = []
		for value in _runtime.get("objectStates", []):
			if value is Dictionary and str(value.get("carrierCharacterId", "")) == character_id:
				states.append(value)
		states.sort_custom(func(left: Dictionary, right: Dictionary) -> bool:
			return str(left.get("objectKey", "")) < str(right.get("objectKey", ""))
		)
		if states.is_empty():
			lines.append("无")
		for state in states:
			var key := str(state.get("objectKey", ""))
			lines.append("[url=object:%s]%s[/url] · %s · %s" % [
				key, _escape(_object_display_name(key)), _item_location_text(state),
				_exposure_label(str(state.get("observationExposure", "unknown"))),
			])
	else:
		var related := _visible_item_observations()
		if related.is_empty():
			lines.append("无")
		for value in related:
			var target: Dictionary = value.get("target", {})
			var key := str(target.get("key", ""))
			lines.append("[url=object:%s]%s[/url] · %s" % [
				key, _escape(str(value.get("displayName", "可见物品"))),
				"；".join(_string_array(value.get("facts", []))),
			])
	return "\n".join(lines)

func _attributes_text() -> String:
	if str(_character.get("detailAccess", "")) != "full":
		return "%s\n未知" % _section_heading("属性")
	var lines: Array[String] = [_section_heading("性格倾向")]
	var tendency_names := {
		"trust": "信任", "riskTolerance": "风险承受", "autonomy": "自主",
		"compassion": "同理", "socialApproach": "社交倾向", "discipline": "自律",
	}
	var tendencies: Array = _character.get("decisionTendencies", [])
	if tendencies.is_empty():
		lines.append("没有已登记倾向")
	for value in tendencies:
		if value is Dictionary:
			var key := str(value.get("key", ""))
			lines.append("%s  %.1f" % [str(tendency_names.get(key, "其他")), float(value.get("value", 0.0))])
	lines.append("")
	lines.append(_section_heading("人物资料"))
	lines.append("职业  %s" % _occupation_label())
	return "\n".join(lines)

func _occupation_label() -> String:
	if str(_character.get("detailAccess", "")) != "full":
		return "未知"
	for value in _character.get("facets", []):
		if value is Dictionary and str(value.get("facetKey", "")) == "occupation.primary":
			return _escape(str(value.get("payload", {}).get("displayName", "已定型")))
	return "尚未定型"

func _body_part_display_name(key: String) -> String:
	for value in _catalogs.get("bodyParts", []):
		if value is Dictionary and str(value.get("key", "")) == key:
			return str(value.get("displayName", key))
	return key

func _condition_label(value: String) -> String:
	return str({
		"bruise": "淤伤", "laceration": "裂伤", "fracture": "骨折", "sprain": "扭伤", "burn": "烧伤",
		"infection": "感染", "amputation": "缺失", "pain": "疼痛", "unconscious": "失去意识", "fatigue": "疲劳",
	}.get(value, value))

func _capability_label(value: String) -> String:
	return str({
		"consciousness": "意识", "vision": "视觉", "hearing": "听觉", "speech": "发声",
		"respiration": "呼吸", "circulation": "循环", "spinal_control": "脊柱控制",
		"left_grip": "左手抓握", "right_grip": "右手抓握", "bimanual_control": "双手协作",
		"left_leg_support": "左腿支撑", "right_leg_support": "右腿支撑",
		"balance_control": "平衡控制", "locomotion": "移动能力",
	}.get(value, value))

func _capability_status_label(value: String) -> String:
	return str({"available": "可用", "impaired": "受损", "blocked": "不可用"}.get(value, value))

func _object_display_name(key: String) -> String:
	for value in _scene.get("objects", []):
		if value is Dictionary and str(value.get("key", "")) == key:
			return str(value.get("displayName", key))
	return key

func _item_location_text(state: Dictionary) -> String:
	var projection: Dictionary = state.get("locationProjection", {})
	if str(projection.get("kind", "")) != "in_entity":
		return "地面"
	var relation := str(projection.get("relation", ""))
	var slot := _slot_display_name(str(projection.get("slotKey", "未注明位置")))
	if projection.has("parentCharacterId"):
		if relation == "held":
			return "手持 / %s" % slot
		if relation == "equipped":
			return "穿戴 / %s" % slot
		return "角色容纳 / %s" % slot
	return "%s / %s" % [_object_display_name(str(projection.get("parentObjectKey", "容器"))), slot]

func _slot_display_name(slot_key: String) -> String:
	return str({
		"left_hand": "左手", "right_hand": "右手", "both_hands": "双手",
		"right_ring_finger": "右手无名指", "torso": "上身", "legs": "腿部", "back": "背部",
		"left_pocket": "左衣袋", "right_pocket": "右衣袋", "main_compartment": "主仓", "drawer": "抽屉",
	}.get(slot_key, slot_key))

func _exposure_label(value: String) -> String:
	return str({"exposed": "直接暴露", "partially_exposed": "部分遮挡", "concealed": "完全遮挡"}.get(value, "未知可见状态"))

func _on_detail_meta_clicked(meta: Variant) -> void:
	var value := str(meta)
	if value.begins_with("object:"):
		object_requested.emit(value.trim_prefix("object:"))
	elif value.begins_with("knowledge_ref:"):
		var reference := _experience_reference(value.trim_prefix("knowledge_ref:"))
		if not reference.is_empty() and not str(reference.get("objectKey", "")).is_empty():
			object_requested.emit(str(reference.get("objectKey", "")))

func _experience_fact_bbcode(fact: Dictionary) -> String:
	var text := ""
	for segment_value in fact.get("segments", []):
		if not segment_value is Dictionary:
			continue
		var segment: Dictionary = segment_value
		var segment_text := _escape(str(segment.get("text", "")))
		if str(segment.get("kind", "")) == "reference":
			var key := _escape(str(segment.get("referenceKey", "")))
			text += "[url=knowledge_ref:%s][color=#78622f][u]%s[/u][/color][/url]" % [key, segment_text]
		else:
			text += segment_text
	return text

func _experience_reference(reference_key: String) -> Dictionary:
	for facet_value in _observation.get("knownCharacterFacets", []):
		if not facet_value is Dictionary:
			continue
		var context: Variant = facet_value.get("experienceContext")
		if not context is Dictionary:
			continue
		for reference_value in context.get("references", []):
			if reference_value is Dictionary and str(reference_value.get("referenceKey", "")) == reference_key:
				return reference_value
	return {}

func _on_reference_meta_hover_started(meta: Variant) -> void:
	var value := str(meta)
	if not value.begins_with("knowledge_ref:"):
		return
	var reference := _experience_reference(value.trim_prefix("knowledge_ref:"))
	if not reference.is_empty():
		reference_preview_requested.emit(reference)

func _on_reference_meta_hover_ended(meta: Variant) -> void:
	if str(meta).begins_with("knowledge_ref:"):
		reference_preview_hidden.emit()

func _current_spatial(character_id: String) -> Dictionary:
	for value in _runtime.get("spatialStates", []):
		if value is Dictionary and str(value.get("characterId", "")) == character_id:
			return value
	return _character.get("spatial", {})

func _current_action_text(character_id: String) -> String:
	var labels := {
		"move": "正在移动", "walk_to": "正在移动", "run_to": "正在跑动", "speak": "正在说话", "look_at": "正在观察", "face_to": "正在转向",
		"pick_up": "正在拿起物品", "put_down": "正在放下物品", "move_object_to": "正在拖动物品",
		"open_entity": "正在打开", "close_entity": "正在关闭", "search_container": "正在搜索",
		"manipulate_mechanism": "正在操作", "equip_item": "正在穿戴", "unequip_item": "正在卸下",
		"stow_item": "正在收纳", "take_out_item": "正在取出",
	}
	for value in _runtime.get("actions", []):
		if value is Dictionary and str(value.get("actorId", "")) == character_id:
			return "%s · %d%%" % [str(labels.get(str(value.get("actionKey", "")), "行动中")), int(round(float(value.get("progress", 0.0)) * 100.0))]
	return "无"

func _age_label(birth_at: String) -> String:
	var world_time := str(_runtime.get("clock", {}).get("worldTime", ""))
	if birth_at.length() < 10 or world_time.length() < 10:
		return "未知"
	var birth_year := int(birth_at.substr(0, 4))
	var current_year := int(world_time.substr(0, 4))
	var age := current_year - birth_year
	if world_time.substr(5, 5) < birth_at.substr(5, 5):
		age -= 1
	return "%d 岁" % maxi(0, age)

func _date_label(value: String) -> String:
	if value.length() < 10:
		return "未知"
	return "%d年%d月%d日" % [int(value.substr(0, 4)), int(value.substr(5, 2)), int(value.substr(8, 2))]

func _talent_label(value: String) -> String:
	return str({"ordinary": "普通", "gifted": "优秀", "exceptional": "卓越"}.get(value, value))

func _value_or_unknown(value: Variant) -> String:
	return "未知" if value == null else str(value)

func _string_array(value: Variant) -> Array[String]:
	var result: Array[String] = []
	if value is Array:
		for item in value:
			result.append(str(item))
	return result

func _escape(value: String) -> String:
	return value.replace("[", "［").replace("]", "］")
