export function restoreComposerFocus(): void {
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLTextAreaElement>('.composer-input, .welcome-composer-input')?.focus()
  })
}
