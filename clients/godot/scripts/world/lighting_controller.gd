class_name LightingController
extends Node

var canvas_modulate: CanvasModulate
var directional_light: DirectionalLight2D
var world_projection: WorldProjection
var target_ambient := Color.WHITE
var target_directional := Color.WHITE
var target_energy := 0.0
var target_rotation := 0.0
var target_enabled := false
var latest_projection: Dictionary = {}

func _init(world: WorldProjection) -> void:
	world_projection = world

func _ready() -> void:
	canvas_modulate = CanvasModulate.new()
	canvas_modulate.name = "WorldAmbient"
	canvas_modulate.color = Color("d6dcc2")
	add_child(canvas_modulate)
	directional_light = DirectionalLight2D.new()
	directional_light.name = "SunLight"
	directional_light.color = Color("fff4d3")
	directional_light.energy = 1.0
	directional_light.shadow_enabled = true
	directional_light.shadow_item_cull_mask = 1
	add_child(directional_light)

func apply_projection(projection: Dictionary) -> void:
	latest_projection = projection.duplicate(true)
	target_ambient = Color.html(str(projection.get("ambientColor", "#D6DCC2")))
	target_directional = Color.html(str(projection.get("directionalColor", "#FFF4D3")))
	target_energy = float(projection.get("directionalEnergy", 0.0))
	target_enabled = bool(projection.get("sunVisible", false))
	var shadow_value: Variant = projection.get("shadowDirection", {})
	var shadow: Dictionary = shadow_value if shadow_value is Dictionary else {}
	var shadow_canvas := Vector2(float(shadow.get("x", 0.0)), -float(shadow.get("y", 0.0)))
	if shadow_canvas.length_squared() > 0.0001:
		# DirectionalLight2D 的射线行进方向就是投影延伸方向；不能取反。
		var light_canvas := shadow_canvas.normalized()
		# DirectionalLight2D 的未旋转光线沿 +Y 发射。
		target_rotation = light_canvas.angle() - PI * 0.5
	world_projection.set_lighting(projection)

func _process(delta: float) -> void:
	var response := 1.0 - exp(-delta * 4.5)
	canvas_modulate.color = canvas_modulate.color.lerp(target_ambient, response)
	directional_light.color = directional_light.color.lerp(target_directional, response)
	directional_light.energy = lerpf(directional_light.energy, target_energy, response)
	directional_light.rotation = lerp_angle(directional_light.rotation, target_rotation, response)
	directional_light.enabled = target_enabled or directional_light.energy > 0.01
