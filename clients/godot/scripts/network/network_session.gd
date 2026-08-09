class_name NetworkSession
extends Node

signal status_changed(label: String)
signal life_list_received(lives: Array)
signal character_catalogs_received(catalogs: Dictionary)
signal character_appearance_updated(profile: Dictionary)
signal life_created(response: Dictionary)
signal snapshot_received(snapshot: Dictionary)
signal state_received(state: Dictionary)
signal conversation_received(conversation: Dictionary)
signal conversation_progress(event: Dictionary)
signal conversation_preview(event: Dictionary)
signal command_completed(event: Dictionary)
signal navigation_debug_received(navigation: Dictionary)
signal developer_time_changed(clock: Dictionary)
signal developer_character_generated(character: Dictionary)
signal developer_characters_received(response: Dictionary)
signal developer_character_batch_generated(response: Dictionary)
signal developer_character_activated(character: Dictionary)
signal developer_character_deleted(character_id: String)
signal developer_characters_deleted(character_ids: Array)
signal developer_character_facet_discovered(response: Dictionary)
signal model_settings_received(response: Dictionary)
signal model_configuration_saved(response: Dictionary)
signal model_catalog_received(response: Dictionary)
signal model_connection_tested(response: Dictionary)
signal request_failed(code: String, message: String)
signal command_failed(command_id: String)

var api_base_url: String
var access_token: String
var life_id := ""
var socket := WebSocketPeer.new()
var socket_started := false
var subscribed := false
var reconnect_after_seconds := 0.0
var last_event_sequence := 0
var heartbeat_elapsed := 0.0
const MAX_PACKETS_PER_FRAME := 8
const PLAYER_PREFERENCES = preload("res://scripts/player_preferences.gd")
const LOCAL_RUNTIME_FEATURE := "local_development"
const LOCAL_RUNTIME_MAX_RETRIES := 80
const LOCAL_RUNTIME_RETRY_SECONDS := 0.25
var preferred_life_id := ""
var local_runtime_started := false
var local_runtime_retry_count := 0
var local_runtime_retry_timer: Timer

func _ready() -> void:
	_load_preferences()
	api_base_url = OS.get_environment("ONE_LIFE_SERVER_URL").strip_edges()
	if api_base_url.is_empty():
		api_base_url = "http://127.0.0.1:4310"
	access_token = OS.get_environment("ONE_LIFE_PLAYER_TOKEN").strip_edges()
	if access_token.is_empty():
		if _is_loopback_api():
			request_local_session()
			return
		request_failed.emit("SESSION_REQUIRED", "尚未登录，请从登录入口或受信任的启动器进入")
		return
	request_lives()
	request_character_catalogs()

func _is_loopback_api() -> bool:
	return api_base_url.begins_with("http://127.0.0.1:") or api_base_url.begins_with("http://localhost:") or api_base_url.begins_with("http://[::1]:")

