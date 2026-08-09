# 模型运行时与配置

> 文档性质：模型供应商预设、模型用途绑定、服务端凭据、Codex 订阅桥、模型目录与运行时切换的功能专题真值。  
> 当前状态：Vue 开发/运营后台与本机 Godot `Esc` API 配置均复用同一服务端预设、用途、目录和只读连接测试；Godot 不持久化或回显供应商凭据。Codex 订阅桥已完成首次人格升格和多角色真实回复验证；长对话延迟、缓存收益和公网账号级配置尚未完成。  
> 关联文档：提示组装、模型调用台账和缓存证据见 `docs/features/conversation/DEVELOPMENT.md`；公网权限和部署边界见 `docs/architecture/技术架构.md`。

## 当前真相（防漂·唯一权威）

- 现有 Vue 地图右侧模型按钮是开发/运营入口；当前本机 Godot `Esc → API 配置` 是玩家自配模型入口。两者复用同一 `ModelRuntimeManager` 和 PostgreSQL 真值，但 Godot 页面把一次保存同时绑定 `character_reply` 与 `action_translator`，避免只配置一半。
- 模型抽屉使用浅纸面、细边、紧凑双栏和低注释密度；它覆盖地图但不挤压 Canvas，关闭后不残留侧栏。
- 供应商预设与模型用途是两份不同真值：预设回答“怎样连接”，用途回答“哪类任务用哪个预设/模型”。
- 第一版用途固定为 `character_reply`（角色回复）与 `action_translator`（行动翻译）；行动翻译只有确定性解析失败时才调用。两个用途分别解析可用性、供应商和模型元数据，任何业务调用不得用角色回复用途的描述代替行动翻译用途。
- 预设与用途绑定由 PostgreSQL 保存，运行时在保存后原子刷新；浏览器状态只是投影。
- OpenAI-compatible API Key 使用 AES-256-GCM 服务端加密，接口只返回 `hasApiKey`，绝不返回明文或密文。
- Godot API 页面内置 OpenAI、DeepSeek、智谱 GLM、MiniMax、自定义 OpenAI-compatible 与 Codex 本机订阅模板；模板只提供可编辑连接起点，真实可用模型仍以“加载模型”的供应商目录和只读测试为准。
- 玩家 API 设置接口只在 `localBootstrapEnabled + loopback + 玩家 Bearer` 同时成立时开放；密钥只存在于当前表单与单次 HTTPS/回环请求中，保存后界面清空。当前数据库表仍是本机单用户共享真值，公网多用户开放前必须增加账号级预设/用途归属、额度、限流与权限，不能直接复用本入口。
- 开发环境的本机主密钥位于被 Git 忽略的 `var/secrets/`；生产环境使用 OpenAI-compatible 密钥前必须显式提供 `MODEL_CONFIG_MASTER_KEY`。
- 本地嵌入式 PostgreSQL 口令同样只保存在 `var/secrets/`；已有开发库从本机忽略文件读取，新的本地校验口令由运行时随机生成，源码不保存固定口令。
- Codex 订阅桥不收集或保存 API Key/access token；它以同盘硬链接共享 Codex 管理的 `auth.json`，并使用隔离的 `CODEX_HOME` 指令空间。
- 选择 Codex 本机订阅模板时，API 地址和 API Key 都应保持为空；保存的是真实模型选择、努力程度和两个用途绑定。客户端出现“已保存”只证明配置已持久化，真正可用仍以加载模型、测试连接和一次真实角色回复为准。
- Codex App Server 运行在空临时工作目录，禁用插件、Apps、浏览器、电脑能力、联网、动态工具和工作区根，只允许受控文本生成。
- Codex 模型目录来自当前登录态的 `model/list`，不硬编码账号私有模型；`default` 表示跟随当前账号默认模型。
- 订阅桥的结构化输出 schema 必须跟随调用用途动态生成：普通角色回复只要求 `reply + intentKey`；随机人物第一次升格还必须允许并要求 `personalityProfile`。固定成普通回复 schema 会让供应商成功返回后在服务端二次校验失败，外观上表现为“已保存但角色不回应”。
- “测试连接”只读取登录态/模型目录，不发起生成；真实生成、人物表达和缓存字段必须由用户主动测试后单独报告。
- “加载模型”后的目录按预设 ID 保存在浏览器运行态，只用于下拉选项和能力提示，不是新的配置真值；刷新后可重新加载，正式选择仍只由 PostgreSQL 的预设和用途记录决定。
- 预设默认模型必须从真实模型目录下拉选择；模型用途先选择预设，再加载该预设目录并选择覆盖模型。努力程度只展示所选模型声明支持的档位，切换预设或模型时清空旧覆盖，不能把不兼容配置悄悄带过去。
- 环境变量 OpenAI-compatible 配置继续作为尚未写入用途时的兼容回退；新配置的正式写入口包括 Vue 开发/运营后台和受限的本机 Godot API 页，正式真值均保存在 PostgreSQL。
- Windows 管理员终端下 `npm run dev` 会自动降权启动嵌入式 PostgreSQL，不再要求用户手动更换终端。

## 一、数据所有权

### 供应商预设

`model_provider_presets` 保存：

- 预设 ID 与名称；
- 供应商类型：`openai-compatible` 或 `codex-subscription`；
- HTTP API 地址（Codex 订阅桥恒为空）；
- API Key 密文（Codex 订阅桥恒为空）；
- 默认模型与超时；
- 创建/更新时间。

