class_name PlayerMenu
extends ColorRect

signal close_requested
signal saves_opened
signal creation_opened
signal api_settings_opened
signal api_save_requested(payload: Dictionary)
signal api_catalog_requested(payload: Dictionary)
signal api_connection_test_requested(payload: Dictionary)
signal refresh_requested
signal load_requested(life_id: String)
signal create_requested(request: Dictionary)
signal display_mode_requested(fullscreen: bool)

const PLAYER_THEME: Theme = preload("res://themes/player_theme.tres")
const REFRESH_ICON: Texture2D = preload("res://assets/icons/lucide/refresh-cw.svg")
const X_ICON: Texture2D = preload("res://assets/icons/lucide/x.svg")
const LIFE_CREATION_PANEL_SCRIPT = preload("res://scripts/ui/life_creation_panel.gd")
const API_CONFIGURATION_PANEL_SCRIPT = preload("res://scripts/ui/api_configuration_panel.gd")

const PAGE_ROOT := "root"
const PAGE_SAVES := "saves"
const PAGE_CREATION := "creation"
const PAGE_API := "api"
const PAGE_DISPLAY := "display"

var current_page := PAGE_ROOT
var close_button: Button
var back_button: Button
var title_label: Label
var root_menu: VBoxContainer
var saves_menu: VBoxContainer
var life_list: VBoxContainer
var current_life_label: Label
var saves_status_label: Label
var load_button: Button
var life_creation_panel: VBoxContainer
var saves_entry_button: Button
var creation_entry_button: Button
var api_entry_button: Button
var display_entry_button: Button
var display_menu: VBoxContainer
var fullscreen_button: Button
var windowed_button: Button
var api_configuration_panel: VBoxContainer
var api_menu: ScrollContainer
var _panel: PanelContainer
var _built := false
var _selected_life_id := ""

