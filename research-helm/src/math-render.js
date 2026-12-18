(() => {
  'use strict';

  const delimiters = {'$': '$', '$$': '$$', '\\(': '\\)', '\\[': '\\]'};
  const opener = /\$\$?|\\[([]/g;

  function escaped(source, index) {
    let cursor = index;
    while (cursor > 0 && source[cursor - 1] === '\\') cursor--;
    return (index - cursor) % 2 === 1;
  }

  function mathAt(source, start, opening, limit = source.length) {
    if (!opening || escaped(source, start) || (opening === '$' && source[start - 1] === '$')) return null;
    const display = opening === '$$' || opening === '\\[';
    const closing = delimiters[opening], first = start + opening.length;
    const lineEnd = display ? -1 : source.indexOf('\n', first);
    if (lineEnd >= 0) limit = Math.min(limit, lineEnd);
    if (opening === '$' && /\s/.test(source[first] || '')) return null;
    let end = source.indexOf(closing, first);
    while (end >= 0 && end + closing.length <= limit) {
      if (!escaped(source, end)) {
        if (opening === '$' && (source[end - 1] === '$' || source[end + 1] === '$')) return null;
        const tex = source.slice(first, end);
        if (opening === '$' && (/\s$/.test(tex) || /\d/.test(source[end + 1] || ''))) return null;
        return tex.trim() ? {tex, display, end: end + closing.length} : null;
      }
      end = source.indexOf(closing, end + closing.length);
    }
    return null;
  }

  function openingAt(source, start) {
    if (source[start] === '$') return source[start + 1] === '$' ? '$$' : '$';
    const pair = source.slice(start, start + 2);
    return pair === '\\(' || pair === '\\[' ? pair : null;
  }

  function typeset(math, compact = false) {
    const displayMode = math.display && !compact;
    try {
      const html = globalThis.katex.renderToString(math.tex, {displayMode, trust: false, maxSize: 50});
      return `<span class="overview-math${displayMode ? ' overview-math-display' : ''}">${html}</span>`;
    } catch (error) {
      if (error instanceof globalThis.katex.ParseError) return '';
      throw error;
    }
  }

  function renderText(element, compact = false) {
    const source = element.textContent;
    if (!source.includes('$') && !source.includes('\\')) return element;
    const matches = source.matchAll(opener);
    const fragment = document.createDocumentFragment();
    let end = 0;
    for (const match of matches) {
      if (match.index < end) continue;
      const math = mathAt(source, match.index, match[0]);
      if (!math) continue;
      const html = typeset(math, compact);
      if (!html) continue;
      const template = document.createElement('template');
      template.innerHTML = html;
      fragment.append(source.slice(end, match.index), template.content);
      end = math.end;
    }
    if (end) element.replaceChildren(fragment, source.slice(end));
    return element;
  }

  function markdown(parser) {
    parser.inline.ruler.before('escape', 'overview_math', (state, silent) => {
      const start = state.pos;
      if (state.src[start] !== '$' && state.src[start] !== '\\') return false;
      const math = mathAt(state.src, start, openingAt(state.src, start), state.posMax);
      if (!math) return false;
      if (!silent) {
        const token = state.push('overview_math', '', 0);
        token.meta = math;
        token.content = state.src.slice(start, math.end);
      }
      state.pos = math.end;
      return true;
    });
    parser.block.ruler.before('fence', 'overview_math_block', (state, start, end, silent) => {
      if (state.sCount[start] - state.blkIndent >= 4) return false;
      const offset = state.bMarks[start] + state.tShift[start];
      const opening = openingAt(state.src, offset);
      if (opening !== '$$' && opening !== '\\[') return false;
      let stop = start + 1;
      while (stop < end && (state.isEmpty(stop) || state.sCount[stop] >= state.blkIndent)) stop++;
      const source = state.getLines(start, stop, state.sCount[start], false);
      const math = mathAt(source, 0, opening);
      if (!math || !/^[^\S\n]*(?:\n|$)/.test(source.slice(math.end))) return false;
      if (silent) return true;
      state.line = start + source.slice(0, math.end).split('\n').length;
      const token = state.push('overview_math_block', '', 0);
      token.meta = math;
      token.content = source.slice(0, math.end);
      return true;
    }, {alt: ['paragraph', 'reference', 'blockquote', 'list']});
    const render = (tokens, index) => typeset(tokens[index].meta) || parser.utils.escapeHtml(tokens[index].content);
    parser.renderer.rules.overview_math = render;
    parser.renderer.rules.overview_math_block = (tokens, index) => render(tokens, index) + '\n';
  }

  globalThis.ResearchMath = {renderText, markdown};
})();
