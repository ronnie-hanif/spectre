// EXPECT: spectre.xss-innerhtml
export function renderComment(el: HTMLElement, comment: string) {
  el.innerHTML = comment;
}

export function renderSearch(el: HTMLElement, query: string) {
  el.innerHTML = `<h2>Results for ${query}</h2>`;
}
