extends Node

const PLAYER_THEME: Theme = preload("res://themes/player_theme.tres")
const PLAYER_UI_STYLES = preload("res://scripts/ui/player_ui_styles.gd")
const PLAYER_PREFERENCES = preload("res://scripts/player_preferences.gd")
const WORLD_TIME_SCALE_CONTROL = preload("res://scripts/ui/world_time_scale_control.gd")
const ACTIVE_ACTION_BUTTON = preload("res://scripts/ui/active_action_button.gd")
const FOOTPRINTS_ICON: Texture2D = preload("res://assets/icons/lucide/footprints.svg")
const MOON_ICON: Texture2D = preload("res://assets/icons/lucide/moon.svg")
const RABBIT_ICON: Texture2D = preload("res://assets/icons/lucide/rabbit.svg")
const SEND_ICON: Texture2D = preload("res://assets/icons/lucide/send.svg")
const SQUARE_ICON: Texture2D = preload("res://assets/icons/lucide/square.svg")
const SUN_ICON: Texture2D = preload("res://assets/icons/lucide/sun.svg")
const SUNRISE_ICON: Texture2D = preload("res://assets/icons/lucide/sunrise.svg")
const SUNSET_ICON: Texture2D = preload("res://assets/icons/lucide/sunset.svg")
const X_ICON: Texture2D = preload("res://assets/icons/lucide/x.svg")
const WRENCH_ICON: Texture2D = preload("res://assets/icons/lucide/wrench.svg")
const PLACE_ICON: Texture2D = preload("res://assets/icons/lucide/circle-dot.svg")
const PLAYER_MENU_SCRIPT = preload("res://scripts/ui/player_menu.gd")
const DEVELOPER_TOOLS_MENU_SCRIPT = preload("res://scripts/ui/developer_tools_menu.gd")
const CHARACTER_DETAIL_PANEL_SCENE = preload("res://scenes/ui/character_detail_panel.tscn")

var network: NetworkSession
var world: WorldProjection
var lighting: LightingController
var camera: Camera2D
var hud_layer: CanvasLayer
var hud_root: Control
var clock_label: Label
var phase_icon: TextureRect
var messages_label: RichTextLabel
var input_line: LineEdit
var send_button: Button
var conversation_panel: PanelContainer
var conversation_messages_panel: PanelContainer
var conversation_input_shell: PanelContainer
var messages_toggle: Button
var conversation_box: VBoxContainer
var action_status_row: HBoxContainer
var action_status_label: Label
var action_status_button: ActiveActionButton
var position_recovery_button: Button
var object_panel: PanelContainer
var object_title: Label
var selection_details: RichTextLabel
var relation_action_menu: PopupMenu
var pending_relation_action := ""
var relation_action_targets: Array[Dictionary] = []
var appearance_dialog: AcceptDialog
var appearance_fields: Dictionary = {}
var character_detail_panel: CharacterDetailPanel
var avatar_file_dialog: FileDialog
var error_panel: PanelContainer
var error_label: Label
var notice_timer: Timer
var settings_overlay
var settings_close_button: Button
var life_creation_panel: VBoxContainer
var developer_tools_button: Button
var developer_tools_overlay
var developer_delete_confirmation: ConfirmationDialog
var experience_reference_card: PanelContainer
var experience_reference_title: Label
var experience_reference_subtitle: Label
var experience_reference_facts: RichTextLabel
var world_history_panel: PanelContainer
var world_history_title: Label
var world_history_text: RichTextLabel
var place_history_button: Button
var pending_developer_delete_character_ids: Array[String] = []
var character_catalogs: Dictionary = {}
var available_lives: Array = []
var selected_settings_life_id := ""
var current_snapshot: Dictionary = {}
var selected_object_key := ""
var selected_character_id := ""
var selected_observation: Dictionary = {}
var selected_world_history: Dictionary = {}
var pending_inspection_command_id := ""
var pending_world_history_command_id := ""
var pending_inspection_signature := ""
var last_inspection_signature := ""
var seen_action_message_ids: Dictionary = {}
var pending_waypoints: Array[Vector2] = []
var pending_object_move_key := ""
var pending_developer_character_generation: Dictionary = {}
var developer_character_generation_in_flight := false
var debug_visible := false
var debug_layers := {
	"vision": false,
	"hearing": false,
	"collision": false,
	"navigation": false,
}
var default_character_avatars: Dictionary = {}
var movement_mode := "walk"
var movement_mode_button: Button
var time_control: WorldTimeScaleControl
var world_status_panel: PanelContainer
var action_buttons: Dictionary = {}
var time_buttons: Dictionary = {}
var pending_conversation_command_id := ""
var pending_stop_command_id := ""
var pending_recovery_command_id := ""
var position_recovery_available := false
var position_recovery_actor_id := ""
var conversation_expanded := false
var camera_dragging := false
var last_nonzero_time_scale := 1.0
var fullscreen_mode := false

const WORLD_STATUS_WIDTH := 164.0
const HUD_CONTROL_GAP := 6.0
const NOTICE_SECONDS := 4.0
const ERROR_NOTICE_SECONDS := 5.0
const LOCATION_TEXT_COLOR := "#8a6b35"
const FULLSCREEN_UI_SCALE := 0.82

func _ready() -> void:
	fullscreen_mode = PLAYER_PREFERENCES.fullscreen_enabled()
	_set_native_window_mode(fullscreen_mode)
	_build_world()
	_build_hud()
	network = NetworkSession.new()
	network.status_changed.connect(_on_status_changed)
	network.life_list_received.connect(_on_life_list_received)
	network.character_catalogs_received.connect(_on_character_catalogs_received)
	network.character_appearance_updated.connect(_on_character_appearance_updated)
	network.life_created.connect(_on_life_created)
	network.snapshot_received.connect(_on_snapshot_received)
	network.state_received.connect(_on_state_received)
	network.conversation_received.connect(_on_conversation_received)
	network.conversation_progress.connect(_on_conversation_progress)
	network.conversation_preview.connect(_on_conversation_preview)
	network.command_completed.connect(_on_command_completed)
	network.navigation_debug_received.connect(_on_navigation_debug_received)
	network.developer_time_changed.connect(_on_developer_time_changed)
	network.developer_character_generated.connect(_on_developer_character_generated)
	network.developer_characters_received.connect(_on_developer_characters_received)
	network.developer_character_batch_generated.connect(_on_developer_character_batch_generated)
	network.developer_character_activated.connect(_on_developer_character_activated)
	network.developer_character_deleted.connect(_on_developer_character_deleted)
	network.developer_characters_deleted.connect(_on_developer_characters_deleted)
	network.developer_character_facet_discovered.connect(_on_developer_character_facet_discovered)
	network.model_settings_received.connect(_on_model_settings_received)
	network.model_configuration_saved.connect(_on_model_configuration_saved)
	network.model_catalog_received.connect(_on_model_catalog_received)
	network.model_connection_tested.connect(_on_model_connection_tested)
	network.command_failed.connect(_on_command_failed)
	network.request_failed.connect(_on_request_failed)
	add_child(network)

func _build_world() -> void:
	world = WorldProjection.new()
	world.name = "WorldProjection"
	world.ground_clicked.connect(_on_ground_clicked)
	world.object_clicked.connect(_on_object_clicked)
	world.character_clicked.connect(_on_character_clicked)
	world.selection_changed.connect(_on_selection_changed)
	world.developer_character_placement_clicked.connect(_place_developer_character)
	add_child(world)
	lighting = LightingController.new(world)
	lighting.name = "Lighting"
	add_child(lighting)
	camera = Camera2D.new()
	camera.name = "WorldCamera"
	camera.enabled = true
	camera.position = Vector2(5.0, -5.0) * WorldProjection.PIXELS_PER_METER
	camera.zoom = Vector2(0.82, 0.82)
	# 拖图是直接操作，镜头目标追赶会制造明确的输入延迟。
	camera.position_smoothing_enabled = false
	add_child(camera)

