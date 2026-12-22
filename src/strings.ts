import { pick, type Language } from 'cortico/core/language.ts';

const zh = {
  title: '横杠消失',
  description: '只走 OpenAI Chat Completions 的模型供应商：不伪造横杠推理，支持拉取模型列表与上下文窗口。',
  extraHeaders: '附加请求头',
  extraBody: '附加请求体字段',
  endpointPath: '端点路径',
  endpointPathDescription: '相对供应地址；默认 /chat/completions。',
  endpointPathSlash: '端点路径必须以 / 开头',
  extraHeadersObject: '附加请求头必须是字符串到字符串的对象',
  extraBodyObject: '附加请求体字段必须是对象',
};

export const en: typeof zh = {
  title: 'Dash Gone',
  description: 'OpenAI Chat Completions provider that never invents a dash for missing reasoning; lists models with context windows.',
  extraHeaders: 'Extra headers',
  extraBody: 'Extra body fields',
  endpointPath: 'Endpoint path',
  endpointPathDescription: 'Relative to the base URL; default /chat/completions.',
  endpointPathSlash: 'Endpoint path must start with /',
  extraHeadersObject: 'Extra headers must be an object of strings',
  extraBodyObject: 'Extra body fields must be an object',
};

export type Text = typeof zh;

export function text(language: Language): Text {
  return pick(language, { zh, en });
}
