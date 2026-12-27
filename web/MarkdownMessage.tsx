import { Children, isValidElement, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { DishRecommendation } from './types.js';

function markdownText(children: ReactNode): string {
  return Children.map(children, child => {
    if (isValidElement<{ children?: ReactNode }>(child)) return markdownText(child.props.children);
    return typeof child === 'string' ? child : '';
  })?.join(' ') ?? '';
}

export function MarkdownMessage({ text, recommendations = [] }: { text: string; recommendations?: DishRecommendation[] }) {
  function duplicatesCards(children: ReactNode) {
    const entries = Children.toArray(children).filter(child => isValidElement(child) && child.type === 'li');
    return entries.length > 0 && entries.every(entry => {
      const description = markdownText(entry).toLowerCase().replace(/\s+/g, ' ').trim();
      return recommendations.some(item => {
        const name = item.name.toLowerCase();
        if (description === name) return true;
        if (!description.startsWith(name)) return false;
        const details = description.slice(name.length).trimStart();
        return details.startsWith('(' + item.dishId.toLowerCase() + ')') ||
          details.startsWith('from ' + item.restaurantName.toLowerCase()) ||
          /^(?:[—–-]|:)\s*₹/.test(details);
      });
    });
  }
  return <div className="chat-markdown">
    <Markdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm]} components={{
      ul: ({ children }) => duplicatesCards(children) ? null : <ul>{children}</ul>,
      ol: ({ children, start }) => duplicatesCards(children) ? null : <ol start={start}>{children}</ol>,
      table: ({ children }) => {
        const visible = recommendations.length ? markdownText(children).toLowerCase() : '';
        const isMenu = /\b(?:dish|restaurant|item|meal|price|menu)\b/.test(visible) && recommendations.some(item =>
          visible.includes(item.name.toLowerCase()) || visible.includes(item.restaurantName.toLowerCase()));
        return isMenu ? null : <div className="chat-table-scroll" role="region" aria-label="Scrollable table" tabIndex={0}>
          <table>{children}</table>
        </div>;
      },
    }}>{text}</Markdown>
  </div>;
}