func _build_hud() -> void:
	hud_layer = CanvasLayer.new()
	hud_layer.name = "PlayerHud"
	hud_layer.layer = 10
	hud_layer.scale = Vector2.ONE * _ui_scale()
	add_child(hud_layer)
	hud_root = Control.new()
	hud_root.name = "HudRoot"
	hud_root.set_anchors_preset(Control.PRESET_TOP_LEFT)
	hud_root.position = Vector2.ZERO
	hud_root.size = _hud_viewport_size()
	hud_root.theme = PLAYER_THEME
	hud_root.mouse_filter = Control.MOUSE_FILTER_PASS
	hud_layer.add_child(hud_root)
	if is_inside_tree():
		get_viewport().size_changed.connect(_resize_hud_root)

	world_status_panel = PanelContainer.new()
	world_status_panel.name = "WorldStatus"
	world_status_panel.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	world_status_panel.position = Vector2(-(12.0 + 36.0 + HUD_CONTROL_GAP + WORLD_STATUS_WIDTH), 12.0)
	world_status_panel.size = Vector2(WORLD_STATUS_WIDTH, 36)
	world_status_panel.mouse_filter = Control.MOUSE_FILTER_STOP
	world_status_panel.add_theme_stylebox_override("panel", _compact_panel_style())
	hud_root.add_child(world_status_panel)
	var top_row := HBoxContainer.new()
	top_row.add_theme_constant_override("separation", 5)
	world_status_panel.add_child(top_row)
	clock_label = Label.new()
	clock_label.text = "--:--:--"
	clock_label.custom_minimum_size.x = 58
	clock_label.add_theme_font_size_override("font_size", 13)
	top_row.add_child(clock_label)
	phase_icon = _icon_rect(MOON_ICON, 16)
	phase_icon.tooltip_text = "昼夜状态"
	phase_icon.custom_minimum_size.x = 20
	top_row.add_child(phase_icon)
	place_history_button = Button.new()
	place_history_button.icon = PLACE_ICON
	place_history_button.expand_icon = true
	place_history_button.custom_minimum_size = Vector2(24, 24)
	place_history_button.tooltip_text = "查看当前地点经历"
	_prepare_icon_button(place_history_button, 15)
	place_history_button.pressed.connect(_request_place_history)
	top_row.add_child(place_history_button)
	movement_mode_button = Button.new()
	movement_mode_button.icon = FOOTPRINTS_ICON
	movement_mode_button.expand_icon = true
	movement_mode_button.custom_minimum_size = Vector2(28, 28)
	_prepare_icon_button(movement_mode_button, 17)
	movement_mode_button.tooltip_text = "当前步行；点击切换跑步"
	movement_mode_button.add_theme_stylebox_override("normal", _compact_circle_style(Color("edf0e9")))
	movement_mode_button.add_theme_stylebox_override("hover", _compact_circle_style(Color("e3e9df")))
	movement_mode_button.add_theme_stylebox_override("pressed", _compact_circle_style(Color("62725c")))
	movement_mode_button.add_theme_stylebox_override("focus", _compact_circle_focus_style())
	_apply_secondary_icon_colors(movement_mode_button)
	movement_mode_button.pressed.connect(_toggle_movement_mode)
	top_row.add_child(movement_mode_button)
	time_control = WORLD_TIME_SCALE_CONTROL.new()
	hud_root.add_child(time_control)
	time_control.setup()
	time_control.scale_selected.connect(_set_time_scale)
	time_control.expanded_changed.connect(_on_time_control_expanded)
	time_buttons = time_control.scale_buttons

	object_panel = PanelContainer.new()
	object_panel.set_anchors_preset(Control.PRESET_CENTER_LEFT)
	object_panel.position = Vector2(18, -270)
	object_panel.size = Vector2(320, 540)
	object_panel.visible = false
	object_panel.mouse_filter = Control.MOUSE_FILTER_STOP
	hud_root.add_child(object_panel)
	var object_scroll := ScrollContainer.new()
	object_scroll.custom_minimum_size = Vector2(296, 516)
	object_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	object_panel.add_child(object_scroll)
	var object_box := VBoxContainer.new()
	object_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	object_box.add_theme_constant_override("separation", 7)
	object_scroll.add_child(object_box)
	_build_character_appearance_dialog()
	object_title = Label.new()
	object_title.text = "物件"
	object_box.add_child(object_title)
	selection_details = RichTextLabel.new()
	selection_details.bbcode_enabled = true
	selection_details.fit_content = true
	selection_details.scroll_active = false
	selection_details.selection_enabled = true
	selection_details.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	selection_details.custom_minimum_size = Vector2(230, 52)
	selection_details.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	selection_details.add_theme_color_override("default_color", Color("333831"))
	object_box.add_child(selection_details)
	_add_object_button(object_box, "查看经历", "search_world_history")
	_add_object_button(object_box, "打开", "open_entity")
	_add_object_button(object_box, "关闭", "close_entity")
	_add_object_button(object_box, "拿起", "pick_up")
	_add_object_button(object_box, "放下", "put_down")
	_add_object_button(object_box, "穿戴…", "equip_item")
	_add_object_button(object_box, "卸下", "unequip_item")
	_add_object_button(object_box, "收进…", "stow_item")
	_add_object_button(object_box, "取出", "take_out_item")
	_add_object_button(object_box, "拖动到…", "move_object_to")
	_add_object_button(object_box, "搜索", "search_container")
	_add_object_button(object_box, "操作", "manipulate_mechanism")
	relation_action_menu = PopupMenu.new()
	relation_action_menu.id_pressed.connect(_on_relation_action_selected)
	object_box.add_child(relation_action_menu)
	character_detail_panel = CHARACTER_DETAIL_PANEL_SCENE.instantiate()
	character_detail_panel.set_anchors_preset(Control.PRESET_CENTER_LEFT)
	character_detail_panel.position = Vector2(18, -280)
	character_detail_panel.close_requested.connect(func() -> void: world.clear_selection())
	character_detail_panel.appearance_edit_requested.connect(_open_character_appearance_editor)
	character_detail_panel.avatar_choose_requested.connect(_choose_character_avatar)
	character_detail_panel.avatar_reset_requested.connect(_reset_character_avatar)
	character_detail_panel.object_requested.connect(_open_character_item)
	character_detail_panel.reference_preview_requested.connect(_show_experience_reference)
	character_detail_panel.reference_preview_hidden.connect(_hide_experience_reference)
	character_detail_panel.history_requested.connect(_request_character_history)
	hud_root.add_child(character_detail_panel)
	_build_experience_reference_card()
	_build_world_history_panel()

	conversation_panel = PanelContainer.new()
	conversation_panel.name = "ConversationOverlay"
	conversation_panel.set_anchors_preset(Control.PRESET_CENTER_BOTTOM)
	conversation_panel.offset_left = -390.0
	conversation_panel.offset_top = -64.0
	conversation_panel.offset_right = 390.0
	conversation_panel.offset_bottom = -12.0
	conversation_panel.z_index = 10
	conversation_panel.visible = true
	conversation_panel.mouse_filter = Control.MOUSE_FILTER_STOP
	conversation_panel.add_theme_stylebox_override("panel", _transparent_panel_style())
	hud_root.add_child(conversation_panel)
	conversation_box = VBoxContainer.new()
	conversation_box.add_theme_constant_override("separation", 0)
	conversation_panel.add_child(conversation_box)
	messages_toggle = Button.new()
	messages_toggle.text = ""
	messages_toggle.tooltip_text = "展开消息记录"
	messages_toggle.custom_minimum_size = Vector2(700, 8)
	messages_toggle.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	messages_toggle.focus_mode = Control.FOCUS_ALL
	_apply_conversation_handle_style(false)
	messages_toggle.pressed.connect(func() -> void: _set_conversation_expanded(not conversation_expanded))
	conversation_box.add_child(messages_toggle)
	conversation_messages_panel = PanelContainer.new()
	conversation_messages_panel.name = "ConversationMessages"
	conversation_messages_panel.visible = false
	conversation_messages_panel.custom_minimum_size = Vector2(700, 176)
	conversation_messages_panel.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	conversation_messages_panel.add_theme_stylebox_override("panel", _conversation_messages_style())
	conversation_box.add_child(conversation_messages_panel)
	messages_label = RichTextLabel.new()
	messages_label.bbcode_enabled = true
	messages_label.fit_content = false
	messages_label.scroll_following = true
	messages_label.custom_minimum_size = Vector2(680, 160)
	messages_label.add_theme_color_override("default_color", Color("f8f7f1"))
	messages_label.visible = false
	conversation_messages_panel.add_child(messages_label)
	action_status_row = HBoxContainer.new()
	action_status_row.name = "SelectedCharacterAction"
	action_status_row.custom_minimum_size = Vector2(0, 30)
	action_status_row.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	action_status_row.add_theme_constant_override("separation", 7)
	action_status_row.visible = false
	conversation_box.add_child(action_status_row)
	action_status_label = Label.new()
	action_status_label.add_theme_color_override("font_color", Color("4d5b49"))
	action_status_label.add_theme_font_size_override("font_size", 13)
	action_status_label.visible = false
	action_status_row.add_child(action_status_label)
	action_status_button = ACTIVE_ACTION_BUTTON.new()
	action_status_button.tooltip_text = "悬浮后点击，停止所选角色的全部当前行动"
	action_status_button.pressed.connect(_stop_selected_character_actions)
	action_status_row.add_child(action_status_button)
	position_recovery_button = Button.new()
	position_recovery_button.text = "脱离卡点"
	position_recovery_button.tooltip_text = "仅当服务端确认角色站位非法时，移动到两米内最近的合法位置"
	position_recovery_button.focus_mode = Control.FOCUS_ALL
	position_recovery_button.visible = false
	position_recovery_button.pressed.connect(_recover_blocked_character)
	action_status_row.add_child(position_recovery_button)
	conversation_input_shell = PanelContainer.new()
	conversation_input_shell.name = "ConversationInputCapsule"
	conversation_input_shell.custom_minimum_size = Vector2(780, 44)
	conversation_input_shell.z_index = 2
	conversation_input_shell.add_theme_stylebox_override("panel", _conversation_input_style(false))
	conversation_box.add_child(conversation_input_shell)
	var input_row := HBoxContainer.new()
	input_row.add_theme_constant_override("separation", 4)
	input_row.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	input_row.size_flags_vertical = Control.SIZE_EXPAND_FILL
	conversation_input_shell.add_child(input_row)
	input_line = LineEdit.new()
	input_line.name = "SpeechInput"
	input_line.placeholder_text = "输入你想说的话"
	input_line.custom_minimum_size.y = 34
	input_line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	input_line.focus_mode = Control.FOCUS_ALL
	input_line.visible = true
	input_line.add_theme_font_size_override("font_size", 14)
	input_line.add_theme_color_override("font_placeholder_color", Color(0.35, 0.38, 0.32, 0.58))
	var empty_input_style := _empty_input_style()
	input_line.add_theme_stylebox_override("normal", empty_input_style)
	input_line.add_theme_stylebox_override("focus", empty_input_style)
	input_line.focus_entered.connect(func() -> void: conversation_input_shell.add_theme_stylebox_override("panel", _conversation_input_style(true)))
	input_line.focus_exited.connect(func() -> void: conversation_input_shell.add_theme_stylebox_override("panel", _conversation_input_style(false)))
	input_line.text_submitted.connect(func(_text: String) -> void: _submit_speech())
	input_row.add_child(input_line)
	send_button = Button.new()
	send_button.icon = SEND_ICON
	send_button.expand_icon = true
	send_button.tooltip_text = "发送"
	send_button.custom_minimum_size = Vector2(34, 34)
	_prepare_icon_button(send_button, 17)
	send_button.focus_mode = Control.FOCUS_ALL
	send_button.add_theme_stylebox_override("normal", _primary_action_style())
	send_button.add_theme_stylebox_override("hover", _primary_action_style())
	send_button.add_theme_stylebox_override("pressed", _primary_action_style())
	send_button.add_theme_stylebox_override("focus", _primary_action_focus_style())
	send_button.add_theme_color_override("icon_normal_color", Color("f8f7f1"))
	send_button.add_theme_color_override("icon_hover_color", Color.WHITE)
	send_button.add_theme_color_override("icon_pressed_color", Color.WHITE)
	send_button.add_theme_color_override("icon_focus_color", Color("f8f7f1"))
	send_button.pressed.connect(_submit_speech)
	input_row.add_child(send_button)

	error_panel = PanelContainer.new()
	error_panel.set_anchors_preset(Control.PRESET_CENTER_TOP)
	error_panel.position = Vector2(-210, 64)
	error_panel.size = Vector2(420, 48)
	error_panel.visible = false
	error_panel.mouse_filter = Control.MOUSE_FILTER_STOP
	hud_root.add_child(error_panel)
	error_label = Label.new()
	error_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	error_panel.add_child(error_label)
	notice_timer = Timer.new()
	notice_timer.one_shot = true
	notice_timer.timeout.connect(func() -> void: error_panel.visible = false)
	hud_root.add_child(notice_timer)

	settings_overlay = PLAYER_MENU_SCRIPT.new()
	settings_overlay.setup()
	settings_overlay.close_requested.connect(_close_settings)
	settings_overlay.saves_opened.connect(_open_saves_menu)
	settings_overlay.creation_opened.connect(_open_creation_menu)
	settings_overlay.api_settings_opened.connect(_open_api_settings)
	settings_overlay.api_save_requested.connect(_save_api_configuration)
	settings_overlay.api_catalog_requested.connect(_request_api_catalog)
	settings_overlay.api_connection_test_requested.connect(_test_api_connection)
	settings_overlay.display_mode_requested.connect(_apply_display_mode)
	settings_overlay.refresh_requested.connect(_refresh_life_list)
	settings_overlay.load_requested.connect(_load_selected_life)
	settings_overlay.create_requested.connect(_create_life)
	hud_root.add_child(settings_overlay)
	settings_overlay.set_fullscreen_mode(fullscreen_mode)
	settings_close_button = settings_overlay.close_button
	life_creation_panel = settings_overlay.life_creation_panel
	avatar_file_dialog = FileDialog.new()
	avatar_file_dialog.title = "选择角色头像"
	avatar_file_dialog.file_mode = FileDialog.FILE_MODE_OPEN_FILE
	avatar_file_dialog.access = FileDialog.ACCESS_FILESYSTEM
	avatar_file_dialog.filters = PackedStringArray(["*.png, *.jpg, *.jpeg, *.webp ; 图片文件"])
	avatar_file_dialog.use_native_dialog = true
	avatar_file_dialog.file_selected.connect(_on_avatar_file_selected)
	hud_root.add_child(avatar_file_dialog)
	if _developer_tools_enabled():
		_build_developer_tools()

func _build_developer_tools() -> void:
	developer_tools_button = Button.new()
	developer_tools_button.name = "DeveloperToolsEntry"
	developer_tools_button.icon = WRENCH_ICON
	developer_tools_button.expand_icon = true
	developer_tools_button.tooltip_text = "开发者工具（仅开发构建）"
	developer_tools_button.set_anchors_preset(Control.PRESET_BOTTOM_RIGHT)
	developer_tools_button.offset_left = -48.0
	developer_tools_button.offset_top = -48.0
	developer_tools_button.offset_right = -12.0
	developer_tools_button.offset_bottom = -12.0
	developer_tools_button.custom_minimum_size = Vector2(36, 36)
	_prepare_icon_button(developer_tools_button, 18)
	_apply_secondary_icon_colors(developer_tools_button)
	developer_tools_button.add_theme_stylebox_override("normal", _compact_circle_style(Color("edf0e9")))
	developer_tools_button.add_theme_stylebox_override("hover", _compact_circle_style(Color("e3e9df")))
	developer_tools_button.add_theme_stylebox_override("pressed", _compact_circle_style(Color("62725c")))
	developer_tools_button.add_theme_stylebox_override("focus", _compact_circle_focus_style())
	hud_root.add_child(developer_tools_button)
	developer_tools_overlay = DEVELOPER_TOOLS_MENU_SCRIPT.new()
	developer_tools_overlay.setup()
	developer_tools_overlay.set_compact_mode(fullscreen_mode)
	developer_tools_overlay.close_requested.connect(_close_developer_tools)
	developer_tools_overlay.debug_layer_changed.connect(_set_debug_layer)
	developer_tools_overlay.time_adjust_requested.connect(_set_developer_time)
	developer_tools_overlay.character_placement_requested.connect(_begin_developer_character_placement)
	developer_tools_overlay.character_management_refresh_requested.connect(_request_developer_characters)
	developer_tools_overlay.character_batch_generation_requested.connect(_generate_developer_character_batch)
	developer_tools_overlay.character_draft_placement_requested.connect(_begin_developer_draft_placement)
	developer_tools_overlay.characters_delete_requested.connect(_confirm_developer_character_delete)
	developer_tools_overlay.character_facet_discovery_requested.connect(_discover_developer_character_facet)
	hud_root.add_child(developer_tools_overlay)
	developer_delete_confirmation = ConfirmationDialog.new()
	developer_delete_confirmation.title = "删除角色"
	developer_delete_confirmation.dialog_text = "这会永久删除所选随机角色及其人物资料，无法恢复。"
	developer_delete_confirmation.ok_button_text = "确认删除"
	developer_delete_confirmation.cancel_button_text = "取消"
	developer_delete_confirmation.dialog_autowrap = true
	developer_delete_confirmation.unresizable = true
	developer_delete_confirmation.theme = PLAYER_THEME
	developer_delete_confirmation.add_theme_stylebox_override("panel", PLAYER_UI_STYLES.paper_dialog_panel())
	developer_delete_confirmation.add_theme_constant_override("buttons_min_height", 34)
	developer_delete_confirmation.add_theme_constant_override("buttons_min_width", 96)
	developer_delete_confirmation.add_theme_constant_override("buttons_separation", 14)
	developer_delete_confirmation.get_label().add_theme_color_override("font_color", PLAYER_UI_STYLES.INK)
	developer_delete_confirmation.get_label().add_theme_font_size_override("font_size", 15)
	developer_delete_confirmation.confirmed.connect(_delete_confirmed_developer_character)
	hud_root.add_child(developer_delete_confirmation)
	developer_tools_button.pressed.connect(_open_developer_tools)

func _developer_tools_enabled() -> bool:
	return OS.is_debug_build() or OS.has_feature("developer_tools") or OS.has_feature("local_development")

func _icon_rect(texture: Texture2D, edge: int) -> TextureRect:
	var icon := TextureRect.new()
	icon.texture = texture
	icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	icon.custom_minimum_size = Vector2(edge, edge)
	icon.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	icon.modulate = Color("596258")
	icon.mouse_filter = Control.MOUSE_FILTER_PASS
	return icon

