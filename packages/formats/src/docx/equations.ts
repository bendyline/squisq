/** Word equations as a line of text, which loses their layout but not their meaning. */

import { getFirstChildElement } from './dom.js';

const ROOT = '\u221a';

/** `text`, in brackets when it is more than one number, letter or group. */
function grouped(text: string): string {
  return /^(?:[\p{L}\p{N}.]+|\([^()]*\))$/u.test(text) ? text : `(${text})`;
}

/** What an `m:oMath` says: `x^2`, `(a+b)/2`, `√(x+1)`. */
export function equationText(element: Element): string {
  const part = (parent: Element, name: string): string => {
    const found = getFirstChildElement(parent, name);
    return found ? equationText(found) : '';
  };
  const inside = (parent: Element): string =>
    Array.from(parent.children)
      .map((child) => equationText(child))
      .join('');

  switch (element.localName) {
    case 't':
      return element.textContent ?? '';
    case 'f':
      return `${grouped(part(element, 'num'))}/${grouped(part(element, 'den'))}`;
    case 'sSup':
      return `${part(element, 'e')}^${grouped(part(element, 'sup'))}`;
    case 'sSub':
      return `${part(element, 'e')}_${grouped(part(element, 'sub'))}`;
    case 'sSubSup':
      return `${part(element, 'e')}_${grouped(part(element, 'sub'))}^${grouped(part(element, 'sup'))}`;
    case 'rad': {
      const degree = part(element, 'deg');
      return `${degree && degree !== '2' ? `${degree}` : ''}${ROOT}${grouped(part(element, 'e'))}`;
    }
    case 'nary': {
      const props = getFirstChildElement(element, 'naryPr');
      const sign = props && getFirstChildElement(props, 'chr');
      const [from, to] = [part(element, 'sub'), part(element, 'sup')];
      return (
        // Word leaves the sign out when it is an integral.
        (sign?.getAttribute('m:val') ?? '\u222b') +
        (from ? `_${grouped(from)}` : '') +
        (to ? `^${grouped(to)}` : '') +
        ` ${part(element, 'e')}`
      );
    }
    case 'd': {
      const props = getFirstChildElement(element, 'dPr');
      const mark = (name: string, usual: string): string => {
        const found = props && getFirstChildElement(props, name);
        return found ? (found.getAttribute('m:val') ?? '') : usual;
      };
      const parts = Array.from(element.children)
        .filter((child) => child.localName === 'e')
        .map((child) => equationText(child));
      return `${mark('begChr', '(')}${parts.join(mark('sepChr', '|'))}${mark('endChr', ')')}`;
    }
    case 'm':
      return `[${Array.from(element.children)
        .filter((child) => child.localName === 'mr')
        .map((row) => Array.from(row.children).map(equationText).join(', '))
        .join('; ')}]`;
    default:
      return element.localName.endsWith('Pr') ? '' : inside(element);
  }
}
