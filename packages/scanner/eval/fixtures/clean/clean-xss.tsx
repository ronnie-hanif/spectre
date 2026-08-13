// textContent for untrusted data; DOMPurify where HTML is unavoidable.
import DOMPurify from "dompurify";

export function renderComment(el: HTMLElement, comment: string) {
  el.textContent = comment;
}

export function renderRichPreview(el: HTMLElement, html: string) {
  el.innerHTML = DOMPurify.sanitize(html);
}

export function SearchHeader({ query }: { query: string }) {
  return <h2>Results for {query}</h2>;
}
