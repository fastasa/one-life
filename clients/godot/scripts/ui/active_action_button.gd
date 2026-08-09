class_name ActiveActionButton
extends Button

const X_ICON: Texture2D = preload("res://assets/icons/lucide/x.svg")

var _phase := 0.0
var _mouse_inside := false

func _ready() -> void:
	custom_minimum_size = Vector2(42, 28)
	focus_mode = Control.FOCUS_ALL
	mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	add_theme_stylebox_override("normal", _pill_style(Color("edf0e9")))
	add_theme_stylebox_override("hover", _pill_style(Color("b64740")))
	add_theme_stylebox_override("pressed", _pill_style(Color("963832")))
	add_theme_stylebox_override("focus", _focus_style())
	mouse_entered.connect(func() -> void:
		_mouse_inside = true
		queue_redraw()
	)
	mouse_exited.connect(func() -> void:
		_mouse_inside = false
		queue_redraw()
	)
	focus_entered.connect(queue_redraw)
	focus_exited.connect(queue_redraw)
	set_process(true)

func _process(delta: float) -> void:
	_phase = fmod(_phase + delta * 6.0, TAU)
	if not _shows_stop_icon():
		queue_redraw()

func _draw() -> void:
	if _shows_stop_icon():
		var icon_rect := Rect2((size - Vector2(16, 16)) * 0.5, Vector2(16, 16))
		draw_texture_rect(X_ICON, icon_rect, false, Color.WHITE)
		return
	var center := size * 0.5
	for index in range(3):
		var x := center.x + float(index - 1) * 7.0
		var y := center.y + sin(_phase - float(index) * 0.85) * 2.2
		draw_circle(Vector2(x, y), 2.1, Color("62725c"))

func _shows_stop_icon() -> bool:
	return _mouse_inside or has_focus()

func _pill_style(color: Color) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.corner_radius_top_left = 14
	style.corner_radius_top_right = 14
	style.corner_radius_bottom_left = 14
	style.corner_radius_bottom_right = 14
	return style

func _focus_style() -> StyleBoxFlat:
	var style := _pill_style(Color("b64740"))
	style.border_width_left = 2
	style.border_width_top = 2
	style.border_width_right = 2
	style.border_width_bottom = 2
	style.border_color = Color("f8f7f1")
	return style
