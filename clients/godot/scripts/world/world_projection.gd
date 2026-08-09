class_name WorldProjection
extends Node2D

signal ground_clicked(position_meters: Vector2, append_waypoint: bool)
signal object_clicked(object_key: String)
signal character_clicked(character_id: String)
signal selection_changed(object_keys: Array[String], character_ids: Array[String])
signal developer_character_placement_clicked(position_meters: Vector2)

const PIXELS_PER_METER := 64.0
const TERRAIN_TILE_METERS := 8.0
const TERRAIN_RADIUS_TILES := 8
const MAX_VISUAL_EXTRAPOLATION_SECONDS := 1.5
const SPEECH_BUBBLE_MIN_SECONDS := 4.5
const SPEECH_BUBBLE_MAX_SECONDS := 8.0

var snapshot: Dictionary = {}
var selected_object_key := ""
var selected_character_id := ""
var selected_object_keys: Array[String] = []
var selected_character_ids: Array[String] = []
var waypoint_preview: Array[Vector2] = []
var debug_visible := false
var debug_layers := {
	"vision": false,
	"hearing": false,
	"collision": false,
	"navigation": false,
}
var navigation_debug: Dictionary = {}
var character_avatars: Dictionary = {}
var shadow_direction := Vector2.ZERO
var shadow_length_meters := 0.0
var _occluders: Array[LightOccluder2D] = []
var _selection_dragging := false
var _selection_start := Vector2.ZERO
var _selection_current := Vector2.ZERO
var _scene_objects_cache: Array = []
var _visible_scene_objects_cache: Array = []
var _runtime_objects_by_key: Dictionary = {}
var _characters_by_id: Dictionary = {}
var _spatial_by_id: Dictionary = {}
var _movement_actions_by_actor: Dictionary = {}
var _movement_paths_by_id: Dictionary = {}
var _runtime_received_milliseconds := 0
var _has_active_visual_motion := false
var _visual_progress_by_action: Dictionary = {}
var _bubble_redraw_until_milliseconds := 0
var _local_speech_bubble: Dictionary = {}
var move_target_preview := Vector2.INF
var developer_character_placement_enabled := false
var developer_character_placement_preview := Vector2.INF

var terrain_texture: Texture2D = preload("res://assets/world/terrain-olive-grass-v3.png")
var asset_textures: Dictionary = {
	"first_room.floor.wood.v1": preload("res://assets/first-room/floor-wood-v1.png"),
	"first_room.surface.rug.v1": preload("res://assets/first-room/surface-rug-v1.png"),
	"first_room.wall.stone.v1": preload("res://assets/first-room/wall-stone-v1.png"),
	"first_room.furniture.cabinet.v1": preload("res://assets/first-room/furniture-cabinet-v1.png"),
	"first_room.furniture.mechanism.v1": preload("res://assets/first-room/furniture-mechanism-v1.png"),
	"first_room.object.box.v1": preload("res://assets/first-room/object-box-v1.png"),
	"first_room.item.note.v1": preload("res://assets/first-room/item-note-v1.png"),
	"first_room.item.ring.v1": preload("res://assets/first-room/item-ring-v1.png"),
	"first_room.effect.alarm.v1": preload("res://assets/first-room/effect-alarm-v1.png"),
}

# 透明精灵保留原始生成文件，只在绘制时裁掉大面积透明边缘。
var asset_visible_regions := {
	"first_room.furniture.cabinet.v1": Rect2(135, 316, 984, 588),
	"first_room.furniture.mechanism.v1": Rect2(439, 74, 376, 1078),
	"first_room.object.box.v1": Rect2(222, 268, 810, 723),
	"first_room.item.note.v1": Rect2(454, 408, 360, 418),
	"first_room.item.ring.v1": Rect2(450, 414, 354, 391),
	"first_room.effect.alarm.v1": Rect2(323, 284, 622, 630),
}

func set_snapshot(value: Dictionary) -> void:
	snapshot = value
	_bubble_redraw_until_milliseconds = Time.get_ticks_msec() + int(SPEECH_BUBBLE_MAX_SECONDS * 1000.0)
	_rebuild_static_indexes()
	_update_runtime_indexes(snapshot.get("runtime", {}))
	_rebuild_occluders()
	queue_redraw()

func set_runtime_state(runtime: Dictionary, _server_time: String = "") -> void:
	snapshot["runtime"] = runtime
	_update_runtime_indexes(runtime)
	if not runtime.get("movementPaths", []).is_empty():
		move_target_preview = Vector2.INF
	queue_redraw()

func set_scene_objects(objects: Array) -> void:
	var life: Dictionary = snapshot.get("life", {})
	var scene: Dictionary = life.get("scene", {})
	scene["objects"] = objects
	life["scene"] = scene
	snapshot["life"] = life
	_scene_objects_cache = objects
	_refresh_visible_scene_objects()
	_rebuild_occluders()
	queue_redraw()

func set_conversation(conversation: Dictionary) -> void:
	snapshot["conversation"] = conversation
	_local_speech_bubble = {}
	_bubble_redraw_until_milliseconds = Time.get_ticks_msec() + int(SPEECH_BUBBLE_MAX_SECONDS * 1000.0)
	queue_redraw()

func show_local_speech(character_id: String, content: String) -> void:
	_local_speech_bubble = {
		"characterId": character_id,
		"content": content,
		"expiresAtMilliseconds": Time.get_ticks_msec() + int(_speech_bubble_duration(content) * 1000.0),
	}
	_bubble_redraw_until_milliseconds = int(_local_speech_bubble.expiresAtMilliseconds)
	queue_redraw()

func set_move_target_preview(position_meters: Vector2) -> void:
	move_target_preview = position_meters
	queue_redraw()

func clear_move_target_preview() -> void:
	move_target_preview = Vector2.INF
	queue_redraw()

