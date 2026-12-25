// Vor dem ersten Bild setzen, sonst blitzt die helle Ansicht auf.
document.documentElement.dataset.theme =
  localStorage.getItem('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
