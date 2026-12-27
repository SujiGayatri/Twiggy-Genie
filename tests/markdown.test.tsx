import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MarkdownMessage } from '../web/MarkdownMessage.js';

it('formats a GFM table after streamed fragments are joined', () => {
  const first = '## Picks\n\n| Dish | Price |\n';
  expect(renderToStaticMarkup(<MarkdownMessage text={first} />)).not.toContain('<table>');
  const html = renderToStaticMarkup(<MarkdownMessage text={first + '| --- | --- |\n| Dosa | ₹180 |'} />);
  expect(html).toContain('<h2>Picks</h2>');
  expect(html).toContain('aria-label="Scrollable table"');
  expect(html).toContain('<table>');
  expect(html).toContain('<td>₹180</td>');
});

it('renders lists, emphasis and safe links while excluding raw HTML and remote images', () => {
  const markdown = '**Popular**\n\n- Dosa\n\n1. Idli\n\n[Menu](https://example.com) [Unsafe](javascript:alert%281%29)\n\n<script>alert(1)</script>\n\n![Food](https://example.com/image.png)';
  const html = renderToStaticMarkup(<MarkdownMessage text={markdown} />);
  expect(html).toContain('<strong>Popular</strong>');
  expect(html).toContain('<ul>');
  expect(html).toContain('<ol>');
  expect(html).toContain('href="https://example.com"');
  for (const unsafe of ['<script', 'javascript:', '<img']) expect(html).not.toContain(unsafe);
});

it('hides a duplicate recommendation table and retains a separate conversational table', () => {
  const text = '| Dish | Price |\n| --- | --- |\n| Masala Dosa | ₹180 |\n\n| Step | What happens |\n| --- | --- |\n| 1 | Review your cart |';
  const html = renderToStaticMarkup(<MarkdownMessage text={text} recommendations={[{
    dishId: 'D1', name: 'Masala Dosa', restaurantName: 'Example Kitchen', pricePaise: 18000, etaMinutes: 25,
    kind: 'veg', spice: 'mild', spiceLevel: 1, allergens: [], constraints: {}, quantity: 1,
  }]} />);
  expect(html).not.toContain('Masala Dosa');
  expect(html).toContain('Review your cart');
  expect(html.match(/<table>/g)).toHaveLength(1);
});

it('hides a full duplicate dish list while retaining unrelated steps', () => {
  const text = 'Here are your picks.\n\n- Masala Dosa (D1) – ₹180\n\nNext steps:\n\n1. Review your cart';
  const html = renderToStaticMarkup(<MarkdownMessage text={text} recommendations={[{
    dishId: 'D1', name: 'Masala Dosa', restaurantName: 'Example Kitchen', pricePaise: 18000, etaMinutes: 25,
    kind: 'veg', spice: 'mild', spiceLevel: 1, allergens: [], constraints: {}, quantity: 1,
  }]} />);
  expect(html).not.toContain('Masala Dosa');
  expect(html).toContain('<ol>');
  expect(html).toContain('Review your cart');
});