func _rebuild_static_indexes() -> void:
	_scene_objects_cache = snapshot.get("life", {}).get("scene", {}).get("objects", [])
	_refresh_visible_scene_objects()
	_characters_by_id.clear()
	for character_value in snapshot.get("life", {}).get("characters", []):
		if character_value is Dictionary:
			_characters_by_id[str(character_value.get("identity", {}).get("id", ""))] = character_value

func _update_runtime_indexes(runtime: Dictionary) -> void:
	_runtime_objects_by_key.clear()
	for state_value in runtime.get("objectStates", []):
		if state_value is Dictionary:
			_runtime_objects_by_key[str(state_value.get("objectKey", ""))] = state_value
	_refresh_visible_scene_objects()
	_spatial_by_id.clear()
	for state_value in runtime.get("spatialStates", []):
		if state_value is Dictionary:
			_spatial_by_id[str(state_value.get("characterId", ""))] = state_value
	_movement_paths_by_id.clear()
	for path_value in runtime.get("movementPaths", []):
		if path_value is Dictionary:
			_movement_paths_by_id[str(path_value.get("id", ""))] = path_value
	_movement_actions_by_actor.clear()
	var active_action_ids := {}
	for action_value in runtime.get("actions", []):
		if not action_value is Dictionary or not str(action_value.get("status", "")) in ["planned", "running"]:
			continue
		var path_id := str(action_value.get("pathId", ""))
		if not path_id.is_empty() and _movement_paths_by_id.has(path_id):
			_movement_actions_by_actor[str(action_value.get("actorId", ""))] = action_value
			var action_id := str(action_value.get("id", ""))
			active_action_ids[action_id] = true
			_visual_progress_by_action[action_id] = maxf(
				float(_visual_progress_by_action.get(action_id, 0.0)),
				float(action_value.get("progress", 0.0)),
			)
	for action_id_value in _visual_progress_by_action.keys():
		if not active_action_ids.has(str(action_id_value)):
			_visual_progress_by_action.erase(action_id_value)
	_runtime_received_milliseconds = Time.get_ticks_msec()
	_has_active_visual_motion = not _movement_actions_by_actor.is_empty()

func _process(_delta: float) -> void:
	if developer_character_placement_enabled:
		developer_character_placement_preview = _canvas_to_meters(to_local(get_global_mouse_position()))
	if _has_active_visual_motion or developer_character_placement_enabled or Time.get_ticks_msec() < _bubble_redraw_until_milliseconds:
		queue_redraw()

func begin_developer_character_placement() -> void:
	developer_character_placement_enabled = true
	developer_character_placement_preview = _canvas_to_meters(to_local(get_global_mouse_position())) if is_inside_tree() else Vector2.ZERO
	Input.set_default_cursor_shape(Input.CURSOR_CROSS)
	queue_redraw()

func end_developer_character_placement() -> void:
	developer_character_placement_enabled = false
	developer_character_placement_preview = Vector2.INF
	Input.set_default_cursor_shape(Input.CURSOR_ARROW)
	queue_redraw()

func set_lighting(projection: Dictionary) -> void:
	var direction: Dictionary = projection.get("shadowDirection", {})
	shadow_direction = Vector2(float(direction.get("x", 0.0)), -float(direction.get("y", 0.0))).normalized()
	shadow_length_meters = float(projection.get("shadowLengthMeters", 0.0))
	queue_redraw()

func set_waypoint_preview(points: Array[Vector2]) -> void:
	waypoint_preview = points.duplicate()
	queue_redraw()

func set_debug_layer(layer: String, value: bool) -> void:
	if not debug_layers.has(layer):
		return
	debug_layers[layer] = value
	debug_visible = false
	for layer_value in debug_layers.values():
		debug_visible = debug_visible or bool(layer_value)
	queue_redraw()

func set_navigation_debug(value: Dictionary) -> void:
	navigation_debug = value.duplicate(true)
	queue_redraw()

func set_character_avatar(character_id: String, texture: Texture2D) -> void:
	character_avatars[character_id] = texture
	queue_redraw()

func get_character_avatar(character_id: String) -> Texture2D:
	return character_avatars.get(character_id)

func clear_character_avatar(character_id: String) -> void:
	character_avatars.erase(character_id)
	queue_redraw()

func _draw() -> void:
	_draw_terrain()
	if snapshot.is_empty():
		return
	_draw_surfaces()
	_draw_cast_shadows()
	_draw_objects()
	# 正式路线属于地表提示，必须先画；人物头像始终遮住脚下的蚂蚁线。
	_draw_routes()
	_draw_characters()
	_draw_move_target_preview()
	_draw_developer_character_placement_preview()
	_draw_speech_bubbles()
	if debug_visible:
		_draw_debug_overlay()
	_draw_selection_box()

func _draw_terrain() -> void:
	var tile_size := TERRAIN_TILE_METERS * PIXELS_PER_METER
	var diameter := TERRAIN_RADIUS_TILES * 2.0 * tile_size
	var rect := Rect2(-TERRAIN_RADIUS_TILES * tile_size, -TERRAIN_RADIUS_TILES * tile_size, diameter, diameter)
	draw_texture_rect(terrain_texture, rect, true, Color.WHITE)

func _draw_surfaces() -> void:
	var life: Dictionary = snapshot.get("life", {})
	var scene: Dictionary = life.get("scene", {})
	for surface_value in scene.get("surfaces", []):
		if not surface_value is Dictionary:
			continue
		var surface: Dictionary = surface_value
		var polygon := _world_points(surface.get("polygon", []))
		if polygon.size() < 3:
			continue
		var asset_key := str(surface.get("assetKey", ""))
		var texture: Texture2D = asset_textures.get(asset_key)
		var bounds := _polygon_bounds(polygon)
		if texture:
			draw_texture_rect(texture, bounds, false, Color.WHITE)
		else:
			draw_colored_polygon(polygon, Color("6c5b45"))
	var room: Dictionary = life.get("room", {})
	var outline := _world_points(room.get("geometry", {}).get("outline", []))
	if outline.size() >= 3:
		draw_polyline(outline, Color("364035"), 5.0, true)

