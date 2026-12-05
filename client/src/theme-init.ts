// Sets the theme before React renders to avoid a flash of the wrong theme. Kept as an external
// module because the Content-Security-Policy does not allow inline scripts.
try {
  const stored = localStorage.getItem('bc.theme');
  const dark = stored === 'dark' || (stored !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch {
  document.documentElement.dataset.theme = 'light';
}
