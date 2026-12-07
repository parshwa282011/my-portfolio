export function renderFooter() {
  const footer = document.createElement("footer");
  footer.className = "footer";
  footer.innerHTML = '<a href="privacy.html">Privacy</a>';
  return footer;
}
