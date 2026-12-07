import MarkdownIt from 'markdown-it';

const markdown = new MarkdownIt({ html: false, linkify: false }).disable(
  'image',
);

export function renderStageMarkdown(content: string): string {
  return markdown.render(content);
}