func _draw_cast_shadows() -> void:
	if shadow_length_meters <= 0.01:
		return
	var offset := shadow_direction * shadow_length_meters * PIXELS_PER_METER
	var alpha: float = clampf(0.16 + shadow_length_meters * 0.035, 0.16, 0.31)
	for object_value in _scene_objects():
		var object: Dictionary = object_value
		if str(object.get("kind", "")) not in ["wall", "furniture"]:
			continue
		var polygon := _object_polygon(object)
		if polygon.size() < 3:
			continue
		var shifted := PackedVector2Array()
		for point in polygon:
			shifted.append(point + offset)
		draw_colored_polygon(shifted, Color(0.08, 0.1, 0.08, alpha))

func _draw_objects() -> void:
	for object_value in _scene_objects():
		var object: Dictionary = object_value
		var runtime := _runtime_object(str(object.get("key", "")))
		if not runtime.is_empty() and runtime.get("carrierCharacterId") != null:
			continue
		var center := _point_to_canvas(runtime.get("position", object.get("position", {})))
		var collider: Dictionary = object.get("collider", {})
		var size := _object_visual_size(object, _collider_size(collider))
		var asset_key := str(object.get("assetKey", ""))
		var texture: Texture2D = asset_textures.get(asset_key)
		draw_set_transform(center, deg_to_rad(-float(object.get("rotationDegrees", 0.0))), Vector2.ONE)
		if texture:
			var target_rect := Rect2(-size * 0.5, size)
			if asset_visible_regions.has(asset_key):
				draw_texture_rect_region(texture, target_rect, asset_visible_regions[asset_key], Color.WHITE)
			else:
				draw_texture_rect(texture, target_rect, false, Color.WHITE)
		else:
			draw_rect(Rect2(-size * 0.5, size), Color("665642"), true)
		draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
		if selected_object_keys.has(str(object.get("key", ""))):
			draw_circle(center, max(size.x, size.y) * 0.65 + 8.0, Color(0.96, 0.89, 0.52, 0.18))
			draw_arc(center, max(size.x, size.y) * 0.65 + 8.0, 0.0, TAU, 32, Color("f1df83"), 2.0)

func _draw_characters() -> void:
	for character_value in _characters_by_id.values():
		if not character_value is Dictionary:
			continue
		var character: Dictionary = character_value
		var character_id := str(character.get("identity", {}).get("id", ""))
		var spatial: Dictionary = _visual_spatial(character_id, character.get("spatial", {}))
		var center := _point_to_canvas(spatial)
		var radius: float = maxf(13.0, float(spatial.get("occupancyRadiusMeters", 0.3)) * PIXELS_PER_METER)
		if shadow_length_meters > 0.01:
			var contact_offset: Vector2 = shadow_direction * minf(shadow_length_meters * PIXELS_PER_METER * 0.32, 52.0)
			draw_set_transform(center + contact_offset, 0.0, Vector2(1.35, 0.55))
			draw_circle(Vector2.ZERO, radius * 0.8, Color(0.06, 0.08, 0.06, 0.34))
			draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
		var is_player := str(character.get("control", {}).get("controlMode", "")) == "player_direct"
		var fill := Color("d68b5b") if is_player else Color("70aaa5")
		var avatar: Texture2D = character_avatars.get(character_id)
		if avatar:
			draw_texture_rect(avatar, Rect2(center - Vector2.ONE * radius, Vector2.ONE * radius * 2.0), false, Color.WHITE)
		else:
			draw_circle(center, radius, fill)
		draw_arc(center, radius, 0.0, TAU, 32, Color("f4eee0"), 2.0)
		if selected_character_ids.has(character_id):
			draw_arc(center, radius + 7.0, 0.0, TAU, 32, Color("f1df83"), 2.0)
		var facing := deg_to_rad(-float(spatial.get("facingDegrees", 0.0)))
		var facing_direction := Vector2.from_angle(facing)
		var perpendicular := facing_direction.orthogonal()
		var arrow := PackedVector2Array([
			center + facing_direction * (radius + 11.0),
			center + facing_direction * (radius + 3.0) + perpendicular * 4.5,
			center + facing_direction * (radius + 5.0),
			center + facing_direction * (radius + 3.0) - perpendicular * 4.5,
		])
		draw_colored_polygon(arrow, Color("f1df83"))
		var arrow_outline := PackedVector2Array(arrow)
		arrow_outline.append(arrow[0])
		draw_polyline(arrow_outline, Color("4a5144"), 1.0, true)
		var name := str(character.get("identity", {}).get("name", "角色"))
		draw_string(ThemeDB.fallback_font, center + Vector2(-radius * 1.5, radius + 18.0), name, HORIZONTAL_ALIGNMENT_CENTER, radius * 3.0, 14, Color("f4eee0"))

func _visual_spatial(character_id: String, fallback: Dictionary = {}) -> Dictionary:
	var base: Dictionary = _spatial_by_id.get(character_id, fallback)
	var action: Dictionary = _movement_actions_by_actor.get(character_id, {})
	if action.is_empty():
		return base
	var path: Dictionary = _movement_paths_by_id.get(str(action.get("pathId", "")), {})
	var points: Array = path.get("points", [])
	if points.size() < 2:
		return base
	var duration := maxf(0.001, float(action.get("durationWorldSeconds", 0.001)))
	var progress := _visual_action_progress(action)
	var path_elapsed := progress * float(path.get("estimatedWorldSeconds", duration))
	var projected := _path_position(points, path_elapsed)
	var result := base.duplicate()
	result["xMeters"] = projected.position.x
	result["yMeters"] = projected.position.y
	result["facingDegrees"] = projected.facing_degrees
	return result

