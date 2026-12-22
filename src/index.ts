/**
 * 包入口：默认导出 `ProviderModule`，加载器按 `cortico.kind === 'provider'` 认它。
 *
 * “横杠消失”（内部 id 仍为 `chat-plain`）是一种只走 OpenAI Chat Completions 的方言：
 * 它和框架自带 Chat 路径一样回传历史，但当某轮 assistant 带 `tool_calls` 而没有
 * `reasoning_content` 时，不替它编一个占位推理文本（框架的 Responses 路径与部分 Chat
 * 实现会填 "-"，模型因此把事件读成空）。真实记录下来的推理是否回传由
 * `host.keepThinking()`（即 `context.keepPastThinking`）与本次请求的 thinking 开关决定。
 *
 * 模块不记任何厂商事实：模型名、价目、密钥都在部署的端点条目里。
 */
import type { ConfigGroup } from 'cortico/core/config-schema.ts';
import type { Language } from 'cortico/core/language.ts';
import type { LLMProviderEntry } from 'cortico/core/types.ts';
import type { ProviderModule } from 'cortico/providers/base.ts';
import { isContextOverflow } from 'cortico/providers/transport/errors.ts';
import { ModelCatalog } from './catalog.ts';
import { PlainChatProvider, type PlainChatOptions } from './native.ts';
import { text } from './strings.ts';

/** 空字符串与空对象是编辑器里的“未设置”，不发给上游。 */
function normalizePlainChat(entry: LLMProviderEntry): LLMProviderEntry {
  const options: Record<string, unknown> = { ...entry.options };
  if (options.endpointPath === '') delete options.endpointPath;
  for (const key of ['extraHeaders', 'extraBody'] as const) {
    const value = options[key];
    if (value && typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length) delete options[key];
  }
  return { ...entry, options };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function plainChatOptions(entry: LLMProviderEntry): PlainChatOptions {
  return (entry.options ?? {}) as PlainChatOptions;
}

/** 协议区的三个可选字段，显示在端点编辑器的「连接协议」块里。 */
function protocolConfig(name: string, entry: LLMProviderEntry, language: Language): ConfigGroup[] {
  const S = text(language);
  return [{
    id: `llm.${entry.kind}.${name}.protocol`,
    owner: `provider:${entry.kind}`,
    schema: {
      type: 'object',
      title: name,
      properties: {
        [`providers.${name}.options.extraHeaders`]: { type: 'object', title: S.extraHeaders },
        [`providers.${name}.options.extraBody`]: { type: 'object', title: S.extraBody },
        [`providers.${name}.options.endpointPath`]: {
          type: 'string', title: S.endpointPath, description: S.endpointPathDescription, 'x-hot': true,
        },
      },
    },
  }];
}

const PLAIN_CHAT = {
  id: 'chat-plain',
  title: 'Dash Gone',
  description: 'OpenAI Chat Completions without fabricated reasoning_content for tool calls that have none.',
  describe: { protocols: ['openai-chat'], auth: ['api-key'], local: false, input: ['text', 'image'] },
  localize: (language) => ({ title: text(language).title, description: text(language).description }),
  defaultBaseUrl: 'http://127.0.0.1:8080/v1',
  reasoningTiers: [],
  serviceTiers: [],
  normalize: normalizePlainChat,
  config: protocolConfig,
  validateEntry: (entry, language) => {
    const S = text(language);
    const options = plainChatOptions(entry);
    if (options.endpointPath !== undefined
      && (typeof options.endpointPath !== 'string' || !options.endpointPath.startsWith('/')))
      throw new Error(S.endpointPathSlash);
    if (options.extraHeaders !== undefined && (!isPlainObject(options.extraHeaders)
      || Object.values(options.extraHeaders).some((value) => typeof value !== 'string')))
      throw new Error(S.extraHeadersObject);
    if (options.extraBody !== undefined && !isPlainObject(options.extraBody)) throw new Error(S.extraBodyObject);
  },
  contextOverflow: isContextOverflow,
  create(name, entry, host) {
    const options = plainChatOptions(entry);
    // 密钥按端点条目里写的环境变量名取：进程环境优先，否则读该端点目录的 .env。
    const apiKey = entry.secret ? host.secret(entry.secret) : undefined;
    const authHeaders = (): Record<string, string> => ({
      ...options.extraHeaders,
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    });
    const catalog = new ModelCatalog(() => ({ baseUrl: entry.baseUrl, headers: authHeaders() }));
    return {
      listModels: () => catalog.list(),
      contextWindow: (model) => catalog.contextWindow(model),
      compatibilityKey: () => [options.endpointPath ?? '/chat/completions', name],
      client: new PlainChatProvider({
        baseUrl: entry.baseUrl,
        apiKey,
        endpointPath: options.endpointPath,
        extraHeaders: options.extraHeaders,
        extraBody: options.extraBody,
        log: host.log,
        media: { enabled: () => entry.multimodal === true, read: host.readBlob },
        keepThinking: () => host.keepThinking(),
      }),
    };
  },
} satisfies ProviderModule;

export default PLAIN_CHAT;
export { PLAIN_CHAT };
