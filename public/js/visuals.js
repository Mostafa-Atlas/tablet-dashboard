const DashboardVisuals = (() => {
  const file = document.getElementById('visual-file');
  const image = document.getElementById('visual-image');
  const empty = document.getElementById('visual-empty');
  const clear = document.getElementById('visual-clear');
  const status = document.getElementById('visual-status');
  const accepted = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
  let objectUrl;

  function report(message = '') {
    status.textContent = message;
    status.hidden = !message;
  }

  function release() {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }

  function show(url, label) {
    image.src = url;
    image.alt = label;
    image.hidden = false;
    empty.hidden = true;
    clear.hidden = false;
    report();
  }

  function reset() {
    image.removeAttribute('src');
    image.hidden = true;
    empty.hidden = false;
    clear.hidden = true;
    release();
    report();
  }

  document.getElementById('visual-choose').onclick = () => file.click();
  file.onchange = () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    if (!accepted.includes(selected.type) || selected.size > 16 * 1024 * 1024) {
      report('Choose a PNG, JPEG, WebP or GIF image up to 16 MB.');
      return;
    }
    release();
    objectUrl = URL.createObjectURL(selected);
    show(objectUrl, selected.name || 'Current visual');
  };
  clear.onclick = reset;
  image.onerror = () => {
    if (image.hidden) return;
    reset();
    report('This image could not be displayed.');
  };

  return {
    showShared(path) {
      if (!/^\/\.tablet-visual\/[a-f0-9-]{36}$/.test(path)) return;
      release();
      show(path, 'Visual shared to the tablet');
      DisplayTabs.select('chatgpt');
    },
    showShareError() {
      report('The shared image could not be opened. Save it and use Choose image.');
      DisplayTabs.select('chatgpt');
    }
  };
})();