func _visual_action_progress(action: Dictionary) -> float:
	var runtime: Dictionary = snapshot.get("runtime", {})
	var clock: Dictionary = runtime.get("clock", {})
	var extrapolation_seconds := 0.0
	if bool(runtime.get("connected", false)):
		extrapolation_seconds = minf(
			maxf(0.0, float(Time.get_ticks_msec() - _runtime_received_milliseconds) / 1000.0),
			MAX_VISUAL_EXTRAPOLATION_SECONDS
		) * float(clock.get("effectiveTimeScale", 0.0))
	var efficiency := _action_parallel_efficiency(action, runtime.get("actions", []))
	var duration := maxf(0.001, float(action.get("durationWorldSeconds", 0.001)))
	var action_id := str(action.get("id", ""))
	var candidate_progress := clampf(float(action.get("progress", 0.0)) + extrapolation_seconds / duration * efficiency, 0.0, 1.0)
	# 同一行动的新锚点不能把已经向前投影的画面拉回去；正式完成态仍由服务端空间状态收口。
	var progress := maxf(candidate_progress, float(_visual_progress_by_action.get(action_id, 0.0)))
	_visual_progress_by_action[action_id] = progress
	return progress

func _action_parallel_efficiency(action: Dictionary, actions: Array) -> float:
	var other_attention := 0.0
	var other_hands := 0.0
	for other_value in actions:
		if not other_value is Dictionary:
			continue
		if str(other_value.get("id", "")) == str(action.get("id", "")):
			continue
		if str(other_value.get("actorId", "")) != str(action.get("actorId", "")):
			continue
		if not str(other_value.get("status", "")) in ["planned", "running"]:
			continue
		var channels: Dictionary = other_value.get("occupiedChannels", {})
		other_attention += float(channels.get("attention", 0.0))
		other_hands += float(channels.get("hands", 0.0))
	return maxf(0.5, 1.0 - other_attention * 0.25 - other_hands * 0.15)

func _path_position(points: Array, elapsed_seconds: float) -> Dictionary:
	var segment_index := 1
	while segment_index < points.size() and float(points[segment_index].get("cumulativeSeconds", 0.0)) < elapsed_seconds:
		segment_index += 1
	segment_index = mini(segment_index, points.size() - 1)
	var start: Dictionary = points[segment_index - 1]
	var finish: Dictionary = points[segment_index]
	var start_seconds := float(start.get("cumulativeSeconds", 0.0))
	var finish_seconds := float(finish.get("cumulativeSeconds", start_seconds))
	var ratio := 1.0 if finish_seconds <= start_seconds else clampf((elapsed_seconds - start_seconds) / (finish_seconds - start_seconds), 0.0, 1.0)
	var start_position := Vector2(float(start.get("xMeters", 0.0)), float(start.get("yMeters", 0.0)))
	var finish_position := Vector2(float(finish.get("xMeters", 0.0)), float(finish.get("yMeters", 0.0)))
	var direction := finish_position - start_position
	return {
		"position": start_position.lerp(finish_position, ratio),
		"facing_degrees": rad_to_deg(atan2(direction.y, direction.x)),
		"segment_index": segment_index,
	}

func _remaining_path_positions(points: Array, elapsed_seconds: float) -> PackedVector2Array:
	var result := PackedVector2Array()
	if points.size() < 2:
		return result
	var projected := _path_position(points, elapsed_seconds)
	result.append(projected.position)
	for index in range(int(projected.get("segment_index", 1)), points.size()):
		var point: Dictionary = points[index]
		var position := Vector2(float(point.get("xMeters", 0.0)), float(point.get("yMeters", 0.0)))
		if result[-1].distance_to(position) > 0.0001:
			result.append(position)
	return result

func _movement_action_for_path(path_id: String) -> Dictionary:
	for action_value in _movement_actions_by_actor.values():
		if action_value is Dictionary and str(action_value.get("pathId", "")) == path_id:
			return action_value
	return {}

func _draw_routes() -> void:
	var runtime: Dictionary = snapshot.get("runtime", {})
	for path_value in runtime.get("movementPaths", []):
		if not path_value is Dictionary or str(path_value.get("status", "")) not in ["planned", "active"]:
			continue
		var path_points: Array = path_value.get("points", [])
		var action := _movement_action_for_path(str(path_value.get("id", "")))
		var remaining_positions := PackedVector2Array()
		if action.is_empty():
			remaining_positions = _remaining_path_positions(path_points, 0.0)
		else:
			var duration := maxf(0.001, float(action.get("durationWorldSeconds", 0.001)))
			var elapsed := _visual_action_progress(action) * float(path_value.get("estimatedWorldSeconds", duration))
			remaining_positions = _remaining_path_positions(path_points, elapsed)
		var canvas_points := PackedVector2Array()
		for position in remaining_positions:
			canvas_points.append(_meters_to_canvas(position))
		if canvas_points.size() >= 2:
			_draw_dashed_polyline(canvas_points, Color(0.73, 0.87, 0.72, 0.88), 2.0, 11.0, 7.0)
	if waypoint_preview.size() > 0:
		var canvas_points := PackedVector2Array()
		for point in waypoint_preview:
			canvas_points.append(_meters_to_canvas(point))
		if canvas_points.size() >= 2:
			_draw_dashed_polyline(canvas_points, Color("efd878"), 2.0, 10.0, 6.0)
		for point in canvas_points:
			draw_circle(point, 5.0, Color("efd878"))