func _hud_viewport_size() -> Vector2:
	if not is_inside_tree():
		return Vector2(1280.0, 720.0)
	var viewport := get_viewport()
	return (viewport.get_visible_rect().size / _ui_scale()) if viewport else Vector2(1280.0, 720.0)

func _ui_scale() -> float:
	return FULLSCREEN_UI_SCALE if fullscreen_mode else 1.0

func _resize_hud_root() -> void:
	if hud_root:
		hud_root.size = _hud_viewport_size()
	if character_detail_panel and character_detail_panel.visible:
		character_detail_panel.set_viewport_width(_hud_viewport_size().x)
	if developer_tools_overlay:
		developer_tools_overlay.set_compact_mode(fullscreen_mode)

func _set_native_window_mode(fullscreen: bool) -> void:
	DisplayServer.window_set_mode(
		DisplayServer.WINDOW_MODE_FULLSCREEN if fullscreen else DisplayServer.WINDOW_MODE_WINDOWED
	)
	if not fullscreen:
		var window_size := Vector2i(1280, 720)
		DisplayServer.window_set_size(window_size)
		var usable := DisplayServer.screen_get_usable_rect(DisplayServer.window_get_current_screen())
		DisplayServer.window_set_position(usable.position + (usable.size - window_size) / 2)

func _apply_display_mode(fullscreen: bool) -> void:
	fullscreen_mode = fullscreen
	_set_native_window_mode(fullscreen)
	if hud_layer:
		hud_layer.scale = Vector2.ONE * _ui_scale()
	if settings_overlay:
		settings_overlay.set_fullscreen_mode(fullscreen)
	if developer_tools_overlay:
		developer_tools_overlay.set_compact_mode(fullscreen)
	_resize_hud_root()
	var error := PLAYER_PREFERENCES.remember_fullscreen(fullscreen)
	if error != OK:
		_show_notice("画面模式已经切换，但本机偏好保存失败：%s" % error_string(error), ERROR_NOTICE_SECONDS)

func _build_experience_reference_card() -> void:
	experience_reference_card = PanelContainer.new()
	experience_reference_card.name = "ExperienceReferenceCard"
	experience_reference_card.custom_minimum_size = Vector2(300, 150)
	experience_reference_card.z_index = 96
	experience_reference_card.visible = false
	experience_reference_card.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hud_root.add_child(experience_reference_card)
	var shell := VBoxContainer.new()
	shell.add_theme_constant_override("separation", 5)
	experience_reference_card.add_child(shell)
	experience_reference_title = Label.new()
	experience_reference_title.add_theme_font_size_override("font_size", 16)
	shell.add_child(experience_reference_title)
	experience_reference_subtitle = Label.new()
	experience_reference_subtitle.add_theme_color_override("font_color", Color("7c6b4c"))
	shell.add_child(experience_reference_subtitle)
	experience_reference_facts = RichTextLabel.new()
	experience_reference_facts.bbcode_enabled = true
	experience_reference_facts.fit_content = true
	experience_reference_facts.scroll_active = false
	experience_reference_facts.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	experience_reference_facts.custom_minimum_size = Vector2(276, 80)
	experience_reference_facts.add_theme_color_override("default_color", Color("333831"))
	shell.add_child(experience_reference_facts)

func _show_experience_reference(reference: Dictionary) -> void:
	if not experience_reference_card:
		return
	experience_reference_title.text = str(reference.get("displayName", "资料"))
	experience_reference_subtitle.text = str(reference.get("subtitle", ""))
	var facts: Array[String] = []
	for fact_value in reference.get("facts", []):
		var fact_text := str(fact_value).strip_edges()
		if not fact_text.is_empty():
			facts.append(fact_text.replace("[", "［").replace("]", "］"))
	experience_reference_facts.text = "\n".join(facts) if not facts.is_empty() else "暂无可观察资料"
	var mouse := hud_root.get_local_mouse_position() if hud_root.is_inside_tree() else Vector2(360.0, 200.0)
	var x := character_detail_panel.position.x + character_detail_panel.size.x + 12.0
	if x + 300.0 > hud_root.size.x - 12.0:
		x = character_detail_panel.position.x - 312.0
	experience_reference_card.position = Vector2(
		maxf(12.0, x),
		clampf(mouse.y - 18.0, 12.0, maxf(12.0, hud_root.size.y - 190.0)),
	)
	experience_reference_card.visible = true

func _hide_experience_reference() -> void:
	if experience_reference_card:
		experience_reference_card.visible = false

func _build_world_history_panel() -> void:
	world_history_panel = PanelContainer.new()
	world_history_panel.name = "WorldHistoryPanel"
	world_history_panel.set_anchors_preset(Control.PRESET_CENTER_RIGHT)
	world_history_panel.position = Vector2(-382, -250)
	world_history_panel.custom_minimum_size = Vector2(360, 500)
	world_history_panel.visible = false
	world_history_panel.mouse_filter = Control.MOUSE_FILTER_STOP
	world_history_panel.z_index = 40
	hud_root.add_child(world_history_panel)
	var shell := VBoxContainer.new()
	shell.add_theme_constant_override("separation", 7)
	world_history_panel.add_child(shell)
	var head := HBoxContainer.new()
	shell.add_child(head)
	world_history_title = Label.new()
	world_history_title.text = "世界经历"
	world_history_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	world_history_title.add_theme_font_size_override("font_size", 16)
	head.add_child(world_history_title)
	var close_button := Button.new()
	close_button.text = "关闭"
	close_button.pressed.connect(func() -> void: world_history_panel.visible = false)
	head.add_child(close_button)
	var scroll := ScrollContainer.new()
	scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	PLAYER_UI_STYLES.apply_vertical_scrollbar(scroll)
	shell.add_child(scroll)
	world_history_text = RichTextLabel.new()
	world_history_text.bbcode_enabled = true
	world_history_text.fit_content = true
	world_history_text.scroll_active = false
	world_history_text.selection_enabled = true
	world_history_text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	world_history_text.custom_minimum_size = Vector2(326, 460)
	world_history_text.add_theme_color_override("default_color", Color("333831"))
	scroll.add_child(world_history_text)

func _show_world_history(history: Dictionary) -> void:
	if not world_history_panel:
		return
	world_history_title.text = "%s / 经历" % str(history.get("displayName", "世界目标"))
	var lines: Array[String] = []
	var events: Array = history.get("events", [])
	lines.append("[color=%s]事件（%d）[/color]" % [LOCATION_TEXT_COLOR, events.size()])
	if events.is_empty():
		lines.append("目前没有查到对应经历。")
	for event_value in events:
		if event_value is Dictionary:
			lines.append(_bbcode_escape(str(event_value.get("summary", ""))))
	var ownership: Array = history.get("ownership", [])
	if not ownership.is_empty():
		lines.append("")
		lines.append("[color=%s]所有权记录[/color]" % LOCATION_TEXT_COLOR)
		for value in ownership:
			if value is Dictionary:
				var ownership_label := "借用" if str(value.get("ownershipKind", "")) == "borrowed" else "拥有"
				var end_label := "至今" if value.get("endedAtWorldTime", null) == null else "已结束"
				lines.append("%s · %s · %s" % [_bbcode_escape(str(value.get("ownerDisplayName", "未知"))), ownership_label, end_label])
	var relationships: Array = history.get("relationships", [])
	if not relationships.is_empty():
		lines.append("")
		lines.append("[color=%s]人物联系[/color]" % LOCATION_TEXT_COLOR)
		for value in relationships:
			if value is Dictionary:
				var state_label := "已经建立联系" if str(value.get("status", "")) == "established" else "可能存在联系"
				lines.append("%s · %s · 熟悉度 %d" % [
					_bbcode_escape(str(value.get("otherDisplayName", "未知"))),
					state_label,
					int(value.get("familiarity", 0)),
				])
	world_history_text.text = "\n".join(lines)
	world_history_panel.visible = true

func _apply_secondary_icon_colors(button: Button) -> void:
	button.add_theme_color_override("icon_normal_color", Color("596258"))
	button.add_theme_color_override("icon_hover_color", Color("303630"))
	button.add_theme_color_override("icon_focus_color", Color("596258"))
	button.add_theme_color_override("icon_pressed_color", Color("f8f7f1"))
	button.add_theme_color_override("icon_disabled_color", Color(0.349, 0.384, 0.345, 0.42))

func _prepare_icon_button(button: Button, max_width: int) -> void:
	button.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	button.add_theme_constant_override("icon_max_width", max_width)
	button.alignment = HORIZONTAL_ALIGNMENT_CENTER
	button.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER

func _compact_panel_style() -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.969, 0.961, 0.929, 0.94)
	style.border_width_left = 1
	style.border_width_top = 1
	style.border_width_right = 1
	style.border_width_bottom = 1
	style.border_color = Color(0.255, 0.282, 0.255, 0.18)
	style.corner_radius_top_left = 18
	style.corner_radius_top_right = 18
	style.corner_radius_bottom_right = 18
	style.corner_radius_bottom_left = 18
	style.content_margin_left = 8.0
	style.content_margin_top = 3.0
	style.content_margin_right = 4.0
	style.content_margin_bottom = 3.0
	return style

func _primary_action_style() -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = Color("62725c")
	style.corner_radius_top_left = 17
	style.corner_radius_top_right = 17
	style.corner_radius_bottom_right = 17
	style.corner_radius_bottom_left = 17
	style.content_margin_left = 0.0
	style.content_margin_top = 0.0
	style.content_margin_right = 0.0
	style.content_margin_bottom = 0.0
	return style

func _primary_action_focus_style() -> StyleBoxFlat:
	var style := _primary_action_style()
	style.border_width_left = 1
	style.border_width_top = 1
	style.border_width_right = 1
	style.border_width_bottom = 1
	style.border_color = Color("dfe8db")
	return style

func _compact_circle_style(color: Color) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.corner_radius_top_left = 14
	style.corner_radius_top_right = 14
	style.corner_radius_bottom_right = 14
	style.corner_radius_bottom_left = 14
	style.content_margin_left = 0.0
	style.content_margin_top = 0.0
	style.content_margin_right = 0.0
	style.content_margin_bottom = 0.0
	return style

func _compact_circle_focus_style() -> StyleBoxFlat:
	var style := _compact_circle_style(Color("edf0e9"))
	style.border_width_left = 1
	style.border_width_top = 1
	style.border_width_right = 1
	style.border_width_bottom = 1
	style.border_color = Color("7d8f72")
	return style

func _conversation_handle_style(color: Color) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.corner_radius_top_left = 8
	style.corner_radius_top_right = 8
	style.corner_radius_bottom_left = 0
	style.corner_radius_bottom_right = 0
	style.content_margin_left = 0
	style.content_margin_top = 0
	style.content_margin_right = 0
	style.content_margin_bottom = 0
	return style

func _apply_conversation_handle_style(is_expanded: bool) -> void:
	if not messages_toggle:
		return
	var normal_color := Color("4f5c45") if is_expanded else Color("62725c")
	var hover_color := Color("62725c") if is_expanded else Color("7d8f72")
	messages_toggle.add_theme_stylebox_override("normal", _conversation_handle_style(normal_color))
	messages_toggle.add_theme_stylebox_override("hover", _conversation_handle_style(hover_color))
	messages_toggle.add_theme_stylebox_override("pressed", _conversation_handle_style(normal_color))
	messages_toggle.add_theme_stylebox_override("focus", _conversation_handle_style(normal_color))

func _transparent_panel_style() -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0, 0, 0, 0)
	style.content_margin_left = 0.0
	style.content_margin_top = 0.0
	style.content_margin_right = 0.0
	style.content_margin_bottom = 0.0
	return style

func _conversation_messages_style() -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = Color("4f5c45")
	style.corner_radius_top_left = 0
	style.corner_radius_top_right = 0
	style.corner_radius_bottom_left = 0
	style.corner_radius_bottom_right = 0
	style.content_margin_left = 10.0
	style.content_margin_top = 8.0
	style.content_margin_right = 10.0
	style.content_margin_bottom = 8.0
	style.shadow_color = Color(0.08, 0.10, 0.08, 0.18)
	style.shadow_size = 4
	return style

func _conversation_input_style(focused: bool) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = Color("fbfaf5")
	style.border_width_left = 1
	style.border_width_top = 1
	style.border_width_right = 1
	style.border_width_bottom = 1
	style.border_color = Color("7d8f72") if focused else Color(0.255, 0.282, 0.255, 0.24)
	style.corner_radius_top_left = 22
	style.corner_radius_top_right = 22
	style.corner_radius_bottom_left = 22
	style.corner_radius_bottom_right = 22
	style.content_margin_left = 8.0
	style.content_margin_top = 5.0
	style.content_margin_right = 5.0
	style.content_margin_bottom = 5.0
	style.shadow_color = Color(0.08, 0.10, 0.08, 0.14)
	style.shadow_size = 4
	return style

func _empty_input_style() -> StyleBoxEmpty:
	var style := StyleBoxEmpty.new()
	style.content_margin_left = 4.0
	style.content_margin_top = 3.0
	style.content_margin_right = 4.0
	style.content_margin_bottom = 3.0
	return style

func _set_conversation_expanded(value: bool) -> void:
	conversation_expanded = value
	messages_label.visible = value
	conversation_messages_panel.visible = value
	_apply_conversation_panel_bounds()
	messages_toggle.tooltip_text = "收起消息记录" if value else "展开消息记录"
	_apply_conversation_handle_style(value)

