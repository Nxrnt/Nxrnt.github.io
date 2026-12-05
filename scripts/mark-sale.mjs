/* Reserve the sale banner's space in the HTML (run by the deploy workflow).
 *
 * The banner is filled in by js/main.js once data/sale.json loads, which is
 * after the first paint. If its space only appeared then, everything under
 * it would jump down (layout shift / CLS). So when the sale is on, this adds
 * class="has-sale" to <html>, and the CSS draws the (empty, fixed-height)
 * bar from the first paint. It also writes the end time as
 * data-sale-end="<ISO timestamp>", so the page doesn't rely on the next
 * deploy to take the bar away: a tiny inline script in <head> removes the
 * class before anything is drawn if the sale has ended (or the visitor
 * dismissed it this session), and main.js hides it if the countdown hits
 * zero while the page is open.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const sale = JSON.parse(readFileSync('data/sale.json', 'utf8'));

/* "ends" is London time, like parseLondonDatetime() in main.js */
function londonToUtc(str) {
  const [d, t = '00:00:00'] = str.trim().split(/[ T]/);
  const guess = Date.parse(`${d}T${t}Z`);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(guess).reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
  const asLondon = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
  return guess - (asLondon - guess);
}

const ends = sale?.ends ? londonToUtc(sale.ends) : Infinity;
const on   = Boolean(sale?.active) && ends > Date.now();

if (on) {
  const html = readFileSync('index.html', 'utf8');
  const end  = Number.isFinite(ends) ? ` data-sale-end="${new Date(ends).toISOString()}"` : '';
  const out  = html.replace(/<html lang="en-GB">/, `<html lang="en-GB" class="has-sale"${end}>`);
  if (out === html) throw new Error('mark-sale: <html lang="en-GB"> not found in index.html');
  writeFileSync('index.html', out);
}
console.log(`Sale banner ${on ? `on: space reserved, ends ${Number.isFinite(ends) ? new Date(ends).toISOString() : 'never'}` : 'off'}`);