func request_local_session() -> void:
	status_changed.emit("正在连接本机服务…")
	print("ONE_LIFE_LOCAL_SESSION_REQUEST retry=%s" % local_runtime_retry_count)
	_trace_verification("local_session_request retry=%s" % local_runtime_retry_count)
	var request := HTTPRequest.new()
	# 回环服务尚未启动时必须尽快进入唯一启动链，不能继承系统级长连接超时。
	request.timeout = 1.0
	add_child(request)
	request.request_completed.connect(func(result: int, status: int, _headers_value: PackedStringArray, body: PackedByteArray) -> void:
		var parsed: Variant = _parse_json_body(body)
		request.queue_free()
		print("ONE_LIFE_LOCAL_SESSION_RESPONSE result=%s status=%s" % [result, status])
		_trace_verification("local_session_response result=%s status=%s" % [result, status])
		if result != HTTPRequest.RESULT_SUCCESS or status == 0:
			if _start_local_runtime_if_available():
				_retry_local_session_after_start()
				return
			request_failed.emit("LOCAL_SERVICE_UNAVAILABLE", "无法连接本机服务；当前构建不包含本地开发启动能力")
			return
		if status < 200 or status >= 300 or not parsed is Dictionary:
			request_failed.emit("LOCAL_SESSION_UNAVAILABLE", "本机服务没有提供可用玩家会话，请检查启动方式")
			return
		if int(parsed.get("protocolVersion", 0)) != PlayerProtocol.VERSION:
			request_failed.emit("PROTOCOL_MISMATCH", "本机服务与客户端协议版本不一致")
			return
		access_token = str(parsed.get("accessToken", "")).strip_edges()
		if access_token.length() < 32:
			request_failed.emit("INVALID_SESSION", "本机服务返回了无效玩家会话")
			return
		print("ONE_LIFE_LOCAL_SESSION_READY")
		_trace_verification("local_session_ready")
		request_lives()
		request_character_catalogs()
	)
	var error := request.request(
		"%s/api/player/local-session" % api_base_url,
		PackedStringArray(["Accept: application/json"]),
		HTTPClient.METHOD_POST,
	)
	if error != OK:
		request.queue_free()
		if _start_local_runtime_if_available():
			_retry_local_session_after_start()
			return
		request_failed.emit("LOCAL_SERVICE_UNAVAILABLE", "无法连接本机服务：%s" % error_string(error))

func _start_local_runtime_if_available() -> bool:
	if local_runtime_started:
		return true
	if not OS.has_feature(LOCAL_RUNTIME_FEATURE) or OS.get_name() != "Windows":
		return false
	var project_root := resolve_local_project_root(OS.get_executable_path())
	if project_root.is_empty():
		request_failed.emit("LOCAL_RUNTIME_NOT_FOUND", "本地开发版无法定位项目启动器")
		return false
	var command := "npm.cmd --prefix \"%s\" run dev:player -- --client-pid %s" % [project_root, OS.get_process_id()]
	var runtime_process_id := OS.create_process(
		"cmd.exe",
		PackedStringArray(["/d", "/s", "/c", command]),
		false,
	)
	if runtime_process_id <= 0:
		request_failed.emit("LOCAL_RUNTIME_START_FAILED", "本地玩家服务启动器创建失败")
		return false
	local_runtime_started = true
	local_runtime_retry_count = 0
	print("ONE_LIFE_LOCAL_RUNTIME_STARTED pid=%s" % runtime_process_id)
	_trace_verification("local_runtime_started pid=%s" % runtime_process_id)
	status_changed.emit("正在启动本地玩家服务与存档数据库…")
	return true

func _retry_local_session_after_start() -> void:
	if local_runtime_retry_count >= LOCAL_RUNTIME_MAX_RETRIES:
		request_failed.emit("LOCAL_RUNTIME_START_TIMEOUT", "本地玩家服务在 20 秒内没有就绪，请查看 var/logs/player-runtime.log")
		return
	if local_runtime_retry_timer and is_instance_valid(local_runtime_retry_timer):
		return
	local_runtime_retry_count += 1
	_trace_verification("local_session_retry_scheduled retry=%s" % local_runtime_retry_count)
	local_runtime_retry_timer = Timer.new()
	local_runtime_retry_timer.one_shot = true
	local_runtime_retry_timer.wait_time = LOCAL_RUNTIME_RETRY_SECONDS
	add_child(local_runtime_retry_timer)
	local_runtime_retry_timer.timeout.connect(func() -> void:
		var completed_timer := local_runtime_retry_timer
		local_runtime_retry_timer = null
		completed_timer.queue_free()
		_trace_verification("local_session_retry_timeout retry=%s" % local_runtime_retry_count)
		request_local_session()
	)
	local_runtime_retry_timer.start()

func resolve_local_project_root(executable_path: String) -> String:
	var candidate := executable_path.get_base_dir().path_join("../../..").simplify_path()
	if not FileAccess.file_exists(candidate.path_join("package.json")):
		return ""
	if not FileAccess.file_exists(candidate.path_join("scripts/development/launchLocalPlayerRuntime.ts")):
		return ""
	return candidate