func _apply_conversation_panel_bounds() -> void:
	var action_height := 30.0 if action_status_row and action_status_row.visible else 0.0
	conversation_panel.offset_top = (-240.0 if conversation_expanded else -64.0) - action_height
	conversation_panel.offset_bottom = -12.0

func _add_object_button(parent: VBoxContainer, label: String, action: String) -> void:
	var button := Button.new()
	button.text = label
	button.focus_mode = Control.FOCUS_ALL
	button.pressed.connect(func() -> void: _object_action(action))
	parent.add_child(button)
	action_buttons[action] = button

func _process(delta: float) -> void:
	var direction := Input.get_vector("camera_left", "camera_right", "camera_up", "camera_down")
	if direction.length_squared() > 0.0 and not _text_input_has_focus():
		camera.position += direction * 520.0 * delta / camera.zoom.x

func _input(event: InputEvent) -> void:
	if event is InputEventKey and event.echo:
		return
	# 暂停是地图级快捷键，必须先于全屏 HUD 的 GUI 输入处理；输入框聚焦时则把空格留给文字。
	if event.is_action_pressed("toggle_pause") and not _text_input_has_focus():
		_toggle_time_pause()
		get_viewport().set_input_as_handled()

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.echo:
		return
	if event is InputEventMouseButton:
		if event.pressed:
			_release_text_input_focus()
		if event.button_index == MOUSE_BUTTON_MIDDLE:
			camera_dragging = event.pressed
			get_viewport().set_input_as_handled()
			return
		if event.pressed and event.button_index == MOUSE_BUTTON_WHEEL_UP:
			camera.zoom = (camera.zoom * 1.12).clamp(Vector2(0.45, 0.45), Vector2(2.5, 2.5))
			get_viewport().set_input_as_handled()
		elif event.pressed and event.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			camera.zoom = (camera.zoom * 0.89).clamp(Vector2(0.45, 0.45), Vector2(2.5, 2.5))
			get_viewport().set_input_as_handled()
	if event is InputEventMouseMotion and camera_dragging:
		camera.position -= event.relative / camera.zoom.x
		get_viewport().set_input_as_handled()
		return
	if event.is_action_pressed("ui_cancel"):
		if not pending_developer_character_generation.is_empty():
			if developer_character_generation_in_flight:
				_show_notice("角色生成已经提交，正在等待服务端完成。")
			else:
				_cancel_developer_character_placement()
		elif developer_tools_overlay and developer_tools_overlay.visible:
			developer_tools_overlay.handle_cancel()
		elif settings_overlay.visible:
			settings_overlay.handle_cancel()
		else:
			_open_settings()
		get_viewport().set_input_as_handled()
		return

func _on_snapshot_received(value: Dictionary) -> void:
	current_snapshot = value
	position_recovery_available = false
	position_recovery_actor_id = ""
	pending_recovery_command_id = ""
	selected_observation = {}
	selected_world_history = {}
	pending_inspection_command_id = ""
	pending_world_history_command_id = ""
	pending_inspection_signature = ""
	last_inspection_signature = ""
	pending_inspection_signature = ""
	last_inspection_signature = ""
	seen_action_message_ids.clear()
	for message_value in value.get("conversation", {}).get("messages", []):
		if message_value is Dictionary and str(message_value.get("type", "")) == "action":
			seen_action_message_ids[str(message_value.get("id", ""))] = true
	var ready_life_id := str(value.get("life", {}).get("life", {}).get("id", ""))
	print("ONE_LIFE_PLAYER_READY life_id=%s" % ready_life_id)
	var verification_ready_path := OS.get_environment("ONE_LIFE_VERIFICATION_READY_PATH").strip_edges()
	if not verification_ready_path.is_empty():
		var verification_file := FileAccess.open(verification_ready_path, FileAccess.WRITE)
		if verification_file:
			verification_file.store_string(JSON.stringify({"lifeId": ready_life_id, "readyAt": Time.get_datetime_string_from_system(true)}))
	world.set_snapshot(value)
	_load_character_avatars()
	lighting.apply_projection(value.get("lighting", {}))
	_update_hud()
	error_panel.visible = false
	if notice_timer:
		notice_timer.stop()
	_update_settings_current_life()

func _on_state_received(state: Dictionary) -> void:
	if current_snapshot.is_empty():
		return
	_apply_scene_object_delta(state.get("sceneObjectDelta", {}))
	current_snapshot["serverTime"] = state.get("serverTime", current_snapshot.get("serverTime", ""))
	current_snapshot["runtime"] = state.get("runtime", {})
	current_snapshot["lighting"] = state.get("lighting", {})
	world.set_runtime_state(current_snapshot.get("runtime", {}), str(current_snapshot.get("serverTime", "")))
	lighting.apply_projection(current_snapshot.get("lighting", {}))
	_update_hud()
	_request_selected_observation(false)

func _apply_scene_object_delta(delta: Dictionary) -> void:
	var life: Dictionary = current_snapshot.get("life", {})
	var scene: Dictionary = life.get("scene", {})
	var objects: Array = scene.get("objects", []).duplicate(true)
	var removed_keys: Array = delta.get("removals", [])
	for index in range(objects.size() - 1, -1, -1):
		var object_value: Variant = objects[index]
		if object_value is Dictionary and removed_keys.has(str(object_value.get("key", ""))):
			objects.remove_at(index)
	for upsert_value in delta.get("upserts", []):
		if not upsert_value is Dictionary:
			continue
		var upsert: Dictionary = upsert_value
		var object_key := str(upsert.get("key", ""))
		var replaced := false
		for index in range(objects.size()):
			var existing: Variant = objects[index]
			if existing is Dictionary and str(existing.get("key", "")) == object_key:
				objects[index] = upsert
				replaced = true
				break
		if not replaced:
			objects.append(upsert)
	scene["objects"] = objects
	life["scene"] = scene
	current_snapshot["life"] = life
	world.set_scene_objects(objects)

func _on_conversation_received(conversation: Dictionary) -> void:
	if current_snapshot.is_empty():
		return
	current_snapshot["conversation"] = conversation
	world.set_conversation(conversation)
	_update_hud()
	var newest_action_message: Dictionary = {}
	for message_value in conversation.get("messages", []):
		if not message_value is Dictionary or str(message_value.get("type", "")) != "action":
			continue
		var message_id := str(message_value.get("id", ""))
		if message_id.is_empty() or seen_action_message_ids.has(message_id):
			continue
		seen_action_message_ids[message_id] = true
		newest_action_message = message_value
	if not newest_action_message.is_empty():
		_show_notice(str(newest_action_message.get("content", "")), NOTICE_SECONDS)

func _open_settings() -> void:
	_set_conversation_expanded(false)
	selected_settings_life_id = network.life_id if network else ""
	_update_settings_current_life()
	settings_overlay.open(selected_settings_life_id)

func _close_settings() -> void:
	settings_overlay.close()

func _open_saves_menu() -> void:
	settings_overlay.set_saves_loading()
	if not available_lives.is_empty():
		settings_overlay.set_lives(available_lives, selected_settings_life_id)
	if network and not network.access_token.is_empty():
		network.request_lives(false)

func _open_creation_menu() -> void:
	if character_catalogs.is_empty() and network and not network.access_token.is_empty():
		network.request_character_catalogs()

func _open_api_settings() -> void:
	if network and not network.access_token.is_empty():
		network.request_model_settings()
	else:
		settings_overlay.set_api_error("尚未取得玩家会话")

func _save_api_configuration(payload: Dictionary) -> void:
	if network:
		network.save_model_configuration(payload)

func _request_api_catalog(payload: Dictionary) -> void:
	if network:
		network.request_model_catalog(payload)

func _test_api_connection(payload: Dictionary) -> void:
	if network:
		network.test_model_connection(payload)

func _open_developer_tools() -> void:
	if not developer_tools_overlay:
		return
	if not pending_developer_character_generation.is_empty():
		if developer_character_generation_in_flight:
			_show_notice("角色生成已经提交，正在等待服务端完成。")
			return
		_cancel_developer_character_placement()
	_set_conversation_expanded(false)
	if settings_overlay.visible:
		_close_settings()
	developer_tools_overlay.set_debug_layers(debug_layers)
	developer_tools_overlay.set_world_time(_world_time_of_day_minutes(current_snapshot.get("runtime", {}).get("clock", {})))
	developer_tools_overlay.open()

func _close_developer_tools() -> void:
	if developer_tools_overlay:
		developer_tools_overlay.close()

func _set_debug_layer(layer: String, value: bool) -> void:
	if not debug_layers.has(layer):
		return
	debug_layers[layer] = value
	debug_visible = debug_layers.values().any(func(item: Variant) -> bool: return bool(item))
	world.set_debug_layer(layer, value)
	if layer == "navigation" and value:
		developer_tools_overlay.show_status("正在读取导航格…")
		network.request_navigation_debug()

func _set_developer_time(time_of_day_minutes: int) -> void:
	if not network:
		return
	developer_tools_overlay.set_busy(true)
	developer_tools_overlay.show_status("正在调整正式世界时钟…")
	network.set_developer_time(time_of_day_minutes)

func _on_navigation_debug_received(navigation: Dictionary) -> void:
	world.set_navigation_debug(navigation)
	if developer_tools_overlay:
		developer_tools_overlay.show_status("导航格已加载；关闭勾选会停止绘制。")

func _on_developer_time_changed(clock: Dictionary) -> void:
	if current_snapshot.has("runtime"):
		current_snapshot["runtime"]["clock"] = clock
	_update_hud()
	if developer_tools_overlay:
		developer_tools_overlay.set_busy(false)
		developer_tools_overlay.set_world_time(_world_time_of_day_minutes(clock))
		developer_tools_overlay.show_status("全局时间已调整并暂停；继续前请重新选择时间倍率。")

func _begin_developer_character_placement(generation: Dictionary) -> void:
	if current_snapshot.is_empty() or not network:
		developer_tools_overlay.show_status("请先载入一个人生存档。", true)
		return
	pending_developer_character_generation = generation.duplicate(true)
	developer_character_generation_in_flight = false
	_close_developer_tools()
	world.clear_selection()
	world.begin_developer_character_placement()
	world_status_panel.tooltip_text = "正在选择角色放置位置"
	_show_notice("请在地图上点击角色的放置位置；按 Esc 取消。", 8.0)

func _begin_developer_draft_placement(character_id: String) -> void:
	_begin_developer_character_placement({"existingCharacterId": character_id})

func _place_developer_character(position_meters: Vector2) -> void:
	if pending_developer_character_generation.is_empty() or developer_character_generation_in_flight:
		return
	developer_character_generation_in_flight = true
	world.end_developer_character_placement()
	world_status_panel.tooltip_text = "正在生成角色…"
	_show_notice("正在生成角色…", 8.0)
	var existing_character_id := str(pending_developer_character_generation.get("existingCharacterId", ""))
	if existing_character_id.is_empty():
		network.generate_developer_character(pending_developer_character_generation, position_meters)
	else:
		network.activate_developer_character(existing_character_id, position_meters)

func _cancel_developer_character_placement() -> void:
	if developer_character_generation_in_flight:
		return
	pending_developer_character_generation.clear()
	developer_character_generation_in_flight = false
	if world:
		world.end_developer_character_placement()
	world_status_panel.tooltip_text = "已取消生成角色"

func _on_developer_character_generated(character: Dictionary) -> void:
	pending_developer_character_generation.clear()
	developer_character_generation_in_flight = false
	world.end_developer_character_placement()
	var character_name := str(character.get("name", "角色"))
	var generation_seed := str(character.get("generationSeed", ""))
	world_status_panel.tooltip_text = "%s 已生成" % character_name
	_show_notice("已生成 %s；种子：%s" % [character_name, generation_seed], 8.0)

func _request_developer_characters(offset: int, limit: int) -> void:
	network.request_developer_characters(offset, limit)

func _generate_developer_character_batch(specification: Dictionary) -> void:
	network.generate_developer_character_batch(specification)

func _on_developer_characters_received(response: Dictionary) -> void:
	if developer_tools_overlay:
		developer_tools_overlay.set_managed_characters(response)

func _on_developer_character_batch_generated(response: Dictionary) -> void:
	var count := int(response.get("characterCount", 0))
	developer_tools_overlay.show_management_status("已生成 %d 名轻量角色草稿；现在可选中并放入地图。" % count)
	network.request_developer_characters(0, 20)

func _on_developer_character_activated(character: Dictionary) -> void:
	pending_developer_character_generation.clear()
	developer_character_generation_in_flight = false
	world.end_developer_character_placement()
	_show_notice("%s 已放入地图。" % str(character.get("name", "角色")), 6.0)

func _confirm_developer_character_delete(character_ids: Array) -> void:
	pending_developer_delete_character_ids.clear()
	for character_id_value in character_ids:
		var character_id := str(character_id_value)
		if not character_id.is_empty() and not pending_developer_delete_character_ids.has(character_id):
			pending_developer_delete_character_ids.append(character_id)
	if pending_developer_delete_character_ids.is_empty():
		return
	developer_delete_confirmation.dialog_text = "将永久删除所选的 %d 名随机角色及其人物资料。\n\n若其中任何角色受保护或仍携带物品，本次不会删除任何角色。" % pending_developer_delete_character_ids.size()
	developer_delete_confirmation.popup_centered(Vector2i(460, 220))

func _delete_confirmed_developer_character() -> void:
	if pending_developer_delete_character_ids.is_empty():
		return
	network.delete_developer_characters(pending_developer_delete_character_ids)
	developer_tools_overlay.show_management_status("正在删除 %d 名角色…" % pending_developer_delete_character_ids.size())

