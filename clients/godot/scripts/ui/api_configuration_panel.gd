class_name ApiConfigurationPanel
extends VBoxContainer

signal save_requested(payload: Dictionary)
signal catalog_requested(payload: Dictionary)
signal connection_test_requested(payload: Dictionary)

var provider_select: OptionButton
var preset_name_edit: LineEdit
var base_url_edit: LineEdit
var api_key_edit: LineEdit
var model_edit: LineEdit
var model_catalog: OptionButton
var reasoning_select: OptionButton
var save_button: Button
var test_button: Button
var load_models_button: Button
var status_label: Label
var templates: Array = []
var current_preset_id := ""
var current_has_api_key := false

func _ready() -> void:
	if provider_select:
		return
	add_theme_constant_override("separation", 9)
	var intro := Label.new()
	intro.text = "配置角色回复与行动理解使用的模型。API Key 只送到本机服务端加密保存，界面不会回显。"
	intro.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	add_child(intro)
	provider_select = _field_option("模型厂商")
	provider_select.item_selected.connect(_on_provider_selected)
	preset_name_edit = _field_edit("配置名称", "例如：我的 DeepSeek")
	base_url_edit = _field_edit("API 地址", "https://…")
	api_key_edit = _field_edit("API Key", "已保存时留空即可保留")
	api_key_edit.secret = true
	model_edit = _field_edit("模型", "输入模型 ID，或先加载模型列表")
	var catalog_row := HBoxContainer.new()
	catalog_row.add_theme_constant_override("separation", 6)
	add_child(catalog_row)
	model_catalog = OptionButton.new()
	model_catalog.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	model_catalog.tooltip_text = "从供应商返回的模型列表中选择"
	model_catalog.item_selected.connect(func(index: int) -> void:
		if index >= 0:
			model_edit.text = model_catalog.get_item_text(index)
	)
	catalog_row.add_child(model_catalog)
	load_models_button = Button.new()
	load_models_button.text = "加载模型"
	load_models_button.pressed.connect(func() -> void:
		set_busy(true, "正在读取模型列表…")
		catalog_requested.emit(_catalog_payload())
	)
	catalog_row.add_child(load_models_button)
	reasoning_select = _field_option("推理强度")
	for item in [["默认", ""], ["最低", "minimal"], ["低", "low"], ["中", "medium"], ["高", "high"], ["极高", "xhigh"]]:
		reasoning_select.add_item(item[0])
		reasoning_select.set_item_metadata(reasoning_select.item_count - 1, item[1])

	status_label = Label.new()
	status_label.visible = false
	status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	add_child(status_label)
	var actions := HBoxContainer.new()
	actions.alignment = BoxContainer.ALIGNMENT_END
	actions.add_theme_constant_override("separation", 6)
	add_child(actions)
	test_button = Button.new()
	test_button.text = "测试连接"
	test_button.pressed.connect(func() -> void:
		set_busy(true, "正在测试连接；不会生成文本…")
		connection_test_requested.emit(_catalog_payload())
	)
	actions.add_child(test_button)
	save_button = Button.new()
	save_button.text = "保存并用于角色"
	save_button.pressed.connect(func() -> void:
		set_busy(true, "正在保存…")
		save_requested.emit(_configuration_payload())
	)
	actions.add_child(save_button)

func _field_option(label_text: String) -> OptionButton:
	var label := Label.new()
	label.text = label_text
	add_child(label)
	var option := OptionButton.new()
	option.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(option)
	return option

func _field_edit(label_text: String, placeholder: String) -> LineEdit:
	var label := Label.new()
	label.text = label_text
	add_child(label)
	var edit := LineEdit.new()
	edit.placeholder_text = placeholder
	edit.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(edit)
	return edit