同名预设不允许并存。删除预设后，数据库外键把引用它的用途置空；运行时立即变为未配置，不能继续持有已删除凭据。

### 模型用途

`model_usage_settings` 只登记：

- `pipeline`：模型用途键；
- `presetId`：供应商预设引用，空值表示停用；
- `model`：可选模型覆盖，空值跟随预设；
- `reasoningEffort`：可选努力程度，空值跟随供应商默认。

业务调用点只声明用途，不读取 API Key、URL 或供应商分支。运行时按用途解析真实网关。

## 二、Vue 开发/运营后台配置边界

页面沿用琅嬛已经验证的信息分层，但不复制其历史 Agent 槽位和托管预设业务：

1. “供应商预设”页使用左侧预设列表与右侧配置表单；
2. “模型用途”页独立绑定角色回复和行动翻译；
3. Codex 订阅桥不显示 API Key 字段或“免密钥”解释卡，只保留加载模型、可选默认模型和只读测试连接；
4. OpenAI-compatible 显示 API 地址、密码输入、已保存密钥占位和服务端加密说明；
5. 模型用途按“预设 → 加载目录 → 模型 → 努力程度”联动，保存后即时刷新运行时，不要求重启服务；
6. 旧 Web 工作台继续只显示当前角色回复模型状态；它是开发/运营入口和迁移基线，不再是正式玩家主界面。

页面不得显示：API Key 明文/密文、Codex token、服务端内部路径、供应商原始错误堆栈或其他账号的配置。

## 三、Codex 订阅桥协议

### 登录与模型目录

1. 服务端启动 `codex app-server --stdio`；
2. 执行 `initialize` 与 `account/read`，只接受 `type=chatgpt`；
3. 分页调用 `model/list` 并过滤隐藏模型；
4. 把模型 ID、支持的努力程度和默认努力程度投影给 Vue 开发/运营后台；
5. 未登录、CLI 不存在、协议超时或模型目录失败均显式返回失败，不能伪装成空目录成功。

### 单次生成

1. `thread/start` 使用空临时目录、`approvalPolicy=never`、只读权限、空 workspace roots、空 environments、空动态工具；
2. 稳定角色资料、系统规则和输出协议进入 thread 指令；
3. 角色实际可见历史与本轮已验证事实进入文本输入；
4. `turn/start` 使用受控 JSON Schema，世界写入仍由“一生”代码校验；
5. 取消映射为 `turn/interrupt`，结束后尽力删除临时 thread；
6. App Server usage 映射到现有输入、输出和缓存读取台账。

订阅桥不能把 Codex 自带编码工具、MCP、网页搜索、图片生成或本机文件能力开放给角色。以后确需新增能力，必须另立受控协议和权限审查。

## 四、密钥与部署

- `MODEL_CONFIG_MASTER_KEY`：生产环境的 32 字节 Base64 主密钥；不得提交仓库或返回浏览器。
- `MODEL_CONFIG_KEY_PATH`：开发环境本机密钥文件位置，默认 `var/secrets/model-runtime.key`。
- `ONE_LIFE_EMBEDDED_POSTGRES_PASSWORD_PATH`：本地开发数据库口令文件，默认 `var/secrets/development-postgres-password`，不得提交仓库。
- `ONE_LIFE_CODEX_HOME`：可选 Codex 登录根目录覆盖；默认使用当前账号 `.codex`。
- `ONE_LIFE_CODEX_CLI_PATH`：可选 Codex 可执行文件覆盖；Windows 默认解析 npm 全局包的 vendor `codex.exe`。

生产部署若不具备本机交互式 Codex 登录态，不应选择 `codex-subscription`；应改用服务端 API 预设。公网普通用户不得让服务器借用运营者订阅执行任意请求，开放前必须补管理员权限、额度、限流和审计。

## 五、验证口径

- 配置页能创建、编辑、删除预设，删除后用途即时停用；
- Codex 预设不要求 API Key，接口也不保存任何 token；
- OpenAI-compatible 密钥保存后只显示 `hasApiKey=true`；
- 两个用途可以独立停用、选择预设、覆盖模型和努力程度；
- 加载目录后，预设默认模型和用途覆盖模型均使用真实下拉列表；用途努力程度只显示当前模型支持项，不能要求用户手敲模型 ID；
- 管理员终端运行 `npm run dev` 能自动降权并显示 Web/API 启动日志；
- Codex 只读连接能读取当前账号动态模型目录；
- 未真实生成前，只能报告“连接和目录已验证”，不能报告人物表达或缓存命中；
- 真实生成后，依据供应商 usage 分别报告输入、输出、缓存读取和缓存写入，不能用本地哈希代替。

---

## 历史（只读·可能已失效）

- 2026-08-06：新增本机 Godot `Esc` API 配置、常见供应商模板、目录/连接测试和双用途一次绑定；接口受 loopback/本地玩家门禁，密钥不回传，公网账号级归属仍待完成。
- 2026-08-05：参考琅嬛模型用途选择器，把预设默认模型、用途覆盖模型和努力程度改为动态目录联动下拉；目录缓存仍只是浏览器投影，保存真值未改变。
- 2026-08-03：模型配置主入口迁入地图右侧工具栏，改为向左展开的浅色宽抽屉；独立路由降为兼容入口，两处复用同一配置组件。
- 2026-08-03：新增 PostgreSQL 模型预设/用途、开发者配置页、API Key 服务端加密、动态运行时、Codex App Server 隔离桥和 Windows 自动降权启动；本机只读验证 ChatGPT 登录态与 7 个动态模型，未发起生成。