func setup() -> void:
	if _built:
		return
	_built = true
	name = "PlayerMenu"
	set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	color = Color(0.08, 0.10, 0.08, 0.72)
	visible = false
	mouse_filter = Control.MOUSE_FILTER_STOP
	z_index = 100
	theme = PLAYER_THEME

	var center := CenterContainer.new()
	center.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	add_child(center)
	_panel = PanelContainer.new()
	_panel.name = "PlayerMenuPanel"
	center.add_child(_panel)
	var shell := VBoxContainer.new()
	shell.add_theme_constant_override("separation", 10)
	_panel.add_child(shell)

	var header := HBoxContainer.new()
	header.add_theme_constant_override("separation", 8)
	shell.add_child(header)
	back_button = Button.new()
	back_button.text = "返回"
	back_button.custom_minimum_size = Vector2(72, 32)
	back_button.pressed.connect(show_root)
	header.add_child(back_button)
	title_label = Label.new()
	title_label.text = "菜单"
	title_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	header.add_child(title_label)
	close_button = Button.new()
	close_button.icon = X_ICON
	close_button.expand_icon = true
	close_button.tooltip_text = "返回游戏"
	close_button.custom_minimum_size = Vector2(36, 32)
	_prepare_icon_button(close_button, 17)
	close_button.pressed.connect(func() -> void: close_requested.emit())
	header.add_child(close_button)

	root_menu = VBoxContainer.new()
	root_menu.name = "RootMenu"
	root_menu.alignment = BoxContainer.ALIGNMENT_CENTER
	root_menu.add_theme_constant_override("separation", 10)
	shell.add_child(root_menu)
	var root_intro := Label.new()
	root_intro.text = "选择要打开的功能"
	root_intro.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	root_menu.add_child(root_intro)
	saves_entry_button = _menu_entry("人生存档", "刷新、选择并载入服务端存档")
	saves_entry_button.pressed.connect(show_saves)
	root_menu.add_child(saves_entry_button)
	creation_entry_button = _menu_entry("新建人生", "完整设置两名角色并创建服务端存档")
	creation_entry_button.pressed.connect(show_creation)
	root_menu.add_child(creation_entry_button)
	api_entry_button = _menu_entry("API 配置", "选择模型厂商、测试连接并保存角色模型")
	api_entry_button.pressed.connect(show_api_settings)
	root_menu.add_child(api_entry_button)
	display_entry_button = _menu_entry("画面模式", "全屏使用紧凑 UI；小窗使用标准 UI")
	display_entry_button.pressed.connect(show_display_settings)
	root_menu.add_child(display_entry_button)

	saves_menu = VBoxContainer.new()
	saves_menu.name = "SavesMenu"
	saves_menu.add_theme_constant_override("separation", 9)
	shell.add_child(saves_menu)
	current_life_label = Label.new()
	current_life_label.text = "当前人生：正在读取"
	saves_menu.add_child(current_life_label)
	saves_status_label = Label.new()
	saves_status_label.visible = false
	saves_status_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	saves_menu.add_child(saves_status_label)
	var save_scroll := ScrollContainer.new()
	save_scroll.custom_minimum_size = Vector2(900, 450)
	save_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	saves_menu.add_child(save_scroll)
	life_list = VBoxContainer.new()
	life_list.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	life_list.add_theme_constant_override("separation", 5)
	save_scroll.add_child(life_list)
	var saves_footer := HBoxContainer.new()
	saves_footer.alignment = BoxContainer.ALIGNMENT_END
	saves_menu.add_child(saves_footer)
	var refresh_button := Button.new()
	refresh_button.icon = REFRESH_ICON
	refresh_button.expand_icon = true
	refresh_button.tooltip_text = "刷新人生存档"
	refresh_button.custom_minimum_size = Vector2(40, 34)
	_prepare_icon_button(refresh_button, 18)
	refresh_button.pressed.connect(func() -> void: refresh_requested.emit())
	saves_footer.add_child(refresh_button)
	load_button = Button.new()
	load_button.text = "载入存档"
	load_button.disabled = true
	load_button.custom_minimum_size = Vector2(96, 34)
	load_button.pressed.connect(func() -> void:
		if not _selected_life_id.is_empty():
			load_requested.emit(_selected_life_id)
	)
	saves_footer.add_child(load_button)

	life_creation_panel = LIFE_CREATION_PANEL_SCRIPT.new()
	life_creation_panel.name = "LifeCreationMenu"
	life_creation_panel.create_requested.connect(func(request: Dictionary) -> void: create_requested.emit(request))
	shell.add_child(life_creation_panel)
	api_menu = ScrollContainer.new()
	api_menu.name = "ApiConfigurationMenu"
	api_menu.custom_minimum_size = Vector2(650, 500)
	api_menu.size_flags_vertical = Control.SIZE_EXPAND_FILL
	shell.add_child(api_menu)
	api_configuration_panel = API_CONFIGURATION_PANEL_SCRIPT.new()
	api_configuration_panel._ready()
	api_configuration_panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	api_configuration_panel.save_requested.connect(func(payload: Dictionary) -> void: api_save_requested.emit(payload))
	api_configuration_panel.catalog_requested.connect(func(payload: Dictionary) -> void: api_catalog_requested.emit(payload))
	api_configuration_panel.connection_test_requested.connect(func(payload: Dictionary) -> void: api_connection_test_requested.emit(payload))
	api_menu.add_child(api_configuration_panel)
	display_menu = VBoxContainer.new()
	display_menu.name = "DisplayMenu"
	display_menu.add_theme_constant_override("separation", 10)
	shell.add_child(display_menu)
	var display_hint := Label.new()
	display_hint.text = "两种模式共用同一套界面；全屏只会自动缩小整体 UI，并让开发者角色列表改为三列。"
	display_hint.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	display_hint.custom_minimum_size.x = 430
	display_menu.add_child(display_hint)
	var display_group := ButtonGroup.new()
	fullscreen_button = Button.new()
	fullscreen_button.name = "FullscreenMode"
	fullscreen_button.text = "全屏 · 紧凑 UI"
	fullscreen_button.toggle_mode = true
	fullscreen_button.button_group = display_group
	fullscreen_button.pressed.connect(func() -> void: display_mode_requested.emit(true))
	display_menu.add_child(fullscreen_button)
	windowed_button = Button.new()
	windowed_button.name = "WindowedMode"
	windowed_button.text = "小窗 · 标准 UI"
	windowed_button.toggle_mode = true
	windowed_button.button_group = display_group
	windowed_button.pressed.connect(func() -> void: display_mode_requested.emit(false))
	display_menu.add_child(windowed_button)
	show_root()

func open(current_life_id: String) -> void:
	_selected_life_id = current_life_id
	visible = true
	show_root()

func close() -> void:
	visible = false
	show_root()

func handle_cancel() -> void:
	if current_page == PAGE_ROOT:
		close_requested.emit()
	else:
		show_root()

func show_root() -> void:
	_show_page(PAGE_ROOT, "菜单", Vector2(430, 380))
	_focus_later(saves_entry_button)

func show_saves() -> void:
	_show_page(PAGE_SAVES, "人生存档", Vector2(980, 650))
	saves_opened.emit()
	_focus_later(load_button if not load_button.disabled else back_button)

func show_creation() -> void:
	_show_page(PAGE_CREATION, "新建人生", Vector2(980, 650))
	creation_opened.emit()
	if life_creation_panel.life_name_edit:
		life_creation_panel.call_deferred("focus_life_name")

func show_api_settings() -> void:
	_show_page(PAGE_API, "API 配置", Vector2(720, 650))
	api_settings_opened.emit()
	api_configuration_panel.set_busy(true, "正在读取当前配置…")

