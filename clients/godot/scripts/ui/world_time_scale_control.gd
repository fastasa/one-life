class_name WorldTimeScaleControl
extends Control

signal scale_selected(value: float)
signal expanded_changed(value: bool)

const COLLAPSED_WIDTH := 36.0
const EXPANDED_WIDTH := 228.0
const CONTROL_HEIGHT := 36.0
const RIGHT_MARGIN := 12.0
const TIME_SCALES: Array[float] = [0.0, 0.5, 1.0, 1.5, 2.0]
const SCALE_LABELS: Array[String] = ["暂停 · 0 倍速", "0.5 倍速", "1 倍速", "1.5 倍速", "2 倍速"]
const CIRCLE_ICON: Texture2D = preload("res://assets/icons/lucide/circle.svg")
const PAUSE_ICON: Texture2D = preload("res://assets/icons/lucide/pause.svg")
const PLAY_ICON: Texture2D = preload("res://assets/icons/lucide/play.svg")

var scale_buttons: Dictionary = {}
var scale_markers: Dictionary = {}
var current_scale := 1.0
var expanded := false

var _built := false
var _shell: PanelContainer
var _track_content: Control
var _scale_label: Label
var _trigger: Button
var _transition: Tween

func setup() -> void:
	if _built:
		return
	_built = true
	name = "WorldTimeScale"
	z_index = 5
	mouse_filter = Control.MOUSE_FILTER_PASS
	set_anchors_preset(Control.PRESET_TOP_RIGHT)
	offset_left = -RIGHT_MARGIN - COLLAPSED_WIDTH
	offset_top = 12.0
	offset_right = -RIGHT_MARGIN
	offset_bottom = 12.0 + CONTROL_HEIGHT

	_shell = PanelContainer.new()
	_shell.position = Vector2.ZERO
	_shell.size = Vector2(COLLAPSED_WIDTH, CONTROL_HEIGHT)
	_shell.clip_contents = true
	_shell.mouse_filter = Control.MOUSE_FILTER_STOP
	_shell.add_theme_stylebox_override("panel", _panel_style())
	add_child(_shell)

	var content_root := Control.new()
	content_root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	content_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_shell.add_child(content_root)

	_track_content = Control.new()
	_track_content.position = Vector2.ZERO
	_track_content.size = Vector2(EXPANDED_WIDTH - 38.0, CONTROL_HEIGHT)
	_track_content.modulate.a = 0.0
	_track_content.mouse_filter = Control.MOUSE_FILTER_IGNORE
	content_root.add_child(_track_content)

	_scale_label = Label.new()
	_scale_label.position = Vector2(8.0, 8.0)
	_scale_label.size = Vector2(40.0, 20.0)
	_scale_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_scale_label.add_theme_font_size_override("font_size", 12)
	_scale_label.add_theme_color_override("font_color", Color("62725c"))
	_track_content.add_child(_scale_label)

	var track_line := ColorRect.new()
	track_line.position = Vector2(61.0, 17.0)
	track_line.size = Vector2(112.0, 2.0)
	track_line.color = Color("d9ddd6")
	track_line.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_track_content.add_child(track_line)

	for index in range(TIME_SCALES.size()):
		var scale := TIME_SCALES[index]
		var point := Button.new()
		point.position = Vector2(48.0 + index * 28.0, 4.0)
		point.size = Vector2(28.0, 28.0)
		point.custom_minimum_size = Vector2(28.0, 28.0)
		point.tooltip_text = SCALE_LABELS[index]
		point.focus_mode = Control.FOCUS_ALL
		point.toggle_mode = true
		point.add_theme_stylebox_override("normal", _button_style(Color(0, 0, 0, 0)))
		point.add_theme_stylebox_override("hover", _button_style(Color("e8ede5")))
		point.add_theme_stylebox_override("pressed", _button_style(Color("62725c")))
		point.add_theme_stylebox_override("focus", _focus_style())
		point.pressed.connect(func() -> void: scale_selected.emit(scale))
		point.focus_entered.connect(func() -> void: set_expanded(true))
		point.focus_exited.connect(_defer_pointer_check)
		_track_content.add_child(point)
		var marker := TextureRect.new()
		marker.texture = CIRCLE_ICON
		marker.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		marker.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		marker.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
		marker.position = Vector2(9.0, 9.0)
		marker.size = Vector2(10.0, 10.0)
		marker.mouse_filter = Control.MOUSE_FILTER_IGNORE
		marker.modulate = Color("62725c")
		point.add_child(marker)
		scale_buttons[scale] = point
		scale_markers[scale] = marker

	_trigger = Button.new()
	_trigger.set_anchors_preset(Control.PRESET_TOP_RIGHT)
	_trigger.position = Vector2(-36.0, 0.0)
	_trigger.size = Vector2(36.0, 36.0)
	_trigger.custom_minimum_size = Vector2(36.0, 36.0)
	_trigger.icon = PLAY_ICON
	_trigger.expand_icon = true
	_trigger.alignment = HORIZONTAL_ALIGNMENT_CENTER
	_trigger.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_trigger.texture_filter = CanvasItem.TEXTURE_FILTER_LINEAR
	_trigger.add_theme_constant_override("icon_max_width", 18)
	_trigger.tooltip_text = "世界时间 1×"
	_trigger.focus_mode = Control.FOCUS_ALL
	_trigger.add_theme_stylebox_override("normal", _button_style(Color("62725c"), 18))
	_trigger.add_theme_stylebox_override("hover", _button_style(Color("62725c"), 18))
	_trigger.add_theme_stylebox_override("pressed", _button_style(Color("62725c"), 18))
	_trigger.add_theme_stylebox_override("focus", _trigger_focus_style())
	_trigger.add_theme_color_override("icon_normal_color", Color("f8f7f1"))
	_trigger.add_theme_color_override("icon_hover_color", Color.WHITE)
	_trigger.add_theme_color_override("icon_pressed_color", Color.WHITE)
	_trigger.pressed.connect(func() -> void: set_expanded(not expanded))
	_trigger.focus_entered.connect(func() -> void: set_expanded(true))
	_trigger.focus_exited.connect(_defer_pointer_check)
	content_root.add_child(_trigger)

	_shell.mouse_entered.connect(func() -> void: set_expanded(true))
	_shell.mouse_exited.connect(_defer_pointer_check)
	set_current_scale(current_scale)

