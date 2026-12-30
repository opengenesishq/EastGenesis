export function moveMenuFocus(event: React.KeyboardEvent<HTMLDivElement>): void {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
  if (!buttons.length) return
  const index = buttons.findIndex((button) => button === document.activeElement)
  let next: number
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = buttons.length - 1
  else if (event.key === 'ArrowDown') next = (index + 1) % buttons.length
  else if (event.key === 'ArrowUp') next = (index + buttons.length - 1) % buttons.length
  else return
  event.preventDefault()
  buttons[next].focus()
}