func show_display_settings() -> void:
	_show_page(PAGE_DISPLAY, "画面模式", Vector2(520, 330))
	_focus_later(fullscreen_button if fullscreen_button.button_pressed else windowed_button)

func set_fullscreen_mode(enabled: bool) -> void:
	if not _built:
		return
	fullscreen_button.set_pressed_no_signal(enabled)
	windowed_button.set_pressed_no_signal(not enabled)

func set_current_life_name(value: String) -> void:
	current_life_label.text = "当前人生：%s" % value

func set_catalogs(catalogs: Dictionary) -> void:
	life_creation_panel.set_catalogs(catalogs)

func set_api_settings(response: Dictionary) -> void:
	api_configuration_panel.set_settings(response)

func set_api_catalog(response: Dictionary) -> void:
	api_configuration_panel.set_catalog(response)

func set_api_connection_result(response: Dictionary) -> void:
	api_configuration_panel.set_connection_result(response)

func set_api_error(message: String) -> void:
	api_configuration_panel.set_busy(false)
	api_configuration_panel.show_status(message, true)

func set_lives(lives: Array, selected_life_id: String) -> void:
	saves_status_label.visible = false
	_selected_life_id = selected_life_id
	for child in life_list.get_children():
		child.queue_free()
	var group := ButtonGroup.new()
	if lives.is_empty():
		var empty_box := VBoxContainer.new()
		empty_box.alignment = BoxContainer.ALIGNMENT_CENTER
		empty_box.size_flags_vertical = Control.SIZE_EXPAND_FILL
		life_list.add_child(empty_box)
		var empty_label := Label.new()
		empty_label.text = "还没有人生存档"
		empty_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		empty_box.add_child(empty_label)
		var create_button := Button.new()
		create_button.text = "进入新建人生"
		create_button.custom_minimum_size = Vector2(160, 38)
		create_button.pressed.connect(show_creation)
		empty_box.add_child(create_button)
	for life_value in lives:
		if not life_value is Dictionary:
			continue
		var life: Dictionary = life_value
		var life_id := str(life.get("id", ""))
		var button := Button.new()
		var status_text := "进行中" if str(life.get("status", "")) == "active" else "已结束"
		var updated_text := str(life.get("updatedAt", "")).left(16).replace("T", " ")
		button.text = "%s · %s%s" % [
			str(life.get("name", "未命名人生")),
			status_text,
			" · %s" % updated_text if not updated_text.is_empty() else "",
		]
		button.alignment = HORIZONTAL_ALIGNMENT_LEFT
		button.toggle_mode = true
		button.button_group = group
		button.button_pressed = life_id == _selected_life_id
		button.pressed.connect(func() -> void:
			_selected_life_id = life_id
			load_button.disabled = _selected_life_id.is_empty()
		)
		life_list.add_child(button)
	if _selected_life_id.is_empty() and not lives.is_empty():
		_selected_life_id = str(lives[0].get("id", ""))
	load_button.disabled = _selected_life_id.is_empty()

func set_saves_loading() -> void:
	saves_status_label.text = "正在读取服务端存档…"
	saves_status_label.remove_theme_color_override("font_color")
	saves_status_label.visible = true

func set_saves_error(message: String) -> void:
	saves_status_label.text = message
	saves_status_label.add_theme_color_override("font_color", Color("9a4f45"))
	saves_status_label.visible = true
	load_button.disabled = true

func selected_life_id() -> String:
	return _selected_life_id

func _show_page(page: String, title: String, minimum_size: Vector2) -> void:
	current_page = page
	title_label.text = title
	_panel.custom_minimum_size = minimum_size
	back_button.visible = page != PAGE_ROOT
	root_menu.visible = page == PAGE_ROOT
	saves_menu.visible = page == PAGE_SAVES
	life_creation_panel.visible = page == PAGE_CREATION
	api_menu.visible = page == PAGE_API
	display_menu.visible = page == PAGE_DISPLAY

func _menu_entry(title: String, description: String) -> Button:
	var button := Button.new()
	button.text = "%s\n%s" % [title, description]
	button.alignment = HORIZONTAL_ALIGNMENT_LEFT
	button.custom_minimum_size = Vector2(330, 58)
	button.focus_mode = Control.FOCUS_ALL
	return button

func _prepare_icon_button(button: Button, max_width: int) -> void:
	button.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	button.add_theme_constant_override("icon_max_width", max_width)
	button.alignment = HORIZONTAL_ALIGNMENT_CENTER
	button.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	button.add_theme_color_override("icon_normal_color", Color("596258"))
	button.add_theme_color_override("icon_hover_color", Color("303630"))
	button.add_theme_color_override("icon_focus_color", Color("596258"))
	button.add_theme_color_override("icon_pressed_color", Color("f8f7f1"))

func _focus_later(control: Control) -> void:
	if control and control.is_inside_tree():
		control.call_deferred("grab_focus")