func _ready() -> void:
	setup()
	set_process(true)

func _process(_delta: float) -> void:
	if not _built or not is_inside_tree():
		return
	var pointer_inside := get_global_rect().has_point(get_global_mouse_position())
	if pointer_inside:
		set_expanded(true)
	elif expanded:
		set_expanded(false)

func set_current_scale(value: float) -> void:
	current_scale = value
	if not _built:
		return
	# Godot 4.7 的 % 格式化不支持 C 语言的 %g；导出包会因此持续报错。
	var value_label := str(int(value)) if is_equal_approx(value, round(value)) else str(value)
	_scale_label.text = "%s×" % value_label
	_trigger.icon = PAUSE_ICON if is_zero_approx(value) else PLAY_ICON
	_trigger.tooltip_text = "世界时间 %s×" % value_label
	for scale_value in scale_buttons:
		var button: Button = scale_buttons[scale_value]
		var selected := is_equal_approx(float(scale_value), value)
		button.button_pressed = selected
		var marker: TextureRect = scale_markers[scale_value]
		marker.modulate = Color("f8f7f1") if selected else Color("62725c")

func set_expanded(value: bool) -> void:
	if expanded == value or not _built:
		return
	expanded = value
	expanded_changed.emit(value)
	var target_width := EXPANDED_WIDTH if value else COLLAPSED_WIDTH
	var target_left := -RIGHT_MARGIN - target_width
	if _transition and _transition.is_valid():
		_transition.kill()
	if not is_inside_tree():
		offset_left = target_left
		_shell.position = Vector2.ZERO
		_shell.size = Vector2(target_width, CONTROL_HEIGHT)
		_track_content.modulate.a = 1.0 if value else 0.0
		return
	_transition = create_tween().set_parallel(true)
	_transition.set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	_transition.tween_property(self, "offset_left", target_left, 0.16)
	_transition.tween_property(_shell, "size", Vector2(target_width, CONTROL_HEIGHT), 0.16)
	_transition.tween_property(_track_content, "modulate:a", 1.0 if value else 0.0, 0.1)

func get_control_width() -> float:
	return size.x if _built else COLLAPSED_WIDTH

func get_width_for_state(value: bool) -> float:
	return EXPANDED_WIDTH if value else COLLAPSED_WIDTH

func _defer_pointer_check() -> void:
	call_deferred("_collapse_if_pointer_left")

func _collapse_if_pointer_left() -> void:
	if is_inside_tree() and _shell.get_global_rect().has_point(get_global_mouse_position()):
		return
	set_expanded(false)

func _panel_style() -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = Color(0.969, 0.961, 0.929, 0.96)
	style.border_width_left = 1
	style.border_width_top = 1
	style.border_width_right = 1
	style.border_width_bottom = 1
	style.border_color = Color(0.255, 0.282, 0.255, 0.18)
	style.corner_radius_top_left = 18
	style.corner_radius_top_right = 18
	style.corner_radius_bottom_right = 18
	style.corner_radius_bottom_left = 18
	style.shadow_color = Color(0.14, 0.17, 0.14, 0.11)
	style.shadow_size = 5
	style.content_margin_left = 0.0
	style.content_margin_top = 0.0
	style.content_margin_right = 0.0
	style.content_margin_bottom = 0.0
	return style

func _button_style(color: Color, radius := 14) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.corner_radius_top_left = radius
	style.corner_radius_top_right = radius
	style.corner_radius_bottom_right = radius
	style.corner_radius_bottom_left = radius
	style.content_margin_left = 0.0
	style.content_margin_top = 0.0
	style.content_margin_right = 0.0
	style.content_margin_bottom = 0.0
	return style

func _focus_style() -> StyleBoxFlat:
	var style := _button_style(Color(0, 0, 0, 0))
	style.border_width_left = 2
	style.border_width_top = 2
	style.border_width_right = 2
	style.border_width_bottom = 2
	style.border_color = Color("7d8f72")
	return style

func _trigger_focus_style() -> StyleBoxFlat:
	var style := _button_style(Color("62725c"), 18)
	style.border_width_left = 1
	style.border_width_top = 1
	style.border_width_right = 1
	style.border_width_bottom = 1
	style.border_color = Color("dfe8db")
	return style