func _draw_dashed_polyline(points: PackedVector2Array, color: Color, width: float, dash_length: float, gap_length: float) -> void:
	if points.size() < 2:
		return
	var cycle := dash_length + gap_length
	var phase := fmod(float(Time.get_ticks_msec()) * 0.025, cycle)
	var distance_in_cycle := phase
	for index in range(1, points.size()):
		var start := points[index - 1]
		var finish := points[index]
		var segment := finish - start
		var length := segment.length()
		if length <= 0.001:
			continue
		var direction := segment / length
		var cursor := 0.0
		while cursor < length:
			var remaining_cycle := cycle - distance_in_cycle
			var step := minf(remaining_cycle, length - cursor)
			if distance_in_cycle < dash_length:
				var visible_step := minf(step, dash_length - distance_in_cycle)
				if visible_step > 0.0:
					draw_line(start + direction * cursor, start + direction * (cursor + visible_step), color, width, true)
			cursor += step
			distance_in_cycle = fmod(distance_in_cycle + step, cycle)

func _draw_move_target_preview() -> void:
	if not move_target_preview.is_finite():
		return
	var center := _meters_to_canvas(move_target_preview)
	draw_circle(center, 9.0, Color(0.94, 0.85, 0.47, 0.18))
	draw_arc(center, 9.0, 0.0, TAU, 24, Color("efd878"), 2.0)
	draw_line(center + Vector2(-5.0, 0.0), center + Vector2(5.0, 0.0), Color("efd878"), 1.5)
	draw_line(center + Vector2(0.0, -5.0), center + Vector2(0.0, 5.0), Color("efd878"), 1.5)

func _draw_developer_character_placement_preview() -> void:
	if not developer_character_placement_enabled or not developer_character_placement_preview.is_finite():
		return
	var center := _meters_to_canvas(developer_character_placement_preview)
	var radius := 0.32 * PIXELS_PER_METER
	draw_circle(center, radius, Color(0.45, 0.75, 0.5, 0.18))
	draw_arc(center, radius, 0.0, TAU, 32, Color("75b77d"), 2.0)
	draw_line(center + Vector2(-8.0, 0.0), center + Vector2(8.0, 0.0), Color("dcebd9"), 2.0)
	draw_line(center + Vector2(0.0, -8.0), center + Vector2(0.0, 8.0), Color("dcebd9"), 2.0)

func _draw_speech_bubbles() -> void:
	var conversation: Dictionary = snapshot.get("conversation", {})
	var messages: Array = conversation.get("messages", [])
	var model_calls: Array = conversation.get("modelCalls", [])
	var turns: Array = conversation.get("turns", [])
	var call_character := {}
	var turn_actor := {}
	for call_value in model_calls:
		if call_value is Dictionary and call_value.get("characterId") != null:
			call_character[str(call_value.get("id", ""))] = str(call_value.get("characterId", ""))
	for turn_value in turns:
		if turn_value is Dictionary and turn_value.get("actorId") != null:
			turn_actor[str(turn_value.get("id", ""))] = str(turn_value.get("actorId", ""))
	var latest_by_character := {}
	for index in range(messages.size() - 1, -1, -1):
		var message_value: Variant = messages[index]
		if not message_value is Dictionary:
			continue
		var message_type := str(message_value.get("type", ""))
		var character_id := ""
		if message_type == "character":
			character_id = str(call_character.get(str(message_value.get("sourceRefId", "")), ""))
		elif message_type == "player":
			character_id = str(turn_actor.get(str(message_value.get("turnId", "")), ""))
		if not character_id.is_empty() and not latest_by_character.has(character_id):
			latest_by_character[character_id] = message_value
	if not _local_speech_bubble.is_empty() and Time.get_ticks_msec() <= int(_local_speech_bubble.get("expiresAtMilliseconds", 0)):
		latest_by_character[str(_local_speech_bubble.get("characterId", ""))] = {
			"content": str(_local_speech_bubble.get("content", "")),
			"createdAt": "",
		}
	for spatial_value in snapshot.get("runtime", {}).get("spatialStates", []):
		if not spatial_value is Dictionary:
			continue
		var character_id := str(spatial_value.get("characterId", ""))
		var message: Dictionary = latest_by_character.get(character_id, {})
		var content := str(message.get("content", ""))
		if content.is_empty():
			continue
		var created_seconds := Time.get_unix_time_from_datetime_string(str(message.get("createdAt", "")))
		var age_seconds := maxf(0.0, Time.get_unix_time_from_system() - created_seconds) if created_seconds > 0.0 else 0.0
		var visible_seconds := _speech_bubble_duration(content)
		if age_seconds > visible_seconds:
			continue
		var font := ThemeDB.fallback_font
		var layout := _speech_bubble_layout(content)
		var display_content := str(layout.get("content", ""))
		var center := _point_to_canvas(_visual_spatial(character_id, spatial_value)) + Vector2(0.0, -54.0)
		var width := float(layout.get("width", 92.0))
		var rect := Rect2(center.x - width * 0.5, center.y - 24.0, width, 34.0)
		draw_rect(rect, Color(0.95, 0.93, 0.85, 0.94), true)
		draw_rect(rect, Color(0.24, 0.28, 0.22, 0.7), false, 1.0)
		draw_string(font, Vector2(rect.position.x + 11.0, rect.position.y + 22.0), display_content, HORIZONTAL_ALIGNMENT_LEFT, width - 22.0, 13, Color("252b22"))

func _speech_bubble_duration(content: String) -> float:
	return clampf(SPEECH_BUBBLE_MIN_SECONDS + content.length() * 0.08, SPEECH_BUBBLE_MIN_SECONDS, SPEECH_BUBBLE_MAX_SECONDS)