func _on_developer_character_deleted(character_id: String) -> void:
	pending_developer_delete_character_ids.clear()
	developer_tools_overlay.show_management_status("角色已永久删除。")
	network.request_developer_characters(0, 20)
	if selected_character_id == character_id:
		world.clear_selection()

func _on_developer_characters_deleted(character_ids: Array) -> void:
	var deleted_count := character_ids.size()
	pending_developer_delete_character_ids.clear()
	developer_tools_overlay.remove_managed_characters(character_ids)
	developer_tools_overlay.show_management_status("已永久删除 %d 名角色。" % deleted_count)
	network.request_developer_characters(0, 20)
	if character_ids.has(selected_character_id):
		world.clear_selection()

func _discover_developer_character_facet(character_id: String, facet_key: String) -> void:
	network.discover_developer_character_facet(character_id, facet_key)

func _on_developer_character_facet_discovered(response: Dictionary) -> void:
	var knowledge: Dictionary = response.get("knowledge", {})
	var facts: Array = knowledge.get("observedFacts", [])
	var events: Array = response.get("events", [])
	var skeleton_lines: Array[String] = []
	for event_value in events:
		if not event_value is Dictionary:
			continue
		var skeleton: Dictionary = event_value.get("skeleton", {})
		var place: Dictionary = skeleton.get("place", {})
		var object_value: Variant = skeleton.get("object")
		var basis_text := str(place.get("displayName", "未知地点"))
		if object_value is Dictionary:
			basis_text += " / %s" % str(object_value.get("displayName", "未知物件"))
		skeleton_lines.append("%s / %s" % [basis_text, str(skeleton.get("actionRootKey", "未知动作"))])
	developer_tools_overlay.show_management_status(
		"已经了解到 %d 条人物经历：\n%s\n冻结骨架：\n%s" % [
			facts.size(), "\n".join(facts), "\n".join(skeleton_lines),
		]
	)
	if str(knowledge.get("targetCharacterId", "")) == selected_character_id:
		_request_selected_observation(true)

func _on_model_settings_received(response: Dictionary) -> void:
	settings_overlay.set_api_settings(response)

func _on_model_configuration_saved(response: Dictionary) -> void:
	settings_overlay.set_api_settings(response)
	settings_overlay.api_configuration_panel.show_status("配置已保存，并同时用于角色回复与行动理解。")

func _on_model_catalog_received(response: Dictionary) -> void:
	settings_overlay.set_api_catalog(response)

func _on_model_connection_tested(response: Dictionary) -> void:
	settings_overlay.set_api_connection_result(response)

func _refresh_life_list() -> void:
	if network and not network.access_token.is_empty():
		settings_overlay.set_saves_loading()
		network.request_lives(false)

func _on_life_list_received(lives: Array) -> void:
	available_lives = lives.duplicate(true)
	if selected_settings_life_id.is_empty() and not available_lives.is_empty():
		selected_settings_life_id = str(available_lives[0].get("id", ""))
	settings_overlay.set_lives(available_lives, selected_settings_life_id)

func _on_character_catalogs_received(catalogs: Dictionary) -> void:
	character_catalogs = catalogs.duplicate(true)
	settings_overlay.set_catalogs(character_catalogs)

func _create_life(request: Dictionary) -> void:
	if not network or network.access_token.is_empty():
		life_creation_panel.show_error("尚未取得玩家会话")
		return
	life_creation_panel.set_busy(true)
	network.create_life(request)

func _on_life_created(response: Dictionary) -> void:
	if not pending_developer_character_generation.is_empty():
		_cancel_developer_character_placement()
	var life: Dictionary = response.get("life", {})
	var created_life_id := str(life.get("id", ""))
	if created_life_id.is_empty():
		life_creation_panel.show_error("创建回执缺少人生 ID")
		return
	life_creation_panel.show_success("创建成功，正在载入")
	selected_settings_life_id = created_life_id
	current_snapshot = {}
	object_panel.visible = false
	world.set_snapshot({})
	network.request_lives(false)
	network.connect_life(created_life_id)
	_close_settings()

func _load_selected_life(life_id: String = "") -> void:
	if not pending_developer_character_generation.is_empty():
		if developer_character_generation_in_flight:
			_show_notice("角色生成完成前不能切换人生存档。")
			return
		_cancel_developer_character_placement()
	if not life_id.is_empty():
		selected_settings_life_id = life_id
	if selected_settings_life_id.is_empty() or not network:
		return
	settings_overlay.load_button.disabled = true
	_close_settings()
	if selected_settings_life_id == network.life_id:
		world_status_panel.tooltip_text = "当前人生存档已载入"
		return
	current_snapshot = {}
	object_panel.visible = false
	world.set_snapshot({})
	network.connect_life(selected_settings_life_id)

func _update_settings_current_life() -> void:
	if not settings_overlay:
		return
	var current_name := "尚未载入"
	var current_life_id := network.life_id if network else ""
	for life_value in available_lives:
		if life_value is Dictionary and str(life_value.get("id", "")) == current_life_id:
			current_name = str(life_value.get("name", "未命名人生"))
			break
	if not current_snapshot.is_empty():
		current_name = str(current_snapshot.get("life", {}).get("life", {}).get("name", current_name))
	settings_overlay.set_current_life_name(current_name)

func _update_hud() -> void:
	var runtime: Dictionary = current_snapshot.get("runtime", {})
	var clock: Dictionary = runtime.get("clock", {})
	world_status_panel.tooltip_text = "世界已连接" if bool(runtime.get("connected", false)) else "世界未连接"
	var lighting_value: Dictionary = current_snapshot.get("lighting", {})
	clock_label.text = _format_world_clock(clock, lighting_value)
	var phase_key := str(lighting_value.get("phase", ""))
	var phase_names := {"dawn": "黎明", "day": "白天", "dusk": "黄昏", "night": "夜晚"}
	var phase_icons := {"dawn": SUNRISE_ICON, "day": SUN_ICON, "dusk": SUNSET_ICON, "night": MOON_ICON}
	phase_icon.texture = phase_icons.get(phase_key, MOON_ICON)
	phase_icon.tooltip_text = phase_names.get(phase_key, "昼夜状态未知")
	var selected_scale := float(clock.get("selectedTimeScale", 1.0))
	if not is_zero_approx(selected_scale):
		last_nonzero_time_scale = selected_scale
	time_control.set_current_scale(selected_scale)
	var lines: Array[String] = []
	for message_value in current_snapshot.get("conversation", {}).get("messages", []).slice(-10):
		if not message_value is Dictionary:
			continue
		var prefix: String = {"player": "用户", "character": "角色", "world": "世界", "action": "执行"}.get(str(message_value.get("type", "")), "消息")
		lines.append("[color=#dfe8db][%s][/color] [color=#f8f7f1]%s[/color]" % [prefix, str(message_value.get("content", ""))])
	messages_label.text = "\n".join(lines)
	if not selected_object_key.is_empty():
		object_title.text = _object_display_name(selected_object_key)
		selection_details.text = _object_details(selected_object_key)
	elif not selected_character_id.is_empty():
		_refresh_character_detail_panel()
	_update_selection_actions(not selected_character_id.is_empty())
	_update_action_status_row()

func _on_ground_clicked(position_meters: Vector2, append_waypoint: bool) -> void:
	_release_text_input_focus()
	if current_snapshot.is_empty():
		return
	if append_waypoint:
		pending_waypoints.append(position_meters)
		world.set_waypoint_preview(pending_waypoints)
		return
	var waypoints: Array = []
	for point in pending_waypoints:
		waypoints.append({"xMeters": point.x, "yMeters": point.y})
	pending_waypoints.clear()
	world.set_waypoint_preview([])
	var actor_id := _player_character_id()
	if actor_id.is_empty():
		_show_error("PLAYER_MISSING", "快照中没有玩家控制人物")
		return
	world.set_move_target_preview(position_meters)
	world_status_panel.tooltip_text = "正在规划路线…"
	var request := {
		"actorId": actor_id,
		"effort": "normal",
		"target": {"xMeters": position_meters.x, "yMeters": position_meters.y},
		"waypoints": waypoints,
	}
	if not pending_object_move_key.is_empty():
		request["objectKey"] = pending_object_move_key
		pending_object_move_key = ""
		network.send_command(PlayerProtocol.command("move_object", {"request": request}))
		return
	# 随身物品按总负重影响速度并随角色移动；普通右键始终只发人物移动命令。
	request["mode"] = movement_mode
	network.send_command(PlayerProtocol.command("move", {"request": request}))

func _on_object_clicked(key: String) -> void:
	_release_text_input_focus()
	if not pending_object_move_key.is_empty() and pending_object_move_key != key:
		pending_object_move_key = ""
	selected_object_key = key
	selected_character_id = ""
	selected_observation = {}
	selected_world_history = {}
	pending_inspection_command_id = ""
	pending_world_history_command_id = ""
	pending_inspection_signature = ""
	last_inspection_signature = ""
	object_title.text = _object_display_name(key)
	selection_details.text = _object_details(key)
	object_panel.visible = true
	character_detail_panel.visible = false
	_update_selection_actions(false)
	_request_selected_observation(true)

func _on_character_clicked(character_id: String) -> void:
	_release_text_input_focus()
	pending_object_move_key = ""
	selected_character_id = character_id
	selected_object_key = ""
	selected_observation = {}
	selected_world_history = {}
	pending_inspection_command_id = ""
	pending_world_history_command_id = ""
	pending_inspection_signature = ""
	last_inspection_signature = ""
	object_panel.visible = false
	_refresh_character_detail_panel()
	_update_selection_actions(true)
	_request_selected_observation(true)

func _open_character_item(key: String) -> void:
	if world:
		# 正式物品栏可以打开被视觉遮挡的本人已知物品，但不把它伪装成地图视觉选择。
		world.clear_selection()
	_on_object_clicked(key)

func _on_selection_changed(object_keys: Array[String], character_ids: Array[String]) -> void:
	var total := object_keys.size() + character_ids.size()
	if total == 0:
		selected_object_key = ""
		selected_character_id = ""
		selected_observation = {}
		selected_world_history = {}
		pending_inspection_command_id = ""
		pending_world_history_command_id = ""
		pending_object_move_key = ""
		object_panel.visible = false
		character_detail_panel.visible = false
		_set_conversation_expanded(false)
		_update_action_status_row()
		return
	if total == 1:
		if not character_ids.is_empty():
			_on_character_clicked(character_ids[0])
		else:
			_on_object_clicked(object_keys[0])
		return
	selected_object_key = ""
	selected_character_id = ""
	selected_observation = {}
	selected_world_history = {}
	pending_inspection_command_id = ""
	pending_world_history_command_id = ""
	object_title.text = "已选中 %d 项" % total
	var names: Array[String] = []
	for character_id in character_ids:
		names.append(_character_display_name(character_id))
	for object_key in object_keys:
		names.append(_object_display_name(object_key))
	selection_details.text = _bbcode_escape("、".join(names.slice(0, 8)) + ("…" if names.size() > 8 else ""))
	object_panel.visible = true
	character_detail_panel.visible = false
	for action_value in action_buttons:
		var button: Button = action_buttons[action_value]
		button.visible = false
	_update_action_status_row()

func _choose_character_avatar() -> void:
	if selected_character_id.is_empty():
		return
	avatar_file_dialog.popup_centered_ratio(0.72)

func _avatar_path(character_id: String) -> String:
	return "user://character_avatars/%s.png" % character_id

func _default_character_avatar(character_id: String) -> Texture2D:
	if default_character_avatars.has(character_id):
		return default_character_avatars[character_id]
	var is_player := character_id == _player_character_id()
	var fill := Color("d68b5b") if is_player else Color("70aaa5")
	var image := Image.create(128, 128, false, Image.FORMAT_RGBA8)
	image.fill(Color.TRANSPARENT)
	var center := Vector2(63.5, 63.5)
	for y in range(128):
		for x in range(128):
			var distance := Vector2(x, y).distance_to(center)
			if distance <= 62.5:
				image.set_pixel(x, y, Color("f4eee0") if distance >= 58.5 else fill)
	var texture := ImageTexture.create_from_image(image)
	default_character_avatars[character_id] = texture
	return texture

func _load_character_avatars() -> void:
	for character_value in current_snapshot.get("life", {}).get("characters", []):
		if not character_value is Dictionary:
			continue
		var character_id := str(character_value.get("identity", {}).get("id", ""))
		var path := _avatar_path(character_id)
		if not character_id.is_empty() and FileAccess.file_exists(path):
			var image := Image.load_from_file(path)
			if image and not image.is_empty():
				world.set_character_avatar(character_id, ImageTexture.create_from_image(image))

