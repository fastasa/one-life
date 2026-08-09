class_name LifeCreationPanel
extends VBoxContainer

signal create_requested(request: Dictionary)

const TENDENCY_LABELS := {
	"trust": "信任",
	"riskTolerance": "风险容忍",
	"autonomy": "自主倾向",
	"compassion": "关怀",
	"socialApproach": "社交接近",
	"discipline": "自律",
}
const DOMAIN_LABELS := {
	"movement": "运动",
	"combat": "战斗",
	"production": "生产",
	"livelihood": "生计",
	"care": "照护与观察",
	"social": "社会与认知",
	"arts": "艺术",
}

var catalogs: Dictionary = {}
var life_name_edit: LineEdit
var character_tabs: TabContainer
var create_button: Button
var status_label: Label
var loading_label: Label
var character_forms: Array[Dictionary] = []

func _ready() -> void:
	name = "新建人生"
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_theme_constant_override("separation", 8)

	var title_row := HBoxContainer.new()
	add_child(title_row)
	var title := Label.new()
	title.text = "新建人生"
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title_row.add_child(title)
	status_label = Label.new()
	status_label.text = ""
	status_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	title_row.add_child(status_label)

	var life_row := HBoxContainer.new()
	life_row.add_theme_constant_override("separation", 8)
	add_child(life_row)
	var life_label := Label.new()
	life_label.text = "人生名称"
	life_label.custom_minimum_size.x = 78
	life_row.add_child(life_label)
	life_name_edit = LineEdit.new()
	life_name_edit.placeholder_text = "给这段人生起一个名字"
	life_name_edit.max_length = 120
	life_name_edit.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	life_row.add_child(life_name_edit)

	loading_label = Label.new()
	loading_label.text = "正在读取正式角色目录…"
	loading_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	loading_label.size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_child(loading_label)

	character_tabs = TabContainer.new()
	character_tabs.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	character_tabs.size_flags_vertical = Control.SIZE_EXPAND_FILL
	character_tabs.custom_minimum_size = Vector2(900, 460)
	character_tabs.visible = false
	add_child(character_tabs)

	var footer := HBoxContainer.new()
	footer.alignment = BoxContainer.ALIGNMENT_END
	footer.add_theme_constant_override("separation", 8)
	add_child(footer)
	var notice := Label.new()
	notice.text = "创建会把两个角色页中当前可见的完整设置写入服务端"
	notice.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	footer.add_child(notice)
	create_button = Button.new()
	create_button.text = "创建并载入"
	create_button.custom_minimum_size = Vector2(118, 36)
	create_button.disabled = true
	create_button.pressed.connect(_submit)
	footer.add_child(create_button)

func set_catalogs(value: Dictionary) -> void:
	catalogs = value.duplicate(true)
	_rebuild_character_forms()
	loading_label.visible = false
	character_tabs.visible = true
	create_button.disabled = false
	status_label.text = ""

func set_busy(value: bool) -> void:
	create_button.disabled = value or catalogs.is_empty()
	create_button.text = "正在创建…" if value else "创建并载入"
	if value:
		status_label.text = "正在写入正式存档"
		status_label.modulate = Color("66705e")

func show_error(message: String) -> void:
	set_busy(false)
	status_label.text = message
	status_label.modulate = Color("9b5c4d")

func show_success(message: String) -> void:
	set_busy(false)
	status_label.text = message
	status_label.modulate = Color("4e6545")

func focus_life_name() -> void:
	life_name_edit.grab_focus()

func _rebuild_character_forms() -> void:
	for child in character_tabs.get_children():
		child.queue_free()
	character_forms.clear()
	character_forms.append(_build_character_form("玩家人物", "player_direct", "玩家角色", "female"))
	character_forms.append(_build_character_form("自主角色", "autonomous", "自主角色", "male"))