func _parse_json_body(body: PackedByteArray) -> Variant:
	var body_text := body.get_string_from_utf8().strip_edges()
	return JSON.parse_string(body_text) if not body_text.is_empty() else null

func _trace_verification(message: String) -> void:
	var trace_path := OS.get_environment("ONE_LIFE_VERIFICATION_TRACE_PATH").strip_edges()
	if trace_path.is_empty():
		return
	var trace_file := FileAccess.open(trace_path, FileAccess.READ_WRITE)
	if not trace_file:
		trace_file = FileAccess.open(trace_path, FileAccess.WRITE)
	if not trace_file:
		return
	trace_file.seek_end()
	trace_file.store_line("%s %s" % [Time.get_datetime_string_from_system(true), message])

func _headers() -> PackedStringArray:
	return PackedStringArray([
		"Authorization: Bearer %s" % access_token,
		"Content-Type: application/json",
		"Accept: application/json",
	])

func request_lives(auto_connect: bool = true) -> void:
	status_changed.emit("正在读取人生存档…")
	var request := HTTPRequest.new()
	add_child(request)
	request.request_completed.connect(func(_result: int, status: int, _headers_value: PackedStringArray, body: PackedByteArray) -> void:
		var parsed: Variant = _parse_json_body(body)
		request.queue_free()
		if status < 200 or status >= 300 or not parsed is Dictionary:
			request_failed.emit("LIFE_LIST_FAILED", _error_message(parsed, "无法读取人生存档"))
			return
		if int(parsed.get("protocolVersion", 0)) != PlayerProtocol.VERSION:
			request_failed.emit("PROTOCOL_MISMATCH", "服务端人生列表与客户端协议版本不一致")
			return
		var lives_value: Variant = parsed.get("lives", [])
		if not lives_value is Array:
			request_failed.emit("INVALID_RESPONSE", "人生列表不符合玩家协议")
			return
		life_list_received.emit(lives_value)
		if lives_value.is_empty():
			status_changed.emit("还没有人生存档")
			return
		if auto_connect:
			connect_life(select_default_life_id(lives_value))
	)
	var error := request.request("%s/api/player/lives" % api_base_url, _headers(), HTTPClient.METHOD_GET)
	if error != OK:
		request.queue_free()
		request_failed.emit("HTTP_START_FAILED", "无法启动人生列表请求：%s" % error_string(error))

func request_character_catalogs() -> void:
	status_changed.emit("正在读取角色创建目录…")
	var request := HTTPRequest.new()
	add_child(request)
	request.request_completed.connect(func(_result: int, status: int, _headers_value: PackedStringArray, body: PackedByteArray) -> void:
		var parsed: Variant = _parse_json_body(body)
		request.queue_free()
		if status < 200 or status >= 300 or not parsed is Dictionary:
			request_failed.emit("CHARACTER_CATALOGS_FAILED", _error_message(parsed, "无法读取角色创建目录"))
			return
		if int(parsed.get("protocolVersion", 0)) != PlayerProtocol.VERSION or not parsed.get("catalogs") is Dictionary:
			request_failed.emit("INVALID_RESPONSE", "角色创建目录不符合玩家协议")
			return
		character_catalogs_received.emit(parsed.catalogs)
	)
	var error := request.request("%s/api/player/catalogs/characters" % api_base_url, _headers(), HTTPClient.METHOD_GET)
	if error != OK:
		request.queue_free()
		request_failed.emit("HTTP_START_FAILED", "无法启动角色目录请求：%s" % error_string(error))

