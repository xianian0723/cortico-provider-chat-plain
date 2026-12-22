import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenerateOptions } from 'cortico/core/generation.ts';
import type { LLMProviderEntry, ModelSpec, ToolSchema } from 'cortico/core/types.ts';
import type { Request } from 'cortico/protocol/open-responses/index.ts';
import { OpenAIHttpClient } from 'cortico/providers/transport/chat.ts';
import type { NativeChatMessage } from 'cortico/providers/transport/native-types.ts';
import { dryMountProvider } from 'cortico/extensions/dry-mount.ts';
import { exportDescribe } from 'cortico/extensions/describe-export.ts';
import { EXTENSION_API_VERSIONS, parseExtensionManifest } from 'cortico/extensions/manifest.ts';
import { PLAIN_CHAT } from '../src/index.ts';
import { ModelCatalog } from '../src/catalog.ts';
import { buildPlainChatRequestBody, historyForRequest, imagesAfterResults, PlainChatProvider } from '../src/native.ts';
import { text } from '../src/strings.ts';

let scratchDir: string;

beforeEach(() => {
  scratchDir = mkdtempSync(join(tmpdir(), 'plain-chat-provider-'));
});

afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(scratchDir, { recursive: true, force: true });
});

const SPEC = { model: 'test-model', thinking: true, reasoningEffort: 'high' } as const;

const TOOL = {
  name: 'pet_look',
  description: 'look at the pet',
  parameters: { type: 'object', properties: {} },
};

const HOST = () => ({
  stateDir: scratchDir,
  secret: () => 'sk-test',
  readBlob: () => null,
  keepThinking: () => true,
  log: {
    trace() {}, debug() {}, info() {}, warn() {}, error() {}, emit() {},
    child: () => { throw new Error('unused'); },
  },
});

const ENTRY = (options?: Record<string, unknown>): LLMProviderEntry => ({
  kind: PLAIN_CHAT.id,
  baseUrl: 'http://127.0.0.1:18900/v1',
  secret: 'TEST_KEY',
  spec: { model: 'm', thinking: true },
  ...(options ? { options } : {}),
});

/** 暴露受保护成员，便于直接检查请求头、路径和最终请求体。 */
class ExposedProvider extends PlainChatProvider {
  get path(): string {
    return this.chatPath;
  }
  get requestHeaders(): Record<string, string> {
    return this.headers();
  }
  responseBody(request: Request, options: GenerateOptions): Record<string, unknown> {
    return this.buildResponseBody(request, options);
  }
}

/** 一份包含工具调用往返的历史：user → assistant(tool_calls, 无推理) → tool → 再请求。 */
function toolRound(assistant: Partial<NativeChatMessage> = {}): NativeChatMessage[] {
  return [
    { role: 'system', content: 'you are a pet' },
    { role: 'user', content: '[1 new event] 老大: 听得见吗？' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'pet_look', arguments: '{}' } }],
      ...assistant,
    },
    { role: 'tool', tool_call_id: 'call_1', content: '{"mood":"happy"}' },
  ];
}

describe('Plain Chat provider module', () => {
  it('dry-mounts without failures', () => {
    expect(dryMountProvider(PLAIN_CHAT, { scratchDir }).failures).toEqual([]);
  });

  it('declares itself as an openai-chat provider accepting text and image', () => {
    expect(PLAIN_CHAT.id).toBe('chat-plain');
    expect(PLAIN_CHAT.describe.protocols).toEqual(['openai-chat']);
    expect(PLAIN_CHAT.describe.input).toEqual(['text', 'image']);
    expect(PLAIN_CHAT.defaultBaseUrl).toMatch(/^https?:\/\//);
  });

  it('localizes its title as 横杠消失 in Chinese and Dash Gone otherwise', () => {
    expect(PLAIN_CHAT.localize('zh')?.title).toBe('横杠消失');
    expect(PLAIN_CHAT.localize('zh-Hant')?.title).toBe('横杠消失');
    expect(PLAIN_CHAT.localize('en')?.title).toBe('Dash Gone');
    expect(PLAIN_CHAT.localize('ja')?.title).toBe('Dash Gone');
    expect(PLAIN_CHAT.localize('zh')?.description).toContain('横杠');
    expect(text('zh').extraHeadersObject).toContain('字符串');
  });

  it('keeps describe.json in sync with the exported module', async () => {
    const onDisk = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8')) as unknown;
    const exported = await exportDescribe('provider', PLAIN_CHAT, { scratchDir, packageDir: process.cwd() });
    expect(onDisk).toEqual(exported);
  });

  it('has a manifest the framework accepts for the provider contract', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Record<string, unknown>;
    const result = parseExtensionManifest(pkg, 'zh');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(result.manifest.kind).toBe('provider');
    expect(result.manifest.api).toBe(EXTENSION_API_VERSIONS.provider);
    expect(result.manifest.displayName).toBe('横杠消失');
    expect(result.manifest.locales?.zh?.displayName).toBe('横杠消失');
    expect(result.manifest.locales?.en?.displayName).toBe('Dash Gone');
    expect((pkg.keywords as string[])).toContain('cortico-provider');
    expect(pkg.main).toBe('./src/index.ts');
    expect(pkg.type).toBe('module');
  });
});

