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
    const renderImage = parser.renderer.rules.image;
    parser.renderer.rules.image = (tokens, index, options, env, renderer) => {
      const image = tokens[index];
      const url = globalThis.ResearchImages.source(image.attrGet('src'), env.projectDirectory);
      if (!url) return parser.utils.escapeHtml(image.content);
      image.attrSet('src', url);
      image.attrSet('class', 'overview-content-image');
      image.attrSet('loading', 'lazy');
      image.attrSet('decoding', 'async');
      return renderImage(tokens, index, options, env, renderer);
    };
  }

  function render(body, source, projectDirectory) {
    if (parser) {
      try {
        body.innerHTML = parser.render(source, {projectDirectory});
        body.classList.add('comment-answer-markdown');
        body.querySelectorAll('img.overview-content-image').forEach(globalThis.ResearchImages.enablePreview);
        return;
      } catch (_) { /* Keep the answer readable if rendering fails. */ }
    }
    body.textContent = source;
  }

  // Index visible prose without rendering images, KaTeX or invisible link destinations.
  function searchText(source) {
    if (!parser) return source;
    try {
      const blocks = [];
      for (const token of parser.parse(source, {})) {
        if (token.type === 'inline') {
          blocks.push(token.children.map(part => {
            if (part.type === 'softbreak' || part.type === 'hardbreak') return '\n';
            if (part.type === 'image' || part.type === 'overview_math') return ' ';
            return part.content;
          }).join(''));
        } else if (token.type === 'fence' || token.type === 'code_block') blocks.push(token.content);
      }
      return blocks.join('\n');
    } catch (_) { return source; }
  }

  globalThis.ResearchReceiptMarkdown = {render, searchText};
})();