func create_life(payload: Dictionary) -> void:
	status_changed.emit("正在创建人生存档…")
	var request := HTTPRequest.new()
	add_child(request)
	request.request_completed.connect(func(_result: int, status: int, _headers_value: PackedStringArray, body: PackedByteArray) -> void:
		var parsed: Variant = _parse_json_body(body)
		request.queue_free()
		if status < 200 or status >= 300 or not parsed is Dictionary:
			request_failed.emit("LIFE_CREATE_FAILED", _error_message(parsed, "无法创建人生存档"))
			return
		if int(parsed.get("protocolVersion", 0)) != PlayerProtocol.VERSION or not parsed.get("life") is Dictionary:
			request_failed.emit("INVALID_RESPONSE", "新建人生回执不符合玩家协议")
			return
		life_created.emit(parsed)
	)
	var error := request.request(
		"%s/api/player/lives" % api_base_url,
		_headers(),
		HTTPClient.METHOD_POST,
		JSON.stringify(payload),
	)
	if error != OK:
		request.queue_free()
		request_failed.emit("HTTP_START_FAILED", "无法启动人生创建请求：%s" % error_string(error))

func update_character_appearance(character_id: String, appearance: Dictionary) -> void:
	if life_id.is_empty():
		request_failed.emit("NOT_CONNECTED", "尚未载入人生，无法保存角色外貌")
		return
	_request_player_json(
		"/api/player/lives/%s/characters/%s/appearance" % [life_id, character_id],
		HTTPClient.METHOD_PUT,
		{"appearance": appearance},
		"CHARACTER_APPEARANCE_FAILED",
		"无法保存角色可观察外貌",
		func(parsed: Dictionary) -> void:
			var profile: Variant = parsed.get("profile")
			if profile is Dictionary:
				character_appearance_updated.emit(profile)
	)

func request_navigation_debug() -> void:
	if life_id.is_empty():
		request_failed.emit("NOT_CONNECTED", "尚未载入人生，无法读取导航格")
		return
	_request_player_json(
		"/api/player/lives/%s/developer/navigation" % life_id,
		HTTPClient.METHOD_GET,
		null,
		"NAVIGATION_DEBUG_FAILED",
		"无法读取导航调试投影",
		func(parsed: Dictionary) -> void:
			var navigation: Variant = parsed.get("navigation")
			if navigation is Dictionary:
				navigation_debug_received.emit(navigation)
	)

func set_developer_time(time_of_day_minutes: int) -> void:
	if life_id.is_empty():
		request_failed.emit("NOT_CONNECTED", "尚未载入人生，无法调整全局时间")
		return
	_request_player_json(
		"/api/player/lives/%s/developer/time" % life_id,
		HTTPClient.METHOD_PUT,
		{"timeOfDayMinutes": time_of_day_minutes},
		"DEVELOPER_TIME_FAILED",
		"无法调整全局时间",
		func(parsed: Dictionary) -> void:
			var clock: Variant = parsed.get("clock")
			if clock is Dictionary:
				developer_time_changed.emit(clock)
	)

func generate_developer_character(generation: Dictionary, position_meters: Vector2) -> void:
	if life_id.is_empty():
		request_failed.emit("NOT_CONNECTED", "尚未载入人生，无法生成角色")
		return
	_request_player_json(
		"/api/player/lives/%s/developer/characters" % life_id,
		HTTPClient.METHOD_POST,
		{
			"generation": generation,
			"position": {"xMeters": position_meters.x, "yMeters": position_meters.y},
		},
		"DEVELOPER_CHARACTER_GENERATION_FAILED",
		"无法在选定位置生成角色",
		func(parsed: Dictionary) -> void:
			if int(parsed.get("protocolVersion", 0)) != PlayerProtocol.VERSION:
				request_failed.emit("PROTOCOL_MISMATCH", "生成角色回执与客户端协议版本不一致")
				return
			var snapshot_value: Variant = parsed.get("snapshot")
			var character_value: Variant = parsed.get("character")
			if not snapshot_value is Dictionary or not character_value is Dictionary:
				request_failed.emit("INVALID_RESPONSE", "生成角色回执不完整")
				return
			snapshot_received.emit(snapshot_value)
			developer_character_generated.emit(character_value)
	)

