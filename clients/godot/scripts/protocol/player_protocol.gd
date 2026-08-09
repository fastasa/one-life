class_name PlayerProtocol
extends RefCounted

const VERSION: int = 14

static func new_uuid() -> String:
	var bytes: PackedByteArray = Crypto.new().generate_random_bytes(16)
	bytes[6] = (bytes[6] & 0x0f) | 0x40
	bytes[8] = (bytes[8] & 0x3f) | 0x80
	var hex := ""
	for value in bytes:
		hex += "%02x" % value
	return "%s-%s-%s-%s-%s" % [hex.substr(0, 8), hex.substr(8, 4), hex.substr(12, 4), hex.substr(16, 4), hex.substr(20, 12)]

static func command(command_type: String, payload: Dictionary = {}) -> Dictionary:
	var result := {
		"protocolVersion": VERSION,
		"commandId": new_uuid(),
		"type": command_type,
	}
	result.merge(payload, true)
	return result

static func parse_server_message(text: String) -> Dictionary:
	var json := JSON.new()
	if json.parse(text) != OK:
		return {"type": "error", "code": "INVALID_JSON", "message": "服务端事件不是有效 JSON"}
	if not json.data is Dictionary:
		return {"type": "error", "code": "INVALID_MESSAGE", "message": "服务端事件必须是对象"}
	var message: Dictionary = json.data
	if int(message.get("protocolVersion", -1)) != VERSION:
		return {"type": "error", "code": "PROTOCOL_MISMATCH", "message": "客户端与服务端协议版本不一致"}
	if not message.has("type"):
		return {"type": "error", "code": "INVALID_MESSAGE", "message": "服务端事件缺少类型"}
	return message
