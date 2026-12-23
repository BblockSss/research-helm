(() => {
  'use strict';

  function linkTarget(value) {
    // The App writes Windows file references as D:/… or /D:/… .
    const path = /^\/?[a-z]:\//i.test(value) ? `file:///${value.replace(/^\//, '')}` : value;
    try {
      const url = new URL(path, document.baseURI);
      if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
      if (location.protocol === 'file:' && url.protocol === 'file:' && !url.host && !url.pathname.startsWith('//')) {
        url.pathname = url.pathname.replace(/:\d+$/, '');
        return url.href;
      }
    } catch (_) { /* Leave malformed destinations as text. */ }
    return null;
  }

  const parser = globalThis.markdownit?.({html: false, linkify: false});
  if (parser) {
    parser.use(globalThis.ResearchMath.markdown);
    parser.validateLink = value => Boolean(linkTarget(value));
    parser.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
      const link = tokens[index];
      link.attrSet('href', linkTarget(link.attrGet('href')));
      link.attrSet('target', '_blank');
      link.attrSet('rel', 'noopener noreferrer');
      return renderer.renderToken(tokens, index, options);
    };
    // Private citations are inline Markdown tokens. Leave code, links, escaped
    // literals and answer text alone, even if they contain the same syntax.
    parser.inline.ruler.before('link', 'note_source', (state, silent) => {
      if (!state.env.note || state.linkLevel || state.src[state.pos] !== '[') return false;
      const match = /^\[\[(?:材料|source):[^\]\s]+\]\]/.exec(state.src.slice(state.pos, state.posMax));
      if (!match) return false;
      if (!silent) state.push('note_source', '', 0).content = match[0];
      state.pos += match[0].length;
      return true;
    });
    parser.renderer.rules.note_source = (tokens, index) =>
      '<span class="note-source">' + parser.utils.escapeHtml(tokens[index].content) + '</span>';
    const softbreak = parser.renderer.rules.softbreak;
    parser.renderer.rules.softbreak = (tokens, index, options, env, renderer) =>
      env.note ? '<br>\n' : softbreak(tokens, index, options, env, renderer);
    const renderImage = parser.renderer.rules.image;
    parser.renderer.rules.image = (tokens, index, options, env, renderer) => {
      const image = tokens[index];
      const src = image.attrGet('src');
      const url = env.note?.draftImage?.(src) ?? globalThis.ResearchImages.source(src, env.projectDirectory, env.note?.project);
      if (!url) {
        const alt = parser.utils.escapeHtml(image.content);
        return env.note ? '<span class="note-blocked-image">' + alt + '</span>' : alt;
      }
      image.attrSet('src', url);
      image.attrSet('class', 'overview-content-image');
      image.attrSet('loading', 'lazy');
      image.attrSet('decoding', 'async');
      return renderImage(tokens, index, options, env, renderer);
    };
  }

  function render(body, source, projectDirectory, note) {
    if (parser) {
      try {
        body.innerHTML = parser.render(source, {projectDirectory, note});
        if (note) body.querySelectorAll('.note-source').forEach(note.renderSource);
        body.classList.add('comment-answer-markdown');
        body.querySelectorAll('img.overview-content-image').forEach(globalThis.ResearchImages.enablePreview);
        return;
      } catch (_) { /* Keep the answer readable if rendering fails. */ }
    }
    body.textContent = source;
  }

  // Index visible prose without rendering images, KaTeX or invisible link destinations.
  function searchText(source, note) {
    if (!parser) return source;
    try {
      const blocks = [];
      for (const token of parser.parse(source, {note})) {
        if (token.type === 'inline') {
          blocks.push(token.children.map(part => {
            if (part.type === 'softbreak' || part.type === 'hardbreak') return '\n';
            if (part.type === 'note_source') return note.label(part.content);
            if (note && part.type === 'image' && !ResearchImages.source(part.attrGet('src'), null, note.project)) return part.content;
            if (part.type === 'image' || part.type === 'overview_math') return ' ';
            return part.content;
          }).join(''));
        } else if (token.type === 'fence' || token.type === 'code_block') blocks.push(token.content);
      }
      return blocks.join('\n');
    } catch (_) { return source; }
  }

  function noteImages(body, exact = false) {
    if (!parser || !body.includes('![')) return [];
    return parser.parse(body, {note:true}).flatMap(block => (block.children || [])
      .filter(token => token.type === 'image').map(token => {
        const src = token.attrGet('src'), parts = ResearchImages.imageParts(src);
        return parts && (!exact || parts.join('/') === src) ? parts : null;
      }).filter(Boolean));
  }

  function noteAliases(pairs) {
    return new Map(Array.isArray(pairs) ? pairs.filter(pair =>
      Array.isArray(pair) && pair.length === 2 && pair.every(id => typeof id === 'string' && id)) : []);
  }

  // Keep the author's Markdown byte-for-byte, including literal examples in
  // code. Only private records carry these bindings; neither node text nor a
  // shared material entry is changed to make a private citation work.
  function noteOrigins(record, destination, aliases = new Map()) {
    const result = {};
    const origin = record.image_project || record.project_id;
    if (origin !== destination && noteImages(record.body).some(([a,b]) => a !== 'data' || b !== 'images'))
      result.image_project = origin;
    const prior = noteAliases(record.source_aliases), next = new Map();
    for (const [, group] of record.body.matchAll(/\[\[(?:材料|source):([^\]\s]+)\]\]/g)) {
      for (const encoded of group.split(',')) {
        let key;
        try { key = decodeURIComponent(encoded); } catch (_) { continue; }
        const before = prior.get(key) || key, after = aliases.get(before) || before;
        if (key !== after) next.set(key, after);
      }
    }
    if (next.size) result.source_aliases = [...next];
    return result;
  }
  globalThis.ResearchReceiptMarkdown = {render, searchText, noteImages, noteOrigins, noteAliases};
})();
