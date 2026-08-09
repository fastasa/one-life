class_name PlayerUiStyles
extends RefCounted

const INK := Color("333831")
const PAPER := Color("f7f4ea")
const PAPER_BORDER := Color("b9b19d")
const SCROLL_TRACK := Color("e0e3da")
const SCROLL_GRABBER := Color("a8b29f")
const SCROLL_GRABBER_HOVER := Color("87947f")
const SCROLL_GRABBER_PRESSED := Color("657360")

static func apply_vertical_scrollbar(scroll: ScrollContainer) -> void:
	scroll.add_theme_constant_override("scrollbar_h_separation", 9)
	var bar := scroll.get_v_scroll_bar()
	bar.custom_minimum_size.x = 10.0
	bar.add_theme_constant_override("minimum_grab_thickness", 36)
	bar.add_theme_stylebox_override("scroll", _flat_style(SCROLL_TRACK, 5, 1.0))
	bar.add_theme_stylebox_override("grabber", _flat_style(SCROLL_GRABBER, 5, 1.0))
	bar.add_theme_stylebox_override("grabber_highlight", _flat_style(SCROLL_GRABBER_HOVER, 5, 1.0))
	bar.add_theme_stylebox_override("grabber_pressed", _flat_style(SCROLL_GRABBER_PRESSED, 5, 1.0))

static func paper_dialog_panel() -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = PAPER
	style.border_color = PAPER_BORDER
	style.set_border_width_all(1)
	style.corner_radius_top_left = 6
	style.corner_radius_top_right = 6
	style.corner_radius_bottom_left = 6
	style.corner_radius_bottom_right = 6
	style.content_margin_left = 18.0
	style.content_margin_top = 16.0
	style.content_margin_right = 18.0
	style.content_margin_bottom = 14.0
	return style

static func _flat_style(color: Color, radius: int, horizontal_margin: float) -> StyleBoxFlat:
	var style := StyleBoxFlat.new()
	style.bg_color = color
	style.corner_radius_top_left = radius
	style.corner_radius_top_right = radius
	style.corner_radius_bottom_left = radius
	style.corner_radius_bottom_right = radius
	style.content_margin_left = horizontal_margin
	style.content_margin_right = horizontal_margin
	return style