func _on_avatar_file_selected(path: String) -> void:
	if selected_character_id.is_empty():
		return
	var source := Image.load_from_file(path)
	if not source or source.is_empty():
		_show_error("AVATAR_LOAD_FAILED", "无法读取这张头像图片")
		return
	var edge := mini(source.get_width(), source.get_height())
	var square := source.get_region(Rect2i(
		(source.get_width() - edge) / 2,
		(source.get_height() - edge) / 2,
		edge,
		edge,
	))
	square.resize(128, 128, Image.INTERPOLATE_LANCZOS)
	var center := Vector2(63.5, 63.5)
	for y in range(128):
		for x in range(128):
			var distance := Vector2(x, y).distance_to(center)
			if distance > 62.5:
				var pixel := square.get_pixel(x, y)
				pixel.a *= clampf(63.5 - distance, 0.0, 1.0)
				square.set_pixel(x, y, pixel)
	var directory := ProjectSettings.globalize_path("user://character_avatars")
	var directory_error := DirAccess.make_dir_recursive_absolute(directory)
	if directory_error != OK:
		_show_error("AVATAR_SAVE_FAILED", "无法创建本机头像目录")
		return
	var save_error := square.save_png(_avatar_path(selected_character_id))
	if save_error != OK:
		_show_error("AVATAR_SAVE_FAILED", "无法保存本机头像：%s" % error_string(save_error))
		return
	var texture := ImageTexture.create_from_image(square)
	world.set_character_avatar(selected_character_id, texture)
	if character_detail_panel:
		character_detail_panel.set_avatar(texture, true)

func _reset_character_avatar() -> void:
	if selected_character_id.is_empty():
		return
	var path := _avatar_path(selected_character_id)
	if FileAccess.file_exists(path):
		DirAccess.remove_absolute(ProjectSettings.globalize_path(path))
	world.clear_character_avatar(selected_character_id)
	if character_detail_panel:
		character_detail_panel.set_avatar(_default_character_avatar(selected_character_id), false)

func _object_action(action: String) -> void:
	if selected_object_key.is_empty():
		return
	if action == "search_world_history":
		_request_world_history({"kind": "object", "objectKey": selected_object_key})
		return
	if action == "move_object_to":
		pending_object_move_key = selected_object_key
		pending_waypoints.clear()
		world.set_waypoint_preview([])
		_show_notice("已选择拖动物件；请右键指定物件要到达的位置。", NOTICE_SECONDS)
		return
	if action == "equip_item" or action == "stow_item":
		_show_relation_action_menu(action)
		return
	_send_object_action(action)

func _request_world_history(target: Dictionary) -> void:
	if network == null or current_snapshot.is_empty():
		return
	var command := PlayerProtocol.command("search_world_history", {"target": target})
	pending_world_history_command_id = str(command.get("commandId", ""))
	network.send_command(command)

func _request_character_history(character_id: String) -> void:
	if character_id.is_empty():
		return
	_request_world_history({"kind": "character", "characterId": character_id})

func _request_place_history() -> void:
	var room_id := str(current_snapshot.get("life", {}).get("room", {}).get("id", ""))
	if room_id.is_empty():
		_show_notice("当前地点还没有完成载入。")
		return
	_request_world_history({"kind": "place", "roomId": room_id})

func _send_object_action(action: String, extras: Dictionary = {}) -> void:
	var request := {"actorId": _player_character_id(), "actionKey": action, "objectKey": selected_object_key}
	request.merge(extras, true)
	network.send_command(PlayerProtocol.command("object_action", {"request": request}))

func _slot_display_name(slot_key: String) -> String:
	return str({
		"left_hand": "左手", "right_hand": "右手", "both_hands": "双手",
		"left_ring_finger": "左手无名指", "right_ring_finger": "右手无名指",
		"torso": "上身", "legs": "腿部", "back": "背部",
		"left_pocket": "左侧口袋", "right_pocket": "右侧口袋",
		"main_compartment": "主仓", "drawer": "抽屉",
	}.get(slot_key, slot_key))

func _show_relation_action_menu(action: String) -> void:
	pending_relation_action = action
	relation_action_targets.clear()
	relation_action_menu.clear()
	var selected_state := _runtime_object_state(selected_object_key)
	if action == "equip_item":
		for slot_value in selected_state.get("wearableSlotKeys", []):
			var slot_key := str(slot_value)
			relation_action_targets.append({"targetSlotKey": slot_key})
			relation_action_menu.add_item(_slot_display_name(slot_key), relation_action_targets.size() - 1)
	else:
		var player_id := _player_character_id()
		for container_value in current_snapshot.get("runtime", {}).get("objectStates", []):
			if not container_value is Dictionary or str(container_value.get("objectKey", "")) == selected_object_key:
				continue
			var carrier_id := _relation_id(container_value.get("carrierCharacterId", null))
			if not carrier_id.is_empty() and carrier_id != player_id:
				continue
			for slot_value in container_value.get("containerSlots", []):
				if not slot_value is Dictionary:
					continue
				var container_key := str(container_value.get("objectKey", ""))
				var slot_key := str(slot_value.get("key", ""))
				relation_action_targets.append({"targetContainerObjectKey": container_key, "targetSlotKey": slot_key})
				relation_action_menu.add_item("%s / %s" % [_object_display_name(container_key), _slot_display_name(slot_key)], relation_action_targets.size() - 1)
	if relation_action_targets.is_empty():
		_show_error("NO_RELATION_TARGET", "没有可用的目标槽位")
		return
	if relation_action_targets.size() == 1:
		_on_relation_action_selected(0)
		return
	relation_action_menu.popup_centered(Vector2i(300, mini(420, 44 * relation_action_targets.size() + 16)))

func _on_relation_action_selected(id: int) -> void:
	if id < 0 or id >= relation_action_targets.size() or pending_relation_action.is_empty():
		return
	var action := pending_relation_action
	var target := relation_action_targets[id].duplicate(true)
	pending_relation_action = ""
	relation_action_menu.hide()
	_send_object_action(action, target)

func _submit_speech() -> void:
	if not pending_conversation_command_id.is_empty():
		network.send_command(PlayerProtocol.command("conversation_cancel", {"turnIdempotencyKey": pending_conversation_command_id}))
		return
	var content := input_line.text.strip_edges()
	if content.is_empty():
		return
	_set_conversation_expanded(true)
	var actor_id := _player_character_id()
	var command := PlayerProtocol.command("conversation_submit", {"request": {
		"entryType": "map_speech",
		"actorId": actor_id,
		"content": content,
		"volume": "normal",
		"targetCharacterId": null,
	}})
	pending_conversation_command_id = str(command.get("commandId", ""))
	send_button.icon = SQUARE_ICON
	send_button.tooltip_text = "停止生成"
	world.show_local_speech(actor_id, content)
	network.send_command(command)
	input_line.clear()

func _set_time_scale(value: float) -> void:
	if current_snapshot.is_empty():
		return
	if not is_zero_approx(value):
		last_nonzero_time_scale = value
	# 先给出本地操作反馈；随后仍以服务端 state_update 的正式倍率校正。
	time_control.set_current_scale(value)
	network.send_command(PlayerProtocol.command("set_time_scale", {"selectedTimeScale": value}))

func _toggle_time_pause() -> void:
	var scale := float(current_snapshot.get("runtime", {}).get("clock", {}).get("selectedTimeScale", 1.0))
	if not is_zero_approx(scale):
		last_nonzero_time_scale = scale
	_set_time_scale(last_nonzero_time_scale if is_zero_approx(scale) else 0.0)

func _on_time_control_expanded(value: bool) -> void:
	if not world_status_panel:
		return
	var time_width := time_control.get_width_for_state(value)
	var right_offset := 12.0 + time_width + HUD_CONTROL_GAP + WORLD_STATUS_WIDTH
	var target_x := -right_offset
	if world_status_panel.is_inside_tree():
		target_x = get_viewport().get_visible_rect().size.x - right_offset
	var target := Vector2(target_x, 12.0)
	if not world_status_panel.is_inside_tree():
		world_status_panel.position = target
		return
	var tween := create_tween()
	tween.set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	tween.tween_property(world_status_panel, "position", target, 0.16)

func _on_status_changed(label: String) -> void:
	world_status_panel.tooltip_text = label

func _on_conversation_progress(event: Dictionary) -> void:
	_set_conversation_expanded(true)
	world_status_panel.tooltip_text = {"accepted": "已接收", "perceiving": "正在感知", "generating": "正在回应", "committing": "正在提交"}.get(str(event.get("phase", "")), "处理中")

func _on_conversation_preview(event: Dictionary) -> void:
	_set_conversation_expanded(true)
	world_status_panel.tooltip_text = "正在回应：%s" % str(event.get("content", "")).left(18)

func _on_command_completed(event: Dictionary) -> void:
	var response: Dictionary = event.get("response", {})
	var command_type := str(response.get("commandType", ""))
	var command_id := str(response.get("commandId", ""))
	if command_type == "inspect_target":
		if command_id != pending_inspection_command_id:
			return
		pending_inspection_command_id = ""
		last_inspection_signature = pending_inspection_signature
		var observation_value: Variant = response.get("observation", {})
		if observation_value is Dictionary:
			var target: Dictionary = observation_value.get("target", {})
			var matches_object := str(target.get("kind", "")) == "scene_object" and str(target.get("key", "")) == selected_object_key
			var matches_character := str(target.get("kind", "")) == "character" and str(target.get("characterId", "")) == selected_character_id
			if matches_object or matches_character:
				selected_observation = observation_value
				if matches_object:
					selection_details.text = _object_details(selected_object_key)
				if matches_character:
					_refresh_character_detail_panel()
		_request_selected_observation(false)
		return
	if command_type == "search_world_history":
		if command_id != pending_world_history_command_id:
			return
		pending_world_history_command_id = ""
		var history_value: Variant = response.get("history", {})
		if history_value is Dictionary:
			selected_world_history = history_value
			_show_world_history(history_value)
		return
	if command_type == "stop_character_actions" and command_id == pending_stop_command_id:
		pending_stop_command_id = ""
		action_status_button.disabled = false
		return
	if command_type == "recover_character" and command_id == pending_recovery_command_id:
		pending_recovery_command_id = ""
		position_recovery_available = false
		position_recovery_actor_id = ""
		_show_notice("已脱离卡点，并停止该角色原有行动。")
		_update_action_status_row()
		return
	if command_type in ["conversation_submit", "conversation_cancel"]:
		pending_conversation_command_id = ""
		send_button.icon = SEND_ICON
		send_button.tooltip_text = "发送"

func _on_request_failed(code: String, message: String) -> void:
	if world:
		world.clear_move_target_preview()
	if code in ["LIFE_CREATE_FAILED", "CHARACTER_CATALOGS_FAILED"] and life_creation_panel:
		life_creation_panel.show_error(message)
		settings_overlay.visible = true
		settings_overlay.show_creation()
	if code in ["LOCAL_SERVICE_UNAVAILABLE", "LOCAL_SESSION_UNAVAILABLE", "LOCAL_RUNTIME_NOT_FOUND", "LOCAL_RUNTIME_START_FAILED", "LOCAL_RUNTIME_START_TIMEOUT", "LIFE_LIST_FAILED"] and settings_overlay:
		settings_overlay.set_saves_error(message)
	if code in ["MODEL_SETTINGS_FAILED", "MODEL_CONFIGURATION_FAILED", "MODEL_CATALOG_FAILED", "MODEL_CONNECTION_FAILED"] and settings_overlay:
		settings_overlay.set_api_error(message)
	if code == "DEVELOPER_TIME_FAILED" and developer_tools_overlay:
		developer_tools_overlay.set_busy(false)
		developer_tools_overlay.show_status(message, true)
	if code == "NAVIGATION_DEBUG_FAILED" and developer_tools_overlay:
		debug_layers["navigation"] = false
		world.set_debug_layer("navigation", false)
		developer_tools_overlay.set_debug_layers(debug_layers)
		developer_tools_overlay.show_status(message, true)
	if code.begins_with("DEVELOPER_CHARACTER_") and developer_tools_overlay:
		developer_tools_overlay.show_management_status(message, true)
	if developer_character_generation_in_flight and code in ["DEVELOPER_CHARACTER_GENERATION_FAILED", "PROTOCOL_MISMATCH", "INVALID_RESPONSE", "HTTP_START_FAILED", "NOT_CONNECTED", "SESSION_REQUIRED"]:
		developer_character_generation_in_flight = false
		world.begin_developer_character_placement()
		world_status_panel.tooltip_text = "请重新选择角色放置位置"
	if code == "CHARACTER_POSITION_BLOCKED":
		position_recovery_available = true
		position_recovery_actor_id = _player_character_id()
		_update_action_status_row()
	_show_error(code, message)

func _on_command_failed(command_id: String) -> void:
	if command_id == pending_stop_command_id:
		pending_stop_command_id = ""
		action_status_button.disabled = false
	if command_id == pending_recovery_command_id:
		pending_recovery_command_id = ""
		position_recovery_button.disabled = false
	if command_id != pending_inspection_command_id:
		return
	pending_inspection_command_id = ""
	last_inspection_signature = pending_inspection_signature

func _show_error(code: String, message: String) -> void:
	_show_notice(message, ERROR_NOTICE_SECONDS)
	error_panel.tooltip_text = code
	world_status_panel.tooltip_text = "发生错误"

func _show_notice(message: String, duration_seconds: float = NOTICE_SECONDS) -> void:
	if message.strip_edges().is_empty():
		return
	error_panel.visible = true
	error_label.text = message
	if notice_timer:
		notice_timer.wait_time = duration_seconds
		if notice_timer.is_inside_tree():
			notice_timer.start()

func _player_character_id() -> String:
	for value in current_snapshot.get("life", {}).get("characters", []):
		if value is Dictionary and str(value.get("control", {}).get("controlMode", "")) == "player_direct":
			return str(value.get("identity", {}).get("id", ""))
	return ""