func _build_character_form(title: String, control_mode: String, default_name: String, default_sex: String) -> Dictionary:
	var scroll := ScrollContainer.new()
	scroll.name = title
	scroll.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	character_tabs.add_child(scroll)
	var content := VBoxContainer.new()
	content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	content.add_theme_constant_override("separation", 9)
	scroll.add_child(content)

	var identity_title := Label.new()
	identity_title.text = "%s · %s" % [title, "直接控制" if control_mode == "player_direct" else "自主行动"]
	content.add_child(identity_title)
	var identity_grid := GridContainer.new()
	identity_grid.columns = 4
	identity_grid.add_theme_constant_override("h_separation", 8)
	identity_grid.add_theme_constant_override("v_separation", 7)
	content.add_child(identity_grid)
	var name_edit := _line_edit(default_name, 100)
	_add_labeled_control(identity_grid, "姓名", name_edit)
	var sex_option := _option_button([{"label": "女", "value": "female"}, {"label": "男", "value": "male"}], default_sex)
	_add_labeled_control(identity_grid, "出生性别", sex_option)
	var age := _spin_box(0.0, 150.0, 1.0, 18.0)
	_add_labeled_control(identity_grid, "起始年龄", age)
	var radius := _spin_box(0.15, 0.6, 0.01, 0.28)
	_add_labeled_control(identity_grid, "占位半径（米）", radius)
	var development := _spin_box(0.0, 100.0, 1.0, 100.0)
	_add_labeled_control(identity_grid, "身体发育度", development)
	var integrity := _spin_box(0.0, 100.0, 1.0, 100.0)
	_add_labeled_control(identity_grid, "身体完整度", integrity)
	var field_of_view := _spin_box(10.0, 360.0, 5.0, 120.0)
	_add_labeled_control(identity_grid, "视野角度", field_of_view)
	var max_vision := _spin_box(0.1, 100.0, 0.1, 12.0)
	_add_labeled_control(identity_grid, "最远视距（米）", max_vision)
	var vision_sensitivity := _spin_box(0.0, 100.0, 1.0, 50.0)
	_add_labeled_control(identity_grid, "视觉灵敏度", vision_sensitivity)
	var hearing_sensitivity := _spin_box(0.0, 100.0, 1.0, 50.0)
	_add_labeled_control(identity_grid, "听觉灵敏度", hearing_sensitivity)
	var visual_length := _spin_box(0.05, 3.0, 0.01, 0.48)
	_add_labeled_control(identity_grid, "视觉盒长度（米）", visual_length)
	var visual_width := _spin_box(0.05, 3.0, 0.01, 0.28)
	_add_labeled_control(identity_grid, "视觉盒宽度（米）", visual_width)
	var visual_height := _spin_box(0.1, 3.0, 0.01, 1.68)
	_add_labeled_control(identity_grid, "视觉盒高度（米）", visual_height)

	var appearance_label := Label.new()
	appearance_label.text = "四层可观察外貌（只写角色本身，不写当前位置；每层必须给出新出现的具体事实）"
	content.add_child(appearance_label)
	var silhouette := _line_edit("身形匀称的人", 240)
	silhouette.placeholder_text = "整体轮廓，例如：肩线较窄、身形高挑的人"
	content.add_child(silhouette)
	var dominant_colors := _line_edit("深棕色，米白色" if control_mode == "player_direct" else "墨绿色，灰色", 300)
	dominant_colors.placeholder_text = "主要颜色，用逗号分隔"
	content.add_child(dominant_colors)
	var appearance_facts := {
		"far": _appearance_text("一个身形匀称的人"),
		"medium": _appearance_text("头发齐到耳后，上身衣摆落在腰线附近"),
		"near": _appearance_text("眉毛平直，鼻梁较窄，衣领边缘缝着一圈细线"),
		"intimate": _appearance_text("右眼下方有一颗浅褐色小痣，衣领左侧缝线末端打着一个线结"),
	}
	for tier in ["far", "medium", "near", "intimate"]:
		var tier_row := HBoxContainer.new()
		var tier_label := Label.new()
		tier_label.text = {"far": "远", "medium": "中", "near": "近", "intimate": "极近"}.get(tier, tier)
		tier_label.custom_minimum_size.x = 48
		tier_row.add_child(tier_label)
		var tier_edit: TextEdit = appearance_facts.get(tier)
		tier_edit.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		tier_row.add_child(tier_edit)
		content.add_child(tier_row)

	var expression_label := Label.new()
	expression_label.text = "表达设定"
	content.add_child(expression_label)
	var expression := TextEdit.new()
	expression.custom_minimum_size.y = 72
	expression.placeholder_text = "只影响角色表达，不改变正式人格数值"
	expression.text = "表达自然、具体；表达方式交给回复模型，不由数值人格决定。" if control_mode == "autonomous" else ""
	content.add_child(expression)

	var tendency_title := Label.new()
	tendency_title.text = "决策倾向（数值 / 置信度）"
	content.add_child(tendency_title)
	var tendency_grid := GridContainer.new()
	tendency_grid.columns = 6
	tendency_grid.add_theme_constant_override("h_separation", 7)
	tendency_grid.add_theme_constant_override("v_separation", 6)
	content.add_child(tendency_grid)
	var tendencies: Array[Dictionary] = []
	for key_value in catalogs.get("decisionTendencyKeys", []):
		var key := str(key_value)
		var tendency_label := Label.new()
		tendency_label.text = str(TENDENCY_LABELS.get(key, key))
		tendency_grid.add_child(tendency_label)
		var tendency_value := _spin_box(0.0, 100.0, 1.0, 50.0)
		tendency_grid.add_child(tendency_value)
		var confidence := _spin_box(0.0, 100.0, 1.0, 50.0)
		tendency_grid.add_child(confidence)
		tendencies.append({"key": key, "value": tendency_value, "confidence": confidence})

	var health_row := HBoxContainer.new()
	health_row.add_theme_constant_override("separation", 14)
	content.add_child(health_row)
	var health_label := Label.new()
	health_label.text = "初始身体状态"
	health_row.add_child(health_label)
	var fracture := CheckButton.new()
	fracture.text = "左小腿骨折（60）"
	health_row.add_child(fracture)
	var unconscious := CheckButton.new()
	unconscious.text = "昏迷"
	health_row.add_child(unconscious)
	var healthy_label := Label.new()
	healthy_label.text = "未勾选即无初始伤病"
	health_row.add_child(healthy_label)

	var skills_title := Label.new()
	skills_title.text = "技能与天赋（全部 %d 项）" % catalogs.get("skills", []).size()
	content.add_child(skills_title)
	var skills: Array[Dictionary] = []
	var current_domain := ""
	for skill_value in catalogs.get("skills", []):
		if not skill_value is Dictionary:
			continue
		var skill: Dictionary = skill_value
		var domain := str(skill.get("domain", ""))
		if domain != current_domain:
			current_domain = domain
			var domain_label := Label.new()
			domain_label.text = str(DOMAIN_LABELS.get(domain, domain))
			domain_label.modulate = Color("52634a")
			content.add_child(domain_label)
		var skill_row := HBoxContainer.new()
		skill_row.add_theme_constant_override("separation", 8)
		content.add_child(skill_row)
		var skill_label := Label.new()
		skill_label.text = str(skill.get("displayName", skill.get("key", "")))
		skill_label.tooltip_text = str(skill.get("description", ""))
		skill_label.custom_minimum_size.x = 210
		skill_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		skill_row.add_child(skill_label)
		var level := _spin_box(0.0, 20.0, 1.0, 0.0)
		level.custom_minimum_size.x = 82
		skill_row.add_child(level)
		var talent := _option_button([
			{"label": "普通", "value": "ordinary"},
			{"label": "擅长", "value": "gifted"},
			{"label": "卓越", "value": "exceptional"},
		], "ordinary")
		talent.custom_minimum_size.x = 96
		skill_row.add_child(talent)
		skills.append({"key": str(skill.get("key", "")), "level": level, "talent": talent})

	return {
		"control_mode": control_mode,
		"name": name_edit,
		"sex": sex_option,
		"age": age,
		"radius": radius,
		"development": development,
		"integrity": integrity,
		"field_of_view": field_of_view,
		"max_vision": max_vision,
		"vision_sensitivity": vision_sensitivity,
		"hearing_sensitivity": hearing_sensitivity,
		"visual_length": visual_length,
		"visual_width": visual_width,
		"visual_height": visual_height,
		"silhouette": silhouette,
		"dominant_colors": dominant_colors,
		"appearance_facts": appearance_facts,
		"expression": expression,
		"tendencies": tendencies,
		"fracture": fracture,
		"unconscious": unconscious,
		"skills": skills,
	}