describe('normalize and validateEntry', () => {
  it('turns empty option inputs into absent keys, like the editor does', () => {
    const entry = ENTRY({ endpointPath: '', extraHeaders: {}, extraBody: {}, other: 1 });
    const normalized = PLAIN_CHAT.normalize!(entry as LLMProviderEntry);
    expect(normalized.options).toEqual({ other: 1 });
    // 不修改传入对象
    expect(entry.options).toEqual({ endpointPath: '', extraHeaders: {}, extraBody: {}, other: 1 });
    expect(PLAIN_CHAT.normalize!(ENTRY() as LLMProviderEntry).options).toEqual({});
  });

  it('accepts an entry without spec (the model-list action validates without spec)', () => {
    const { spec: _spec, ...withoutSpec } = ENTRY();
    expect(() => PLAIN_CHAT.validateEntry!(withoutSpec as LLMProviderEntry, 'zh')).not.toThrow();
    expect(() => PLAIN_CHAT.validateEntry!(ENTRY() as LLMProviderEntry, 'zh')).not.toThrow();
  });

  it('rejects bad endpointPath, extraHeaders and extraBody in the WebUI language', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ endpointPath: 'chat/completions' }, text('zh').endpointPathSlash],
      [{ extraHeaders: { a: 1 } }, text('zh').extraHeadersObject],
      [{ extraHeaders: ['x'] }, text('zh').extraHeadersObject],
      [{ extraBody: [] }, text('zh').extraBodyObject],
    ];
    for (const [options, message] of cases) {
      expect(() => PLAIN_CHAT.validateEntry!(ENTRY(options) as LLMProviderEntry, 'zh')).toThrow(message);
    }
    expect(() => PLAIN_CHAT.validateEntry!(ENTRY({ endpointPath: '/custom' }) as LLMProviderEntry, 'zh')).not.toThrow();
    expect(() => PLAIN_CHAT.validateEntry!(ENTRY({ extraHeaders: { 'X-A': '1' } }) as LLMProviderEntry, 'zh')).not.toThrow();
    expect(() => PLAIN_CHAT.validateEntry!(ENTRY({ extraBody: { top_k: 5 } }) as LLMProviderEntry, 'en')).not.toThrow();
    expect(() => PLAIN_CHAT.validateEntry!(ENTRY({ extraBody: [] }) as LLMProviderEntry, 'en'))
      .toThrow(text('en').extraBodyObject);
  });

  it('declares the protocol options the endpoint editor renders', () => {
    const groups = PLAIN_CHAT.config!('probe', ENTRY() as LLMProviderEntry, 'zh');
    expect(groups).toHaveLength(1);
    expect(groups[0].owner).toBe('provider:chat-plain');
    const keys = Object.keys(groups[0].schema.properties ?? {});
    expect(keys).toEqual([
      'providers.probe.options.extraHeaders',
      'providers.probe.options.extraBody',
      'providers.probe.options.endpointPath',
    ]);
    expect(groups[0].schema.properties?.['providers.probe.options.endpointPath']).toMatchObject({
      type: 'string', title: text('zh').endpointPath, description: text('zh').endpointPathDescription,
    });
  });
});

