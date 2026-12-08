import type { Element, RootContent } from 'hast';
import http from 'highlight.js/lib/languages/http';
import { common, createLowlight } from 'lowlight';
import type { CodeHighlighterPlugin, HighlightResult, HighlightToken } from 'streamdown';

// Only the languages a doc uses get a grammar; anything else stays plain text.
const LANGUAGES = [
  'ts',
  'tsx',
  'js',
  'jsx',
  'json',
  'css',
  'html',
  'xml',
  'bash',
  'sh',
  'shell',
  'http',
  'diff',
  'markdown',
  'md',
  'yaml',
  'yml',
];

const lowlight = createLowlight(common);
lowlight.register('http', http);

function classOf(element: Element): string | undefined {
  const className = element.properties.className;
  if (Array.isArray(className)) return className.join(' ') || undefined;
  return typeof className === 'string' && className !== '' ? className : undefined;
}

// Lowlight gives a HAST tree of spans with hljs-* classes. Streamdown's highlighter API wants one token list per
// line; the class is carried in htmlAttrs so the token colours stay in CSS and follow the light/dark theme.
function toResult(language: string, code: string): HighlightResult {
  const tokens: HighlightToken[][] = [[]];
  const push = (content: string, className?: string) => {
    const parts = content.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) tokens.push([]);
      if (part !== '' && className !== undefined) tokens[tokens.length - 1]?.push({ content: part, htmlAttrs: { className } });
      else if (part !== '') tokens[tokens.length - 1]?.push({ content: part });
    });
  };

  const walk = (nodes: RootContent[], inherited?: string) => {
    for (const node of nodes) {
      if (node.type === 'text') push(node.value, inherited);
      else if (node.type === 'element') walk(node.children, classOf(node) ?? inherited);
    }
  };

  walk(lowlight.highlight(language, code).children);
  return { tokens };
}

export const lowlightPlugin: CodeHighlighterPlugin = {
  name: 'shiki',
  type: 'code-highlighter',
  getSupportedLanguages: () => LANGUAGES,
  getThemes: () => ['github-light', 'github-dark'],
  supportsLanguage: supports,
  highlight: ({ code, language }) =>
    supports(language) ? toResult(language, code) : { tokens: code.split('\n').map((line) => (line === '' ? [] : [{ content: line }])) },
};

function supports(language: string): boolean {
  return LANGUAGES.includes(language) && lowlight.registered(language);
}
