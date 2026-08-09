class_name PlayerPreferences
extends RefCounted

const PATH := "user://player_preferences.cfg"
const SESSION_SECTION := "session"
const DISPLAY_SECTION := "display"
const LAST_LIFE_KEY := "last_life_id"
const FULLSCREEN_KEY := "fullscreen"

static func _load() -> ConfigFile:
	var preferences := ConfigFile.new()
	preferences.load(PATH)
	return preferences

static func last_life_id() -> String:
	return str(_load().get_value(SESSION_SECTION, LAST_LIFE_KEY, ""))

static func remember_life_id(life_id: String) -> Error:
	var preferences := _load()
	preferences.set_value(SESSION_SECTION, LAST_LIFE_KEY, life_id)
	return preferences.save(PATH)

static func fullscreen_enabled() -> bool:
	return bool(_load().get_value(DISPLAY_SECTION, FULLSCREEN_KEY, false))

static func remember_fullscreen(enabled: bool) -> Error:
	var preferences := _load()
	preferences.set_value(DISPLAY_SECTION, FULLSCREEN_KEY, enabled)
	return preferences.save(PATH)