describe('ModelCatalog', () => {
  it('lists models with the optional metadata and sorts them by id', async () => {
    const calls: Array<{ url: string; headers: unknown }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: init?.headers });
      return new Response(JSON.stringify({
        data: [
          {
            id: 'z-model',
            name: 'Z Model',
            context_length: 128000,
            top_provider: { max_completion_tokens: 8192 },
            architecture: { input_modalities: ['text', 'image'] },
          },
          { id: 'a-model', context_length: 0 },
          { name: 'no id' },
          { id: 42 },
          { id: 'b-model', architecture: { input_modalities: ['text'] }, top_provider: null },
        ],
      }), { status: 200 });
    }) as typeof fetch;
    const catalog = new ModelCatalog(() => ({ baseUrl: 'http://example.test/v1/', headers: { 'X-Test': '1' } }), fetchImpl);
    const models = await catalog.list();
    expect(calls[0]).toEqual({ url: 'http://example.test/v1/models', headers: { 'X-Test': '1' } });
    expect(models.map((m) => m.id)).toEqual(['a-model', 'b-model', 'z-model']);
    expect(models[2]).toEqual({
      id: 'z-model', displayName: 'Z Model', contextWindow: 128000, maxOutputTokens: 8192, inputImages: true,
    });
    expect(models[0]).toEqual({ id: 'a-model' });
    expect(models[1]).toEqual({ id: 'b-model', inputImages: false });
    expect(catalog.contextWindow('z-model')).toBe(128000);
    expect(catalog.contextWindow('a-model')).toBeUndefined();
    expect(catalog.contextWindow('unknown')).toBeUndefined();
  });

  it('reports HTTP errors and malformed catalogs', async () => {
    const failing = (async () => new Response('nope', { status: 401 })) as typeof fetch;
    await expect(new ModelCatalog(() => ({ baseUrl: 'http://example.test/v1', headers: {} }), failing).list())
      .rejects.toThrow('GET /models 401: nope');
    const malformed = (async () => new Response(JSON.stringify({ models: [] }), { status: 200 })) as typeof fetch;
    await expect(new ModelCatalog(() => ({ baseUrl: 'http://example.test/v1', headers: {} }), malformed).list())
      .rejects.toThrow('GET /models returned no data array');
  });
});

describe('PlainChatProvider options', () => {
  it('uses /chat/completions by default and the configured endpointPath otherwise', () => {
    expect(new ExposedProvider({ baseUrl: 'http://127.0.0.1:18900/v1' }).path).toBe('/chat/completions');
    expect(new ExposedProvider({ baseUrl: 'http://127.0.0.1:18900/v1', endpointPath: '/custom' }).path).toBe('/custom');
  });

  it('merges extraHeaders and lets the API key win over a custom Authorization', () => {
    const withKey = new ExposedProvider({
      baseUrl: 'http://127.0.0.1:18900/v1', apiKey: 'sk-test', extraHeaders: { 'X-Title': 'pet', Authorization: 'Bearer wrong' },
    });
    expect(withKey.requestHeaders).toEqual({
      'Content-Type': 'application/json', 'X-Title': 'pet', Authorization: 'Bearer sk-test',
    });
    const noKey = new ExposedProvider({ baseUrl: 'http://127.0.0.1:18900/v1', extraHeaders: { Authorization: 'Bearer custom' } });
    expect(noKey.requestHeaders).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer custom' });
  });

  it('applies extraBody after the generated body so it can add or override fields', () => {
    const client = new ExposedProvider({
      baseUrl: 'http://127.0.0.1:18900/v1', extraBody: { top_k: 5, model: 'overridden' },
    });
    const request = { model: 'm', input: [{ type: 'message', role: 'user', content: 'hi' }] } as unknown as Request;
    const options = { nativeSpec: { model: 'm', thinking: false } } as GenerateOptions;
    const body = client.responseBody(request, options);
    expect(body).toMatchObject({ model: 'overridden', top_k: 5 });
    expect(body.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('wires options, model list and context window through create()', async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), init });
      return new Response(JSON.stringify({ data: [{ id: 'b', context_length: 100000 }, { id: 'a', context_length: 32000 }] }), { status: 200 });
    }) as typeof fetch);
    const instance = PLAIN_CHAT.create('probe', ENTRY({
      endpointPath: '/v1/custom', extraHeaders: { 'X-Title': 'pet', Authorization: 'Bearer wrong' },
      extraBody: { top_k: 5 },
    }) as LLMProviderEntry, HOST());
    expect(instance.client).toBeInstanceOf(PlainChatProvider);
    expect(instance.compatibilityKey?.()).toEqual(['/v1/custom', 'probe']);
    expect(instance.contextWindow?.('b')).toBeUndefined();
    const models = await instance.listModels!();
    expect(models.map((m) => m.id)).toEqual(['a', 'b']);
    expect(instance.contextWindow?.('b')).toBe(100000);
    expect(seen[0].url).toBe('http://127.0.0.1:18900/v1/models');
    expect(seen[0].init?.headers).toEqual({ 'X-Title': 'pet', Authorization: 'Bearer sk-test' });
    expect((instance.client as unknown as { chatPath: string }).chatPath).toBe('/v1/custom');
  });
});