func _line_edit(default_text: String, max_length: int) -> LineEdit:
	var edit := LineEdit.new()
	edit.text = default_text
	edit.max_length = max_length
	edit.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return edit

func _spin_box(minimum: float, maximum: float, step: float, default_value: float) -> SpinBox:
	var spin := SpinBox.new()
	spin.min_value = minimum
	spin.max_value = maximum
	spin.step = step
	spin.value = default_value
	spin.allow_greater = false
	spin.allow_lesser = false
	spin.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return spin

func _appearance_text(default_text: String) -> TextEdit:
	var edit := TextEdit.new()
	edit.text = default_text
	edit.custom_minimum_size.y = 54
	edit.placeholder_text = "写这一距离首次能辨认的具体外貌事实"
	return edit

func _option_button(options: Array[Dictionary], selected_value: String) -> OptionButton:
	var option := OptionButton.new()
	for entry in options:
		option.add_item(str(entry.get("label", "")))
		var index := option.item_count - 1
		option.set_item_metadata(index, str(entry.get("value", "")))
		if str(entry.get("value", "")) == selected_value:
			option.select(index)
	option.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	return option

func _add_labeled_control(parent: GridContainer, label_text: String, control: Control) -> void:
	var label := Label.new()
	label.text = label_text
	parent.add_child(label)
	parent.add_child(control)