func set_settings(response: Dictionary) -> void:
	templates = response.get("templates", []).duplicate(true)
	provider_select.clear()
	for template_value in templates:
		if not template_value is Dictionary:
			continue
		provider_select.add_item(str(template_value.get("displayName", "模型厂商")))
		provider_select.set_item_metadata(provider_select.item_count - 1, str(template_value.get("key", "custom")))
	var settings: Dictionary = response.get("settings", {})
	var runtime: Dictionary = settings.get("runtimeByPipeline", {}).get("character_reply", {})
	current_preset_id = str(runtime.get("presetId", "")) if runtime.get("presetId") != null else ""
	var current_preset: Dictionary = {}
	for preset_value in settings.get("presets", []):
		if preset_value is Dictionary and str(preset_value.get("id", "")) == current_preset_id:
			current_preset = preset_value
			break
	var selected_index := 0
	if not current_preset.is_empty():
		for index in range(templates.size()):
			var template: Dictionary = templates[index]
			if str(template.get("providerType", "")) == str(current_preset.get("providerType", "")) and (
				str(template.get("baseUrl", "")) == str(current_preset.get("baseUrl", "")) or str(template.get("key", "")) in ["custom", "codex-subscription"]
			):
				selected_index = index
				if str(template.get("key", "")) != "custom":
					break
	provider_select.select(mini(selected_index, maxi(0, provider_select.item_count - 1)))
	if current_preset.is_empty():
		_apply_template(selected_index)
	else:
		preset_name_edit.text = str(current_preset.get("name", ""))
		base_url_edit.text = str(current_preset.get("baseUrl", "")) if current_preset.get("baseUrl") != null else ""
		model_edit.text = str(runtime.get("model", current_preset.get("model", "")))
		current_has_api_key = bool(current_preset.get("hasApiKey", false))
		api_key_edit.text = ""
		api_key_edit.placeholder_text = "密钥已保存；留空会继续保留" if current_has_api_key else "请输入 API Key"
	set_busy(false)
	show_status("已读取当前配置。" if not current_preset.is_empty() else "尚未配置模型。")

func _on_provider_selected(index: int) -> void:
	current_preset_id = ""
	current_has_api_key = false
	_apply_template(index)

func _apply_template(index: int) -> void:
	if index < 0 or index >= templates.size() or not templates[index] is Dictionary:
		return
	var template: Dictionary = templates[index]
	preset_name_edit.text = str(template.get("displayName", "模型配置"))
	base_url_edit.text = str(template.get("baseUrl", "")) if template.get("baseUrl") != null else ""
	base_url_edit.editable = str(template.get("providerType", "")) != "codex-subscription"
	api_key_edit.text = ""
	api_key_edit.editable = bool(template.get("apiKeyRequired", true))
	api_key_edit.placeholder_text = "不需要 API Key" if not api_key_edit.editable else "请输入 API Key"
	model_edit.text = str(template.get("defaultModel", "default"))
	model_catalog.clear()

func _selected_template() -> Dictionary:
	var index := provider_select.selected
	return templates[index] if index >= 0 and index < templates.size() and templates[index] is Dictionary else {}

func _catalog_payload() -> Dictionary:
	if not current_preset_id.is_empty() and api_key_edit.text.strip_edges().is_empty():
		return {"presetId": current_preset_id}
	var template := _selected_template()
	var payload := {
		"providerType": str(template.get("providerType", "openai-compatible")),
		"baseUrl": null if str(template.get("providerType", "")) == "codex-subscription" else base_url_edit.text.strip_edges(),
	}
	if not api_key_edit.text.strip_edges().is_empty():
		payload["apiKey"] = api_key_edit.text.strip_edges()
	return payload

func _configuration_payload() -> Dictionary:
	var template := _selected_template()
	var payload := {
		"name": preset_name_edit.text.strip_edges(),
		"providerType": str(template.get("providerType", "openai-compatible")),
		"baseUrl": null if str(template.get("providerType", "")) == "codex-subscription" else base_url_edit.text.strip_edges(),
		"model": model_edit.text.strip_edges(),
		"timeoutMilliseconds": 120000,
		"clearApiKey": false,
		"reasoningEffort": null,
	}
	if not current_preset_id.is_empty():
		payload["id"] = current_preset_id
	if not api_key_edit.text.strip_edges().is_empty():
		payload["apiKey"] = api_key_edit.text.strip_edges()
	var reasoning_index := reasoning_select.selected
	if reasoning_index >= 0:
		var reasoning_value := str(reasoning_select.get_item_metadata(reasoning_index))
		payload["reasoningEffort"] = null if reasoning_value.is_empty() else reasoning_value
	return payload

func set_catalog(response: Dictionary) -> void:
	model_catalog.clear()
	for model_value in response.get("models", []):
		if not model_value is Dictionary:
			continue
		model_catalog.add_item(str(model_value.get("id", "")))
	if model_catalog.item_count > 0:
		model_catalog.select(0)
		model_edit.text = model_catalog.get_item_text(0)
	set_busy(false)
	show_status("读取到 %d 个模型。" % model_catalog.item_count)

func set_connection_result(response: Dictionary) -> void:
	set_busy(false)
	show_status(str(response.get("message", "连接可用。")))

func set_busy(value: bool, message := "") -> void:
	save_button.disabled = value
	test_button.disabled = value
	load_models_button.disabled = value
	if not message.is_empty():
		show_status(message)

func show_status(message: String, is_error := false) -> void:
	status_label.text = message
	status_label.visible = not message.is_empty()
	if is_error:
		status_label.add_theme_color_override("font_color", Color("9a4f45"))
	else:
		status_label.remove_theme_color_override("font_color")
