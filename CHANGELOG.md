# Changelog

## Unreleased

- 修复工具结果里的图片到不了模型的问题：Chat Completions 的 `role: "tool"` 行只带文本，
  现在把工具结果里的 `image_url` 部分挪到紧跟整组工具结果之后的一条 `user` 消息里
  （与 Coo Chat 路径的 `imagesAfterResults` 一致）。工具结果原有文字保留，纯图片结果以
  `[image]` 占位。此前图片留在 tool 行里会被上游代理（Our Free Model）整行当 JSON 文本处理而丢掉。

## 0.2.0

- 扩展显示名改为「横杠消失」（中文）/ “Dash Gone”（英文）；内部 provider id 仍是 `chat-plain`，
  已保存的端点不需要重建。
- 实现了 `listModels`：编辑器里的「拉取模型」按钮现在可用，`GET <baseUrl>/models` 的模型会
  进模型选择器；同时实现 `contextWindow`，把上游报的上下文窗口带回来，选模型时自动填入。
- 新增协议选项：端点路径（默认 `/chat/completions`）、附加请求头、附加请求体字段。
- 声明支持图片输入（`input: ["text", "image"]`）；端点勾选多模态后按框架的媒体路径发图，
  模型列表带 `input_modalities` 时选模型会自动切换该开关。
- 仍然不写入任何合成的 `reasoning_content`，不提供 `sendSyntheticReasoning` 一类的填充开关。

## 0.1.0

- First release.
- Provider module `chat-plain` on the OpenAI Chat Completions path.
- Never fabricates `reasoning_content` for assistant tool calls that have none
  (no placeholder `-` of the kind the built-in providers inject).
- Returns genuine recorded reasoning under the same rules as the Coo Chat path
  (`spec.thinking` + `context.keepPastThinking`).
- Text-only input; `reasoning_effort`, `temperature`, `max_tokens` and `tools`
  are sent only when provided.