func _player_spatial() -> Dictionary:
	var actor_id := _player_character_id()
	for value in current_snapshot.get("runtime", {}).get("spatialStates", []):
		if value is Dictionary and str(value.get("characterId", "")) == actor_id:
			return value
	return {}

func _object_display_name(key: String) -> String:
	for value in current_snapshot.get("life", {}).get("scene", {}).get("objects", []):
		if value is Dictionary and str(value.get("key", "")) == key:
			return str(value.get("displayName", key))
	return key

func _runtime_object_state(key: String) -> Dictionary:
	for state_value in current_snapshot.get("runtime", {}).get("objectStates", []):
		if state_value is Dictionary and str(state_value.get("objectKey", "")) == key:
			return state_value
	return {}

func _inventory_location_text(state: Dictionary) -> String:
	var projection: Dictionary = state.get("locationProjection", {})
	if str(projection.get("kind", "")) != "in_entity":
		return "地面"
	var slot_name := _slot_display_name(str(projection.get("slotKey", "")))
	if projection.has("parentCharacterId"):
		var relation := str(projection.get("relation", ""))
		if relation == "held":
			return "手持 / %s" % slot_name
		if relation == "equipped":
			return "穿戴 / %s" % slot_name
		return "角色容纳 / %s" % slot_name
	return "%s / %s" % [_object_display_name(str(projection.get("parentObjectKey", ""))), slot_name]

func _exposure_display_name(exposure: String) -> String:
	return str({"exposed": "直接暴露", "partially_exposed": "部分遮挡", "concealed": "完全遮挡"}.get(exposure, "未知可见状态"))

func _relation_id(value: Variant) -> String:
	return "" if value == null else str(value)

func _inspection_signature() -> String:
	if selected_object_key.is_empty() and selected_character_id.is_empty():
		return ""
	var spatial := _player_spatial()
	if not selected_character_id.is_empty():
		var target_spatial: Dictionary = {}
		for state_value in current_snapshot.get("runtime", {}).get("spatialStates", []):
			if state_value is Dictionary and str(state_value.get("characterId", "")) == selected_character_id:
				target_spatial = state_value
				break
		return "character:%s|%.2f|%.2f|%.2f|%.2f" % [
			selected_character_id,
			snappedf(float(spatial.get("xMeters", 0.0)), 0.25),
			snappedf(float(spatial.get("yMeters", 0.0)), 0.25),
			snappedf(float(target_spatial.get("xMeters", 0.0)), 0.25),
			snappedf(float(target_spatial.get("yMeters", 0.0)), 0.25),
		]
	var object_state := _runtime_object_state(selected_object_key)
	return "%s|%.2f|%.2f|%.2f|%.2f|%d" % [
		selected_object_key,
		snappedf(float(spatial.get("xMeters", 0.0)), 0.25),
		snappedf(float(spatial.get("yMeters", 0.0)), 0.25),
		snappedf(float(object_state.get("position", {}).get("xMeters", 0.0)), 0.25),
		snappedf(float(object_state.get("position", {}).get("yMeters", 0.0)), 0.25),
		int(object_state.get("stateVersion", 0)),
	]

func _request_selected_observation(force: bool) -> void:
	if (selected_object_key.is_empty() and selected_character_id.is_empty()) or current_snapshot.is_empty() or not network:
		return
	var actor_id := _player_character_id()
	if actor_id.is_empty():
		return
	var signature := _inspection_signature()
	if not force and signature == last_inspection_signature:
		return
	if not pending_inspection_command_id.is_empty():
		return
	var target := _selection_target()
	if target.is_empty():
		return
	var command := PlayerProtocol.command("inspect_target", {"request": {
		"actorId": actor_id,
		"target": target,
	}})
	pending_inspection_command_id = str(command.get("commandId", ""))
	pending_inspection_signature = signature
	network.send_command(command)

func _observation_details(key: String) -> String:
	var target: Dictionary = selected_observation.get("target", {})
	if str(target.get("kind", "")) != "scene_object" or str(target.get("key", "")) != key:
		return "当前可见资料：正在读取…"
	var distance := float(selected_observation.get("distanceMeters", 0.0))
	if not bool(selected_observation.get("visible", false)):
		var reason_names := {
			"out_of_range": "超出视距",
			"wall_occluded": "被墙体遮挡",
			"below_detail_threshold": "目标太小，暂时无法辨认",
			"vision_unavailable": "角色当前无法使用视觉",
			"consciousness_unavailable": "角色当前意识不足",
			"concealed_by_world_relation": "被衣物或容器完全遮挡",
			"not_visible": "当前不可见",
		}
		var reasons: Array[String] = []
		for reason_value in selected_observation.get("reasonCodes", []):
			var reason := str(reason_value)
			if reason != "visible":
				reasons.append(str(reason_names.get(reason, reason)))
		return "当前看不清 · %.2fm%s" % [distance, " · %s" % "、".join(reasons) if not reasons.is_empty() else ""]
	var tier_names := {"far": "远", "medium": "中", "near": "近", "intimate": "极近"}
	var tier_name := str(tier_names.get(str(selected_observation.get("tier", "")), "未知"))
	var lines: Array[String] = ["当前可见 · %s · %.2fm" % [tier_name, distance]]
	var description: Dictionary = selected_observation.get("description", {})
	var placement: Dictionary = description.get("placement", {})
	var structured_lines: Array = description.get("lines", [])
	if not structured_lines.is_empty():
		for line_value in structured_lines:
			if not line_value is Dictionary:
				continue
			var intrinsic_text := _bbcode_escape(str(line_value.get("text", "")))
			if str(line_value.get("kind", "")) == "presence" and not placement.is_empty():
				lines.append("[color=%s]%s[/color]%s%s" % [
					LOCATION_TEXT_COLOR,
					_bbcode_escape(str(placement.get("text", ""))),
					_bbcode_escape(str(placement.get("connector", ""))),
					intrinsic_text,
				])
			else:
				lines.append(intrinsic_text)
	else:
		# 协议升级期间只读旧服务端的派生纯文本；新服务端始终提供 description。
		for fact_value in selected_observation.get("facts", []):
			lines.append(_bbcode_escape(str(fact_value)))
	return "\n".join(lines)

func _bbcode_escape(value: String) -> String:
	return value.replace("[", "[lb]")

func _active_object_action_details(key: String) -> String:
	var labels := {
		"face_to": "正在转向",
		"pick_up": "正在拿起",
		"put_down": "正在放下",
		"move_object_to": "正在拖动",
		"open_entity": "正在打开",
		"close_entity": "正在关闭",
		"search_container": "正在搜索",
		"manipulate_mechanism": "正在操作",
		"equip_item": "正在穿戴",
		"unequip_item": "正在卸下",
		"stow_item": "正在收纳",
		"take_out_item": "正在取出",
	}
	for action_value in current_snapshot.get("runtime", {}).get("actions", []):
		if not action_value is Dictionary:
			continue
		var input_value: Dictionary = action_value.get("input", {})
		var target_key := str(input_value.get("objectKey", input_value.get("targetObjectKey", "")))
		if target_key != key:
			continue
		var action_key := str(action_value.get("actionKey", ""))
		var label := str(labels.get(action_key, "行动进行中"))
		return "%s · %d%%" % [label, int(round(float(action_value.get("progress", 0.0)) * 100.0))]
	return ""

func _character_display_name(character_id: String) -> String:
	for value in current_snapshot.get("life", {}).get("characters", []):
		if value is Dictionary and str(value.get("identity", {}).get("id", "")) == character_id:
			return str(value.get("identity", {}).get("name", "角色"))
	return "角色"

func _build_character_appearance_dialog() -> void:
	appearance_dialog = AcceptDialog.new()
	appearance_dialog.title = "角色可观察外貌"
	appearance_dialog.ok_button_text = "保存正式资料"
	appearance_dialog.add_cancel_button("取消")
	appearance_dialog.min_size = Vector2i(720, 620)
	hud_root.add_child(appearance_dialog)
	var scroll := ScrollContainer.new()
	scroll.custom_minimum_size = Vector2(680, 520)
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	appearance_dialog.add_child(scroll)
	var content := VBoxContainer.new()
	content.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	content.add_theme_constant_override("separation", 7)
	scroll.add_child(content)
	var dialog_text_color := Color("#f3eee1")
	var dialog_muted_text_color := Color("#d8d1bd")
	var notice := Label.new()
	notice.text = "只写角色本身，不写当前位置；旧存档没有历史外貌时，请据实补录，系统不会自动编造。"
	notice.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	notice.add_theme_color_override("font_color", dialog_muted_text_color)
	content.add_child(notice)
	var dimensions := GridContainer.new()
	dimensions.columns = 6
	content.add_child(dimensions)
	for entry in [
		{"key": "length", "label": "长度（米）", "value": 0.48},
		{"key": "width", "label": "宽度（米）", "value": 0.28},
		{"key": "height", "label": "高度（米）", "value": 1.68},
	]:
		var label := Label.new()
		label.text = str(entry.label)
		label.add_theme_color_override("font_color", dialog_text_color)
		dimensions.add_child(label)
		var spin := SpinBox.new()
		spin.min_value = 0.01
		spin.max_value = 5.0
		spin.step = 0.01
		spin.value = float(entry.value)
		spin.allow_greater = false
		spin.allow_lesser = false
		dimensions.add_child(spin)
		appearance_fields[str(entry.key)] = spin
	for entry in [
		{"key": "silhouette", "label": "整体轮廓", "placeholder": "例如：肩线较窄、身形高挑的人"},
		{"key": "colors", "label": "主要颜色", "placeholder": "用逗号分隔，例如：深棕色，米白色"},
	]:
		var label := Label.new()
		label.text = str(entry.label)
		label.add_theme_color_override("font_color", dialog_text_color)
		content.add_child(label)
		var edit := LineEdit.new()
		edit.placeholder_text = str(entry.placeholder)
		content.add_child(edit)
		appearance_fields[str(entry.key)] = edit
	for tier in ["far", "medium", "near", "intimate"]:
		var label := Label.new()
		label.text = "%s层首次能辨认的具体事实" % {"far": "远", "medium": "中", "near": "近", "intimate": "极近"}.get(tier, tier)
		label.add_theme_color_override("font_color", dialog_text_color)
		content.add_child(label)
		var edit := TextEdit.new()
		edit.custom_minimum_size.y = 62
		edit.placeholder_text = "不能只写“清楚可见”，要写具体形状、颜色、纹理或痕迹"
		content.add_child(edit)
		appearance_fields[tier] = edit
	appearance_dialog.confirmed.connect(_save_character_appearance)

func _character_snapshot(character_id: String) -> Dictionary:
	for value in current_snapshot.get("life", {}).get("characters", []):
		if value is Dictionary and str(value.get("identity", {}).get("id", "")) == character_id:
			return value
	return {}

func _refresh_character_detail_panel() -> void:
	if not character_detail_panel or selected_character_id.is_empty():
		return
	var character := _character_snapshot(selected_character_id)
	if character.is_empty():
		character_detail_panel.visible = false
		return
	var configured_avatar := world.get_character_avatar(selected_character_id)
	var avatar: Texture2D = configured_avatar if configured_avatar else _default_character_avatar(selected_character_id)
	character_detail_panel.show_character(
		character,
		selected_observation,
		current_snapshot.get("runtime", {}),
		current_snapshot.get("life", {}).get("scene", {}),
		character_catalogs,
		avatar,
		configured_avatar != null,
		_hud_viewport_size().x,
	)

func _open_character_appearance_editor() -> void:
	if selected_character_id.is_empty():
		return
	var character := _character_snapshot(selected_character_id)
	var appearance: Dictionary = character.get("profile", {}).get("appearance", {})
	var bounds: Dictionary = appearance.get("visualBounds", {})
	(appearance_fields.get("length") as SpinBox).value = float(bounds.get("lengthMeters", 0.48))
	(appearance_fields.get("width") as SpinBox).value = float(bounds.get("widthMeters", 0.28))
	(appearance_fields.get("height") as SpinBox).value = float(bounds.get("heightMeters", 1.68))
	(appearance_fields.get("silhouette") as LineEdit).text = str(appearance.get("silhouette", ""))
	(appearance_fields.get("colors") as LineEdit).text = "，".join(Array(appearance.get("dominantColors", [])))
	var facts: Dictionary = appearance.get("factsByTier", {})
	for tier in ["far", "medium", "near", "intimate"]:
		(appearance_fields.get(tier) as TextEdit).text = "\n".join(Array(facts.get(tier, [])))
	appearance_dialog.popup_centered()

func _save_character_appearance() -> void:
	if selected_character_id.is_empty() or not network:
		return
	var silhouette := (appearance_fields.get("silhouette") as LineEdit).text.strip_edges()
	var colors: Array[String] = []
	for value in (appearance_fields.get("colors") as LineEdit).text.replace("，", ",").split(",", false):
		var color := str(value).strip_edges()
		if not color.is_empty():
			colors.append(color)
	var facts := {}
	for tier in ["far", "medium", "near", "intimate"]:
		var fact := (appearance_fields.get(tier) as TextEdit).text.strip_edges()
		if fact.is_empty():
			_show_error("APPEARANCE_REQUIRED", "远、中、近、极近四层都必须填写具体外貌资料")
			return
		facts[tier] = [fact]
	if silhouette.is_empty() or colors.is_empty():
		_show_error("APPEARANCE_REQUIRED", "请填写整体轮廓和至少一种主要颜色")
		return
	network.update_character_appearance(selected_character_id, {
		"visualBounds": {
			"lengthMeters": (appearance_fields.get("length") as SpinBox).value,
			"widthMeters": (appearance_fields.get("width") as SpinBox).value,
			"heightMeters": (appearance_fields.get("height") as SpinBox).value,
		},
		"silhouette": silhouette,
		"dominantColors": colors,
		"factsByTier": facts,
		"partiallyExposedFactsByTier": {"far": [], "medium": [], "near": [], "intimate": []},
	})

