'use strict';

const DriftTheme = (() => {
  const key = 'drift.theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const preferenceFor = value => value === 'light' || value === 'dark' ? value : 'system';
  let preference = 'system';

  try { preference = preferenceFor(localStorage.getItem(key)); } catch {}

  function apply() {
    const dark = preference === 'dark' || (preference === 'system' && system.matches);
    const theme = dark ? 'dark' : 'light';
    const changed = root.dataset.theme !== theme;
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = dark ? '#131522' : '#efeffa';

    const toggle = document.getElementById('theme-toggle');
    if (toggle) {
      toggle.setAttribute('aria-checked', String(dark));
      toggle.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
    }
    const choice = document.getElementById('device-theme');
    if (choice) choice.value = preference;
    if (changed) document.dispatchEvent(new Event('drift-theme-change'));
  }

  function choose(value) {
    preference = preferenceFor(value);
    try {
      if (preference === 'system') localStorage.removeItem(key);
      else localStorage.setItem(key, preference);
    } catch {}
    apply();
  }

  apply();
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.getElementById('theme-toggle').addEventListener('click', () => {
      choose(root.dataset.theme === 'dark' ? 'light' : 'dark');
    });
  });
  document.addEventListener('change', event => {
    if (event.target.id === 'device-theme') choose(event.target.value);
  });
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      preference = preferenceFor(event.newValue);
      apply();
    }
  });
  return { get preference() { return preference; } };
})();