func request_developer_characters(offset: int, limit: int) -> void:
	if life_id.is_empty():
		request_failed.emit("NOT_CONNECTED", "尚未载入人生，无法读取角色")
		return
	_request_player_json(
		"/api/player/lives/%s/developer/managed-characters?offset=%d&limit=%d" % [life_id, offset, limit],
		HTTPClient.METHOD_GET, null,
		"DEVELOPER_CHARACTER_LIST_FAILED", "无法读取角色列表",
		func(parsed: Dictionary) -> void: developer_characters_received.emit(parsed)
	)

func generate_developer_character_batch(specification: Dictionary) -> void:
	_request_player_json(
		"/api/player/lives/%s/developer/character-batches" % life_id,
		HTTPClient.METHOD_POST, specification,
		"DEVELOPER_CHARACTER_BATCH_FAILED", "无法批量生成角色",
		func(parsed: Dictionary) -> void: developer_character_batch_generated.emit(parsed)
	)

func activate_developer_character(character_id: String, position_meters: Vector2) -> void:
	_request_player_json(
		"/api/player/lives/%s/developer/managed-characters/%s/activate" % [life_id, character_id],
		HTTPClient.METHOD_POST,
		{"position": {"xMeters": position_meters.x, "yMeters": position_meters.y}, "facingDegrees": 180},
		"DEVELOPER_CHARACTER_ACTIVATION_FAILED", "无法把角色放入地图",
		func(parsed: Dictionary) -> void:
			if parsed.get("snapshot") is Dictionary:
				snapshot_received.emit(parsed.snapshot)
			if parsed.get("character") is Dictionary:
				developer_character_activated.emit(parsed.character)
	)

func delete_developer_character(character_id: String) -> void:
	_request_player_json(
		"/api/player/lives/%s/developer/managed-characters/%s" % [life_id, character_id],
		HTTPClient.METHOD_DELETE, null,
		"DEVELOPER_CHARACTER_DELETE_FAILED", "无法删除角色",
		func(parsed: Dictionary) -> void:
			if parsed.get("snapshot") is Dictionary:
				snapshot_received.emit(parsed.snapshot)
			developer_character_deleted.emit(str(parsed.get("characterId", character_id)))
	)

func delete_developer_characters(character_ids: Array) -> void:
	_request_player_json(
		"/api/player/lives/%s/developer/managed-characters/batch-delete" % life_id,
		HTTPClient.METHOD_POST, {"characterIds": character_ids},
		"DEVELOPER_CHARACTER_BATCH_DELETE_FAILED", "无法批量删除角色",
		func(parsed: Dictionary) -> void:
			if parsed.get("snapshot") is Dictionary:
				snapshot_received.emit(parsed.snapshot)
			developer_characters_deleted.emit(parsed.get("characterIds", character_ids))
	)

func discover_developer_character_facet(character_id: String, facet_key: String) -> void:
	_request_player_json(
		"/api/player/lives/%s/developer/managed-characters/%s/discover-facet" % [life_id, character_id],
		HTTPClient.METHOD_POST, {"facetKey": facet_key},
		"DEVELOPER_CHARACTER_FACET_FAILED", "无法探查角色侧面",
		func(parsed: Dictionary) -> void: developer_character_facet_discovered.emit(parsed)
	)

func request_model_settings() -> void:
	_request_player_json(
		"/api/player/model-settings",
		HTTPClient.METHOD_GET,
		null,
		"MODEL_SETTINGS_FAILED",
		"无法读取 API 配置",
		func(parsed: Dictionary) -> void: model_settings_received.emit(parsed)
	)

func save_model_configuration(payload: Dictionary) -> void:
	_request_player_json(
		"/api/player/model-configuration",
		HTTPClient.METHOD_PUT,
		payload,
		"MODEL_CONFIGURATION_FAILED",
		"无法保存 API 配置",
		func(parsed: Dictionary) -> void: model_configuration_saved.emit(parsed)
	)