func _selected_value(option: OptionButton) -> String:
	return str(option.get_item_metadata(option.selected))

func _submit() -> void:
	var life_name := life_name_edit.text.strip_edges()
	if life_name.is_empty():
		show_error("请填写人生名称")
		life_name_edit.grab_focus()
		return
	var characters: Array = []
	for form in character_forms:
		var character := _character_request(form)
		if str(character.get("name", "")).is_empty():
			show_error("两个人物都必须填写姓名")
			return
		characters.append(character)
	create_requested.emit({"lifeName": life_name, "characters": characters})

func _character_request(form: Dictionary) -> Dictionary:
	var sex := _selected_value(form.get("sex") as OptionButton)
	var tendencies: Array = []
	for tendency_value in form.get("tendencies", []):
		var tendency: Dictionary = tendency_value
		tendencies.append({
			"key": str(tendency.get("key", "")),
			"value": (tendency.get("value") as SpinBox).value,
			"confidence": (tendency.get("confidence") as SpinBox).value,
		})
	var skills: Array = []
	for skill_value in form.get("skills", []):
		var skill: Dictionary = skill_value
		skills.append({
			"skillKey": str(skill.get("key", "")),
			"level": int((skill.get("level") as SpinBox).value),
			"experience": 0,
			"talent": _selected_value(skill.get("talent") as OptionButton),
		})
	var conditions: Array = []
	if (form.get("fracture") as CheckButton).button_pressed:
		conditions.append({"definitionKey": "left_lower_leg", "conditionKey": "fracture", "affectedTissueKey": "bone", "severity": 60, "pain": 65, "bleedingRateMlPerMin": 0, "infectionLevel": 0})
	if (form.get("unconscious") as CheckButton).button_pressed:
		conditions.append({"definitionKey": "brain", "conditionKey": "unconscious", "affectedTissueKey": "nervous", "severity": 100, "pain": 0, "bleedingRateMlPerMin": 0, "infectionLevel": 0})
	var colors: Array[String] = []
	for color_value in (form.get("dominant_colors") as LineEdit).text.replace("，", ",").split(",", false):
		var color := str(color_value).strip_edges()
		if not color.is_empty():
			colors.append(color)
	var facts: Dictionary = {}
	for tier in ["far", "medium", "near", "intimate"]:
		facts[tier] = [(form.get("appearance_facts", {}).get(tier) as TextEdit).text.strip_edges()]
	return {
		"controlMode": str(form.get("control_mode", "")),
		"name": (form.get("name") as LineEdit).text.strip_edges(),
		"sexAtBirth": sex,
		"startingAgeYears": int((form.get("age") as SpinBox).value),
		"expressionNotes": (form.get("expression") as TextEdit).text.strip_edges(),
		"appearance": {
			"visualBounds": {
				"lengthMeters": (form.get("visual_length") as SpinBox).value,
				"widthMeters": (form.get("visual_width") as SpinBox).value,
				"heightMeters": (form.get("visual_height") as SpinBox).value,
			},
			"silhouette": (form.get("silhouette") as LineEdit).text.strip_edges(),
			"dominantColors": colors,
			"factsByTier": facts,
			"partiallyExposedFactsByTier": {"far": [], "medium": [], "near": [], "intimate": []},
		},
		"occupancyRadiusMeters": (form.get("radius") as SpinBox).value,
		"senses": {
			"fieldOfViewDegrees": (form.get("field_of_view") as SpinBox).value,
			"maxVisionMeters": (form.get("max_vision") as SpinBox).value,
			"visionSensitivity": (form.get("vision_sensitivity") as SpinBox).value,
			"hearingSensitivity": (form.get("hearing_sensitivity") as SpinBox).value,
		},
		"skills": skills,
		"decisionTendencies": tendencies,
		"body": {
			"bodyPlanKey": "female_standard" if sex == "female" else "male_standard",
			"baseDevelopment": (form.get("development") as SpinBox).value,
			"baseIntegrity": (form.get("integrity") as SpinBox).value,
			"measurementOverrides": [],
			"conditions": conditions,
		},
	}
