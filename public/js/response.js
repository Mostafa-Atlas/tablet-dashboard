const DashboardResponse = (() => {
  const card = document.getElementById('response-card');
  const form = document.getElementById('response-form');
  const input = document.getElementById('response-input');
  const empty = document.getElementById('response-empty');
  const preview = document.getElementById('response-preview');
  const source = document.getElementById('response-source');
  const toggle = document.getElementById('response-source-toggle');
  const clear = document.getElementById('response-clear');
  const status = document.getElementById('response-status');
  const limit = 128 * 1024;
  const renderer = typeof window.markdownit === 'function' ? window.markdownit({ html: false }) : null;

  if (renderer) {
    const defaultValidate = renderer.validateLink;
    renderer.validateLink = url => /^https?:\/\//i.test(url) && defaultValidate(url);
    renderer.renderer.rules.link_open = (tokens, index, options, env, self) => {
      tokens[index].attrSet('target', '_blank');
      tokens[index].attrSet('rel', 'noopener noreferrer');
      return self.renderToken(tokens, index, options);
    };
    renderer.renderer.rules.image = (tokens, index, options, env, self) => {
      const token = tokens[index];
      const label = self.renderInlineAsText(token.children, options, env) || 'Image';
      const escape = renderer.utils.escapeHtml;
      return `<a href="${escape(token.attrGet('src'))}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`;
    };
  }
  let response = '';
  let sourceView = false;
  let revision = 0;

  function report(message = '') {
    status.textContent = message;
    status.hidden = !message;
  }

  function updateView() {
    const hasResponse = Boolean(response);
    empty.hidden = hasResponse || !form.hidden;
    preview.hidden = !hasResponse || sourceView || !renderer;
    source.hidden = !hasResponse || (renderer && !sourceView);
    toggle.hidden = !hasResponse || !renderer;
    toggle.setAttribute('aria-pressed', String(sourceView));
    clear.hidden = !hasResponse;
  }

  function show(text) {
    if (!text || !text.trim()) {
      report('Paste or share the text of a ChatGPT response.');
      return false;
    }
    if (text.length > limit) {
      report('This response is too long. Share up to 131,072 characters at a time.');
      return false;
    }
    revision++;
    response = text;
    sourceView = false;
    source.textContent = text;
    if (renderer) preview.innerHTML = renderer.render(text);
    form.hidden = true;
    input.value = '';
    updateView();
    report(renderer ? '' : 'Markdown preview is unavailable. Showing the source.');
    return true;
  }

  document.getElementById('response-paste').onclick = async () => {
    const attempt = ++revision;
    let text;
    try { text = await navigator.clipboard?.readText(); } catch { /* The manual paste field remains available. */ }
    if (attempt !== revision) return;
    if (text && show(text)) return;
    form.hidden = false;
    updateView();
    input.focus();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (show(input.value)) document.getElementById('response-paste').focus();
  };
  document.getElementById('response-cancel').onclick = () => {
    revision++;
    form.hidden = true;
    input.value = '';
    report();
    updateView();
    document.getElementById('response-paste').focus();
  };
  toggle.onclick = () => { sourceView = !sourceView; updateView(); };
  clear.onclick = () => {
    revision++;
    response = '';
    sourceView = false;
    source.replaceChildren();
    preview.replaceChildren();
    report();
    updateView();
    document.getElementById('response-paste').focus();
  };

  return {
    showShared(text) {
      if (text === null) report('Share up to 131,072 characters of response text, or use Paste response.');
      else show(text);
      return DisplayTabs.select('chatgpt').then(selected => { if (selected) card.scrollIntoView?.({ block: 'nearest' }); });
    }
  };
})();