func request_model_catalog(payload: Dictionary) -> void:
	_request_player_json(
		"/api/player/model-catalog",
		HTTPClient.METHOD_POST,
		payload,
		"MODEL_CATALOG_FAILED",
		"无法读取模型列表",
		func(parsed: Dictionary) -> void: model_catalog_received.emit(parsed)
	)

func test_model_connection(payload: Dictionary) -> void:
	_request_player_json(
		"/api/player/model-connection-test",
		HTTPClient.METHOD_POST,
		payload,
		"MODEL_CONNECTION_FAILED",
		"API 连接测试失败",
		func(parsed: Dictionary) -> void: model_connection_tested.emit(parsed)
	)

func _request_player_json(
	path: String,
	method: HTTPClient.Method,
	payload: Variant,
	error_code: String,
	error_fallback: String,
	completed: Callable,
) -> void:
	if access_token.is_empty():
		request_failed.emit("SESSION_REQUIRED", "尚未取得玩家会话")
		return
	var request := HTTPRequest.new()
	add_child(request)
	request.request_completed.connect(func(result: int, status: int, _headers_value: PackedStringArray, body: PackedByteArray) -> void:
		var parsed: Variant = _parse_json_body(body)
		request.queue_free()
		if result != HTTPRequest.RESULT_SUCCESS or status < 200 or status >= 300 or not parsed is Dictionary:
			request_failed.emit(error_code, _error_message(parsed, error_fallback))
			return
		completed.call(parsed)
	)
	var body_text := "" if payload == null else JSON.stringify(payload)
	var error := request.request("%s%s" % [api_base_url, path], _headers(), method, body_text)
	if error != OK:
		request.queue_free()
		request_failed.emit("HTTP_START_FAILED", "%s：%s" % [error_fallback, error_string(error)])

func select_default_life_id(lives: Array) -> String:
	if not preferred_life_id.is_empty():
		for life_value in lives:
			if life_value is Dictionary and str(life_value.get("id", "")) == preferred_life_id:
				return preferred_life_id
	for life_value in lives:
		if life_value is Dictionary and str(life_value.get("status", "")) == "active":
			return str(life_value.get("id", ""))
	return str(lives[0].get("id", "")) if not lives.is_empty() and lives[0] is Dictionary else ""

func connect_life(next_life_id: String) -> void:
	if next_life_id.is_empty():
		request_failed.emit("INVALID_LIFE", "人生存档缺少 ID")
		return
	if next_life_id == life_id and socket.get_ready_state() == WebSocketPeer.STATE_OPEN:
		status_changed.emit("当前人生存档已载入")
		return
	if socket_started:
		socket.close(1000, "switch_life")
	socket_started = false
	subscribed = false
	reconnect_after_seconds = 0.0
	last_event_sequence = 0
	heartbeat_elapsed = 0.0
	life_id = next_life_id
	_start_socket()

func _start_socket() -> void:
	socket = WebSocketPeer.new()
	# 玩家快照包含完整人物身体、场景和对话状态，明显大于 WebSocketPeer
	# 默认的 64 KiB 入站缓冲。缓冲不足时 Godot 会以 1009 主动断开。
	socket.inbound_buffer_size = 8 * 1024 * 1024
	socket.max_queued_packets = 128
	socket.handshake_headers = _headers()
	var websocket_url := api_base_url.replace("https://", "wss://").replace("http://", "ws://") + "/api/player/events"
	var error := socket.connect_to_url(websocket_url)
	if error != OK:
		request_failed.emit("WEBSOCKET_CONNECT_FAILED", "无法连接当前世界：%s" % error_string(error))
		reconnect_after_seconds = 2.0
		return
	socket_started = true
	subscribed = false
	status_changed.emit("正在同步当前世界…")