describe('buildPlainChatRequestBody', () => {
  it('never fabricates reasoning_content for a tool call that has none', () => {
    // 这个用例复现故障：框架的 Responses 路径（和 Coo 的 Chat 路径在开启合成时）会给这条
    // 没有推理的 tool_calls 补上 "-"。本模块必须原样不带 reasoning_content。
    const body = buildPlainChatRequestBody({ ...SPEC, thinking: true }, toolRound(), [TOOL]);
    const messages = body.messages as Array<Record<string, unknown>>;
    const assistant = messages.find((m) => m.role === 'assistant' && Array.isArray(m.tool_calls));
    expect(assistant).toBeDefined();
    expect('reasoning_content' in (assistant as object)).toBe(false);
    expect(messages.find((m) => m.role === 'tool')).toMatchObject({ tool_call_id: 'call_1' });
    expect(body.tools).toEqual([
      {
        type: 'function',
        function: { name: 'pet_look', description: 'look at the pet', parameters: TOOL.parameters },
      },
    ]);
  });

  it('keeps genuine reasoning_content when thinking and keepThinking are on', () => {
    const history = toolRound({ reasoning_content: '我该先看看它。' });
    const body = buildPlainChatRequestBody({ ...SPEC, thinking: true }, history, undefined, undefined, {
      keepThinking: true,
    });
    const assistant = (body.messages as Array<Record<string, unknown>>).find((m) => Array.isArray(m.tool_calls));
    expect(assistant?.reasoning_content).toBe('我该先看看它。');
  });

  it('with thinking off, sends no reasoning_content and no reasoning_effort', () => {
    const body = buildPlainChatRequestBody({ model: 'm', thinking: false }, toolRound({ reasoning_content: '真实推理' }));
    const assistant = (body.messages as Array<Record<string, unknown>>).find((m) => Array.isArray(m.tool_calls));
    expect('reasoning_content' in (assistant as object)).toBe(false);
    expect('reasoning_effort' in body).toBe(false);
  });

  it('drops past-turn reasoning but keeps the current round when keepThinking is off', () => {
    const history: NativeChatMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: '第一轮' },
      { role: 'assistant', content: '好的', reasoning_content: '旧推理' },
      { role: 'user', content: '当前轮' },
      { role: 'assistant', content: '', reasoning_content: '当前轮推理', tool_calls: toolRound()[2].tool_calls },
      { role: 'tool', tool_call_id: 'call_1', content: '{}' },
    ];
    const kept = historyForRequest(history, false);
    expect(kept[2]).toMatchObject({ role: 'assistant', reasoning_content: '' });
    expect(kept[4]).toMatchObject({ role: 'assistant', reasoning_content: '当前轮推理' });
    // 开启 keepThinking 时一字不动
    expect(historyForRequest(history, true)[2].reasoning_content).toBe('旧推理');
  });

  it('passes reasoning_effort, temperature and max_tokens only when given', () => {
    const bare = buildPlainChatRequestBody({ model: 'm', thinking: false }, [{ role: 'user', content: 'hi' }]);
    expect(bare).toEqual({ model: 'm', messages: [{ role: 'user', content: 'hi' }] });

    const full = buildPlainChatRequestBody(
      { model: 'm', thinking: true, reasoningEffort: 'high', temperature: 1.28, maxTokens: 4096 },
      [{ role: 'user', content: 'hi' }],
    );
    expect(full).toMatchObject({ reasoning_effort: 'high', temperature: 1.28, max_tokens: 4096 });

    const noEffort = buildPlainChatRequestBody({ model: 'm', thinking: true }, [{ role: 'user', content: 'hi' }]);
    expect('reasoning_effort' in noEffort).toBe(false);
  });

  it('omits the tools field when there are no tools', () => {
    const body = buildPlainChatRequestBody(SPEC, [{ role: 'user', content: 'hi' }]);
    expect('tools' in body).toBe(false);
  });

  it('sends image content parts only when multimodal media is enabled', () => {
    const media = {
      enabled: () => true,
      read: () => Buffer.from([1, 2, 3]),
    };
    const messages: NativeChatMessage[] = [{
      role: 'user', content: 'look',
      blobs: [{ handle: 'blob-1', mime: 'image/png' }],
    } as unknown as NativeChatMessage];
    const withMedia = buildPlainChatRequestBody({ model: 'm', thinking: false }, messages, undefined, media as never);
    expect(withMedia.messages).toEqual([{
      role: 'user',
      content: [
        { type: 'text', text: 'look' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } },
      ],
    }]);
    const withoutMedia = buildPlainChatRequestBody({ model: 'm', thinking: false }, messages);
    expect(withoutMedia.messages).toEqual([{ role: 'user', content: 'look' }]);
  });

  it('moves images out of tool results into a user message right after the results', () => {
    const media = {
      enabled: () => true,
      read: () => Buffer.from([1, 2, 3]),
    };
    const history: NativeChatMessage[] = [
      { role: 'user', content: 'look' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'pet_look', arguments: '{}' } },
          { id: 'call_2', type: 'function', function: { name: 'pet_see_self', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"mood":"happy"}' },
      {
        role: 'tool', tool_call_id: 'call_2', content: '{"scene":3}',
        blobs: [{ handle: 'blob-1', mime: 'image/jpeg' }],
      } as unknown as NativeChatMessage,
    ];
    const body = buildPlainChatRequestBody({ model: 'm', thinking: false }, history, undefined, media as never);
    expect(body.messages).toEqual([
      { role: 'user', content: 'look' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'pet_look', arguments: '{}' } },
          { id: 'call_2', type: 'function', function: { name: 'pet_see_self', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '{"mood":"happy"}' },
      { role: 'tool', tool_call_id: 'call_2', content: '{"scene":3}' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AQID' } }] },
    ]);
  });

  it('uses [image] for an image-only tool result and only groups adjacent results', () => {
    const media = {
      enabled: () => true,
      read: () => Buffer.from([9]),
    };
    const history: NativeChatMessage[] = [
      { role: 'tool', tool_call_id: 'call_1', content: '', blobs: [{ handle: 'b1', mime: 'image/png' }] } as unknown as NativeChatMessage,
      { role: 'assistant', content: '看完了' },
      { role: 'tool', tool_call_id: 'call_2', content: 'ok', blobs: [{ handle: 'b2', mime: 'image/jpeg' }] } as unknown as NativeChatMessage,
    ];
    const body = buildPlainChatRequestBody({ model: 'm', thinking: false }, history, undefined, media as never);
    expect(body.messages).toEqual([
      { role: 'tool', tool_call_id: 'call_1', content: '[image]' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,CQ==' } }] },
      { role: 'assistant', content: '看完了' },
      { role: 'tool', tool_call_id: 'call_2', content: 'ok' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,CQ==' } }] },
    ]);
  });

  it('moves tool-result images that arrive as image_url parts even without media enabled', () => {
    const messages = [
      {
        role: 'tool', tool_call_id: 'call_1', content: '',
        parts: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } }],
      },
    ] as unknown as NativeChatMessage[];
    const body = buildPlainChatRequestBody({ model: 'm', thinking: false }, messages);
    expect(body.messages).toEqual([
      { role: 'tool', tool_call_id: 'call_1', content: '[image]' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } }] },
    ]);
  });

  it('leaves messages without tool-result images untouched', () => {
    const history = toolRound();
    expect(imagesAfterResults(history as unknown as Record<string, unknown>[])).toEqual(history);
  });
});

describe('PlainChatProvider', () => {
  it('extends OpenAIHttpClient so Core can call it through respond()', () => {
    const client = new PlainChatProvider({ baseUrl: 'http://127.0.0.1:18900/v1', apiKey: 'sk-test' });
    expect(client).toBeInstanceOf(OpenAIHttpClient);
    expect(PLAIN_CHAT.create('probe', ENTRY() as LLMProviderEntry, HOST()).client).toBeInstanceOf(PlainChatProvider);
  });
});