func _speech_bubble_layout(content: String) -> Dictionary:
	var font := ThemeDB.fallback_font
	var max_text_width := 254.0
	var display_content := content
	while display_content.length() > 1 and font.get_string_size(display_content, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x > max_text_width:
		display_content = display_content.left(display_content.length() - 2) + "…"
	var measured_width := font.get_string_size(display_content, HORIZONTAL_ALIGNMENT_LEFT, -1, 13).x
	return {
		"content": display_content,
		"width": minf(276.0, maxf(92.0, measured_width + 22.0)),
		"measuredWidth": measured_width,
	}

func _draw_debug_overlay() -> void:
	if bool(debug_layers.get("navigation", false)):
		_draw_navigation_debug()
	if bool(debug_layers.get("vision", false)):
		_draw_vision_debug()
	if bool(debug_layers.get("hearing", false)):
		_draw_hearing_debug()
	if bool(debug_layers.get("collision", false)):
		_draw_collision_debug()

func _draw_collision_debug() -> void:
	for object_value in _scene_objects():
		if not object_value is Dictionary:
			continue
		var polygon := _object_polygon(object_value)
		if polygon.size() >= 3:
			var outline := PackedVector2Array(polygon)
			outline.append(polygon[0])
			draw_polyline(outline, Color(0.94, 0.42, 0.31, 0.9), 1.5, true)
	for state_value in snapshot.get("runtime", {}).get("spatialStates", []):
		if not state_value is Dictionary:
			continue
		var character_id := str(state_value.get("characterId", ""))
		var center := _point_to_canvas(_visual_spatial(character_id, state_value))
		var radius := float(state_value.get("occupancyRadiusMeters", 0.3)) * PIXELS_PER_METER
		draw_circle(center, radius, Color(0.94, 0.42, 0.31, 0.08))
		draw_arc(center, radius, 0.0, TAU, 32, Color(0.94, 0.42, 0.31, 0.92), 1.5)

func _draw_vision_debug() -> void:
	for state_value in snapshot.get("runtime", {}).get("spatialStates", []):
		if not state_value is Dictionary:
			continue
		var character_id := str(state_value.get("characterId", ""))
		var character: Dictionary = _characters_by_id.get(character_id, {})
		var senses: Dictionary = character.get("senses", {})
		var visual_state := _visual_spatial(character_id, state_value)
		var center := _point_to_canvas(visual_state)
		var radius := float(senses.get("maxVisionMeters", 0.0)) * PIXELS_PER_METER
		var facing := deg_to_rad(-float(visual_state.get("facingDegrees", 0.0)))
		var half_fov := deg_to_rad(float(senses.get("fieldOfViewDegrees", 0.0)) * 0.5)
		if radius <= 0.0 or half_fov <= 0.0:
			continue
		var fan := PackedVector2Array([center])
		var ray_count := 72
		for index in range(ray_count + 1):
			var angle := lerpf(facing - half_fov, facing + half_fov, float(index) / ray_count)
			fan.append(_vision_ray_endpoint(center, Vector2.from_angle(angle), radius))
		draw_colored_polygon(fan, Color(0.38, 0.88, 0.7, 0.12))
		draw_polyline(fan.slice(1), Color(0.45, 0.92, 0.78, 0.55), 1.0, true)
		draw_line(center, fan[1], Color(0.45, 0.92, 0.78, 0.42), 1.0)
		draw_line(center, fan[fan.size() - 1], Color(0.45, 0.92, 0.78, 0.42), 1.0)

func _vision_ray_endpoint(origin: Vector2, direction: Vector2, radius: float) -> Vector2:
	var endpoint := origin + direction * radius
	var closest := endpoint
	var closest_distance := radius
	for object_value in _scene_objects():
		if not object_value is Dictionary or str(object_value.get("kind", "")) not in ["wall", "furniture"]:
			continue
		var polygon := _object_polygon(object_value)
		for index in range(polygon.size()):
			var intersection: Variant = Geometry2D.segment_intersects_segment(origin, endpoint, polygon[index], polygon[(index + 1) % polygon.size()])
			if intersection is Vector2:
				var distance := origin.distance_to(intersection)
				if distance < closest_distance:
					closest_distance = distance
					closest = intersection
	return closest

func _draw_hearing_debug() -> void:
	var thresholds := [15.0, 35.0, 60.0, 85.0]
	var colors := [Color(0.35, 0.68, 0.96, 0.34), Color(0.35, 0.68, 0.96, 0.43), Color(0.35, 0.68, 0.96, 0.55), Color(0.35, 0.68, 0.96, 0.72)]
	for state_value in snapshot.get("runtime", {}).get("spatialStates", []):
		if not state_value is Dictionary:
			continue
		var character_id := str(state_value.get("characterId", ""))
		var character: Dictionary = _characters_by_id.get(character_id, {})
		var sensitivity := float(character.get("senses", {}).get("hearingSensitivity", 50.0))
		var reference_score := 100.0 + (sensitivity - 50.0) * 0.4
		var center := _point_to_canvas(_visual_spatial(character_id, state_value))
		for index in range(thresholds.size()):
			var radius_meters := maxf(0.0, (reference_score - thresholds[index]) / 6.0)
			if radius_meters > 0.0:
				draw_arc(center, radius_meters * PIXELS_PER_METER, 0.0, TAU, 80, colors[index], 1.0)

func _draw_navigation_debug() -> void:
	if navigation_debug.is_empty():
		return
	var cell_size := float(navigation_debug.get("cellSizeMeters", 0.1))
	var columns := int(navigation_debug.get("columns", 0))
	var rows := int(navigation_debug.get("rows", 0))
	var origin_x := float(navigation_debug.get("originXMeters", 0.0))
	var origin_y := float(navigation_debug.get("originYMeters", 0.0))
	for cell_value in navigation_debug.get("cells", []):
		if not cell_value is Dictionary:
			continue
		var blocked := not bool(cell_value.get("walkable", true))
		var costly := float(cell_value.get("baseMovementCost", 1.0)) > 1.01
		if not blocked and not costly:
			continue
		var x := origin_x + int(cell_value.get("column", 0)) * cell_size
		var y := origin_y + (int(cell_value.get("row", 0)) + 1) * cell_size
		var rect := Rect2(_meters_to_canvas(Vector2(x, y)), Vector2.ONE * cell_size * PIXELS_PER_METER)
		draw_rect(rect, Color(0.88, 0.28, 0.22, 0.24) if blocked else Color(0.93, 0.76, 0.25, 0.19), true)
	var grid_color := Color(0.48, 0.66, 0.54, 0.18)
	for column in range(columns + 1):
		var x := origin_x + column * cell_size
		draw_line(_meters_to_canvas(Vector2(x, origin_y)), _meters_to_canvas(Vector2(x, origin_y + rows * cell_size)), grid_color, 0.5)
	for row in range(rows + 1):
		var y := origin_y + row * cell_size
		draw_line(_meters_to_canvas(Vector2(origin_x, y)), _meters_to_canvas(Vector2(origin_x + columns * cell_size, y)), grid_color, 0.5)

func _unhandled_input(event: InputEvent) -> void:
	if developer_character_placement_enabled:
		if event is InputEventMouseMotion:
			developer_character_placement_preview = _canvas_to_meters(to_local(get_global_mouse_position()))
			queue_redraw()
			get_viewport().set_input_as_handled()
			return
		if event is InputEventMouseButton and event.button_index in [MOUSE_BUTTON_LEFT, MOUSE_BUTTON_RIGHT]:
			if event.pressed:
				developer_character_placement_preview = _canvas_to_meters(to_local(get_global_mouse_position()))
				developer_character_placement_clicked.emit(developer_character_placement_preview)
			get_viewport().set_input_as_handled()
			return
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		if event.pressed:
			_selection_dragging = true
			_selection_start = to_local(get_global_mouse_position())
			_selection_current = _selection_start
		else:
			_selection_current = to_local(get_global_mouse_position())
			_selection_dragging = false
			if _selection_start.distance_to(_selection_current) >= 6.0:
				_select_in_rect(Rect2(_selection_start, _selection_current - _selection_start).abs())
			else:
				_select_at(_canvas_to_meters(_selection_current))
		queue_redraw()
		get_viewport().set_input_as_handled()
		return
	if event is InputEventMouseMotion and _selection_dragging:
		_selection_current = to_local(get_global_mouse_position())
		queue_redraw()
		get_viewport().set_input_as_handled()
		return
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_RIGHT and event.pressed:
		var local_position := to_local(get_global_mouse_position())
		ground_clicked.emit(_canvas_to_meters(local_position), event.shift_pressed)
		get_viewport().set_input_as_handled()

func _select_at(point_meters: Vector2) -> void:
	var hit_character_id := _character_at_point(point_meters)
	if not hit_character_id.is_empty():
		_set_selection([], [hit_character_id])
		character_clicked.emit(hit_character_id)
		return
	for index in range(_scene_objects().size() - 1, -1, -1):
		var object: Dictionary = _scene_objects()[index]
		if _point_hits_object(point_meters, object):
			var object_key := str(object.get("key", ""))
			_set_selection([object_key], [])
			object_clicked.emit(object_key)
			return
	_set_selection([], [])

func _select_in_rect(selection_rect: Rect2) -> void:
	var object_keys: Array[String] = []
	var character_ids: Array[String] = []
	for state_value in snapshot.get("runtime", {}).get("spatialStates", []):
		if not state_value is Dictionary:
			continue
		var character_id := str(state_value.get("characterId", ""))
		if selection_rect.has_point(_point_to_canvas(_visual_spatial(character_id, state_value))):
			character_ids.append(character_id)
	for object_value in _scene_objects():
		if not object_value is Dictionary:
			continue
		var polygon := _object_polygon(object_value)
		if polygon.size() >= 3 and selection_rect.intersects(_polygon_bounds(polygon), true):
			object_keys.append(str(object_value.get("key", "")))
	_set_selection(object_keys, character_ids)

func _set_selection(object_keys: Array[String], character_ids: Array[String]) -> void:
	selected_object_keys = object_keys.duplicate()
	selected_character_ids = character_ids.duplicate()
	selected_object_key = selected_object_keys[0] if not selected_object_keys.is_empty() else ""
	selected_character_id = selected_character_ids[0] if not selected_character_ids.is_empty() else ""
	selection_changed.emit(selected_object_keys, selected_character_ids)
	queue_redraw()

func select_object(object_key: String) -> void:
	_set_selection([object_key], [])

func clear_selection() -> void:
	_set_selection([], [])

func _draw_selection_box() -> void:
	if not _selection_dragging or _selection_start.distance_to(_selection_current) < 2.0:
		return
	var rect := Rect2(_selection_start, _selection_current - _selection_start).abs()
	draw_rect(rect, Color(0.55, 0.66, 0.48, 0.16), true)
	draw_rect(rect, Color("8aa17b"), false, 1.5)

func _character_at_point(point_meters: Vector2) -> String:
	for state_value in snapshot.get("runtime", {}).get("spatialStates", []):
		if not state_value is Dictionary:
			continue
		var character_id := str(state_value.get("characterId", ""))
		var visual_state := _visual_spatial(character_id, state_value)
		var center := Vector2(float(visual_state.get("xMeters", 0.0)), float(visual_state.get("yMeters", 0.0)))
		var radius := float(state_value.get("occupancyRadiusMeters", 0.3)) + 0.12
		if point_meters.distance_to(center) <= radius:
			return character_id
	return ""

func _scene_objects() -> Array:
	return _visible_scene_objects_cache

func _refresh_visible_scene_objects() -> void:
	_visible_scene_objects_cache = []
	var visible_keys: Array[String] = []
	for object_value in _scene_objects_cache:
		if not object_value is Dictionary:
			continue
		var object_key := str(object_value.get("key", ""))
		var runtime: Dictionary = _runtime_objects_by_key.get(object_key, {})
		var visibility := str(runtime.get("projectionVisibility", object_value.get("projectionVisibility", "visible")))
		if visibility == "hidden":
			continue
		_visible_scene_objects_cache.append(object_value)
		visible_keys.append(object_key)
	var filtered_selection: Array[String] = []
	for object_key in selected_object_keys:
		if visible_keys.has(object_key):
			filtered_selection.append(object_key)
	if filtered_selection.size() != selected_object_keys.size():
		selected_object_keys = filtered_selection
		selected_object_key = selected_object_keys[0] if not selected_object_keys.is_empty() else ""
		selection_changed.emit(selected_object_keys, selected_character_ids)

func _runtime_object(key: String) -> Dictionary:
	return _runtime_objects_by_key.get(key, {})

func _object_position(object: Dictionary) -> Dictionary:
	var runtime := _runtime_object(str(object.get("key", "")))
	return runtime.get("position", object.get("position", {}))

func _object_polygon(object: Dictionary) -> PackedVector2Array:
	var collider: Dictionary = object.get("collider", {})
	var local_points := PackedVector2Array()
	match str(collider.get("shape", "")):
		"rectangle":
			var half := Vector2(float(collider.get("widthMeters", 0.2)), float(collider.get("heightMeters", 0.2))) * PIXELS_PER_METER * 0.5
			local_points = PackedVector2Array([Vector2(-half.x, -half.y), Vector2(half.x, -half.y), Vector2(half.x, half.y), Vector2(-half.x, half.y)])
		"circle":
			var radius := float(collider.get("radiusMeters", 0.1)) * PIXELS_PER_METER
			for index in range(12):
				local_points.append(Vector2.from_angle(TAU * index / 12.0) * radius)
		"polygon":
			for point_value in collider.get("points", []):
				if point_value is Dictionary:
					local_points.append(Vector2(float(point_value.get("xMeters", 0.0)), -float(point_value.get("yMeters", 0.0))) * PIXELS_PER_METER)
	var position := _point_to_canvas(_object_position(object))
	var transform := Transform2D(deg_to_rad(-float(object.get("rotationDegrees", 0.0))), position)
	var result := PackedVector2Array()
	for point in local_points:
		result.append(transform * point)
	return result

func _rebuild_occluders() -> void:
	for occluder in _occluders:
		if is_instance_valid(occluder):
			occluder.queue_free()
	_occluders.clear()
	for object_value in _scene_objects():
		if not object_value is Dictionary or str(object_value.get("kind", "")) not in ["wall", "furniture"]:
			continue
		var polygon_points := _object_polygon(object_value)
		if polygon_points.size() < 3:
			continue
		var occluder_polygon := OccluderPolygon2D.new()
		occluder_polygon.polygon = polygon_points
		occluder_polygon.closed = true
		var occluder := LightOccluder2D.new()
		occluder.occluder = occluder_polygon
		occluder.occluder_light_mask = 1
		add_child(occluder)
		_occluders.append(occluder)

func _point_hits_object(point_meters: Vector2, object: Dictionary) -> bool:
	var position_value := _object_position(object)
	var center := Vector2(float(position_value.get("xMeters", 0.0)), float(position_value.get("yMeters", 0.0)))
	var relative := (point_meters - center).rotated(deg_to_rad(-float(object.get("rotationDegrees", 0.0))))
	var collider: Dictionary = object.get("collider", {})
	match str(collider.get("shape", "")):
		"rectangle":
			return abs(relative.x) <= float(collider.get("widthMeters", 0.0)) * 0.5 and abs(relative.y) <= float(collider.get("heightMeters", 0.0)) * 0.5
		"circle":
			return relative.length() <= float(collider.get("radiusMeters", 0.0)) + 0.08
		"polygon":
			var polygon := PackedVector2Array()
			for value in collider.get("points", []):
				polygon.append(Vector2(float(value.get("xMeters", 0.0)), float(value.get("yMeters", 0.0))))
			return Geometry2D.is_point_in_polygon(relative, polygon)
	return false

func _world_points(values: Array) -> PackedVector2Array:
	var result := PackedVector2Array()
	for value in values:
		if value is Dictionary:
			result.append(_point_to_canvas(value))
	return result

func _point_to_canvas(value: Dictionary) -> Vector2:
	return Vector2(float(value.get("xMeters", 0.0)), -float(value.get("yMeters", 0.0))) * PIXELS_PER_METER

func _meters_to_canvas(value: Vector2) -> Vector2:
	return Vector2(value.x, -value.y) * PIXELS_PER_METER

func _canvas_to_meters(value: Vector2) -> Vector2:
	return Vector2(value.x, -value.y) / PIXELS_PER_METER

func _collider_size(collider: Dictionary) -> Vector2:
	match str(collider.get("shape", "")):
		"rectangle": return Vector2(float(collider.get("widthMeters", 0.4)), float(collider.get("heightMeters", 0.4))) * PIXELS_PER_METER
		"circle":
			var diameter := float(collider.get("radiusMeters", 0.2)) * 2.0 * PIXELS_PER_METER
			return Vector2(diameter, diameter)
	return Vector2(0.4, 0.4) * PIXELS_PER_METER

func _object_visual_size(object: Dictionary, collider_size: Vector2) -> Vector2:
	var kind := str(object.get("kind", ""))
	var minimum_edge := 0.0
	if kind == "item":
		minimum_edge = 24.0
	elif kind == "effect_source":
		minimum_edge = 28.0
	if minimum_edge <= 0.0 or minf(collider_size.x, collider_size.y) >= minimum_edge:
		return collider_size
	var scale := minimum_edge / maxf(1.0, minf(collider_size.x, collider_size.y))
	return collider_size * scale

func _polygon_bounds(points: PackedVector2Array) -> Rect2:
	var bounds := Rect2(points[0], Vector2.ZERO)
	for point in points:
		bounds = bounds.expand(point)
	return bounds