func _process(delta: float) -> void:
	if not socket_started:
		if reconnect_after_seconds > 0.0:
			reconnect_after_seconds -= delta
			if reconnect_after_seconds <= 0.0 and not life_id.is_empty():
				_start_socket()
		return
	socket.poll()
	var state := socket.get_ready_state()
	if state == WebSocketPeer.STATE_OPEN:
		if not subscribed:
			_send({
				"type": "subscribe",
				"protocolVersion": PlayerProtocol.VERSION,
				"lifeId": life_id,
				"lastEventSequence": last_event_sequence if last_event_sequence > 0 else null,
			})
			subscribed = true
			status_changed.emit("当前世界已连接")
		var handled_packets := 0
		while socket.get_available_packet_count() > 0 and handled_packets < MAX_PACKETS_PER_FRAME:
			_handle_server_message(PlayerProtocol.parse_server_message(socket.get_packet().get_string_from_utf8()))
			handled_packets += 1
		heartbeat_elapsed += delta
		if heartbeat_elapsed >= 1.0:
			heartbeat_elapsed = 0.0
			send_command(PlayerProtocol.command("heartbeat"))
	elif state == WebSocketPeer.STATE_CLOSED:
		var close_code := socket.get_close_code()
		var close_reason := socket.get_close_reason()
		socket_started = false
		subscribed = false
		reconnect_after_seconds = 2.0
		status_changed.emit("连接中断（%s %s），正在重新同步…" % [close_code, close_reason])

func _handle_server_message(message: Dictionary) -> void:
	if message.has("eventSequence"):
		last_event_sequence = max(last_event_sequence, int(message.eventSequence))
	match str(message.get("type", "")):
		"snapshot":
			var value: Variant = message.get("snapshot")
			if value is Dictionary:
				_remember_current_life()
				snapshot_received.emit(value)
		"state_update":
			var state_update: Variant = message.get("state")
			if state_update is Dictionary:
				state_received.emit(state_update)
		"conversation_update":
			var conversation_update: Variant = message.get("update")
			if conversation_update is Dictionary and conversation_update.get("conversation") is Dictionary:
				conversation_received.emit(conversation_update.conversation)
		"command_result":
			command_completed.emit(message)
		"conversation_progress": conversation_progress.emit(message)
		"conversation_reply_preview": conversation_preview.emit(message)
		"error":
			var failed_command_id := str(message.get("commandId", ""))
			if not failed_command_id.is_empty():
				command_failed.emit(failed_command_id)
			request_failed.emit(str(message.get("code", "UNKNOWN_ERROR")), str(message.get("message", "世界连接返回错误")))

func send_command(command: Dictionary) -> void:
	if socket.get_ready_state() != WebSocketPeer.STATE_OPEN or life_id.is_empty():
		request_failed.emit("NOT_CONNECTED", "当前世界尚未连接")
		return
	_send({"type": "command", "lifeId": life_id, "command": command})

func _send(message: Dictionary) -> void:
	var error := socket.send_text(JSON.stringify(message))
	if error != OK:
		request_failed.emit("WEBSOCKET_SEND_FAILED", "无法发送玩家命令：%s" % error_string(error))

func _error_message(value: Variant, fallback: String) -> String:
	if value is Dictionary and value.get("error") is Dictionary:
		return str(value.error.get("message", fallback))
	return fallback

func _load_preferences() -> void:
	preferred_life_id = PLAYER_PREFERENCES.last_life_id()

func _remember_current_life() -> void:
	if life_id.is_empty() or life_id == preferred_life_id:
		return
	preferred_life_id = life_id
	var error := PLAYER_PREFERENCES.remember_life_id(life_id)
	if error != OK:
		request_failed.emit("PREFERENCE_SAVE_FAILED", "无法记住上次存档：%s" % error_string(error))

func close_session() -> void:
	if socket.get_ready_state() == WebSocketPeer.STATE_OPEN:
		send_command(PlayerProtocol.command("disconnect"))
		socket.close(1000, "client_exit")