func _on_character_appearance_updated(profile: Dictionary) -> void:
	for value in current_snapshot.get("life", {}).get("characters", []):
		if value is Dictionary and str(value.get("identity", {}).get("id", "")) == str(profile.get("characterId", "")):
			value["profile"] = profile
			break
	appearance_dialog.hide()
	selected_observation = {}
	last_inspection_signature = ""
	_request_selected_observation(true)
	_show_notice("角色可观察外貌已保存")

func _character_details(character_id: String) -> String:
	for value in current_snapshot.get("life", {}).get("characters", []):
		if not value is Dictionary or str(value.get("identity", {}).get("id", "")) != character_id:
			continue
		var spatial: Dictionary = value.get("spatial", {})
		for state_value in current_snapshot.get("runtime", {}).get("spatialStates", []):
			if state_value is Dictionary and str(state_value.get("characterId", "")) == character_id:
				spatial = state_value
				break
		var senses: Dictionary = value.get("senses", {})
		var base := "%s · (%.2f, %.2f)m\n视野 %.0f° / %.1fm · 听觉 %.0f\n技能 %d 项 · 决策倾向 %d 项 · 伤病 %d 项" % [
			"玩家控制" if str(value.get("control", {}).get("controlMode", "")) == "player_direct" else "自主角色",
			float(spatial.get("xMeters", 0.0)), float(spatial.get("yMeters", 0.0)),
			float(senses.get("fieldOfViewDegrees", 0.0)), float(senses.get("maxVisionMeters", 0.0)), float(senses.get("hearingSensitivity", 0.0)),
			value.get("skills", []).size(), value.get("decisionTendencies", []).size(), value.get("bodyConditions", []).size(),
		]
		return "%s\n%s" % [base, _character_observation_details(character_id)]
	return ""

func _character_observation_details(character_id: String) -> String:
	var target: Dictionary = selected_observation.get("target", {})
	if str(target.get("kind", "")) != "character" or str(target.get("characterId", "")) != character_id:
		return "当前可见资料：正在读取…"
	var distance := float(selected_observation.get("distanceMeters", 0.0))
	if not bool(selected_observation.get("visible", false)):
		if selected_observation.get("reasonCodes", []).has("appearance_unregistered"):
			return "可观察外貌尚未登记；旧存档不会用通用描述冒充真实外貌"
		var reason_names := {
			"out_of_range": "超出视距",
			"wall_occluded": "被墙体遮挡",
			"below_detail_threshold": "目标视觉尺寸太小",
			"vision_unavailable": "角色当前无法使用视觉",
			"consciousness_unavailable": "角色当前意识不足",
			"not_visible": "当前不可见",
		}
		var reasons: Array[String] = []
		for reason_value in selected_observation.get("reasonCodes", []):
			reasons.append(str(reason_names.get(str(reason_value), str(reason_value))))
		return "当前看不清 · %.2fm%s" % [distance, " · %s" % "、".join(reasons) if not reasons.is_empty() else ""]
	var tier_names := {"far": "远", "medium": "中", "near": "近", "intimate": "极近"}
	var lines: Array[String] = ["当前可见 · %s · %.2fm" % [str(tier_names.get(str(selected_observation.get("tier", "")), "未知")), distance]]
	for line_value in selected_observation.get("description", {}).get("lines", []):
		if line_value is Dictionary:
			lines.append(_bbcode_escape(str(line_value.get("text", ""))))
	var related: Array = selected_observation.get("relatedObservations", [])
	if not related.is_empty():
		lines.append("可见随身物品：")
	for related_value in related:
		if not related_value is Dictionary:
			continue
		var related_tier := str(tier_names.get(str(related_value.get("tier", "")), "未知"))
		lines.append("%s · %s · %.2fm" % [
			_bbcode_escape(str(related_value.get("displayName", "物体"))),
			related_tier,
			float(related_value.get("distanceMeters", 0.0)),
		])
		for fact_value in related_value.get("facts", []):
			lines.append(_bbcode_escape(str(fact_value)))
	return "\n".join(lines)

func _object_details(key: String) -> String:
	for value in current_snapshot.get("life", {}).get("scene", {}).get("objects", []):
		if value is Dictionary and str(value.get("key", "")) == key:
			var runtime_state := _runtime_object_state(key)
			var position: Dictionary = runtime_state.get("position", value.get("position", {}))
			var lines: Array[String] = [
				"%s · (%.2f, %.2f)m · 导航：%s" % [str(value.get("kind", "物件")), float(position.get("xMeters", 0.0)), float(position.get("yMeters", 0.0)), str(value.get("navigationEffect", "无"))],
			]
			var mass_value = runtime_state.get("massKilograms", null)
			var grip_names := {"one_hand": "单手", "two_hands": "双手", "not_movable": "不可移动"}
			var grip_mode := str(runtime_state.get("gripMode", ""))
			if mass_value != null or not grip_mode.is_empty():
				lines.append("质量：%s · 抓握：%s" % [
					"%.2fkg" % float(mass_value) if mass_value != null else "未登记",
					str(grip_names.get(grip_mode, "未登记")),
				])
			var holder_id := _relation_id(runtime_state.get("carrierCharacterId", null))
			if not holder_id.is_empty():
				lines.append("%s · %s · 与角色极近" % [
					_inventory_location_text(runtime_state),
					_exposure_display_name(str(runtime_state.get("observationExposure", "exposed"))),
				] if holder_id == _player_character_id() else "由%s随身携带 · %s" % [
					_character_display_name(holder_id), _inventory_location_text(runtime_state),
				])
			lines.append(_observation_details(key))
			var action_details := _active_object_action_details(key)
			if not action_details.is_empty():
				lines.append(action_details)
			return "\n".join(lines)
	return ""

func _selection_target() -> Dictionary:
	if not selected_object_key.is_empty():
		return {"kind": "scene_object", "key": selected_object_key}
	if not selected_character_id.is_empty():
		return {"kind": "character", "characterId": selected_character_id}
	return {}

func _update_selection_actions(character_selected: bool) -> void:
	var selected_object: Dictionary = {}
	for value in current_snapshot.get("life", {}).get("scene", {}).get("objects", []):
		if value is Dictionary and str(value.get("key", "")) == selected_object_key:
			selected_object = value
			break
	var supported: Array = selected_object.get("supportedActionKeys", [])
	var runtime_record: Dictionary = {}
	for state_value in current_snapshot.get("runtime", {}).get("objectStates", []):
		if state_value is Dictionary and str(state_value.get("objectKey", "")) == selected_object_key:
			runtime_record = state_value
			break
	var runtime_state: Dictionary = runtime_record.get("state", {})
	var is_open := bool(runtime_state.get("isOpen", false))
	var holder_id := _relation_id(runtime_record.get("carrierCharacterId", null))
	var moving_by := _relation_id(runtime_state.get("movingByCharacterId", null))
	var player_id := _player_character_id()
	for action in ["search_world_history", "open_entity", "close_entity", "pick_up", "put_down", "equip_item", "unequip_item", "stow_item", "take_out_item", "move_object_to", "search_container", "manipulate_mechanism"]:
		var button: Button = action_buttons.get(action)
		var available: bool = not character_selected and not selected_object_key.is_empty() and (action == "search_world_history" or supported.has(action))
		if action == "open_entity":
			available = available and not is_open
		elif action == "close_entity":
			available = available and is_open
		elif action == "search_container":
			# 未满足迁移条件的旧人生仍保留“一次搜索并打开”的旧协议。
			available = available and (not supported.has("open_entity") or is_open)
		elif action == "pick_up":
			available = available and holder_id.is_empty() and moving_by.is_empty()
		elif action == "put_down":
			available = available and holder_id == player_id
		elif action == "move_object_to":
			available = available and holder_id.is_empty() and moving_by.is_empty()
		button.visible = available

func _active_actions_for_character(character_id: String) -> Array[Dictionary]:
	var result: Array[Dictionary] = []
	for action_value in current_snapshot.get("runtime", {}).get("actions", []):
		if action_value is Dictionary \
				and str(action_value.get("actorId", "")) == character_id \
				and str(action_value.get("status", "")) in ["planned", "running"]:
			result.append(action_value)
	return result

func _action_status_name(action_key: String) -> String:
	return str({
		"walk_to": "正在移动", "run_to": "正在跑动", "speak": "正在说话", "look_at": "正在观察",
		"face_to": "正在转向", "pick_up": "正在拿起", "put_down": "正在放下",
		"move_object_to": "正在拖动物件", "open_entity": "正在打开", "close_entity": "正在关闭",
		"search_container": "正在搜索", "manipulate_mechanism": "正在操作", "wait_for": "正在等待",
		"equip_item": "正在穿戴", "unequip_item": "正在卸下", "stow_item": "正在收纳", "take_out_item": "正在取出",
	}.get(action_key, "正在行动"))

func _update_action_status_row() -> void:
	if not action_status_row:
		return
	var actions: Array[Dictionary] = []
	if not selected_character_id.is_empty():
		actions = _active_actions_for_character(selected_character_id)
	action_status_button.visible = not actions.is_empty()
	action_status_button.disabled = not pending_stop_command_id.is_empty()
	position_recovery_button.visible = position_recovery_available
	position_recovery_button.disabled = not pending_recovery_command_id.is_empty()
	var parts: Array[String] = []
	if not actions.is_empty():
		var first_action: Dictionary = actions[0]
		var action_text := _action_status_name(str(first_action.get("actionKey", "")))
		if actions.size() > 1:
			action_text += "等 %d 项行动" % actions.size()
		parts.append("%s · %s" % [_character_display_name(selected_character_id), action_text])
		action_status_button.tooltip_text = "%s；悬浮后点击停止该角色的全部当前行动" % "；".join(parts)
	if position_recovery_available:
		parts.append("%s站位需要修复" % _character_display_name(position_recovery_actor_id))
	action_status_label.text = " · ".join(parts)
	var was_visible := action_status_row.visible
	action_status_row.visible = not parts.is_empty()
	if was_visible != action_status_row.visible:
		_apply_conversation_panel_bounds()

func _stop_selected_character_actions() -> void:
	if selected_character_id.is_empty() or _active_actions_for_character(selected_character_id).is_empty():
		_show_error("NO_RUNNING_ACTION", "当前角色没有可停止的行动")
		return
	var command := PlayerProtocol.command("stop_character_actions", {"actorId": selected_character_id})
	pending_stop_command_id = str(command.get("commandId", ""))
	action_status_button.disabled = true
	network.send_command(command)

func _recover_blocked_character() -> void:
	if not position_recovery_available or position_recovery_actor_id.is_empty():
		return
	var command := PlayerProtocol.command("recover_character", {"actorId": position_recovery_actor_id})
	pending_recovery_command_id = str(command.get("commandId", ""))
	position_recovery_button.disabled = true
	network.send_command(command)

func _toggle_movement_mode() -> void:
	movement_mode = "run" if movement_mode == "walk" else "walk"
	movement_mode_button.icon = RABBIT_ICON if movement_mode == "run" else FOOTPRINTS_ICON
	movement_mode_button.tooltip_text = "当前跑步；点击切换步行" if movement_mode == "run" else "当前步行；点击切换跑步"

func _format_world_clock(clock: Dictionary, lighting_value: Dictionary) -> String:
	var world_time := str(clock.get("worldTime", ""))
	if not world_time.is_empty():
		var unix_seconds := Time.get_unix_time_from_datetime_string(world_time)
		if unix_seconds > 0.0:
			var offset_seconds := int(lighting_value.get("solarTimeZoneOffsetMinutes", 0)) * 60
			var day_seconds := posmod(int(floor(unix_seconds)) + offset_seconds, 24 * 60 * 60)
			var hours := day_seconds / 3600
			var minutes := (day_seconds % 3600) / 60
			var seconds := day_seconds % 60
			return "%02d:%02d:%02d" % [hours, minutes, seconds]
	var fallback_minutes := int(lighting_value.get("timeOfDayMinutes", -1))
	return "%02d:%02d:00" % [fallback_minutes / 60, fallback_minutes % 60] if fallback_minutes >= 0 else "--:--:--"

func _world_time_of_day_minutes(clock: Dictionary) -> int:
	var world_time := str(clock.get("worldTime", ""))
	if world_time.is_empty():
		return int(current_snapshot.get("lighting", {}).get("timeOfDayMinutes", 0))
	var unix_seconds := Time.get_unix_time_from_datetime_string(world_time)
	var offset_seconds := int(current_snapshot.get("lighting", {}).get("solarTimeZoneOffsetMinutes", 480)) * 60
	return posmod(int(floor(unix_seconds)) + offset_seconds, 24 * 60 * 60) / 60

func _release_text_input_focus() -> void:
	var owner := get_viewport().gui_get_focus_owner()
	if owner is LineEdit or owner is TextEdit:
		owner.release_focus()

func _text_input_has_focus() -> bool:
	var owner := get_viewport().gui_get_focus_owner()
	return owner is LineEdit or owner is TextEdit

func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST and network:
		network.close_session()
